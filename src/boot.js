// boot: theme + language restored before first paint (moved out of index.html
// so CSP can drop script-src 'unsafe-inline' for the main bundle)
try {
  if (JSON.parse(localStorage.getItem('sc:theme')) === 'dark') document.documentElement.dataset.theme = 'dark'
  const lang = JSON.parse(localStorage.getItem('sc:lang'))
  if (lang === 'en' || lang === 'vi') document.documentElement.dataset.lang = lang
  else document.documentElement.dataset.lang = 'vi'
} catch {
  document.documentElement.dataset.lang = 'vi'
}
