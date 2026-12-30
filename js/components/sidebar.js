import { state, emit } from '../state.js';

/**
 * Manages left sidebar navigation, red glow active indicator, and mobile drawer
 */
export function initSidebar() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const openBtn = document.getElementById('sidebar-open-btn');
  const closeBtn = document.getElementById('sidebar-close-btn');
  const navButtons = document.querySelectorAll('#sidebar-nav .nav-item');

  function openMobileDrawer() {
    sidebar?.classList.remove('-translate-x-full');
    backdrop?.classList.remove('hidden');
  }

  function closeMobileDrawer() {
    sidebar?.classList.add('-translate-x-full');
    backdrop?.classList.add('hidden');
  }

  openBtn?.addEventListener('click', openMobileDrawer);
  closeBtn?.addEventListener('click', closeMobileDrawer);
  backdrop?.addEventListener('click', closeMobileDrawer);

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      if (targetTab) {
        switchTab(targetTab);
        closeMobileDrawer();
      }
    });
  });

  // Inline shortcut buttons inside dashboard cards (e.g. "Tam Tablo ->")
  document.addEventListener('click', (e) => {
    const gotoBtn = e.target.closest('[data-goto-tab]');
    if (gotoBtn) {
      switchTab(gotoBtn.dataset.gotoTab);
    }
  });
}

export function switchTab(tabId) {
  if (!tabId) return;
  state.activeTab = tabId;

  // Toggle active glow state on sidebar items
  document.querySelectorAll('#sidebar-nav .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });

  // Toggle visible tab panel
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `tab-${tabId}`);
  });

  window.scrollTo({ top: 0, behavior: 'instant' });
  emit('tab:changed', tabId);
}
