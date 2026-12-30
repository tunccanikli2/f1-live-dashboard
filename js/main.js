import { CONFIG } from './config.js';
import { state, setDrivers, clearSessionData, setSpoilerDelay, subscribe, emit, getSelectedTeamDrivers } from './state.js';
import { cache } from './utils/cache.js';
import {
  formatClockTime,
  formatShortHourMinute,
  formatSessionDate,
  escapeHtml,
} from './utils/formatters.js';
import { openF1 } from './api/openf1.js';
import { jolpica } from './api/jolpica.js';

import { initSidebar } from './components/sidebar.js';
import { renderWeather } from './components/weather.js';
import { initLiveTimingEvents, renderLiveTiming, buildTimingRows } from './components/liveTiming.js';
import { initRaceControlEvents, renderRaceControl } from './components/raceControl.js';
import { initTeamRadioEvents, renderTeamRadio } from './components/teamRadio.js';
import { initChatEvents } from './components/chat.js';
import { initStandingsEvents, renderStandings } from './components/standings.js';
import {
  initTeamFocusEvents,
  syncTeamSelectorOptions,
  renderTeamFocusPanel,
} from './components/teamFocus.js';
import { initBattleRadarEvents, renderBattleRadar } from './components/battleRadar.js';
import {
  initTrackMapEvents,
  setupTrackMapForSession,
  clearTrackMapToStandby,
  renderMapDriverLegend,
  renderCurrentFrame,
} from './components/trackMap.js';
import {
  initTelemetryEvents,
  populateTelemetrySelectors,
  ensureTelemetryReady,
  resetTelemetryView,
  selectDriversForComparison,
} from './components/telemetry.js';

const pollTimers = [];
let replayTickTimer = null;
let lastReplayTickRealMs = 0;
let loadSequenceId = 0;
let latestCompletedSessionKey = 'latest';

async function bootstrap() {
  initSidebar();
  initTeamFocusEvents();
  initBattleRadarEvents();
  initLiveTimingEvents();
  initRaceControlEvents();
  initTeamRadioEvents();
  initChatEvents();
  initStandingsEvents();
  initTrackMapEvents();
  initTelemetryEvents();
  initHeaderAndReplayControls();

  // Re-render all views reactively when optional Team Mode changes
  subscribe('team:changed', () => {
    renderTeamFocusPanel();
    renderLiveTiming();
    renderRaceControl();
    renderTeamRadio();
    renderMapDriverLegend();
    renderCurrentFrame();
    renderBattleRadar();

    if (state.hasActiveData && state.selectedTeam !== 'ALL') {
      const teamDrvs = getSelectedTeamDrivers();
      if (teamDrvs.length >= 2) {
        selectDriversForComparison(teamDrvs[0].driver_number, teamDrvs[1].driver_number);
      }
    }
  });

  // Re-render live panels when Spoiler Protection delay changes
  subscribe('delay:changed', () => {
    if (!state.hasActiveData) return;
    renderWeather();
    renderLiveTiming();
    renderRaceControl();
    renderTeamRadio();
    renderTeamFocusPanel();
    renderBattleRadar();
  });

  subscribe('tab:changed', () => {
    renderBattleRadar();
  });

  // Check whether a Formula 1 session is genuinely LIVE right now
  await checkLiveStatusOrStandby();
}

