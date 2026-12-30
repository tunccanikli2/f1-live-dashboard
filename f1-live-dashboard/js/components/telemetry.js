import { state, subscribe, getSelectedTeamDrivers } from '../state.js';
import { resolveTeamColor } from '../config.js';
import { openF1 } from '../api/openf1.js';
import { formatLapTime, renderEmptyStandbyHtml, escapeHtml } from '../utils/formatters.js';
import { buildTimingRows } from './liveTiming.js';

/**
 * 2-Driver Head-to-Head Telemetry & Lap Comparison Component (Chart.js)
 * Uses 2026 official portraits & supports clean empty standby state
 */
const charts = {
  speed: null,
  throttleBrake: null,
  lapTimes: null,
  gap: null,
};

let initializedForSession = null;

export function initTelemetryEvents() {
  const runBtn = document.getElementById('compare-run-btn');
  const selA = document.getElementById('compare-driver-a');
  const selB = document.getElementById('compare-driver-b');
  const selLap = document.getElementById('compare-lap-select');

  runBtn?.addEventListener('click', () => {
    state.compareDriverA = Number(selA.value);
    state.compareDriverB = Number(selB.value);
    state.compareLap = Number(selLap.value);
    runTelemetryComparison();
  });

  selA?.addEventListener('change', () => {
    state.compareDriverA = Number(selA.value);
    populateLapDropdown();
  });

  selB?.addEventListener('change', () => {
    state.compareDriverB = Number(selB.value);
    populateLapDropdown();
  });

  subscribe('tab:changed', (tab) => {
    if (tab === 'telemetry') {
      ensureTelemetryReady();
    }
  });
}

export function resetTelemetryView() {
  initializedForSession = null;
  Object.keys(charts).forEach((k) => {
    charts[k]?.destroy();
    charts[k] = null;
  });

  const emptyEl = document.getElementById('telemetry-empty-state');
  const contentEl = document.getElementById('telemetry-content');
  if (!state.hasActiveData) {
    if (emptyEl) {
      emptyEl.classList.remove('hidden');
      emptyEl.innerHTML = renderEmptyStandbyHtml(
        'Telemetri Karşılaştırması Bekleniyor',
        'Aktif canlı yarış olmadığı için 2 sürücü karşılaştırma grafikleri boş. Eski bir yarışı yüklemek için Replay modunu açabilirsin.'
      );
    }
    contentEl?.classList.add('hidden');
  } else {
    emptyEl?.classList.add('hidden');
    contentEl?.classList.remove('hidden');
  }
}

export function selectDriversForComparison(driverA, driverB) {
  if (!state.hasActiveData || !driverA || !driverB) return;
  state.compareDriverA = Number(driverA);
  state.compareDriverB = Number(driverB);
  populateTelemetrySelectors();
  runTelemetryComparison();
}

export function selectDriverForComparison(driverNumber) {
  if (!state.hasActiveData) return;
  const rows = buildTimingRows();
  const leader = rows[0]?.driverNumber;

  if (driverNumber === leader && rows[1]) {
    state.compareDriverA = leader;
    state.compareDriverB = rows[1].driverNumber;
  } else {
    state.compareDriverA = driverNumber;
    if (!state.compareDriverB || state.compareDriverB === driverNumber) {
      state.compareDriverB = leader && leader !== driverNumber ? leader : rows[1]?.driverNumber;
    }
  }

  populateTelemetrySelectors();
  runTelemetryComparison();
}

