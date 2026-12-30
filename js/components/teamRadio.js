import { state, getCutoffMs, subscribe, isDriverInSelectedTeam } from '../state.js';
import { resolveTeamColor } from '../config.js';
import {
  formatFullDateTime,
  formatElapsedRaceTime,
  renderEmptyStandbyHtml,
  escapeHtml,
} from '../utils/formatters.js';
import {
  syncServerTranscriptCache,
  getCachedTranscript,
  isTranscribingUrl,
  transcribeRadioUrl,
  onTranscriberStatus,
} from '../utils/transcriber.js';

let activeAudioEl = null;
let autoTranscribedSession = null;
let lastFilterSignature = '';
let lastRenderedRadioSignature = '';

export function initTeamRadioEvents() {
  const filterSelect = document.getElementById('radio-driver-filter');
  const transcribeAllBtn = document.getElementById('radio-transcribe-all-btn');

  filterSelect?.addEventListener('change', (e) => {
    state.radioDriverFilter = e.target.value;
    renderTeamRadioList();
  });

  transcribeAllBtn?.addEventListener('click', () => {
    transcribeVisibleBatch(Infinity);
  });

  // Update AI status pill in Team Radio header
  onTranscriberStatus((status) => {
    const badge = document.getElementById('radio-ai-status');
    if (!badge) return;
    badge.classList.remove('hidden');
    badge.textContent = status.message || 'Whisper AI';
  });

  // Automatically sync server cache & transcribe top 3 visible clips when opening Team Radio tab
  subscribe('tab:changed', async (tab) => {
    if (tab === 'team-radio' && state.hasActiveData) {
      await syncServerTranscriptCache();
      renderTeamRadioList();
      maybeAutoTranscribeTopClips();
    }
  });
}

