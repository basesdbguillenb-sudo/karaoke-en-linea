import crypto from 'crypto';
import { KARAOKE_SPREADSHEET_ID } from './sheetsConfig';

export type SessionRole = 'admin' | 'client' | 'guest';

export interface KaraokeSession {
  role: SessionRole;
  userId: string;
  usuario: string;
  salaId?: string;
  clienteId?: string;
  exp: number;
}

const SESSION_COOKIE_NAME = 'karaoke_session';
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 días para no cortar Smart TVs activas

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function getClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'local';
}

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();

  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }

  const existing = rateBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

/**
 * Protección CSRF: valida que peticiones POST provengan del mismo dominio cuando el navegador envía Origin.
 */
export function verifySameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;

  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = request.headers
      .get('x-forwarded-host')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
    const directHost = request.headers.get('host')?.trim().toLowerCase();
    const reqUrlHost = new URL(request.url).host.toLowerCase();

    return (
      originHost === forwardedHost ||
      originHost === directHost ||
      originHost === reqUrlHost
    );
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    // Ejecuta comparación dummy del mismo tamaño para mantener tiempo constante
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function deriveSigningKey(adminSecretMaterial: string): Buffer {
  const envSecret = process.env.AUTH_SECRET || process.env.GOOGLE_SCRIPT_SECRET || '';
  return crypto
    .createHash('sha256')
    .update(`karaoke-saas-hmac-v1|${envSecret}|${KARAOKE_SPREADSHEET_ID}|${adminSecretMaterial}`)
    .digest();
}

export function signSessionToken(
  payload: Omit<KaraokeSession, 'exp'>,
  signingKey: Buffer
): string {
  const fullPayload: KaraokeSession = {
    ...payload,
    exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  };
  const encodedPayload = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(
  token: string,
  signingKey: Buffer
): KaraokeSession | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', signingKey)
    .update(encodedPayload)
    .digest('base64url');

  if (!timingSafeStringEqual(providedSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as KaraokeSession;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    if (!['admin', 'client', 'guest'].includes(parsed.role)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractSessionTokenFromRequest(request: Request): string {
  const cookieHeader = request.headers.get('cookie') || '';
  if (!cookieHeader) return '';
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const name = pair.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return '';
}

export function buildSessionSetCookie(token: string): string {
  const securePart = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${securePart}`;
}

export function buildClearSessionCookie(): string {
  const securePart = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${securePart}`;
}

/**
 * Previene Formula Injection (=IMPORTXML, +cmd, @SUM, etc.) en celdas de texto de Google Sheets
 * sin alterar contraseñas ni URLs válidas.
 */
export function sanitizeSheetTextField(value: unknown, maxLength = 220): string {
  if (value === null || value === undefined) return '';
  let str = String(value).trim();
  // Neutralizar caracteres iniciales de fórmulas de hojas de cálculo
  while (/^[=+@\t\r]/.test(str) || /^-[A-Za-z=(]/.test(str)) {
    str = str.slice(1).trim();
  }
  if (str.length > maxLength) {
    str = str.slice(0, maxLength);
  }
  return str;
}

export function isValidYouTubeLink(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 300) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'youtu.be' ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com')
    );
  } catch {
    return false;
  }
}

export function sanitizeRowForTable(
  table: string,
  rawRow: Record<string, unknown>
): { ok: boolean; sanitized?: Record<string, unknown>; error?: string } {
  const row: Record<string, unknown> = { ...rawRow };

  if (table === 'lista_reproduccion' || table === 'historial_canciones') {
    if (row.youtube_url !== undefined) {
      if (!isValidYouTubeLink(row.youtube_url)) {
        return { ok: false, error: 'El enlace debe ser una URL válida de YouTube.' };
      }
      row.youtube_url = String(row.youtube_url).trim();
    }
    if (row.cantante !== undefined) {
      row.cantante = sanitizeSheetTextField(row.cantante, 80) || 'Invitado';
    }
    if (row.titulo !== undefined) {
      row.titulo = sanitizeSheetTextField(row.titulo, 220) || 'Pista de YouTube';
    }
  } else if (table === 'usuarios') {
    if (row.usuario !== undefined) {
      row.usuario = sanitizeSheetTextField(row.usuario, 60);
      if (!row.usuario) {
        return { ok: false, error: 'Nombre de usuario inválido.' };
      }
    }
    if (row.password !== undefined) {
      const pass = String(row.password);
      if (pass.length > 120) {
        return { ok: false, error: 'Contraseña excede la longitud máxima.' };
      }
      row.password = pass;
    }
  } else if (table === 'salas') {
    if (row.codigo_sala !== undefined) {
      row.codigo_sala = sanitizeSheetTextField(row.codigo_sala, 60);
    }
  } else if (table === 'log_ingresos') {
    if (row.usuario !== undefined) {
      row.usuario = sanitizeSheetTextField(row.usuario, 80) || 'Desconocido';
    }
    if (row.evento !== undefined) {
      row.evento = sanitizeSheetTextField(row.evento, 250);
    }
  }

  return { ok: true, sanitized: row };
}
