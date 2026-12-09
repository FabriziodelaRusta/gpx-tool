import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const mapillaryClientToken = (import.meta.env.VITE_MAPILLARY_CLIENT_TOKEN || '').trim();
if (mapillaryClientToken) {
  (window as unknown as { __VITE_MAPILLARY_CLIENT_TOKEN__?: string }).__VITE_MAPILLARY_CLIENT_TOKEN__ = mapillaryClientToken;
  window.dispatchEvent(new CustomEvent('mapillary-client-token-ready'));
}

if ('serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    void navigator.serviceWorker.getRegistrations().then(async (regs) => {
      if (regs.length === 0) return;
      await Promise.all(regs.map((r) => r.unregister()));
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.includes('workbox') || k.includes('precache'))
            .map((k) => caches.delete(k)),
        );
      }
      if (!sessionStorage.getItem('sw_dev_cleaned')) {
        sessionStorage.setItem('sw_dev_cleaned', '1');
        window.location.reload();
      }
    });
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadedOnUpdate = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloadedOnUpdate) {
        reloadedOnUpdate = true;
        window.location.reload();
      }
    });
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          void registration.update();
        }
      },
    });
  }
}

function initPWAUi(): void {
  const brandInstallBtn = document.getElementById('pwaTopInstallBtn') as HTMLButtonElement | null;
  const sideInstallBtn = document.getElementById('pwaInstallBtn') as HTMLButtonElement | null;
  const iosModal = document.getElementById('iosInstallModal') as HTMLDivElement | null;
  const iosModalClose = document.getElementById('iosInstallClose') as HTMLButtonElement | null;
  const offlineBanner = document.getElementById('offlineIndicator') as HTMLDivElement | null;

  let deferredPrompt: BeforeInstallPromptEvent | null = null;

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  const isIOS = /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());

  let isInstalled = isStandalone;

  const updateInstallButtons = () => {
    const canShow = !isInstalled && (deferredPrompt !== null || isIOS);
    if (brandInstallBtn) {
      brandInstallBtn.style.display = canShow ? 'inline-flex' : 'none';
    }
    if (sideInstallBtn) {
      sideInstallBtn.style.display = canShow ? 'inline-flex' : 'none';
      if (isIOS && !deferredPrompt) {
        sideInstallBtn.textContent = "Installer sur iPhone / iPad";
      } else {
        sideInstallBtn.textContent = "Installer l'application";
      }
    }
  };

  const triggerInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        isInstalled = true;
        deferredPrompt = null;
      }
      updateInstallButtons();
    } else if (isIOS && iosModal) {
      iosModal.classList.add('open');
      iosModal.setAttribute('aria-hidden', 'false');
    }
  };

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    updateInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    isInstalled = true;
    deferredPrompt = null;
    updateInstallButtons();
  });

  brandInstallBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    void triggerInstall();
  });

  sideInstallBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    void triggerInstall();
  });

  iosModalClose?.addEventListener('click', () => {
    if (!iosModal) return;
    iosModal.classList.remove('open');
    iosModal.setAttribute('aria-hidden', 'true');
  });

  iosModal?.addEventListener('click', (e) => {
    if (e.target === iosModal) {
      iosModal.classList.remove('open');
      iosModal.setAttribute('aria-hidden', 'true');
    }
  });

  const updateOnlineStatus = () => {
    if (!offlineBanner) return;
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    offlineBanner.classList.toggle('visible', !online);
  };

  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);

  updateInstallButtons();
  updateOnlineStatus();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPWAUi);
} else {
  initPWAUi();
}
