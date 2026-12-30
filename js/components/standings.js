import { state } from '../state.js';
import { escapeHtml } from '../utils/formatters.js';

export function initStandingsEvents() {
  const driversBtn = document.getElementById('standings-tab-drivers');
  const constructorsBtn = document.getElementById('standings-tab-constructors');

  driversBtn?.addEventListener('click', () => {
    state.standingsTab = 'drivers';
    driversBtn.classList.add('active');
    constructorsBtn?.classList.remove('active');
    renderStandings();
  });

  constructorsBtn?.addEventListener('click', () => {
    state.standingsTab = 'constructors';
    constructorsBtn.classList.add('active');
    driversBtn?.classList.remove('active');
    renderStandings();
  });
}

export function renderStandings() {
  const container = document.getElementById('standings-container');
  const noteEl = document.getElementById('standings-source-note');
  if (!container) return;

  if (noteEl && state.standingsSource) {
    noteEl.textContent = `Kaynak: ${state.standingsSource}`;
  }

  if (state.standingsTab === 'constructors') {
    renderConstructorsTable(container);
  } else {
    renderDriversTable(container);
  }
}

function renderDriversTable(container) {
  const list = state.driverStandings || [];
  if (list.length === 0) {
    container.innerHTML = `<div class="p-10 text-center text-sm text-zinc-500">Sürücüler Şampiyonası verisi yükleniyor...</div>`;
    return;
  }

  const maxPts = Math.max(1, ...list.map((d) => d.points || 0));

  const rowsHtml = list
    .map((d) => {
      const pct = Math.max(2, Math.round(((d.points || 0) / maxPts) * 100));
      const medal =
        d.position === 1
          ? 'text-amber-400'
          : d.position === 2
          ? 'text-zinc-200'
          : d.position === 3
          ? 'text-amber-600'
          : 'text-zinc-400';

      const extraCol =
        d.wins !== null && d.wins !== undefined
          ? `<span class="font-mono text-xs text-zinc-300">${d.wins}</span>`
          : d.deltaPoints !== null && d.deltaPoints > 0
          ? `<span class="font-mono text-xs text-emerald-400">+${d.deltaPoints}</span>`
          : `<span class="font-mono text-xs text-zinc-600">—</span>`;

      return `
        <tr class="timing-row border-b border-white/[0.045]">
          <td class="py-3 pl-5 pr-2 font-mono text-sm font-bold ${medal} w-12">${d.position}</td>
          <td class="py-3 px-3">
            <div class="flex items-center gap-3">
              <span class="w-1 h-8 rounded-full shrink-0" style="background:${d.teamColor}"></span>
              ${
                d.headshotUrl
                  ? `<img src="${escapeHtml(d.headshotUrl)}" alt="${escapeHtml(d.code)}" class="w-9 h-9 rounded-full bg-white/5 object-cover object-top border border-white/10 shrink-0" onerror="this.style.display='none'" />`
                  : ''
              }
              <div>
                <div class="flex items-center gap-2">
                  <span class="text-sm font-bold text-white">${escapeHtml(d.fullName)}</span>
                  <span class="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-zinc-400">${escapeHtml(d.code)}</span>
                </div>
                <div class="text-xs text-zinc-400">${escapeHtml(d.teamName)}</div>
              </div>
            </div>
          </td>
          <td class="py-3 px-3 w-48 hidden sm:table-cell">
            <div class="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
              <div class="h-full rounded-full transition-all duration-500" style="width:${pct}%; background:${d.teamColor}"></div>
            </div>
          </td>
          <td class="py-3 px-3 text-center">${extraCol}</td>
          <td class="py-3 pr-5 pl-3 text-right font-mono text-sm font-bold text-white">${d.points}</td>
        </tr>
      `;
    })
    .join('');

  const extraHeader = list[0]?.wins !== null && list[0]?.wins !== undefined ? 'Galibiyet' : 'Son Yarış';

  container.innerHTML = `
    <table class="w-full text-left border-collapse">
      <thead>
        <tr class="text-[10px] uppercase tracking-widest text-zinc-500 border-b border-white/[0.08] bg-white/[0.015]">
          <th class="py-3 pl-5 pr-2">Sıra</th>
          <th class="py-3 px-3">Sürücü &amp; Takım</th>
          <th class="py-3 px-3 hidden sm:table-cell">Puan Oranı</th>
          <th class="py-3 px-3 text-center">${extraHeader}</th>
          <th class="py-3 pr-5 pl-3 text-right">Puan</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

function renderConstructorsTable(container) {
  const list = state.constructorStandings || [];
  if (list.length === 0) {
    container.innerHTML = `<div class="p-10 text-center text-sm text-zinc-500">Takımlar Şampiyonası verisi yükleniyor...</div>`;
    return;
  }

  const maxPts = Math.max(1, ...list.map((t) => t.points || 0));

  const rowsHtml = list
    .map((t) => {
      const pct = Math.max(2, Math.round(((t.points || 0) / maxPts) * 100));
      const medal =
        t.position === 1
          ? 'text-amber-400'
          : t.position === 2
          ? 'text-zinc-200'
          : t.position === 3
          ? 'text-amber-600'
          : 'text-zinc-400';

      const extraCol =
        t.wins !== null && t.wins !== undefined
          ? `<span class="font-mono text-xs text-zinc-300">${t.wins}</span>`
          : t.deltaPoints !== null && t.deltaPoints > 0
          ? `<span class="font-mono text-xs text-emerald-400">+${t.deltaPoints}</span>`
          : `<span class="font-mono text-xs text-zinc-600">—</span>`;

      return `
        <tr class="timing-row border-b border-white/[0.045]">
          <td class="py-3.5 pl-5 pr-2 font-mono text-sm font-bold ${medal} w-12">${t.position}</td>
          <td class="py-3.5 px-3">
            <div class="flex items-center gap-3">
              <span class="w-1.5 h-8 rounded-full shrink-0" style="background:${t.teamColor}"></span>
              <div>
                <div class="text-sm font-bold text-white">${escapeHtml(t.teamName)}</div>
                ${t.nationality ? `<div class="text-xs text-zinc-500">${escapeHtml(t.nationality)}</div>` : ''}
              </div>
            </div>
          </td>
          <td class="py-3.5 px-3 w-56 hidden sm:table-cell">
            <div class="w-full h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
              <div class="h-full rounded-full transition-all duration-500" style="width:${pct}%; background:${t.teamColor}"></div>
            </div>
          </td>
          <td class="py-3.5 px-3 text-center">${extraCol}</td>
          <td class="py-3.5 pr-5 pl-3 text-right font-mono text-base font-bold text-white">${t.points}</td>
        </tr>
      `;
    })
    .join('');

  const extraHeader = list[0]?.wins !== null && list[0]?.wins !== undefined ? 'Galibiyet' : 'Son Yarış';

  container.innerHTML = `
    <table class="w-full text-left border-collapse">
      <thead>
        <tr class="text-[10px] uppercase tracking-widest text-zinc-500 border-b border-white/[0.08] bg-white/[0.015]">
          <th class="py-3 pl-5 pr-2">Sıra</th>
          <th class="py-3 px-3">Takım</th>
          <th class="py-3 px-3 hidden sm:table-cell">Puan Oranı</th>
          <th class="py-3 px-3 text-center">${extraHeader}</th>
          <th class="py-3 pr-5 pl-3 text-right">Puan</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}