function initHeaderAndReplayControls() {
  const toggleReplayBtn = document.getElementById('toggle-replay-btn');
  const exitReplayBtn = document.getElementById('exit-replay-btn');
  const selector = document.getElementById('session-selector');
  const refreshBtn = document.getElementById('manual-refresh-btn');
  const alertClose = document.getElementById('global-alert-close');

  const replayPlayBtn = document.getElementById('replay-play-btn');
  const replaySpeedSel = document.getElementById('replay-speed-select');
  const replaySlider = document.getElementById('replay-timeline-slider');
  const delaySelect = document.getElementById('spoiler-delay-select');

  if (delaySelect) {
    delaySelect.value = String(state.spoilerDelaySec || 0);
    delaySelect.addEventListener('change', (e) => {
      setSpoilerDelay(Number(e.target.value));
    });
  }

  toggleReplayBtn?.addEventListener('click', () => {
    if (state.mode === 'replay') {
      exitReplayMode();
    } else {
      enterReplayMode();
    }
  });

  exitReplayBtn?.addEventListener('click', () => exitReplayMode());

  // Delegate clicks from any "Eski Yarışları Oynat" button inside empty-state cards
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="enter-replay"]')) {
      enterReplayMode();
    }
  });

  selector?.addEventListener('change', (e) => {
    const key = e.target.value;
    if (key && state.mode === 'replay') {
      loadSession(key, 'replay');
    }
  });

  replayPlayBtn?.addEventListener('click', () => {
    state.replayPlaying = !state.replayPlaying;
    updateReplayPlayButton();
    if (state.replayPlaying) {
      startReplayClock();
    } else {
      stopReplayClock();
    }
  });

  replaySpeedSel?.addEventListener('change', (e) => {
    state.replaySpeed = Number(e.target.value) || 5;
  });

  // Live feedback while dragging slider
  replaySlider?.addEventListener('input', (e) => {
    if (!state.replayStartMs || !state.replayEndMs) return;
    const ratio = Number(e.target.value) / 1000;
    const targetMs = Math.round(state.replayStartMs + (state.replayEndMs - state.replayStartMs) * ratio);
    applyReplayTimestamp(targetMs, false);
  });

  // Fetch track map location chunk when releasing slider
  replaySlider?.addEventListener('change', (e) => {
    if (!state.replayStartMs || !state.replayEndMs) return;
    const ratio = Number(e.target.value) / 1000;
    const targetMs = Math.round(state.replayStartMs + (state.replayEndMs - state.replayStartMs) * ratio);
    applyReplayTimestamp(targetMs, true);
  });

  refreshBtn?.addEventListener('click', async () => {
    const icon = document.getElementById('refresh-icon');
    icon?.classList.add('spin-once');
    cache.clear();
    if (state.mode === 'replay') {
      await loadSession(state.sessionKey || latestCompletedSessionKey, 'replay');
    } else {
      await checkLiveStatusOrStandby();
    }
    setTimeout(() => icon?.classList.remove('spin-once'), 500);
  });

  alertClose?.addEventListener('click', () => {
    document.getElementById('global-alert')?.classList.add('hidden');
  });
}

/**
 * Default startup behavior:
 * - If a real F1 session is LIVE right now -> load & stream it automatically.
 * - If NO F1 session is live -> keep all live race dashboards cleanly EMPTY until user activates Replay Mode.
 */
async function checkLiveStatusOrStandby() {
  const seq = ++loadSequenceId;
  clearPollTimers();
  stopReplayClock();
  state.mode = 'live';
  hideReplayBar();
  setApiStatus('KONTROL EDİLİYOR', 'amber');

  try {
    const latest = await openF1.getSession('latest');
    if (seq !== loadSequenceId) return;

    if (latest) {
      latestCompletedSessionKey = latest.session_key;
      const now = Date.now();
      const startMs = new Date(latest.date_start).getTime();
      const endMs = new Date(latest.date_end).getTime();
      const liveNow = now >= startMs - 15 * 60_000 && now <= endMs + 20 * 60_000;

      // Always load Championship Standings in the background so Season tab works immediately
      loadChampionshipStandings(latest.session_key, latest.year);

      if (liveNow) {
        await loadSession(latest.session_key, 'live');
        return;
      }
    }

    // No active live race right now -> Render clean empty standby across all race tabs!
    enterEmptyLiveStandby();
  } catch (err) {
    console.error('[Main] Canlı durum kontrolü başarısız:', err);
    enterEmptyLiveStandby();
    showGlobalAlert(`OpenF1 durum kontrolü yapılamadı: ${err.message}`);
  }
}

function enterEmptyLiveStandby() {
  clearPollTimers();
  stopReplayClock();
  clearSessionData();
  state.mode = 'live';
  hideReplayBar();

  const pill = document.getElementById('session-mode-pill');
  const title = document.getElementById('session-title');
  const subtitle = document.getElementById('session-subtitle');
  const toggleBtnLabel = document.getElementById('toggle-replay-label');

  if (pill) {
    pill.textContent = '● CANLI BEKLEME';
    pill.className = 'px-2 py-0.5 text-[10px] font-bold tracking-widest uppercase rounded bg-white/5 text-zinc-400 border border-white/10';
  }
  if (title) title.textContent = 'Aktif Canlı F1 Seansı Yok';
  if (subtitle) subtitle.textContent = 'Canlı yarış başladığında veriler otomatik dolacaktır · Geçmiş yarışlar için Replay modunu aç';
  if (toggleBtnLabel) toggleBtnLabel.textContent = 'Eski Yarışları Oynat';

  setApiStatus('YARIŞ YOK', 'muted');
  updateLastUpdatedStamp();

  // Render clean empty states across every live component
  renderTeamFocusPanel();
  renderWeather();
  renderLiveTiming();
  renderRaceControl();
  renderTeamRadio();
  clearTrackMapToStandby();
  resetTelemetryView();
  renderBattleRadar();
}

