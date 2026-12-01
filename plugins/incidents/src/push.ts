/** Browser side of the incident notifications: the service worker and this device's subscription. */
import {
  PushSupport,
  pushSupport,
  urlBase64ToBytes,
  WORKER_SCOPE,
  WORKER_URL,
} from './push-model';

export function currentSupport(): PushSupport {
  const standalone =
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    (navigator as any).standalone === true;
  return pushSupport({
    ua: navigator.userAgent,
    standalone,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
  });
}

/**
 * Resolves once the registration has an active worker. navigator.serviceWorker.ready is not usable
 * here: it only resolves for a registration that controls the current page, and the dashboard lives
 * outside the plugin directory scope.
 */
function whenActive(reg: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (reg.active) return Promise.resolve(reg);
  const worker = reg.installing || reg.waiting;
  if (!worker) return Promise.reject(new Error('The notification service worker did not start.'));
  return new Promise((resolve, reject) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve(reg);
      else if (worker.state === 'redundant')
        reject(new Error('The notification service worker failed to install.'));
    });
  });
}

async function detectTwaMode(): Promise<boolean> {
  if (typeof document !== 'undefined' && document.referrer.startsWith('android-app://')) {
    return true;
  }
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<unknown[]>;
  };
  if (typeof nav.getInstalledRelatedApps === 'function') {
    try {
      const apps = await nav.getInstalledRelatedApps();
      if (Array.isArray(apps) && apps.length > 0) return true;
    } catch {
      // Ignore unsupported or rejected related-app lookups.
    }
  }
  return false;
}

function notifyTwaMode(reg?: ServiceWorkerRegistration | null): void {
  void detectTwaMode()
    .then(enabled => {
      const message = { type: 'headlamp-twa-mode', enabled };
      if (reg) {
        if (reg.active) {
          reg.active.postMessage(message);
        } else {
          void whenActive(reg)
            .then(activeReg => {
              activeReg.active?.postMessage(message);
            })
            .catch(() => undefined);
        }
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const controller = navigator.serviceWorker.controller;
        if (controller && controller !== reg?.active) {
          controller.postMessage(message);
        }
        void navigator.serviceWorker.ready
          .then(readyReg => {
            if (
              readyReg.active &&
              readyReg.active !== reg?.active &&
              readyReg.active !== controller
            ) {
              readyReg.active.postMessage(message);
            }
          })
          .catch(() => undefined);
      }
    })
    .catch(() => undefined);
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register(WORKER_URL, { scope: WORKER_SCOPE });
  const active = await whenActive(reg);
  notifyTwaMode(active);
  return active;
}

/** This device's existing subscription, without prompting or registering anything. */
export async function existingSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration(WORKER_SCOPE);
  if (reg) notifyTwaMode(reg);
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Asks for permission (must follow a user gesture) and subscribes with the agent's VAPID key. */
export async function subscribeDevice(publicKey: string): Promise<PushSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked for this site. Allow them in the browser site settings, then try again.'
        : 'Notification permission was not granted.'
    );
  }
  const reg = await registration();
  const key = urlBase64ToBytes(publicKey);
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const old = existing.options?.applicationServerKey;
    const same = old && new Uint8Array(old).join(',') === key.join(',');
    if (same) return existing;
    // The agent has a new key: the old subscription cannot receive its pushes.
    await existing.unsubscribe();
  }
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key as BufferSource,
  });
}

export async function unsubscribeDevice(): Promise<void> {
  const sub = await existingSubscription();
  if (sub) await sub.unsubscribe();
}
