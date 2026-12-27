import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_GOOGLE_SCRIPT_URL,
  KARAOKE_SPREADSHEET_ID,
  KARAOKE_SPREADSHEET_NAME,
  KARAOKE_SPREADSHEET_URL,
  isValidGoogleScriptUrl,
} from './sheetsConfig';
import {
  KaraokeSession,
  deriveSigningKey,
  extractSessionTokenFromRequest,
  verifySessionToken,
} from './serverSecurity';

const FALLBACK_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://kxspgbrirenhjyaptciu.supabase.co';
const FALLBACK_SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4c3BnYnJpcmVuaGp5YXB0Y2l1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxMTE4MjksImV4cCI6MjA5ODY4NzgyOX0.-wXRm2vyG3Q_2sAAw6PQ1mBvNHpAtHjiwvtaDIWaNjE';

const RUNTIME_CONFIG_PATH = path.join('/tmp', 'karaoke_saas_sheets_config.json');

export const ALL_TABLES = [
  'usuarios',
  'salas',
  'lista_reproduccion',
  'historial_canciones',
  'log_ingresos',
] as const;

export type FilterSpec = {
  op: 'eq' | 'neq' | 'in' | 'is';
  column: string;
  value: unknown;
};

type CacheEntry = {
  expiresAt: number;
  payload: unknown;
};

const selectCache = new Map<string, CacheEntry>();
const SELECT_CACHE_TTL_MS = 1500;

let runtimeSavedScriptUrl = '';
let fallbackSupabase: SupabaseClient | null = null;

// Caché de 60s para el material criptográfico derivado del admin privado en Google Sheets
let cachedAdminSecretMaterial: { value: string; expiresAt: number } | null = null;

export function invalidateBackendCaches() {
  selectCache.clear();
}

export function invalidateAdminSigningCache() {
  cachedAdminSecretMaterial = null;
}

export function getFallbackSupabase(): SupabaseClient {
  if (!fallbackSupabase) {
    fallbackSupabase = createClient(FALLBACK_SUPABASE_URL, FALLBACK_SUPABASE_KEY);
  }
  return fallbackSupabase;
}

function loadRuntimeScriptUrl(): string {
  if (runtimeSavedScriptUrl && isValidGoogleScriptUrl(runtimeSavedScriptUrl)) {
    return runtimeSavedScriptUrl;
  }
  try {
    if (fs.existsSync(RUNTIME_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(RUNTIME_CONFIG_PATH, 'utf8'));
      if (parsed && isValidGoogleScriptUrl(parsed.scriptUrl)) {
        runtimeSavedScriptUrl = parsed.scriptUrl.trim();
        return runtimeSavedScriptUrl;
      }
    }
  } catch {
    // Ignorar si /tmp no tiene archivo previo
  }
  return '';
}

export function saveRuntimeScriptUrl(url: string): void {
  const clean = url.trim();
  runtimeSavedScriptUrl = clean;
  try {
    fs.writeFileSync(RUNTIME_CONFIG_PATH, JSON.stringify({ scriptUrl: clean }, null, 2), 'utf8');
  } catch {
    // Ignorar en sistemas de solo lectura
  }
}

export function resolveGoogleScriptUrl(
  request?: Request,
  allowHeaderOverride = false
): { url: string; source: string } {
  const envServer = process.env.GOOGLE_SCRIPT_URL?.trim();
  if (envServer && isValidGoogleScriptUrl(envServer)) {
    return { url: envServer, source: 'env:GOOGLE_SCRIPT_URL' };
  }

  const envPublic = process.env.NEXT_PUBLIC_GOOGLE_SCRIPT_URL?.trim();
  if (envPublic && isValidGoogleScriptUrl(envPublic)) {
    return { url: envPublic, source: 'env:NEXT_PUBLIC_GOOGLE_SCRIPT_URL' };
  }

  if (DEFAULT_GOOGLE_SCRIPT_URL && isValidGoogleScriptUrl(DEFAULT_GOOGLE_SCRIPT_URL)) {
    return { url: DEFAULT_GOOGLE_SCRIPT_URL.trim(), source: 'config:DEFAULT_GOOGLE_SCRIPT_URL' };
  }

  if (allowHeaderOverride && request) {
    const headerUrl = request.headers.get('x-google-script-url')?.trim();
    if (headerUrl && isValidGoogleScriptUrl(headerUrl)) {
      return { url: headerUrl, source: 'admin:local' };
    }
  }

  const runtimeUrl = loadRuntimeScriptUrl();
  if (runtimeUrl) {
    return { url: runtimeUrl, source: 'admin:runtime' };
  }

  return { url: '', source: 'none' };
}

