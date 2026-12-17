// Module 02 tests: PID primitive + tank-control / pid lessons
// Contract: DOM-contract style from sim.test.js, DOM-free, deterministic.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pidController } from '../src/engine/control.js'
import { rich } from '../src/engine/sanitize.js'
import { World, tank, valve, plc, resetIds } from '../src/engine/sim.js'

// ─── 1. pidController math ───────────────────────────────────────────────────

test('pidController: P-only output is proportional', () => {
  const c = pidController({ kp: 2, ki: 0, kd: 0, setpoint: 60, outMin: 0, outMax: 100 })
  const u = c.update(30, 0.1)                       // error 30 → 60
  assert.ok(Math.abs(u - 60) < 1e-9, `u=${u}`)
  assert.ok(Math.abs(c.lastError - 30) < 1e-9)
  const u2 = c.update(50, 0.1)                      // error 10 → 20
  assert.ok(Math.abs(u2 - 20) < 1e-9, `u2=${u2}`)
})

test('pidController: integral removes steady-state error', () => {
  // P-only output for error e is kp*e; with ki, integral grows until the
  // output can hold the measurement at setpoint with ZERO error.
  const c = pidController({ kp: 2, ki: 1, kd: 0, setpoint: 60, outMin: 0, outMax: 100, dt: 0.1 })
  // plant: measurement climbs towards what the output pushes (crude 1st order)
  let meas = 40
  for (let i = 0; i < 3000; i++) {
    const u = c.update(meas, 0.1)
    meas += (u * 0.6 - meas) * 0.05                 // output 60 ⇒ meas 60
  }
  assert.ok(Math.abs(c.lastError) < 0.5, `steady-state error = ${c.lastError}`)
})

test('pidController: anti-windup clamps output and integral', () => {
  const c = pidController({ kp: 2, ki: 5, kd: 0, setpoint: 100, outMin: 0, outMax: 100, dt: 0.1 })
  // huge persistent error with output pinned at outMax
  for (let i = 0; i < 500; i++) c.update(0, 0.1)
  assert.equal(c.output, 100, 'output pinned at outMax')
  assert.ok(c.integral <= 100, `integral clamped (${c.integral})`)
  // error flips sign: unwinding starts from the clamp, not from a huge windup
  const u = c.update(150, 0.1)
  assert.ok(u < 100, `output leaves limit immediately (${u})`)
})

test('pidController: derivative does not NaN on constant input', () => {
  const c = pidController({ kp: 1, ki: 0, kd: 5, setpoint: 60, outMin: 0, outMax: 100 })
  let u = c.update(40, 0.1)
  for (let i = 0; i < 100; i++) u = c.update(40, 0.1)   // frozen measurement
  assert.ok(Number.isFinite(u), `u=${u}`)
  // NaN measurement must not poison the controller either
  const c2 = pidController({ kp: 1, ki: 1, kd: 5, setpoint: 60, outMin: 0, outMax: 100 })
  c2.update(NaN, 0.1)
  const u2 = c2.update(40, 0.1)
  assert.ok(Number.isFinite(u2) && Number.isFinite(c2.integral), 'NaN input rejected')
})

test('pidController: output always within limits', () => {
  const c = pidController({ kp: 10, ki: 20, kd: 50, setpoint: 100, outMin: 10, outMax: 90, dt: 0.1 })
  let meas = 0
  for (let i = 0; i < 2000; i++) {
    const u = c.update(meas, 0.1)
    assert.ok(u >= 10 && u <= 90, `u=${u} out of [10,90]`)
    meas += (u - meas) * 0.08                     // plant drifts towards u
    if (i % 37 === 0) meas += (i % 3) * 7 - 7     // disturbances
  }
  c.reset()
  assert.equal(c.output, 10, 'reset restores outMin')
  assert.equal(c.integral, 0)
  assert.equal(c.lastError, null)
})

// ─── lesson contract ─────────────────────────────────────────────────────────

const lessons = {}
for (const id of ['tank-control', 'pid']) {
  lessons[id] = (await import(`../src/course/lessons/${id}.js`)).default
}

test('module-02 lessons: ≥5 steps, fresh world per step, makeWorld exported', () => {
  for (const [id, L] of Object.entries(lessons)) {
    assert.equal(L.level, 'beginner', `${id}: level beginner`)
    assert.ok(typeof L.makeWorld === 'function', `${id}: makeWorld exported`)
    assert.ok(L.steps.length >= 5, `${id}: ${L.steps.length} steps ≥ 5`)
    for (const [i, s] of L.steps.entries()) {
      assert.ok(['problem', 'solution', 'technique', 'pitfall'].includes(s.chapter), `${id} step ${i}: chapter`)
      assert.ok(s.world, `${id} step ${i}: world factory`)
      const w1 = s.world()
      const w2 = s.world()
      assert.notEqual(w1, w2, `${id} step ${i}: fresh world instance`)
      assert.equal(w1.byName('T101').level, w2.byName('T101').level, `${id} step ${i}: identical initial state`)
      assert.equal(w1.byName('PLC').scans, 0, `${id} step ${i}: scans start at 0`)
    }
    assert.ok(L.goals.length >= 2, `${id}: has goals`)
  }
})

