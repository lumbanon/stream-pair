// The store build: runs store/build.mjs into a temporary folder and checks the zip.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { EXT } from './helpers.mjs';

const BUILD = path.resolve(EXT, '..', 'store', 'build.mjs');
const version = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).version;

/** Read every entry of a zip: { name: Buffer }. Checks each CRC on the way. */
function unzip(file) {
  const buf = fs.readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'end of central directory');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(local + 26), lExtraLen = buf.readUInt16LE(local + 28);
    const body = buf.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
    assert.equal(zlib.crc32(data), crc, `CRC of ${name}`);
    out[name] = data;
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function build(args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sph-build-'));
  const out = path.join(dir, 'out');
  const log = execFileSync(process.execPath, [BUILD, '--out', out, ...args], { encoding: 'utf8' });
  const zips = fs.readdirSync(out).filter((f) => f.endsWith('.zip'));
  assert.equal(zips.length, 1, log);
  return { files: unzip(path.join(out, zips[0])), zip: zips[0], cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const text = (files) => Object.entries(files).filter(([n]) => /\.(js|html|css|json)$/.test(n) && !n.startsWith('vendor/'));

for (const variant of [[], ['--no-autoplay']]) {
  const autoplay = variant.length === 0;
  test(`store zip ${autoplay ? 'with' : 'without'} auto-play`, (t) => {
    const { files, zip, cleanup } = build(variant);
    t.after(cleanup);
    assert.equal(zip, `stream-pairs-helper-${version}${autoplay ? '' : '-no-autoplay'}.zip`);
    const names = Object.keys(files);
    assert.ok(names.includes('manifest.json'), 'manifest.json at the top of the zip');
    assert.ok(names.every((n) => !n.includes('\\')), 'forward slashes only');
    assert.ok(!names.some((n) => n.endsWith('.md') || n.startsWith('test/') || n.startsWith('docs/')), 'no docs or tests');
    for (const n of ['popup/popup.html', 'welcome/welcome.html', 'gallery/gallery.html', 'ui/theme.css', 'icons/icon32.png',
      'vendor/tesseract/lang/eng.traineddata.gz']) assert.ok(names.includes(n), n);
    assert.equal(names.includes('src/autoplay.js'), autoplay);

    const manifest = JSON.parse(files['manifest.json']);
    assert.equal(manifest.version, version);
    assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'offscreen']);
    assert.ok(!JSON.stringify(manifest).includes('id.twitch.tv'));
    assert.ok(manifest.description.length <= 132);
    assert.equal(manifest.content_scripts[0].js.includes('src/autoplay.js'), autoplay);

    for (const [name, data] of text(files)) {
      const s = data.toString('utf8');
      for (const bad of ['DEV-ONLY', 'stream-pairs-helper:dev', 'dev:reload', 'devResumeAt']) assert.ok(!s.includes(bad), `${name} contains ${bad}`);
      if (!autoplay) for (const bad of ['apToken', 'Twitch token', 'autoplay.js']) assert.ok(!s.includes(bad), `${name} mentions ${bad}`);
    }
    // The scripts that lost their developer blocks still parse.
    for (const name of ['background.js', 'src/content.js']) {
      const tmp = path.join(os.tmpdir(), `sph-check-${process.pid}-${path.basename(name)}`);
      fs.writeFileSync(tmp, files[name]);
      try { execFileSync(process.execPath, ['--check', tmp]); } finally { fs.rmSync(tmp, { force: true }); }
    }
  });
}

test('the build refuses to empty a folder it did not make', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sph-build-'));
  fs.writeFileSync(path.join(dir, 'important.txt'), 'keep me');
  try {
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--out', dir], { stdio: 'pipe' }));
    assert.equal(fs.readFileSync(path.join(dir, 'important.txt'), 'utf8'), 'keep me');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
