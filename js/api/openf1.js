import { CONFIG } from '../config.js';
import { cache } from '../utils/cache.js';

/**
 * Rate-limited, deduplicated OpenF1 v1 REST client
 * Prevents HTTP 429 errors by spacing uncached requests gently.
 */
const inflight = new Map();
let queueTail = Promise.resolve();
let lastRequestTs = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scheduleRequest(taskFn) {
  const run = queueTail.then(async () => {
    const elapsed = Date.now() - lastRequestTs;
    const wait = Math.max(0, CONFIG.OPENF1_REQUEST_GAP_MS - elapsed);
    if (wait > 0) await sleep(wait);
    lastRequestTs = Date.now();
    return taskFn();
  });
  queueTail = run.catch(() => {});
  return run;
}

async function fetchOpenF1(path, { ttl = CONFIG.CACHE_TTL.ARCHIVE_FEED, retries = 2 } = {}) {
  const url = `${CONFIG.OPENF1_BASE}/${path}`;
  const cacheKey = `openf1:${url}`;

  const cached = cache.get(cacheKey);
  if (cached !== null) return cached;

  if (inflight.has(cacheKey)) {
    return inflight.get(cacheKey);
  }

  const promise = scheduleRequest(async () => {
    let attempt = 0;
    while (attempt <= retries) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 14000);
      try {
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);

        if (res.status === 429 && attempt < retries) {
          attempt += 1;
          await sleep(1100 * attempt);
          continue;
        }
        if (res.status === 404 || res.status === 422) {
          return [];
        }
        if (!res.ok) {
          throw new Error(`OpenF1 HTTP ${res.status} (${path})`);
        }

        const data = await res.json();
        cache.set(cacheKey, data, ttl);
        return data;
      } catch (err) {
        clearTimeout(timeout);
        if (attempt < retries && err.name !== 'AbortError') {
          attempt += 1;
          await sleep(700 * attempt);
          continue;
        }
        throw err;
      }
    }
    return [];
  }).finally(() => {
    inflight.delete(cacheKey);
  });

  inflight.set(cacheKey, promise);
  return promise;
}

export const openF1 = {
  async getSession(sessionKey = 'latest') {
    const list = await fetchOpenF1(`sessions?session_key=${sessionKey}`, {
      ttl: CONFIG.CACHE_TTL.SESSIONS,
    });
    return Array.isArray(list) && list.length > 0 ? list[list.length - 1] : null;
  },

  async getRecentSessions(year = new Date().getFullYear()) {
    const results = [];
    try {
      const currentYear = await fetchOpenF1(`sessions?year=${year}`, {
        ttl: CONFIG.CACHE_TTL.SESSIONS,
      });
      if (Array.isArray(currentYear)) results.push(...currentYear);
    } catch (_) {
      // ignore if current year empty
    }

    if (results.length < 10) {
      try {
        const prevYear = await fetchOpenF1(`sessions?year=${year - 1}`, {
          ttl: CONFIG.CACHE_TTL.SESSIONS,
        });
        if (Array.isArray(prevYear)) results.push(...prevYear);
      } catch (_) {
        // ignore
      }
    }

    // Keep Race, Sprint, Qualifying and sort newest first
    const interesting = new Set(['Race', 'Sprint', 'Qualifying', 'Sprint Qualifying']);
    return results
      .filter((s) => interesting.has(s.session_name) && !s.is_cancelled)
      .sort((a, b) => new Date(b.date_start) - new Date(a.date_start))
      .slice(0, 35);
  },

  getDrivers(sessionKey) {
    return fetchOpenF1(`drivers?session_key=${sessionKey}`, {
      ttl: CONFIG.CACHE_TTL.DRIVERS,
    });
  },

  getSessionResult(sessionKey) {
    return fetchOpenF1(`session_result?session_key=${sessionKey}`, {
      ttl: CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getPositions(sessionKey, isLive = false) {
    return fetchOpenF1(`position?session_key=${sessionKey}`, {
      ttl: isLive ? CONFIG.CACHE_TTL.LIVE_FEED : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getIntervals(sessionKey, sinceIso = null, isLive = false) {
    const dateFilter = sinceIso ? `&date>=${encodeURIComponent(sinceIso)}` : '';
    return fetchOpenF1(`intervals?session_key=${sessionKey}${dateFilter}`, {
      ttl: isLive ? CONFIG.CACHE_TTL.LIVE_FEED : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getLaps(sessionKey, isLive = false) {
    return fetchOpenF1(`laps?session_key=${sessionKey}`, {
      ttl: isLive ? CONFIG.CACHE_TTL.LIVE_FEED : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getStints(sessionKey, isLive = false) {
    return fetchOpenF1(`stints?session_key=${sessionKey}`, {
      ttl: isLive ? CONFIG.CACHE_TTL.LIVE_FEED : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getPits(sessionKey, isLive = false) {
    return fetchOpenF1(`pit?session_key=${sessionKey}`, {
      ttl: isLive ? CONFIG.CACHE_TTL.LIVE_FEED : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getWeather(sessionKey, isLive = false) {
    return fetchOpenF1(`weather?session_key=${sessionKey}`, {
      ttl: isLive ? 25000 : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getRaceControl(sessionKey, isLive = false) {
    return fetchOpenF1(`race_control?session_key=${sessionKey}`, {
      ttl: isLive ? 8000 : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getTeamRadio(sessionKey, isLive = false) {
    return fetchOpenF1(`team_radio?session_key=${sessionKey}`, {
      ttl: isLive ? 12000 : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getOvertakes(sessionKey, isLive = false) {
    return fetchOpenF1(`overtakes?session_key=${sessionKey}`, {
      ttl: isLive ? 8000 : CONFIG.CACHE_TTL.ARCHIVE_FEED,
    });
  },

  getLocationWindow(sessionKey, startIso, endIso, driverNumber = null) {
    const drv = driverNumber !== null ? `&driver_number=${driverNumber}` : '';
    const path = `location?session_key=${sessionKey}${drv}&date>=${encodeURIComponent(startIso)}&date<=${encodeURIComponent(endIso)}`;
    return fetchOpenF1(path, { ttl: CONFIG.CACHE_TTL.TELEMETRY });
  },

  getCarDataWindow(sessionKey, driverNumber, startIso, endIso) {
    const path = `car_data?session_key=${sessionKey}&driver_number=${driverNumber}&date>=${encodeURIComponent(startIso)}&date<=${encodeURIComponent(endIso)}`;
    return fetchOpenF1(path, { ttl: CONFIG.CACHE_TTL.TELEMETRY });
  },

  getChampionshipDrivers(sessionKey) {
    return fetchOpenF1(`championship_drivers?session_key=${sessionKey}`, {
      ttl: CONFIG.CACHE_TTL.STANDINGS,
    });
  },

  getChampionshipTeams(sessionKey) {
    return fetchOpenF1(`championship_teams?session_key=${sessionKey}`, {
      ttl: CONFIG.CACHE_TTL.STANDINGS,
    });
  },
};
