/**
 * Central configuration for F1 Live Pit Wall Dashboard
 */
export const CONFIG = {
  OPENF1_BASE: 'https://api.openf1.org/v1',
  JOLPICA_BASE: 'https://api.jolpi.ca/ergast/f1',

  // Polling intervals (ms) — only active during truly LIVE sessions
  POLL_INTERVALS: {
    TIMING: 5000,
    RACE_CONTROL: 10000,
    WEATHER: 45000,
    RADIO: 15000,
    LOCATION: 2500,
  },

  // Minimum spacing between uncached OpenF1 calls to respect rate limits
  OPENF1_REQUEST_GAP_MS: 380,

  // Cache TTL defaults (ms)
  CACHE_TTL: {
    SESSIONS: 10 * 60 * 1000,
    DRIVERS: 10 * 60 * 1000,
    LIVE_FEED: 4000,
    ARCHIVE_FEED: 5 * 60 * 1000,
    STANDINGS: 15 * 60 * 1000,
    TELEMETRY: 10 * 60 * 1000,
  },

  // Tyre compound display definitions
  TYRE_COMPOUNDS: {
    SOFT: { code: 'S', label: 'Soft', color: '#FF3333' },
    MEDIUM: { code: 'M', label: 'Medium', color: '#FFD400' },
    HARD: { code: 'H', label: 'Hard', color: '#F4F4F5' },
    INTERMEDIATE: { code: 'I', label: 'Inter', color: '#22C55E' },
    WET: { code: 'W', label: 'Wet', color: '#3B82F6' },
    UNKNOWN: { code: '?', label: 'Bilinmiyor', color: '#71717A' },
  },

  // Fallback team colors when API omits team_colour
  TEAM_COLORS: {
    'McLaren': '#F47600',
    'Mercedes': '#00D7B6',
    'Ferrari': '#ED1131',
    'Red Bull Racing': '#4781D7',
    'Red Bull': '#4781D7',
    'Williams': '#1868DB',
    'Aston Martin': '#229971',
    'Alpine': '#00A1E8',
    'Haas F1 Team': '#9C9FA2',
    'Haas': '#9C9FA2',
    'Racing Bulls': '#6C98FF',
    'RB': '#6C98FF',
    'Audi': '#F50537',
    'Kick Sauber': '#52E252',
    'Sauber': '#52E252',
    'Cadillac': '#D4AF37',
  },

  // OpenF1 mini-sector color codes
  SEGMENT_COLORS: {
    2048: 'ms-yellow', // Yellow (slower than personal best)
    2049: 'ms-green',  // Green (personal best)
    2051: 'ms-purple', // Purple (overall fastest)
    2064: 'ms-pit',    // Pit lane
  },
};

export function resolveTeamColor(teamName, apiHex) {
  if (apiHex) {
    return apiHex.startsWith('#') ? apiHex : `#${apiHex}`;
  }
  return CONFIG.TEAM_COLORS[teamName] || '#E10600';
}

const TEAM_MEDIA_SLUGS = {
  'McLaren': 'mclaren',
  'Mercedes': 'mercedes',
  'Ferrari': 'ferrari',
  'Red Bull Racing': 'redbullracing',
  'Red Bull': 'redbullracing',
  'Williams': 'williams',
  'Aston Martin': 'astonmartin',
  'Alpine': 'alpine',
  'Alpine F1 Team': 'alpine',
  'Haas F1 Team': 'haasf1team',
  'Haas': 'haasf1team',
  'Racing Bulls': 'racingbulls',
  'RB F1 Team': 'racingbulls',
  'RB': 'racingbulls',
  'Audi': 'audi',
  'Kick Sauber': 'kicksauber',
  'Sauber': 'kicksauber',
  'Cadillac': 'cadillac',
  'Cadillac F1 Team': 'cadillac',
};

const DRIVER_CODE_OVERRIDES = {
  'kimi antonelli': 'andant01',
  'andrea kimi antonelli': 'andant01',
  'max verstappen': 'maxver01',
  'lando norris': 'lannor01',
  'oscar piastri': 'oscpia01',
  'charles leclerc': 'chalec01',
  'lewis hamilton': 'lewham01',
  'george russell': 'georus01',
  'isack hadjar': 'isahad01',
  'fernando alonso': 'feralo01',
  'lance stroll': 'lanstr01',
  'carlos sainz': 'carsai01',
  'alexander albon': 'alealb01',
  'pierre gasly': 'piegas01',
  'franco colapinto': 'fracol01',
  'sergio perez': 'serper01',
  'sergio pérez': 'serper01',
  'valtteri bottas': 'valbot01',
  'gabriel bortoleto': 'gabbor01',
  'nico hulkenberg': 'nichul01',
  'nico hülkenberg': 'nichul01',
  'liam lawson': 'lialaw01',
  'arvid lindblad': 'arvlin01',
  'oliver bearman': 'olibea01',
  'rafael camara': 'rafcam01',
  'rafael câmara': 'rafcam01',
  'esteban ocon': 'estoco01',
  'yuki tsunoda': 'yuktsu01',
  'jack doohan': 'jacdoo01',
};

function asciiSlug(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Resolves up-to-date 2026 official F1 Cloudinary portrait URL (with safe fallback)
 */
export function resolveDriverHeadshot(driver, seasonYear = 2026) {
  const year = Number(seasonYear) >= 2026 ? 2026 : 2026;
  const teamName = driver?.team_name || driver?.teamName || '';
  const teamSlug = TEAM_MEDIA_SLUGS[teamName] || asciiSlug(teamName);

  // Extract official driver code (e.g. "maxver01") from override, legacy URL, or name
  const fullNameRaw = (
    driver?.full_name ||
    driver?.fullName ||
    `${driver?.first_name || ''} ${driver?.last_name || ''}`
  ).trim();
  const normalizedFull = fullNameRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  let driverCode = DRIVER_CODE_OVERRIDES[normalizedFull] || null;

  if (!driverCode && driver?.headshot_url) {
    const match = driver.headshot_url.match(/\/([a-z]{6}\d{2})\.png/i);
    if (match) driverCode = match[1].toLowerCase();
  }

  if (!driverCode && fullNameRaw) {
    const parts = fullNameRaw.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const f3 = asciiSlug(parts[0]).slice(0, 3);
      const l3 = asciiSlug(parts[parts.length - 1]).slice(0, 3);
      if (f3.length === 3 && l3.length === 3) {
        driverCode = `${f3}${l3}01`;
      }
    }
  }

  if (teamSlug && driverCode) {
    return `https://media.formula1.com/image/upload/c_fill,w_256,g_face/q_auto/v1740000000/common/f1/${year}/${teamSlug}/${driverCode}/${year}${teamSlug}${driverCode}right.webp`;
  }

  return driver?.headshot_url || null;
}
