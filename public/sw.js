/*
 * Happer Progressive Web App (PWA) Service Worker
 * Version: happer-pwa-v1.1.0
 *
 * Rules:
 * - CACHE ONLY static shell assets, fonts, icons, scripts, and stylesheets.
 * - NEVER cache private user data, authentication tokens, messages, WebSockets, or API endpoints (/api/*).
 * - Network-First for HTML navigation requests (fresh updates when online, offline shell fallback).
 * - Stale-While-Revalidate for static resources.
 * - Immediate activation via skipWaiting() and clients.claim().
 */

const CACHE_VERSION = 'happer-pwa-v1.1.0';
const STATIC_CACHE_NAME = `happer-static-${CACHE_VERSION}`;
const DYNAMIC_CACHE_NAME = `happer-dynamic-${CACHE_VERSION}`;

// Pre-cached static application shell assets
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
  '/assets/verified_official_badge.svg',
];

// Domains and endpoints that MUST NEVER be cached
const NEVER_CACHE_PATTERNS = [
  /\/api\//i,
  /\/ws($|\/|\?)/i,
  /\/uploads\//i, // User-uploaded private attachments and media
  /firestore\.googleapis\.com/i,
  /identitytoolkit\.googleapis\.com/i,
  /securetoken\.googleapis\.com/i,
  /firebaseinstallations\.googleapis\.com/i,
  /apis\.google\.com/i,
];

// Helper: Determine if a request should bypass service worker cache completely
function shouldBypassCache(request) {
  // Only GET requests are ever considered for caching
  if (request.method !== 'GET') {
    return true;
  }

  const url = new URL(request.url);

  // Check against never-cache patterns
  for (const pattern of NEVER_CACHE_PATTERNS) {
    if (pattern.test(url.pathname) || pattern.test(url.hostname)) {
      return true;
    }
  }

  // Non-HTTP/HTTPS schemes (e.g. chrome-extension://)
  if (!url.protocol.startsWith('http')) {
    return true;
  }

  // Requests containing authorization headers should bypass cache
  if (request.headers.has('authorization') || request.headers.has('x-session-token')) {
    return true;
  }

  return false;
}

// 1. INSTALL LIFECYCLE: Pre-cache core app shell and activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE_NAME)
      .then(async (cache) => {
        try {
          await cache.addAll(PRECACHE_ASSETS);
        } catch (err) {
          console.warn('[PWA SW] Pre-caching partial assets failed:', err);
        }
      })
      .then(() => {
        // Force the waiting service worker to become active
        return self.skipWaiting();
      })
  );
});

// 2. ACTIVATE LIFECYCLE: Purge obsolete cache versions and claim all open clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((name) => {
            if (name !== STATIC_CACHE_NAME && name !== DYNAMIC_CACHE_NAME) {
              console.log('[PWA SW] Deleting obsolete cache:', name);
              return caches.delete(name);
            }
            return Promise.resolve();
          })
        );
      })
      .then(() => {
        // Take immediate control of all open client tabs without requiring reload
        return self.clients.claim();
      })
  );
});

// 3. FETCH LIFECYCLE: Network-First for Navigation, Stale-While-Revalidate for Static Assets
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Rule 1: Private user data, tokens, APIs, and WebSockets bypass SW completely
  if (shouldBypassCache(request)) {
    return;
  }

  const url = new URL(request.url);

  // Rule 2: HTML Page Navigation (Network-First with offline cached / fallback)
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(async () => {
          // Offline fallback: return cached index.html app shell
          const cached = await caches.match(request);
          if (cached) return cached;
          const shell = await caches.match('/index.html');
          if (shell) return shell;
          const root = await caches.match('/');
          if (root) return root;
          return new Response(
            '<!doctype html><html><head><meta charset="UTF-8"><title>Happer (Offline)</title></head><body style="background:#141413;color:#F2F3F5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;"><h2 style="color:#FCCD31;">Happer is Offline</h2><p>Please check your internet connection.</p></div></body></html>',
            { headers: { 'Content-Type': 'text/html' } }
          );
        })
    );
    return;
  }

  // Rule 3: Static Fonts (Google Fonts, GStatic) -> Cache-First
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(DYNAMIC_CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // Rule 4: Same-origin static assets (JS, CSS, Images, Icons, Audio) -> Stale-While-Revalidate
  const isStaticResource =
    url.origin === self.location.origin &&
    (/\.(js|css|png|jpg|jpeg|svg|gif|webp|woff2?|ico|webmanifest)$/i.test(url.pathname) ||
      url.pathname.startsWith('/assets/'));

  if (isStaticResource) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return networkResponse;
          })
          .catch(() => null);

        // Return cached response immediately if present, otherwise wait for network
        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // Default: pass through to network
});

// 4. MESSAGE EVENT: Allow clients to command skipWaiting on deployment updates
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
