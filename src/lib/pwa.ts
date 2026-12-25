/**
 * Client-Side Service Worker Registration and Update Controller
 */

export interface PWAUpdateEventDetail {
  registration: ServiceWorkerRegistration;
  waitingWorker: ServiceWorker;
}

let swRegistration: ServiceWorkerRegistration | null = null;
let refreshing = false;

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  // Handle immediate auto-refresh when the controlling service worker changes
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    console.log('[PWA] Service worker controller updated. Reloading page...');
    window.location.reload();
  });

  const initSW = async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      swRegistration = reg;
      console.log('[PWA] Service Worker registered with scope:', reg.scope);

      // 1. Check if a worker is already waiting in the background
      if (reg.waiting) {
        dispatchUpdateAvailable(reg, reg.waiting);
      }

      // 2. Listen for newly discovered updates
      reg.addEventListener('updatefound', () => {
        const installingWorker = reg.installing;
        if (!installingWorker) return;

        installingWorker.addEventListener('statechange', () => {
          if (installingWorker.state === 'installed') {
            if (navigator.serviceWorker.controller) {
              // New update available for current user!
              dispatchUpdateAvailable(reg, installingWorker);
            } else {
              // Content cached for the first time
              console.log('[PWA] Content is cached for offline use.');
              window.dispatchEvent(new CustomEvent('pwa-cached-offline'));
            }
          }
        });
      });

      // 3. Check for service worker updates periodically (every 30 minutes) and on window focus
      setInterval(() => {
        reg.update().catch(() => {});
      }, 30 * 60 * 1000);

      window.addEventListener('focus', () => {
        reg.update().catch(() => {});
      });
    } catch (err) {
      console.warn('[PWA] Service Worker registration failed:', err);
    }
  };

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    void initSW();
  } else {
    window.addEventListener('DOMContentLoaded', () => void initSW(), { once: true });
    window.addEventListener('load', () => void initSW(), { once: true });
  }
}

function dispatchUpdateAvailable(registration: ServiceWorkerRegistration, waitingWorker: ServiceWorker): void {
  console.log('[PWA] New update available.');
  const event = new CustomEvent<PWAUpdateEventDetail>('pwa-update-available', {
    detail: { registration, waitingWorker },
  });
  window.dispatchEvent(event);
}

export function applyPWAUpdate(): void {
  if (swRegistration?.waiting) {
    swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
  } else {
    window.location.reload();
  }
}
