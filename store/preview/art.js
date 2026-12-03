// Placeholder card pictures for the preview pages: emoji drawn on a card.
// (Store images must not show the game's own card art.)
window.PREVIEW_ART = (() => {
  const cache = new Map();
  function picture(ch, size = 96, bg = '#ffffff', type = 'image/jpeg') {
    const key = `${ch}|${size}|${bg}|${type}`;
    if (cache.has(key)) return cache.get(key);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = bg;
    g.fillRect(0, 0, size, size);
    g.font = `${Math.round(size * 0.64)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(ch, size / 2, size / 2 + size * 0.04);
    const url = c.toDataURL(type, 0.9);
    cache.set(key, url);
    return url;
  }
  // Complementary pairs (pictures that belong together) and identical ones.
  const COMPLEMENT = [['⚽', '🥅'], ['🐝', '🍯'], ['🔑', '🔒'], ['🌧️', '☂️'], ['🐶', '🦴'], ['🍪', '🥛'],
    ['🚗', '⛽'], ['🐟', '🎣'], ['✉️', '📮'], ['🧦', '👟'], ['🍿', '🎬'], ['🎸', '🎤']];
  const hex = (n) => Array.from({ length: 16 }, (_, i) => ((n * 7 + i * 13) % 16).toString(16)).join('');
  return { picture, COMPLEMENT, hex };
})();