export function populateTelemetrySelectors() {
  const emptyEl = document.getElementById('telemetry-empty-state');
  const contentEl = document.getElementById('telemetry-content');

  if (!state.hasActiveData) {
    resetTelemetryView();
    return;
  }

  emptyEl?.classList.add('hidden');
  contentEl?.classList.remove('hidden');

  const selA = document.getElementById('compare-driver-a');
  const selB = document.getElementById('compare-driver-b');
  if (!selA || !selB) return;

  const rows = buildTimingRows();
  if (rows.length < 2) return;

  const optsHtml = rows
    .map(
      (r) =>
        `<option value="${r.driverNumber}">P${r.position < 99 ? r.position : '-'} · #${r.driverNumber} ${escapeHtml(r.fullName)} (${escapeHtml(r.teamName)})</option>`
    )
    .join('');

  selA.innerHTML = optsHtml;
  selB.innerHTML = optsHtml;

  const validNums = new Set(rows.map((r) => r.driverNumber));
  const teamDrvs = state.selectedTeam !== 'ALL' ? getSelectedTeamDrivers() : [];

  if (teamDrvs.length >= 2 && validNums.has(teamDrvs[0].driver_number) && validNums.has(teamDrvs[1].driver_number)) {
    // When Team Mode is active, default comparison to the team's 2 drivers
    if (
      !validNums.has(state.compareDriverA) ||
      !validNums.has(state.compareDriverB) ||
      (!teamDrvs.some((d) => d.driver_number === state.compareDriverA) &&
        !teamDrvs.some((d) => d.driver_number === state.compareDriverB))
    ) {
      state.compareDriverA = teamDrvs[0].driver_number;
      state.compareDriverB = teamDrvs[1].driver_number;
    }
  } else {
    if (!validNums.has(state.compareDriverA)) state.compareDriverA = rows[0].driverNumber;
    if (!validNums.has(state.compareDriverB) || state.compareDriverB === state.compareDriverA) {
      state.compareDriverB = rows[1].driverNumber;
    }
  }

  selA.value = String(state.compareDriverA);
  selB.value = String(state.compareDriverB);

  populateLapDropdown();
}

function populateLapDropdown() {
  const selLap = document.getElementById('compare-lap-select');
  if (!selLap) return;

  const lapsA = new Map();
  const lapsB = new Map();
  for (const l of state.laps || []) {
    if (!l.date_start || !l.lap_duration || l.lap_duration < 40) continue;
    if (l.driver_number === state.compareDriverA) lapsA.set(l.lap_number, l);
    if (l.driver_number === state.compareDriverB) lapsB.set(l.lap_number, l);
  }

  const commonLaps = [...lapsA.keys()]
    .filter((n) => lapsB.has(n))
    .sort((a, b) => a - b);

  if (commonLaps.length === 0) {
    selLap.innerHTML = '<option value="">Ortak tur bulunamadı</option>';
    state.compareLap = null;
    return;
  }

  let bestLapNum = commonLaps[Math.min(commonLaps.length - 1, Math.floor(commonLaps.length / 2))];
  let minCombined = Infinity;
  for (const n of commonLaps) {
    const la = lapsA.get(n);
    const lb = lapsB.get(n);
    if (!la.is_pit_out_lap && !lb.is_pit_out_lap) {
      const sum = la.lap_duration + lb.lap_duration;
      if (sum < minCombined) {
        minCombined = sum;
        bestLapNum = n;
      }
    }
  }

  selLap.innerHTML = commonLaps
    .map((n) => {
      const la = lapsA.get(n);
      const lb = lapsB.get(n);
      return `<option value="${n}">Tur ${n} (${formatLapTime(la.lap_duration)} vs ${formatLapTime(lb.lap_duration)})</option>`;
    })
    .join('');

  if (!commonLaps.includes(state.compareLap)) {
    state.compareLap = bestLapNum;
  }
  selLap.value = String(state.compareLap);
}

export function ensureTelemetryReady() {
  if (!state.hasActiveData || !state.session) {
    resetTelemetryView();
    return;
  }
  if (initializedForSession !== state.session.session_key) {
    initializedForSession = state.session.session_key;
    populateTelemetrySelectors();
    runTelemetryComparison();
  }
}

