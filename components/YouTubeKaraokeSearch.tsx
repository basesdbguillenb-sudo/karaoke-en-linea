'use client';

import React, { useEffect, useRef, useState } from 'react';

export interface SelectedYouTubeTrack {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  url: string;
}

interface YouTubeKaraokeSearchProps {
  currentUrl: string;
  onSelectTrack: (track: SelectedYouTubeTrack) => void;
}

function buildPreviewKaraokeQuery(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return /^karaoke\b/i.test(cleaned) ? cleaned : `karaoke ${cleaned}`;
}

export default function YouTubeKaraokeSearch({
  currentUrl,
  onSelectTrack,
}: YouTubeKaraokeSearchProps) {
  const [queryText, setQueryText] = useState('');
  const [results, setResults] = useState<SelectedYouTubeTrack[]>([]);
  const [appliedQuery, setAppliedQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedTrack, setSelectedTrack] = useState<SelectedYouTubeTrack | null>(null);
  const [isListExpanded, setIsListExpanded] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const skipNextDebounceRef = useRef(false);

  // Cuando el formulario padre envía la canción y limpia la URL, reiniciamos el buscador automáticamente
  useEffect(() => {
    if (!currentUrl && selectedTrack) {
      setSelectedTrack(null);
      setQueryText('');
      setResults([]);
      setAppliedQuery('');
      setIsListExpanded(false);
      setSearchError(null);
    }
  }, [currentUrl, selectedTrack]);

  const runSearch = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setResults([]);
      setAppliedQuery('');
      setIsListExpanded(false);
      setSearchError(null);
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setIsSearching(true);
    setSearchError(null);

    try {
      const res = await fetch(
        `/api/youtube-search?q=${encodeURIComponent(trimmed)}`,
        {
          signal: controller.signal,
          cache: 'no-store',
        }
      );
      const data = await res.json();
      if (controller.signal.aborted) return;

      if (!data.ok || data.error) {
        setSearchError(data?.error?.message || 'No se pudo consultar YouTube en este momento.');
        setResults([]);
      } else {
        const list = Array.isArray(data.results) ? data.results : [];
        setResults(list);
        setAppliedQuery(data.query || buildPreviewKaraokeQuery(trimmed));
        setIsListExpanded(true);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setSearchError('Error de conexión al buscar en YouTube.');
    } finally {
      if (!controller.signal.aborted) {
        setIsSearching(false);
      }
    }
  };

  // Búsqueda dinámica automática mientras escribe (debounce de 500ms a partir de 3 letras)
  useEffect(() => {
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }

    const trimmed = queryText.trim();
    if (trimmed.length < 3) {
      if (!trimmed) {
        setResults([]);
        setAppliedQuery('');
        setIsListExpanded(false);
        setSearchError(null);
      }
      return;
    }

    const timer = setTimeout(() => {
      void runSearch(trimmed);
    }, 500);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryText]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // Evita que Enter envíe el formulario principal antes de elegir pista
      e.preventDefault();
      skipNextDebounceRef.current = true;
      void runSearch(queryText);
    }
  };

  const handleManualSearchClick = () => {
    skipNextDebounceRef.current = true;
    void runSearch(queryText);
  };

  const handlePickTrack = (track: SelectedYouTubeTrack) => {
    setSelectedTrack(track);
    setIsListExpanded(false);

    // Copia silenciosa al portapapeles + pegado automático directo en el selector de enlaces
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(track.url).catch(() => {});
    }

    onSelectTrack(track);
  };

  const handleClearSearch = () => {
    if (abortRef.current) abortRef.current.abort();
    setQueryText('');
    setResults([]);
    setAppliedQuery('');
    setSelectedTrack(null);
    setIsListExpanded(false);
    setSearchError(null);
  };

  const previewQuery = buildPreviewKaraokeQuery(queryText);

  return (
    <div className="mb-5 pb-5 border-b border-gray-700/80">
      <div className="flex items-center justify-between mb-2">
        <label className="text-sm font-bold text-gray-200 flex items-center gap-1.5">
          <span className="text-red-500">▶</span> Buscar Canción en YouTube
        </label>
        <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-purple-900/60 text-purple-300 border border-purple-700/50">
          Auto: Karaoke
        </span>
      </div>

      {/* Barra de búsqueda integrada con prefijo fijo KARAOKE */}
      <div className="flex items-stretch bg-gray-950 border border-gray-700 rounded-xl overflow-hidden focus-within:border-purple-500 focus-within:ring-1 focus-within:ring-purple-500 transition-all">
        <span className="flex items-center px-2.5 text-[11px] font-black uppercase tracking-wider bg-purple-950/70 text-purple-300 border-r border-gray-800 select-none whitespace-nowrap">
          🎤 karaoke
        </span>

        <input
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Canción o artista..."
          className="flex-1 min-w-0 bg-transparent px-3 py-3 text-sm text-white outline-none placeholder:text-gray-500"
        />

        {queryText && (
          <button
            type="button"
            onClick={handleClearSearch}
            title="Limpiar búsqueda"
            className="px-2 text-gray-500 hover:text-gray-300 text-sm transition-colors"
          >
            ✕
          </button>
        )}

        <button
          type="button"
          onClick={handleManualSearchClick}
          disabled={isSearching || !queryText.trim()}
          className="px-3.5 bg-red-600 hover:bg-red-500 disabled:bg-gray-800 disabled:text-gray-500 text-white font-bold text-xs tracking-wide transition-colors flex items-center gap-1 whitespace-nowrap"
        >
          {isSearching ? (
            <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" />
          ) : (
            '🔍 Buscar'
          )}
        </button>
      </div>

      {/* Vista previa en tiempo real de la consulta con "karaoke" antepuesto */}
      {previewQuery && (
        <p className="text-[11px] text-gray-400 mt-1.5 truncate">
          Buscando solo en YouTube:{' '}
          <span className="text-purple-300 font-semibold">&ldquo;{appliedQuery || previewQuery}&rdquo;</span>
        </p>
      )}

      {searchError && (
        <div className="mt-2 p-2.5 rounded-lg bg-red-950/60 border border-red-800/60 text-red-300 text-xs">
          {searchError}
        </div>
      )}

      {/* Confirmación compacta cuando ya se eligió y pegó automáticamente una pista */}
      {selectedTrack && currentUrl === selectedTrack.url && !isListExpanded && (
        <div className="mt-3 p-2.5 bg-emerald-950/40 border border-emerald-700/60 rounded-xl flex items-center gap-2.5">
          <img
            src={selectedTrack.thumbnail}
            alt=""
            className="w-12 h-8 object-cover rounded border border-emerald-700/40 shrink-0"
          />
          <div className="flex-1 min-w-0">
            <p className="text-[10px] font-black uppercase tracking-wider text-emerald-400">
              ✓ Enlace copiado y cargado abajo
            </p>
            <p className="text-xs font-bold text-yellow-300 truncate">{selectedTrack.title}</p>
          </div>
          {results.length > 1 && (
            <button
              type="button"
              onClick={() => setIsListExpanded(true)}
              className="text-[11px] font-bold text-purple-300 hover:text-white bg-gray-900 px-2.5 py-1.5 rounded-lg border border-gray-700 shrink-0"
            >
              Cambiar
            </button>
          )}
        </div>
      )}

      {/* Lista dinámica de resultados de YouTube */}
      {isListExpanded && results.length > 0 && (
        <div className="mt-3 bg-gray-950 border border-gray-700 rounded-xl overflow-hidden shadow-xl">
          <div className="px-3 py-2 bg-gray-900/90 border-b border-gray-800 flex items-center justify-between">
            <span className="text-[11px] font-bold text-gray-300">
              Toca una pista para cargar su enlace automáticamente:
            </span>
            {selectedTrack && (
              <button
                type="button"
                onClick={() => setIsListExpanded(false)}
                className="text-[11px] text-gray-400 hover:text-white font-bold"
              >
                Ocultar
              </button>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-gray-800/80 custom-scrollbar">
            {results.map((item) => {
              const isSelected = currentUrl === item.url;
              return (
                <button
                  key={item.videoId}
                  type="button"
                  onClick={() => handlePickTrack(item)}
                  className={`w-full text-left p-2.5 flex items-center gap-3 hover:bg-purple-950/40 transition-colors group ${
                    isSelected ? 'bg-purple-950/50' : ''
                  }`}
                >
                  <div className="relative w-20 h-12 rounded-lg overflow-hidden bg-gray-900 shrink-0 border border-gray-800 group-hover:border-purple-500/60">
                    <img
                      src={item.thumbnail}
                      alt=""
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                    {item.duration && (
                      <span className="absolute bottom-1 right-1 bg-black/85 text-white text-[10px] font-mono font-bold px-1 py-0.5 rounded">
                        {item.duration}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-yellow-400 group-hover:text-yellow-300 line-clamp-2 leading-snug">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-gray-400 truncate mt-0.5">{item.channel}</p>
                  </div>

                  <span
                    className={`text-[10px] font-black px-2.5 py-1.5 rounded-lg shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-emerald-600 text-white'
                        : 'bg-purple-600/20 text-purple-300 border border-purple-500/40 group-hover:bg-purple-600 group-hover:text-white'
                    }`}
                  >
                    {isSelected ? '✓ Lista' : '⚡ Cargar'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!isSearching && isListExpanded && appliedQuery && results.length === 0 && !searchError && (
        <p className="mt-2 text-xs text-gray-400 text-center py-2">
          No se encontraron videos para &ldquo;{appliedQuery}&rdquo;. Prueba con otro título.
        </p>
      )}
    </div>
  );
}
