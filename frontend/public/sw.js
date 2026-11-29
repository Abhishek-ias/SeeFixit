// SeeFixit Service Worker v1.0 – Day 107: PWA Offline Shell & Background Sync
// Cache strategy:
//   • App Shell (HTML/CSS/JS) → Cache-First
//   • API reads          → Network-First with 5s timeout, fallback to stale cache
//   • API mutations      → Network-only, queue on failure via Background Sync

const SW_VERSION = 'seefixit-sw-v2';
const SHELL_CACHE = `${SW_VERSION}-shell`;
const API_CACHE   = `${SW_VERSION}-api`;
const SYNC_TAG    = 'seefixit-report-sync';

// App shell assets to precache on install
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// ─── INSTALL ────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => {
      return cache.addAll(SHELL_ASSETS);
    }).then(() => {
      return self.skipWaiting();
    })
  );
});

// ─── ACTIVATE ───────────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== API_CACHE)
          .map((key) => caches.delete(key))
      );
    }).then(() => {
      return self.clients.claim();
    })
  );
});

// ─── FETCH INTERCEPTOR ──────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET mutations (POST/PATCH/DELETE) – these go to Background Sync queue
  // We only handle them in the sync event
  if (request.method !== 'GET') return;

  // Never cache Vite dev-server / HMR / source module requests
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.includes('node_modules/.vite') ||
    url.searchParams.has('t')
  ) {
    return;
  }

  // API read requests → Network-first with 5-second timeout, then stale cache
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstWithTimeout(request, 5000));
    return;
  }

  // App shell & static assets → Cache-first, fallback to network, then /index.html
  event.respondWith(cacheFirstWithShellFallback(request));
});

// Network-first with configurable timeout, falls back to cache
async function networkFirstWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const networkResponse = await fetch(request, { signal: controller.signal });
    clearTimeout(timer);

    if (networkResponse.ok) {
      const cache = await caches.open(API_CACHE);
      cache.put(request, networkResponse.clone());
    }

    return networkResponse;
  } catch {
    clearTimeout(timer);
    const cached = await caches.match(request);
    if (cached) return cached;

    // Return a structured JSON error when fully offline
    return new Response(
      JSON.stringify({
        success: false,
        message: 'You are offline. This data may be outdated.',
        offline: true,
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}

// Cache-first; network fallback; SPA shell fallback for navigation requests
async function cacheFirstWithShellFallback(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    // For navigation requests (page reloads), return the app shell HTML
    if (request.mode === 'navigate') {
      const shell = await caches.match('/index.html');
      if (shell) return shell;
    }
    return new Response('Offline', { status: 503 });
  }
}

// ─── BACKGROUND SYNC – OFFLINE REPORT QUEUE ─────────────────────────────────
self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(flushOfflineReportQueue());
  }
});

async function flushOfflineReportQueue() {
  const db = await openIdb();
  const reports = await getAllQueuedReports(db);

  for (const report of reports) {
    try {
      const formData = new FormData();
      formData.append('title',       report.title);
      formData.append('description', report.description);
      formData.append('category',    report.category);
      formData.append('latitude',    String(report.latitude));
      formData.append('longitude',   String(report.longitude));

      if (report.imageBase64 && report.imageMimeType) {
        const blob = base64ToBlob(report.imageBase64, report.imageMimeType);
        formData.append('image', blob, report.imageFilename || 'offline_photo.jpg');
      }

      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { Authorization: `Bearer ${report.token}` },
        credentials: 'include',
        body: formData,
      });

      if (response.ok) {
        await deleteQueuedReport(db, report.id);
        // Notify open tabs about successful sync
        const clients = await self.clients.matchAll({ type: 'window' });
        clients.forEach((client) => {
          client.postMessage({
            type: 'REPORT_SYNCED',
            reportId: report.id,
            title: report.title,
          });
        });
      }
    } catch {
      // Keep report in queue for next sync attempt
    }
  }
}

// ─── PUSH NOTIFICATIONS ─────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = { title: 'SeeFixit Update', body: event.data.text() };
  }

  const title   = data.title   || 'SeeFixit Municipal Alert';
  const options = {
    body:    data.body    || 'A civic issue in your area has been updated.',
    icon:    data.icon    || '/icons/icon-192.png',
    badge:   data.badge   || '/icons/icon-96.png',
    tag:     data.tag     || 'seefixit-notification',
    data:    data.data    || { url: '/' },
    vibrate: [200, 100, 200],
    actions: data.actions || [
      { action: 'view', title: '🔍 View Issue', icon: '/icons/icon-96.png' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') return;

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((c) => c.url.includes(self.location.origin));
      if (existing) {
        existing.focus();
        existing.navigate(targetUrl);
      } else {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// ─── SW → CLIENT MESSAGING ──────────────────────────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ─── IndexedDB HELPERS ──────────────────────────────────────────────────────
function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('seefixit-offline-queue', 1);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('reports')) {
        const store = db.createObjectStore('reports', {
          keyPath: 'id',
          autoIncrement: true,
        });
        store.createIndex('queuedAt', 'queuedAt', { unique: false });
      }
    };

    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror   = (e) => reject(e.target.error);
  });
}

function getAllQueuedReports(db) {
  return new Promise((resolve, reject) => {
    const tx    = db.transaction('reports', 'readonly');
    const store = tx.objectStore('reports');
    const req   = store.getAll();
    req.onsuccess = (e) => resolve(e.target.result || []);
    req.onerror   = (e) => reject(e.target.error);
  });
}

function deleteQueuedReport(db, id) {
  return new Promise((resolve, reject) => {
    const tx    = db.transaction('reports', 'readwrite');
    const store = tx.objectStore('reports');
    const req   = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror   = (e) => reject(e.target.error);
  });
}

function base64ToBlob(base64, mimeType) {
  const bytes = atob(base64);
  const ab = new ArrayBuffer(bytes.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < bytes.length; i++) ia[i] = bytes.charCodeAt(i);
  return new Blob([ab], { type: mimeType });
}
