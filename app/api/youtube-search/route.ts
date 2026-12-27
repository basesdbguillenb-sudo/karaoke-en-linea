export const dynamic = 'force-dynamic';

interface YouTubeSearchItem {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  url: string;
}

interface CacheEntry {
  expiresAt: number;
  results: YouTubeSearchItem[];
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const searchCache = new Map<string, CacheEntry>();

/**
 * Garantiza que toda búsqueda lleve siempre antepuesta la palabra "karaoke"
 * sin duplicarla si el usuario ya la escribió.
 */
function buildKaraokeSearchQuery(rawQuery: string): string {
  const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return /^karaoke\b/i.test(cleaned) ? cleaned : `karaoke ${cleaned}`;
}

function extractVideoRenderersFromData(data: any): YouTubeSearchItem[] {
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
      ?.contents || [];

  const results: YouTubeSearchItem[] = [];
  const seen = new Set<string>();

  for (const section of sections) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const v = item?.videoRenderer;
      if (!v?.videoId || seen.has(v.videoId)) continue;

      // Ignorar transmisiones en vivo sin duración fija si no son pistas de karaoke normales
      const title =
        (Array.isArray(v.title?.runs) ? v.title.runs.map((r: any) => r.text).join('') : '') ||
        v.title?.simpleText ||
        'Pista Karaoke YouTube';

      const channel =
        (Array.isArray(v.ownerText?.runs)
          ? v.ownerText.runs.map((r: any) => r.text).join('')
          : '') ||
        (Array.isArray(v.longBylineText?.runs)
          ? v.longBylineText.runs.map((r: any) => r.text).join('')
          : '') ||
        'YouTube';

      const duration = v.lengthText?.simpleText || '';

      seen.add(v.videoId);
      results.push({
        videoId: v.videoId,
        title,
        channel,
        duration,
        thumbnail: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
      });

      if (results.length >= 10) return results;
    }
  }

  return results;
}

async function searchViaYouTubeApiKey(
  query: string,
  apiKey: string
): Promise<YouTubeSearchItem[]> {
  const endpoint = new URL('https://www.googleapis.com/youtube/v3/search');
  endpoint.searchParams.set('part', 'snippet');
  endpoint.searchParams.set('type', 'video');
  endpoint.searchParams.set('videoEmbeddable', 'true');
  endpoint.searchParams.set('maxResults', '10');
  endpoint.searchParams.set('q', query);
  endpoint.searchParams.set('key', apiKey);

  const res = await fetch(endpoint.toString(), { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`YouTube Data API HTTP ${res.status}`);
  }
  const json = await res.json();
  const items = Array.isArray(json.items) ? json.items : [];
  return items
    .filter((it: any) => it?.id?.videoId)
    .map((it: any) => {
      const videoId = String(it.id.videoId);
      return {
        videoId,
        title: String(it.snippet?.title || 'Pista Karaoke YouTube'),
        channel: String(it.snippet?.channelTitle || 'YouTube'),
        duration: '',
        thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      };
    });
}

async function searchViaYouTubeInnertube(query: string): Promise<YouTubeSearchItem[]> {
  const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'es-419,es;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    body: JSON.stringify({
      context: {
        client: {
          hl: 'es',
          gl: 'EC',
          clientName: 'WEB',
          clientVersion: '2.20250101.00.00',
        },
      },
      query,
      // EgIQAQ%3D%3D filtra estrictamente solo videos de YouTube (sin canales ni listas)
      params: 'EgIQAQ%3D%3D',
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`YouTube search HTTP ${res.status}`);
  }

  const data = await res.json();
  return extractVideoRenderersFromData(data);
}

async function searchViaYouTubeHtmlFallback(query: string): Promise<YouTubeSearchItem[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    query
  )}&sp=EgIQAQ%253D%253D`;
  const res = await fetch(url, {
    headers: {
      'Accept-Language': 'es-419,es;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`YouTube fallback HTTP ${res.status}`);
  }

  const html = await res.text();
  const marker = 'var ytInitialData = ';
  const startIdx = html.indexOf(marker);
  if (startIdx === -1) return [];
  const afterMarker = html.slice(startIdx + marker.length);
  const endIdx = afterMarker.indexOf(';</script>');
  if (endIdx === -1) return [];

  const parsed = JSON.parse(afterMarker.slice(0, endIdx));
  return extractVideoRenderersFromData(parsed);
}

async function performKaraokeYouTubeSearch(rawQuery: string) {
  const karaokeQuery = buildKaraokeSearchQuery(rawQuery);
  if (!karaokeQuery) {
    return { ok: true, query: '', results: [] as YouTubeSearchItem[], error: null };
  }

  const cacheKey = karaokeQuery.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, query: karaokeQuery, results: cached.results, error: null };
  }

  let results: YouTubeSearchItem[] = [];

  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (apiKey) {
    try {
      results = await searchViaYouTubeApiKey(karaokeQuery, apiKey);
    } catch {
      // Continuar con búsqueda directa de YouTube
    }
  }

  if (results.length === 0) {
    try {
      results = await searchViaYouTubeInnertube(karaokeQuery);
    } catch {
      // Continuar con respaldo HTML
    }
  }

  if (results.length === 0) {
    results = await searchViaYouTubeHtmlFallback(karaokeQuery);
  }

  if (results.length > 0) {
    if (searchCache.size > 150) {
      const oldestKey = searchCache.keys().next().value;
      if (oldestKey) searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, {
      expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
      results,
    });
  }

  return { ok: true, query: karaokeQuery, results, error: null };
}

import { checkRateLimit, getClientIp } from '../../../lib/serverSecurity';

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`yt_search:${ip}`, 60, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        ok: false,
        query: '',
        results: [],
        error: { message: `Demasiadas búsquedas seguidas. Espera ${rate.retryAfterSec}s.` },
      },
      { status: 429 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawQ = (searchParams.get('q') || '').slice(0, 120);
    const response = await performKaraokeYouTubeSearch(rawQ);
    return Response.json(response);
  } catch (err: any) {
    return Response.json(
      {
        ok: false,
        query: '',
        results: [],
        error: { message: err?.message || 'Error al buscar en YouTube' },
      },
      { status: 200 }
    );
  }
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`yt_search:${ip}`, 60, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        ok: false,
        query: '',
        results: [],
        error: { message: `Demasiadas búsquedas seguidas. Espera ${rate.retryAfterSec}s.` },
      },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const rawQ = typeof body?.q === 'string' ? body.q.slice(0, 120) : '';
    const response = await performKaraokeYouTubeSearch(rawQ);
    return Response.json(response);
  } catch (err: any) {
    return Response.json(
      {
        ok: false,
        query: '',
        results: [],
        error: { message: err?.message || 'Error al buscar en YouTube' },
      },
      { status: 200 }
    );
  }
}
