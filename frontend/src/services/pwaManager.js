// SeeFixit – PWA Service Worker Registration & Lifecycle Manager
// Day 107: Registers the SeeFixit service worker, handles SW update notifications,
// listens for REPORT_SYNCED background sync messages, and manages Web Push subscriptions.

const SW_PATH = '/sw.js';

// VAPID public key – replace with your real server VAPID public key in production
// Generate with: npx web-push generate-vapid-keys
export const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || '';

/**
 * Registers the SeeFixit service worker.
 * @param {object} opts
 * @param {Function} [opts.onUpdate]  - Called with the new SW registration when an update is ready
 * @param {Function} [opts.onSynced]  - Called when a queued offline report is synced successfully
 */
export async function registerServiceWorker({ onUpdate, onSynced } = {}) {
  if (!('serviceWorker' in navigator)) {
    console.info('[PWA] Service workers not supported in this browser.');
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register(SW_PATH, {
      scope: '/',
    });

    // Listen for a waiting SW (update available)
    if (registration.waiting) {
      onUpdate?.(registration);
    }

    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing;
      newWorker?.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          // A new SW is waiting – notify the app
          onUpdate?.(registration);
        }
      });
    });

    // Listen for messages from the service worker
    navigator.serviceWorker.addEventListener('message', (event) => {
      const { type, reportId, title } = event.data || {};
      if (type === 'REPORT_SYNCED') {
        onSynced?.({ reportId, title });
      }
    });

    console.info(`[PWA] Service worker registered. Scope: ${registration.scope}`);
    return registration;
  } catch (err) {
    console.error('[PWA] Service worker registration failed:', err);
    return null;
  }
}

/**
 * Tells the waiting service worker to activate immediately.
 * Call after the user confirms an update prompt.
 * @param {ServiceWorkerRegistration} registration
 */
export function activatePendingUpdate(registration) {
  if (registration?.waiting) {
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    window.location.reload();
  }
}

/**
 * Subscribes the current browser to Web Push notifications.
 * Returns the PushSubscription object for sending to the backend.
 * @param {ServiceWorkerRegistration} registration
 * @returns {Promise<PushSubscription|null>}
 */
export async function subscribeToPushNotifications(registration) {
  if (!('PushManager' in window)) {
    console.info('[PWA] Push notifications not supported.');
    return null;
  }

  if (!VAPID_PUBLIC_KEY) {
    console.warn('[PWA] No VAPID_PUBLIC_KEY set. Push subscriptions disabled.');
    return null;
  }

  try {
    const existing = await registration.pushManager.getSubscription();
    if (existing) return existing;

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });

    return subscription;
  } catch (err) {
    if (err.name === 'NotAllowedError') {
      console.info('[PWA] Push notification permission denied by user.');
    } else {
      console.error('[PWA] Failed to subscribe to push:', err);
    }
    return null;
  }
}

/**
 * Unsubscribes from Web Push notifications.
 * @param {ServiceWorkerRegistration} registration
 * @returns {Promise<boolean>}
 */
export async function unsubscribeFromPush(registration) {
  try {
    const sub = await registration.pushManager.getSubscription();
    if (sub) return sub.unsubscribe();
    return false;
  } catch {
    return false;
  }
}

/**
 * Returns whether the browser supports all PWA features used by SeeFixit.
 */
export function getPwaCapabilities() {
  return {
    serviceWorker:   'serviceWorker' in navigator,
    backgroundSync:  'serviceWorker' in navigator && 'SyncManager' in window,
    pushNotifications: 'serviceWorker' in navigator && 'PushManager' in window,
    installPrompt:   'BeforeInstallPromptEvent' in window || 'onbeforeinstallprompt' in window,
    indexedDb:       'indexedDB' in window,
    offlineStorage:  'caches' in window,
  };
}

// ─── UTILITY ────────────────────────────────────────────────────────────────
function urlBase64ToUint8Array(base64String) {
  const padding    = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64     = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData    = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}
