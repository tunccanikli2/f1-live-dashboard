import { state, setSelectedTeam, getSelectedTeamDrivers } from '../state.js';
import { CONFIG, resolveTeamColor } from '../config.js';
import { formatLapTime, formatGap, renderTyreBadge, escapeHtml } from '../utils/formatters.js';
import { buildTimingRows } from './liveTiming.js';
import { switchTab } from './sidebar.js';
import { selectDriversForComparison } from './telemetry.js';

function hexToRgbTuple(hex) {
  const clean = String(hex || '#E10600').replace('#', '');
  if (clean.length !== 6) return '225, 6, 0';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return Number.isNaN(r) ? '225, 6, 0' : `${r}, ${g}, ${b}`;
}

/**
 * Updates CSS accent theme variables (--accent & --accent-rgb) for the chosen team
 */
export function applyTeamThemeColor() {
  const team = state.selectedTeam;
  let hex = '#E10600';

  if (team && team !== 'ALL') {
    const teamDrv = getSelectedTeamDrivers()[0];
    hex = resolveTeamColor(team, teamDrv?.team_colour);
  }

  document.documentElement.style.setProperty('--accent', hex);
  document.documentElement.style.setProperty('--accent-rgb', hexToRgbTuple(hex));

  const dot = document.getElementById('team-color-dot');
  if (dot) {
    dot.style.backgroundColor = hex;
    dot.style.boxShadow = `0 0 8px ${hex}`;
  }
}

export function initTeamFocusEvents() {
  const selector = document.getElementById('team-selector');
  if (selector) {
    selector.value = state.selectedTeam || 'ALL';
    selector.addEventListener('change', (e) => {
      setSelectedTeam(e.target.value);
      applyTeamThemeColor();
    });
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="clear-team"]')) {
      setSelectedTeam('ALL');
      if (selector) selector.value = 'ALL';
      applyTeamThemeColor();
    }

    if (e.target.closest('[data-action="compare-teammates"]')) {
      const drvs = getSelectedTeamDrivers();
      if (drvs.length >= 2) {
        selectDriversForComparison(drvs[0].driver_number, drvs[1].driver_number);
        switchTab('telemetry');
      }
    }
  });

  applyTeamThemeColor();
}

/**
 * Populates team selector dynamically with teams in the active session (preserving default 2026 teams)
 */
export function syncTeamSelectorOptions() {
  const selector = document.getElementById('team-selector');
  if (!selector) return;

  const sessionTeams = [...new Set((state.drivers || []).map((d) => d.team_name).filter(Boolean))];
  const fallbackTeams = [
    'McLaren',
    'Mercedes',
    'Ferrari',
    'Red Bull Racing',
    'Williams',
    'Aston Martin',
    'Alpine',
    'Haas F1 Team',
    'Racing Bulls',
    'Audi',
    'Cadillac',
  ];
  const teams = sessionTeams.length > 0 ? sessionTeams.sort() : fallbackTeams;

  const options = ['<option value="ALL">Tüm Grid (Hepsi)</option>'];
  teams.forEach((t) => {
    options.push(`<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`);
  });
  selector.innerHTML = options.join('');

  if (state.selectedTeam !== 'ALL' && teams.includes(state.selectedTeam)) {
    selector.value = state.selectedTeam;
  } else if (state.selectedTeam !== 'ALL' && sessionTeams.length > 0) {
    // Keep selection if not yet loaded, or fall back if team doesn't exist in an older 2025 session
    selector.value = 'ALL';
    setSelectedTeam('ALL');
  } else {
    selector.value = state.selectedTeam || 'ALL';
  }

  applyTeamThemeColor();
}

/**
 * Renders the dedicated Team Focus Panel when a specific team is selected
 */
