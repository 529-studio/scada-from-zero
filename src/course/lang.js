// Language check usable from lesson code (worlds, metrics, scene labels).
// Safe in Node tests where `document` does not exist (defaults to Vietnamese).
export const isEn = () =>
  typeof document !== 'undefined' && document.documentElement?.dataset?.lang === 'en'
export const pick = (vi, en) => (isEn() ? en : vi)
