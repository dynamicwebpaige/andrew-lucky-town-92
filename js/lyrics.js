const LRCLIB_BASE = 'https://lrclib.net/api';
const REQUEST_TIMEOUT_MS = 8000;
const STORAGE_PREFIX = 'pgh92_lyrics_v1_';

const memoryCache = new Map();
const inFlight = new Map();

function storageKey(track) {
  return `${STORAGE_PREFIX}${track.lrclibId}`;
}

function readCached(track) {
  const key = storageKey(track);
  if (memoryCache.has(key)) {
    return memoryCache.get(key);
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.status === 'ok' && Array.isArray(parsed.stanzas)) {
          memoryCache.set(key, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  return null;
}

function writeCached(track, payload) {
  const key = storageKey(track);
  memoryCache.set(key, payload);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, JSON.stringify(payload));
    }
  } catch {
    // Ignore storage quota or security errors.
  }
}

function parseStanzas(plainLyrics) {
  const normalized = String(plainLyrics || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!normalized) {
    return [];
  }
  return normalized
    .split(/\n{2,}/)
    .map((block) =>
      block
        .split('\n')
        .map((line) => line.trimEnd())
        .filter((line) => line.trim().length > 0),
    )
    .filter((lines) => lines.length > 0);
}

async function fetchJsonWithTimeout(url) {
  let controller = null;
  let timer = null;
  let signal;

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  } else {
    controller = new AbortController();
    signal = controller.signal;
    timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function pickBestSearchMatch(results) {
  if (!Array.isArray(results)) return null;
  const withLyrics = results.filter(
    (item) => item && typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 0,
  );
  if (withLyrics.length === 0) return null;

  const springsteenMatch = withLyrics.find(
    (item) =>
      typeof item.artistName === 'string' &&
      item.artistName.toLowerCase().includes('bruce springsteen'),
  );
  return springsteenMatch || withLyrics[0];
}

function buildSuccessPayload(record, track) {
  const plainLyrics = record.plainLyrics.replace(/\r\n/g, '\n').trim();
  const stanzas = parseStanzas(plainLyrics);
  return {
    status: 'ok',
    plainLyrics,
    stanzas,
    source: 'LRCLIB',
    trackName: record.trackName || track.title,
    albumName: record.albumName || track.album,
  };
}

async function loadFromLrclib(track) {
  if (track.lrclibId) {
    try {
      const record = await fetchJsonWithTimeout(`${LRCLIB_BASE}/get/${track.lrclibId}`);
      if (record && typeof record.plainLyrics === 'string' && record.plainLyrics.trim().length > 0) {
        return buildSuccessPayload(record, track);
      }
    } catch {
      // Fall through to search endpoint.
    }
  }

  try {
    const searchUrl = `${LRCLIB_BASE}/search?artist_name=Bruce+Springsteen&track_name=${encodeURIComponent(track.title)}`;
    const results = await fetchJsonWithTimeout(searchUrl);
    const best = pickBestSearchMatch(results);
    if (best) {
      return buildSuccessPayload(best, track);
    }
  } catch {
    // Return structured error below.
  }

  return {
    status: 'error',
    message: 'Could not load lyrics from LRCLIB.',
    fallbackUrl: track.lyricsFallbackUrl,
  };
}

export async function fetchLyrics(track) {
  if (!track) {
    return {
      status: 'error',
      message: 'Could not load lyrics from LRCLIB.',
      fallbackUrl: 'https://www.springsteenlyrics.com/',
    };
  }

  const cached = readCached(track);
  if (cached) {
    return cached;
  }

  const key = storageKey(track);
  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const promise = loadFromLrclib(track)
    .then((result) => {
      if (result.status === 'ok') {
        writeCached(track, result);
      }
      return result;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  return promise;
}

export function prefetchLyrics(track) {
  if (!track || readCached(track)) {
    return;
  }
  fetchLyrics(track).catch(() => {
    // Prefetch errors are silently ignored.
  });
}
