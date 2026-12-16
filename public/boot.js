// boot: theme + language restored before first paint. Loaded as a classic
// (non-module) script from <head> so it executes synchronously before paint.
// Each key restored independently — one corrupt key must not block the other.
try {
  if (JSON.parse(localStorage.getItem('sc:theme')) === 'dark') document.documentElement.dataset.theme = 'dark'
} catch {}
try {
  document.documentElement.dataset.lang =
    (JSON.parse(localStorage.getItem('sc:lang')) === 'en') ? 'en'
    : (JSON.parse(localStorage.getItem('sc:lang')) === 'vi') ? 'vi' : 'vi'
} catch {
  document.documentElement.dataset.lang = 'vi'
}
// keep <html lang> in sync for a11y/SEO
try {
  document.documentElement.lang = document.documentElement.dataset.lang
} catch {}
