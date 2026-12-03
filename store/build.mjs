// Builds the Chrome Web Store package from chrome-extension/.
//
//   node store/build.mjs                  with auto-play (the version to publish)
//   node store/build.mjs --no-autoplay    without auto-play
//   node store/build.mjs --out <dir>      build into <dir> instead of store/dist
//
// Output (store/dist/, not committed):
//   package/                          the store version, unzipped: load it with
//                                     "Load unpacked" to try it before uploading
//   stream-pairs-helper-<version>.zip upload this to the Chrome Web Store
//                                     (…-no-autoplay.zip with --no-autoplay)
//
// Every build leaves out what only developers need: the blocks marked
// DEV-ONLY:BEGIN / DEV-ONLY:END (the developer bridge), Markdown files, docs/
// and test/.
//
// --no-autoplay also leaves out src/autoplay.js and every hook marked
// AUTOPLAY-TEST, so that version never posts to chat and never asks for a
// Twitch token. The build stops with an error if any of those hooks cannot be
// found, so auto-play can't slip into it unnoticed after a code change.
//
// Before it zips, the build checks the package: every referenced file exists,
// the permissions are the expected ones, every script parses, no developer code
// or secret is left in, and chrome-extension/CHANGELOG.md has an entry for the
// version in the manifest.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, '..', 'chrome-extension');
const outAt = process.argv.indexOf('--out');
const OUT = outAt > 0 ? path.resolve(process.argv[outAt + 1] || '') : path.join(here, 'dist');
const STAGE = path.join(OUT, 'package');

const WITH_AUTOPLAY = !process.argv.includes('--no-autoplay');
// The store summary (manifest "description") of the version without auto-play.
// With auto-play, the description in chrome-extension/manifest.json is used.
const NO_AUTOPLAY_DESCRIPTION = 'Memory aid for Stream Pairs: remembers revealed cards and lists the pairs ready to type. Runs locally on your computer.';
const LEAVE_OUT = new Set(['docs', 'test', ...(WITH_AUTOPLAY ? [] : ['src/autoplay.js'])]);
const leaveOut = (rel) => LEAVE_OUT.has(rel) || rel.endsWith('.md');

// What the extension may ask for. Anything else is a mistake until this list is
// changed on purpose (and the store's permission justifications with it).
const PERMISSIONS = ['activeTab', 'scripting', 'storage', 'offscreen'];
const HOSTS = [
  'https://*.twitch.tv/*', 'https://*.youtube.com/*', 'https://kick.com/*', 'https://*.kick.com/*',
  'https://streampairs.com/*', 'https://*.streampairs.com/*',
];

function fail(msg) { console.error(`build failed: ${msg}`); process.exit(1); }

// ------------------------------------------------------------ copy

function copyTree(from, to, rel = '') {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (leaveOut(r)) continue;
    const a = path.join(from, ent.name), b = path.join(to, ent.name);
    if (ent.isDirectory()) copyTree(a, b, r);
    else if (ent.isFile()) fs.copyFileSync(a, b);
  }
}

// OUT is emptied first: only ever a folder this script made (or a new one).
if (fs.existsSync(OUT)) {
  const own = fs.readdirSync(OUT).every((f) => f === 'package' || /^stream-pairs-helper-.*\.zip$/.test(f));
  if (!own) fail(`${OUT} has other files in it; choose an empty folder for --out`);
}
fs.rmSync(OUT, { recursive: true, force: true });
copyTree(SRC, STAGE);

const manifestVersion = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8')).version;
const changelogFile = path.join(SRC, 'CHANGELOG.md');
const changelog = fs.existsSync(changelogFile) ? fs.readFileSync(changelogFile, 'utf8') : '';
// A heading "## [1.2.3]" (or "## 1.2.3") for this exact version.
const hasEntry = changelog.split(/\r?\n/).some((line) => {
  const h = line.trim();
  return h.startsWith(`## [${manifestVersion}]`) || h === `## ${manifestVersion}` || h.startsWith(`## ${manifestVersion} `);
});
if (!hasEntry) {
  fail(`chrome-extension/CHANGELOG.md has no "## ${manifestVersion}" entry for the version in manifest.json`);
}

