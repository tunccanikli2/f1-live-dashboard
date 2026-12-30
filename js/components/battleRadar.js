import { state, isDriverInSelectedTeam } from '../state.js';
import { formatLapTime, renderTyreBadge, escapeHtml } from '../utils/formatters.js';
import { buildTimingRows } from './liveTiming.js';
import { switchTab } from './sidebar.js';
import { selectDriversForComparison } from './telemetry.js';

/**
 * F1 TV Style Animated Battle Radar (Bottom Broadcast Graphic)
 * - Detects adjacent drivers within <= 1.25s interval
 * - Prioritizes selected team's battles when Team Mode is active
 * - Displays animated proximity bar, streaming chevrons, closing rate, and 2026 portraits
 */
export function initBattleRadarEvents() {
  document.addEventListener('click', (e) => {
    const selectPill = e.target.closest('[data-battle-key]');
    if (selectPill) {
      state.activeBattleKey = selectPill.dataset.battleKey;
      renderBattleRadar();
      return;
    }

    if (e.target.closest('[data-action="minimize-battle"]')) {
      state.battleRadarMinimized = true;
      renderBattleRadar();
      return;
    }

    if (e.target.closest('[data-action="expand-battle"]')) {
      state.battleRadarMinimized = false;
      renderBattleRadar();
      return;
    }

    const compareBtn = e.target.closest('[data-battle-compare]');
    if (compareBtn) {
      const [a, b] = compareBtn.dataset.battleCompare.split(',').map(Number);
      if (a && b) {
        selectDriversForComparison(a, b);
        switchTab('telemetry');
      }
    }
  });
}

function detectActiveBattles() {
  if (!state.hasActiveData) return [];
  const rows = buildTimingRows();
  if (rows.length < 2) return [];

  const battles = [];
  for (let i = 1; i < rows.length; i++) {
    const defender = rows[i - 1];
    const attacker = rows[i];
    if (defender.dnf || attacker.dnf) continue;
    if (typeof attacker.interval !== 'number' || attacker.interval <= 0 || attacker.interval > 1.25) {
      continue;
    }

    const involvesSelectedTeam =
      state.selectedTeam !== 'ALL' &&
      (isDriverInSelectedTeam(defender.driverNumber) || isDriverInSelectedTeam(attacker.driverNumber));

    // Closing rate based on last lap comparison (negative = attacker closed the gap)
    let deltaLastLap = null;
    if (defender.lastLap && attacker.lastLap && defender.lastLap > 40 && attacker.lastLap > 40) {
      deltaLastLap = Number((attacker.lastLap - defender.lastLap).toFixed(3));
    }

    battles.push({
      key: `${defender.driverNumber}-${attacker.driverNumber}`,
      forPosition: defender.position,
      defender,
      attacker,
      gap: attacker.interval,
      deltaLastLap,
      involvesSelectedTeam,
    });
  }

  // Filter strictly to team battles if Team Mode is active and team has battles, otherwise show all battles (with team battles first)
  battles.sort((a, b) => {
    if (a.involvesSelectedTeam !== b.involvesSelectedTeam) return a.involvesSelectedTeam ? -1 : 1;
    if (a.gap !== b.gap) return a.gap - b.gap;
    return a.forPosition - b.forPosition;
  });

  if (state.selectedTeam !== 'ALL') {
    const teamOnly = battles.filter((b) => b.involvesSelectedTeam);
    return teamOnly;
  }

  return battles.slice(0, 6);
}

