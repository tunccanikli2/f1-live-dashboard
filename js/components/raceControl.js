import { state, getCutoffMs, isDriverInSelectedTeam } from '../state.js';
import { resolveTeamColor } from '../config.js';
import { formatClockTime, renderEmptyStandbyHtml, escapeHtml } from '../utils/formatters.js';

const FLAG_STYLES = {
  GREEN: {
    label: 'GREEN FLAG — PİST AÇIK',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400',
    dotClass: 'bg-emerald-400',
    borderClass: 'border-emerald-500',
    textClass: 'text-emerald-400',
  },
  CLEAR: {
    label: 'TRACK CLEAR — PİST TEMİZ',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400',
    dotClass: 'bg-emerald-400',
    borderClass: 'border-emerald-500',
    textClass: 'text-emerald-400',
  },
  YELLOW: {
    label: 'YELLOW FLAG — SARI BAYRAK',
    badgeClass: 'bg-amber-400/15 border-amber-400/45 text-amber-300',
    dotClass: 'bg-amber-400',
    borderClass: 'border-amber-400',
    textClass: 'text-amber-300',
  },
  'DOUBLE YELLOW': {
    label: 'DOUBLE YELLOW — ÇİFT SARI BAYRAK',
    badgeClass: 'bg-amber-500/20 border-amber-400/60 text-amber-300',
    dotClass: 'bg-amber-400 animate-pulse',
    borderClass: 'border-amber-500',
    textClass: 'text-amber-300',
  },
  RED: {
    label: 'RED FLAG — SEANS DURDURULDU',
    badgeClass: 'bg-red-600/25 border-red-500/70 text-red-400',
    dotClass: 'bg-red-500 animate-pulse',
    borderClass: 'border-red-600',
    textClass: 'text-red-400',
  },
  CHEQUERED: {
    label: 'CHEQUERED FLAG — DAMA BAYRAK',
    badgeClass: 'bg-zinc-200/15 border-zinc-300/40 text-white',
    dotClass: 'bg-white',
    borderClass: 'border-white',
    textClass: 'text-white',
  },
  SC: {
    label: 'SAFETY CAR — GÜVENLİK ARACI',
    badgeClass: 'bg-orange-500/20 border-orange-400/60 text-orange-300',
    dotClass: 'bg-orange-400 animate-pulse',
    borderClass: 'border-orange-500',
    textClass: 'text-orange-300',
  },
  VSC: {
    label: 'VIRTUAL SAFETY CAR — VSC',
    badgeClass: 'bg-yellow-500/20 border-yellow-400/60 text-yellow-300',
    dotClass: 'bg-yellow-400 animate-pulse',
    borderClass: 'border-yellow-500',
    textClass: 'text-yellow-300',
  },
  BLUE: {
    label: 'BLUE FLAG — MAVİ BAYRAK',
    badgeClass: 'bg-sky-500/20 border-sky-400/50 text-sky-300',
    dotClass: 'bg-sky-400',
    borderClass: 'border-sky-500',
    textClass: 'text-sky-300',
  },
  'BLACK AND WHITE': {
    label: 'BLACK & WHITE — SÜRÜCÜ UYARISI',
    badgeClass: 'bg-zinc-200/15 border-zinc-400/50 text-zinc-200',
    dotClass: 'bg-zinc-200',
    borderClass: 'border-zinc-300',
    textClass: 'text-zinc-200',
  },
};

function detectFlagStyle(item) {
  if (!item) return FLAG_STYLES.CLEAR;
  const msg = (item.message || '').toUpperCase();
  const flag = (item.flag || '').toUpperCase();
  const cat = (item.category || '').toUpperCase();

  if (cat === 'SAFETYCAR' || msg.includes('VIRTUAL SAFETY CAR')) {
    if (msg.includes('ENDING') || msg.includes('IN THIS LAP')) return FLAG_STYLES.GREEN;
    return msg.includes('VIRTUAL') ? FLAG_STYLES.VSC : FLAG_STYLES.SC;
  }
  if (FLAG_STYLES[flag]) return FLAG_STYLES[flag];
  if (msg.includes('RED FLAG')) return FLAG_STYLES.RED;
  if (msg.includes('CHEQUERED')) return FLAG_STYLES.CHEQUERED;
  if (msg.includes('DOUBLE YELLOW')) return FLAG_STYLES['DOUBLE YELLOW'];
  if (msg.includes('YELLOW')) return FLAG_STYLES.YELLOW;
  return FLAG_STYLES.CLEAR;
}