// ------------------------------------------------------------ remove auto-play

function edit(rel, fn) {
  const file = path.join(STAGE, rel);
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  if (after === before) fail(`${rel}: nothing to remove (did the AUTOPLAY-TEST hooks change?)`);
  fs.writeFileSync(file, after);
}

/** Remove what `re` matches; it must match at least once. */
function cut(rel, re) {
  edit(rel, (s) => {
    if (!re.test(s)) fail(`${rel}: ${re} not found`);
    return s.replace(re, '');
  });
}

// ------------------------------------------------------------ remove developer code

const DEV_BLOCK = /^[ \t]*\/\/ DEV-ONLY:BEGIN[\s\S]*?\/\/ DEV-ONLY:END[ \t]*\r?\n/gm;
for (const rel of ['background.js', 'src/content.js']) cut(rel, DEV_BLOCK);

const manifest = JSON.parse(fs.readFileSync(path.join(STAGE, 'manifest.json'), 'utf8'));
if (!WITH_AUTOPLAY) {
  for (const cs of manifest.content_scripts) cs.js = cs.js.filter((f) => f !== 'src/autoplay.js');
  manifest.host_permissions = manifest.host_permissions.filter((h) => !h.includes('id.twitch.tv'));
  manifest.description = NO_AUTOPLAY_DESCRIPTION;
  fs.writeFileSync(path.join(STAGE, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  cut('background.js', /^.*AUTOPLAY-TEST.*\r?\n/gm);
  cut('src/settings.js', /'src\/autoplay\.js'\s*\/\*\s*AUTOPLAY-TEST\s*\*\/,\s*/g);
  cut('popup/popup.html', /^[ \t]*<!-- AUTOPLAY-TEST: remove this section[\s\S]*?<\/section>[ \t]*\r?\n(\s*\r?\n)?/m);
  cut('popup/popup.html', /^.*<!-- AUTOPLAY-TEST -->.*\r?\n/gm);
  cut('popup/popup.css', /\/\* AUTOPLAY-TEST:BEGIN \*\/[\s\S]*?\/\* AUTOPLAY-TEST:END \*\/\r?\n/g);
  cut('welcome/welcome.html', /[ \t]*<!-- AUTOPLAY-TEST:BEGIN -->[\s\S]*?<!-- AUTOPLAY-TEST:END -->(\r?\n)?/g);
  // src/content.js keeps its auto-play hooks: each one checks for SP.autoplay
  // first, and without src/autoplay.js that never exists, so they do nothing.
}
if (manifest.description.length > 132) fail(`description is ${manifest.description.length} characters, the store allows 132`);

// ------------------------------------------------------------ checks

const exists = (rel) => fs.existsSync(path.join(STAGE, rel));
const referenced = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_page,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  ...manifest.content_scripts.flatMap((cs) => cs.js),
];
// The list the popup and the worker use to inject the helper into open tabs.
const settings = fs.readFileSync(path.join(STAGE, 'src/settings.js'), 'utf8');
const list = /CONTENT_FILES\s*=\s*\[([\s\S]*?)\]/.exec(settings);
if (!list) fail('src/settings.js: CONTENT_FILES not found');
const contentFiles = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
for (const f of [...referenced, ...contentFiles]) if (!exists(f)) fail(`missing file: ${f}`);
if (contentFiles.join() !== manifest.content_scripts[0].js.join()) {
  fail('src/settings.js CONTENT_FILES differs from the content scripts in manifest.json');
}
const extra = (list, allowed) => list.filter((p) => !allowed.includes(p));
if (extra(manifest.permissions || [], PERMISSIONS).length) fail(`unexpected permissions: ${extra(manifest.permissions, PERMISSIONS)}`);
if (extra(manifest.host_permissions || [], HOSTS).length) fail(`unexpected host permissions: ${extra(manifest.host_permissions, HOSTS)}`);
if (manifest.optional_permissions || manifest.optional_host_permissions || manifest.externally_connectable) {
  fail('optional permissions or externally_connectable were added: update store/build.mjs and the store listing');
}

// Pages: every local script, stylesheet and image they load must be in the package.
function textFiles(dir, rel = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) return r === 'vendor' ? [] : textFiles(path.join(dir, ent.name), r);
    return /\.(js|html|css|json)$/.test(r) ? [r] : [];
  });
}
const ownFiles = textFiles(STAGE);
for (const rel of ownFiles.filter((r) => r.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(STAGE, rel), 'utf8');
  for (const m of html.matchAll(/\b(?:src|href)="([^"#:]+)"/g)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
    if (!exists(target)) fail(`${rel} loads ${m[1]}, which is not in the package`);
  }
}

for (const rel of ownFiles) {
  const s = fs.readFileSync(path.join(STAGE, rel), 'utf8');
  // Developer code is gone from every build.
  for (const bad of ['DEV-ONLY', 'stream-pairs-helper:dev', 'dev:reload']) if (s.includes(bad)) fail(`${rel} still contains ${bad}`);
  // No credentials: Twitch tokens are 30 lowercase letters and digits.
  if (/oauth:[a-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{20,}|['"`][a-z0-9]{30}['"`]/.test(s)) fail(`${rel} looks like it contains a token`);
  if (!WITH_AUTOPLAY) {
    for (const bad of ['autoplay.js', 'id.twitch.tv', 'apToken', 'Twitch token', 'AUTOPLAY-TEST:BEGIN']) {
      if (s.includes(bad)) fail(`${rel} still mentions ${bad}`);
    }
  }
}

// Microsoft Edge Add-ons refuses a package that contains a compressed file.
for (const rel of allFiles(STAGE)) {
  const head = Buffer.alloc(4);
  const fd = fs.openSync(path.join(STAGE, rel), 'r');
  fs.readSync(fd, head, 0, 4, 0);
  fs.closeSync(fd);
  const gzip = head[0] === 0x1f && head[1] === 0x8b, zip = head.readUInt32LE(0) === 0x04034b50;
  if (/.(gz|zip|tgz|br|7z|rar|crx|xpi)$/i.test(rel) || gzip || zip) fail(`${rel} is a compressed file: Edge Add-ons refuses those`);
}

// Every script of our own must still parse.
function jsFiles(dir, rel = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) return r === 'vendor' ? [] : jsFiles(path.join(dir, ent.name), r);
    return r.endsWith('.js') ? [r] : [];
  });
}
for (const rel of jsFiles(STAGE)) {
  try { execFileSync(process.execPath, ['--check', path.join(STAGE, rel)], { stdio: 'pipe' }); } catch (e) {
    fail(`${rel} does not parse:\n${String(e.stderr || e.message)}`);
  }
}

// ------------------------------------------------------------ zip

function allFiles(dir, rel = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    return ent.isDirectory() ? allFiles(path.join(dir, ent.name), r) : [r];
  }).sort();
}

