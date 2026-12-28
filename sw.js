// Simple shell cache. Bump VERSION whenever app files change so phones pick up the new build.
const VERSION = 'sibp-shell-v1.3.271';
// CDN cache survives app updates (its URLs are pinned to versions); bump only if the pinned versions change.
const CDN_CACHE = 'sibp-cdn-v1';
// v1.3.176 (Hale, speed): pictures from Supabase Storage kept on the phone. Each upload has its own file name, so a saved
// copy never goes stale. Keyed without the signed token (it changes every few hours). Old / unused pictures are removed.
const IMG_CACHE = 'sibp-img-v1';
const IMG_MAX = 300;                                   // newest-used 300 pictures
const IMG_AGE = 21 * 864e5, IMG_AGE_SHORT = 2 * 864e5; // unused for 21 days → removed; statuses / live photos after 2 days
let imgPuts = 0;
function imgKey(url) { const u = new URL(url); return u.origin + u.pathname.replace('/object/sign/', '/object/x/').replace('/object/public/', '/object/x/'); }
function imgAge(key) { return /\/(status-images|live-photos)\//.test(key) ? IMG_AGE_SHORT : IMG_AGE; }
async function stamp(res) { const h = new Headers(res.headers); h.set('x-sibp-at', String(Date.now())); return new Response(await res.blob(), { status: 200, headers: h }); }
async function trimImages() {
  const c = await caches.open(IMG_CACHE); const keys = await c.keys(); const now = Date.now(); const keep = [];
  for (const k of keys) { const r = await c.match(k); const at = +(r && r.headers.get('x-sibp-at')) || 0; if (!r || now - at > imgAge(k.url)) await c.delete(k); else keep.push([at, k]); }
  keep.sort((a, b) => b[0] - a[0]); for (const [, k] of keep.slice(IMG_MAX)) await c.delete(k);
}
async function storageImage(req) {
  const c = await caches.open(IMG_CACHE); const key = imgKey(req.url);
  const hit = await c.match(key);
  if (hit) {
    // touched again → mark as recently used (at most once a day), so pictures still in use are never removed
    if (Date.now() - (+hit.headers.get('x-sibp-at') || 0) > 864e5) hit.clone().blob().then(b => { const h = new Headers(hit.headers); h.set('x-sibp-at', String(Date.now())); return c.put(key, new Response(b, { status: 200, headers: h })); }).catch(() => {});
    return hit;
  }
  try {
    const r = await fetch(new Request(req.url, { mode: 'cors', credentials: 'omit' })); // cors copy: real size on disk (no opaque padding)
    const type = r.headers.get('content-type') || '', len = +r.headers.get('content-length') || 0;
    if (r.ok && type.startsWith('image/') && len < 4e6) {
      const saved = await stamp(r.clone()); c.put(key, saved.clone()).catch(() => {});
      if (++imgPuts % 25 === 0) trimImages().catch(() => {});
      return saved;
    }
    return r;
  } catch { return fetch(req); }
}
// supabase-js 2.118.0 (same URL as js/api.js) and every module it imports — precached so the app can start offline.
const CDN_FILES = ['@supabase/supabase-js@2.118.0', '@supabase/auth-js@2.118.0', '@supabase/functions-js@2.118.0', '@supabase/postgrest-js@2.118.0',
  '@supabase/realtime-js@2.118.0', '@supabase/storage-js@2.118.0', '@supabase/phoenix@0.4.5', 'iceberg-js@0.8.1', 'tslib@2.8.1', '@simplewebauthn/browser@13.1.0', 'qrcode-generator@1.4.4', 'jsqr@1.4.0'] // v1.3.206: jsQR = iPhone ticket scanner
  .map(p => `https://cdn.jsdelivr.net/npm/${p}/+esm`);
const SHELL = ['./','./index.html','./manifest.webmanifest','./logo-sib.png','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png','./avatar-bible.png','./avatar-candle.png','./avatar-church.png','./avatar-cross.png','./avatar-dove.png','./avatar-fish.png','./avatar-gong.png','./avatar-hands-cross.png','./avatar-hornbill.png','./avatar-kinabalu.png','./avatar-praying-hands.png','./avatar-rafflesia.png','./inl-00642457f5.jpg','./inl-2aff89396d.jpg','./inl-650b6f5d6e.jpg','./inl-77c3124ae4.jpg','./inl-9b48c066c6.jpg','./inl-b8036f795a.jpg','./inl-d5ac7572d3.jpg'];

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))), // v1.3.210: skip the phone's 10-min file cache so a new version never saves old files (iPhone got stuck)
    caches.open(CDN_CACHE).then(c => Promise.all(CDN_FILES.map(u => c.match(u).then(hit => hit || c.add(u))))).catch(() => {}), // best effort
  ]).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== CDN_CACHE && k !== IMG_CACHE).map(k => caches.delete(k)))).then(() => trimImages().catch(() => {})).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) {
    // Supabase (API, Auth, Storage, Edge Functions): NEVER cached — always live data.
    // v1.3.176: Storage pictures → saved copy first (videos and partial requests go straight to the network)
    if (url.hostname.endsWith('.supabase.co') && /\/storage\/v1\/object\/(sign|public)\//.test(url.pathname)
      && !req.headers.has('range') && !/\.(mp4|webm|mov|m4v)$/i.test(url.pathname)) { e.respondWith(storageImage(req)); return; }
    if (url.hostname.endsWith('.supabase.co')) return;
    // Pinned CDN files (supabase-js on jsDelivr, SheetJS): versioned URLs never change → cache-first, so the app also starts offline.
    if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'cdn.sheetjs.com') {
      e.respondWith(caches.open(CDN_CACHE).then(async c => (await c.match(req)) || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })));
    }
    return;
  }
  // v1.3.153: only the app page itself comes from the saved copy; PDFs, the APK and other files open normally.
  const isAppPage = /\/(index\.html)?$/.test(url.pathname);
  if (req.mode === 'navigate' && !isAppPage) return;
  if (req.mode === 'navigate') {
    // v1.3.153 (speed): open straight from this version's saved copy; network only when nothing is saved yet.
    // A new release ships a new sw.js, which saves the new page and takes over; the app then reloads at the next tap.
    e.respondWith(caches.open(VERSION).then(async c => (await c.match('./index.html')) || fetch(req).catch(() => caches.match('./index.html'))));
    return;
  }
  // stale-while-revalidate for shell files
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(req);
    const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

// v1.3.176: the app asks for a clean-up once a day
self.addEventListener('message', e => {
  if (e.data === 'trim') e.waitUntil(trimImages().catch(() => {}));
  if (e.data === 'clear-images') e.waitUntil(caches.delete(IMG_CACHE).catch(() => {})); // v1.3.269: sign-out removes saved photos
});

// v1.3.26: phone notifications for new events / announcements (sent by Edge Function push-send).
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Portal SIB Sabah', {
    body: d.body || '', tag: d.tag, icon: './icon-192.png', badge: './icon-192.png', data: { url: d.url || '#/' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  // v1.3.269 (security): only open pages inside the app (a link like //other.site falls back to the app's start page)
  const scope = self.registration.scope, raw = String(e.notification.data?.url || '');
  let target = scope; try { const u = new URL(raw.startsWith('#') ? raw : './' + raw.replace(/^\/+/, ''), scope).href; if (u.startsWith(scope)) target = u; } catch {}
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { c.navigate(target).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
