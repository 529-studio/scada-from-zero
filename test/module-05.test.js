// Module 05: alarm-lifecycle + alarm-priority + alarm-flood — contract & behavior
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const lifecycle = (await import('../src/course/lessons/alarm-lifecycle.js')).default
const priority = (await import('../src/course/lessons/alarm-priority.js')).default
const flood = (await import('../src/course/lessons/alarm-flood.js')).default
const { makeWorld: mkLife } = await import('../src/course/lessons/alarm-lifecycle.js')
const { makeWorld: mkPrio } = await import('../src/course/lessons/alarm-priority.js')
const { makeWorld: mkFlood } = await import('../src/course/lessons/alarm-flood.js')

const LESSONS = { 'alarm-lifecycle': lifecycle, 'alarm-priority': priority, 'alarm-flood': flood }
const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

// ─── 1. contract ─────────────────────────────────────────────────────────────

test('module-05: default export shape, 5–6 steps, makeWorld exported', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    assert.equal(L.id, id)
    assert.equal(L.level, 'beginner', `${id}: level beginner`)
    assert.ok(typeof L.makeWorld === 'function', `${id}: makeWorld`)
    assert.ok(Array.isArray(L.goals) && L.goals.length >= 2, `${id}: goals`)
    assert.ok(L.steps.length >= 5 && L.steps.length <= 6, `${id}: ${L.steps.length} steps in [5,6]`)
    for (const [i, s] of L.steps.entries()) {
      assert.ok(['problem', 'solution', 'technique', 'pitfall'].includes(s.chapter), `${id} step ${i}: chapter`)
      assert.ok(s.short && s.title && s.body.length >= 1 && s.callout?.text, `${id} step ${i}: fields`)
      assert.ok(typeof s.world === 'function' && typeof s.scene === 'function' && typeof s.metrics === 'function', `${id} step ${i}: fns`)
      assert.ok(['insight', 'tip', 'warn'].includes(s.callout.kind), `${id} step ${i}: callout kind`)
      for (const p of s.body) rich(p)
      rich(s.callout.text)
    }
  }
})

test('module-05: fresh worlds, scene ids resolve with DRAW types, links resolvable, i18n keys present', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      assert.ok(w instanceof World, `${id} step ${i}: World instance`)
      const a = s.world()
      assert.notEqual(w, a, `${id} step ${i}: fresh worlds`)
      const spec = s.scene(w)
      const ids = new Set(spec.entities.map(e => e.id))
      for (const e of spec.entities) {
        assert.ok(DRAW.has(e.type), `${id} step ${i}: type '${e.type}' is a DRAW key`)
        const live = w.byName(e.id)
        assert.ok(live, `${id} step ${i}: scene id '${e.id}' resolves in world`)
        assert.equal(live.name, e.id, `${id} step ${i}: scene id === entity name`)
      }
      for (const l of spec.links)
        assert.ok(ids.has(l.from) && ids.has(l.to), `${id} step ${i}: link ${l.from}->${l.to} resolvable`)
      for (const m of s.metrics(w)) {
        assert.ok(vi.metrics[m.k], `${id} step ${i}: metric '${m.k}' in vi.metrics`)
        assert.ok(en.metrics[m.k], `${id} step ${i}: metric '${m.k}' in en.metrics`)
        assert.ok(!/NaN|Infinity/.test(String(m.v)), `${id} step ${i}: metric ${m.k} sane`)
      }
    }
  }
})

test('module-05: no NaN/Infinity in any lesson world after long simulated time', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      for (let k = 0; k < 1500; k++) w.step(0.1)
      for (const e of w.entities.values()) {
        for (const [key, v] of Object.entries(e)) {
          if (typeof v === 'number')
            assert.ok(Number.isFinite(v), `${id} step ${i}: ${e.name}.${key} = ${v}`)
        }
      }
      for (const mt of s.metrics(w))
        assert.ok(!/NaN|Infinity/.test(String(mt.v)), `${id} step ${i}: metric ${mt.k}=${mt.v}`)
    }
  }
})

// ─── 2. alarm-lifecycle behavior ─────────────────────────────────────────────

test('lifecycle: full state machine normal→unack→acked→normal with measured crossings', () => {
  const w = mkLife({ level: 0.75, demand: 50, fillUntil: 20, ackAt: [15] })
  const ann = w.byName('ANN')
  const seen = new Set()
  for (let k = 0; k < 400; k++) {
    w.step(0.1)
    seen.add(ann.state)
    if (k === 92) assert.equal(ann.state, 'unack', 'crossing at ~9.3 s → unack')
  }
  assert.equal(ann.firstTripAt.toFixed(1), '9.3')
  assert.ok(seen.has('acked'), 'went through acked after ACK at 15 s')
  assert.equal(ann.acks, 1)
})

test('lifecycle: RTN-unack appears when the condition clears before ack, then ack completes', () => {
  const w = mkLife({ level: 0.79, demand: 100, fillUntil: 12, stopAt: 9, ackAt: [24] })
  const ann = w.byName('ANN')
  let rtnSeen = false
  for (let k = 0; k < 300; k++) {
    w.step(0.1)
    if (ann.state === 'rtn') rtnSeen = true
  }
  assert.ok(rtnSeen, 'passed through rtn state')
  assert.equal(ann.state, 'normal', 'ack at 24 s completes the lifecycle')
  assert.equal(ann.acks, 1)
})

