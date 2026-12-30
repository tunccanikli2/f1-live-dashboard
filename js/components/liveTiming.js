import { state, getCutoffMs, isDriverInSelectedTeam } from '../state.js';
import { resolveTeamColor } from '../config.js';
import {
  formatLapTime,
  formatSectorTime,
  formatGap,
  renderTyreBadge,
  renderMiniSectors,
  renderEmptyStandbyHtml,
  escapeHtml,
} from '../utils/formatters.js';
import { switchTab } from './sidebar.js';
import { selectDriverForComparison } from './telemetry.js';

/**
 * Builds unified timing table rows combining drivers, positions/results,
 * intervals, laps, stints, pit stops, and overtakes — accurately filtered
 * to `cutoffMs` when replaying a historical session at a chosen clock time!
 */
export function buildTimingRows() {
  if (!state.hasActiveData) return [];
  const drivers = state.drivers || [];
  if (drivers.length === 0) return [];

  const cutoffMs = getCutoffMs();
  const isAtReplayEnd =
    cutoffMs === null || (state.replayEndMs > 0 && cutoffMs >= state.replayEndMs - 5000);

  // Latest position <= cutoffMs
  const posMap = new Map();
  for (const p of state.positions || []) {
    const t = new Date(p.date).getTime();
    if (cutoffMs !== null && t > cutoffMs) continue;
    const existing = posMap.get(p.driver_number);
    if (!existing || t >= existing.t) {
      posMap.set(p.driver_number, { position: p.position, t });
    }
  }

  // Final classification map (only applied when live finished or replay slider is at finish)
  const resultMap = new Map();
  if (isAtReplayEnd) {
    for (const r of state.sessionResults || []) {
      resultMap.set(r.driver_number, r);
    }
  }

  // Latest interval/gap map (for live mode)
  const intervalMap = new Map();
  for (const iv of state.intervals || []) {
    const t = new Date(iv.date).getTime();
    if (cutoffMs !== null && t > cutoffMs) continue;
    const existing = intervalMap.get(iv.driver_number);
    if (!existing || t >= existing.t) {
      intervalMap.set(iv.driver_number, { ...iv, t });
    }
  }

  // Laps up to cutoffMs + overall fastest sectors & lap up to cutoffMs
  const lapsByDriver = new Map();
  let overallFastestLap = Infinity;
  let overallBestS1 = Infinity;
  let overallBestS2 = Infinity;
  let overallBestS3 = Infinity;
  let fastestLapDriver = null;

  for (const lap of state.laps || []) {
    if (cutoffMs !== null && lap.date_start) {
      const lapStartMs = new Date(lap.date_start).getTime();
      if (lapStartMs > cutoffMs) continue;
    }

    if (!lapsByDriver.has(lap.driver_number)) {
      lapsByDriver.set(lap.driver_number, []);
    }
    lapsByDriver.get(lap.driver_number).push(lap);

    // Only count completed laps for fastest lap & sector benchmarks
    const lapEndMs =
      lap.date_start && lap.lap_duration
        ? new Date(lap.date_start).getTime() + lap.lap_duration * 1000
        : 0;
    const isCompleted = cutoffMs === null || (lapEndMs > 0 && lapEndMs <= cutoffMs);

    if (isCompleted) {
      if (lap.lap_duration && lap.lap_duration > 40 && lap.lap_duration < overallFastestLap) {
        overallFastestLap = lap.lap_duration;
        fastestLapDriver = lap.driver_number;
      }
      if (lap.duration_sector_1 && lap.duration_sector_1 < overallBestS1) overallBestS1 = lap.duration_sector_1;
      if (lap.duration_sector_2 && lap.duration_sector_2 < overallBestS2) overallBestS2 = lap.duration_sector_2;
      if (lap.duration_sector_3 && lap.duration_sector_3 < overallBestS3) overallBestS3 = lap.duration_sector_3;
    }
  }

  // Stints per driver
  const stintsByDriver = new Map();
  for (const st of state.stints || []) {
    if (!stintsByDriver.has(st.driver_number)) {
      stintsByDriver.set(st.driver_number, []);
    }
    stintsByDriver.get(st.driver_number).push(st);
  }

  // Pit stops up to cutoffMs
  const pitsByDriver = new Map();
  for (const pit of state.pits || []) {
    if (cutoffMs !== null && pit.date && new Date(pit.date).getTime() > cutoffMs) continue;
    if (!pitsByDriver.has(pit.driver_number)) {
      pitsByDriver.set(pit.driver_number, []);
    }
    pitsByDriver.get(pit.driver_number).push(pit);
  }

  // Overtakes up to cutoffMs
  const overtakesByDriver = new Map();
  for (const ov of state.overtakes || []) {
    if (cutoffMs !== null && ov.date && new Date(ov.date).getTime() > cutoffMs) continue;
    const n = ov.overtaking_driver_number;
    overtakesByDriver.set(n, (overtakesByDriver.get(n) || 0) + 1);
  }

  // Map: driver_number -> Map<lap_number, lapFinishMs> for dynamic time-sliced gap calculation
  const lapFinishLookup = new Map();
  const maxLapByDriver = new Map();

  for (const [drvNum, dLaps] of lapsByDriver.entries()) {
    const finMap = new Map();
    let maxCompletedLap = 0;
    for (const l of dLaps) {
      if (l.date_start && l.lap_duration) {
        const finMs = new Date(l.date_start).getTime() + l.lap_duration * 1000;
        if (cutoffMs === null || finMs <= cutoffMs) {
          finMap.set(l.lap_number, finMs);
          if (l.lap_number > maxCompletedLap) maxCompletedLap = l.lap_number;
        }
      }
    }
    lapFinishLookup.set(drvNum, finMap);
    maxLapByDriver.set(drvNum, maxCompletedLap);
  }

  const rows = drivers.map((drv) => {
    const num = drv.driver_number;
    const res = resultMap.get(num);
    const iv = intervalMap.get(num);
    const driverLaps = (lapsByDriver.get(num) || []).sort((a, b) => a.lap_number - b.lap_number);

    // Completed laps up to cutoffMs
    const completedLaps = driverLaps.filter((l) => {
      if (!l.lap_duration) return false;
      if (cutoffMs === null) return true;
      if (!l.date_start) return true;
      return new Date(l.date_start).getTime() + l.lap_duration * 1000 <= cutoffMs;
    });

    const lastCompletedLap = completedLaps[completedLaps.length - 1] || null;
    const latestLap = driverLaps[driverLaps.length - 1] || null;

    let bestLap = Infinity;
    let pbS1 = Infinity;
    let pbS2 = Infinity;
    let pbS3 = Infinity;
    for (const l of completedLaps) {
      if (l.lap_duration && l.lap_duration > 40 && l.lap_duration < bestLap) bestLap = l.lap_duration;
      if (l.duration_sector_1 && l.duration_sector_1 < pbS1) pbS1 = l.duration_sector_1;
      if (l.duration_sector_2 && l.duration_sector_2 < pbS2) pbS2 = l.duration_sector_2;
      if (l.duration_sector_3 && l.duration_sector_3 < pbS3) pbS3 = l.duration_sector_3;
    }

    const currentLapCount = res?.number_of_laps || latestLap?.lap_number || 0;

    // Filter stints active up to currentLapCount
    const allStints = (stintsByDriver.get(num) || []).sort((a, b) => a.stint_number - b.stint_number);
    const activeStints =
      cutoffMs !== null && currentLapCount > 0
        ? allStints.filter((st) => (st.lap_start || 1) <= currentLapCount)
        : allStints;
    const currentStint = activeStints[activeStints.length - 1] || allStints[0] || null;

    const tyreAge = currentStint
      ? Math.max(
          0,
          Math.min(currentStint.lap_end || currentLapCount, currentLapCount || 1) -
            (currentStint.lap_start || 1) +
            (currentStint.tyre_age_at_start || 0) +
            1
        )
      : null;

    const driverPits = pitsByDriver.get(num) || [];
    const position = res?.position || posMap.get(num)?.position || 99;

    // Detect mid-race retirement in Replay mode (no new lap started for > 4 minutes while race continues)
    let isRetiredAtTime = Boolean(res?.dnf || res?.dns || res?.dsq);
    if (!isRetiredAtTime && cutoffMs !== null && latestLap?.date_start) {
      const lastActivityMs =
        new Date(latestLap.date_start).getTime() + (latestLap.lap_duration || 95) * 1000;
      if (cutoffMs - lastActivityMs > 260_000 && cutoffMs > state.replayStartMs + 300_000) {
        isRetiredAtTime = true;
      }
    }

    const gap = res?.dnf
      ? 'DNF'
      : res?.dns
      ? 'DNS'
      : res?.dsq
      ? 'DSQ'
      : isRetiredAtTime
      ? 'OUT'
      : res?.gap_to_leader !== undefined && res?.gap_to_leader !== null
      ? res.gap_to_leader
      : iv?.gap_to_leader ?? null;

    return {
      position,
      driverNumber: num,
      acronym: drv.name_acronym || `#${num}`,
      fullName: drv.full_name || drv.broadcast_name || `Sürücü #${num}`,
      teamName: drv.team_name || '—',
      teamColor: resolveTeamColor(drv.team_name, drv.team_colour),
      headshotUrl: drv.headshot_url || null,
      legacyHeadshotUrl: drv.legacy_headshot_url || null,
      gapToLeader: gap,
      interval: iv?.interval ?? null,
      lapsCompleted: currentLapCount,
      completedLapCount: maxLapByDriver.get(num) || 0,
      lastLap: lastCompletedLap?.lap_duration ?? null,
      bestLap: bestLap < Infinity ? bestLap : null,
      isFastestOverall: num === fastestLapDriver,
      s1: lastCompletedLap?.duration_sector_1 ?? null,
      s2: lastCompletedLap?.duration_sector_2 ?? null,
      s3: lastCompletedLap?.duration_sector_3 ?? null,
      s1Color: sectorColorClass(lastCompletedLap?.duration_sector_1, pbS1, overallBestS1),
      s2Color: sectorColorClass(lastCompletedLap?.duration_sector_2, pbS2, overallBestS2),
      s3Color: sectorColorClass(lastCompletedLap?.duration_sector_3, pbS3, overallBestS3),
      segmentsS1: lastCompletedLap?.segments_sector_1 || [],
      segmentsS2: lastCompletedLap?.segments_sector_2 || [],
      segmentsS3: lastCompletedLap?.segments_sector_3 || [],
      topSpeed: lastCompletedLap?.st_speed || lastCompletedLap?.i2_speed || null,
      compound: currentStint?.compound || 'UNKNOWN',
      tyreAge,
      stints: activeStints,
      pitCount: driverPits.length,
      overtakes: overtakesByDriver.get(num) || 0,
      dnf: isRetiredAtTime,
    };
  });

  rows.sort((a, b) => a.position - b.position);

  // Dynamically compute Gap to Leader & Interval at chosen replay time from lap finish timestamps
  const leader = rows[0];
  if (leader && cutoffMs !== null && !isAtReplayEnd) {
    const leaderFinMap = lapFinishLookup.get(leader.driverNumber) || new Map();
    const leaderMaxLap = leader.completedLapCount;
    leader.gapToLeader = 0;

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (r.dnf || r.gapToLeader !== null) continue;
      const drvFinMap = lapFinishLookup.get(r.driverNumber) || new Map();
      const refLap = Math.min(r.completedLapCount, leaderMaxLap);

      if (leaderMaxLap - r.completedLapCount >= 2) {
        r.gapToLeader = `+${leaderMaxLap - r.completedLapCount} TUR`;
      } else if (refLap > 0 && drvFinMap.has(refLap) && leaderFinMap.has(refLap)) {
        const diffSec = (drvFinMap.get(refLap) - leaderFinMap.get(refLap)) / 1000;
        if (Number.isFinite(diffSec) && diffSec >= 0) {
          r.gapToLeader = Number(diffSec.toFixed(3));
        }
      }
    }
  }

  // Derive exact interval-to-car-ahead when numeric gap exists
  for (let i = 1; i < rows.length; i++) {
    const curr = rows[i];
    const prev = rows[i - 1];
    if (curr.interval === null && !curr.dnf && typeof curr.gapToLeader === 'number') {
      const prevGap = typeof prev.gapToLeader === 'number' ? prev.gapToLeader : 0;
      const diff = curr.gapToLeader - prevGap;
      if (Number.isFinite(diff) && diff >= 0) {
        curr.interval = Number(diff.toFixed(3));
      }
    }
  }

  // Compute circuit median pit lane time loss for Virtual Pit Exit (Undercut) projections
  const pitDurations = (state.pits || [])
    .map((p) => Number(p.lane_duration || p.pit_duration))
    .filter((d) => Number.isFinite(d) && d >= 14 && d <= 38)
    .sort((a, b) => a - b);
  const avgPitLoss =
    pitDurations.length > 0 ? pitDurations[Math.floor(pitDurations.length / 2)] : 21.5;

  const numericRunners = rows.filter(
    (r) => !r.dnf && (r.position === 1 || typeof r.gapToLeader === 'number')
  );

  for (const r of rows) {
    if (r.dnf || (r.position !== 1 && typeof r.gapToLeader !== 'number')) {
      r.virtualPitExit = '—';
      continue;
    }
    const baseGap = r.position === 1 ? 0 : r.gapToLeader;
    const projectedGap = baseGap + avgPitLoss;

    let carsAheadCount = 0;
    let carDirectlyAhead = null;
    for (const other of numericRunners) {
      if (other.driverNumber === r.driverNumber) continue;
      const otherGap = other.position === 1 ? 0 : other.gapToLeader;
      if (otherGap < projectedGap) {
        carsAheadCount++;
        carDirectlyAhead = other;
      }
    }

    const projectedPos = carsAheadCount + 1;
    r.virtualPitExit = carDirectlyAhead
      ? `P${projectedPos} (${carDirectlyAhead.acronym})`
      : `P${projectedPos} (Boş)`;
  }

  return rows;
}

