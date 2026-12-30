/**
 * Manages F1 Team Radio Speech-to-Text transcription + automatic EN->TR translation:
 * - Fetches official MP3 via local /api/audio-proxy
 * - Decodes MP3 to 16kHz mono Float32Array PCM natively using browser AudioContext
 * - Runs Whisper AI inside a background Web Worker
 * - Translates English transcript to Turkish via /api/translate
 * - Caches { en, tr } pairs in localStorage + server.py transcripts-cache.json
 */

const STORAGE_KEY = 'pitwall_radio_transcripts_v2';

// Map<url, { en: string, tr: string }>
const memoryCache = new Map();
const pendingPromises = new Map();
const statusListeners = new Set();

let worker = null;
let jobCounter = 0;
const activeJobs = new Map();
let queueTail = Promise.resolve();
let modelReady = false;
let serverCacheLoaded = false;

function normalizeEntry(val) {
  if (!val) return null;
  if (typeof val === 'string') return { en: val, tr: '' };
  if (typeof val === 'object' && (val.en || val.text)) {
    return { en: String(val.en || val.text || ''), tr: String(val.tr || '') };
  }
  return null;
}

// Load localStorage cache synchronously on import
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  if (saved && typeof saved === 'object') {
    Object.entries(saved).forEach(([url, val]) => {
      const entry = normalizeEntry(val);
      if (url && entry?.en) memoryCache.set(url, entry);
    });
  }
} catch (_) {}

function persistLocalCache() {
  try {
    const obj = Object.fromEntries(memoryCache.entries());
    localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch (_) {}
}

function notifyStatus(status) {
  for (const cb of statusListeners) {
    try {
      cb(status);
    } catch (_) {}
  }
}

export function onTranscriberStatus(cb) {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

export async function syncServerTranscriptCache() {
  if (serverCacheLoaded) return;
  serverCacheLoaded = true;
  try {
    const res = await fetch('/api/transcripts');
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data === 'object') {
      let changed = false;
      for (const [url, val] of Object.entries(data)) {
        const entry = normalizeEntry(val);
        if (!url || !entry?.en) continue;
        const existing = memoryCache.get(url);
        if (!existing || (!existing.tr && entry.tr)) {
          memoryCache.set(url, entry);
          changed = true;
        }
      }
      if (changed) persistLocalCache();
    }
  } catch (_) {}
}

export function getCachedTranscript(url) {
  return memoryCache.get(url) || null;
}

export function isTranscribingUrl(url) {
  return pendingPromises.has(url);
}

function getWorker() {
  if (worker) return worker;

  worker = new Worker(new URL('../workers/transcribeWorker.js', import.meta.url), {
    type: 'module',
  });

  worker.addEventListener('message', (e) => {
    const msg = e.data || {};
    if (msg.type === 'model-progress') {
      notifyStatus({
        phase: 'downloading',
        message: `AI ses modeli indiriliyor (%${msg.progress})...`,
        progress: msg.progress,
      });
    } else if (msg.type === 'model-ready') {
      modelReady = true;
      notifyStatus({ phase: 'ready', message: 'AI Hazır' });
    } else if (msg.type === 'result') {
      const job = activeJobs.get(msg.id);
      if (job) {
        activeJobs.delete(msg.id);
        job.resolve(msg.text);
      }
    } else if (msg.type === 'error') {
      const job = activeJobs.get(msg.id);
      if (job) {
        activeJobs.delete(msg.id);
        job.reject(new Error(msg.error || 'Transkripsiyon hatası'));
      }
    }
  });

  worker.addEventListener('error', (err) => {
    console.error('[Transcriber Worker Error]', err);
    for (const [, job] of activeJobs.entries()) {
      job.reject(new Error('Web Worker hatası'));
    }
    activeJobs.clear();
  });

  return worker;
}

async function fetchAndDecode16kMono(recordingUrl) {
  const proxyUrl = `/api/audio-proxy?url=${encodeURIComponent(recordingUrl)}`;
  const res = await fetch(proxyUrl);
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? 'Ses proxy bulunamadı — projeyi "python server.py" ile başlatmalısın.'
        : `Ses dosyası indirilemedi (HTTP ${res.status})`
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const decodeCtx = new AudioCtx();
  let decoded;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  const targetSampleRate = 16000;
  const frameCount = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));
  const offlineCtx = new OfflineAudioContext(1, frameCount, targetSampleRate);
  const src = offlineCtx.createBufferSource();
  src.buffer = decoded;
  src.connect(offlineCtx.destination);
  src.start(0);

  const rendered = await offlineCtx.startRendering();
  return rendered.getChannelData(0);
}

async function translateToTurkish(englishText) {
  if (!englishText || englishText.includes('Konuşma net algılanamadı')) return '';
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: englishText }),
    });
    if (!res.ok) return '';
    const data = await res.json();
    return String(data?.tr || '').trim();
  } catch (_) {
    return '';
  }
}

function cleanTranscriptText(raw) {
  if (!raw) return '';
  const text = String(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:music|static|noise|silence|inaudible|beep|beeping|engine)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || text.length < 2 || /^[\s.,!?-]+$/.test(text)) {
    return 'Konuşma net algılanamadı (telsiz/motor gürültüsü).';
  }
  return text;
}

/**
 * Transcribes & translates a single F1 team radio MP3 URL (sequentially queued & cached)
 */
export function transcribeRadioUrl(recordingUrl) {
  if (!recordingUrl) return Promise.resolve({ en: '', tr: '' });

  const cached = memoryCache.get(recordingUrl);
  if (cached?.en && cached?.tr) return Promise.resolve(cached);

  if (pendingPromises.has(recordingUrl)) {
    return pendingPromises.get(recordingUrl);
  }

  const promise = (queueTail = queueTail
    .catch(() => {})
    .then(async () => {
      const existing = memoryCache.get(recordingUrl);
      if (existing?.en && existing?.tr) return existing;

      let enText = existing?.en || '';

      if (!enText) {
        notifyStatus({
          phase: 'transcribing',
          message: modelReady ? 'Telsiz konuşması çözümleniyor...' : 'AI başlatılıyor...',
        });

        const pcm16k = await fetchAndDecode16kMono(recordingUrl);
        const w = getWorker();
        const id = ++jobCounter;

        const rawText = await new Promise((resolve, reject) => {
          activeJobs.set(id, { resolve, reject });
          w.postMessage({ id, audio: pcm16k }, [pcm16k.buffer]);
        });

        enText = cleanTranscriptText(rawText);
      }

      notifyStatus({ phase: 'translating', message: 'Türkçeye çevriliyor...' });
      const trText = await translateToTurkish(enText);

      const entry = { en: enText, tr: trText };
      memoryCache.set(recordingUrl, entry);
      persistLocalCache();

      fetch('/api/transcripts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: recordingUrl, en: enText, tr: trText }),
      }).catch(() => {});

      notifyStatus({ phase: 'idle', message: 'AI Hazır' });
      return entry;
    }))
    .finally(() => {
      pendingPromises.delete(recordingUrl);
    });

  pendingPromises.set(recordingUrl, promise);
  return promise;
}