function getFilteredRadios() {
  const cutoffMs = getCutoffMs();
  return [...(state.teamRadio || [])]
    .filter((r) => cutoffMs === null || new Date(r.date).getTime() <= cutoffMs)
    .filter((r) => state.selectedTeam === 'ALL' || isDriverInSelectedTeam(r.driver_number))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

function getVisibleRadios() {
  let list = getFilteredRadios();
  if (state.radioDriverFilter && state.radioDriverFilter !== 'ALL') {
    list = list.filter((r) => String(r.driver_number) === String(state.radioDriverFilter));
  }
  return list;
}

function findRadioLapContext(clip) {
  const clipMs = new Date(clip.date).getTime();
  if (Number.isNaN(clipMs)) return null;

  const driverLaps = (state.laps || [])
    .filter((l) => l.driver_number === clip.driver_number && l.date_start)
    .sort((a, b) => new Date(a.date_start) - new Date(b.date_start));

  const pool =
    driverLaps.length > 0
      ? driverLaps
      : (state.laps || [])
          .filter((l) => l.date_start)
          .sort((a, b) => new Date(a.date_start) - new Date(b.date_start));

  if (pool.length === 0) return null;

  const firstLapMs = new Date(pool[0].date_start).getTime();
  if (clipMs < firstLapMs - 15_000) {
    return 'START ÖNCESİ';
  }

  let matchedLap = null;
  for (const l of pool) {
    const t = new Date(l.date_start).getTime();
    if (t <= clipMs) {
      matchedLap = l.lap_number;
    } else {
      break;
    }
  }

  const lastLap = pool[pool.length - 1];
  const lastLapEndMs =
    new Date(lastLap.date_start).getTime() + (lastLap.lap_duration || 95) * 1000;
  if (clipMs > lastLapEndMs + 30_000) {
    return 'YARIŞ SONU';
  }

  return matchedLap ? `TUR ${matchedLap}` : null;
}

export async function renderTeamRadio() {
  const countEl = document.getElementById('nav-radio-count');
  const transcribeAllBtn = document.getElementById('radio-transcribe-all-btn');

  if (!state.hasActiveData) {
    autoTranscribedSession = null;
    lastFilterSignature = '';
    lastRenderedRadioSignature = '';
    activeAudioEl = null;
    if (countEl) countEl.textContent = '0';
    if (transcribeAllBtn) transcribeAllBtn.disabled = true;
    const select = document.getElementById('radio-driver-filter');
    if (select) select.innerHTML = '<option value="ALL">Tüm Sürücüler</option>';
    const grid = document.getElementById('team-radio-grid');
    if (grid) {
      grid.innerHTML = `
        <div class="col-span-full f1-card">
          ${renderEmptyStandbyHtml(
            'Aktif Takım Radyosu Yok',
            'Canlı seans başladığında resmi F1 takım radyosu konuşmaları ve yazılı dökümleri burada görünecektir. Eski yarışlardaki radyo kayıtlarını dinlemek için Replay modunu başlatabilirsin.'
          )}
        </div>
      `;
    }
    return;
  }

  if (transcribeAllBtn) transcribeAllBtn.disabled = false;
  await syncServerTranscriptCache();

  const radios = getFilteredRadios();
  if (countEl) countEl.textContent = String(radios.length);

  populateRadioDriverFilter(radios);
  renderTeamRadioList();

  if (state.activeTab === 'team-radio') {
    maybeAutoTranscribeTopClips();
  }
}

function maybeAutoTranscribeTopClips() {
  const sk = state.session?.session_key;
  if (!sk || autoTranscribedSession === sk) return;
  autoTranscribedSession = sk;
  // Auto-transcribe the top 3 newest visible clips right away so text appears automatically
  transcribeVisibleBatch(3);
}

async function transcribeVisibleBatch(maxCount = 3) {
  const list = getVisibleRadios();
  const targets = list
    .filter((clip) => {
      if (!clip.recording_url) return false;
      const c = getCachedTranscript(clip.recording_url);
      return !c || !c.en || !c.tr;
    })
    .slice(0, maxCount);

  for (const clip of targets) {
    await triggerSingleTranscription(clip.recording_url);
  }
}

function populateRadioDriverFilter(radios) {
  const select = document.getElementById('radio-driver-filter');
  if (!select) return;

  const uniqueDrivers = [...new Set(radios.map((r) => r.driver_number))].sort((a, b) => a - b);
  const sig = `${state.selectedTeam}|${uniqueDrivers.join(',')}`;
  if (sig === lastFilterSignature) return;
  lastFilterSignature = sig;

  const prevValue = state.radioDriverFilter || 'ALL';

  const options = ['<option value="ALL">Tüm Sürücüler</option>'];
  uniqueDrivers.forEach((num) => {
    const drv = state.driversByNumber[num];
    const label = drv ? `#${num} ${drv.full_name} (${drv.team_name})` : `Sürücü #${num}`;
    options.push(`<option value="${num}">${escapeHtml(label)}</option>`);
  });

  select.innerHTML = options.join('');
  if (uniqueDrivers.map(String).includes(String(prevValue))) {
    select.value = String(prevValue);
  } else {
    select.value = 'ALL';
    state.radioDriverFilter = 'ALL';
  }
}

function buildTranscriptBoxHtml(url, teamColor) {
  const cached = getCachedTranscript(url);
  if (cached?.en) {
    const trHtml = cached.tr
      ? `<div class="mt-1.5 pt-1.5 border-t border-white/[0.06] text-xs text-zinc-300 leading-relaxed">
           <span class="text-[9px] font-mono font-bold uppercase px-1 py-0.5 rounded bg-white/10 text-zinc-200 mr-1.5">TR</span>${escapeHtml(cached.tr)}
         </div>`
      : '';

    return `
      <div class="rounded-lg bg-[#0A0A10] border border-white/[0.08] p-2.5 relative overflow-hidden">
        <div class="absolute left-0 top-0 bottom-0 w-[3px]" style="background:${teamColor}"></div>
        <div class="pl-2">
          <div class="text-[9px] uppercase tracking-[0.18em] text-zinc-500 font-bold mb-1">Telsiz Dökümü</div>
          <p class="text-xs sm:text-[13px] text-zinc-100 leading-relaxed italic">“${escapeHtml(cached.en)}”</p>
          ${trHtml}
        </div>
      </div>
    `;
  }

  if (isTranscribingUrl(url)) {
    return `
      <div class="rounded-lg bg-[#0A0A10] border border-f1-red/30 p-2.5 flex items-center gap-2 text-xs text-zinc-300">
        <span class="w-2 h-2 rounded-full bg-f1-red animate-pulse shrink-0"></span>
        <span class="font-mono text-[11px]">Telsiz konuşması yazıya dökülüyor...</span>
      </div>
    `;
  }

  return `
    <div class="rounded-lg bg-[#0A0A10]/70 border border-dashed border-white/10 px-2.5 py-2 flex items-center justify-between gap-2">
      <span class="text-[11px] text-zinc-500">Yazılı döküm hazır değil</span>
      <button type="button" data-transcribe-url="${escapeHtml(url)}" class="px-2.5 py-1 rounded bg-white/5 hover:bg-f1-red/25 border border-white/10 hover:border-f1-red/50 text-[10px] font-bold uppercase tracking-wider text-zinc-200 hover:text-white transition cursor-pointer">
        Yazıya Dök
      </button>
    </div>
  `;
}

function updateTranscriptSlotDom(url, html) {
  const slots = document.querySelectorAll('[data-transcript-slot]');
  slots.forEach((slot) => {
    if (slot.dataset.transcriptSlot === url) {
      slot.innerHTML = html;
      bindSlotTranscribeButton(slot);
    }
  });
}

function bindSlotTranscribeButton(root) {
  root.querySelectorAll('[data-transcribe-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.dataset.transcribeUrl;
      if (url) triggerSingleTranscription(url);
    });
  });
}

