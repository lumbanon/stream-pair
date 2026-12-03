// Welcome / help page: version number and links into the extension.
(() => {
  const v = chrome.runtime.getManifest().version;
  document.getElementById('version').textContent = v;
  for (const e of document.querySelectorAll('.version')) e.textContent = v;
  for (const id of ['openDb', 'openDb2']) {
    document.getElementById(id).addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  }
  // Opened at #section: open a FAQ entry if the link points into one.
  const target = location.hash && document.querySelector(location.hash);
  if (target && target.tagName === 'DETAILS') target.open = true;
})();
