// Applies the Theme setting (system / light / dark) to an extension page.
// The last choice is also kept in localStorage so the page opens in the right
// colours straight away, before chrome.storage has answered.
(() => {
  const KEY = 'stream-pairs-helper:theme';
  const apply = (t) => {
    const theme = t === 'light' || t === 'dark' ? t : 'system';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch (e) { /* storage blocked */ }
  };
  try { apply(localStorage.getItem(KEY)); } catch (e) { apply('system'); }
  if (!globalThis.chrome || !chrome.storage) return;
  chrome.storage.local.get('settings').then(({ settings }) => apply(settings && settings.theme), () => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) apply(changes.settings.newValue && changes.settings.newValue.theme);
  });
})();
