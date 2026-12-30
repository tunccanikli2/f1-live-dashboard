import { CONFIG, resolveTeamColor, resolveDriverHeadshot } from '../config.js';
import { cache } from '../utils/cache.js';
import { openF1 } from './openf1.js';

/**
 * Fetches Championship Standings from Jolpica (Ergast replacement) first,
 * with seamless fallback to OpenF1 championship endpoints if Jolpica is unavailable/blocked.
 */
async function fetchJolpicaJson(endpoint) {
  const url = `${CONFIG.JOLPICA_BASE}/${endpoint}`;
  const cacheKey = `jolpica:${url}`;
  const cached = cache.get(cacheKey);
  if (cached !== null) return cached;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) {
      throw new Error(`Jolpica HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('json')) {
      throw new Error('Jolpica returned non-JSON response');
    }
    const data = await res.json();
    cache.set(cacheKey, data, CONFIG.CACHE_TTL.STANDINGS);
    return data;
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

function normalizeJolpicaDrivers(json) {
  const listObj = json?.MRData?.StandingsTable?.StandingsLists?.[0];
  const standings = listObj?.DriverStandings || [];
  return {
    season: listObj?.season || '',
    round: listObj?.round || '',
    items: standings.map((row) => {
      const teamName = row.Constructors?.[0]?.name || '—';
      const fullName = `${row.Driver?.givenName || ''} ${row.Driver?.familyName || ''}`.trim();
      const seasonYear = Number(listObj?.season) || 2026;
      return {
        position: Number(row.position),
        driverNumber: row.Driver?.permanentNumber || '—',
        code: row.Driver?.code || row.Driver?.familyName?.slice(0, 3).toUpperCase() || '---',
        fullName,
        nationality: row.Driver?.nationality || '',
        teamName,
        teamColor: resolveTeamColor(teamName),
        points: Number(row.points || 0),
        wins: Number(row.wins || 0),
        deltaPoints: null,
        headshotUrl: resolveDriverHeadshot({ fullName, teamName }, seasonYear),
      };
    }),
  };
}

function normalizeJolpicaConstructors(json) {
  const listObj = json?.MRData?.StandingsTable?.StandingsLists?.[0];
  const standings = listObj?.ConstructorStandings || [];
  return {
    season: listObj?.season || '',
    round: listObj?.round || '',
    items: standings.map((row) => {
      const teamName = row.Constructor?.name || '—';
      return {
        position: Number(row.position),
        teamName,
        nationality: row.Constructor?.nationality || '',
        teamColor: resolveTeamColor(teamName),
        points: Number(row.points || 0),
        wins: Number(row.wins || 0),
        deltaPoints: null,
      };
    }),
  };
}

export const jolpica = {
  async getChampionshipStandings(sessionKey, driversByNumber = {}, seasonYear = '') {
    // 1. Primary: Jolpica Ergast API
    try {
      const [drvJson, conJson] = await Promise.all([
        fetchJolpicaJson('current/driverstandings/?format=json'),
        fetchJolpicaJson('current/constructorstandings/?format=json'),
      ]);

      const drivers = normalizeJolpicaDrivers(drvJson);
      const constructors = normalizeJolpicaConstructors(conJson);

      if (drivers.items.length > 0 && constructors.items.length > 0) {
        return {
          drivers: drivers.items,
          constructors: constructors.items,
          season: drivers.season || seasonYear,
          round: drivers.round,
          source: 'Jolpica F1 API (api.jolpi.ca)',
        };
      }
    } catch (err) {
      console.warn('[Jolpica] Birincil kaynak alınamadı, OpenF1 şampiyona verisine geçiliyor:', err.message);
    }

    // 2. Fallback: OpenF1 Championship endpoints
    const [champDrivers, champTeams] = await Promise.all([
      openF1.getChampionshipDrivers(sessionKey).catch(() => []),
      openF1.getChampionshipTeams(sessionKey).catch(() => []),
    ]);

    const drivers = (Array.isArray(champDrivers) ? champDrivers : [])
      .filter((d) => d.position_current !== null && d.position_current !== undefined)
      .sort((a, b) => a.position_current - b.position_current)
      .map((row) => {
        const info = driversByNumber[row.driver_number];
        const teamName = info?.team_name || '—';
        const gained =
          row.points_current !== null && row.points_start !== null
            ? Number((row.points_current - row.points_start).toFixed(1))
            : null;
        return {
          position: row.position_current,
          driverNumber: row.driver_number,
          code: info?.name_acronym || `#${row.driver_number}`,
          fullName: info?.full_name || `Sürücü #${row.driver_number}`,
          nationality: info?.country_code || '',
          teamName,
          teamColor: resolveTeamColor(teamName, info?.team_colour),
          points: Number(row.points_current || 0),
          wins: null,
          deltaPoints: gained,
          headshotUrl: info?.headshot_url || null,
        };
      });

    const constructors = (Array.isArray(champTeams) ? champTeams : [])
      .filter((t) => t.position_current !== null && t.position_current !== undefined)
      .sort((a, b) => a.position_current - b.position_current)
      .map((row) => {
        const gained =
          row.points_current !== null && row.points_start !== null
            ? Number((row.points_current - row.points_start).toFixed(1))
            : null;
        return {
          position: row.position_current,
          teamName: row.team_name,
          nationality: '',
          teamColor: resolveTeamColor(row.team_name),
          points: Number(row.points_current || 0),
          wins: null,
          deltaPoints: gained,
        };
      });

    return {
      drivers,
      constructors,
      season: seasonYear,
      round: null,
      source: 'OpenF1 Championship API (Jolpica erişilemediği için otomatik yedek)',
    };
  },
};
