import { state, subscribe, isDriverInSelectedTeam } from '../state.js';
import { resolveTeamColor } from '../config.js';
import { openF1 } from '../api/openf1.js';
import { escapeHtml } from '../utils/formatters.js';
import { buildTimingRows } from './liveTiming.js';

/**
 * Interactive 60 FPS HTML5 Canvas Track Map
 * - Cleanly empty when no live session is active
 * - Synced directly to global `state.replayTimeMs` in Replay mode or live clock in Live mode
 */
let rafId = null;
let driverTracks = new Map();
let loadedWindowStart = 0;
let loadedWindowEnd = 0;
let isFetchingChunk = false;
let bounds = { minX: 0, maxX: 1, minY: 0, maxY: 1 };

export function initTrackMapEvents() {
  const labelsBtn = document.getElementById('map-toggle-labels');

  labelsBtn?.addEventListener('click', () => {
    state.mapShowLabels = !state.mapShowLabels;
    labelsBtn.textContent = `İsimler: ${state.mapShowLabels ? 'AÇIK' : 'KAPALI'}`;
    renderCurrentFrame();
  });

  subscribe('tab:changed', (tab) => {
    if (tab === 'track-map' || tab === 'overview') {
      renderCurrentFrame();
    }
  });

  // React to global Replay time jumps (clicking time-slice chips or dragging slider)
  subscribe('replay:seek', async (targetMs) => {
    if (!state.hasActiveData || !state.session) return;
    if (targetMs < loadedWindowStart || targetMs > loadedWindowEnd - 5000) {
      await loadLocationChunk(targetMs, true);
    }
    renderMapDriverLegend();
    renderCurrentFrame();
  });

  window.addEventListener('resize', () => renderCurrentFrame());
}

/**
 * Clears both track canvases & shows clean empty standby overlay when no live race is active
 */
export function clearTrackMapToStandby() {
  stopAnimationLoop();
  state.trackOutline = [];
  driverTracks = new Map();
  loadedWindowStart = 0;
  loadedWindowEnd = 0;

  ['mini-track-canvas', 'full-track-canvas'].forEach((id) => {
    const c = document.getElementById(id);
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx?.clearRect(0, 0, c.width, c.height);
  });

  const dot = document.getElementById('mini-map-dot');
  if (dot) dot.className = 'w-2 h-2 rounded-full bg-zinc-600';

  const metaEl = document.getElementById('map-circuit-meta');
  if (metaEl) metaEl.textContent = 'Aktif yarış bekleniyor';

  setMapOverlay('mini-map-overlay', 'Aktif canlı seans yok');
  setMapOverlay(
    'full-map-overlay',
    'Aktif canlı seans yok — eski bir yarışı görmek için üstten "Eski Yarışları Oynat"a bas.'
  );

  const listEl = document.getElementById('map-driver-list');
  if (listEl) {
    listEl.innerHTML = `<div class="p-4 text-center text-xs text-zinc-500">Aktif sürücü verisi yok.</div>`;
  }
}

