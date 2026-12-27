'use client';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

const DEFAULT_PUBLIC_ORIGIN = 'https://karaoke-en-linea.vercel.app';

export default function KaraokeQrPage() {
  const [baseOrigin, setBaseOrigin] = useState(DEFAULT_PUBLIC_ORIGIN);
  const [salaPin, setSalaPin] = useState('');
  const [targetRoute, setTargetRoute] = useState<'main' | 'remote'>('main');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.origin) {
      // Si se abre en producción o dominio propio usa el origen real; en localhost muestra el link público oficial de Vercel
      const origin = window.location.hostname === 'localhost'
        ? DEFAULT_PUBLIC_ORIGIN
        : window.location.origin;
      setBaseOrigin(origin);

      const params = new URLSearchParams(window.location.search);
      const preSala = params.get('usuario') || params.get('sala') || '';
      if (preSala) setSalaPin(preSala);
    }
  }, []);

  const targetUrl = (() => {
    const cleanBase = baseOrigin.replace(/\/$/, '');
    const cleanSala = salaPin.trim();
    if (targetRoute === 'remote') {
      return cleanSala
        ? `${cleanBase}/remote?sala=${encodeURIComponent(cleanSala.toUpperCase())}`
        : `${cleanBase}/remote`;
    }
    if (cleanSala) {
      return `${cleanBase}/?usuario=${encodeURIComponent(cleanSala)}`;
    }
    return cleanBase;
  })();

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(targetUrl, {
      width: 640,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: {
        dark: '#1e1b4b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [targetUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback
    }
  };

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    const suffix = salaPin.trim() ? `-${salaPin.trim().toLowerCase()}` : '';
    link.download = `qr-karaoke-saas${suffix}.png`;
    link.href = qrDataUrl;
    link.click();
  };

  return (
    <div className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-lg bg-gray-900 border border-purple-500/30 rounded-3xl p-8 shadow-[0_0_50px_rgba(147,51,234,0.2)] relative overflow-hidden print:shadow-none print:border-black print:bg-white print:text-black">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-purple-500 to-indigo-600 mb-4 shadow-lg print:hidden">
            <span className="text-3xl">🎤</span>
          </div>
          <h1 className="text-3xl font-black tracking-tight">
            KARAOKE <span className="text-purple-400 print:text-purple-700">SAAS</span>
          </h1>
          <p className="text-gray-400 text-sm mt-1 print:text-gray-700">
            Escanea el código QR con la cámara de tu celular para entrar y pedir tus canciones
          </p>
        </div>

        {/* Controles de personalización (no aparecen al imprimir) */}
        <div className="mb-6 space-y-3 print:hidden">
          <div className="grid grid-cols-2 gap-2 bg-gray-950 p-1.5 rounded-xl border border-gray-800">
            <button
              type="button"
              onClick={() => setTargetRoute('main')}
              className={`py-2 rounded-lg text-xs font-bold transition-colors ${
                targetRoute === 'main'
                  ? 'bg-purple-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Acceso Principal (TV / DJ)
            </button>
            <button
              type="button"
              onClick={() => setTargetRoute('remote')}
              className={`py-2 rounded-lg text-xs font-bold transition-colors ${
                targetRoute === 'remote'
                  ? 'bg-purple-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Invitados (/remote)
            </button>
          </div>

          {targetRoute === 'main' && (
            <div>
              <label className="block text-xs font-bold text-gray-400 mb-1">
                Opcional — Pre-cargar Sala / Usuario en el QR:
              </label>
              <input
                type="text"
                value={salaPin}
                onChange={(e) => setSalaPin(e.target.value)}
                placeholder="Ej: fambriones (déjalo vacío para acceso general)"
                className="w-full bg-gray-950 border border-gray-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-purple-500 outline-none"
              />
            </div>
          )}
        </div>

        {/* Tarjeta del Código QR */}
        <div className="bg-white p-6 rounded-2xl shadow-2xl mx-auto w-fit flex flex-col items-center">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Código QR de Acceso Karaoke SaaS"
              className="w-64 h-64 sm:w-72 sm:h-72 object-contain"
            />
          ) : (
            <div className="w-64 h-64 flex items-center justify-center text-gray-400 text-sm">
              Generando QR...
            </div>
          )}
          {salaPin.trim() && targetRoute === 'main' && (
            <span className="mt-2 px-3 py-1 rounded-full bg-purple-100 text-purple-900 font-black text-xs uppercase tracking-wider">
              SALA: {salaPin.trim().toUpperCase()}
            </span>
          )}
        </div>

        {/* Link directo */}
        <div className="mt-5 bg-gray-950 border border-gray-800 rounded-xl p-3 text-center print:bg-gray-100 print:border-gray-300">
          <p className="text-[11px] uppercase tracking-wider text-gray-500 font-bold mb-1">
            Enlace Directo
          </p>
          <a
            href={targetUrl}
            className="text-sm font-mono font-bold text-purple-300 hover:text-purple-200 break-all underline print:text-black print:no-underline"
          >
            {targetUrl}
          </a>
        </div>

        {/* Botones de acción */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-6 print:hidden">
          <button
            type="button"
            onClick={handleCopy}
            className="bg-gray-800 hover:bg-gray-700 text-white font-bold py-3 px-4 rounded-xl text-xs transition-colors"
          >
            {copied ? '✓ Enlace Copiado' : '📋 Copiar Link'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!qrDataUrl}
            className="bg-purple-600 hover:bg-purple-500 text-white font-bold py-3 px-4 rounded-xl text-xs transition-colors"
          >
            📥 Descargar PNG
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="col-span-2 sm:col-span-1 bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 px-4 rounded-xl text-xs transition-colors"
          >
            🖨️ Imprimir QR
          </button>
        </div>

        <div className="mt-5 text-center print:hidden">
          <a
            href="/"
            className="text-xs font-bold text-gray-400 hover:text-white transition-colors"
          >
            ← Volver al Sistema Principal
          </a>
        </div>
      </div>
    </div>
  );
}