function sectorColorClass(val, pb, overall) {
  if (!val) return 'text-zinc-500';
  if (Math.abs(val - overall) < 0.002) return 'text-purple-400 font-bold';
  if (Math.abs(val - pb) < 0.002) return 'text-emerald-400 font-semibold';
  return 'text-amber-300';
}

export function initLiveTimingEvents() {
  const searchInput = document.getElementById('timing-search');
  searchInput?.addEventListener('input', (e) => {
    state.timingSearch = e.target.value.trim().toLowerCase();
    renderFullTimingTable();
  });

  document.addEventListener('click', (e) => {
    const compareBtn = e.target.closest('[data-compare-driver]');
    if (!compareBtn) return;
    const drvNum = Number(compareBtn.dataset.compareDriver);
    selectDriverForComparison(drvNum);
    switchTab('telemetry');
  });
}

export function renderOverviewKpis(rows) {
  const leaderEl = document.getElementById('kpi-leader');
  const leaderSubEl = document.getElementById('kpi-leader-sub');
  const fastestEl = document.getElementById('kpi-fastest-lap');
  const fastestDrvEl = document.getElementById('kpi-fastest-driver');
  const overtakesEl = document.getElementById('kpi-overtakes');
  const pitsEl = document.getElementById('kpi-pitstops');
  const pitsSubEl = document.getElementById('kpi-pitstops-sub');

  if (!state.hasActiveData || rows.length === 0) {
    if (leaderEl) {
      leaderEl.textContent = '--';
      leaderEl.className = 'text-xl font-bold mt-1 text-zinc-500';
    }
    if (leaderSubEl) leaderSubEl.textContent = 'Aktif seans yok';
    if (fastestEl) {
      fastestEl.textContent = '--:--.---';
      fastestEl.className = 'text-xl font-bold mt-1 text-zinc-500 font-mono';
    }
    if (fastestDrvEl) fastestDrvEl.textContent = '--';
    if (overtakesEl) {
      overtakesEl.textContent = '--';
      overtakesEl.className = 'text-xl font-bold mt-1 text-zinc-500 font-mono';
    }
    if (pitsEl) {
      pitsEl.textContent = '--';
      pitsEl.className = 'text-xl font-bold mt-1 text-zinc-500 font-mono';
    }
    if (pitsSubEl) pitsSubEl.textContent = 'En hızlı pit: --';
    return;
  }

  const cutoffMs = getCutoffMs();
  const leader = rows[0];
  if (leader && leaderEl) {
    leaderEl.className = 'text-xl font-bold mt-1 text-white';
    leaderEl.innerHTML = `<span class="inline-block w-1.5 h-4 rounded-sm mr-2 align-middle" style="background:${leader.teamColor}"></span>${escapeHtml(leader.fullName)}`;
    leaderSubEl.textContent = `${leader.teamName} · ${leader.lapsCompleted} Tur`;
  }

  const fastestRow = rows.find((r) => r.isFastestOverall);
  if (fastestRow && fastestEl) {
    fastestEl.className = 'text-xl font-bold mt-1 text-purple-400 font-mono';
    fastestEl.textContent = formatLapTime(fastestRow.bestLap);
    fastestDrvEl.textContent = `${fastestRow.fullName} (${fastestRow.teamName})`;
  } else if (fastestEl) {
    fastestEl.className = 'text-xl font-bold mt-1 text-zinc-500 font-mono';
    fastestEl.textContent = '--:--.---';
    fastestDrvEl.textContent = 'Bu saate kadar tur yok';
  }

  const overtakesFiltered = (state.overtakes || []).filter(
    (o) => cutoffMs === null || new Date(o.date).getTime() <= cutoffMs
  );
  if (overtakesEl) {
    overtakesEl.className = 'text-xl font-bold mt-1 text-white font-mono';
    overtakesEl.textContent = String(overtakesFiltered.length);
  }

  const pitsFiltered = (state.pits || []).filter(
    (p) => cutoffMs === null || !p.date || new Date(p.date).getTime() <= cutoffMs
  );
  if (pitsEl) {
    pitsEl.className = 'text-xl font-bold mt-1 text-white font-mono';
    pitsEl.textContent = String(pitsFiltered.length);
    const validStops = pitsFiltered
      .map((p) => ({ d: p.stop_duration || p.pit_duration, drv: p.driver_number }))
      .filter((x) => x.d && x.d > 1.5 && x.d < 45)
      .sort((a, b) => a.d - b.d);
    if (validStops.length > 0 && pitsSubEl) {
      const best = validStops[0];
      const info = state.driversByNumber[best.drv];
      pitsSubEl.textContent = `En hızlı: ${Number(best.d).toFixed(2)}s (${info?.name_acronym || `#${best.drv}`})`;
    } else if (pitsSubEl) {
      pitsSubEl.textContent = 'En hızlı pit: --';
    }
  }
}

