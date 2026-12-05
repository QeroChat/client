const CACHE = 'qero-shell-v1';
const SHELL = '/index.html';

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.add(new Request(SHELL, { cache: 'reload' })))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(cache => cache.put(SHELL, copy));
          }
          return res;
        })
        .catch(() => caches.match(SHELL).then(cached => cached || Response.error()))
    );
  }
});

const PUSH_TEXTS = {
  MESSAGE: {
    title: 'Nová zpráva: {name}',
    body: '{message} v #{chat}',
  },
  CHAT_CREATED: {
    title: 'Nový chat: #{chat}',
    body: '{name} s tebou založil nový chat',
  },
  CHAT_REMOVED: {
    title: 'Smazán chat: #{chat}',
    body: '{name} smazal váš chat',
  },
  FRIEND_REQUEST: {
    title: 'Nová žádost o přátelství',
    body: '{name} si tě chce přidat do přátel',
  },
  FRIEND_ACCEPTED: {
    title: 'Žádost přijatá',
    body: '{name} přijal tvou žádost o přátelství',
  },
};

const MESSAGE_PREVIEW_MAX = 200;

const messagePreview = text => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > MESSAGE_PREVIEW_MAX ? flat.slice(0, MESSAGE_PREVIEW_MAX - 1) + '…' : flat;
};

const fillText = (template, data) =>
  template.replace(/\{(name|chat|message)\}/g, (_, key) => {
    if (key === 'message') return messagePreview(data.text);
    return String((key === 'chat' ? data.chatName : data.name) ?? '');
  });

const pushTarget = data => {
  if ((data.type === 'MESSAGE' || data.type === 'CHAT_CREATED') && data.chatId) {
    return '/me/' + encodeURIComponent(data.chatId);
  }
  if (data.type === 'FRIEND_REQUEST') return '/me/settings';
  return '/me';
};

const pushTag = data => {
  if (data.chatId && data.type === 'MESSAGE') return 'qero-chat-' + data.chatId;
  return 'qero-' + data.type + '-' + (data.chatId ?? data.name ?? '');
};

self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const texts = PUSH_TEXTS[data.type];
  if (!texts) return;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      if (list.some(c => c.visibilityState === 'visible' && c.focused)) return undefined;
      return self.registration.showNotification(fillText(texts.title, data), {
        body: fillText(texts.body, data),
        icon: typeof data.icon === 'string' && data.icon.startsWith('https://') ? data.icon : '/pwa-192.png',
        badge: '/pwa-192.png',
        tag: pushTag(data),
        renotify: data.type === 'MESSAGE',
        lang: 'cs',
        data: { url: pushTarget(data) },
      });
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/me';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const client = list.find(c => new URL(c.url).origin === self.location.origin);
      if (client) {
        client.postMessage({ type: 'qero-open', url });
        return client.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