/** A plain zip (deflate), paths with forward slashes, manifest.json at the top. */
function zip(dir, file) {
  const parts = [], central = [];
  let offset = 0;
  const TIME = 0, DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // fixed date: the same files give the same zip
  for (const rel of allFiles(dir)) {
    const data = fs.readFileSync(path.join(dir, rel));
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const [method, body] = packed.length < data.length ? [8, packed] : [0, data];
    const name = Buffer.from(rel, 'utf8');
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8); local.writeUInt16LE(TIME, 10); local.writeUInt16LE(DATE, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(method, 10); cen.writeUInt16LE(TIME, 12); cen.writeUInt16LE(DATE, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    parts.push(local, name, body);
    central.push(cen, name);
    offset += local.length + name.length + body.length;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...parts, ...central, end]));
  return central.length / 2;
}

const zipFile = path.join(OUT, `stream-pairs-helper-${manifest.version}${WITH_AUTOPLAY ? '' : '-no-autoplay'}.zip`);
const count = zip(STAGE, zipFile);
const mb = (fs.statSync(zipFile).size / 1048576).toFixed(1);
console.log(`Stream Pairs Helper ${manifest.version} (store version, ${WITH_AUTOPLAY ? 'with' : 'no'} auto-play)`);
console.log(`  ${count} files, ${mb} MB: ${path.relative(process.cwd(), zipFile)}`);
console.log(`  unzipped copy to try with "Load unpacked": ${path.relative(process.cwd(), STAGE)}`);
