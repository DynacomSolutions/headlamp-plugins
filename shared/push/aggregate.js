/* Push notification aggregation and badge helper shared by plugin service workers.
 *
 * Without an installed TWA app (the default), each plugin aggregates open notifications under
 * one fixed tag. One item shows the Headlamp logo badge. Two or more show a stacked badge and a
 * concise summary. Clicking the notification closes it, which resets the aggregate on the next
 * push.
 *
 * When a TWA app is active, the client posts { type: 'headlamp-twa-mode', enabled: true }.
 * The flag persists in Cache Storage. In TWA mode, each push posts with a unique tag and no
 * badge so Android groups notifications natively. */
const BADGE_ONE = new URL('badge.png', self.location.href).href;
const BADGE_STACK = new URL('badge-stack.png', self.location.href).href;
const TWA_MODE_CACHE = 'headlamp-push-mode';
const TWA_MODE_KEY = '/__twa_mode__';
const MAX_AGGREGATE_ITEMS = 20;
const MAX_SUMMARY_LINES = 5;

let twaModeMemory = null;

function getCacheStorage() {
  if (self && self.caches && typeof self.caches.open === 'function') {
    return self.caches;
  }
  if (typeof caches !== 'undefined' && caches && typeof caches.open === 'function') {
    return caches;
  }
  return null;
}

function writeTwaMode(enabled) {
  const flag = Boolean(enabled);
  twaModeMemory = flag;
  const storage = getCacheStorage();
  if (!storage) return Promise.resolve();
  const value = flag ? '1' : '0';
  const response =
    typeof Response === 'function'
      ? new Response(value)
      : { text: () => Promise.resolve(value) };
  return storage
    .open(TWA_MODE_CACHE)
    .then(cache => cache.put(TWA_MODE_KEY, response))
    .catch(() => undefined);
}

function readTwaMode() {
  const storage = getCacheStorage();
  if (!storage) return Promise.resolve(Boolean(twaModeMemory));
  return storage
    .open(TWA_MODE_CACHE)
    .then(cache => cache.match(TWA_MODE_KEY))
    .then(response => (response ? response.text() : null))
    .then(text => {
      if (text === '1') return true;
      if (text === '0') return false;
      return Boolean(twaModeMemory);
    })
    .catch(() => Boolean(twaModeMemory));
}

function safeUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '/';
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  try {
    const parsed = new URL(raw, self.location.origin);
    if (parsed.origin === self.location.origin) {
      return parsed.pathname + parsed.search + parsed.hash;
    }
  } catch (e) {
    // Fall back to root on invalid URLs.
  }
  return '/';
}

function formatItemLine(item) {
  const title = item.title || '';
  const body = item.body || '';
  if (title && body) return title + ': ' + body;
  return title || body;
}

function formatAggregateBody(items) {
  const recent = items.slice(-MAX_SUMMARY_LINES).reverse();
  const lines = recent.map(formatItemLine);
  if (items.length > MAX_SUMMARY_LINES) {
    lines.push('+' + (items.length - MAX_SUMMARY_LINES) + ' more');
  }
  return lines.join('\n');
}

function showPushNotification(config) {
  const fixedTag = config.fixedTag;
  const defaultTitle = config.defaultTitle || 'Notification';
  const pluralLabel = config.pluralLabel || 'notifications';
  const title = typeof config.title === 'string' && config.title ? config.title : defaultTitle;
  const body = typeof config.body === 'string' ? config.body : '';
  const url = safeUrl(config.url);
  const payloadTag = typeof config.tag === 'string' && config.tag ? config.tag : fixedTag;
  const hasUrgent = typeof config.urgent === 'boolean';
  const urgent = Boolean(config.urgent);

  return readTwaMode().then(twaMode => {
    if (twaMode) {
      const uniqueTag =
        payloadTag + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      const options = {
        body,
        tag: uniqueTag,
        data: { url, tag: payloadTag },
      };
      if (hasUrgent) {
        options.requireInteraction = urgent;
      }
      return self.registration.showNotification(title, options);
    }

    const getOpen =
      typeof self.registration.getNotifications === 'function'
        ? self.registration.getNotifications({ tag: fixedTag })
        : Promise.resolve([]);

    return getOpen.then(open => {
      const existing = [];
      for (const notification of open || []) {
        if (notification && notification.data && Array.isArray(notification.data.items)) {
          for (const entry of notification.data.items) {
            if (entry && typeof entry === 'object') existing.push(entry);
          }
        }
      }
      const item = { title, body, url, tag: payloadTag, at: Date.now(), urgent };
      const items = existing.concat(item).slice(-MAX_AGGREGATE_ITEMS);
      const single = items.length === 1;
      const displayTitle = single ? item.title : items.length + ' ' + pluralLabel;
      const displayBody = single ? item.body : formatAggregateBody(items);
      const badge = single ? BADGE_ONE : BADGE_STACK;
      const options = {
        body: displayBody,
        tag: fixedTag,
        renotify: true,
        badge,
        data: { url: item.url, tag: payloadTag, items },
      };
      if (hasUrgent || items.some(entry => entry.urgent)) {
        options.requireInteraction = items.some(entry => entry.urgent);
      }
      return self.registration.showNotification(displayTitle, options);
    });
  });
}

self.addEventListener('message', event => {
  if (!event || !event.data || event.data.type !== 'headlamp-twa-mode') return;
  const pending = writeTwaMode(event.data.enabled);
  if (typeof event.waitUntil === 'function') {
    event.waitUntil(pending);
  }
});
