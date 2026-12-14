// Enregistrement, affichage de la version active et mise à jour manuelle/automatique.
(function () {
  const versionEl = document.getElementById('updateVersion');

  function requestActiveVersion(registration) {
    if (registration && registration.active) {
      registration.active.postMessage({ type: 'GET_VERSION' });
    } else if (versionEl) {
      versionEl.textContent = 'Version active : activation en cours…';
    }
  }

  // Un seul rechargement, qu’il soit déclenché par controllerchange ou par le bouton.
  window.__vtbReloadForSW = function () {
    if (window.__vtbSwReloading) return;
    window.__vtbSwReloading = true;
    window.location.reload();
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.__vtbReloadForSW();
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'VTB_VERSION' && versionEl) {
        versionEl.textContent = 'Version active : ' + event.data.version;
      }
    });

    window.addEventListener('load', async () => {
      try {
        const registration = await navigator.serviceWorker.register('service-worker.js');
        await registration.update();
        requestActiveVersion(registration);
      } catch (err) {
        console.warn('SW non enregistré / mise à jour :', err);
        if (versionEl) versionEl.textContent = 'Version active : indisponible';
      }
    });
  } else if (versionEl) {
    versionEl.textContent = 'Service Worker non pris en charge';
  }

  async function forceUpdate() {
    const btn = document.getElementById('btnForceUpdate');
    const status = document.getElementById('updateStatus');
    const TIMEOUT_MS = 30000;
    if (!btn || !status || btn.disabled) return;

    if (!navigator.onLine) {
      status.textContent = '⚠️ Connexion Internet requise.';
      return;
    }
    if (!('serviceWorker' in navigator)) {
      status.textContent = '⚠️ Mise à jour automatique non prise en charge par ce navigateur.';
      return;
    }

    btn.disabled = true;
    status.textContent = 'Recherche de mise à jour…';
    let registration = null;
    let onFound = null;

    try {
      registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        status.textContent = 'Enregistrement du Service Worker…';
        registration = await navigator.serviceWorker.register('service-worker.js');
      }

      // Écouter avant update() pour ne pas manquer une installation très rapide.
      let found = null;
      onFound = () => { found = registration.installing; };
      registration.addEventListener('updatefound', onFound);

      await registration.update();
      registration.removeEventListener('updatefound', onFound);
      onFound = null;

      const worker = found || registration.installing || registration.waiting;
      if (!worker) {
        requestActiveVersion(registration);
        status.textContent = '✅ Déjà à jour.';
        return;
      }

      status.textContent = 'Installation de la nouvelle version…';
      await new Promise((resolve, reject) => {
        let timer;
        const cleanup = () => {
          clearTimeout(timer);
          worker.removeEventListener('statechange', checkState);
        };
        const checkState = () => {
          if (worker.state === 'activated') {
            cleanup();
            resolve();
          } else if (worker.state === 'redundant') {
            cleanup();
            reject(new Error('installation échouée (fichier manquant ou précache invalide)'));
          }
        };
        timer = setTimeout(() => {
          cleanup();
          reject(new Error('délai dépassé après 30 secondes'));
        }, TIMEOUT_MS);
        worker.addEventListener('statechange', checkState);
        checkState(); // l’état peut déjà être final avec skipWaiting()
      });

      status.textContent = '✅ Mise à jour installée. Rechargement…';
      requestActiveVersion(registration);
      window.__vtbReloadForSW();
    } catch (err) {
      status.textContent = '❌ Échec de la mise à jour : ' + (err && err.message ? err.message : String(err)) + '. Réessaie.';
    } finally {
      if (registration && onFound) registration.removeEventListener('updatefound', onFound);
      btn.disabled = false;
    }
  }

  const updateButton = document.getElementById('btnForceUpdate');
  if (updateButton) updateButton.addEventListener('click', forceUpdate);
})();