export async function setupTrackMapForSession() {
  stopAnimationLoop();
  state.trackOutline = [];
  driverTracks = new Map();
  loadedWindowStart = 0;
  loadedWindowEnd = 0;

  if (!state.hasActiveData || !state.session) {
    clearTrackMapToStandby();
    return;
  }

  setMapOverlay('mini-map-overlay', 'Pist koordinatları yükleniyor...');
  setMapOverlay('full-map-overlay', 'Pist haritası oluşturuluyor...');

  const dot = document.getElementById('mini-map-dot');
  if (dot) dot.className = 'w-2 h-2 rounded-full bg-f1-red animate-pulse';

  const session = state.session;
  const metaEl = document.getElementById('map-circuit-meta');
  if (metaEl) {
    metaEl.textContent = `${session.circuit_short_name || session.location} · ${session.country_name} (${session.year})`;
  }

  const validLaps = (state.laps || []).filter((l) => l.date_start && l.lap_duration && l.lap_duration > 40);
  const sampleLap =
    validLaps.find((l) => l.lap_number >= 5 && !l.is_pit_out_lap && l.lap_duration < 160) ||
    validLaps[0];

  if (!sampleLap) {
    setMapOverlay('mini-map-overlay', 'Bu seans için GPS pist verisi bulunamadı.');
    setMapOverlay('full-map-overlay', 'Bu seans için GPS pist verisi bulunamadı.');
    return;
  }

  try {
    const lapStart = new Date(sampleLap.date_start).getTime();
    const lapEnd = lapStart + Math.ceil((sampleLap.lap_duration || 95) * 1000) + 2000;

    const outlinePoints = await openF1.getLocationWindow(
      session.session_key,
      new Date(lapStart).toISOString(),
      new Date(lapEnd).toISOString(),
      sampleLap.driver_number
    );

    const cleanPoints = (outlinePoints || []).filter(
      (p) => (p.x !== 0 || p.y !== 0) && Number.isFinite(p.x) && Number.isFinite(p.y)
    );

    if (cleanPoints.length < 20) {
      setMapOverlay('mini-map-overlay', 'Pist koordinatları bu seansta mevcut değil.');
      setMapOverlay('full-map-overlay', 'Pist koordinatları bu seansta mevcut değil.');
      return;
    }

    state.trackOutline = cleanPoints.map((p) => ({ x: p.x, y: p.y }));
    computeBounds(state.trackOutline);

    const anchorMs = state.mode === 'replay' ? state.replayTimeMs : Date.now() - 12_000;
    await loadLocationChunk(anchorMs, true);
    hideMapOverlays();
    renderMapDriverLegend();
    startAnimationLoop();
  } catch (err) {
    console.error('[TrackMap] Kurulum hatası:', err);
    setMapOverlay('mini-map-overlay', 'Pist haritası verisi alınamadı (OpenF1).');
    setMapOverlay('full-map-overlay', 'Pist haritası verisi alınamadı (OpenF1).');
  }
}

async function loadLocationChunk(anchorMs, reset = false) {
  if (isFetchingChunk || !state.session || !anchorMs) return;
  isFetchingChunk = true;

  try {
    const chunkDurationMs = 75_000;
    const minMs = state.replayStartMs || new Date(state.session.date_start).getTime();
    const maxMs = state.replayEndMs || new Date(state.session.date_end).getTime();
    const startMs = Math.max(minMs, anchorMs - 3000);
    const endMs = Math.min(maxMs + 10_000, startMs + chunkDurationMs);

    const data = await openF1.getLocationWindow(
      state.session.session_key,
      new Date(startMs).toISOString(),
      new Date(endMs).toISOString()
    );

    if (reset) {
      driverTracks = new Map();
    }

    for (const pt of data || []) {
      if ((pt.x === 0 && pt.y === 0) || !Number.isFinite(pt.x)) continue;
      const t = new Date(pt.date).getTime();
      if (!driverTracks.has(pt.driver_number)) {
        driverTracks.set(pt.driver_number, []);
      }
      driverTracks.get(pt.driver_number).push({ t, x: pt.x, y: pt.y });
    }

    for (const [drv, pts] of driverTracks.entries()) {
      pts.sort((a, b) => a.t - b.t);
      if (pts.length > 2200) {
        driverTracks.set(drv, pts.slice(-1500));
      }
    }

    loadedWindowStart = reset ? startMs : Math.min(loadedWindowStart || startMs, startMs);
    loadedWindowEnd = Math.max(loadedWindowEnd, endMs);
  } catch (err) {
    console.warn('[TrackMap] Konum dilimi yüklenemedi:', err.message);
  } finally {
    isFetchingChunk = false;
  }
}

function computeBounds(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  bounds = { minX, maxX, minY, maxY };
}

