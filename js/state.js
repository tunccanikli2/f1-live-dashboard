import { resolveDriverHeadshot } from './config.js';

/**
 * Centralized reactive-style application state store
 */
const listeners = new Map();

function loadStored(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v !== null ? v : fallback;
  } catch (_) {
    return fallback;
  }
}

export const state = {
  activeTab: 'overview',

  // Operating mode:
  // 'live'   -> Live session if active now, otherwise clean empty standby
  // 'replay' -> Historical race playback controlled by Global Time-Slice Bar
  mode: 'live',
  hasActiveData: false,
  isLiveSession: false,

  // Optional Team Mode ('ALL' = entire grid, or team name e.g. 'Ferrari', 'McLaren')
  selectedTeam: loadStored('f1canli_team', 'ALL'),

  // Spoiler protection: broadcast delay in seconds during live sessions (0..60)
  spoilerDelaySec: Number(loadStored('f1canli_delay', '0')) || 0,

  // F1 TV Battle Radar state
  battleRadarMinimized: false,
  activeBattleKey: null,

  sessionKey: 'latest',
  session: null,
  availableSessions: [],

  // Global Replay timeline (ms epoch)
  replayStartMs: 0,
  replayEndMs: 0,
  replayTimeMs: 0,
  replayPlaying: false,
  replaySpeed: 5,

  // Core session datasets
  drivers: [],
  driversByNumber: {},
  positions: [],
  sessionResults: [],
  intervals: [],
  laps: [],
  stints: [],
  pits: [],
  weather: [],
  raceControl: [],
  teamRadio: [],
  overtakes: [],

  // Track map state
  trackOutline: [],
  mapShowLabels: true,
  highlightedDriver: null,

  // Telemetry comparison state
  compareDriverA: null,
  compareDriverB: null,
  compareLap: null,

  // Championship standings state
  standingsTab: 'drivers',
  driverStandings: [],
  constructorStandings: [],
  standingsSource: '',

  // UI filters
  timingSearch: '',
  rcFilter: 'ALL',
  radioDriverFilter: 'ALL',
};

export function subscribe(event, callback) {
  if (!listeners.has(event)) {
    listeners.set(event, new Set());
  }
  listeners.get(event).add(callback);
  return () => listeners.get(event)?.delete(callback);
}

export function emit(event, payload) {
  const callbacks = listeners.get(event);
  if (!callbacks) return;
  for (const cb of callbacks) {
    try {
      cb(payload, state);
    } catch (err) {
      console.error(`[State Event Error: ${event}]`, err);
    }
  }
}

export function setSelectedTeam(teamName) {
  state.selectedTeam = teamName || 'ALL';
  try {
    localStorage.setItem('f1canli_team', state.selectedTeam);
  } catch (_) {}
  emit('team:changed', state.selectedTeam);
}

export function setSpoilerDelay(seconds) {
  state.spoilerDelaySec = Math.max(0, Math.min(120, Number(seconds) || 0));
  try {
    localStorage.setItem('f1canli_delay', String(state.spoilerDelaySec));
  } catch (_) {}
  emit('delay:changed', state.spoilerDelaySec);
}

export function isDriverInSelectedTeam(driverNumber) {
  if (!state.selectedTeam || state.selectedTeam === 'ALL') return true;
  const drv = state.driversByNumber[driverNumber];
  if (!drv) return false;
  return (drv.team_name || '').toLowerCase() === state.selectedTeam.toLowerCase();
}

export function getSelectedTeamDrivers() {
  if (!state.selectedTeam || state.selectedTeam === 'ALL') return [];
  return (state.drivers || []).filter(
    (d) => (d.team_name || '').toLowerCase() === state.selectedTeam.toLowerCase()
  );
}

export function setDrivers(driverList, seasonYear = 2026) {
  state.drivers = (driverList || []).map((d) => ({
    ...d,
    legacy_headshot_url: d.headshot_url || null,
    headshot_url: resolveDriverHeadshot(d, seasonYear),
  }));

  const map = {};
  for (const d of state.drivers) {
    map[d.driver_number] = d;
  }
  state.driversByNumber = map;
}

export function clearSessionData() {
  state.hasActiveData = false;
  state.isLiveSession = false;
  state.session = null;
  state.drivers = [];
  state.driversByNumber = {};
  state.positions = [];
  state.sessionResults = [];
  state.intervals = [];
  state.laps = [];
  state.stints = [];
  state.pits = [];
  state.weather = [];
  state.raceControl = [];
  state.teamRadio = [];
  state.overtakes = [];
  state.trackOutline = [];
  state.highlightedDriver = null;
  state.compareDriverA = null;
  state.compareDriverB = null;
  state.compareLap = null;
  state.replayStartMs = 0;
  state.replayEndMs = 0;
  state.replayTimeMs = 0;
  state.replayPlaying = false;
  state.activeBattleKey = null;
}

/**
 * Returns the active cutoff timestamp (ms):
 * - In Replay mode -> chosen replayTimeMs
 * - In Live mode with Spoiler Delay -> Date.now() - spoilerDelaySec * 1000
 * - Otherwise -> null (real-time latest)
 */
export function getCutoffMs() {
  if (state.mode === 'replay' && state.replayTimeMs > 0) {
    return state.replayTimeMs;
  }
  if (state.mode === 'live' && state.isLiveSession && state.spoilerDelaySec > 0) {
    return Date.now() - state.spoilerDelaySec * 1000;
  }
  return null;
}