export function maskScriptUrl(url: string): string {
  if (!url) return '';
  const match = url.match(/\/macros\/s\/([A-Za-z0-9_-]+)\/exec/);
  if (!match) return url;
  const id = match[1];
  if (id.length <= 14) return url;
  return `https://script.google.com/macros/s/${id.slice(0, 8)}...${id.slice(-6)}/exec`;
}

export async function callGoogleAppsScript(
  scriptUrl: string,
  payload: Record<string, unknown>
) {
  const secret = process.env.GOOGLE_SCRIPT_SECRET || '';
  const bodyPayload = secret ? { ...payload, secret } : payload;

  const initialRes = await fetch(scriptUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
      Accept: 'application/json',
    },
    body: JSON.stringify(bodyPayload),
    redirect: 'manual',
    cache: 'no-store',
  });

  let finalText = '';
  let finalStatus = initialRes.status;

  if (initialRes.status >= 300 && initialRes.status < 400) {
    const location = initialRes.headers.get('location');
    if (!location) {
      throw new Error('Google Apps Script devolvió redirección sin encabezado Location.');
    }
    const redirectRes = await fetch(location, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'follow',
      cache: 'no-store',
    });
    finalStatus = redirectRes.status;
    finalText = await redirectRes.text();
  } else {
    finalText = await initialRes.text();
  }

  const trimmed = finalText.trim();
  if (trimmed.startsWith('<')) {
    if (
      trimmed.includes('accounts.google.com') ||
      trimmed.includes('Sign in') ||
      trimmed.includes('Iniciar sesión') ||
      finalStatus === 401 ||
      finalStatus === 403
    ) {
      throw new Error(
        "Acceso denegado por Google Apps Script. En Apps Script ve a 'Implementar > Gestionar implementaciones' y verifica que 'Quién tiene acceso' esté en 'Cualquier persona'."
      );
    }
    throw new Error(
      `Google Apps Script devolvió HTML inesperado (HTTP ${finalStatus}). Verifica que el código Code.gs esté guardado y publicado como Aplicación Web.`
    );
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error(`Respuesta inválida de Google Apps Script: ${trimmed.slice(0, 180)}`);
  }
}

export async function executeOnSupabaseFallback(body: Record<string, unknown>) {
  const sb = getFallbackSupabase();
  const action = String(body.action || '');
  const table = String(body.table || '');
  const filters = (Array.isArray(body.filters) ? body.filters : []) as FilterSpec[];
  const columns = typeof body.columns === 'string' && body.columns.trim() ? body.columns : '*';
  const single = Boolean(body.single);
  const maybeSingle = Boolean(body.maybeSingle);

  if (action === 'select') {
    let query: any = sb.from(table).select(columns);
    for (const f of filters) {
      if (f.op === 'eq') query = query.eq(f.column, f.value);
      else if (f.op === 'neq') query = query.neq(f.column, f.value);
      else if (f.op === 'in' && Array.isArray(f.value)) query = query.in(f.column, f.value);
      else if (f.op === 'is') query = query.is(f.column, f.value);
    }
    const order = body.order as { column?: string; ascending?: boolean } | undefined;
    if (order?.column) {
      query = query.order(order.column, { ascending: order.ascending !== false });
    }
    if (typeof body.limit === 'number') {
      query = query.limit(body.limit);
    }
    if (single) query = query.single();
    else if (maybeSingle) query = query.maybeSingle();

    const { data, error } = await query;
    return { data, error: error ? { message: error.message, code: error.code } : null };
  }

  if (action === 'insert') {
    const rows = Array.isArray(body.rows) ? body.rows : [body.rows];
    let query: any = sb.from(table).insert(rows).select(columns);
    if (typeof body.limit === 'number') query = query.limit(body.limit);
    if (single) query = query.single();
    const { data, error } = await query;
    return { data, error: error ? { message: error.message, code: error.code } : null };
  }

  if (action === 'update') {
    let query: any = sb.from(table).update(body.values || {});
    for (const f of filters) {
      if (f.op === 'eq') query = query.eq(f.column, f.value);
      else if (f.op === 'neq') query = query.neq(f.column, f.value);
    }
    query = query.select(columns);
    if (single) query = query.single();
    const { data, error } = await query;
    return { data, error: error ? { message: error.message, code: error.code } : null };
  }

  if (action === 'delete') {
    let query: any = sb.from(table).delete();
    for (const f of filters) {
      if (f.op === 'eq') query = query.eq(f.column, f.value);
      else if (f.op === 'neq') query = query.neq(f.column, f.value);
    }
    const { data, error } = await query;
    return { data, error: error ? { message: error.message, code: error.code } : null };
  }

  return { data: null, error: { message: `Acción no soportada en modo respaldo: ${action}` } };
}