export async function runTelemetryComparison() {
  if (!state.hasActiveData || !state.session) {
    resetTelemetryView();
    return;
  }

  const numA = state.compareDriverA;
  const numB = state.compareDriverB;
  const lapNum = state.compareLap;
  if (!numA || !numB) return;

  const drvA = state.driversByNumber[numA];
  const drvB = state.driversByNumber[numB];

  const colorA = resolveTeamColor(drvA?.team_name, drvA?.team_colour);
  let colorB = resolveTeamColor(drvB?.team_name, drvB?.team_colour);
  if (colorA.toLowerCase() === colorB.toLowerCase()) {
    colorB = '#FFFFFF';
  }

  renderLapTimeAndGapCharts(numA, numB, drvA, drvB, colorA, colorB);
  renderHeadToHeadCards(numA, numB, colorA, colorB, null, null);

  const statusEl = document.getElementById('telemetry-status-badge');
  if (!lapNum) {
    if (statusEl) statusEl.textContent = 'Ortak tur yok';
    return;
  }

  const lapA = (state.laps || []).find((l) => l.driver_number === numA && l.lap_number === lapNum);
  const lapB = (state.laps || []).find((l) => l.driver_number === numB && l.lap_number === lapNum);
  if (!lapA || !lapB) return;

  if (statusEl) statusEl.textContent = `Tur ${lapNum} telemetrisi yükleniyor...`;

  try {
    const startA = new Date(lapA.date_start).getTime();
    const endA = startA + Math.ceil((lapA.lap_duration || 95) * 1000);
    const startB = new Date(lapB.date_start).getTime();
    const endB = startB + Math.ceil((lapB.lap_duration || 95) * 1000);

    const [carA, carB] = await Promise.all([
      openF1.getCarDataWindow(state.session.session_key, numA, new Date(startA).toISOString(), new Date(endA).toISOString()),
      openF1.getCarDataWindow(state.session.session_key, numB, new Date(startB).toISOString(), new Date(endB).toISOString()),
    ]);

    const normA = resampleTelemetry(carA || [], startA, endA, 100);
    const normB = resampleTelemetry(carB || [], startB, endB, 100);

    renderSpeedChart(normA, normB, drvA, drvB, colorA, colorB);
    renderThrottleBrakeChart(normA, normB, drvA, drvB, colorA, colorB);
    renderHeadToHeadCards(numA, numB, colorA, colorB, carA || [], carB || []);

    if (statusEl) {
      statusEl.textContent = `Tur ${lapNum} · ${(carA || []).length + (carB || []).length} örnek`;
    }
  } catch (err) {
    console.error('[Telemetry] Car data hatası:', err);
    if (statusEl) statusEl.textContent = 'Telemetri alınamadı';
  }
}

function resampleTelemetry(samples, startMs, endMs, bins = 100) {
  const result = [];
  if (!samples || samples.length === 0) {
    for (let i = 0; i <= bins; i++) {
      result.push({ pct: i, speed: null, throttle: null, brake: null, gear: null, rpm: null });
    }
    return result;
  }

  const parsed = samples
    .map((s) => ({ ...s, t: new Date(s.date).getTime() }))
    .sort((a, b) => a.t - b.t);

  const duration = Math.max(1, endMs - startMs);
  let cursor = 0;

  for (let i = 0; i <= bins; i++) {
    const targetT = startMs + (duration * i) / bins;
    while (cursor < parsed.length - 1 && parsed[cursor + 1].t <= targetT) {
      cursor++;
    }
    const sample = parsed[cursor];
    result.push({
      pct: i,
      speed: sample.speed ?? null,
      throttle: sample.throttle ?? null,
      brake: sample.brake > 0 ? Math.min(100, sample.brake === 1 ? 100 : sample.brake) : 0,
      gear: sample.n_gear ?? null,
      rpm: sample.rpm ?? null,
    });
  }
  return result;
}

