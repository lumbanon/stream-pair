// Draws the extension icons (chrome-extension/icons/icon{16,32,48,128}.png) and the
// Edge Add-ons store logo (store/assets/edge-logo-300x300.png):
// a navy rounded square with two tilted cards, cyan and pink.
//
//   node store/make-icons.mjs
//
// Pure Node, no image libraries: shapes are signed-distance functions, so the
// edges are anti-aliased at every size.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '..', 'chrome-extension', 'icons');

// ------------------------------------------------------------ PNG

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
  return Buffer.concat([len, td, crc]);
}

export function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------ shapes

/** Signed distance to a rounded box centred at 0 with half-size (bx, by). */
function roundBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r, qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/**
 * size: output pixels. pad: transparent margin in pixels (the store wants
 * 16 px around a 96 px icon at 128). tilt: card rotation in degrees.
 */
export function drawIcon(size, { pad = 0, tilt = 8 } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const art = size - 2 * pad;
  const bgTop = hex('#2b2560'), bgBot = hex('#15132e');
  const cards = [
    { cx: 0.335, cy: 0.52, rot: -tilt, top: hex('#5cf0ff'), bot: hex('#00b4e0') },
    { cx: 0.665, cy: 0.48, rot: tilt, top: hex('#ff7cbc'), bot: hex('#e5307f') },
  ];
  const put = (i, c, a) => {
    // "over" compositing onto what is already there
    const da = buf[i + 3] / 255, oa = a + da * (1 - a);
    if (oa <= 0) return;
    for (let k = 0; k < 3; k++) buf[i + k] = Math.round((c[k] * a + buf[i + k] * da * (1 - a)) / oa);
    buf[i + 3] = Math.round(oa * 255);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // unit coordinates of the pixel centre inside the artwork
      const u = (x + 0.5 - pad) / art, v = (y + 0.5 - pad) / art;
      const px = 1 / art; // one pixel in unit coordinates
      const dBg = roundBox(u - 0.5, v - 0.5, 0.5, 0.5, 0.22) / px;
      const aBg = Math.max(0, Math.min(1, 0.5 - dBg));
      if (aBg > 0) put(i, mix(bgTop, bgBot, Math.max(0, Math.min(1, v))), aBg);
      for (const c of cards) {
        const t = (c.rot * Math.PI) / 180;
        const dx = u - c.cx, dy = v - c.cy;
        const rx = dx * Math.cos(t) + dy * Math.sin(t), ry = -dx * Math.sin(t) + dy * Math.cos(t);
        // soft shadow under the card (only visible at larger sizes)
        if (size >= 48) {
          const ds = roundBox(rx - 0.01, ry - 0.025, 0.145, 0.265, 0.06);
          const as = Math.max(0, Math.min(1, 0.5 - ds / 0.03)) * 0.35 * aBg;
          if (as > 0) put(i, [5, 4, 20], as);
        }
        const d = roundBox(rx, ry, 0.145, 0.265, 0.06) / px;
        const a = Math.max(0, Math.min(1, 0.5 - d));
        if (a <= 0) continue;
        const g = Math.max(0, Math.min(1, (ry + 0.265) / 0.53));
        put(i, mix(c.top, c.bot, g), a);
        // a light sheen along the top-left edge of each card
        if (size >= 32) {
          const inner = roundBox(rx, ry, 0.145 - 0.03, 0.265 - 0.03, 0.04) / px;
          const edge = Math.max(0, Math.min(1, 0.5 + inner)) * a * (1 - g) * 0.35;
          if (edge > 0) put(i, [255, 255, 255], edge);
        }
      }
    }
  }
  return buf;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const specs = [
    [16, { pad: 0, tilt: 0 }],
    [32, { pad: 1, tilt: 6 }],
    [48, { pad: 2, tilt: 8 }],
    [128, { pad: 16, tilt: 8 }],
  ];
  for (const [size, opt] of specs) {
    const file = path.join(OUT, `icon${size}.png`);
    fs.writeFileSync(file, png(size, size, drawIcon(size, opt)));
    console.log(`wrote ${path.relative(process.cwd(), file)}`);
  }
  // Store logo for Microsoft Edge Add-ons (300 x 300).
  const logo = path.resolve(here, 'assets', 'edge-logo-300x300.png');
  fs.mkdirSync(path.dirname(logo), { recursive: true });
  fs.writeFileSync(logo, png(300, 300, drawIcon(300, { pad: 20, tilt: 8 })));
  console.log(`wrote ${path.relative(process.cwd(), logo)}`);
}