export function initRaceControlEvents() {
  document.querySelectorAll('.rc-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rcFilter = btn.dataset.rcFilter || 'ALL';
      document.querySelectorAll('.rc-filter-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderRaceControlList();
    });
  });
}

function getFilteredRaceControlMessages() {
  const cutoffMs = getCutoffMs();
  return [...(state.raceControl || [])]
    .filter((m) => cutoffMs === null || new Date(m.date).getTime() <= cutoffMs)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

function getFilteredOvertakes() {
  const cutoffMs = getCutoffMs();
  return [...(state.overtakes || [])]
    .filter((o) => cutoffMs === null || new Date(o.date).getTime() <= cutoffMs)
    .filter((o) => {
      if (state.selectedTeam === 'ALL') return true;
      return (
        isDriverInSelectedTeam(o.overtaking_driver_number) ||
        isDriverInSelectedTeam(o.overtaken_driver_number)
      );
    })
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

export function renderRaceControl() {
  const headerPill = document.getElementById('header-flag-pill');
  const headerText = document.getElementById('header-flag-text');
  const navDot = document.getElementById('nav-flag-dot');
  const banner = document.getElementById('rc-flag-banner');
  const titleEl = document.getElementById('rc-flag-title');
  const msgEl = document.getElementById('rc-flag-message');

  // Empty standby mode when no live race is active
  if (!state.hasActiveData) {
    if (headerPill && headerText) {
      headerPill.className = 'hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold tracking-wider uppercase bg-white/[0.04] border-white/10 text-zinc-400';
      headerPill.querySelector('span:first-child').className = 'w-2 h-2 rounded-full bg-zinc-500';
      headerText.textContent = 'SEANS YOK';
    }
    if (navDot) navDot.className = 'w-2 h-2 rounded-full bg-zinc-600';
    if (banner && titleEl && msgEl) {
      banner.className = 'f1-card p-5 border-l-4 border-zinc-600 flex flex-wrap items-center justify-between gap-4';
      titleEl.className = 'text-2xl font-bold uppercase tracking-wider mt-1 text-zinc-400';
      titleEl.textContent = 'AKTİF SEANS YOK';
      msgEl.textContent = 'Canlı yarış başladığında bayrak durumları ve Race Control mesajları burada akacaktır.';
    }

    const overviewContainer = document.getElementById('overview-rc-container');
    if (overviewContainer) {
      overviewContainer.innerHTML = `<div class="p-6 text-center text-xs text-zinc-500">Aktif canlı seans yok.</div>`;
    }
    const fullList = document.getElementById('rc-full-list');
    if (fullList) {
      fullList.innerHTML = renderEmptyStandbyHtml(
        'Race Control Mesajı Yok',
        'Aktif bir yarış olmadığı için bayrak ve direktörlük akışı boş.'
      );
    }
    const ovList = document.getElementById('overtakes-list');
    if (ovList) {
      ovList.innerHTML = `<div class="p-8 text-center text-xs text-zinc-500">Aktif geçiş kaydı yok.</div>`;
    }
    const rcCount = document.getElementById('rc-count-badge');
    const ovCount = document.getElementById('overtake-count-badge');
    if (rcCount) rcCount.textContent = '0 mesaj';
    if (ovCount) ovCount.textContent = '0 geçiş';
    return;
  }

  const messages = getFilteredRaceControlMessages();
  const driverOnlyFlags = new Set(['BLACK AND WHITE', 'BLUE', 'BLACK', 'BLACK AND ORANGE']);
  const latestFlagMsg =
    messages.find(
      (m) =>
        m.category === 'SafetyCar' ||
        (m.flag && m.scope !== 'Driver' && !driverOnlyFlags.has(m.flag.toUpperCase()))
    ) || messages[0] || null;
  const style = detectFlagStyle(latestFlagMsg);

  if (headerPill && headerText) {
    headerPill.className = `hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold tracking-wider uppercase ${style.badgeClass}`;
    headerPill.querySelector('span:first-child').className = `w-2 h-2 rounded-full ${style.dotClass}`;
    headerText.textContent = style.label.split('—')[0].trim();
  }

  if (navDot) {
    navDot.className = `w-2 h-2 rounded-full ${style.dotClass}`;
  }

  if (banner && titleEl && msgEl) {
    banner.className = `f1-card p-5 border-l-4 ${style.borderClass} flex flex-wrap items-center justify-between gap-4`;
    titleEl.className = `text-2xl font-bold uppercase tracking-wider mt-1 ${style.textClass}`;
    titleEl.textContent = style.label;
    msgEl.textContent = latestFlagMsg
      ? `[${formatClockTime(latestFlagMsg.date)}] ${latestFlagMsg.message}`
      : 'Bu saate kadar Race Control mesajı kaydedilmedi.';
  }

  renderOverviewRcFeed(messages);
  renderRaceControlList(messages);
  renderOvertakesFeed();
}

function renderOverviewRcFeed(sortedMessages) {
  const container = document.getElementById('overview-rc-container');
  if (!container) return;

  const recentRc = sortedMessages.slice(0, 6);
  const recentOvertakes = getFilteredOvertakes().slice(0, 4);

  const combined = [
    ...recentRc.map((m) => ({ type: 'rc', date: m.date, data: m })),
    ...recentOvertakes.map((o) => ({ type: 'ov', date: o.date, data: o })),
  ]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 8);

  if (combined.length === 0) {
    container.innerHTML = `<div class="p-4 text-center text-xs text-zinc-500">Seçili saate kadar Race Control veya geçiş kaydı yok.</div>`;
    return;
  }

  container.innerHTML = combined
    .map((entry) => {
      if (entry.type === 'rc') {
        const m = entry.data;
        const st = detectFlagStyle(m);
        return `
          <div class="p-2.5 rounded-lg bg-white/[0.025] border border-white/[0.05] flex items-start gap-2.5">
            <span class="w-2 h-2 rounded-full mt-1.5 shrink-0 ${st.dotClass}"></span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-500">
                <span class="uppercase font-bold ${st.textClass}">${escapeHtml(m.flag || m.category || 'INFO')}</span>
                <span>${formatClockTime(m.date)}</span>
              </div>
              <div class="text-xs text-zinc-200 mt-0.5 leading-snug">${escapeHtml(m.message)}</div>
            </div>
          </div>
        `;
      }

      const ov = entry.data;
      const d1 = state.driversByNumber[ov.overtaking_driver_number];
      const d2 = state.driversByNumber[ov.overtaken_driver_number];
      return `
        <div class="p-2.5 rounded-lg bg-f1-red/[0.07] border border-f1-red/20 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-xs">
            <span class="px-1.5 py-0.5 rounded bg-f1-red/25 text-f1-redBright font-bold text-[10px]">P${ov.position || '?'}</span>
            <span class="font-bold text-white">${escapeHtml(d1?.name_acronym || `#${ov.overtaking_driver_number}`)}</span>
            <span class="text-zinc-500">geçti →</span>
            <span class="text-zinc-300">${escapeHtml(d2?.name_acronym || `#${ov.overtaken_driver_number}`)}</span>
          </div>
          <span class="text-[10px] font-mono text-zinc-500">${formatClockTime(ov.date)}</span>
        </div>
      `;
    })
    .join('');
}

function renderRaceControlList(preSorted = null) {
  const container = document.getElementById('rc-full-list');
  const countBadge = document.getElementById('rc-count-badge');
  if (!container || !state.hasActiveData) return;

  let list = preSorted || getFilteredRaceControlMessages();

  if (state.selectedTeam !== 'ALL') {
    list = list.filter((m) => {
      if (!m.driver_number) return true; // Keep track-wide flags / safety car messages
      return isDriverInSelectedTeam(m.driver_number);
    });
  }

  if (state.rcFilter === 'Flag') {
    list = list.filter((m) => m.category === 'Flag' || Boolean(m.flag));
  } else if (state.rcFilter === 'SafetyCar') {
    list = list.filter((m) => m.category === 'SafetyCar' || (m.message || '').toUpperCase().includes('SAFETY CAR'));
  } else if (state.rcFilter === 'Other') {
    list = list.filter((m) => m.category !== 'Flag' && m.category !== 'SafetyCar');
  }

  if (countBadge) countBadge.textContent = `${list.length} mesaj`;

  if (list.length === 0) {
    container.innerHTML = `<div class="p-8 text-center text-sm text-zinc-500">Bu saat dilimine kadar seçili filtrede mesaj bulunmuyor.</div>`;
    return;
  }

  container.innerHTML = list
    .map((m) => {
      const st = detectFlagStyle(m);
      const lapTag = m.lap_number ? `<span class="px-1.5 py-0.5 rounded bg-white/5 text-zinc-400 font-mono text-[10px]">TUR ${m.lap_number}</span>` : '';
      const sectorTag = m.sector ? `<span class="px-1.5 py-0.5 rounded bg-white/5 text-zinc-400 font-mono text-[10px]">S${m.sector}</span>` : '';
      return `
        <div class="p-3.5 hover:bg-white/[0.025] transition flex items-start gap-3">
          <span class="w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${st.dotClass}"></span>
          <div class="flex-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2 mb-1">
              <span class="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border ${st.badgeClass}">
                ${escapeHtml(m.flag || m.category || 'BILGI')}
              </span>
              ${lapTag}
              ${sectorTag}
              <span class="ml-auto text-[11px] font-mono text-zinc-500">${formatClockTime(m.date)}</span>
            </div>
            <p class="text-sm text-zinc-100 leading-relaxed">${escapeHtml(m.message)}</p>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderOvertakesFeed() {
  const container = document.getElementById('overtakes-list');
  const countBadge = document.getElementById('overtake-count-badge');
  if (!container || !state.hasActiveData) return;

  const list = getFilteredOvertakes();
  if (countBadge) countBadge.textContent = `${list.length} geçiş`;

  if (list.length === 0) {
    container.innerHTML = `<div class="p-8 text-center text-sm text-zinc-500">Seçili saate kadar geçiş kaydı bulunmuyor.</div>`;
    return;
  }

  container.innerHTML = list
    .slice(0, 120)
    .map((ov) => {
      const d1 = state.driversByNumber[ov.overtaking_driver_number];
      const d2 = state.driversByNumber[ov.overtaken_driver_number];
      const c1 = resolveTeamColor(d1?.team_name, d1?.team_colour);
      const c2 = resolveTeamColor(d2?.team_name, d2?.team_colour);

      return `
        <div class="p-3 hover:bg-white/[0.025] transition flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-8 h-7 rounded-md bg-f1-red/15 border border-f1-red/35 text-f1-redBright font-mono text-xs font-bold flex items-center justify-center shrink-0">
              P${ov.position || '?'}
            </span>
            <div class="flex items-center gap-2 text-xs sm:text-sm truncate">
              <span class="inline-flex items-center gap-1.5 font-bold text-white">
                <span class="w-1 h-4 rounded-full" style="background:${c1}"></span>
                ${escapeHtml(d1?.name_acronym || `#${ov.overtaking_driver_number}`)}
              </span>
              <span class="text-emerald-400 text-xs font-bold">▲ GEÇTİ</span>
              <span class="inline-flex items-center gap-1.5 text-zinc-300">
                <span class="w-1 h-4 rounded-full" style="background:${c2}"></span>
                ${escapeHtml(d2?.name_acronym || `#${ov.overtaken_driver_number}`)}
              </span>
            </div>
          </div>
          <span class="text-[11px] font-mono text-zinc-500 shrink-0">${formatClockTime(ov.date)}</span>
        </div>
      `;
    })
    .join('');
}