function renderHeadToHeadCards(numA, numB, colorA, colorB, carA, carB) {
  const container = document.getElementById('compare-summary');
  if (!container) return;

  const rows = buildTimingRows();
  const rA = rows.find((r) => r.driverNumber === numA);
  const rB = rows.find((r) => r.driverNumber === numB);
  if (!rA || !rB) return;

  const statsA = computeCarStats(carA);
  const statsB = computeCarStats(carB);

  const lapDelta = rA.bestLap && rB.bestLap ? rA.bestLap - rB.bestLap : null;
  const speedDelta = statsA.maxSpeed && statsB.maxSpeed ? statsA.maxSpeed - statsB.maxSpeed : null;

  const driverCard = (r, color, stats) => {
    const fallbackAttr = r.legacyHeadshotUrl
      ? `onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${escapeHtml(r.legacyHeadshotUrl)}'}else{this.style.display='none'}"`
      : `onerror="this.style.display='none'"`;

    return `
      <div class="f1-card p-4 relative overflow-hidden">
        <div class="absolute top-0 left-0 right-0 h-1" style="background:${color}"></div>
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            ${
              r.headshotUrl
                ? `<img src="${escapeHtml(r.headshotUrl)}" alt="${escapeHtml(r.acronym)}" class="w-12 h-12 rounded-full bg-white/5 object-cover object-top border border-white/10" ${fallbackAttr} />`
                : ''
            }
            <div>
              <div class="text-xs font-mono text-zinc-400">P${r.position < 99 ? r.position : '-'} · #${r.driverNumber}</div>
              <div class="text-lg font-bold text-white leading-tight">${escapeHtml(r.fullName)}</div>
              <div class="text-xs text-zinc-400">${escapeHtml(r.teamName)}</div>
            </div>
          </div>
          <div class="text-right">
            <div class="text-[10px] uppercase text-zinc-500">En İyi Tur</div>
            <div class="text-sm font-mono font-bold text-white">${formatLapTime(r.bestLap)}</div>
          </div>
        </div>
        <div class="grid grid-cols-4 gap-2 mt-4 pt-3 border-t border-white/[0.06] text-center">
          <div>
            <div class="text-[10px] text-zinc-500 uppercase">Max Hız</div>
            <div class="text-xs font-mono font-bold text-white mt-0.5">${stats.maxSpeed || r.topSpeed || '--'} <span class="text-[9px] text-zinc-500">km/h</span></div>
          </div>
          <div>
            <div class="text-[10px] text-zinc-500 uppercase">Tam Gaz</div>
            <div class="text-xs font-mono font-bold text-emerald-400 mt-0.5">${stats.fullThrottlePct !== null ? `%${stats.fullThrottlePct}` : '--'}</div>
          </div>
          <div>
            <div class="text-[10px] text-zinc-500 uppercase">Geçiş</div>
            <div class="text-xs font-mono font-bold text-white mt-0.5">${r.overtakes}</div>
          </div>
          <div>
            <div class="text-[10px] text-zinc-500 uppercase">Pit</div>
            <div class="text-xs font-mono font-bold text-white mt-0.5">${r.pitCount}</div>
          </div>
        </div>
      </div>
    `;
  };

  const deltaCard = `
    <div class="f1-card p-4 flex flex-col justify-center items-center text-center bg-gradient-to-b from-[#171724] to-[#111119]">
      <div class="text-[10px] uppercase tracking-[0.22em] text-f1-redBright font-bold">KARŞILAŞTIRMA</div>
      <div class="text-2xl font-bold text-white mt-1">
        <span style="color:${colorA}">${escapeHtml(rA.acronym)}</span>
        <span class="text-zinc-600 mx-2 text-base">VS</span>
        <span style="color:${colorB}">${escapeHtml(rB.acronym)}</span>
      </div>
      <div class="grid grid-cols-2 gap-4 w-full mt-4 pt-3 border-t border-white/[0.06]">
        <div>
          <div class="text-[10px] text-zinc-500 uppercase">En İyi Tur Farkı</div>
          <div class="text-sm font-mono font-bold mt-0.5 ${lapDelta === null ? 'text-zinc-400' : lapDelta <= 0 ? 'text-emerald-400' : 'text-f1-redBright'}">
            ${lapDelta !== null ? `${lapDelta > 0 ? '+' : ''}${lapDelta.toFixed(3)}s` : '--'}
          </div>
        </div>
        <div>
          <div class="text-[10px] text-zinc-500 uppercase">Top Speed Farkı</div>
          <div class="text-sm font-mono font-bold mt-0.5 ${speedDelta === null ? 'text-zinc-400' : speedDelta >= 0 ? 'text-emerald-400' : 'text-f1-redBright'}">
            ${speedDelta !== null ? `${speedDelta > 0 ? '+' : ''}${speedDelta} km/h` : '--'}
          </div>
        </div>
      </div>
    </div>
  `;

  container.innerHTML =
    driverCard(rA, colorA, statsA) + deltaCard + driverCard(rB, colorB, statsB);
}

