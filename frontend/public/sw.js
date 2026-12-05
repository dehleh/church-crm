// ChurchOS Service Worker for Progressive Web App, Active Phone Pop-ups & Offline Shell
const CACHE_NAME = 'churchos-pwa-v2';
const SHELL_ASSETS = ['/', '/manifest.json', '/logo.png', '/favicon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => clients.claim())
  );
});

// Network-first fetch handler for navigation/static assets (satisfies PWA installability; never caches /api)
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match('/') || caches.match(request))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

// Handle incoming Web Push notification from ChurchOS with active heads-up pop-up behavior
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { title: 'ChurchOS Alert', body: event.data.text() };
    }
  }

  const title = data.title || 'ChurchOS Active Alert';
  const body = data.body || 'You have a new urgent church update.';
  const targetUrl = data.url || '/';
  const options = {
    body,
    icon: data.icon || '/logo.png',
    badge: data.badge || '/favicon.png',
    vibrate: Array.isArray(data.vibrate) ? data.vibrate : [250, 100, 250, 100, 300],
    tag: data.tag || `churchos-alert-${Date.now()}`,
    renotify: data.renotify !== false,
    requireInteraction: data.requireInteraction !== false,
    timestamp: data.timestamp || Date.now(),
    data: {
      url: targetUrl,
      category: data.category || 'general',
      dateOfArrival: Date.now(),
    },
    actions: [
      { action: 'open', title: 'Open & View' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  const broadcastToClients = clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((windowClients) => {
      for (const client of windowClients) {
        client.postMessage({
          type: 'CHURCHOS_PUSH_ALERT',
          payload: {
            title,
            message: body,
            actionUrl: targetUrl,
            category: data.category || 'general',
            tag: options.tag,
          },
        });
      }
    });

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      broadcastToClients,
    ])
  );
});

// Handle click on OS/phone notification banner
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'CHURCHOS_NAVIGATE', url: targetUrl });
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
