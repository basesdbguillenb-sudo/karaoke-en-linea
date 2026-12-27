import { getBrowserSavedScriptUrl } from './sheetsConfig';

type FilterOp = 'eq' | 'neq' | 'in' | 'is';

interface FilterCondition {
  op: FilterOp;
  column: string;
  value: unknown;
}

interface OrderSpec {
  column: string;
  ascending: boolean;
}

export interface DbResponse<T = any> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

const MUTATION_EVENT_NAME = 'karaoke_sheets_db_mutated';
const BROADCAST_CHANNEL_NAME = 'karaoke_sheets_realtime';

let lastClientMutationAt = 0;

function notifyTableMutation(table: string) {
  lastClientMutationAt = Date.now();
  if (typeof window === 'undefined') return;

  try {
    window.dispatchEvent(new CustomEvent(MUTATION_EVENT_NAME, { detail: { table } }));
  } catch {
    // Ignorar en entornos sin CustomEvent
  }

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      bc.postMessage({ table, ts: lastClientMutationAt });
      bc.close();
    }
  } catch {
    // Ignorar si BroadcastChannel no está disponible en algún Smart TV antiguo
  }
}

async function sendSheetsApiRequest(payload: Record<string, unknown>): Promise<DbResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const savedUrl = getBrowserSavedScriptUrl();
  if (savedUrl) {
    headers['x-google-script-url'] = savedUrl;
  }

  try {
    const res = await fetch('/api/sheets', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    const json = await res.json();
    return {
      data: json?.data ?? null,
      error: json?.error ?? null,
    };
  } catch (err: any) {
    return {
      data: null,
      error: { message: err?.message || 'No se pudo conectar con el servidor /api/sheets' },
    };
  }
}

class SheetsQueryBuilder<T = any> implements PromiseLike<DbResponse<T>> {
  private table: string;
  private action: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private columns = '*';
  private filters: FilterCondition[] = [];
  private orderSpec: OrderSpec | null = null;
  private limitCount: number | null = null;
  private isSingle = false;
  private isMaybeSingle = false;
  private insertRows: unknown[] = [];
  private updateValues: Record<string, unknown> = {};

  constructor(table: string) {
    this.table = table;
  }

  select(columns = '*') {
    // Si select() se encadena después de insert() o update(), mantiene la acción de escritura
    if (this.action !== 'insert' && this.action !== 'update') {
      this.action = 'select';
    }
    this.columns = columns;
    return this;
  }

