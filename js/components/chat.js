import { state, subscribe } from '../state.js';
import { resolveTeamColor } from '../config.js';
import { formatClockTime, escapeHtml } from '../utils/formatters.js';
import {
  isFirebaseConfigured,
  subscribeToChatRoom,
  sendFirestoreMessage,
} from '../api/firebase.js';

/**
 * Real-time Race Chat Component powered by Firebase Firestore
 * - Supports Global Room ('general') + Team Garage Room when Team Mode is active
 * - Displays user's chosen nickname + live Team Color badge
 * - Falls back smoothly to local preview mode until firebaseConfig keys are pasted
 */
const NICK_STORAGE_KEY = 'f1canli_chat_nickname';
const LOCAL_PREVIEW_KEY = 'f1canli_chat_local_preview_v1';
const COOLDOWN_MS = 2500;

let unsubscribeRoom = null;
let currentRoom = 'general';
let lastSentAt = 0;
let messages = [];

function getStoredNickname() {
  try {
    return localStorage.getItem(NICK_STORAGE_KEY) || '';
  } catch (_) {
    return '';
  }
}

function saveNickname(name) {
  try {
    localStorage.setItem(NICK_STORAGE_KEY, name);
  } catch (_) {}
}

function loadLocalPreviewMessages(room) {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_PREVIEW_KEY) || '[]');
    if (!Array.isArray(all)) return [];
    return all.filter((m) => (m.room || 'general') === room).slice(-80);
  } catch (_) {
    return [];
  }
}

function appendLocalPreviewMessage(msg) {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_PREVIEW_KEY) || '[]');
    const next = Array.isArray(all) ? [...all, msg].slice(-160) : [msg];
    localStorage.setItem(LOCAL_PREVIEW_KEY, JSON.stringify(next));
  } catch (_) {}
}