async function enterReplayMode() {
  state.mode = 'replay';
  showReplayBar();

  const toggleBtnLabel = document.getElementById('toggle-replay-label');
  if (toggleBtnLabel) toggleBtnLabel.textContent = 'Canlı Beklemeye Dön';

  // Populate past sessions dropdown if empty
  if (state.availableSessions.length === 0) {
    populateSessionDropdown();
  }

  const selector = document.getElementById('session-selector');
  const targetKey =
    selector && selector.value && selector.value !== 'latest'
      ? selector.value
      : latestCompletedSessionKey || 'latest';

  await loadSession(targetKey, 'replay');
}

function exitReplayMode() {
  checkLiveStatusOrStandby();
}

function showReplayBar() {
  document.getElementById('replay-bar')?.classList.remove('hidden');
}

function hideReplayBar() {
  document.getElementById('replay-bar')?.classList.add('hidden');
}

async function populateSessionDropdown() {
  const selector = document.getElementById('session-selector');
  if (!selector) return;

  try {
    const currentYear = state.session?.year || new Date().getFullYear();
    const sessions = await openF1.getRecentSessions(currentYear);
    state.availableSessions = sessions;
    if (!sessions || sessions.length === 0) return;

    const options = sessions.map((s) => {
      const label = `${s.year} ${s.country_name} — ${s.session_name} (${formatSessionDate(s.date_start)})`;
      return `<option value="${s.session_key}">${escapeHtml(label)}</option>`;
    });

    selector.innerHTML = options.join('');
    if (state.session && sessions.some((s) => s.session_key === state.session.session_key)) {
      selector.value = String(state.session.session_key);
    }
  } catch (err) {
    console.warn('[Main] Seans listesi doldurulamadı:', err.message);
  }
}

async function loadSession(sessionKey, targetMode = 'replay') {
  const seq = ++loadSequenceId;
  clearPollTimers();
  stopReplayClock();
  state.mode = targetMode;
  state.sessionKey = sessionKey;
  setApiStatus('YÜKLENİYOR', 'amber');
  hideGlobalAlert();

  try {
    const session = await openF1.getSession(sessionKey);
    if (seq !== loadSequenceId) return;

    if (!session) {
      showGlobalAlert('Seçilen seans OpenF1 üzerinde bulunamadı.');
      setApiStatus('HATA', 'red');
      return;
    }

    state.session = session;
    state.hasActiveData = true;
    const now = Date.now();
    const startMs = new Date(session.date_start).getTime();
    const endMs = new Date(session.date_end).getTime();
    state.isLiveSession = targetMode === 'live' && now >= startMs - 15 * 60_000 && now <= endMs + 20 * 60_000;

    updateHeaderSessionMeta(session);

    const sk = session.session_key;

    // 1. Fetch Drivers (with fresh 2026 official portraits!)
    const drivers = await openF1.getDrivers(sk);
    if (seq !== loadSequenceId) return;
    setDrivers(drivers, session.year);
    syncTeamSelectorOptions();

    // 2. Fetch Core Session Data (including positions so time-slice replay knows exact order at EVERY minute!)
    const [sessionResults, positions, laps, stints, pits] = await Promise.all([
      openF1.getSessionResult(sk).catch(() => []),
      openF1.getPositions(sk, state.isLiveSession).catch(() => []),
      openF1.getLaps(sk, state.isLiveSession).catch(() => []),
      openF1.getStints(sk, state.isLiveSession).catch(() => []),
      openF1.getPits(sk, state.isLiveSession).catch(() => []),
    ]);
    if (seq !== loadSequenceId) return;

    state.sessionResults = sessionResults || [];
    state.positions = positions || [];
    state.laps = laps || [];
    state.stints = stints || [];
    state.pits = pits || [];

    if (state.isLiveSession) {
      const intervalSince = new Date(Date.now() - 120_000).toISOString();
      state.intervals = await openF1.getIntervals(sk, intervalSince, true).catch(() => []);
    } else {
      state.intervals = [];
    }

    // Compute exact race timeline bounds from laps (falls back to session start/end)
    computeReplayBounds(session, state.laps);

    // In Replay mode, start smoothly around 30% into the race (or race start + 15 min) so user sees live action immediately
    if (state.mode === 'replay') {
      state.replayTimeMs = Math.round(
        state.replayStartMs + (state.replayEndMs - state.replayStartMs) * 0.35
      );
      state.replayPlaying = false;
      updateReplayPlayButton();
      buildTimeSliceChips();
      updateReplayClockUi();
    }

    renderLiveTiming();
    renderMapDriverLegend();
    populateTelemetrySelectors();

    // 3. Secondary Feeds (Weather, Race Control, Overtakes, Team Radio)
    const [weather, raceControl, overtakes, teamRadio] = await Promise.all([
      openF1.getWeather(sk, state.isLiveSession).catch(() => []),
      openF1.getRaceControl(sk, state.isLiveSession).catch(() => []),
      openF1.getOvertakes(sk, state.isLiveSession).catch(() => []),
      openF1.getTeamRadio(sk, state.isLiveSession).catch(() => []),
    ]);
    if (seq !== loadSequenceId) return;

    state.weather = weather || [];
    state.raceControl = raceControl || [];
    state.overtakes = overtakes || [];
    state.teamRadio = teamRadio || [];

    renderWeather();
    renderRaceControl();
    renderTeamRadio();
    renderLiveTiming();
    renderTeamFocusPanel();
    renderBattleRadar();

    // 4. Track Map GPS setup synced to state.replayTimeMs
    setupTrackMapForSession();

    // 5. Refresh Standings if empty
    if (state.driverStandings.length === 0) {
      loadChampionshipStandings(sk, session.year);
    }

    if (state.activeTab === 'telemetry') {
      ensureTelemetryReady();
    }

    updateLastUpdatedStamp();
    setApiStatus(state.mode === 'replay' ? 'REPLAY AKTİF' : 'CANLI AKIŞ', state.mode === 'replay' ? 'green' : 'red');

    if (state.isLiveSession) {
      startLivePolling(sk);
    }
  } catch (err) {
    console.error('[Main] Seans yükleme hatası:', err);
    showGlobalAlert(`Veri alınırken bir sorun oluştu: ${err.message}`);
    setApiStatus('BAĞLANTI HATASI', 'red');
  }
}