async function triggerSingleTranscription(url) {
  if (!url) return;
  const clip = (state.teamRadio || []).find((c) => c.recording_url === url);
  const drv = clip ? state.driversByNumber[clip.driver_number] : null;
  const teamColor = resolveTeamColor(drv?.team_name, drv?.team_colour);

  // Immediately show transcribing spinner in the card slot
  updateTranscriptSlotDom(
    url,
    `
      <div class="rounded-lg bg-[#0A0A10] border border-f1-red/35 p-2.5 flex items-center gap-2 text-xs text-zinc-300">
        <span class="w-2 h-2 rounded-full bg-f1-red animate-pulse shrink-0"></span>
        <span class="font-mono text-[11px]">Telsiz konuşması yazıya dökülüyor...</span>
      </div>
    `
  );

  try {
    await transcribeRadioUrl(url);
    updateTranscriptSlotDom(url, buildTranscriptBoxHtml(url, teamColor));
  } catch (err) {
    updateTranscriptSlotDom(
      url,
      `
        <div class="rounded-lg bg-red-500/10 border border-red-500/30 p-2 text-[11px] text-red-300 flex items-center justify-between gap-2">
          <span>${escapeHtml(err.message || 'Çözümlenemedi')}</span>
          <button type="button" data-transcribe-url="${escapeHtml(url)}" class="px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 text-white font-bold text-[10px] shrink-0">Tekrar Dene</button>
        </div>
      `
    );
  }
}

