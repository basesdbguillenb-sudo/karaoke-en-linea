import {
  buildSessionSetCookie,
  checkRateLimit,
  getClientIp,
  sanitizeSheetTextField,
  signSessionToken,
  timingSafeStringEqual,
  verifySameOrigin,
} from '../../../../lib/serverSecurity';
import {
  executeServerDbOperation,
  getServerSigningKey,
} from '../../../../lib/sheetsBackend';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return Response.json(
      { ok: false, error: 'Origen de solicitud no permitido (CSRF bloqueado).' },
      { status: 403 }
    );
  }

  const clientIp = getClientIp(request);

  // Límite amplio de peticiones por minuto para locales con muchos invitados en el mismo Wi-Fi,
  // combinado con límite estricto de fallos consecutivos contra fuerza bruta.
  const generalRate = checkRateLimit(`login_req:${clientIp}`, 60, 60_000);
  if (!generalRate.allowed) {
    return Response.json(
      {
        ok: false,
        error: `Demasiadas solicitudes. Intenta nuevamente en ${generalRate.retryAfterSec}s.`,
      },
      { status: 429 }
    );
  }

  const failBucketKey = `login_fail:${clientIp}`;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const mode = String(body.mode || 'main');

    // =========================================================================
    // MODO 1: LOGIN PRINCIPAL (TV, DJ REMOTE O ADMIN SAAS EN app/page.tsx)
    // =========================================================================
    if (mode === 'main') {
      const targetView = String(body.targetView || 'tv');
      const usuarioInput = String(body.usuario || '').trim();
      const passwordInput = String(body.password || '');

      if (!usuarioInput || !passwordInput || usuarioInput.length > 80 || passwordInput.length > 120) {
        return Response.json({ ok: false, error: 'Credenciales inválidas.' }, { status: 400 });
      }

      // Verificar si esta IP ya excedió fallos de fuerza bruta (8 intentos erróneos / min)
      const failCheck = checkRateLimit(`${failBucketKey}:probe`, 60, 60_000);
      if (!failCheck.allowed) {
        return Response.json(
          { ok: false, error: 'Demasiados intentos fallidos. Espera un minuto.' },
          { status: 429 }
        );
      }

      if (targetView === 'admin') {
        const adminLookup = await executeServerDbOperation({
          action: 'select',
          table: 'usuarios',
          columns: '*',
          filters: [{ op: 'eq', column: 'usuario', value: 'admin' }],
          limit: 1,
          bypassCache: true,
        });

        const adminRow =
          Array.isArray(adminLookup?.data) && adminLookup.data.length > 0
            ? adminLookup.data[0]
            : null;

        let isAdminValid = false;
        if (adminRow) {
          // Si el usuario admin existe en la base de datos, JAMÁS se permite el fallback 'admin123'
          isAdminValid =
            usuarioInput === 'admin' &&
            timingSafeStringEqual(String(adminRow.password || ''), passwordInput);
        } else {
          // Solo si la tabla usuarios aún no tuviera fila 'admin'
          isAdminValid =
            usuarioInput === 'admin' && timingSafeStringEqual('admin123', passwordInput);
        }

        if (!isAdminValid) {
          const brute = checkRateLimit(failBucketKey, 8, 60_000);
          if (!brute.allowed) {
            return Response.json(
              { ok: false, error: 'Acceso bloqueado temporalmente por intentos fallidos (1 min).' },
              { status: 429 }
            );
          }
          return Response.json(
            { ok: false, error: 'Credenciales de administrador incorrectas.' },
            { status: 401 }
          );
        }

        const signingKey = await getServerSigningKey(false);
        const token = signSessionToken(
          {
            role: 'admin',
            userId: String(adminRow?.id || 'admin'),
            usuario: 'admin',
          },
          signingKey
        );

        return Response.json(
          { ok: true, role: 'admin', cliente: null },
          { headers: { 'Set-Cookie': buildSessionSetCookie(token) } }
        );
      }

      // Login de clientes para Pantalla TV o DJ Remote
      const userLookup = await executeServerDbOperation({
        action: 'select',
        table: 'usuarios',
        columns: '*',
        filters: [{ op: 'eq', column: 'usuario', value: usuarioInput }],
        limit: 1,
        bypassCache: true,
      });

      const found =
        Array.isArray(userLookup?.data) && userLookup.data.length > 0
          ? userLookup.data[0]
          : null;

      if (!found || !timingSafeStringEqual(String(found.password || ''), passwordInput)) {
        const brute = checkRateLimit(failBucketKey, 8, 60_000);
        if (!brute.allowed) {
          return Response.json(
            { ok: false, error: 'Acceso bloqueado temporalmente por intentos fallidos (1 min).' },
            { status: 429 }
          );
        }
        return Response.json(
          { ok: false, error: 'Credenciales incorrectas o usuario inexistente.' },
          { status: 401 }
        );
      }

      let fechaActivacion = found.fecha_activacion;
      if (!fechaActivacion) {
        fechaActivacion = new Date().toISOString();
        await executeServerDbOperation({
          action: 'update',
          table: 'usuarios',
          values: { fecha_activacion: fechaActivacion },
          filters: [{ op: 'eq', column: 'id', value: found.id }],
        });
      }

      const assignedRole = String(found.usuario).toLowerCase() === 'admin' ? 'admin' : 'client';
      const signingKey = await getServerSigningKey(false);
      const token = signSessionToken(
        {
          role: assignedRole,
          userId: String(found.id),
          usuario: String(found.usuario),
        },
        signingKey
      );

      // Devolvemos los datos de sesión sin exponer la contraseña en el payload JSON
      const safeCliente = {
        id: String(found.id),
        usuario: String(found.usuario),
        dias_asignados: Number(found.dias_asignados || 0),
        tarifa_diaria: Number(found.tarifa_diaria || 0),
        fecha_activacion: fechaActivacion,
      };

      return Response.json(
        { ok: true, role: assignedRole, cliente: safeCliente },
        { headers: { 'Set-Cookie': buildSessionSetCookie(token) } }
      );
    }

    // =========================================================================
    // MODO 2: LOGIN DE AUDITORÍA (/admin en app/admin/page.tsx)
    // =========================================================================
    if (mode === 'audit_admin') {
      const usuarioInput = sanitizeSheetTextField(body.usuario, 60).toLowerCase();
      const passwordInput = String(body.password || '');

      const lookup = await executeServerDbOperation({
        action: 'select',
        table: 'usuarios',
        columns: '*',
        filters: [{ op: 'eq', column: 'usuario', value: usuarioInput }],
        limit: 1,
        bypassCache: true,
      });

      const found =
        Array.isArray(lookup?.data) && lookup.data.length > 0 ? lookup.data[0] : null;

      if (
        found &&
        found.rol === 'admin' &&
        timingSafeStringEqual(String(found.password || ''), passwordInput)
      ) {
        await executeServerDbOperation({
          action: 'insert',
          table: 'log_ingresos',
          rows: [{ usuario: found.usuario, evento: 'INGRESO ADMIN EXITOSO' }],
        });

        const signingKey = await getServerSigningKey(false);
        const token = signSessionToken(
          {
            role: 'admin',
            userId: String(found.id),
            usuario: String(found.usuario),
          },
          signingKey
        );

        return Response.json(
          { ok: true, usuario: found.usuario },
          { headers: { 'Set-Cookie': buildSessionSetCookie(token) } }
        );
      }

      const brute = checkRateLimit(failBucketKey, 8, 60_000);
      await executeServerDbOperation({
        action: 'insert',
        table: 'log_ingresos',
        rows: [{ usuario: usuarioInput || 'Desconocido', evento: 'INTENTO ADMIN FALLIDO' }],
      });

      return Response.json(
        {
          ok: false,
          error: !brute.allowed
            ? 'Demasiados intentos fallidos. Espera un minuto.'
            : 'Credenciales incorrectas o no tienes permisos de Administrador.',
        },
        { status: !brute.allowed ? 429 : 401 }
      );
    }

    // =========================================================================
    // MODO 3: LOGIN DE INVITADOS (/remote conectado a la Sala real de la TV)
    // =========================================================================
    if (mode === 'guest_remote') {
      const nombreInvitado = sanitizeSheetTextField(body.nombreInvitado, 60);
      const codigoSalaRaw = sanitizeSheetTextField(
        body.codigoSala ?? body.claveAcceso ?? '',
        60
      );

      if (!nombreInvitado || !codigoSalaRaw) {
        return Response.json(
          { ok: false, error: 'Ingresa tu nombre y el PIN de la Sala que aparece en la TV.' },
          { status: 400 }
        );
      }

      const normalizedInputUpper = codigoSalaRaw.toUpperCase();
      const normalizedInputLower = codigoSalaRaw.toLowerCase();

      const [usersRes, salasRes] = await Promise.all([
        executeServerDbOperation({
          action: 'select',
          table: 'usuarios',
          columns: '*',
        }),
        executeServerDbOperation({
          action: 'select',
          table: 'salas',
          columns: '*',
        }),
      ]);

      const allUsers = Array.isArray(usersRes?.data) ? usersRes.data : [];
      const allSalas = Array.isArray(salasRes?.data) ? salasRes.data : [];

      // 1. Buscar cliente dueño por usuario (PIN mostrado en la TV = cliente.usuario.toUpperCase())
      let ownerUser = allUsers.find(
        (u: any) =>
          u &&
          String(u.usuario || '').toLowerCase() !== 'admin' &&
          String(u.usuario || '').toLowerCase() === normalizedInputLower
      );

      // 2. O buscar por codigo_sala existente en tabla salas
      let targetSala = ownerUser
        ? allSalas.find((s: any) => s && String(s.cliente_id) === String(ownerUser.id))
        : allSalas.find(
            (s: any) =>
              s && String(s.codigo_sala || '').toUpperCase() === normalizedInputUpper
          );

      if (!ownerUser && targetSala?.cliente_id) {
        ownerUser = allUsers.find(
          (u: any) => u && String(u.id) === String(targetSala.cliente_id)
        );
      }

      // Si existe cliente pero aún no había abierto la TV para crear su fila en salas, la inicializamos igual que TvScreen
      if (ownerUser && !targetSala) {
        const createdSala = await executeServerDbOperation({
          action: 'insert',
          table: 'salas',
          rows: [
            {
              codigo_sala: String(ownerUser.usuario).toUpperCase(),
              cliente_id: String(ownerUser.id),
            },
          ],
          columns: '*',
          limit: 1,
        });
        if (Array.isArray(createdSala?.data) && createdSala.data.length > 0) {
          targetSala = createdSala.data[0];
        }
      }

      if (!targetSala) {
        const brute = checkRateLimit(failBucketKey, 8, 60_000);
        await executeServerDbOperation({
          action: 'insert',
          table: 'log_ingresos',
          rows: [
            {
              usuario: nombreInvitado,
              evento: `INTENTO FALLIDO SALA: ${normalizedInputUpper}`,
            },
          ],
        });
        return Response.json(
          {
            ok: false,
            error: !brute.allowed
              ? 'Demasiados intentos fallidos. Espera un minuto.'
              : 'Sala no encontrada. Escribe el PIN exacto que aparece arriba en la TV (ej: GUILLEN3).',
          },
          { status: !brute.allowed ? 429 : 401 }
        );
      }

      // Verificar vigencia de suscripción si la sala pertenece a un cliente SaaS
      if (ownerUser && ownerUser.fecha_activacion && Number(ownerUser.dias_asignados) > 0) {
        const inicio = new Date(String(ownerUser.fecha_activacion)).getTime();
        const horasTotales = Number(ownerUser.dias_asignados) * 24;
        const horasTranscurridas = (Date.now() - inicio) / (1000 * 60 * 60);
        if (!isNaN(inicio) && horasTotales - horasTranscurridas <= 0) {
          return Response.json(
            { ok: false, error: 'El tiempo de suscripción de esta sala ha finalizado.' },
            { status: 403 }
          );
        }
      }

      const resolvedSalaId = String(targetSala.id);
      const resolvedCodigoSala = ownerUser
        ? String(ownerUser.usuario).toUpperCase()
        : String(targetSala.codigo_sala || normalizedInputUpper).toUpperCase();
      const resolvedClienteId = ownerUser
        ? String(ownerUser.id)
        : targetSala.cliente_id
        ? String(targetSala.cliente_id)
        : '';

      await executeServerDbOperation({
        action: 'insert',
        table: 'log_ingresos',
        rows: [
          {
            usuario: nombreInvitado,
            evento: `INVITADO CONECTADO A SALA ${resolvedCodigoSala}`,
          },
        ],
      });

      const signingKey = await getServerSigningKey(false);
      const token = signSessionToken(
        {
          role: 'guest',
          userId: `guest:${nombreInvitado}`,
          usuario: nombreInvitado,
          salaId: resolvedSalaId,
          clienteId: resolvedClienteId || undefined,
        },
        signingKey
      );

      return Response.json(
        {
          ok: true,
          nombreInvitado,
          salaId: resolvedSalaId,
          codigoSala: resolvedCodigoSala,
          clienteId: resolvedClienteId || null,
        },
        { headers: { 'Set-Cookie': buildSessionSetCookie(token) } }
      );
    }

    return Response.json({ ok: false, error: 'Modo de autenticación inválido.' }, { status: 400 });
  } catch (err: any) {
    return Response.json(
      { ok: false, error: err?.message || 'Error interno de autenticación.' },
      { status: 500 }
    );
  }
}