test('module-02: scene link endpoints resolve, metric keys exist in vi+en, rich text sanitizes', async () => {
  const vi = (await import('../src/i18n/vi.js')).default
  const en = (await import('../src/i18n/en.js')).default
  for (const [id, L] of Object.entries(lessons)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      const spec = s.scene(w)
      const ids = new Set(spec.entities.map(e => e.id))
      for (const link of spec.links)
        assert.ok(ids.has(link.from) && ids.has(link.to),
          `${id} step ${i}: link ${link.from}->${link.to} resolvable`)
      // scene entity id MUST resolve in the world by name (never silently skip)
      for (const e of spec.entities) {
        const live = w.byName(e.id)
        assert.ok(live, `${id} step ${i}: scene id '${e.id}' resolves in world`)
        assert.equal(e.id, live.name, `${id} step ${i}: scene id ${e.id} === world name`)
      }
      if (s.metrics) {
        for (const mt of s.metrics(w)) {
          assert.ok(vi.metrics[mt.k] && en.metrics[mt.k],
            `${id} step ${i}: metric '${mt.k}' exists in vi+en`)
        }
      }
      for (const p of s.body ?? []) rich(p)
      if (s.callout) rich(s.callout.text)
    }
  }
})

// ─── behavioral: plant physics through the lesson worlds ─────────────────────

test('open loop drifts: fixed pump command loses the level when demand changes', async () => {
  const { makeWorld } = await import('../src/course/lessons/tank-control.js')
  // same fixed command, two demand settings → two different destinations
  const run = (demand) => {
    const w = makeWorld({ pumpRunning: true, demand, level: 0.5 })
    for (let i = 0; i < 600; i++) w.step(0.1)      // 60 s, no feedback
    return w.byName('T101').level * 100
  }
  const lowDemand = run(20)
  const highDemand = run(80)
  assert.ok(lowDemand > 95, `low demand ⇒ tank fills up (${lowDemand.toFixed(1)}%)`)
  assert.ok(highDemand < lowDemand - 20, `high demand ⇒ level far lower (${highDemand.toFixed(1)}%)`)
  // and with demand = pump capacity, level sits pinned (drifting, uncontrolled)
  const w = makeWorld({ pumpRunning: true, demand: 78, level: 0.5 })
  for (let i = 0; i < 300; i++) w.step(0.1)
  assert.ok(w.byName('P101').running, 'open loop never revisits its command')
})

test('hysteresis holds the level inside the band', async () => {
  const { makeWorld } = await import('../src/course/lessons/tank-control.js')
  const w = makeWorld({ autoControl: true, demand: 40, level: 0.5, lo: 0.4, hi: 0.6 })
  let min = 100, max = 0
  for (let i = 0; i < 1800; i++) {                 // 3 minutes
    w.step(0.1)
    const l = w.byName('T101').level * 100
    min = Math.min(min, l); max = Math.max(max, l)
  }
  assert.ok(min >= 39, `band lower edge respected (${min.toFixed(1)}%)`)
  assert.ok(max <= 61, `band upper edge respected (${max.toFixed(1)}%)`)
})

test('narrow hysteresis band chatters: pump toggles an order of magnitude more', async () => {
  const { makeWorld } = await import('../src/course/lessons/tank-control.js')
  const toggles = (lo, hi) => {
    const w = makeWorld({ autoControl: true, demand: 40, level: 0.5, lo, hi })
    let n = 0, prev = w.byName('P101').running
    for (let i = 0; i < 1200; i++) {
      w.step(0.1)
      if (w.byName('P101').running !== prev) { n++; prev = w.byName('P101').running }
    }
    return n
  }
  const wide = toggles(0.4, 0.6)
  const narrow = toggles(0.49, 0.51)
  assert.ok(narrow > wide * 5, `narrow ${narrow} vs wide ${wide} toggles in 2 min`)
})

test('P-only settles with a real steady-state offset below setpoint', async () => {
  const L = lessons['pid']
  const w = L.steps[2].world()                     // tuning: P
  for (let i = 0; i < 1500; i++) w.step(0.1)       // 150 s — long past settling
  const err = 60 - w.byName('T101').level * 100
  assert.ok(err > 10, `P-only offset ${err.toFixed(1)}% > 10%`)
  assert.ok(Math.abs(w._pid.integral) < 1e-6, 'P-only has no integral action')
})

