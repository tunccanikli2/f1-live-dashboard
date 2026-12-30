import { state, getCutoffMs } from '../state.js';
import { degreesToCompass, formatClockTime } from '../utils/formatters.js';

function renderTrendBadge(delta) {
  if (delta === null || Math.abs(delta) < 0.15) return '';
  if (delta > 0) {
    return `<span class="text-[10px] font-mono text-amber-400 ml-1" title="Son 10 dakikadaki değişim">▲+${delta.toFixed(1)}°</span>`;
  }
  return `<span class="text-[10px] font-mono text-sky-400 ml-1" title="Son 10 dakikadaki değişim">▼${delta.toFixed(1)}°</span>`;
}

/**
 * Enhanced live Weather & Track Temperature ribbon:
 * - Track & Air temp with 10-minute warming/cooling trends
 * - Rotating SVG Wind Direction compass arrow
 * - Rain condition indicator, humidity & pressure
 */
export function renderWeather() {
  const container = document.getElementById('weather-ribbon');
  if (!container) return;

  if (!state.hasActiveData) {
    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
        <div class="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span class="uppercase tracking-wider font-semibold text-zinc-500">Pist: <span class="font-mono text-zinc-400">--°C</span></span>
          <span class="uppercase tracking-wider font-semibold text-zinc-500">Hava: <span class="font-mono text-zinc-400">--°C</span></span>
          <span class="uppercase tracking-wider font-semibold text-zinc-500">Nem: <span class="font-mono text-zinc-400">--</span></span>
          <span class="uppercase tracking-wider font-semibold text-zinc-500">Rüzgar: <span class="font-mono text-zinc-400">--</span></span>
        </div>
        <span class="text-[11px] font-mono text-zinc-600">Canlı yarış bekleniyor</span>
      </div>
    `;
    return;
  }

  const cutoffMs = getCutoffMs();
  let samples = state.weather || [];
  if (cutoffMs !== null && samples.length > 0) {
    const filtered = samples.filter((s) => new Date(s.date).getTime() <= cutoffMs);
    samples = filtered.length > 0 ? filtered : [samples[0]];
  }

  if (samples.length === 0) {
    container.innerHTML = `
      <div class="flex items-center justify-between text-xs text-zinc-500">
        <span>Bu seans için hava ve pist sıcaklığı verisi bulunamadı.</span>
      </div>
    `;
    return;
  }

  const latest = samples[samples.length - 1];
  const latestMs = new Date(latest.date).getTime();

  // Find reference sample ~10 minutes prior for temperature trend calculation
  const refSample =
    [...samples].reverse().find((s) => latestMs - new Date(s.date).getTime() >= 8 * 60_000) ||
    samples[0];

  const trackDelta =
    refSample && latest.track_temperature !== null && refSample.track_temperature !== null
      ? Number(latest.track_temperature) - Number(refSample.track_temperature)
      : null;
  const airDelta =
    refSample && latest.air_temperature !== null && refSample.air_temperature !== null
      ? Number(latest.air_temperature) - Number(refSample.air_temperature)
      : null;

  const rainVal = Number(latest.rainfall || 0);
  const rainStatus =
    rainVal >= 2 ? { label: 'YAĞIŞLI PİST', dot: 'bg-sky-400 animate-pulse', cls: 'text-sky-400' }
    : rainVal > 0 ? { label: 'ÇİSELEME', dot: 'bg-sky-300 animate-pulse', cls: 'text-sky-300' }
    : { label: 'KURU PİST', dot: 'bg-amber-400', cls: 'text-zinc-200' };

  const trackTemp = latest.track_temperature !== null ? `${Number(latest.track_temperature).toFixed(1)}°C` : '--';
  const airTemp = latest.air_temperature !== null ? `${Number(latest.air_temperature).toFixed(1)}°C` : '--';
  const humidity = latest.humidity !== null ? `%${Math.round(latest.humidity)}` : '--';
  const windSpeed = latest.wind_speed !== null ? `${Number(latest.wind_speed).toFixed(1)} m/s` : '--';
  const windDeg = Number(latest.wind_direction || 0);
  const windDir = degreesToCompass(windDeg);
  const pressure = latest.pressure !== null ? `${Number(latest.pressure).toFixed(0)} hPa` : '--';

  const delayNote =
    state.mode === 'live' && state.isLiveSession && state.spoilerDelaySec > 0
      ? `<span class="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-bold">SPOILER KORUMASI -${state.spoilerDelaySec}s</span>`
      : '';

  container.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
      <div class="flex flex-wrap items-center gap-x-5 gap-y-1.5">
        <div class="flex items-center gap-2">
          <span class="w-2 h-2 rounded-full ${rainStatus.dot}"></span>
          <span class="uppercase tracking-wider font-bold ${rainStatus.cls}">
            ${rainStatus.label}
          </span>
        </div>

        <div class="flex items-center gap-1">
          <span class="text-zinc-500 uppercase tracking-wider">Pist:</span>
          <span class="font-mono font-bold accent-text">${trackTemp}</span>
          ${renderTrendBadge(trackDelta)}
        </div>

        <div class="flex items-center gap-1">
          <span class="text-zinc-500 uppercase tracking-wider">Hava:</span>
          <span class="font-mono font-semibold text-white">${airTemp}</span>
          ${renderTrendBadge(airDelta)}
        </div>

        <div class="flex items-center gap-1.5">
          <span class="text-zinc-500 uppercase tracking-wider">Nem:</span>
          <span class="font-mono text-zinc-200">${humidity}</span>
        </div>

        <div class="flex items-center gap-1.5">
          <span class="text-zinc-500 uppercase tracking-wider">Rüzgar:</span>
          <span class="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white/5 border border-white/10" title="Rüzgar yönü: ${windDeg}° (${windDir})">
            <svg class="w-2.5 h-2.5 text-zinc-200 transition-transform duration-500" style="transform: rotate(${windDeg}deg)" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2l5 18-5-4-5 4 5-18z"/>
            </svg>
          </span>
          <span class="font-mono text-zinc-200">${windSpeed} <span class="text-zinc-400">(${windDir})</span></span>
        </div>

        <div class="hidden sm:flex items-center gap-1.5">
          <span class="text-zinc-500 uppercase tracking-wider">Basınç:</span>
          <span class="font-mono text-zinc-300">${pressure}</span>
        </div>
      </div>

      <div class="flex items-center gap-3">
        ${delayNote}
        <span class="text-[11px] font-mono text-zinc-500">
          Kayıt: ${formatClockTime(latest.date)}
        </span>
      </div>
    </div>
  `;
}
