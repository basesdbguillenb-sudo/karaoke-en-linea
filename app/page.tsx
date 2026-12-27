'use client';

import React, { useEffect, useState, useRef, memo, useCallback } from 'react';
import QRCode from 'qrcode';
import { supabase } from '../lib/supabaseClient';
import {
  DEFAULT_GOOGLE_SCRIPT_URL,
  KARAOKE_SPREADSHEET_NAME,
  KARAOKE_SPREADSHEET_URL,
  getBrowserSavedScriptUrl,
  setBrowserSavedScriptUrl,
} from '../lib/sheetsConfig';
import YouTubeKaraokeSearch, { SelectedYouTubeTrack } from '../components/YouTubeKaraokeSearch';

type Cancion = {
  id: string;
  sala_id: string;
  youtube_url: string;
  titulo: string;
  cantante: string;
  estado: 'en_espera' | 'reproduciendo' | 'completada';
  creado_en: string;
};

type Cliente = {
  id: string;
  usuario: string;
  password?: string;
  dias_asignados: number;
  tarifa_diaria: number;
  fecha_activacion: string | null;
};

const extraerYouTubeId = (url: string) => {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
};

const obtenerTituloYouTube = async (url: string) => {
  try {
     const res = await fetch(`https://noembed.com/embed?dataType=json&url=${url}`);
     const data = await res.json();
     return data.title || 'Pista de YouTube';
  } catch (error) {
     return 'Pista de YouTube';
  }
};

const calcularHorasRestantes = (fecha_activacion: string | null, dias_asignados: number) => {
  if (!fecha_activacion) return dias_asignados * 24;
  const inicio = new Date(fecha_activacion).getTime();
  const ahora = new Date().getTime();
  const horasTranscurridas = (ahora - inicio) / (1000 * 60 * 60);
  const horasTotales = dias_asignados * 24;
  return Math.max(0, horasTotales - horasTranscurridas);
};

const Toast = ({ message, type, onClose }: { message: string, type: 'success' | 'error' | 'info', onClose: () => void }) => {
  useEffect(() => {
    const timer = setTimeout(onClose, 4000);
    return () => clearTimeout(timer);
  }, [onClose]);

  const bgColors = {
    success: 'bg-green-600',
    error: 'bg-red-600',
    info: 'bg-blue-600'
  };

  return (
    <div className={`fixed top-4 left-1/2 transform -translate-x-1/2 px-6 py-3 rounded-xl shadow-2xl z-[10000] font-bold text-white text-center w-11/12 max-w-md animate-in slide-in-from-top-5 fade-in duration-300 ${bgColors[type]}`}>
      {message}
    </div>
  );
};

