// Configuración centralizada de conexión con Google Sheets (Karaoke_SaaS_DB) y Google Apps Script

export const KARAOKE_SPREADSHEET_ID = '1vP53et5Mcjy3uKFTx2xIehHFeIhx2FO1HksfcftRmI0';
export const KARAOKE_SPREADSHEET_NAME = 'Karaoke_SaaS_DB';
export const KARAOKE_SPREADSHEET_URL = `https://docs.google.com/spreadsheets/d/${KARAOKE_SPREADSHEET_ID}/edit`;

/**
 * URL por defecto del Web App de Google Apps Script (termina en /exec).
 * Se puede configurar mediante:
 * 1) Variable de entorno GOOGLE_SCRIPT_URL o NEXT_PUBLIC_GOOGLE_SCRIPT_URL (recomendado en Vercel / .env.local)
 * 2) Directamente desde la tarjeta "Motor Google Sheets" en el Panel Administrativo
 * 3) Pegándola en esta constante DEFAULT_GOOGLE_SCRIPT_URL
 */
export const DEFAULT_GOOGLE_SCRIPT_URL: string =
  'https://script.google.com/macros/s/AKfycbyOBBkT1tKg1aT_FaQNlYC5crorwPEypXXfvQlLu40_IrLeJoLgw29INOhG5dSDW6W1/exec';

export const LOCAL_STORAGE_SCRIPT_URL_KEY = 'KARAOKE_GOOGLE_SCRIPT_URL';

/**
 * Valida estrictamente que una URL pertenezca a un Web App oficial de Google Apps Script
 * para prevenir cualquier riesgo de SSRF o errores de pegado.
 */
export function isValidGoogleScriptUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(?:\?.*)?$/.test(trimmed);
}

export function getBrowserSavedScriptUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(LOCAL_STORAGE_SCRIPT_URL_KEY) || '';
    return isValidGoogleScriptUrl(saved) ? saved.trim() : '';
  } catch {
    return '';
  }
}

export function setBrowserSavedScriptUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = url.trim();
    if (!trimmed) {
      window.localStorage.removeItem(LOCAL_STORAGE_SCRIPT_URL_KEY);
    } else if (isValidGoogleScriptUrl(trimmed)) {
      window.localStorage.setItem(LOCAL_STORAGE_SCRIPT_URL_KEY, trimmed);
    }
  } catch {
    // Ignorar errores de almacenamiento privado
  }
}