export function renderTeamFocusPanel() {
  const panel = document.getElementById('team-focus-panel');
  if (!panel) return;

  if (!state.selectedTeam || state.selectedTeam === 'ALL') {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    return;
  }

  panel.classList.remove('hidden');

  const teamName = state.selectedTeam;
  const allRows = buildTimingRows(); // full grid rows for neighbor/pit calculations
  const teamRows = allRows.filter(
    (r) => (r.teamName || '').toLowerCase() === teamName.toLowerCase()
  );

  const teamColor = resolveTeamColor(teamName, teamRows[0]?.teamColor?.replace('#', ''));

  if (!state.hasActiveData || teamRows.length === 0) {
    panel.innerHTML = `
      <div class="f1-card p-4 flex flex-wrap items-center justify-between gap-3 relative overflow-hidden">
        <div class="absolute top-0 left-0 right-0 h-[3px]" style="background:${teamColor}"></div>
        <div class="flex items-center gap-3">
          <span class="w-3 h-3 rounded-full" style="background:${teamColor}; box-shadow: 0 0 10px ${teamColor}"></span>
          <div>
            <div class="text-sm font-bold uppercase tracking-wider text-white">${escapeHtml(teamName)} Modu Aktif</div>
            <div class="text-xs text-zinc-400">Canlı yarış başladığında veya Replay açıldığında yalnızca ${escapeHtml(teamName)} verileri öne çıkacak.</div>
          </div>
        </div>
        <button data-action="clear-team" class="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 cursor-pointer">
          Tüm Grid'e Dön
        </button>
      </div>
    `;
    return;
  }

  const cardsHtml = teamRows
    .map((r) => {
      const idx = allRows.findIndex((x) => x.driverNumber === r.driverNumber);
      const carAhead = idx > 0 ? allRows[idx - 1] : null;
      const carBehind = idx >= 0 && idx < allRows.length - 1 ? allRows[idx + 1] : null;
      const behindGap = carBehind && typeof carBehind.interval === 'number' ? `+${carBehind.interval.toFixed(3)}s` : '—';
      const fallbackAttr = r.legacyHeadshotUrl
        ? `onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${escapeHtml(r.legacyHeadshotUrl)}'}else{this.style.display='none'}"`
        : `onerror="this.style.display='none'"`;

      return `
        <div class="f1-card p-4 relative overflow-hidden">
          <div class="absolute top-0 left-0 right-0 h-[3px]" style="background:${teamColor}"></div>
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              ${
                r.headshotUrl
                  ? `<img src="${escapeHtml(r.headshotUrl)}" alt="${escapeHtml(r.acronym)}" class="w-12 h-12 rounded-full object-cover object-top bg-white/5 border border-white/10 shrink-0" ${fallbackAttr} />`
                  : ''
              }
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="px-2 py-0.5 rounded font-mono text-xs font-bold text-white" style="background:${teamColor}33; border: 1px solid ${teamColor}88">P${r.position < 99 ? r.position : '-'}</span>
                  <span class="text-base font-bold text-white truncate">${escapeHtml(r.fullName)}</span>
                </div>
                <div class="text-xs font-mono text-zinc-400 mt-0.5">
                  Lider Farkı: <span class="text-zinc-200 font-semibold">${formatGap(r.gapToLeader, r.position === 1)}</span>
                  · Pit: <span class="text-zinc-200">${r.pitCount}</span>
                </div>
              </div>
            </div>
            <div class="shrink-0 text-right">
              <div>${renderTyreBadge(r.compound, r.tyreAge)}</div>
              <div class="text-[11px] font-mono text-zinc-400 mt-1">${formatLapTime(r.lastLap)}</div>
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2 mt-3.5 pt-3 border-t border-white/[0.06] text-xs">
            <div class="rounded-md bg-white/[0.025] px-2.5 py-1.5">
              <div class="text-[10px] text-zinc-500 uppercase">Önündeki</div>
              <div class="font-mono text-zinc-200 mt-0.5 truncate">
                ${carAhead ? `${escapeHtml(carAhead.acronym)} (${formatGap(r.interval, false)})` : 'Lider'}
              </div>
            </div>
            <div class="rounded-md bg-white/[0.025] px-2.5 py-1.5">
              <div class="text-[10px] text-zinc-500 uppercase">Arkasındaki</div>
              <div class="font-mono text-zinc-200 mt-0.5 truncate">
                ${carBehind ? `${escapeHtml(carBehind.acronym)} (${behindGap})` : '—'}
              </div>
            </div>
            <div class="rounded-md bg-white/[0.025] px-2.5 py-1.5">
              <div class="text-[10px] text-zinc-500 uppercase">Sanal Pit Çıkışı</div>
              <div class="font-mono font-bold mt-0.5 truncate" style="color:${teamColor}">
                ${escapeHtml(r.virtualPitExit || '—')}
              </div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  panel.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full" style="background:${teamColor}; box-shadow: 0 0 10px ${teamColor}"></span>
        <h2 class="text-sm font-bold uppercase tracking-wider text-white">${escapeHtml(teamName)} — Takım Görünümü</h2>
      </div>
      <div class="flex items-center gap-2">
        ${
          teamRows.length >= 2
            ? `<button data-action="compare-teammates" class="px-3 py-1 rounded-lg text-xs font-bold text-white transition cursor-pointer" style="background:${teamColor}33; border: 1px solid ${teamColor}88">Takım İçi Kıyasla</button>`
            : ''
        }
        <button data-action="clear-team" class="px-3 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer">
          Tüm Grid'i Göster
        </button>
      </div>
    </div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      ${cardsHtml}
    </div>
  `;
}