const ReproductorNativo = memo(({
  videoId,
  onEnd,
  visible,
  cancionActual,
  cola = [],
}: {
  videoId: string | null;
  onEnd: () => void;
  visible: boolean;
  cancionActual?: Cancion | null;
  cola?: Cancion[];
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const onEndRef = useRef(onEnd);
  const videoIdRef = useRef(videoId);
  const visibleRef = useRef(visible);

  useEffect(() => { onEndRef.current = onEnd; }, [onEnd]);
  useEffect(() => {
    videoIdRef.current = videoId;
    visibleRef.current = visible;
  }, [videoId, visible]);

  useEffect(() => {
    if (!containerRef.current || playerRef.current) return; 
    
    containerRef.current.innerHTML = '';
    const playerId = `yt-player-persistent`;
    const playerDiv = document.createElement('div');
    playerDiv.id = playerId;
    playerDiv.className = "w-full h-full absolute top-0 left-0";
    containerRef.current.appendChild(playerDiv);

    const initPlayer = () => {
      playerRef.current = new (window as any).YT.Player(playerId, {
        playerVars: { autoplay: 1, controls: 1, fs: 1, rel: 0, origin: typeof window !== 'undefined' ? window.location.origin : '*' },
        events: {
          onReady: (event: any) => {
            if (videoIdRef.current && visibleRef.current) event.target.loadVideoById(videoIdRef.current);
          },
          onStateChange: (event: any) => {
            if (event.data === 0) onEndRef.current();
          }
        }
      });
    };

    if ((window as any).YT && (window as any).YT.Player) {
      initPlayer();
    } else {
      const listener = () => initPlayer();
      window.addEventListener('YouTubeAPIReady', listener);
      if (!(window as any).onYouTubeIframeAPIReady) {
        (window as any).onYouTubeIframeAPIReady = () => { window.dispatchEvent(new Event('YouTubeAPIReady')); };
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
    }
  }, []); 

  useEffect(() => {
    if (playerRef.current && playerRef.current.loadVideoById) {
      if (visible && videoId) {
        playerRef.current.loadVideoById(videoId); 
      } else if (!visible) {
        playerRef.current.pauseVideo(); 
      }
    }
  }, [videoId, visible]);

  const siguientePrincipal = cola.length > 0 ? cola[0] : null;
  const siguientesAdicionales = cola.slice(1, 4);
  const restantesEnFila = Math.max(0, cola.length - 4);

  return (
    <div className={`fixed top-0 left-0 w-screen h-screen z-[9999] bg-black transition-opacity duration-500 ${visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}>
        {/* Barra Superior en Reproducción: Listado de siguientes turnos */}
        <div className="absolute top-0 left-0 right-0 z-[10000] pointer-events-none px-4 sm:px-8 pt-3 pb-6 bg-gradient-to-b from-black/95 via-gray-950/75 to-transparent">
          <div className="flex items-center gap-3 overflow-hidden">
            {cancionActual && (
              <div className="bg-purple-950/85 backdrop-blur-md border border-purple-500/60 rounded-xl px-3.5 py-2 shrink-0 max-w-[220px] shadow-lg">
                <p className="text-[10px] font-black uppercase tracking-widest text-purple-300">
                  Cantando Ahora
                </p>
                <p className="text-sm font-black text-white truncate">
                  🎤 {cancionActual.cantante || 'Invitado'}
                </p>
              </div>
            )}

            {siguientePrincipal ? (
              <div className="flex items-center gap-2.5 overflow-hidden flex-1">
                <div className="bg-amber-950/90 backdrop-blur-md border-2 border-yellow-400/90 rounded-xl px-4 py-1.5 shrink-0 max-w-xs sm:max-w-md shadow-[0_0_20px_rgba(250,204,21,0.3)]">
                  <p className="text-[10px] font-black uppercase tracking-widest text-yellow-300">
                    👉 Siguiente Canción (Turno #1)
                  </p>
                  <p className="text-sm sm:text-base font-black text-yellow-400 truncate">
                    🎤 {siguientePrincipal.cantante || 'Invitado'}{' '}
                    <span className="text-xs font-semibold text-gray-200">
                      — {siguientePrincipal.titulo}
                    </span>
                  </p>
                </div>

                {siguientesAdicionales.map((item, idx) => (
                  <div
                    key={item.id}
                    className="hidden md:block bg-gray-900/85 backdrop-blur-md border border-gray-700/80 rounded-xl px-3.5 py-1.5 shrink-0 max-w-[220px]"
                  >
                    <p className="text-[10px] font-bold uppercase tracking-wider text-purple-300">
                      Turno #{idx + 2}
                    </p>
                    <p className="text-xs font-black text-white truncate">
                      🎤 {item.cantante || 'Invitado'}
                    </p>
                    <p className="text-[10px] text-gray-300 truncate">{item.titulo}</p>
                  </div>
                ))}

                {restantesEnFila > 0 && (
                  <div className="hidden lg:flex items-center bg-purple-900/85 border border-purple-500/50 text-purple-100 text-xs font-black px-3 py-2 rounded-xl shrink-0">
                    +{restantesEnFila} más en cola
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-gray-900/80 backdrop-blur-md border border-gray-700/70 rounded-xl px-4 py-2">
                <p className="text-xs font-bold text-gray-300">
                  Siguiente turno: <span className="text-yellow-400">Pista libre</span> — pide la próxima canción desde DJ Remote
                </p>
              </div>
            )}
          </div>
        </div>

        <div ref={containerRef} className="w-full h-full relative" />
        <button 
          onClick={() => onEndRef.current()}
          className="absolute bottom-10 right-10 bg-red-600 hover:bg-red-500 text-white font-bold py-4 px-8 rounded-full shadow-[0_0_20px_rgba(220,38,38,0.9)] transition-all hover:scale-110 z-[10000] text-xl"
        >
          ⏭ Saltar Pista
        </button>
    </div>
  );
});
ReproductorNativo.displayName = 'ReproductorNativo';

function TvScreen({ cliente, onLogout }: { cliente: Cliente, onLogout: () => void }) {
  const [salaId, setSalaId] = useState<string | null>(null);
  const [codigoSala] = useState<string>(cliente.usuario.toUpperCase());
  const [cola, setCola] = useState<Cancion[]>([]);
  const [cancionActual, setCancionActual] = useState<Cancion | null>(null);
  const [haInteractuado, setHaInteractuado] = useState(false);
  const [fase, setFase] = useState<'espera' | 'anunciando' | 'cantando' | 'calificando'>('espera');
  const [puntaje, setPuntaje] = useState<number | null>(null);
  const [horasRestantes, setHorasRestantes] = useState(calcularHorasRestantes(cliente.fecha_activacion, cliente.dias_asignados));
  const [qrSalaDataUrl, setQrSalaDataUrl] = useState('');

  useEffect(() => {
    const origin =
      typeof window !== 'undefined' && window.location.hostname !== 'localhost'
        ? window.location.origin
        : 'https://karaoke-en-linea.vercel.app';
    const guestRoomUrl = `${origin.replace(/\/$/, '')}/remote?sala=${encodeURIComponent(codigoSala)}`;
    QRCode.toDataURL(guestRoomUrl, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#1e1b4b', light: '#ffffff' },
    })
      .then((url) => setQrSalaDataUrl(url))
      .catch(() => {});
  }, [codigoSala]);

  useEffect(() => {
    const timer = setInterval(() => {
      setHorasRestantes(calcularHorasRestantes(cliente.fecha_activacion, cliente.dias_asignados));
    }, 60000); 
    return () => clearInterval(timer);
  }, [cliente]);

  useEffect(() => {
    let isMounted = true;
    const inicializarSala = async () => {
      const { data: salas, error } = await supabase.from('salas').select('*').eq('cliente_id', cliente.id).limit(1);
      if (error?.message?.includes('No autorizado')) {
        onLogout();
        return;
      }
      if (!salas || salas.length === 0) {
        const { data: nuevaSala } = await supabase.from('salas').insert([{ codigo_sala: codigoSala, cliente_id: cliente.id }]).select('*').limit(1);
        if (isMounted && nuevaSala && nuevaSala.length > 0) setSalaId(nuevaSala[0].id);
      } else {
        if (isMounted) setSalaId(salas[0].id);
      }
    };
    inicializarSala();
    return () => { isMounted = false; };
  }, [codigoSala, cliente.id, onLogout]);

  useEffect(() => {
    if (!salaId) return;
    const cargarCola = async () => {
      const { data, error } = await supabase.from('lista_reproduccion').select('*').eq('sala_id', salaId).order('creado_en', { ascending: true });
      if (error?.message?.includes('No autorizado')) {
        onLogout();
        return;
      }
      if (data) {
        const pendientes = data.filter((c: Cancion) => c.estado === 'en_espera');
        const actual = data.find((c: Cancion) => c.estado === 'reproduciendo');
        setCola(pendientes);
        
        if (actual) {
           setCancionActual(actual);
           setFase(prev => prev === 'espera' ? 'anunciando' : prev);
        } else if (pendientes.length > 0 && !actual) {
           await supabase.from('lista_reproduccion').update({ estado: 'reproduciendo' }).eq('id', pendientes[0].id);
        } else {
           setCancionActual(null);
           setFase('espera');
        }
      }
    };
    
    cargarCola();
    const channel = supabase.channel(`sala_${salaId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lista_reproduccion', filter: `sala_id=eq.${salaId}` }, () => cargarCola())
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [salaId, onLogout]);

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (fase === 'anunciando') {
      timer = setTimeout(() => setFase('cantando'), 5000);
    } else if (fase === 'calificando') {
      timer = setTimeout(async () => {
        setFase('espera');
        if (cancionActual) {
          await supabase.from('lista_reproduccion').update({ estado: 'completada' }).eq('id', cancionActual.id);
        }
      }, 5000);
    }
    return () => clearTimeout(timer);
  }, [fase, cancionActual]);

  const procesarFinDeCancion = useCallback(() => {
    setPuntaje(Math.floor(Math.random() * 26) + 75);
    setFase('calificando');
  }, []);

  const iniciarPantallaCompleta = () => {
    setHaInteractuado(true);
    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => console.warn('Bloqueo de pantalla completa'));
    }
  };

  if (horasRestantes <= 0) {
    return (
      <div className="flex h-screen w-full bg-red-950 items-center justify-center flex-col text-white">
        <h1 className="text-5xl font-black text-red-500 mb-4">TIEMPO AGOTADO</h1>
        <p className="text-xl mb-8">Tu suscripción ha finalizado. Por favor, contacta al administrador.</p>
        <button onClick={onLogout} className="bg-gray-800 p-4 rounded-xl font-bold">Cerrar Sesión</button>
      </div>
    );
  }

  if (!haInteractuado) {
    return (
      <div className="flex h-screen w-full bg-gray-950 items-center justify-center flex-col text-white">
        <h1 className="text-5xl font-black text-purple-500 mb-8 tracking-widest text-center">KARAOKE SESSIONS</h1>
        <button onClick={iniciarPantallaCompleta} className="bg-purple-600 py-5 px-12 rounded-full text-2xl font-bold shadow-[0_0_40px_rgba(147,51,234,0.8)] hover:scale-110 transition-all">
          🎵 Iniciar Pantalla Principal
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-gray-900 text-white font-sans overflow-hidden">
      <ReproductorNativo
        videoId={cancionActual ? extraerYouTubeId(cancionActual.youtube_url) : null}
        onEnd={procesarFinDeCancion}
        visible={fase === 'cantando'}
        cancionActual={cancionActual}
        cola={cola}
      />

      <div className="flex-1 flex flex-col p-6 relative">
        <div className="flex justify-between items-center mb-6 bg-gray-800 p-4 rounded-xl border border-gray-700">
          <h1 className="text-3xl font-bold text-purple-400">KARAOKE SESSIONS</h1>
          <div className="flex gap-4 items-center">
            <span className="text-green-400 font-mono">Tiempo Restante: {Math.floor(horasRestantes)}h {Math.floor((horasRestantes % 1) * 60)}m</span>
            <div className="bg-purple-600 px-6 py-2 rounded-lg text-xl font-mono font-bold">PIN: {codigoSala}</div>
            <a
              href={`/qr?usuario=${encodeURIComponent(cliente.usuario)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-gray-700 hover:bg-gray-600 px-3.5 py-2 rounded-lg text-sm font-bold text-purple-200 transition-colors"
              title="Abrir Código QR de esta sala"
            >
              📱 QR
            </a>
            <button onClick={onLogout} className="text-sm text-gray-400 hover:text-white">Salir</button>
          </div>
        </div>
        
        <div className={`flex-1 bg-black rounded-xl overflow-hidden shadow-2xl relative border border-gray-800 flex items-center justify-center`}>
          {fase === 'anunciando' && cancionActual && (
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-900 via-purple-900 to-black flex flex-col items-center justify-center z-50 animate-in zoom-in-95">
              <h2 className="text-6xl font-bold text-purple-300 mb-6 tracking-widest">¡PREPÁRATE!</h2>
              <div className="text-[100px] font-black text-white mb-10 drop-shadow-[0_0_30px_rgba(255,255,255,0.7)]">🎤 {cancionActual.cantante}</div>
              <p className="text-4xl text-yellow-400 font-bold mt-4">{cancionActual.titulo}</p>
            </div>
          )}
          {fase === 'calificando' && puntaje !== null && (
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-900 to-purple-900 flex flex-col items-center justify-center z-50">
              <h2 className="text-6xl font-bold text-white mb-6">¡CANCIÓN TERMINADA!</h2>
              <div className="text-[180px] font-black text-yellow-400 drop-shadow-[0_0_40px_rgba(250,204,21,0.8)] animate-bounce">{puntaje}</div>
            </div>
          )}
          {fase === 'espera' && (
            <div className="text-center text-gray-400 flex flex-col items-center px-6">
               <div className="text-6xl mb-3 animate-bounce">🎤</div>
               <p className="text-4xl font-semibold mb-2 text-gray-200">Pista Libre</p>
               <p className="text-xl mb-6 text-gray-400">Escanea el QR con tu celular o entra al DJ Remote con el PIN <span className="text-purple-400 font-mono font-black">{codigoSala}</span></p>
               {qrSalaDataUrl && (
                 <div className="bg-white p-3.5 rounded-2xl shadow-[0_0_35px_rgba(147,51,234,0.4)] flex flex-col items-center">
                   <img src={qrSalaDataUrl} alt={`QR Sala ${codigoSala}`} className="w-40 h-40 object-contain" />
                   <span className="mt-1.5 text-[11px] font-black uppercase tracking-wider text-purple-900">
                     SALA: {codigoSala}
                   </span>
                 </div>
               )}
            </div>
          )}
        </div>
      </div>

      <div className="w-[400px] bg-gray-800 border-l border-gray-700 p-6 flex flex-col z-10">
        <h2 className="text-2xl font-bold mb-6 border-b border-gray-700 pb-4">Cola de Reproducción</h2>
        <div className="flex-1 overflow-y-auto space-y-4 pr-2 custom-scrollbar">
           {cancionActual && fase !== 'espera' && (
              <div className="p-4 bg-purple-900/60 border-2 border-purple-500 rounded-xl">
                <p className="text-xs text-purple-300 font-bold uppercase">{fase === 'anunciando' ? 'Siguiente en cantar' : 'Calificando a'}</p>
                <p className="font-black text-xl text-yellow-400">🎤 {cancionActual.cantante}</p>
                <p className="font-medium text-sm text-white line-clamp-2">{cancionActual.titulo}</p>
              </div>
           )}
           {cola.map((cancion, index) => (
             <div key={cancion.id} className="p-4 bg-gray-700/50 rounded-xl flex items-center gap-4">
                <span className="text-purple-400 font-black text-xl w-6 text-center">{index + 1}</span>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-yellow-400 text-sm truncate">🎤 {cancion.cantante}</p>
                  <p className="font-medium text-xs text-gray-300 line-clamp-2">{cancion.titulo}</p>
                </div>
             </div>
           ))}
        </div>
      </div>
    </div>
  );
}

function RemoteDashboard({ cliente, onLogout }: { cliente: Cliente, onLogout: () => void }) {
  const [url, setUrl] = useState('');
  const [cantante, setCantante] = useState('');
  const [salaId, setSalaId] = useState<string | null>(null);
  const [historial, setHistorial] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [toast, setToast] = useState<{ message: string, type: 'success' | 'error' | 'info' } | null>(null);
  const [tituloPrecargado, setTituloPrecargado] = useState<{ url: string; title: string } | null>(null);
  const cantanteInputRef = useRef<HTMLInputElement>(null);

  const fetchHistorial = async (id: string) => {
     try {
       const { data, error } = await supabase.from('historial_canciones').select('*').eq('cliente_id', id).order('id', { ascending: false });
       if (data && !error) setHistorial(data);
     } catch (e) { console.error("Error al cargar historial", e); }
  };

  useEffect(() => {
    let isMounted = true; 
    const cargarDatos = async () => {
      try {
        if (!cliente?.id) return;

        let { data: salas, error: salasError } = await supabase.from('salas').select('*').eq('cliente_id', cliente.id).limit(1);
        if (salasError?.message?.includes('No autorizado')) {
          onLogout();
          return;
        }
        let sala = salas && salas.length > 0 ? salas[0] : null;
        
        if (!sala) {
          const { data: nuevaSala } = await supabase.from('salas')
            .insert([{ codigo_sala: cliente.usuario.toUpperCase(), cliente_id: cliente.id }])
            .select('*'); 
            
          if (nuevaSala && nuevaSala.length > 0) {
             sala = nuevaSala[0];
          } else {
             const { data: salaForzada } = await supabase.from('salas').select('*').eq('cliente_id', cliente.id).limit(1);
             if (salaForzada && salaForzada.length > 0) sala = salaForzada[0];
          }
        }
        
        if (isMounted && sala && sala.id) {
           setSalaId(sala.id);
        } else if (isMounted) {
           setToast({ message: "No se pudo sincronizar la sala. Intenta recargar.", type: 'error' });
        }
        
        await fetchHistorial(cliente.id);
      } catch (err) {
         console.error("Error de ejecución:", err);
      }
    };
    
    cargarDatos();
    return () => { isMounted = false; };
  }, [cliente.id, cliente.usuario, onLogout]);

  const seleccionarPistaDeYouTube = (track: SelectedYouTubeTrack) => {
    setUrl(track.url);
    setTituloPrecargado({ url: track.url, title: track.title });
    setToast({ message: "¡Enlace copiado y pegado automáticamente!", type: 'info' });
    if (!cantante.trim()) {
      setTimeout(() => cantanteInputRef.current?.focus(), 80);
    }
  };

  const enviarCancion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salaId) {
      setToast({ message: "La sala no está conectada. Espera unos segundos.", type: 'error' });
      return;
    }
    if (!url || !cantante) {
      setToast({ message: "Por favor completa la URL y el nombre.", type: 'error' });
      return;
    }

    const tituloReal =
      tituloPrecargado && tituloPrecargado.url === url
        ? tituloPrecargado.title
        : await obtenerTituloYouTube(url);
    
    const { error: errorCola } = await supabase.from('lista_reproduccion').insert([{ 
      sala_id: salaId, youtube_url: url, titulo: tituloReal, cantante, estado: 'en_espera' 
    }]);

    if (errorCola) {
      setToast({ message: `Error TV: ${errorCola.message}`, type: 'error' });
      return;
    }

    const { error: errorHist } = await supabase.from('historial_canciones').insert([{
      cliente_id: cliente.id, youtube_url: url, titulo: tituloReal, cantante: cantante
    }]);

    if (errorHist && errorHist.message) {
      console.error("Fallo real DB Historial:", errorHist.message);
      setToast({ message: `Error Historial: ${errorHist.message}`, type: 'error' });
    } else {
      setToast({ message: "¡Canción enviada y guardada en tu historial!", type: 'success' });
    }

    setUrl('');
    setCantante('');
    setTituloPrecargado(null);
    await fetchHistorial(cliente.id);
  };

  const cargarDesdeHistorial = (h: any) => {
    setUrl(h.youtube_url);
    if (h.titulo) setTituloPrecargado({ url: h.youtube_url, title: h.titulo });
    if (h.cantante) setCantante(h.cantante);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setToast({ message: "Pista cargada lista para enviar", type: 'info' });
  };

  const cancionesFiltradas = historial.filter(h => 
    (h.titulo && h.titulo.toLowerCase().includes(searchTerm.toLowerCase())) || 
    (h.cantante && h.cantante.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  return (
    <div className="min-h-screen bg-gray-900 text-white p-6 max-w-md mx-auto relative pb-20">
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

      <div className="flex justify-between items-center mb-8 pt-4">
        <h1 className="text-2xl font-black tracking-widest text-purple-400">DJ REMOTE</h1>
        <button onClick={onLogout} className="text-sm bg-gray-800 px-4 py-2 rounded-lg font-bold hover:bg-gray-700 transition-colors">Salir</button>
      </div>

      <form onSubmit={enviarCancion} className="bg-gray-800 p-6 rounded-2xl shadow-[0_0_20px_rgba(0,0,0,0.5)] mb-8 border border-gray-700">
        <YouTubeKaraokeSearch
          currentUrl={url}
          onSelectTrack={seleccionarPistaDeYouTube}
        />

        <div className="mb-5">
          <label className="block text-sm font-bold mb-2 text-gray-300">🔗 Enlace de YouTube</label>
          <input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} className={`w-full bg-gray-950 border rounded-lg p-3 text-white focus:border-purple-500 focus:ring-1 focus:ring-purple-500 outline-none transition-all ${url ? 'border-emerald-600/80' : 'border-gray-700'}`} placeholder="Se pega automático al elegir arriba o pega tu link..." />
        </div>
        <div className="mb-6">
          <label className="block text-sm font-bold mb-2 text-gray-300">🎤 Nombre / Cantante</label>
          <input ref={cantanteInputRef} type="text" required value={cantante} onChange={(e) => setCantante(e.target.value)} className="w-full bg-gray-950 border border-gray-700 rounded-lg p-3 text-white focus:border-purple-500 focus:ring-1 focus:ring-purple-500 outline-none transition-all" placeholder="¿Quién va a cantar?" />
        </div>
        <button type="submit" className="w-full bg-purple-600 hover:bg-purple-500 font-black tracking-wider py-4 rounded-xl text-lg shadow-[0_0_15px_rgba(147,51,234,0.4)] transition-transform hover:scale-105 active:scale-95">
          ENVIAR A PANTALLA
        </button>
      </form>

      <div className="bg-gray-800 p-5 rounded-2xl shadow-[0_0_20px_rgba(0,0,0,0.5)] border border-gray-700 flex flex-col h-[400px]">
        <h2 className="text-xl font-bold mb-4 text-white flex items-center justify-between">
          Historial Inteligente
          <span className="text-2xl">🔍</span>
        </h2>
        
        <input 
          type="text"
          placeholder="Busca una pista o cantante anterior..." 
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full bg-gray-950 border border-gray-700 text-white text-sm p-3 rounded-lg outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all mb-4"
        />
        
        <div className="space-y-3 overflow-y-auto flex-1 pr-2 custom-scrollbar">
          {cancionesFiltradas.length > 0 ? (
            cancionesFiltradas.map((h) => (
              <div key={h.id} onClick={() => cargarDesdeHistorial(h)} className="bg-gray-900 p-4 rounded-xl border border-gray-700 cursor-pointer hover:border-purple-500 hover:bg-gray-800 transition-all group">
                <div className="flex justify-between items-center mb-1">
                   <span className="text-xs text-purple-400 font-bold uppercase tracking-wider group-hover:text-purple-300">🎤 {h.cantante || 'Invitado'}</span>
                   <span className="text-[10px] text-gray-500 bg-gray-800 px-2 py-1 rounded group-hover:bg-purple-900/50 group-hover:text-purple-200 transition-colors">Tocar para cargar</span>
                </div>
                <p className="font-bold text-yellow-400 line-clamp-1 group-hover:text-yellow-300">{h.titulo}</p>
              </div>
            ))
          ) : (
            <div className="flex flex-col items-center justify-center h-full opacity-50">
               <span className="text-4xl mb-2">📭</span>
               <p className="text-center text-sm font-medium">No se encontraron pistas.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AdminDashboard({ onLogout }: { onLogout: () => void }) {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [nuevoUsuario, setNuevoUsuario] = useState('');
  const [nuevoPassword, setNuevoPassword] = useState('');
  const [dias, setDias] = useState(1);
  const [tarifa, setTarifa] = useState(10);
  
  const [nuevoAdminPassword, setNuevoAdminPassword] = useState('');
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [editDatos, setEditDatos] = useState<Partial<Cliente>>({});
  
  const [toast, setToast] = useState<{ message: string, type: 'success' | 'error' | 'info' } | null>(null);
  const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean, idToDelete: string | null, userName: string }>({ isOpen: false, idToDelete: null, userName: '' });

  const [scriptUrlInput, setScriptUrlInput] = useState('');
  const [sheetsInfo, setSheetsInfo] = useState<{
    configured: boolean;
    mode: string;
    scriptUrlMasked: string;
    tables: Record<string, number> | null;
  }>({ configured: false, mode: 'checking', scriptUrlMasked: '', tables: null });
  const [isConnectingSheets, setIsConnectingSheets] = useState(false);
  const [isMigratingSheets, setIsMigratingSheets] = useState(false);

  const verificarEstadoSheets = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      const localUrl = getBrowserSavedScriptUrl();
      if (localUrl) headers['x-google-script-url'] = localUrl;
      const res = await fetch('/api/sheets?ping=1', { headers, cache: 'no-store' });
      const data = await res.json();
      setSheetsInfo({
        configured: Boolean(data.configured),
        mode: data.mode || 'supabase_fallback',
        scriptUrlMasked: data.scriptUrlMasked || '',
        tables: data.tables || null,
      });
    } catch {
      // Silencioso para no interrumpir la operación del panel
    }
  }, []);

  useEffect(() => {
    setScriptUrlInput(getBrowserSavedScriptUrl() || DEFAULT_GOOGLE_SCRIPT_URL);
    cargarClientes();
    verificarEstadoSheets();
  }, [verificarEstadoSheets]);

  const conectarGoogleScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scriptUrlInput.trim()) return;
    setIsConnectingSheets(true);
    try {
      const res = await fetch('/api/sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_script_url', scriptUrl: scriptUrlInput.trim() }),
      });
      const json = await res.json();
      if (!json.ok || json.error) {
        setToast({ message: json?.error?.message || 'Error al verificar Google Apps Script', type: 'error' });
      } else {
        setBrowserSavedScriptUrl(scriptUrlInput.trim());
        setToast({ message: `¡Conectado a ${KARAOKE_SPREADSHEET_NAME} con éxito!`, type: 'success' });
        await verificarEstadoSheets();
        await cargarClientes();
      }
    } catch (err: any) {
      setToast({ message: err?.message || 'Fallo de red al conectar Google Script', type: 'error' });
    } finally {
      setIsConnectingSheets(false);
    }
  };

  const migrarTablasASheets = async () => {
    setIsMigratingSheets(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const localUrl = getBrowserSavedScriptUrl();
      if (localUrl) headers['x-google-script-url'] = localUrl;

      const res = await fetch('/api/sheets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'migrate_from_supabase',
          scriptUrl: scriptUrlInput.trim() || localUrl || undefined,
        }),
      });
      const json = await res.json();
      if (json.error) {
        setToast({ message: `Error migrando: ${json.error.message}`, type: 'error' });
      } else {
        const counts = json.data || {};
        const total = Object.values(counts).reduce((a: number, b: any) => a + Number(b || 0), 0);
        setToast({ message: `¡Migración exitosa! ${total} registros cargados en ${KARAOKE_SPREADSHEET_NAME}.`, type: 'success' });
        await verificarEstadoSheets();
        await cargarClientes();
      }
    } catch (err: any) {
      setToast({ message: err?.message || 'Error al ejecutar migración', type: 'error' });
    } finally {
      setIsMigratingSheets(false);
    }
  };

  const cargarClientes = async () => {
    // Excluimos al usuario 'admin' de la lista de clientes visibles
    const { data } = await supabase.from('usuarios').select('*').neq('usuario', 'admin').order('fecha_activacion', { ascending: false });
    if (data) setClientes(data as Cliente[]);
  };

  const registrarCliente = async (e: React.FormEvent) => {
    e.preventDefault();
    await supabase.from('usuarios').insert([{
      usuario: nuevoUsuario, password: nuevoPassword, dias_asignados: dias, tarifa_diaria: tarifa, fecha_activacion: null
    }]);
    setToast({ message: "¡Cliente Registrado con éxito!", type: 'success' });
    setNuevoUsuario(''); setNuevoPassword(''); setDias(1);
    cargarClientes();
  };

  const actualizarPasswordMaestra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nuevoAdminPassword) return;

    // Buscamos si el usuario admin ya existe en la base de datos
    const { data } = await supabase.from('usuarios').select('id').eq('usuario', 'admin').limit(1);

    if (data && data.length > 0) {
      // Si existe, lo actualizamos
      await supabase.from('usuarios').update({ password: nuevoAdminPassword }).eq('id', data[0].id);
    } else {
      // Si no existe, lo creamos para que el sistema lo empiece a leer
      await supabase.from('usuarios').insert([{
        usuario: 'admin',
        password: nuevoAdminPassword,
        dias_asignados: 9999,
        tarifa_diaria: 0,
        fecha_activacion: new Date().toISOString()
      }]);
    }

    setToast({ message: "¡Contraseña de Administrador actualizada exitosamente!", type: 'success' });
    setNuevoAdminPassword('');
  };

  const iniciarEdicion = (c: Cliente) => {
    setEditandoId(c.id);
    setEditDatos(c);
  };

  const guardarEdicion = async () => {
    if (!editandoId) return;
    await supabase.from('usuarios').update({
      usuario: editDatos.usuario,
      password: editDatos.password,
      dias_asignados: editDatos.dias_asignados,
      tarifa_diaria: editDatos.tarifa_diaria
    }).eq('id', editandoId);
    
    setEditandoId(null);
    cargarClientes();
    setToast({ message: "Usuario actualizado correctamente", type: 'success' });
  };

  const solicitarEliminacion = (id: string, usuario: string) => {
    setConfirmModal({ isOpen: true, idToDelete: id, userName: usuario });
  };

  const confirmarEliminacion = async () => {
    if (confirmModal.idToDelete) {
      await supabase.from('usuarios').delete().eq('id', confirmModal.idToDelete);
      cargarClientes();
      setToast({ message: `Usuario ${confirmModal.userName} eliminado definitivamente.`, type: 'info' });
    }
    setConfirmModal({ isOpen: false, idToDelete: null, userName: '' });
  };

  const ingresosTotales = clientes.reduce((acc, curr) => acc + (curr.dias_asignados * curr.tarifa_diaria), 0);

  return (
    <div className="min-h-screen bg-gray-950 text-white p-8 relative">
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      
      {/* Modal Personalizado */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[50000] p-4">
          <div className="bg-gray-900 border border-gray-700 p-8 rounded-2xl max-w-md w-full shadow-[0_0_40px_rgba(220,38,38,0.3)] animate-in zoom-in-95">
            <h3 className="text-2xl font-black text-red-500 mb-4">¿Eliminar Usuario?</h3>
            <p className="text-gray-300 mb-8 leading-relaxed">
              Estás a punto de borrar permanentemente a <span className="font-bold text-white">"{confirmModal.userName}"</span>. 
              Esto destruirá su sala de TV y borrará todo el historial asociado. Esta acción no se puede deshacer.
            </p>
            <div className="flex gap-4">
              <button onClick={() => setConfirmModal({ isOpen: false, idToDelete: null, userName: '' })} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-bold py-3 rounded-xl transition-colors">
                Cancelar
              </button>
              <button onClick={confirmarEliminacion} className="flex-1 bg-red-600 hover:bg-red-500 text-white font-bold py-3 rounded-xl shadow-lg transition-transform hover:scale-105 active:scale-95">
                Sí, Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto">
        <div className="flex flex-wrap justify-between items-center mb-10 border-b border-gray-800 pb-4 gap-3">
          <h1 className="text-4xl font-black tracking-widest text-purple-500 drop-shadow-[0_0_15px_rgba(147,51,234,0.4)]">KARAOKE ADMIN</h1>
          <div className="flex items-center gap-3">
            <a href="/qr" target="_blank" rel="noopener noreferrer" className="bg-purple-600 hover:bg-purple-500 px-5 py-2 rounded-lg font-bold transition-colors text-sm shadow-lg">📱 Link y Código QR</a>
            <button onClick={onLogout} className="bg-gray-800 px-6 py-2 rounded-lg font-bold hover:bg-gray-700 transition-colors">Salir del Sistema</button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
          
          {/* Columna Izquierda: Controles */}
          <div className="space-y-6">
            
            {/* Tarjeta de Nueva Suscripción */}
            <div className="bg-gray-900 p-6 rounded-2xl border border-gray-800 shadow-2xl">
              <h2 className="text-2xl font-bold mb-6 text-white border-b border-gray-800 pb-3">Nueva Suscripción</h2>
              <form onSubmit={registrarCliente} className="space-y-5">
                <div>
                  <label className="text-sm font-bold text-gray-400">Usuario (PIN de Acceso)</label>
                  <input required value={nuevoUsuario} onChange={e=>setNuevoUsuario(e.target.value)} className="w-full bg-gray-950 border border-gray-700 rounded-lg p-3 mt-1 text-white focus:border-purple-500 outline-none transition-colors" />
                </div>
                <div>
                  <label className="text-sm font-bold text-gray-400">Contraseña Administrador</label>
                  <input required value={nuevoPassword} onChange={e=>setNuevoPassword(e.target.value)} className="w-full bg-gray-950 border border-gray-700 rounded-lg p-3 mt-1 text-white focus:border-purple-500 outline-none transition-colors" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm font-bold text-gray-400">Días Contratados</label>
                    <input type="number" required min="1" value={dias} onChange={e=>setDias(Number(e.target.value))} className="w-full bg-gray-950 border border-gray-700 rounded-lg p-3 mt-1 text-white focus:border-purple-500 outline-none transition-colors" />
                  </div>
                  <div>
                    <label className="text-sm font-bold text-gray-400">Tarifa / Día ($)</label>
                    <input type="number" required min="1" value={tarifa} onChange={e=>setTarifa(Number(e.target.value))} className="w-full bg-gray-950 border border-gray-700 rounded-lg p-3 mt-1 text-white focus:border-purple-500 outline-none transition-colors" />
                  </div>
                </div>
                <div className="pt-6 border-t border-gray-800 mt-2">
                  <div className="flex justify-between items-center mb-4">
                    <span className="text-gray-400 font-bold">Monto Total Estimado:</span>
                    <span className="text-green-400 font-black text-2xl">${(dias * tarifa).toFixed(2)}</span>
                  </div>
                  <button type="submit" className="w-full bg-purple-600 font-black tracking-wider py-4 rounded-xl hover:bg-purple-500 shadow-[0_0_15px_rgba(147,51,234,0.4)] transition-transform hover:scale-105 active:scale-95">
                    REGISTRAR CLIENTE
                  </button>
                </div>
              </form>
            </div>

            {/* Nueva Tarjeta: Seguridad del Sistema */}
            <div className="bg-gray-900 p-6 rounded-2xl border border-red-900/50 shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 right-0 bg-red-900/40 px-4 py-1 rounded-bl-xl text-xs font-bold text-red-400">NUEVO</div>
              <h2 className="text-xl font-bold mb-4 text-white border-b border-gray-800 pb-3 flex items-center gap-2">
                🔒 Seguridad del Sistema
              </h2>
              <form onSubmit={actualizarPasswordMaestra} className="space-y-4">
                <div>
                  <label className="text-sm font-bold text-gray-400">Actualizar Clave Maestra ('admin')</label>
                  <input type="password" required placeholder="Escribe tu nueva clave maestra..." value={nuevoAdminPassword} onChange={e=>setNuevoAdminPassword(e.target.value)} className="w-full bg-gray-950 border border-gray-700 rounded-lg p-3 mt-2 text-white focus:border-red-500 outline-none transition-colors" />
                </div>
                <button type="submit" className="w-full bg-red-900/50 hover:bg-red-600 border border-red-800 font-bold tracking-wider py-3 rounded-xl transition-all">
                  Cambiar Contraseña
                </button>
              </form>
            </div>

            {/* Tarjeta: Motor Google Sheets (Karaoke_SaaS_DB + Apps Script) */}
            <div className="bg-gray-900 p-6 rounded-2xl border border-emerald-800/60 shadow-2xl relative overflow-hidden">
              <div className={`absolute top-0 right-0 px-4 py-1 rounded-bl-xl text-xs font-bold ${sheetsInfo.configured ? 'bg-emerald-900/50 text-emerald-300' : 'bg-amber-900/50 text-amber-300'}`}>
                {sheetsInfo.configured ? '🟢 GOOGLE SHEETS ACTIVO' : '🟡 PENDIENTE URL /EXEC'}
              </div>
              <h2 className="text-xl font-bold mb-3 text-white border-b border-gray-800 pb-3 flex items-center gap-2">
                📊 Motor Google Sheets
              </h2>

              <div className="mb-4 text-xs text-gray-300 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">Hoja vinculada:</span>
                  <a
                    href={KARAOKE_SPREADSHEET_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-400 hover:text-emerald-300 font-bold underline"
                  >
                    {KARAOKE_SPREADSHEET_NAME} ↗
                  </a>
                </div>
                {sheetsInfo.scriptUrlMasked && (
                  <div className="text-[11px] text-gray-400 font-mono truncate" title={sheetsInfo.scriptUrlMasked}>
                    API: {sheetsInfo.scriptUrlMasked}
                  </div>
                )}
                {sheetsInfo.tables && (
                  <div className="grid grid-cols-2 gap-1.5 pt-2 text-[11px]">
                    <div className="bg-gray-950 px-2.5 py-1.5 rounded border border-gray-800">usuarios: <strong className="text-emerald-400">{sheetsInfo.tables.usuarios ?? 0}</strong></div>
                    <div className="bg-gray-950 px-2.5 py-1.5 rounded border border-gray-800">salas: <strong className="text-emerald-400">{sheetsInfo.tables.salas ?? 0}</strong></div>
                    <div className="bg-gray-950 px-2.5 py-1.5 rounded border border-gray-800">cola TV: <strong className="text-emerald-400">{sheetsInfo.tables.lista_reproduccion ?? 0}</strong></div>
                    <div className="bg-gray-950 px-2.5 py-1.5 rounded border border-gray-800">historial: <strong className="text-emerald-400">{sheetsInfo.tables.historial_canciones ?? 0}</strong></div>
                  </div>
                )}
              </div>

              <form onSubmit={conectarGoogleScript} className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-gray-400">URL Web App de Google Apps Script (/exec)</label>
                  <input
                    type="url"
                    placeholder="https://script.google.com/macros/s/.../exec"
                    value={scriptUrlInput}
                    onChange={(e) => setScriptUrlInput(e.target.value)}
                    className="w-full bg-gray-950 border border-gray-700 rounded-lg p-2.5 mt-1 text-xs font-mono text-white focus:border-emerald-500 outline-none transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isConnectingSheets || !scriptUrlInput.trim()}
                  className="w-full bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 font-bold text-sm tracking-wide py-2.5 rounded-xl transition-all"
                >
                  {isConnectingSheets ? 'Verificando Script...' : 'Conectar Google Script'}
                </button>
              </form>

              <button
                type="button"
                onClick={migrarTablasASheets}
                disabled={isMigratingSheets}
                className="w-full mt-3 bg-gray-950 hover:bg-gray-800 border border-emerald-700/60 text-emerald-300 font-bold text-xs tracking-wide py-2.5 rounded-xl transition-all disabled:opacity-50"
              >
                {isMigratingSheets ? 'Migrando 5 tablas...' : '🔄 Migrar / Sincronizar 5 Tablas a Sheet'}
              </button>
            </div>

          </div>

          {/* Columna Derecha: Tabla de Sesiones */}
          <div className="xl:col-span-2 bg-gray-900 p-6 rounded-2xl border border-gray-800 shadow-2xl">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4 border-b border-gray-800 pb-4">
              <h2 className="text-2xl font-bold text-white">Salas y Sesiones Activas</h2>
              <div className="bg-green-900/20 text-green-400 border border-green-800/50 px-5 py-3 rounded-xl font-bold shadow-inner">
                Total Ingresos Proyectados: <span className="text-xl ml-2 font-black">${ingresosTotales.toFixed(2)}</span>
              </div>
            </div>
            
            <div className="overflow-x-auto custom-scrollbar pb-4">
              <table className="w-full text-left min-w-[700px]">
                <thead>
                  <tr className="text-gray-500 text-xs uppercase tracking-wider border-b border-gray-800">
                    <th className="pb-4 px-3 font-bold">SALA / PIN</th>
                    <th className="pb-4 px-3 font-bold">CLAVE</th>
                    <th className="pb-4 px-3 font-bold">TIEMPO / TARIFA</th>
                    <th className="pb-4 px-3 font-bold">ESTADO SAAS</th>
                    <th className="pb-4 px-3 font-bold text-right">ACCIONES</th>
                  </tr>
                </thead>
                <tbody>
                  {clientes.map(c => {
                    const horas = calcularHorasRestantes(c.fecha_activacion, c.dias_asignados);
                    const activo = horas > 0;
                    const sinEmpezar = !c.fecha_activacion;
                    const isEditing = editandoId === c.id;

                    return (
                      <tr key={c.id} className="border-b border-gray-800/50 hover:bg-gray-800/40 transition-colors group">
                        {isEditing ? (
                          <>
                            <td className="py-4 px-3">
                              <input value={editDatos.usuario || ''} onChange={e => setEditDatos({...editDatos, usuario: e.target.value})} className="w-full bg-gray-950 border border-purple-500 rounded p-2 text-sm outline-none focus:ring-1 focus:ring-purple-500 text-white font-bold" />
                            </td>
                            <td className="py-4 px-3">
                              <input value={editDatos.password || ''} onChange={e => setEditDatos({...editDatos, password: e.target.value})} className="w-full bg-gray-950 border border-purple-500 rounded p-2 text-sm outline-none focus:ring-1 focus:ring-purple-500 text-gray-300" />
                            </td>
                            <td className="py-4 px-3 flex gap-2 items-center h-[72px]">
                              <input type="number" title="Días" value={editDatos.dias_asignados || 1} onChange={e => setEditDatos({...editDatos, dias_asignados: Number(e.target.value)})} className="w-16 bg-gray-950 border border-purple-500 rounded p-2 text-sm outline-none text-white text-center" />
                              <span className="text-gray-500">x</span>
                              <input type="number" title="Tarifa" value={editDatos.tarifa_diaria || 1} onChange={e => setEditDatos({...editDatos, tarifa_diaria: Number(e.target.value)})} className="w-16 bg-gray-950 border border-purple-500 rounded p-2 text-sm outline-none text-green-400 text-center" />
                            </td>
                            <td className="py-4 px-3 text-xs text-purple-400 font-bold animate-pulse">Guardando...</td>
                            <td className="py-4 px-3 text-right whitespace-nowrap">
                              <button onClick={guardarEdicion} className="bg-green-600/20 text-green-400 hover:bg-green-600/40 border border-green-700/50 mr-2 font-bold text-xs px-3 py-2 rounded transition-colors">Guardar</button>
                              <button onClick={() => setEditandoId(null)} className="bg-gray-700 text-gray-300 hover:bg-gray-600 font-bold text-xs px-3 py-2 rounded transition-colors">Cancelar</button>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-4 px-3 font-black text-white text-lg tracking-wide">{c.usuario}</td>
                            <td className="py-4 px-3 text-gray-400 font-mono text-sm tracking-widest">{c.password}</td>
                            <td className="py-4 px-3 text-gray-300 font-medium text-sm">
                              {c.dias_asignados} Días <span className="text-gray-600 mx-1">|</span> <span className="text-green-400">${c.tarifa_diaria}/día</span>
                            </td>
                            <td className="py-4 px-3">
                              {sinEmpezar ? (
                                 <span className="text-yellow-400 bg-yellow-900/30 border border-yellow-700/50 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider">Pendiente</span>
                              ) : activo ? (
                                 <span className="text-green-400 bg-green-900/30 border border-green-700/50 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider flex items-center w-fit gap-2">
                                   <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
                                   {Math.floor(horas)}h restantes
                                 </span>
                              ) : (
                                 <span className="text-red-500 bg-red-900/30 border border-red-700/50 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider">Agotado</span>
                              )}
                            </td>
                            <td className="py-4 px-3 text-right opacity-50 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                              <a href={`/qr?usuario=${encodeURIComponent(c.usuario)}`} target="_blank" rel="noopener noreferrer" className="text-purple-400 hover:text-purple-300 mr-4 font-bold text-sm transition-colors border-b border-transparent hover:border-purple-400 pb-1">📱 QR</a>
                              <button onClick={() => iniciarEdicion(c)} className="text-blue-400 hover:text-blue-300 mr-4 font-bold text-sm transition-colors border-b border-transparent hover:border-blue-400 pb-1">Editar</button>
                              <button onClick={() => solicitarEliminacion(c.id, c.usuario)} className="text-red-500 hover:text-red-400 font-bold text-sm transition-colors border-b border-transparent hover:border-red-500 pb-1">Eliminar</button>
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {clientes.length === 0 && (
                <div className="text-center py-12 text-gray-500">
                  <p className="text-lg">No hay suscripciones activas.</p>
                  <p className="text-sm mt-1">Registra un nuevo cliente en el panel lateral.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AppRouter() {
  const [isSupabaseReady] = useState(true);
  const [view, setView] = useState<'login' | 'tv' | 'remote' | 'admin'>('login');
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  const [clienteActual, setClienteActual] = useState<Cliente | null>(null);
  const [toast, setToast] = useState<{ message: string, type: 'error' | 'success' } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const preUser = params.get('usuario') || params.get('sala');
      if (preUser) setUsuario(preUser);
    }
  }, []);

  const handleLogin = async (e: React.FormEvent, targetView: 'tv' | 'remote' | 'admin') => {
    e.preventDefault();
    if (!usuario.trim() || !password) {
      setToast({ message: 'Por favor ingresa tu usuario y contraseña.', type: 'error' });
      return;
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'main',
          targetView,
          usuario: usuario.trim(),
          password,
        }),
      });
      const json = await res.json();

      if (!json.ok) {
        setToast({
          message: json.error || 'Credenciales incorrectas o usuario inexistente.',
          type: 'error',
        });
        return;
      }

      if (targetView === 'admin') {
        setView('admin');
        return;
      }

      if (json.cliente) {
        setClienteActual(json.cliente as Cliente);
        setView(targetView);
      }
    } catch {
      setToast({ message: 'Error de conexión al iniciar sesión.', type: 'error' });
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setClienteActual(null);
    setUsuario('');
    setPassword('');
    setView('login');
  };

  if (!isSupabaseReady) {
    return (
      <div className="flex h-screen bg-gray-950 items-center justify-center flex-col">
        <div className="w-16 h-16 border-4 border-purple-600 border-t-transparent rounded-full animate-spin mb-8"></div>
        <h1 className="text-3xl font-black text-purple-500 tracking-widest">KARAOKE SAAS</h1>
        <p className="text-gray-500 mt-2 font-mono text-sm">INICIALIZANDO NÚCLEO...</p>
      </div>
    );
  }

  if (view === 'admin') return <AdminDashboard onLogout={handleLogout} />;
  if (view === 'tv' && clienteActual) return <TvScreen cliente={clienteActual} onLogout={handleLogout} />;
  if (view === 'remote' && clienteActual) return <RemoteDashboard cliente={clienteActual} onLogout={handleLogout} />;

  return (
    <div className="flex h-screen bg-gray-950 items-center justify-center p-4 relative">
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      
      <div className="bg-gray-900 p-8 sm:p-10 rounded-3xl shadow-[0_0_50px_rgba(147,51,234,0.15)] border border-gray-800 w-full max-w-md relative overflow-hidden">
        
        {/* Adorno visual */}
        <div className="absolute -top-20 -right-20 w-40 h-40 bg-purple-600 rounded-full blur-[80px] opacity-20"></div>
        <div className="absolute -bottom-20 -left-20 w-40 h-40 bg-blue-600 rounded-full blur-[80px] opacity-20"></div>

        <div className="text-center mb-10 relative z-10">
          <div className="bg-gradient-to-br from-purple-500 to-indigo-600 w-16 h-16 rounded-2xl mx-auto mb-6 flex items-center justify-center shadow-lg shadow-purple-500/30 transform rotate-3 hover:rotate-6 transition-transform">
            <span className="text-3xl">🎤</span>
          </div>
          <h1 className="text-4xl font-black text-white tracking-tight">KARAOKE <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-indigo-400">SAAS</span></h1>
          <p className="text-gray-400 text-sm mt-2 font-medium">Plataforma de Gestión y Reproducción</p>
        </div>

        <form className="space-y-5 relative z-10">
          <div>
            <label className="block text-gray-400 text-xs font-bold uppercase tracking-wider mb-2 ml-1">Usuario / PIN de Acceso</label>
            <input required type="text" value={usuario} onChange={(e) => setUsuario(e.target.value)} className="w-full bg-gray-950 border border-gray-800 rounded-xl p-4 text-white font-bold focus:border-purple-500 focus:ring-1 focus:ring-purple-500 outline-none transition-all" placeholder="Introduce tu PIN" />
          </div>
          <div>
            <label className="block text-gray-400 text-xs font-bold uppercase tracking-wider mb-2 ml-1">Contraseña de Sesión</label>
            <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full bg-gray-950 border border-gray-800 rounded-xl p-4 text-white font-bold focus:border-purple-500 focus:ring-1 focus:ring-purple-500 outline-none transition-all" placeholder="••••••••" />
          </div>
          
          <div className="grid grid-cols-2 gap-4 pt-6">
            <button onClick={(e) => handleLogin(e, 'tv')} className="bg-gradient-to-r from-purple-600 to-purple-500 hover:from-purple-500 hover:to-purple-400 text-white font-black tracking-wide py-4 rounded-xl shadow-[0_10px_20px_rgba(147,51,234,0.3)] transition-transform hover:-translate-y-1 active:translate-y-0">
              ENTRAR TV
            </button>
            <button onClick={(e) => handleLogin(e, 'remote')} className="bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-black tracking-wide py-4 rounded-xl shadow-[0_10px_20px_rgba(79,70,229,0.3)] transition-transform hover:-translate-y-1 active:translate-y-0">
              ENTRAR DJ
            </button>
          </div>
          <div className="pt-3 space-y-2">
             <button onClick={(e) => handleLogin(e, 'admin')} className="w-full bg-transparent hover:bg-gray-800/50 text-gray-500 hover:text-gray-300 font-bold py-3 rounded-xl transition-colors text-sm border border-transparent hover:border-gray-700">
               Acceso a Panel Administrativo
             </button>
             <a
               href={usuario.trim() ? `/qr?usuario=${encodeURIComponent(usuario.trim())}` : '/qr'}
               className="block text-center w-full bg-gray-950/70 hover:bg-gray-800/70 text-purple-400 hover:text-purple-300 font-bold py-2.5 rounded-xl transition-colors text-xs border border-gray-800"
             >
               📱 Ver Link y Código QR de Acceso
             </a>
          </div>
        </form>
      </div>
      
      <style dangerouslySetInnerHTML={{__html: `
        .custom-scrollbar::-webkit-scrollbar { width: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #4b5563; border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #6b7280; }
      `}} />
    </div>
  );
}