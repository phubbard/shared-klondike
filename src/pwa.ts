/** Service worker registration; silent autoUpdate, reload only when the host
 *  says it is safe (never mid-game). */
export function registerServiceWorker(onUpdateReady?: () => void): void {
  if (!('serviceWorker' in navigator)) return;
  if (import.meta.env?.DEV) return;
  const hadController = navigator.serviceWorker.controller != null;
  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then(() => {
      if (!onUpdateReady) return;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) return;
        onUpdateReady();
      });
    })
    .catch((err) => console.warn('[pwa] sw register failed:', err));
}
