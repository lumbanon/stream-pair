// Static checks of the extension folder: manifest, pages, icons, store rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EXT, read, runScripts } from './helpers.mjs';

const manifest = JSON.parse(read('manifest.json'));

function files(dir = EXT, rel = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return ['vendor', 'test', 'node_modules'].includes(r) ? [] : files(path.join(dir, e.name), r);
    return [r];
  });
}
const own = files();
const pages = own.filter((f) => f.endsWith('.html'));
const scripts = own.filter((f) => f.endsWith('.js'));

test('manifest: MV3, semantic version, short description, a CHANGELOG entry', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.description.length <= 132, `${manifest.description.length} characters`);
  assert.match(read('CHANGELOG.md'), new RegExp(`^## \\[${manifest.version.replace(/\./g, '\\.')}\\]`, 'm'));
});

test('manifest: only the permissions the extension needs', () => {
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'offscreen']);
  assert.ok(!manifest.optional_permissions && !manifest.optional_host_permissions);
  assert.ok(!manifest.externally_connectable, 'web pages cannot message the extension');
  assert.ok(!manifest.web_accessible_resources, 'no extension files are exposed to web pages');
  for (const h of manifest.host_permissions) assert.match(h, /^https:\/\/(\*\.)?(twitch\.tv|youtube\.com|kick\.com|streampairs\.com)\/\*$/);
  assert.deepEqual(manifest.content_scripts[0].matches.slice().sort(), manifest.host_permissions.slice().sort());
});

test('manifest: no remote code, no eval', () => {
  assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'");
  for (const f of scripts) {
    const s = read(f);
    assert.ok(!/\beval\s*\(|new Function\s*\(/.test(s), `${f} uses eval`);
    assert.ok(!/importScripts\(\s*['"]https?:/.test(s), `${f} imports remote code`);
  }
  for (const p of pages) {
    const s = read(p);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(s), `${p} has an inline script (blocked by the CSP)`);
    assert.ok(!/<script[^>]*src="https?:/.test(s), `${p} loads a remote script`);
    assert.ok(!/\son[a-z]+="/.test(s), `${p} has an inline event handler`);
  }
});

test('the content-script list used for re-injection matches the manifest', () => {
  const ctx = runScripts(['src/settings.js'], { chrome: {} });
  assert.deepEqual([...ctx.SP.CONTENT_FILES], manifest.content_scripts[0].js);
});

test('icons exist in every declared size', () => {
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, rel] of Object.entries(icons)) {
      const png = fs.readFileSync(path.join(EXT, rel));
      assert.equal(png.toString('ascii', 1, 4), 'PNG', rel);
      assert.equal(png.readUInt32BE(16), Number(size), `${rel} width`);
      assert.equal(png.readUInt32BE(20), Number(size), `${rel} height`);
    }
  }
  assert.ok(manifest.icons['16'] && manifest.icons['32'] && manifest.icons['48'] && manifest.icons['128']);
});

test('pages load only files that exist', () => {
  for (const p of pages) {
    for (const m of read(p).matchAll(/\b(?:src|href)="([^"#:]+)"/g)) {
      assert.ok(fs.existsSync(path.join(EXT, path.dirname(p), m[1])), `${p} -> ${m[1]}`);
    }
  }
  for (const rel of [manifest.background.service_worker, manifest.action.default_popup, manifest.options_page, 'welcome/welcome.html']) {
    assert.ok(fs.existsSync(path.join(EXT, rel)), rel);
  }
});

test('every element id the scripts look up exists in their page', () => {
  const pairs = [
    ['popup/popup.html', ['popup/popup.js', 'src/autoplay.js']],
    ['gallery/gallery.html', ['gallery/gallery.js']],
    ['welcome/welcome.html', ['welcome/welcome.js']],
  ];
  for (const [page, js] of pairs) {
    const html = read(page);
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const f of js) {
      let src = read(f);
      // autoplay.js: only its popup part runs on this page
      if (f === 'src/autoplay.js') src = src.slice(src.indexOf('if (isPopup)'), src.indexOf('if (!isContent) return;'));
      const used = [...src.matchAll(/(?:\$|getElementById)\('([A-Za-z][\w-]*)'\)/g)].map((m) => m[1]);
      for (const id of used) assert.ok(ids.has(id), `${f} uses #${id}, missing in ${page}`);
      // ids built from a list, as in bindSettings(): ['a', 'b'].forEach(... $(k) ...)
      for (const list of src.matchAll(/const (?:checks|nums|selects|ranges) = \[([^\]]+)\]/g)) {
        for (const m of list[1].matchAll(/'(\w+)'/g)) assert.ok(ids.has(m[1]), `${f} setting #${m[1]} missing in ${page}`);
      }
    }
  }
});

test('every setting in the popup has a default', () => {
  const ctx = runScripts(['src/settings.js'], { chrome: {} });
  const src = read('popup/popup.js');
  for (const list of src.matchAll(/const (?:checks|nums|selects|ranges) = \[([^\]]+)\]/g)) {
    for (const m of list[1].matchAll(/'(\w+)'/g)) assert.ok(m[1] in ctx.SP.DEFAULT_SETTINGS, m[1]);
  }
});

test('pages declare a language and a title; images have alt text', () => {
  for (const p of pages.filter((f) => f !== 'offscreen.html')) {
    const s = read(p);
    assert.match(s, /<html lang="en">/, p);
    assert.match(s, /<title>[^<]+<\/title>/, p);
    for (const img of s.matchAll(/<img\b[^>]*>/g)) assert.match(img[0], /\balt="/, `${p}: ${img[0]}`);
  }
});