function createRadioCardElement(clip, raceStartMs) {
  const drv = state.driversByNumber[clip.driver_number];
  const teamColor = resolveTeamColor(drv?.team_name, drv?.team_colour);
  const driverName = drv?.full_name || `Sürücü #${clip.driver_number}`;
  const acronym = drv?.name_acronym || `#${clip.driver_number}`;
  const teamName = drv?.team_name || 'Formula 1';
  const headshot = drv?.headshot_url;
  const fallbackUrl = drv?.legacy_headshot_url || '';

  const fullDateTime = formatFullDateTime(clip.date);
  const lapLabel = findRadioLapContext(clip);
  const elapsedLabel = formatElapsedRaceTime(clip.date, raceStartMs);

  const fallbackAttr = fallbackUrl
    ? `onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${escapeHtml(fallbackUrl)}'}else{this.style.display='none'}"`
    : `onerror="this.style.display='none'"`;

  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <article class="radio-card f1-card p-4 flex flex-col justify-between gap-3 relative overflow-hidden" data-radio-url="${escapeHtml(clip.recording_url)}">
      <div class="absolute top-0 left-0 right-0 h-[3px]" style="background:${teamColor}"></div>

      <div class="flex items-center justify-between gap-3 pt-1">
        <div class="flex items-center gap-3 min-w-0">
          ${
            headshot
              ? `<img src="${escapeHtml(headshot)}" alt="${escapeHtml(acronym)}" class="w-11 h-11 rounded-full object-cover object-top bg-white/5 border border-white/10 shrink-0" ${fallbackAttr} />`
              : `<div class="w-11 h-11 rounded-full flex items-center justify-center font-bold text-sm text-white border border-white/15 shrink-0" style="background:${teamColor}33">${escapeHtml(acronym)}</div>`
          }
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-white/5 text-zinc-300 shrink-0">#${clip.driver_number}</span>
              <h3 class="text-sm font-bold text-white truncate">${escapeHtml(driverName)}</h3>
            </div>
            <div class="text-[11px] text-zinc-400 truncate mt-0.5">${escapeHtml(teamName)}</div>
          </div>
        </div>

        <div class="radio-wave shrink-0" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
      </div>

      <!-- Broadcast Timestamp, Lap & Elapsed Race Time Strip -->
      <div class="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono">
        <span class="inline-flex items-center gap-1.5 text-zinc-200">
          <svg class="w-3.5 h-3.5 text-f1-redBright shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>
          </svg>
          <span>${escapeHtml(fullDateTime)}</span>
        </span>
        <div class="flex items-center gap-1.5">
          ${lapLabel ? `<span class="px-1.5 py-0.5 rounded bg-f1-red/20 border border-f1-red/40 text-f1-redBright text-[10px] font-bold">${escapeHtml(lapLabel)}</span>` : ''}
          ${elapsedLabel ? `<span class="text-[10px] text-zinc-400">${escapeHtml(elapsedLabel)}</span>` : ''}
        </div>
      </div>

      <!-- Live Spoken Transcript Slot -->
      <div data-transcript-slot="${escapeHtml(clip.recording_url)}">
        ${buildTranscriptBoxHtml(clip.recording_url, teamColor)}
      </div>

      <div>
        <audio class="f1-audio" controls preload="none" src="${escapeHtml(clip.recording_url)}" data-audio-url="${escapeHtml(clip.recording_url)}">
          Tarayıcınız ses oynatmayı desteklemiyor.
        </audio>
      </div>
    </article>
  `;

  const card = wrapper.firstElementChild;
  bindSlotTranscribeButton(card);

  const audioEl = card.querySelector('audio.f1-audio');
  if (audioEl) {
    const url = audioEl.dataset.audioUrl;
    audioEl.addEventListener('play', () => {
      if (activeAudioEl && activeAudioEl !== audioEl) {
        activeAudioEl.pause();
      }
      activeAudioEl = audioEl;
      card.classList.add('playing');

      const existing = url ? getCachedTranscript(url) : null;
      if (url && (!existing?.en || !existing?.tr) && !isTranscribingUrl(url)) {
        triggerSingleTranscription(url);
      }
    });

    audioEl.addEventListener('pause', () => {
      card.classList.remove('playing');
    });

    audioEl.addEventListener('ended', () => {
      card.classList.remove('playing');
    });
  }

  return card;
}

function renderTeamRadioList() {
  const grid = document.getElementById('team-radio-grid');
  if (!grid || !state.hasActiveData) return;

  const list = getVisibleRadios();
  const signature = `${state.session?.session_key || ''}|${state.selectedTeam}|${state.radioDriverFilter}|${list.map((c) => c.recording_url).join(',')}`;

  // Skip DOM work completely if exact same clips are already displayed (keeps playing audio untouched!)
  if (signature === lastRenderedRadioSignature && grid.children.length > 0) {
    return;
  }
  lastRenderedRadioSignature = signature;

  if (list.length === 0) {
    activeAudioEl = null;
    grid.innerHTML = `
      <div class="col-span-full f1-card p-10 text-center text-sm text-zinc-500">
        Seçili saat dilimine veya sürücüye ait takım radyosu kaydı bulunamadı.
      </div>
    `;
    return;
  }

  const raceStartMs = state.replayStartMs || (state.session ? new Date(state.session.date_start).getTime() : 0);

  // Index existing radio card DOM nodes by recording_url so playing <audio> elements are preserved!
  const existingCards = new Map();
  grid.querySelectorAll('article.radio-card[data-radio-url]').forEach((card) => {
    existingCards.set(card.dataset.radioUrl, card);
  });

  // Remove any empty-state placeholders
  if (existingCards.size === 0) {
    grid.innerHTML = '';
  } else {
    grid.querySelectorAll(':scope > :not(article.radio-card)').forEach((el) => el.remove());
  }

  const desiredUrls = new Set(list.map((c) => c.recording_url));

  // Remove cards no longer in the visible set (unless its audio is actively playing right now)
  for (const [url, card] of existingCards.entries()) {
    if (!desiredUrls.has(url)) {
      const audio = card.querySelector('audio');
      if (audio && !audio.paused && !audio.ended) {
        continue;
      }
      card.remove();
      existingCards.delete(url);
    }
  }

  // Insert only NEW cards in sorted order without detaching/re-inserting already-mounted playing cards
  let anchorNode = grid.firstElementChild;
  for (const clip of list) {
    const existing = existingCards.get(clip.recording_url);
    if (existing) {
      // Keep existing node untouched in place; advance anchor past it
      if (existing === anchorNode) {
        anchorNode = anchorNode.nextElementSibling;
      }
    } else {
      const newCard = createRadioCardElement(clip, raceStartMs);
      grid.insertBefore(newCard, anchorNode || null);
      existingCards.set(clip.recording_url, newCard);
    }
  }
}