function computeReplayBounds(session, laps) {
  const validLaps = (laps || []).filter((l) => l.date_start && l.lap_duration && l.lap_duration > 40);
  if (validLaps.length > 0) {
    const starts = validLaps.map((l) => new Date(l.date_start).getTime()).sort((a, b) => a - b);
    const ends = validLaps
      .map((l) => new Date(l.date_start).getTime() + l.lap_duration * 1000)
      .sort((a, b) => a - b);
    state.replayStartMs = starts[0];
    state.replayEndMs = ends[ends.length - 1] + 5000;
  } else {
    state.replayStartMs = new Date(session.date_start).getTime();
    state.replayEndMs = new Date(session.date_end).getTime();
  }
}

/**
 * Generates clickable Clock / Hour Time-Slice Chips across the entire race timeline
 */
function buildTimeSliceChips() {
  const container = document.getElementById('replay-time-slices');
  const startLabel = document.getElementById('replay-start-label');
  const endLabel = document.getElementById('replay-end-label');
  if (!container || !state.replayStartMs || !state.replayEndMs) return;

  if (startLabel) startLabel.textContent = formatShortHourMinute(state.replayStartMs);
  if (endLabel) endLabel.textContent = formatShortHourMinute(state.replayEndMs);

  const totalMs = Math.max(60_000, state.replayEndMs - state.replayStartMs);
  // Choose smart step: 10 min for races <= 100 min, 15 min for longer races, 5 min for short sprint/quali
  let stepMin = 10;
  if (totalMs <= 45 * 60_000) stepMin = 5;
  else if (totalMs > 110 * 60_000) stepMin = 15;
  const stepMs = stepMin * 60_000;

  const slices = [{ label: `${formatShortHourMinute(state.replayStartMs)} · Start`, ms: state.replayStartMs }];

  // Align intermediate slices to clean clock boundaries (e.g. :10, :20, :30 or :15, :30, :45)
  const firstAligned = Math.ceil((state.replayStartMs + 180_000) / stepMs) * stepMs;
  for (let t = firstAligned; t < state.replayEndMs - 180_000; t += stepMs) {
    slices.push({ label: formatShortHourMinute(t), ms: t });
  }
  slices.push({ label: `${formatShortHourMinute(state.replayEndMs)} · Finiş`, ms: state.replayEndMs });

  container.innerHTML = slices
    .map(
      (s, idx) =>
        `<button type="button" class="time-slice-chip" data-slice-idx="${idx}" data-slice-ms="${s.ms}">${escapeHtml(s.label)}</button>`
    )
    .join('');

  container.querySelectorAll('.time-slice-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetMs = Number(btn.dataset.sliceMs);
      applyReplayTimestamp(targetMs, true);
    });
  });

  highlightActiveTimeSlice();
}