function getTeamRoomId() {
  if (!state.selectedTeam || state.selectedTeam === 'ALL') return null;
  return `team:${state.selectedTeam.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

export function initChatEvents() {
  const nickInput = document.getElementById('chat-nickname-input');
  const form = document.getElementById('chat-form');
  const msgInput = document.getElementById('chat-message-input');
  const charCount = document.getElementById('chat-char-count');
  const generalRoomBtn = document.getElementById('chat-room-general');
  const teamRoomBtn = document.getElementById('chat-room-team');

  if (nickInput) {
    nickInput.value = getStoredNickname();
    nickInput.addEventListener('change', (e) => {
      const cleaned = e.target.value.trim().slice(0, 24);
      e.target.value = cleaned;
      saveNickname(cleaned);
    });
  }

  msgInput?.addEventListener('input', () => {
    if (charCount) {
      charCount.textContent = `${msgInput.value.length}/280`;
    }
  });

  generalRoomBtn?.addEventListener('click', () => {
    switchChatRoom('general');
  });

  teamRoomBtn?.addEventListener('click', () => {
    const teamRoom = getTeamRoomId();
    if (teamRoom) switchChatRoom(teamRoom);
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await handleSendMessage();
  });

  subscribe('team:changed', () => {
    updateChatRoomTabs();
    if (currentRoom !== 'general') {
      const nextTeamRoom = getTeamRoomId();
      switchChatRoom(nextTeamRoom || 'general');
    }
  });

  subscribe('tab:changed', (tab) => {
    if (tab === 'chat') {
      connectActiveChatRoom();
      scrollChatToBottom();
    }
  });

  updateChatRoomTabs();
  updateFirebaseBanner();
}

function updateFirebaseBanner() {
  const banner = document.getElementById('chat-firebase-setup-banner');
  const statusPill = document.getElementById('chat-connection-status');

  if (isFirebaseConfigured()) {
    banner?.classList.add('hidden');
    if (statusPill) {
      statusPill.className = 'inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-400';
      statusPill.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>Firebase Canlı';
    }
  } else {
    banner?.classList.remove('hidden');
    if (statusPill) {
      statusPill.className = 'inline-flex items-center gap-1.5 text-[11px] font-mono text-amber-300';
      statusPill.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-400"></span>Önizleme (Firebase Bekleniyor)';
    }
  }
}

function updateChatRoomTabs() {
  const generalBtn = document.getElementById('chat-room-general');
  const teamBtn = document.getElementById('chat-room-team');
  const teamRoom = getTeamRoomId();

  if (teamBtn) {
    if (teamRoom) {
      teamBtn.classList.remove('hidden');
      teamBtn.textContent = `${state.selectedTeam} Odası`;
    } else {
      teamBtn.classList.add('hidden');
    }
  }

  generalBtn?.classList.toggle('active', currentRoom === 'general');
  teamBtn?.classList.toggle('active', currentRoom !== 'general');
}

function switchChatRoom(roomId) {
  if (currentRoom === roomId && unsubscribeRoom) return;
  currentRoom = roomId;
  updateChatRoomTabs();
  connectActiveChatRoom();
}

export async function connectActiveChatRoom() {
  if (typeof unsubscribeRoom === 'function') {
    unsubscribeRoom();
    unsubscribeRoom = null;
  }

  updateFirebaseBanner();

  if (!isFirebaseConfigured()) {
    messages = loadLocalPreviewMessages(currentRoom);
    renderChatMessages();
    return;
  }

  try {
    unsubscribeRoom = await subscribeToChatRoom(
      currentRoom,
      (incoming) => {
        messages = incoming;
        renderChatMessages();
      },
      (err) => {
        showChatError(`Firebase bağlantı hatası: ${err.message}`);
      }
    );
  } catch (err) {
    showChatError(`Sohbet başlatılamadı: ${err.message}`);
  }
}

async function handleSendMessage() {
  const nickInput = document.getElementById('chat-nickname-input');
  const msgInput = document.getElementById('chat-message-input');
  const charCount = document.getElementById('chat-char-count');
  const sendBtn = document.getElementById('chat-send-btn');

  const nickname = (nickInput?.value || '').trim().slice(0, 24);
  const text = (msgInput?.value || '').trim().slice(0, 280);

  if (!nickname) {
    showChatError('Mesaj göndermek için önce bir takma ad gir.');
    nickInput?.focus();
    return;
  }
  if (!text) return;

  const now = Date.now();
  if (now - lastSentAt < COOLDOWN_MS) {
    const waitSec = Math.ceil((COOLDOWN_MS - (now - lastSentAt)) / 1000);
    showChatError(`Spam koruması: ${waitSec} saniye bekle.`);
    return;
  }

  saveNickname(nickname);
  hideChatError();
  lastSentAt = now;

  if (sendBtn) sendBtn.disabled = true;

  try {
    if (isFirebaseConfigured()) {
      await sendFirestoreMessage({
        room: currentRoom,
        nickname,
        team: state.selectedTeam || 'ALL',
        text,
      });
    } else {
      const localMsg = {
        id: `local-${now}`,
        room: currentRoom,
        nickname,
        team: state.selectedTeam || 'ALL',
        text,
        createdAtMs: now,
      };
      appendLocalPreviewMessage(localMsg);
      messages = loadLocalPreviewMessages(currentRoom);
      renderChatMessages();
    }

    if (msgInput) msgInput.value = '';
    if (charCount) charCount.textContent = '0/280';
  } catch (err) {
    showChatError(`Mesaj gönderilemedi: ${err.message}`);
  } finally {
    if (sendBtn) sendBtn.disabled = false;
    msgInput?.focus();
  }
}

function renderChatMessages() {
  const container = document.getElementById('chat-messages-list');
  const navCount = document.getElementById('nav-chat-count');
  if (navCount) navCount.textContent = String(messages.length);
  if (!container) return;

  if (messages.length === 0) {
    container.innerHTML = `
      <div class="h-full flex flex-col items-center justify-center text-center p-8 text-zinc-500 gap-2">
        <div class="text-sm font-semibold text-zinc-300">Henüz mesaj yok</div>
        <p class="text-xs max-w-sm">İlk mesajı yazarak yarış sohbetini başlatabilirsin.</p>
      </div>
    `;
    return;
  }

  const myNick = getStoredNickname().toLowerCase();

  container.innerHTML = messages
    .map((m) => {
      const isMine = myNick && (m.nickname || '').toLowerCase() === myNick;
      const hasTeam = m.team && m.team !== 'ALL';
      const teamColor = hasTeam ? resolveTeamColor(m.team) : '#E10600';
      const timeStr = m.createdAtMs ? formatClockTime(new Date(m.createdAtMs).toISOString()) : '';

      return `
        <div class="flex ${isMine ? 'justify-end' : 'justify-start'}">
          <div class="max-w-[85%] sm:max-w-[72%] rounded-xl px-3.5 py-2.5 border ${
            isMine
              ? 'bg-white/[0.07] border-white/15'
              : 'bg-[#0C0C13] border-white/[0.07]'
          } relative overflow-hidden">
            <div class="absolute left-0 top-0 bottom-0 w-[3px]" style="background:${teamColor}"></div>
            <div class="pl-1.5">
              <div class="flex flex-wrap items-center gap-2 mb-1">
                <span class="text-xs font-bold text-white">${escapeHtml(m.nickname || 'Misafir')}</span>
                ${
                  hasTeam
                    ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded" style="background:${teamColor}26; color:${teamColor}; border: 1px solid ${teamColor}55">${escapeHtml(m.team)}</span>`
                    : ''
                }
                <span class="text-[10px] font-mono text-zinc-500 ml-auto">${escapeHtml(timeStr)}</span>
              </div>
              <p class="text-sm text-zinc-100 leading-relaxed break-words">${escapeHtml(m.text)}</p>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  scrollChatToBottom();
}

function scrollChatToBottom() {
  const container = document.getElementById('chat-messages-list');
  if (container) {
    container.scrollTop = container.scrollHeight;
  }
}

function showChatError(msg) {
  const el = document.getElementById('chat-error-msg');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
}

function hideChatError() {
  document.getElementById('chat-error-msg')?.classList.add('hidden');
}
