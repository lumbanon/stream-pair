// Test helpers: run extension scripts in a sandbox with a fake `chrome` API.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const read = (rel) => fs.readFileSync(path.join(EXT, rel), 'utf8');

/** A fake chrome.* with in-memory storage and recorded calls. */
export function fakeChrome({ id = 'test-extension-id', storage = {}, manifest = {} } = {}) {
  const store = structuredClone(storage);
  const listeners = { message: [], installed: [], storage: [] };
  const calls = { tabsCreate: [], executeScript: [], sendMessage: [] };
  const chrome = {
    runtime: {
      id,
      getManifest: () => manifest,
      getURL: (p) => `chrome-extension://${id}/${p}`,
      onMessage: { addListener: (f) => listeners.message.push(f) },
      onInstalled: { addListener: (f) => listeners.installed.push(f) },
      sendMessage: async (msg) => { calls.sendMessage.push(msg); return undefined; },
      getContexts: async () => [],
      reload: () => {},
    },
    storage: {
      local: {
        get: async (key) => {
          if (key == null) return structuredClone(store);
          const keys = Array.isArray(key) ? key : [key];
          return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
        },
        set: async (obj) => {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: store[k], newValue: structuredClone(v) }; store[k] = structuredClone(v); }
          for (const f of listeners.storage) f(changes, 'local');
        },
      },
      onChanged: { addListener: (f) => listeners.storage.push(f) },
    },
    tabs: {
      query: async () => [],
      create: async (o) => { calls.tabsCreate.push(o); return { id: 99 }; },
      captureVisibleTab: async () => { throw new Error('no screen in tests'); },
    },
    scripting: { executeScript: async (o) => { calls.executeScript.push(o); return []; } },
    offscreen: { createDocument: async () => {} },
  };
  return { chrome, store, listeners, calls };
}

/**
 * Run files (paths relative to chrome-extension/) in one fresh context.
 * `globals` are added to the context; it has no `document`, like a worker,
 * unless one is passed.
 */
export function runScripts(files, globals = {}) {
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortSignal, AbortController,
    TextEncoder, TextDecoder, structuredClone, queueMicrotask, Promise, Date, Math, JSON, ArrayBuffer,
    Uint8Array, Uint8ClampedArray, Float32Array, Float64Array, Int32Array, Map, Set, WeakMap, Error, TypeError,
    btoa, atob,
    ...globals,
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  if (!('importScripts' in globals)) {
    // Workers load their modules with importScripts(): load them into the same context.
    ctx.importScripts = (...rels) => { for (const r of rels) vm.runInContext(read(r), ctx, { filename: r }); };
  }
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}

/** Call a chrome.runtime.onMessage listener the way Chrome does; resolves with its answer or 'no-answer'. */
export function deliver(listener, msg, sender, waitMs = 1000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const keepOpen = listener(msg, sender, finish);
    if (keepOpen !== true) finish('no-answer');
    else setTimeout(() => finish('timeout'), waitMs);
  });
}

/** Ask every listener; the first one that keeps the channel open answers. */
export async function ask(listeners, msg, sender) {
  for (const l of listeners) {
    const r = await deliver(l, msg, sender);
    if (r !== 'no-answer') return r;
  }
  return 'no-answer';
}

/** A valid fingerprint side, as content scripts store it. */
export function side(seed = 1, thumb = true) {
  const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
  return {
    dhash: hex(seed * 2654435761) + hex(seed * 40503),
    dhashv: hex(seed * 97) + hex(seed * 31),
    phash: hex(seed * 7919) + hex(seed * 104729),
    hist: Array.from({ length: 64 }, (_, i) => ((i * seed) % 7) / 100),
    tiny: Array.from({ length: 768 }, (_, i) => (i * seed) % 256),
    thumb: thumb ? 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==' : null,
  };
}

/** A copy made of this realm's objects (sandbox arrays fail strict deep-equality). */
export const plain = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
