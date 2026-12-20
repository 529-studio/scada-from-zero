// Progress persisted in localStorage: sc:progress = { [lessonId]: maxStepSeen }
// Only known, ready lesson ids are accepted — a corrupted or tampered store
// cannot invent lessons or inflate the course progress above 100%.
import { lessons } from './course/index.js'

const KEY = 'sc:progress'
const VALID = new Set(lessons.filter(l => l.ready).map(l => l.id))
const load = () => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY))
    // only accept a plain object of finite ints (corrupted storage must not crash the app)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    for (const [k, n] of Object.entries(v)) {
      if (!VALID.has(k) || !Number.isInteger(n) || n < 0) delete v[k]
    }
    return v
  } catch { return {} }
}
let state = load()

export const progress = {
  get: id => (VALID.has(id) && Number.isInteger(state[id]) ? state[id] : 0),
  set(id, step) {
    if (!VALID.has(id)) return
    step = Math.floor(step)
    if (!Number.isFinite(step) || step < 0) return
    if (!(id in state) || step > state[id]) { state[id] = step; save() }
  },
  // A lesson counts as seen once its first step was reached. Step 0 is a
  // legitimate value, so presence of the key (not get() > 0) is the signal.
  done: id => VALID.has(id) && Object.prototype.hasOwnProperty.call(state, id),
  modulePct: mod => {
    const ready = mod.lessons.filter(l => l.ready)
    if (!ready.length) return 0
    const seen = ready.filter(l => progress.done(l.id)).length
    return Math.round((seen / ready.length) * 100)
  },
  totalPct: () => [...VALID].filter(id => progress.done(id)).length,
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode / quota */ }
}