function startAnimationLoop() {
  stopAnimationLoop();

  const tick = () => {
    if (!state.hasActiveData) {
      stopAnimationLoop();
      return;
    }

    const activeMs = state.mode === 'replay' ? state.replayTimeMs : Date.now() - 12_000;

    if (
      loadedWindowEnd &&
      (activeMs > loadedWindowEnd - 15_000 || activeMs < loadedWindowStart) &&
      !isFetchingChunk
    ) {
      loadLocationChunk(activeMs, activeMs < loadedWindowStart);
    }

    renderCurrentFrame();
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function stopAnimationLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function getInterpolatedPos(points, tMs) {
  if (!points || points.length === 0) return null;
  if (tMs <= points[0].t) return points[0];
  if (tMs >= points[points.length - 1].t) return points[points.length - 1];

  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= tMs) lo = mid;
    else hi = mid;
  }

  const p0 = points[lo];
  const p1 = points[hi];
  const span = p1.t - p0.t;
  if (span <= 0 || span > 15_000) return p0;

  const alpha = (tMs - p0.t) / span;
  return {
    x: p0.x + (p1.x - p0.x) * alpha,
    y: p0.y + (p1.y - p0.y) * alpha,
  };
}

export function renderCurrentFrame() {
  if (!state.hasActiveData || !state.trackOutline || state.trackOutline.length < 10) return;

  if (state.activeTab === 'overview') {
    drawTrackOnCanvas(document.getElementById('mini-track-canvas'), false);
  } else if (state.activeTab === 'track-map') {
    drawTrackOnCanvas(document.getElementById('full-track-canvas'), true);
  }
}