export function renderLiveTiming() {
  const rows = buildTimingRows();
  renderOverviewKpis(rows);
  renderOverviewTimingTable(rows);
  renderFullTimingTable(rows);
}

function renderOverviewTimingTable(rows) {
  const container = document.getElementById('overview-timing-container');
  if (!container) return;

  if (!state.hasActiveData) {
    container.innerHTML = renderEmptyStandbyHtml(
      'Aktif Canlı Yarış Bulunmuyor',
      'Şu an devam eden bir Formula 1 seansı yok. Canlı yarış başladığında veriler otomatik akacaktır; geçmiş bir yarışı saat dilimlerine göre incelemek için Replay modunu açabilirsin.'
    );
    return;
  }

  const visibleRows =
    state.selectedTeam !== 'ALL'
      ? rows.filter((r) => isDriverInSelectedTeam(r.driverNumber))
      : rows;

  if (visibleRows.length === 0) {
    container.innerHTML = `<div class="p-8 text-center text-sm text-zinc-500">Seçilen takım için sıralama verisi bulunamadı.</div>`;
    return;
  }

  const bodyHtml = visibleRows
    .map((r) => {
      const isLeader = r.position === 1;
      const gapBadge = r.dnf
        ? `<span class="px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 text-[11px] font-bold">${escapeHtml(r.gapToLeader)}</span>`
        : `<span class="font-mono text-xs ${isLeader ? 'text-f1-redBright font-bold' : 'text-zinc-200'}">${formatGap(r.gapToLeader, isLeader)}</span>`;

      return `
        <tr class="timing-row border-b border-white/[0.04] ${r.dnf ? 'opacity-55' : ''}">
          <td class="py-2.5 pl-4 pr-2 font-mono text-xs font-bold text-zinc-300 w-9">${r.position < 99 ? r.position : '—'}</td>
          <td class="py-2.5 px-2">
            <div class="flex items-center gap-2.5">
              <span class="w-1 h-7 rounded-full shrink-0" style="background:${r.teamColor}"></span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-bold text-white tracking-wide">${escapeHtml(r.acronym)}</span>
                  <span class="text-[11px] text-zinc-400 truncate hidden sm:inline">${escapeHtml(r.fullName)}</span>
                  ${r.isFastestOverall ? '<span title="En Hızlı Tur" class="w-2 h-2 rounded-full bg-purple-500 shadow-[0_0_8px_#a855f7]"></span>' : ''}
                </div>
                <div class="text-[10px] text-zinc-500 truncate">${escapeHtml(r.teamName)}</div>
              </div>
            </div>
          </td>
          <td class="py-2.5 px-2 text-right whitespace-nowrap">${gapBadge}</td>
          <td class="py-2.5 px-2 text-right font-mono text-xs whitespace-nowrap ${r.isFastestOverall ? 'text-purple-400 font-bold' : 'text-zinc-200'}">${formatLapTime(r.lastLap)}</td>
          <td class="py-2.5 px-2 text-center whitespace-nowrap">${renderTyreBadge(r.compound, r.tyreAge)}</td>
          <td class="py-2.5 px-2 text-center font-mono text-xs text-zinc-300">${r.pitCount}</td>
          <td class="py-2.5 pr-4 pl-2 text-right">
            <button data-compare-driver="${r.driverNumber}" title="Telemetri Karşılaştır" class="px-2 py-1 rounded bg-white/5 hover:bg-f1-red/25 hover:text-white border border-white/10 hover:border-f1-red/50 text-[10px] font-bold uppercase tracking-wider text-zinc-300 transition">
              VS
            </button>
          </td>
        </tr>
      `;
    })
    .join('');

  container.innerHTML = `
    <table class="w-full text-left border-collapse">
      <thead>
        <tr class="text-[10px] uppercase tracking-widest text-zinc-500 border-b border-white/[0.07] bg-white/[0.015]">
          <th class="py-2.5 pl-4 pr-2">Poz</th>
          <th class="py-2.5 px-2">Sürücü</th>
          <th class="py-2.5 px-2 text-right">Fark (Gap)</th>
          <th class="py-2.5 px-2 text-right">Son Tur</th>
          <th class="py-2.5 px-2 text-center">Lastik</th>
          <th class="py-2.5 px-2 text-center">Pit</th>
          <th class="py-2.5 pr-4 pl-2 text-right">Analiz</th>
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;
}

function renderFullTimingTable(precomputedRows = null) {
  const container = document.getElementById('full-timing-container');
  if (!container) return;

  if (!state.hasActiveData) {
    container.innerHTML = renderEmptyStandbyHtml(
      'Canlı Sıralama Verisi Bekleniyor',
      'Aktif bir yarış seansı olmadığı için canlı sıralama tablosu boş. Eski bir yarışı seçip saat çubuğundan dilediğin ana gidebilirsin.'
    );
    return;
  }

  let rows = precomputedRows || buildTimingRows();
  if (state.selectedTeam !== 'ALL') {
    rows = rows.filter((r) => isDriverInSelectedTeam(r.driverNumber));
  }
  if (state.timingSearch) {
    const q = state.timingSearch;
    rows = rows.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.acronym.toLowerCase().includes(q) ||
        r.teamName.toLowerCase().includes(q) ||
        String(r.driverNumber).includes(q)
    );
  }

  if (rows.length === 0) {
    container.innerHTML = `<div class="p-8 text-center text-sm text-zinc-500">Eşleşen sürücü bulunamadı.</div>`;
    return;
  }

  const bodyHtml = rows
    .map((r) => {
      const isLeader = r.position === 1;
      const stintHistoryHtml = r.stints
        .map((st) => renderTyreBadge(st.compound))
        .join('<span class="text-zinc-600 mx-0.5 text-[10px]">›</span>');

      const gapCell = r.dnf
        ? `<span class="px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 text-[11px] font-bold">${escapeHtml(r.gapToLeader)}</span>`
        : `<span class="font-mono text-xs ${isLeader ? 'text-f1-redBright font-bold' : 'text-zinc-200'}">${formatGap(r.gapToLeader, isLeader)}</span>`;

      return `
        <tr class="timing-row border-b border-white/[0.045] ${r.dnf ? 'opacity-55' : ''}">
          <td class="py-2.5 pl-3 pr-1.5 font-mono text-xs font-bold text-white w-8">${r.position < 99 ? r.position : '—'}</td>
          <td class="py-2.5 px-1.5">
            <div class="flex items-center gap-2 min-w-[140px]">
              <span class="w-1 h-7 rounded-full shrink-0" style="background:${r.teamColor}"></span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-[10px] font-mono text-zinc-500">#${r.driverNumber}</span>
                  <span class="text-xs font-bold text-white truncate">${escapeHtml(r.fullName)}</span>
                </div>
                <div class="text-[10px] text-zinc-400 truncate">${escapeHtml(r.teamName)}</div>
              </div>
            </div>
          </td>
          <td class="py-2.5 px-1.5 text-right whitespace-nowrap">${gapCell}</td>
          <td class="py-2.5 px-1.5 text-right font-mono text-[11px] text-zinc-400 whitespace-nowrap">
            ${isLeader || r.dnf ? '—' : formatGap(r.interval, false)}
          </td>
          <td class="py-2.5 px-1.5 text-right font-mono text-xs text-white whitespace-nowrap">${formatLapTime(r.lastLap)}</td>
          <td class="py-2.5 px-1.5 text-right font-mono text-xs whitespace-nowrap ${r.isFastestOverall ? 'text-purple-400 font-bold' : 'text-emerald-400'}">
            ${formatLapTime(r.bestLap)}
          </td>
          <td class="py-2.5 px-1 text-center whitespace-nowrap">
            <div class="font-mono text-[11px] ${r.s1Color}">${formatSectorTime(r.s1)}</div>
            <div class="mt-0.5">${renderMiniSectors(r.segmentsS1, 5)}</div>
          </td>
          <td class="py-2.5 px-1 text-center whitespace-nowrap">
            <div class="font-mono text-[11px] ${r.s2Color}">${formatSectorTime(r.s2)}</div>
            <div class="mt-0.5">${renderMiniSectors(r.segmentsS2, 5)}</div>
          </td>
          <td class="py-2.5 px-1 text-center whitespace-nowrap">
            <div class="font-mono text-[11px] ${r.s3Color}">${formatSectorTime(r.s3)}</div>
            <div class="mt-0.5">${renderMiniSectors(r.segmentsS3, 5)}</div>
          </td>
          <td class="py-2.5 px-1.5 text-center font-mono text-[11px] text-zinc-300 whitespace-nowrap" title="Şimdi pite girse çıkacağı tahmini sıra">
            ${escapeHtml(r.virtualPitExit || '—')}
          </td>
          <td class="py-2.5 px-1.5 whitespace-nowrap">
            <div class="flex items-center justify-center gap-1">
              ${renderTyreBadge(r.compound, r.tyreAge)}
            </div>
            ${r.stints.length > 1 ? `<div class="mt-0.5 flex items-center justify-center scale-75 opacity-80">${stintHistoryHtml}</div>` : ''}
          </td>
          <td class="py-2.5 px-1.5 text-center font-mono text-xs font-bold text-white">${r.pitCount}</td>
          <td class="py-2.5 px-1.5 text-center font-mono text-xs text-emerald-400">${r.overtakes > 0 ? `+${r.overtakes}` : '0'}</td>
          <td class="py-2.5 pr-3 pl-1.5 text-right whitespace-nowrap">
            <button data-compare-driver="${r.driverNumber}" class="px-2 py-1 rounded bg-white/5 hover:bg-f1-red border border-white/10 hover:border-f1-red text-[11px] font-bold text-zinc-200 hover:text-white transition">
              VS
            </button>
          </td>
        </tr>
      `;
    })
    .join('');

  container.innerHTML = `
    <table class="w-full text-left border-collapse">
      <thead>
        <tr class="text-[10px] uppercase tracking-wider text-zinc-500 border-b border-white/[0.08] bg-white/[0.015]">
          <th class="py-2.5 pl-3 pr-1.5">Poz</th>
          <th class="py-2.5 px-1.5">Sürücü / Takım</th>
          <th class="py-2.5 px-1.5 text-right">Gap</th>
          <th class="py-2.5 px-1.5 text-right">Interval</th>
          <th class="py-2.5 px-1.5 text-right">Son Tur</th>
          <th class="py-2.5 px-1.5 text-right">En İyi</th>
          <th class="py-2.5 px-1 text-center">Sektör 1</th>
          <th class="py-2.5 px-1 text-center">Sektör 2</th>
          <th class="py-2.5 px-1 text-center">Sektör 3</th>
          <th class="py-2.5 px-1.5 text-center">Pit Çıkışı</th>
          <th class="py-2.5 px-1.5 text-center">Lastik</th>
          <th class="py-2.5 px-1.5 text-center">Pit</th>
          <th class="py-2.5 px-1.5 text-center">Geçiş</th>
          <th class="py-2.5 pr-3 pl-1.5 text-right">Analiz</th>
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;
}