function highlightActiveTimeSlice() {
  const buttons = document.querySelectorAll('#replay-time-slices .time-slice-chip');
  if (buttons.length === 0) return;

  let activeBtn = buttons[0];
  let bestDiff = Infinity;
  buttons.forEach((btn) => {
    const ms = Number(btn.dataset.sliceMs);
    const diff = Math.abs(ms - state.replayTimeMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      activeBtn = btn;
    }
  });

  buttons.forEach((btn) => btn.classList.toggle('active', btn === activeBtn));
}

function applyReplayTimestamp(targetMs, triggerMapSeek = true) {
  state.replayTimeMs = Math.max(state.replayStartMs, Math.min(state.replayEndMs, targetMs));
  updateReplayClockUi();
  highlightActiveTimeSlice();

  // Synchronously re-render ALL time-dependent dashboard panels for exact state at chosen clock time!
  renderWeather();
  renderLiveTiming();
  renderRaceControl();
  renderTeamRadio();
  renderMapDriverLegend();
  renderTeamFocusPanel();
  renderBattleRadar();

  if (triggerMapSeek) {
    emit('replay:seek', state.replayTimeMs);
  }
}

function updateReplayClockUi() {
  const clockEl = document.getElementById('replay-clock-display');
  const lapEl = document.getElementById('replay-lap-display');
  const slider = document.getElementById('replay-timeline-slider');

  if (clockEl && state.replayTimeMs) {
    clockEl.textContent = formatClockTime(new Date(state.replayTimeMs).toISOString());
  }

  if (slider && state.replayEndMs > state.replayStartMs && document.activeElement !== slider) {
    const ratio = (state.replayTimeMs - state.replayStartMs) / (state.replayEndMs - state.replayStartMs);
    slider.value = String(Math.round(Math.max(0, Math.min(1, ratio)) * 1000));
  }

  if (lapEl) {
    const rows = buildTimingRows();
    const leaderLap = rows[0]?.lapsCompleted || 0;
    const totalLaps = Math.max(
      leaderLap,
      ...(state.sessionResults || []).map((r) => r.number_of_laps || 0)
    );
    lapEl.textContent = totalLaps > 0 ? `TUR ${leaderLap}/${totalLaps}` : `TUR ${leaderLap}`;
  }
}

function startReplayClock() {
  stopReplayClock();
  lastReplayTickRealMs = performance.now();
  let lastPanelRenderMs = 0;

  replayTickTimer = setInterval(() => {
    if (!state.replayPlaying || state.mode !== 'replay') {
      stopReplayClock();
      return;
    }

    const now = performance.now();
    const dtMs = now - lastReplayTickRealMs;
    lastReplayTickRealMs = now;

    state.replayTimeMs += dtMs * state.replaySpeed;
    if (state.replayTimeMs >= state.replayEndMs) {
      state.replayTimeMs = state.replayEndMs;
      state.replayPlaying = false;
      updateReplayPlayButton();
      applyReplayTimestamp(state.replayEndMs, true);
      stopReplayClock();
      return;
    }

    updateReplayClockUi();
    // Refresh tables/feeds once per ~800ms during continuous playback while Canvas runs smoothly at 60fps
    if (now - lastPanelRenderMs > 800) {
      lastPanelRenderMs = now;
      highlightActiveTimeSlice();
      renderWeather();
      renderLiveTiming();
      renderRaceControl();
      renderTeamRadio();
      renderTeamFocusPanel();
      renderBattleRadar();
    }
  }, 100);
}

function stopReplayClock() {
  if (replayTickTimer !== null) {
    clearInterval(replayTickTimer);
    replayTickTimer = null;
  }
}

function updateReplayPlayButton() {
  const label = document.getElementById('replay-play-label');
  if (label) {
    label.textContent = state.replayPlaying ? 'DURAKLAT' : 'OYNAT';
  }
}

