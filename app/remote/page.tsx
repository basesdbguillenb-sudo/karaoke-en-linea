'use client';

import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import YouTubeKaraokeSearch from '../../components/YouTubeKaraokeSearch';

export default function RemoteControl() {
  const [isAuth, setIsAuth] = useState(false);
  const [nombreInvitado, setNombreInvitado] = useState('');
  const [codigoSalaInput, setCodigoSalaInput] = useState('');
  const [salaPrellenadaPorQr, setSalaPrellenadaPorQr] = useState(false);
  const [usuarioActivo, setUsuarioActivo] = useState('');

  const [salaId, setSalaId] = useState<string | null>(null);
  const [codigoSalaActiva, setCodigoSalaActiva] = useState('');
  const [clienteIdSala, setClienteIdSala] = useState<string | null>(null);

  const [url, setUrl] = useState('');
  const [cantante, setCantante] = useState('');
  const [nombreCancion, setNombreCancion] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const fromQr = (params.get('sala') || params.get('usuario') || '').trim();
      if (fromQr) {
        setCodigoSalaInput(fromQr.toUpperCase());
        setSalaPrellenadaPorQr(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombreInvitado.trim() || !codigoSalaInput.trim()) return;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'guest_remote',
          nombreInvitado: nombreInvitado.trim(),
          codigoSala: codigoSalaInput.trim(),
        }),
      });
      const json = await res.json();
      if (json.ok && json.salaId) {
        setSalaId(json.salaId);
        setCodigoSalaActiva(json.codigoSala || codigoSalaInput.trim().toUpperCase());
        setClienteIdSala(json.clienteId || null);
        setIsAuth(true);
        setUsuarioActivo(json.nombreInvitado || nombreInvitado.trim());
        setCantante(json.nombreInvitado || nombreInvitado.trim());
      } else {
        setFeedback({
          message:
            json.error ||
            'Sala no encontrada. Escribe el PIN que aparece arriba en la TV (ej: GUILLEN3).',
          type: 'error',
        });
      }
    } catch {
      setFeedback({
        message: 'Error de conexión al entrar a la sala.',
        type: 'error',
      });
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setIsAuth(false);
    setSalaId(null);
  };

  const agregarCancion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !salaId) {
      setFeedback({ message: 'Selecciona o pega primero una canción de YouTube.', type: 'error' });
      return;
    }
    setIsSubmitting(true);

    try {
      let tituloFinal = nombreCancion.trim();
      if (!tituloFinal) {
        try {
          const res = await fetch(`https://noembed.com/embed?dataType=json&url=${url}`);
          const data = await res.json();
          tituloFinal = data.title || 'Pista de YouTube';
        } catch {
          tituloFinal = 'Pista de YouTube';
        }
      }

      const cantanteFinal = cantante.trim() || usuarioActivo;

      const { error: queueError } = await supabase.from('lista_reproduccion').insert([
        {
          sala_id: salaId,
          youtube_url: url,
          titulo: tituloFinal,
          cantante: cantanteFinal,
          estado: 'en_espera',
        },
      ]);

      if (queueError) {
        if (queueError.message?.includes('No autorizado')) {
          setFeedback({
            message: 'Tu sesión expiró. Ingresa nuevamente a la sala.',
            type: 'error',
          });
          setIsAuth(false);
          return;
        }
        setFeedback({
          message: `No se pudo enviar a la TV: ${queueError.message}`,
          type: 'error',
        });
        return;
      }

      if (clienteIdSala) {
        await supabase.from('historial_canciones').insert([
          {
            cliente_id: clienteIdSala,
            youtube_url: url,
            titulo: tituloFinal,
            cantante: cantanteFinal,
          },
        ]);
      }

      await supabase.from('log_ingresos').insert([
        {
          usuario: usuarioActivo,
          evento: `AÑADIÓ CANCIÓN EN ${codigoSalaActiva}: ${tituloFinal}`,
        },
      ]);

      setUrl('');
      setNombreCancion('');
      setFeedback({
        message: `¡Canción enviada a la TV (Sala ${codigoSalaActiva})! 🎤`,
        type: 'success',
      });
    } catch {
      setFeedback({ message: 'Hubo un error de red al enviar la pista.', type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-950 text-white p-4 relative">
        {feedback && (
          <div
            className={`fixed top-4 left-1/2 -translate-x-1/2 px-6 py-3 rounded-xl shadow-2xl z-50 font-bold text-white text-center w-11/12 max-w-md ${
              feedback.type === 'error'
                ? 'bg-red-600'
                : feedback.type === 'success'
                ? 'bg-green-600'
                : 'bg-blue-600'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <form
          onSubmit={handleLogin}
          className="bg-gray-900 p-8 rounded-2xl shadow-[0_0_25px_rgba(147,51,234,0.3)] border border-purple-500/30 w-full max-w-md"
        >
          <div className="text-center mb-8">
            <h1 className="text-3xl font-black tracking-widest text-white">DJ REMOTE</h1>
            <p className="text-purple-400 font-bold mt-2">Acceso Directo a Sala de TV 🎉</p>
          </div>

          <label className="block text-sm font-bold text-gray-300 mb-2">
            Tu Nombre (¿Quién canta?):
          </label>
          <input
            type="text"
            placeholder="Ej: Pablo"
            value={nombreInvitado}
            onChange={(e) => setNombreInvitado(e.target.value)}
            className="w-full mb-5 p-4 bg-black border border-gray-700 rounded-xl text-white outline-none focus:border-purple-500"
            required
          />

          <div className="flex items-center justify-between mb-2">
            <label className="block text-sm font-bold text-gray-300">
              PIN de la Sala (arriba en la TV):
            </label>
            {salaPrellenadaPorQr && codigoSalaInput && (
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-900/60 text-emerald-300 border border-emerald-700/50">
                ✓ Detectada por QR
              </span>
            )}
          </div>
          <input
            type="text"
            placeholder="Ej: GUILLEN3"
            value={codigoSalaInput}
            onChange={(e) => setCodigoSalaInput(e.target.value.toUpperCase())}
            className="w-full mb-2 p-4 bg-black border border-gray-700 rounded-xl text-white font-mono font-bold tracking-wider uppercase outline-none focus:border-purple-500"
            required
          />
          <p className="text-xs text-gray-400 mb-7">
            Míralo en el recuadro morado <strong>PIN: ...</strong> arriba a la derecha en la pantalla de TV.
          </p>

          <button
            type="submit"
            className="w-full bg-purple-600 hover:bg-purple-500 font-black py-4 rounded-xl text-lg shadow-lg transition-transform hover:scale-105"
          >
            Conectar con la TV
          </button>
        </form>
      </div>
    );
  }

  if (!salaId) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-950 text-white">
        Conectando a la Sala {codigoSalaActiva}...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white p-6 flex flex-col items-center relative">
      {feedback && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 px-6 py-3 rounded-xl shadow-2xl z-50 font-bold text-white text-center w-11/12 max-w-md ${
            feedback.type === 'error'
              ? 'bg-red-600'
              : feedback.type === 'success'
              ? 'bg-green-600'
              : 'bg-blue-600'
          }`}
        >
          {feedback.message}
        </div>
      )}

      <div className="w-full max-w-md bg-gray-900 rounded-2xl shadow-[0_0_20px_rgba(147,51,234,0.3)] border border-purple-500/30 overflow-hidden">
        <div className="bg-purple-600 p-6 text-center relative">
          <button
            onClick={handleLogout}
            className="absolute top-4 right-4 text-xs bg-purple-800 px-3 py-1 rounded font-bold hover:bg-purple-900"
          >
            Salir
          </button>
          <h1 className="text-2xl font-black tracking-widest text-white">DJ REMOTE</h1>
          <div className="flex items-center justify-center gap-2 mt-2 text-xs">
            <span className="bg-purple-900/80 border border-purple-300/30 px-2.5 py-1 rounded-full font-mono font-bold text-white">
              📺 Sala TV: {codigoSalaActiva}
            </span>
            <span className="bg-purple-900/80 border border-purple-300/30 px-2.5 py-1 rounded-full font-bold text-yellow-300">
              🎤 {usuarioActivo}
            </span>
          </div>
        </div>

        <form onSubmit={agregarCancion} className="p-6 space-y-5">
          <YouTubeKaraokeSearch
            currentUrl={url}
            onSelectTrack={(track) => {
              setUrl(track.url);
              setNombreCancion(track.title);
              setFeedback({
                message: '¡Enlace de karaoke cargado automáticamente!',
                type: 'info',
              });
            }}
          />

          <div>
            <label className="block text-sm font-bold text-purple-400 mb-2">
              1. Enlace de YouTube
            </label>
            <input
              type="url"
              required
              placeholder="Se llena solo al buscar arriba o pega el link..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className={`w-full bg-black border rounded-lg p-3 text-white focus:border-purple-500 outline-none ${
                url ? 'border-emerald-600/80' : 'border-gray-700'
              }`}
            />
          </div>

          <div>
            <label className="block text-sm font-bold text-purple-400 mb-2">
              2. ¿Quién canta?
            </label>
            <input
              type="text"
              value={cantante}
              onChange={(e) => setCantante(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded-lg p-3 text-white focus:border-purple-500 outline-none"
            />
            <p className="text-xs text-gray-500 mt-1">
              Lo pre-llenamos con tu nombre, pero puedes cambiarlo si cantas con alguien más.
            </p>
          </div>

          <div>
            <label className="block text-sm font-bold text-purple-400 mb-2">
              3. Nombre Canción (Opcional)
            </label>
            <input
              type="text"
              placeholder="Se llena automático al elegir arriba..."
              value={nombreCancion}
              onChange={(e) => setNombreCancion(e.target.value)}
              className="w-full bg-black border border-gray-700 rounded-lg p-3 text-white focus:border-purple-500 outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className={`w-full font-bold py-4 rounded-xl text-lg shadow-lg transition-transform ${
              isSubmitting ? 'bg-gray-600' : 'bg-purple-600 hover:scale-105'
            }`}
          >
            {isSubmitting ? 'Enviando a la TV...' : '🎵 Enviar Canción a la TV'}
          </button>
        </form>
      </div>
    </div>
  );
}