(async function () {
  const state = await window.preyoneLauncher.getState();
  const apps = state.apps || {};
  document.getElementById('pos-url').textContent = apps.pos ? apps.pos.url : '';
  document.getElementById('invoice-url').textContent = apps.invoice ? apps.invoice.url : '';
  document.getElementById('remember').checked = !!(state.config && state.config.rememberChoice);

  async function open(appId) {
    const remember = document.getElementById('remember').checked;
    await window.preyoneLauncher.openApp({ appId, remember });
  }

  document.getElementById('open-pos').addEventListener('click', () => open('pos'));
  document.getElementById('open-invoice').addEventListener('click', () => open('invoice'));
  const terms = document.getElementById('terms-link');
  if (terms) terms.addEventListener('click', async (e) => { e.preventDefault(); await window.preyoneLauncher.showTerms(); });

  window.addEventListener('keydown', async (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
      await window.preyoneLauncher.clearChoice();
    }
  });
})();
