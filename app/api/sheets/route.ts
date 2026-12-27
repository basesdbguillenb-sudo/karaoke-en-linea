import {
  KARAOKE_SPREADSHEET_ID,
  KARAOKE_SPREADSHEET_NAME,
  KARAOKE_SPREADSHEET_URL,
  isValidGoogleScriptUrl,
} from '../../../lib/sheetsConfig';
import {
  FilterSpec,
  ALL_TABLES,
  authenticateRequestSession,
  callGoogleAppsScript,
  executeServerDbOperation,
  fetchAllSupabaseTablesForMigration,
  getServerSigningKey,
  invalidateAdminSigningCache,
  invalidateBackendCaches,
  maskScriptUrl,
  resolveGoogleScriptUrl,
  saveRuntimeScriptUrl,
} from '../../../lib/sheetsBackend';
import {
  buildSessionSetCookie,
  checkRateLimit,
  getClientIp,
  sanitizeRowForTable,
  signSessionToken,
  verifySameOrigin,
} from '../../../lib/serverSecurity';

export const dynamic = 'force-dynamic';

const VALID_SONG_STATES = new Set(['en_espera', 'reproduciendo', 'completada']);

export async function GET(request: Request) {
  const session = await authenticateRequestSession(request);
  const { url: scriptUrl, source } = resolveGoogleScriptUrl(
    request,
    session?.role === 'admin'
  );

  // Visitantes no administradores solo reciben confirmación básica de estado sin exponer IDs internos
  if (!session || session.role !== 'admin') {
    return Response.json({
      ok: true,
      configured: Boolean(scriptUrl),
      mode: scriptUrl ? 'google_sheets' : 'supabase_fallback',
    });
  }

  const reqUrl = new URL(request.url);
  const shouldPing = reqUrl.searchParams.get('ping') === '1';

  if (!scriptUrl || !shouldPing) {
    return Response.json({
      ok: true,
      configured: Boolean(scriptUrl),
      mode: scriptUrl ? 'google_sheets' : 'supabase_fallback',
      source,
      spreadsheetId: KARAOKE_SPREADSHEET_ID,
      spreadsheetName: KARAOKE_SPREADSHEET_NAME,
      spreadsheetUrl: KARAOKE_SPREADSHEET_URL,
      scriptUrlMasked: maskScriptUrl(scriptUrl),
    });
  }

  try {
    const pingRes = await callGoogleAppsScript(scriptUrl, { action: 'ping' });
    return Response.json({
      ok: !pingRes.error,
      configured: true,
      mode: 'google_sheets',
      source,
      spreadsheetId: pingRes?.data?.spreadsheetId || KARAOKE_SPREADSHEET_ID,
      spreadsheetName: pingRes?.data?.spreadsheetName || KARAOKE_SPREADSHEET_NAME,
      spreadsheetUrl: KARAOKE_SPREADSHEET_URL,
      scriptUrlMasked: maskScriptUrl(scriptUrl),
      tables: pingRes?.data?.tables || null,
      error: pingRes?.error || null,
    });
  } catch (err: any) {
    return Response.json(
      {
        ok: false,
        configured: true,
        mode: 'google_sheets',
        source,
        spreadsheetId: KARAOKE_SPREADSHEET_ID,
        spreadsheetName: KARAOKE_SPREADSHEET_NAME,
        spreadsheetUrl: KARAOKE_SPREADSHEET_URL,
        scriptUrlMasked: maskScriptUrl(scriptUrl),
        error: { message: err?.message || 'Error al conectar con Google Apps Script' },
      },
      { status: 200 }
    );
  }
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return Response.json(
      { data: null, error: { message: 'Solicitud bloqueada por protección CSRF.' } },
      { status: 403 }
    );
  }

  const session = await authenticateRequestSession(request);
  if (!session) {
    return Response.json(
      { data: null, error: { message: 'No autorizado. Inicia sesión nuevamente.' } },
      { status: 401 }
    );
  }

  const clientIp = getClientIp(request);

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || '');

    // =========================================================================
    // ACCIONES EXCLUSIVAS DE ADMINISTRADOR (Configuración y Migración)
    // =========================================================================
    if (action === 'set_script_url' || action === 'migrate_from_supabase') {
      if (session.role !== 'admin') {
        return Response.json(
          { ok: false, data: null, error: { message: 'Permisos insuficientes.' } },
          { status: 403 }
        );
      }

      if (action === 'set_script_url') {
        const candidate = String(body.scriptUrl || '').trim();
        if (!candidate) {
          saveRuntimeScriptUrl('');
          invalidateBackendCaches();
          return Response.json({ ok: true, data: { cleared: true }, error: null });
        }
        if (!isValidGoogleScriptUrl(candidate)) {
          return Response.json({
            ok: false,
            data: null,
            error: {
              message:
                'La URL debe comenzar con https://script.google.com/macros/s/ y terminar en /exec',
            },
          });
        }
        const pingResult = await callGoogleAppsScript(candidate, { action: 'ping' });
        if (pingResult?.error) {
          return Response.json({ ok: false, data: null, error: pingResult.error });
        }
        saveRuntimeScriptUrl(candidate);
        invalidateBackendCaches();
        return Response.json({
          ok: true,
          data: {
            scriptUrlMasked: maskScriptUrl(candidate),
            ...(pingResult?.data || {}),
          },
          error: null,
        });
      }

      const { url: scriptUrl } = resolveGoogleScriptUrl(request, true);
      const targetUrl =
        typeof body.scriptUrl === 'string' && isValidGoogleScriptUrl(body.scriptUrl)
          ? body.scriptUrl.trim()
          : scriptUrl;

      if (!targetUrl) {
        return Response.json({
          data: null,
          error: {
            message: 'Primero configura la URL de la Aplicación Web de Google Apps Script (/exec).',
          },
        });
      }

      invalidateBackendCaches();
      try {
        const directRes = await callGoogleAppsScript(targetUrl, {
          action: 'migrate_from_supabase',
        });
        if (!directRes?.error && directRes?.data) {
          return Response.json(directRes);
        }
      } catch {
        // Fallback doble vía servidor Next.js
      }

      const tablesData = await fetchAllSupabaseTablesForMigration();
      const bulkRes = await callGoogleAppsScript(targetUrl, {
        action: 'bulk_import',
        tablesData,
      });
      return Response.json(bulkRes);
    }

    // =========================================================================
    // VALIDACIÓN DE TABLA Y CONTROL DE ACCESO POR ROL (RBAC + AISLAMIENTO)
    // =========================================================================
    const table = String(body.table || '');
    if (!ALL_TABLES.includes(table as any)) {
      return Response.json(
        { data: null, error: { message: 'Tabla no permitida.' } },
        { status: 400 }
      );
    }

    if (!['select', 'insert', 'update', 'delete'].includes(action)) {
      return Response.json(
        { data: null, error: { message: 'Operación no permitida.' } },
        { status: 400 }
      );
    }

    // Límite de tasa en escrituras contra abuso automatizado
    if (action !== 'select') {
      const writeRate = checkRateLimit(`sheets_write:${clientIp}`, 90, 60_000);
      if (!writeRate.allowed) {
        return Response.json(
          {
            data: null,
            error: {
              message: `Límite de peticiones excedido. Intenta en ${writeRate.retryAfterSec}s.`,
            },
          },
          { status: 429 }
        );
      }
    }

    const filters = (Array.isArray(body.filters) ? [...body.filters] : []) as FilterSpec[];

    // 1. Reglas para tabla crítica 'usuarios' -> SOLO ADMIN
    if (table === 'usuarios' && session.role !== 'admin') {
      return Response.json(
        { data: null, error: { message: 'Acceso restringido a administradores.' } },
        { status: 403 }
      );
    }

    // 2. Eliminaciones -> SOLO ADMIN
    if (action === 'delete' && session.role !== 'admin') {
      return Response.json(
        { data: null, error: { message: 'Solo el administrador puede eliminar registros.' } },
        { status: 403 }
      );
    }

    // 3. Reglas para rol 'client' (Sesión de Sala TV o DJ Remote de cliente)
    if (session.role === 'client') {
      if (table === 'salas') {
        if (action === 'select') {
          const nonTenantFilters = filters.filter((f) => f.column !== 'cliente_id');
          nonTenantFilters.push({ op: 'eq', column: 'cliente_id', value: session.userId });
          body.filters = nonTenantFilters;
        } else if (action === 'insert') {
          const rawRows = Array.isArray(body.rows) ? body.rows : [body.rows];
          body.rows = rawRows.map((r: any) => ({
            ...(r || {}),
            cliente_id: session.userId,
          }));
        } else {
          return Response.json(
            { data: null, error: { message: 'Operación no permitida en salas.' } },
            { status: 403 }
          );
        }
      } else if (table === 'historial_canciones') {
        if (action === 'select') {
          const nonTenantFilters = filters.filter((f) => f.column !== 'cliente_id');
          nonTenantFilters.push({ op: 'eq', column: 'cliente_id', value: session.userId });
          body.filters = nonTenantFilters;
        } else if (action === 'insert') {
          const rawRows = Array.isArray(body.rows) ? body.rows : [body.rows];
          body.rows = rawRows.map((r: any) => ({
            ...(r || {}),
            cliente_id: session.userId,
          }));
        } else {
          return Response.json(
            { data: null, error: { message: 'Operación no permitida en historial.' } },
            { status: 403 }
          );
        }
      } else if (table === 'lista_reproduccion') {
        if (action === 'update') {
          const patch = (body.values || {}) as Record<string, unknown>;
          const safePatch: Record<string, unknown> = {};
          if (typeof patch.estado === 'string' && VALID_SONG_STATES.has(patch.estado)) {
            safePatch.estado = patch.estado;
          }
          if (patch.puntuacion !== undefined) {
            safePatch.puntuacion = Number(patch.puntuacion) || null;
          }
          if (Object.keys(safePatch).length === 0) {
            return Response.json(
              { data: null, error: { message: 'Actualización inválida en cola de reproducción.' } },
              { status: 400 }
            );
          }
          body.values = safePatch;
        } else if (action === 'insert') {
          const rawRows = Array.isArray(body.rows) ? body.rows : [body.rows];
          body.rows = rawRows.map((r: any) => ({
            ...(r || {}),
            estado: 'en_espera',
          }));
        }
      } else if (table === 'log_ingresos' && action !== 'insert') {
        return Response.json(
          { data: null, error: { message: 'Solo lectura de auditoría para administradores.' } },
          { status: 403 }
        );
      }
    }

    // 4. Reglas para rol 'guest' (Invitados en /remote vinculados a una Sala de TV específica)
    if (session.role === 'guest') {
      const allowedGuestOp =
        (table === 'salas' && action === 'select') ||
        (table === 'lista_reproduccion' && (action === 'select' || action === 'insert')) ||
        (table === 'historial_canciones' && action === 'insert' && Boolean(session.clienteId)) ||
        (table === 'log_ingresos' && action === 'insert');

      if (!allowedGuestOp) {
        return Response.json(
          { data: null, error: { message: 'Acción no permitida para sesión de invitado.' } },
          { status: 403 }
        );
      }

      if (table === 'lista_reproduccion' && action === 'insert') {
        const rawRows = Array.isArray(body.rows) ? body.rows : [body.rows];
        body.rows = rawRows.map((r: any) => ({
          ...(r || {}),
          sala_id: session.salaId || r?.sala_id,
          estado: 'en_espera',
        }));
      } else if (table === 'historial_canciones' && action === 'insert' && session.clienteId) {
        const rawRows = Array.isArray(body.rows) ? body.rows : [body.rows];
        body.rows = rawRows.map((r: any) => ({
          ...(r || {}),
          cliente_id: session.clienteId,
        }));
      }
    }

    // =========================================================================
    // SANITIZACIÓN CONTRA INYECCIÓN DE FÓRMULAS Y VALIDACIÓN DE ENLACES YOUTUBE
    // =========================================================================
    if (action === 'insert') {
      const rawRows = Array.isArray(body.rows) ? body.rows : [body.rows];
      const sanitizedRows: Record<string, unknown>[] = [];
      for (const r of rawRows) {
        const check = sanitizeRowForTable(table, (r || {}) as Record<string, unknown>);
        if (!check.ok || !check.sanitized) {
          return Response.json(
            { data: null, error: { message: check.error || 'Datos inválidos.' } },
            { status: 400 }
          );
        }
        sanitizedRows.push(check.sanitized);
      }
      body.rows = sanitizedRows;
    } else if (action === 'update' && body.values && typeof body.values === 'object') {
      const check = sanitizeRowForTable(table, body.values as Record<string, unknown>);
      if (!check.ok || !check.sanitized) {
        return Response.json(
          { data: null, error: { message: check.error || 'Datos de actualización inválidos.' } },
          { status: 400 }
        );
      }
      body.values = check.sanitized;
    }

    // Ejecutar consulta en Google Sheets (o respaldo)
    const result = await executeServerDbOperation(body, request);

    // Jamás exponer la contraseña maestra del usuario 'admin' en respuestas HTTP
    if (table === 'usuarios' && action === 'select' && result?.data) {
      if (Array.isArray(result.data)) {
        result.data = result.data.map((u: any) => {
          if (u && String(u.usuario).toLowerCase() === 'admin' && 'password' in u) {
            const copy = { ...u };
            delete copy.password;
            return copy;
          }
          return u;
        });
      } else if (
        typeof result.data === 'object' &&
        String((result.data as any).usuario).toLowerCase() === 'admin'
      ) {
        const copy = { ...(result.data as any) };
        delete copy.password;
        result.data = copy;
      }
    }

    // Si el admin actualizó o insertó credenciales en 'usuarios', renovamos su cookie de sesión automáticamente
    if (
      session.role === 'admin' &&
      table === 'usuarios' &&
      (action === 'update' || action === 'insert') &&
      !result?.error
    ) {
      invalidateAdminSigningCache();
      const freshSigningKey = await getServerSigningKey(true);
      const freshToken = signSessionToken(
        {
          role: 'admin',
          userId: session.userId,
          usuario: session.usuario,
        },
        freshSigningKey
      );
      return Response.json(result, {
        headers: { 'Set-Cookie': buildSessionSetCookie(freshToken) },
      });
    }

    return Response.json(result);
  } catch (err: any) {
    return Response.json(
      {
        data: null,
        error: { message: err?.message || 'Error interno en el conector seguro de Google Sheets' },
      },
      { status: 500 }
    );
  }
}
