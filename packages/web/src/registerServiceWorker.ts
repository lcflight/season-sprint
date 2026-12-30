// Registers public/sw.js in production builds only. The local site
// never gets a service worker, so stale caches can't confuse local work.
export function registerServiceWorker({
  env = process.env.NODE_ENV,
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  win = typeof window !== 'undefined' ? window : undefined,
}: { env?: string; nav?: Navigator; win?: Window } = {}): boolean {
  if (env !== 'production' || !nav || !('serviceWorker' in nav) || !win) return false
  const register = () => {
    nav.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.warn('Service worker registration failed:', err)
    })
  }
  if (win.document?.readyState === 'complete') register()
  else win.addEventListener('load', register, { once: true })
  return true
}