/**
 * Ejecuta cualquier operación de base de datos del lado del servidor (Google Sheets o respaldo).
 */
export async function executeServerDbOperation(
  body: Record<string, unknown>,
  request?: Request
): Promise<{ data: any; error: any }> {
  const { url: scriptUrl } = resolveGoogleScriptUrl(request, false);
  const action = String(body.action || '');

  if (!scriptUrl) {
    return executeOnSupabaseFallback(body);
  }

  if (action === 'select') {
    const bypassCache = Boolean(body.bypassCache);
    const cacheKey = JSON.stringify({
      u: scriptUrl,
      t: body.table,
      c: body.columns || '*',
      f: body.filters || [],
      o: body.order || null,
      l: body.limit ?? null,
      s: Boolean(body.single),
    });

    if (!bypassCache) {
      const hit = selectCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        return hit.payload as { data: any; error: any };
      }
    }

    const result = await callGoogleAppsScript(scriptUrl, body);
    if (body.maybeSingle && result?.error?.code === 'PGRST116') {
      const normalized = { data: null, error: null };
      selectCache.set(cacheKey, {
        expiresAt: Date.now() + SELECT_CACHE_TTL_MS,
        payload: normalized,
      });
      return normalized;
    }

    if (!result?.error) {
      selectCache.set(cacheKey, {
        expiresAt: Date.now() + SELECT_CACHE_TTL_MS,
        payload: result,
      });
    }
    return result;
  }

  selectCache.clear();
  const writeResult = await callGoogleAppsScript(scriptUrl, body);
  if (action === 'insert' && typeof body.limit === 'number' && Array.isArray(writeResult?.data)) {
    writeResult.data = writeResult.data.slice(0, body.limit);
  }
  return writeResult;
}

export async function getServerSigningKey(forceRefresh = false): Promise<Buffer> {
  if (
    !forceRefresh &&
    cachedAdminSecretMaterial &&
    cachedAdminSecretMaterial.expiresAt > Date.now()
  ) {
    return deriveSigningKey(cachedAdminSecretMaterial.value);
  }

  try {
    const res = await executeServerDbOperation({
      action: 'select',
      table: 'usuarios',
      columns: '*',
      filters: [{ op: 'eq', column: 'usuario', value: 'admin' }],
      limit: 1,
      bypassCache: forceRefresh,
    });
    const adminRow = Array.isArray(res?.data) && res.data.length > 0 ? res.data[0] : null;
    const material = adminRow
      ? `${adminRow.id}:${adminRow.password}`
      : `bootstrap:${KARAOKE_SPREADSHEET_NAME}:${KARAOKE_SPREADSHEET_ID}:${KARAOKE_SPREADSHEET_URL}`;

    cachedAdminSecretMaterial = {
      value: material,
      expiresAt: Date.now() + 60_000,
    };
    return deriveSigningKey(material);
  } catch {
    return deriveSigningKey(`fallback:${KARAOKE_SPREADSHEET_ID}`);
  }
}

export async function authenticateRequestSession(
  request: Request
): Promise<KaraokeSession | null> {
  const token = extractSessionTokenFromRequest(request);
  if (!token) return null;

  const key = await getServerSigningKey(false);
  const verified = verifySessionToken(token, key);
  if (verified) return verified;

  // Si el admin acaba de cambiar su clave maestra en otra instancia serverless, refrescamos una vez
  const refreshedKey = await getServerSigningKey(true);
  return verifySessionToken(token, refreshedKey);
}

export async function fetchAllSupabaseTablesForMigration() {
  const sb = getFallbackSupabase();
  const tablesData: Record<string, unknown[]> = {};
  for (const table of ALL_TABLES) {
    const allRows: unknown[] = [];
    let from = 0;
    const step = 1000;
    while (true) {
      const { data, error } = await sb.from(table).select('*').range(from, from + step - 1);
      if (error) {
        throw new Error(`Error leyendo tabla ${table} de Supabase: ${error.message}`);
      }
      if (!data || data.length === 0) break;
      allRows.push(...data);
      if (data.length < step) break;
      from += step;
    }
    tablesData[table] = allRows;
  }
  return tablesData;
}