async function loadChampionshipStandings(sessionKey, seasonYear) {
  try {
    const res = await jolpica.getChampionshipStandings(sessionKey, state.driversByNumber, seasonYear);
    state.driverStandings = res.drivers || [];
    state.constructorStandings = res.constructors || [];
    state.standingsSource = res.source || '';
    renderStandings();
  } catch (err) {
    console.warn('[Main] Şampiyona verisi alınamadı:', err.message);
  }
}

function startLivePolling(sk) {
  clearPollTimers();

  pollTimers.push(
    setInterval(async () => {
      try {
        const since = new Date(Date.now() - 90_000).toISOString();
        const [positions, intervals, laps, stints, pits, overtakes] = await Promise.all([
          openF1.getPositions(sk, true).catch(() => state.positions),
          openF1.getIntervals(sk, since, true).catch(() => state.intervals),
          openF1.getLaps(sk, true).catch(() => state.laps),
          openF1.getStints(sk, true).catch(() => state.stints),
          openF1.getPits(sk, true).catch(() => state.pits),
          openF1.getOvertakes(sk, true).catch(() => state.overtakes),
        ]);
        state.positions = positions;
        state.intervals = intervals;
        state.laps = laps;
        state.stints = stints;
        state.pits = pits;
        state.overtakes = overtakes;
        renderLiveTiming();
        renderTeamFocusPanel();
        renderBattleRadar();
        updateLastUpdatedStamp();
      } catch (_) {}
    }, CONFIG.POLL_INTERVALS.TIMING)
  );

  pollTimers.push(
    setInterval(async () => {
      try {
        const [rc, radio] = await Promise.all([
          openF1.getRaceControl(sk, true).catch(() => state.raceControl),
          openF1.getTeamRadio(sk, true).catch(() => state.teamRadio),
        ]);
        state.raceControl = rc;
        state.teamRadio = radio;
        renderRaceControl();
        renderTeamRadio();
      } catch (_) {}
    }, CONFIG.POLL_INTERVALS.RACE_CONTROL)
  );

  pollTimers.push(
    setInterval(async () => {
      try {
        state.weather = await openF1.getWeather(sk, true);
        renderWeather();
      } catch (_) {}
    }, CONFIG.POLL_INTERVALS.WEATHER)
  );
}

function clearPollTimers() {
  while (pollTimers.length > 0) {
    clearInterval(pollTimers.pop());
  }
}

function updateHeaderSessionMeta(session) {
  const pill = document.getElementById('session-mode-pill');
  const title = document.getElementById('session-title');
  const subtitle = document.getElementById('session-subtitle');

  if (pill) {
    if (state.isLiveSession) {
      pill.textContent = '● CANLI';
      pill.className = 'px-2 py-0.5 text-[10px] font-bold tracking-widest uppercase rounded bg-f1-red text-white animate-pulse';
    } else {
      pill.textContent = 'REPLAY MODU';
      pill.className = 'px-2 py-0.5 text-[10px] font-bold tracking-widest uppercase rounded bg-f1-red/20 text-f1-redBright border border-f1-red/40';
    }
  }

  if (title) {
    title.textContent = `${session.year} ${session.country_name} GP — ${session.session_name}`;
  }

  if (subtitle) {
    subtitle.textContent = `${session.circuit_short_name || session.location} · ${formatSessionDate(session.date_start)} · Session #${session.session_key}`;
  }
}

function setApiStatus(text, tone = 'green') {
  const el = document.getElementById('api-status-badge');
  if (!el) return;

  const colors = {
    green: { text: 'text-emerald-400', dot: 'bg-emerald-400' },
    amber: { text: 'text-amber-400', dot: 'bg-amber-400 animate-pulse' },
    red: { text: 'text-f1-redBright', dot: 'bg-f1-red animate-pulse' },
    muted: { text: 'text-zinc-400', dot: 'bg-zinc-500' },
  };
  const c = colors[tone] || colors.green;
  el.className = `inline-flex items-center gap-1.5 font-semibold ${c.text}`;
  el.innerHTML = `<span class="w-2 h-2 rounded-full ${c.dot}"></span>${escapeHtml(text)}`;
}

function updateLastUpdatedStamp() {
  const el = document.getElementById('last-updated-time');
  if (el) el.textContent = formatClockTime(new Date().toISOString());
}

function showGlobalAlert(msg) {
  const box = document.getElementById('global-alert');
  const txt = document.getElementById('global-alert-text');
  if (box && txt) {
    txt.textContent = msg;
    box.classList.remove('hidden');
  }
}

function hideGlobalAlert() {
  document.getElementById('global-alert')?.classList.add('hidden');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
