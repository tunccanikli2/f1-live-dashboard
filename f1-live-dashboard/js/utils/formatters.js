import { CONFIG } from '../config.js';

/**
 * Format seconds into F1 lap time string: e.g. 89.704 -> "1:29.704"
 */
export function formatLapTime(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) {
    return '--:--.---';
  }
  const s = Number(seconds);
  if (s <= 0) return '--:--.---';
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  const remStr = rem.toFixed(3).padStart(6, '0');
  return mins > 0 ? `${mins}:${remStr}` : `${rem.toFixed(3)}`;
}

/**
 * Format sector duration: e.g. 18.427 -> "18.427"
 */
export function formatSectorTime(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) {
    return '--.---';
  }
  return Number(seconds).toFixed(3);
}

/**
 * Format gap / interval: e.g. 0 -> "LEADER", 1.301 -> "+1.301", "+1 LAP" -> "+1 LAP"
 */
export function formatGap(gap, isLeader = false) {
  if (isLeader || gap === 0 || gap === '0') return 'LİDER';
  if (gap === null || gap === undefined || gap === '') return '—';
  if (typeof gap === 'string') {
    const upper = gap.trim().toUpperCase();
    if (['DNF', 'DNS', 'DSQ', 'OUT', 'NC', '—'].includes(upper)) return upper;
    return gap.startsWith('+') || gap.startsWith('-') ? gap : `+${gap}`;
  }
  const num = Number(gap);
  if (Number.isNaN(num)) return String(gap);
  return `+${num.toFixed(3)}s`;
}

/**
 * Format ISO timestamp to local HH:MM:SS
 */
export function formatClockTime(isoString) {
  if (!isoString) return '--:--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Format epoch ms or ISO to short HH:MM
 */
export function formatShortHourMinute(input) {
  if (!input) return '--:--';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Format full date + clock time (e.g. "06 Ara 2026 · 16:23:43")
 */
export function formatFullDateTime(isoString) {
  if (!isoString) return '--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--';
  const datePart = d.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

/**
 * Format elapsed duration since race start (e.g. "+00:28:14" or "Start Öncesi -04:12")
 */
export function formatElapsedRaceTime(eventIso, raceStartMs) {
  if (!eventIso || !raceStartMs) return '';
  const diffSec = Math.round((new Date(eventIso).getTime() - raceStartMs) / 1000);
  if (Number.isNaN(diffSec)) return '';

  const abs = Math.abs(diffSec);
  const hrs = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;
  const pad = (n) => String(n).padStart(2, '0');

  if (diffSec < 0) {
    return `Start Öncesi -${pad(mins)}:${pad(secs)}`;
  }
  return hrs > 0
    ? `Yarış +${pad(hrs)}:${pad(mins)}:${pad(secs)}`
    : `Yarış +${pad(mins)}:${pad(secs)}`;
}

/**
 * Reusable empty-state HTML when no live race is currently active
 */
export function renderEmptyStandbyHtml(title, description) {
  return `
    <div class="p-8 sm:p-10 text-center flex flex-col items-center justify-center gap-3">
      <div class="w-11 h-11 rounded-full bg-white/[0.04] border border-white/10 flex items-center justify-center text-zinc-500">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>
        </svg>
      </div>
      <div>
        <div class="text-sm font-bold uppercase tracking-wider text-zinc-200">${escapeHtml(title)}</div>
        <p class="text-xs text-zinc-500 mt-1 max-w-md mx-auto leading-relaxed">${escapeHtml(description)}</p>
      </div>
      <button data-action="enter-replay" class="mt-1 px-4 py-2 rounded-lg bg-f1-red hover:bg-f1-redBright text-white text-xs font-bold uppercase tracking-wider shadow-[0_0_16px_rgba(225,6,0,0.35)] transition inline-flex items-center gap-1.5 cursor-pointer">
        <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
        <span>Eski Yarışları Oynat</span>
      </button>
    </div>
  `;
}

/**
 * Format session date range nicely in Turkish
 */
export function formatSessionDate(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Render Tyre Compound HTML badge + age
 */
export function renderTyreBadge(compound, age = null) {
  const key = (compound || 'UNKNOWN').toUpperCase();
  const info = CONFIG.TYRE_COMPOUNDS[key] || CONFIG.TYRE_COMPOUNDS.UNKNOWN;
  const ageHtml = age !== null && age !== undefined
    ? `<span class="text-[11px] font-mono text-zinc-400 ml-1">${age}T</span>`
    : '';
  return `
    <span class="inline-flex items-center" title="${info.label}${age !== null ? ` (${age} tur)` : ''}">
      <span class="tyre-badge tyre-${key}">${info.code}</span>
      ${ageHtml}
    </span>
  `;
}

/**
 * Render mini-sector blocks from OpenF1 segments array
 */
export function renderMiniSectors(segments, maxBlocks = 8) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return '<span class="text-zinc-600 text-[10px]">—</span>';
  }
  const filtered = segments.filter((v) => v !== null && v !== undefined);
  // Downsample gently if there are too many segments so table stays crisp
  const step = filtered.length > maxBlocks ? filtered.length / maxBlocks : 1;
  const blocks = [];
  const count = Math.min(filtered.length, maxBlocks);
  for (let i = 0; i < count; i++) {
    const code = filtered[Math.floor(i * step)];
    const cls = CONFIG.SEGMENT_COLORS[code] || 'ms-empty';
    blocks.push(`<span class="mini-sector ${cls}"></span>`);
  }
  return `<div class="inline-flex items-center">${blocks.join('')}</div>`;
}

/**
 * Wind direction degrees -> cardinal compass label
 */
export function degreesToCompass(deg) {
  if (deg === null || deg === undefined) return '--';
  const dirs = ['K', 'KD', 'D', 'GD', 'G', 'GB', 'B', 'KB'];
  const idx = Math.round(((Number(deg) % 360) / 45)) % 8;
  return dirs[idx];
}

/**
 * Escape HTML to prevent XSS when injecting API text
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