function computeCarStats(samples) {
  if (!samples || samples.length === 0) {
    return { maxSpeed: null, fullThrottlePct: null };
  }
  let maxSpeed = 0;
  let fullThrottleCount = 0;
  for (const s of samples) {
    if (s.speed > maxSpeed) maxSpeed = s.speed;
    if (s.throttle >= 98) fullThrottleCount++;
  }
  return {
    maxSpeed: maxSpeed || null,
    fullThrottlePct: Math.round((fullThrottleCount / samples.length) * 100),
  };
}

function baseChartOptions(yTitle) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        labels: {
          color: '#d4d4d8',
          font: { family: '"Chakra Petch", sans-serif', size: 11, weight: '600' },
          usePointStyle: true,
          boxWidth: 8,
        },
      },
      tooltip: {
        backgroundColor: 'rgba(10, 10, 16, 0.94)',
        borderColor: 'rgba(225, 6, 0, 0.45)',
        borderWidth: 1,
        titleColor: '#ffffff',
        bodyColor: '#e4e4e7',
        titleFont: { family: '"Chakra Petch", sans-serif', weight: '700' },
        bodyFont: { family: '"JetBrains Mono", monospace', size: 11 },
      },
    },
    scales: {
      x: {
        grid: { color: 'rgba(255,255,255,0.04)' },
        ticks: { color: '#71717a', font: { family: '"JetBrains Mono", monospace', size: 10 }, maxTicksLimit: 10 },
      },
      y: {
        title: {
          display: true,
          text: yTitle,
          color: '#71717a',
          font: { family: '"Chakra Petch", sans-serif', size: 11 },
        },
        grid: { color: 'rgba(255,255,255,0.05)' },
        ticks: { color: '#a1a1aa', font: { family: '"JetBrains Mono", monospace', size: 10 } },
      },
    },
  };
}

function renderSpeedChart(normA, normB, drvA, drvB, colorA, colorB) {
  const ctx = document.getElementById('chart-speed');
  if (!ctx || typeof Chart === 'undefined') return;
  charts.speed?.destroy();

  charts.speed = new Chart(ctx, {
    type: 'line',
    data: {
      labels: normA.map((p) => `${p.pct}%`),
      datasets: [
        {
          label: `${drvA?.name_acronym || `#${state.compareDriverA}`} Hız`,
          data: normA.map((p) => p.speed),
          borderColor: colorA,
          backgroundColor: `${colorA}18`,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.25,
        },
        {
          label: `${drvB?.name_acronym || `#${state.compareDriverB}`} Hız`,
          data: normB.map((p) => p.speed),
          borderColor: colorB,
          backgroundColor: `${colorB}14`,
          borderWidth: 2,
          borderDash: colorB === '#FFFFFF' ? [5, 3] : [],
          pointRadius: 0,
          tension: 0.25,
        },
      ],
    },
    options: baseChartOptions('km/h'),
  });
}

