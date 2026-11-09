// Enregistrement du service worker (fonctionnement hors ligne)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js')
      .catch(err => console.warn('SW non enregistré :', err));
  });
}