export function renderBattleRadar() {
  const dock = document.getElementById('battle-radar-dock');
  if (!dock) return;

  // Hide on Standings tab or when no live/replay data is loaded
  if (!state.hasActiveData || state.activeTab === 'standings') {
    dock.classList.add('hidden');
    dock.innerHTML = '';
    return;
  }

  const battles = detectActiveBattles();
  if (battles.length === 0) {
    dock.classList.add('hidden');
    dock.innerHTML = '';
    return;
  }

  dock.classList.remove('hidden');

  // Minimized pill view
  if (state.battleRadarMinimized) {
    dock.innerHTML = `
      <button data-action="expand-battle" class="pointer-events-auto px-4 py-2 rounded-full battle-card-shell text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2.5 hover:scale-[1.02] transition cursor-pointer">
        <span class="w-2 h-2 rounded-full bg-f1-red animate-pulse"></span>
        <span>Savaş Radarı (${battles.length} Kapışma)</span>
        <span class="text-zinc-400">▲</span>
      </button>
    `;
    return;
  }

  // Choose active battle
  const active = battles.find((b) => b.key === state.activeBattleKey) || battles[0];
  state.activeBattleKey = active.key;

  const def = active.defender;
  const att = active.attacker;
  const proximityPct = Math.max(18, Math.min(96, Math.round((1 - active.gap / 1.35) * 100)));
  const isCritical = active.gap < 0.7;

  let trendHtml = '<span class="text-[10px] font-mono text-zinc-400">Dengeli</span>';
  if (active.deltaLastLap !== null) {
    if (active.deltaLastLap < -0.05) {
      trendHtml = `<span class="text-[10px] font-mono font-bold text-emerald-400">▲ ${active.deltaLastLap.toFixed(2)}s Kapanıyor</span>`;
    } else if (active.deltaLastLap > 0.05) {
      trendHtml = `<span class="text-[10px] font-mono font-bold text-amber-400">▼ +${active.deltaLastLap.toFixed(2)}s Açılıyor</span>`;
    }
  }

  const pillsHtml =
    battles.length > 1
      ? `<div class="flex items-center gap-1 overflow-x-auto max-w-[320px] sm:max-w-[460px] custom-scroll">
          ${battles
            .map(
              (b) => `
                <button data-battle-key="${escapeHtml(b.key)}" class="battle-pill-btn ${
                  b.key === active.key ? 'active' : ''
                } px-2 py-0.5 rounded text-[10px] font-mono font-bold border border-white/10 bg-white/5 text-zinc-400 hover:text-white shrink-0 cursor-pointer">
                  P${b.forPosition} ${escapeHtml(b.defender.acronym)}·${escapeHtml(b.attacker.acronym)} (${b.gap.toFixed(2)}s)
                </button>
              `
            )
            .join('')}
        </div>`
      : '';

  const fallbackImg = (r) =>
    r.legacyHeadshotUrl
      ? `onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${escapeHtml(r.legacyHeadshotUrl)}'}else{this.style.display='none'}"`
      : `onerror="this.style.display='none'"`;

  dock.innerHTML = `
    <div class="pointer-events-auto w-full max-w-[760px] rounded-xl battle-card-shell overflow-hidden" style="--battle-left:${def.teamColor}; --battle-right:${att.teamColor}">
      <!-- Top Broadcast Header -->
      <div class="px-3.5 py-1.5 bg-black/45 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="w-2 h-2 rounded-full ${isCritical ? 'bg-f1-red animate-ping' : 'bg-f1-red animate-pulse'}"></span>
          <span class="text-[11px] font-bold uppercase tracking-[0.18em] text-white">
            P${active.forPosition} MÜCADELESİ
          </span>
          <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-zinc-400">
            ${isCritical ? 'YAKIN TEMAS' : 'TAKiP'}
          </span>
        </div>

        <div class="flex items-center gap-2">
          ${pillsHtml}
          <button data-battle-compare="${def.driverNumber},${att.driverNumber}" title="Telemetri Karşılaştır" class="px-2 py-0.5 rounded bg-white/5 hover:bg-f1-red border border-white/10 hover:border-f1-red text-[10px] font-bold uppercase text-zinc-200 hover:text-white transition cursor-pointer">
            Kıyasla
          </button>
          <button data-action="minimize-battle" title="Küçült" class="text-zinc-400 hover:text-white text-xs px-1 cursor-pointer">
            ✕
          </button>
        </div>
      </div>

      <!-- Main F1 TV Confrontation Strip -->
      <div class="px-4 py-2.5 grid grid-cols-12 items-center gap-2">
        <!-- Left: Defending Driver (Ahead) -->
        <div class="col-span-4 flex items-center gap-2.5 min-w-0">
          <span class="font-mono text-sm font-bold text-white bg-white/10 px-1.5 py-0.5 rounded shrink-0">P${def.position}</span>
          ${
            def.headshotUrl
              ? `<img src="${escapeHtml(def.headshotUrl)}" alt="${escapeHtml(def.acronym)}" class="w-10 h-10 rounded-full object-cover object-top bg-white/5 border border-white/15 shrink-0 hidden sm:block" ${fallbackImg(def)} />`
              : ''
          }
          <span class="w-1 h-8 rounded-full shrink-0" style="background:${def.teamColor}"></span>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="text-sm font-bold text-white tracking-wide">${escapeHtml(def.acronym)}</span>
              <span class="scale-90 origin-left">${renderTyreBadge(def.compound, def.tyreAge)}</span>
            </div>
            <div class="text-[10px] font-mono text-zinc-400 truncate">${formatLapTime(def.lastLap)}</div>
          </div>
        </div>

        <!-- Center: Animated Telemetry Gap Meter -->
        <div class="col-span-4 flex flex-col items-center justify-center gap-1">
          <div class="flex items-center gap-2">
            <div class="battle-scanline px-2.5 py-0.5 rounded-md bg-black/70 border border-white/15 font-mono text-sm font-bold text-white">
              +${active.gap.toFixed(3)}s
            </div>
            <div class="battle-chevrons hidden sm:inline-flex" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
          </div>

          <div class="w-full max-w-[170px] h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div class="battle-gap-bar-fill h-full rounded-full" style="width:${proximityPct}%"></div>
          </div>

          <div>${trendHtml}</div>
        </div>

        <!-- Right: Attacking Driver (Chasing) -->
        <div class="col-span-4 flex items-center justify-end gap-2.5 min-w-0 text-right">
          <div class="min-w-0">
            <div class="flex items-center justify-end gap-1.5">
              <span class="scale-90 origin-right">${renderTyreBadge(att.compound, att.tyreAge)}</span>
              <span class="text-sm font-bold text-white tracking-wide">${escapeHtml(att.acronym)}</span>
            </div>
            <div class="text-[10px] font-mono text-zinc-400 truncate">${formatLapTime(att.lastLap)}</div>
          </div>
          <span class="w-1 h-8 rounded-full shrink-0" style="background:${att.teamColor}"></span>
          ${
            att.headshotUrl
              ? `<img src="${escapeHtml(att.headshotUrl)}" alt="${escapeHtml(att.acronym)}" class="w-10 h-10 rounded-full object-cover object-top bg-white/5 border border-white/15 shrink-0 hidden sm:block" ${fallbackImg(att)} />`
              : ''
          }
          <span class="font-mono text-sm font-bold text-white bg-white/10 px-1.5 py-0.5 rounded shrink-0">P${att.position}</span>
        </div>
      </div>
    </div>
  `;
}