function renderThrottleBrakeChart(normA, normB, drvA, drvB, colorA, colorB) {
  const ctx = document.getElementById('chart-throttle-brake');
  if (!ctx || typeof Chart === 'undefined') return;
  charts.throttleBrake?.destroy();

  const opts = baseChartOptions('%');
  opts.scales.y.min = 0;
  opts.scales.y.max = 105;

  charts.throttleBrake = new Chart(ctx, {
    type: 'line',
    data: {
      labels: normA.map((p) => `${p.pct}%`),
      datasets: [
        {
          label: `${drvA?.name_acronym || 'S1'} Gaz (%)`,
          data: normA.map((p) => p.throttle),
          borderColor: colorA,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.15,
        },
        {
          label: `${drvB?.name_acronym || 'S2'} Gaz (%)`,
          data: normB.map((p) => p.throttle),
          borderColor: colorB,
          borderWidth: 2,
          borderDash: [4, 3],
          pointRadius: 0,
          tension: 0.15,
        },
        {
          label: `${drvA?.name_acronym || 'S1'} Fren`,
          data: normA.map((p) => p.brake),
          borderColor: '#E10600',
          backgroundColor: 'rgba(225, 6, 0, 0.22)',
          fill: true,
          borderWidth: 1.2,
          pointRadius: 0,
          stepped: true,
        },
        {
          label: `${drvB?.name_acronym || 'S2'} Fren`,
          data: normB.map((p) => p.brake),
          borderColor: '#f97316',
          backgroundColor: 'rgba(249, 115, 22, 0.14)',
          fill: true,
          borderWidth: 1.2,
          borderDash: [3, 3],
          pointRadius: 0,
          stepped: true,
        },
      ],
    },
    options: opts,
  });
}

function renderLapTimeAndGapCharts(numA, numB, drvA, drvB, colorA, colorB) {
  const mapA = new Map();
  const mapB = new Map();
  for (const l of state.laps || []) {
    if (!l.lap_duration || l.lap_duration < 40) continue;
    if (l.driver_number === numA) mapA.set(l.lap_number, l.lap_duration);
    if (l.driver_number === numB) mapB.set(l.lap_number, l.lap_duration);
  }

  const allLaps = [...new Set([...mapA.keys(), ...mapB.keys()])].sort((a, b) => a - b);
  const allDurations = [...mapA.values(), ...mapB.values()].sort((a, b) => a - b);
  const medianLap = allDurations[Math.floor(allDurations.length / 2)] || 95;
  const maxReasonable = medianLap * 1.28;

  const lapDataA = allLaps.map((n) => {
    const d = mapA.get(n);
    return d && d <= maxReasonable ? Number(d.toFixed(3)) : null;
  });
  const lapDataB = allLaps.map((n) => {
    const d = mapB.get(n);
    return d && d <= maxReasonable ? Number(d.toFixed(3)) : null;
  });

  let cumA = 0;
  let cumB = 0;
  const gapSeries = [];
  const gapLabels = [];
  for (const n of allLaps) {
    const da = mapA.get(n);
    const db = mapB.get(n);
    if (da && db) {
      cumA += da;
      cumB += db;
      gapLabels.push(`T${n}`);
      gapSeries.push(Number((cumB - cumA).toFixed(3)));
    }
  }

  const lapCtx = document.getElementById('chart-laptimes');
  if (lapCtx && typeof Chart !== 'undefined') {
    charts.lapTimes?.destroy();
    charts.lapTimes = new Chart(lapCtx, {
      type: 'line',
      data: {
        labels: allLaps.map((n) => `T${n}`),
        datasets: [
          {
            label: `${drvA?.name_acronym || `#${numA}`} Tur Süresi`,
            data: lapDataA,
            borderColor: colorA,
            borderWidth: 2,
            pointRadius: 2,
            spanGaps: true,
            tension: 0.25,
          },
          {
            label: `${drvB?.name_acronym || `#${numB}`} Tur Süresi`,
            data: lapDataB,
            borderColor: colorB,
            borderWidth: 2,
            pointRadius: 2,
            spanGaps: true,
            tension: 0.25,
          },
        ],
      },
      options: baseChartOptions('Saniye'),
    });
  }

  const gapCtx = document.getElementById('chart-gap');
  if (gapCtx && typeof Chart !== 'undefined') {
    charts.gap?.destroy();
    charts.gap = new Chart(gapCtx, {
      type: 'line',
      data: {
        labels: gapLabels,
        datasets: [
          {
            label: `${drvA?.name_acronym || 'S1'} avantajı (+) / gerisinde (-)`,
            data: gapSeries,
            borderColor: '#E10600',
            backgroundColor: 'rgba(225, 6, 0, 0.16)',
            fill: true,
            borderWidth: 2,
            pointRadius: 1.5,
            tension: 0.25,
          },
        ],
      },
      options: baseChartOptions('Fark (sn)'),
    });
  }
}