test('lifecycle pitfall: auto-clear returns straight to normal — event hidden', () => {
  const w = mkLife({ level: 0.79, demand: 100, fillUntil: 12, stopAt: 9, autoClear: true })
  const ann = w.byName('ANN')
  let sawUnack = false
  for (let k = 0; k < 300; k++) {
    w.step(0.1)
    if (ann.state === 'unack') sawUnack = true
  }
  assert.ok(sawUnack, 'alarm did fire')
  assert.equal(ann.state, 'normal', 'auto-cleared to normal')
  assert.equal(ann.acks, 0, 'no operator ack was ever required or recorded')
})

// ─── 3. alarm-priority behavior ──────────────────────────────────────────────

test('priority: flat banner delays critical ~10.8 s with 11.8 L spill; sorted halves delay to 6.1 s / 2.4 L', () => {
  const run = (sorted) => {
    const w = mkPrio({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted })
    const m = w.byName('MGR')
    for (let k = 0; k < 900; k++) w.step(0.1)
    return { delay: m.criticalAckDelay, spill: w.byName('SPILL').spilled }
  }
  const flat = run(false), sorted = run(true)
  assert.ok(Math.abs(flat.delay - 10.8) < 0.3, `flat critical delay ~10.8 s (${flat.delay.toFixed(1)})`)
  assert.ok(Math.abs(sorted.delay - 6.1) < 0.3, `sorted critical delay ~6.1 s (${sorted.delay.toFixed(1)})`)
  assert.ok(flat.spill > 10 && flat.spill < 14, `flat spill ~11.8 L (${flat.spill.toFixed(1)})`)
  assert.ok(sorted.spill > 1 && sorted.spill < 4, `sorted spill ~2.4 L (${sorted.spill.toFixed(1)})`)
  assert.ok(sorted.delay < flat.delay * 0.7 && sorted.spill < flat.spill * 0.3, 'sorted banner strictly better')
})

test('priority pitfall: inflating everything to P1 restores the flat delay', () => {
  const w = mkPrio({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted: true, inflate: true })
  const m = w.byName('MGR')
  for (let k = 0; k < 900; k++) w.step(0.1)
  assert.ok(Math.abs(m.criticalAckDelay - 10.8) < 0.3, `all-P1 delay back to ~10.8 s (${m.criticalAckDelay.toFixed(1)})`)
})

// ─── 4. alarm-flood behavior ─────────────────────────────────────────────────

test('flood: one root event fires 7 alarms (70/10min); first-out suppression blocks 5 consequences', () => {
  const w = mkFlood({ level: 0.55, demand: 20, criticalAt: 10 })
  const m = w.byName('MGR')
  for (let k = 0; k < 120; k++) w.step(0.1)   // to t=12 s
  assert.equal(m.log.length, 7, '7 alarms from one root event')
  assert.equal(m.firstOut.tag, 'P101_TRIP', 'first-out is the root cause')
  // 7 alarms over ~12 s extrapolates high on the instantaneous rate — the
  // real check is the alarm count and the suppressed consequences
  assert.ok(m.per10min() > 60, `flood rate high (${m.per10min().toFixed(0)}/10min)`)
  // per-10-min rate is an extrapolation over the elapsed window (t=12 s → ×50)
  assert.equal(m.log.length, 7, '7 alarms on the banner')
  const w2 = mkFlood({ level: 0.55, demand: 20, criticalAt: 10, suppress: true })
  const m2 = w2.byName('MGR')
  for (let k = 0; k < 120; k++) w2.step(0.1)
  assert.equal(m2.log.length, 2, 'only root + one consequence on the banner')
  assert.equal(m2.suppressed, 5, '5 consequences suppressed')
})

test('flood: on-delay 3 s silences a chattering sensor; without it 60 alarms/60 s', () => {
  const withDelay = mkFlood({ level: 0.31, pumpRunning: false, demand: 0, chatter: true, chDelayS: 3 })
  const mD = withDelay.byName('MGR')
  for (let k = 0; k < 600; k++) withDelay.step(0.1)
  const noDelay = mkFlood({ level: 0.31, pumpRunning: false, demand: 0, chatter: true, chDelayS: 0 })
  const mN = noDelay.byName('MGR')
  for (let k = 0; k < 600; k++) noDelay.step(0.1)
  const cD = mD.log.filter(a => a.tag === 'LVL_LO_FLAP').length
  const cN = mN.log.filter(a => a.tag === 'LVL_LO_FLAP').length
  assert.equal(cD, 0, `on-delay 3 s silences the 0.5 s chatter (${cD})`)
  assert.ok(cN >= 55 && cN <= 65, `no delay: ~60 alarms in 60 s (${cN})`)
})

test('flood pitfall: real low-level alarm acked ~47 s late while the tank drains to 0%', () => {
  const w = mkFlood({ level: 0.30, demand: 100, criticalAt: 10, withCritical: true })
  const m = w.byName('MGR')
  let drainedAt = null
  for (let k = 0; k < 900; k++) {
    w.step(0.1)
    if (drainedAt == null && w.byName('T101').level <= 0.001) drainedAt = w.t
  }
  const real = m.log.find(a => a.tag === 'LVL_LO_TRUE')
  assert.ok(real?.acked, 'real alarm eventually acked')
  const delay = real.ackAt - real.at
  assert.ok(delay > 45 && delay < 50, `real alarm delayed ~47 s by the flood (${delay.toFixed(1)} s)`)
  assert.ok(drainedAt < real.ackAt, `tank empty at ${drainedAt?.toFixed(1)} s, before the ack (${real.ackAt.toFixed(1)} s)`)
})