function drawTrackOnCanvas(canvas, isFullView) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;

  ctx.clearRect(0, 0, w, h);
  const grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.65);
  grad.addColorStop(0, '#13131d');
  grad.addColorStop(1, '#08080c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const pad = isFullView ? 46 : 26;
  const rangeX = Math.max(1, bounds.maxX - bounds.minX);
  const rangeY = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min((w - pad * 2) / rangeX, (h - pad * 2) / rangeY);
  const offsetX = (w - rangeX * scale) / 2;
  const offsetY = (h - rangeY * scale) / 2;

  const toCanvas = (x, y) => ({
    cx: offsetX + (x - bounds.minX) * scale,
    cy: h - (offsetY + (y - bounds.minY) * scale),
  });

  // 1. Track outline
  const outline = state.trackOutline;
  ctx.beginPath();
  outline.forEach((pt, idx) => {
    const { cx, cy } = toCanvas(pt.x, pt.y);
    if (idx === 0) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  });
  ctx.closePath();

  ctx.strokeStyle = 'rgba(225, 6, 0, 0.14)';
  ctx.lineWidth = isFullView ? 20 : 13;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.strokeStyle = '#242432';
  ctx.lineWidth = isFullView ? 12 : 7.5;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = isFullView ? 1.6 : 1.1;
  ctx.stroke();

  // 2. Start / Finish Line Marker
  const sf = toCanvas(outline[0].x, outline[0].y);
  ctx.save();
  ctx.beginPath();
  ctx.arc(sf.cx, sf.cy, isFullView ? 5 : 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#E10600';
  ctx.lineWidth = 2;
  ctx.stroke();
  if (isFullView) {
    ctx.font = '700 10px "Chakra Petch", sans-serif';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText('START / FINISH', sf.cx + 10, sf.cy + 3);
  }
  ctx.restore();

  // 3. Car Dots + Team Mode Dimming + Collision-Aware Acronym Labels
  const activeMs = state.mode === 'replay' ? state.replayTimeMs : Date.now() - Math.max(12, state.spoilerDelaySec) * 1000;
  const showLabels = isFullView ? state.mapShowLabels : true;
  const teamModeActive = state.selectedTeam !== 'ALL';
  const driverOrder = [...driverTracks.keys()];
  driverOrder.sort((a, b) => {
    const aFocus = a === state.highlightedDriver || (teamModeActive && isDriverInSelectedTeam(a));
    const bFocus = b === state.highlightedDriver || (teamModeActive && isDriverInSelectedTeam(b));
    return aFocus === bFocus ? 0 : aFocus ? 1 : -1;
  });

  const placedLabels = [];
  const labelPaddingX = isFullView ? 26 : 30;
  const labelPaddingY = isFullView ? 12 : 14;
  const driverRenderData = [];

  for (const drvNum of driverOrder) {
    const pts = driverTracks.get(drvNum);
    const pos = getInterpolatedPos(pts, activeMs);
    if (!pos) continue;

    const { cx, cy } = toCanvas(pos.x, pos.y);
    const info = state.driversByNumber[drvNum];
    const color = resolveTeamColor(info?.team_name, info?.team_colour);
    const acronym = info?.name_acronym || String(drvNum);
    const inTeam = isDriverInSelectedTeam(drvNum);
    const isHighlighted = state.highlightedDriver === drvNum || (teamModeActive && inTeam);
    const isDimmed = teamModeActive && !inTeam;

    ctx.save();
    if (isDimmed) ctx.globalAlpha = 0.24;

    if (isHighlighted) {
      ctx.beginPath();
      ctx.arc(cx, cy, isFullView ? 14 : 9.5, 0, Math.PI * 2);
      ctx.fillStyle = `${color}33`;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    const radius = isHighlighted ? (isFullView ? 7.2 : 5.2) : isFullView ? 5.2 : 4.0;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = isHighlighted ? 14 : 6;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = '#09090d';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    if (!isDimmed) {
      driverRenderData.push({ drvNum, cx, cy, radius, acronym, isHighlighted });
    }
  }

  if (showLabels) {
    const labelOrder = [...driverRenderData].reverse();
    for (const d of labelOrder) {
      const lx = d.cx + d.radius + 4;
      const ly = d.cy - 6;

      if (!d.isHighlighted) {
        const overlaps = placedLabels.some(
          (box) => Math.abs(box.x - lx) < labelPaddingX && Math.abs(box.y - ly) < labelPaddingY
        );
        if (overlaps) continue;
      }

      ctx.font = `${d.isHighlighted ? '700 11px' : isFullView ? '600 10px' : '600 9px'} "Chakra Petch", sans-serif`;
      const tw = ctx.measureText(d.acronym).width;

      ctx.fillStyle = d.isHighlighted ? 'rgba(225, 6, 0, 0.92)' : 'rgba(10, 10, 16, 0.86)';
      ctx.beginPath();
      ctx.roundRect(lx - 3, ly - 2, tw + 6, 13, 3);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.fillText(d.acronym, lx, ly + 8);
      placedLabels.push({ x: lx, y: ly });
    }
  }

  ctx.restore();
}

export function renderMapDriverLegend() {
  const listEl = document.getElementById('map-driver-list');
  if (!listEl) return;

  if (!state.hasActiveData) {
    listEl.innerHTML = `<div class="p-4 text-center text-xs text-zinc-500">Aktif sürücü verisi yok.</div>`;
    return;
  }

  let rows = buildTimingRows();
  if (state.selectedTeam !== 'ALL') {
    rows = rows.filter((r) => isDriverInSelectedTeam(r.driverNumber));
  }
  if (rows.length === 0) {
    listEl.innerHTML = `<div class="p-4 text-xs text-zinc-500">Sürücü listesi yükleniyor...</div>`;
    return;
  }

  listEl.innerHTML = rows
    .map((r) => {
      const active = state.highlightedDriver === r.driverNumber;
      return `
        <button data-map-driver="${r.driverNumber}" class="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition ${
          active
            ? 'bg-f1-red/20 border border-f1-red/60 text-white'
            : 'hover:bg-white/[0.04] border border-transparent text-zinc-300'
        }">
          <div class="flex items-center gap-2 min-w-0">
            <span class="font-mono text-[11px] text-zinc-500 w-5 shrink-0">${r.position < 99 ? r.position : '—'}</span>
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${r.teamColor}"></span>
            <span class="text-xs font-bold shrink-0 text-white">${escapeHtml(r.acronym)}</span>
            <span class="text-[11px] text-zinc-500 truncate">${escapeHtml(r.teamName)}</span>
          </div>
          <span class="text-[10px] font-mono text-zinc-400 shrink-0">#${r.driverNumber}</span>
        </button>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-map-driver]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const num = Number(btn.dataset.mapDriver);
      state.highlightedDriver = state.highlightedDriver === num ? null : num;
      renderMapDriverLegend();
      renderCurrentFrame();
    });
  });
}

function setMapOverlay(id, text) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  const span = el.querySelector('span');
  if (span) span.textContent = text;
}

function hideMapOverlays() {
  ['mini-map-overlay', 'full-map-overlay'].forEach((id) => {
    document.getElementById(id)?.classList.add('hidden');
  });
}
