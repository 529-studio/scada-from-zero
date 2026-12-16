// boot: theme + language restored before first paint. Loaded as a classic
// (non-module) script from <head> so it executes synchronously before paint.
// Each key restored independently — one corrupt key must not block the other.
try {
  if (JSON.parse(localStorage.getItem('sc:theme')) === 'dark') document.documentElement.dataset.theme = 'dark'
} catch {}
try {
  const lang = JSON.parse(localStorage.getItem('sc:lang'))
  document.documentElement.dataset.lang = lang === 'en' || lang === 'vi' ? lang : 'vi'
} catch {
  document.documentElement.dataset.lang = 'vi'
}