test('PI drives the level to setpoint within tolerance', async () => {
  const L = lessons['pid']
  const w = L.steps[3].world()                     // tuning: PI
  let peak = 0
  for (let i = 0; i < 2000; i++) {
    w.step(0.1)
    peak = Math.max(peak, w.byName('T101').level * 100)
  }
  assert.ok(peak >= 63 && peak <= 65, `PI overshoot peak ~64% (${peak.toFixed(1)}%)`)
  // after the transient the level stays within ±1% of 60% for the remainder
  for (let i = 0; i < 600; i++) {
    w.step(0.1)
    const err = Math.abs(60 - w.byName('T101').level * 100)
    assert.ok(err <= 1, `PI settled within ±1% at t=${w.t.toFixed(0)}s (err ${err.toFixed(2)}%)`)
  }
})

test('PID reaches setpoint with a smaller overshoot than PI', async () => {
  const L = lessons['pid']
  const peakOf = (stepIdx) => {
    const w = L.steps[stepIdx].world()
    let peak = 0
    for (let i = 0; i < 2000; i++) {
      w.step(0.1)
      peak = Math.max(peak, w.byName('T101').level * 100)
    }
    return { peak, finalErr: Math.abs(60 - w.byName('T101').level * 100) }
  }
  const pi = peakOf(3), pidR = peakOf(4)
  assert.ok(pidR.peak < pi.peak, `PID peak ${pidR.peak.toFixed(1)} < PI peak ${pi.peak.toFixed(1)}`)
  assert.ok(pidR.peak >= 62 && pidR.peak <= 64.5, `PID peak ~63.3% (${pidR.peak.toFixed(1)}%)`)
  assert.ok(pi.finalErr <= 1 && pidR.finalErr <= 1, 'both converge to setpoint')
})

test('tank-control disturbance: supply shortage drains the tank to empty', async () => {
  const L = lessons['tank-control']
  const w = L.steps[3].world()                     // demand 100% from t=10s
  for (let i = 0; i < 1200; i++) w.step(0.1)       // 120 s
  assert.equal(w.byName('P101').running, true, 'pump stays ON full effort')
  assert.ok(w.byName('T101').level <= 0.02, `level drains to empty (${(w.byName('T101').level * 100).toFixed(1)}%)`)
})

test('integral windup: without anti-windup the integral runs away and the tank overfills', async () => {
  const { makeWorld } = await import('../src/course/lessons/pid.js')
  const run = (aw) => {
    const w = makeWorld({ tuning: 'PI', level: 0.6, demand: 100, disturbBackAt: 30, disturbBackOpen: 40, aw })
    let maxI = 0
    for (let i = 0; i < 1800; i++) { w.step(0.1); maxI = Math.max(maxI, w._pid.integral) }
    return { peak: w._peak, maxI }
  }
  const off = run(false), on = run(true)
  assert.ok(off.maxI > 500, `integral winds up without anti-windup (${off.maxI.toFixed(0)}%)`)
  assert.ok(on.maxI <= 100, `anti-windup holds the integral (${on.maxI.toFixed(0)}%)`)
  assert.ok(off.peak >= 99, `windup overfills the tank (${off.peak.toFixed(1)}%)`)
  assert.ok(on.peak < off.peak - 20,
    `anti-windup keeps the overshoot small (${on.peak.toFixed(1)}% vs ${off.peak.toFixed(1)}%)`)
})

test('pid lesson: the controller reads the sensor, not the truth', async () => {
  const { makeWorld } = await import('../src/course/lessons/pid.js')
  const w = makeWorld({ tuning: 'PI', level: 0.3, demand: 40 })
  for (let i = 0; i < 20; i++) w.step(0.1)
  const t = w.byName('T101'), s = w.byName('LT101')
  assert.ok(Math.abs(s.value - t.level) < 1e-9, `sensor tracks level (${s.value} vs ${t.level})`)
  // a flatlined sensor must freeze the loop's feedback (real OT failure mode)
  s.failed = true
  const before = s.value
  t.vol = t.cap * 0.1; t.level = 0.1
  w.step(0.1)
  assert.equal(s.value, before, 'failed sensor flatlines')
})

test('no NaN/Infinity anywhere in lesson worlds after long simulated time', () => {
  for (const [id, L] of Object.entries(lessons)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      for (let k = 0; k < 1500; k++) w.step(0.1)   // 150 s per step
      for (const e of w.entities.values()) {
        for (const [key, v] of Object.entries(e)) {
          if (typeof v === 'number')
            assert.ok(Number.isFinite(v), `${id} step ${i}: ${e.name}.${key} = ${v}`)
        }
      }
      if (s.metrics) {
        for (const mt of s.metrics(w))
          assert.ok(!/NaN|Infinity/.test(String(mt.v)), `${id} step ${i}: metric ${mt.k}=${mt.v}`)
      }
    }
  }
})