  insert(rows: Record<string, unknown>[] | Record<string, unknown>) {
    this.action = 'insert';
    this.insertRows = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  update(values: Record<string, unknown>) {
    this.action = 'update';
    this.updateValues = values;
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push({ op: 'eq', column, value });
    return this;
  }

  neq(column: string, value: unknown) {
    this.filters.push({ op: 'neq', column, value });
    return this;
  }

  in(column: string, values: unknown[]) {
    this.filters.push({ op: 'in', column, value: values });
    return this;
  }

  is(column: string, value: unknown) {
    this.filters.push({ op: 'is', column, value });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orderSpec = {
      column,
      ascending: options?.ascending !== false,
    };
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  single() {
    this.isSingle = true;
    return this;
  }

  maybeSingle() {
    this.isMaybeSingle = true;
    return this;
  }

  private async execute(): Promise<DbResponse<T>> {
    const isWrite = this.action === 'insert' || this.action === 'update' || this.action === 'delete';
    const recentlyMutated = Date.now() - lastClientMutationAt < 4000;

    const payload: Record<string, unknown> = {
      action: this.action,
      table: this.table,
      columns: this.columns,
      filters: this.filters,
      order: this.orderSpec,
      limit: this.limitCount,
      single: this.isSingle,
      maybeSingle: this.isMaybeSingle,
      bypassCache: isWrite || recentlyMutated,
    };

    if (this.action === 'insert') {
      payload.rows = this.insertRows;
    } else if (this.action === 'update') {
      payload.values = this.updateValues;
    }

    const response = await sendSheetsApiRequest(payload);

    if (isWrite && !response.error) {
      notifyTableMutation(this.table);
    }

    return response as DbResponse<T>;
  }

  then<TResult1 = DbResponse<T>, TResult2 = never>(
    onfulfilled?: ((value: DbResponse<T>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

interface RealtimeListener {
  table: string;
  filters: FilterCondition[];
  callback: () => void;
}

class SheetsRealtimeChannel {
  public readonly name: string;
  private listeners: RealtimeListener[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private signatures = new Map<number, string>();
  private inFlight = false;
  private pendingForcedTables = new Set<string>();
  private unsubscribed = false;
  private windowHandler: ((e: Event) => void) | null = null;
  private broadcastChannel: BroadcastChannel | null = null;

  constructor(name: string) {
    this.name = name;
  }

  on(
    _type: string,
    config: { event?: string; schema?: string; table: string; filter?: string },
    callback: () => void
  ) {
    const parsedFilters: FilterCondition[] = [];
    if (config.filter) {
      const match = config.filter.match(/^([a-zA-Z0-9_]+)=(eq|neq)\.(.+)$/);
      if (match) {
        parsedFilters.push({
          column: match[1],
          op: match[2] as 'eq' | 'neq',
          value: match[3],
        });
      }
    }
    this.listeners.push({
      table: config.table,
      filters: parsedFilters,
      callback,
    });
    return this;
  }

  private computeSignature(rows: any[]): string {
    if (!Array.isArray(rows)) return '[]';
    return JSON.stringify(
      rows.map((r) => [r.id, r.estado, r.posicion, r.titulo, r.cantante, r.creado_en])
    );
  }

  private async checkChanges(forceFireOnTable?: string) {
    if (this.unsubscribed) return;
    if (this.inFlight) {
      if (forceFireOnTable) {
        this.pendingForcedTables.add(forceFireOnTable);
      }
      return;
    }
    this.inFlight = true;

    try {
      for (let i = 0; i < this.listeners.length; i++) {
        if (this.unsubscribed) break;
        const listener = this.listeners[i];

        if (forceFireOnTable && listener.table !== forceFireOnTable) {
          continue;
        }

        const res = await sendSheetsApiRequest({
          action: 'select',
          table: listener.table,
          columns: '*',
          filters: listener.filters,
          bypassCache: Boolean(forceFireOnTable),
        });

        if (res.error || !Array.isArray(res.data)) continue;

        const nextSig = this.computeSignature(res.data);
        const prevSig = this.signatures.get(i);

        if (forceFireOnTable) {
          this.signatures.set(i, nextSig);
          listener.callback();
        } else if (prevSig === undefined) {
          this.signatures.set(i, nextSig);
        } else if (prevSig !== nextSig) {
          this.signatures.set(i, nextSig);
          listener.callback();
        }
      }
    } finally {
      this.inFlight = false;
      if (!this.unsubscribed && this.pendingForcedTables.size > 0) {
        const nextTable = this.pendingForcedTables.values().next().value;
        if (nextTable) {
          this.pendingForcedTables.delete(nextTable);
          void this.checkChanges(nextTable);
        }
      }
    }
  }

  subscribe() {
    if (typeof window === 'undefined') return this;
    this.unsubscribed = false;

    // Capturar firma inicial y hacer polling ligero cada 2.5s para sincronizar Celulares <-> Smart TV
    this.checkChanges();
    this.timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      this.checkChanges();
    }, 2500);

    // Reacción instantánea (0ms) ante escrituras en la misma pestaña o navegador
    this.windowHandler = (ev: Event) => {
      const custom = ev as CustomEvent<{ table?: string }>;
      if (custom.detail?.table) {
        this.checkChanges(custom.detail.table);
      }
    };
    window.addEventListener(MUTATION_EVENT_NAME, this.windowHandler);

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.broadcastChannel.onmessage = (msg) => {
          if (msg?.data?.table) {
            this.checkChanges(msg.data.table);
          }
        };
      }
    } catch {
      // Ignorar si no está soportado
    }

    return this;
  }

  unsubscribe() {
    this.unsubscribed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.windowHandler && typeof window !== 'undefined') {
      window.removeEventListener(MUTATION_EVENT_NAME, this.windowHandler);
      this.windowHandler = null;
    }
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.close();
      } catch {
        // Ignorar
      }
      this.broadcastChannel = null;
    }
  }
}

export const supabase = {
  from<T = any>(table: string) {
    return new SheetsQueryBuilder<T>(table);
  },
  channel(name: string) {
    return new SheetsRealtimeChannel(name);
  },
  removeChannel(channel: SheetsRealtimeChannel | null | undefined) {
    if (channel && typeof channel.unsubscribe === 'function') {
      channel.unsubscribe();
    }
  },
};