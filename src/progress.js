// Progress persisted in localStorage: sc:progress = { [lessonId]: maxStepSeen }
const KEY = 'sc:progress'
const load = () => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY))
    // only accept a plain object of finite ints (corrupted storage must not crash the app)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    for (const [k, n] of Object.entries(v))
      if (!Number.isInteger(n) || n < 0) delete v[k]
    return v
  } catch { return {} }
}
let state = load()

export const progress = {
  get: id => state[id] ?? 0,
  set(id, step) {
    step = Math.floor(step)
    if (!(id in state) || step > state[id]) { state[id] = step; save() }
  },
  // a lesson counts as seen once at least its first step was reached
  done: id => (state[id] ?? 0) > 0,
  modulePct: mod => {
    const ready = mod.lessons.filter(l => l.ready)
    if (!ready.length) return 0
    const seen = ready.filter(l => (state[l.id] ?? 0) > 0).length
    return Math.round((seen / ready.length) * 100)
  },
  totalPct: () => Object.values(state).filter(v => v > 0).length,
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode / quota */ }
}
