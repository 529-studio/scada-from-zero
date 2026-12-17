// Module 06: interlocks + failsafe + handover — contract & behavior tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'
import { makeWorld as mkI } from '../src/course/lessons/interlocks.js'
import { makeWorld as mkF } from '../src/course/lessons/failsafe.js'
import { makeWorld as mkH } from '../src/course/lessons/handover.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: interlocks } = await import('../src/course/lessons/interlocks.js')
const { default: failsafe } = await import('../src/course/lessons/failsafe.js')
const { default: handover } = await import('../src/course/lessons/handover.js')

const LESSONS = [interlocks, failsafe, handover]
const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

// ─── 1. contract ─────────────────────────────────────────────────────────────

test('module-06: default export shape, 4–6 steps, makeWorld exported', () => {
  for (const L of LESSONS) {
    assert.equal(L.level, 'beginner', `${L.id}: level beginner`)
    assert.ok(typeof L.makeWorld === 'function', `${L.id}: makeWorld exported`)
    assert.ok(Array.isArray(L.goals) && L.goals.length >= 2, `${L.id}: goals`)
    assert.ok(L.steps.length >= 4 && L.steps.length <= 6, `${L.id}: ${L.steps.length} steps in [4,6]`)
    for (const [i, s] of L.steps.entries()) {
      assert.ok(['problem', 'solution', 'technique', 'pitfall'].includes(s.chapter), `${L.id} step ${i}: chapter`)
      assert.ok(s.short && s.title && s.body.length >= 1 && s.callout?.text, `${L.id} step ${i}: fields`)
      assert.ok(typeof s.world === 'function' && typeof s.scene === 'function' && typeof s.metrics === 'function', `${L.id} step ${i}: fns`)
      assert.ok(['insight', 'tip', 'warn'].includes(s.callout.kind), `${L.id} step ${i}: callout kind`)
      for (const p of s.body) rich(p)
      rich(s.callout.text)
    }
  }
  assert.equal(interlocks.id, 'interlocks')
  assert.equal(failsafe.id, 'failsafe')
  assert.equal(handover.id, 'handover')
})

test('module-06: fresh worlds, scene ids resolve with existing DRAW types, links resolvable, i18n keys present', () => {
  for (const L of LESSONS) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      assert.ok(w instanceof World)
      const spec = s.scene(w)
      const ids = new Set(spec.entities.map(e => e.id))
      for (const e of spec.entities) {
        assert.ok(DRAW.has(e.type), `${L.id} step ${i}: type '${e.type}' is a DRAW key`)
        const live = w.byName(e.id)
        assert.ok(live, `${L.id} step ${i}: scene id '${e.id}' resolves in world`)
        assert.equal(live.name, e.id, `${L.id} step ${i}: scene id === entity name`)
      }
      for (const l of spec.links) {
        assert.ok(ids.has(l.from) && ids.has(l.to), `${L.id} step ${i}: link ${l.from}->${l.to} resolvable`)
      }
      for (const m of s.metrics(w)) {
        assert.ok(vi.metrics[m.k], `${L.id} step ${i}: metric '${m.k}' in vi.metrics`)
        assert.ok(en.metrics[m.k], `${L.id} step ${i}: metric '${m.k}' in en.metrics`)
        assert.ok(!/NaN|Infinity/.test(String(m.v)), `${L.id} step ${i}: metric ${m.k} sane`)
      }
    }
  }
})

test('module-06: no NaN/Infinity in any lesson world after long simulated time', () => {
  for (const L of LESSONS) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      for (let k = 0; k < 1500; k++) w.step(0.1)   // 150 s per step
      for (const e of w.entities.values()) {
        for (const [key, v] of Object.entries(e)) {
          if (typeof v === 'number')
            assert.ok(Number.isFinite(v), `${L.id} step ${i}: ${e.name}.${key} = ${v}`)
        }
      }
      for (const mt of s.metrics(w))
        assert.ok(!/NaN|Infinity/.test(String(mt.v)), `${L.id} step ${i}: metric ${mt.k}=${mt.v}`)
    }
  }
})

// ─── 2. interlocks behavior ──────────────────────────────────────────────────

test('module-06 interlocks: software-only stuck output overflows; hardwired HH cuts with zero spill', () => {
  // software-only: pump stuck ON at level 90 → cap ~5.3 s, big spill
  {
    const w = mkI({ level: 0.90, demand: 25, plcStuck: true })
    const T = w.byName('T101'), S = w.byName('SPILL')
    let cap = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      if (cap === null && T.level >= 0.999) cap = w.t
    }
    assert.ok(cap !== null && cap < 8, `stuck ON caps fast (cap=${cap})`)
    assert.ok(S.spilled > 80, `software-only spills a lot (${S.spilled.toFixed(0)} L)`)
  }
  // hardwired HH float 90% cuts despite stuck output → no spill
  {
    const w = mkI({ level: 0.87, demand: 25, plcStuck: true, hardHH: true, hh: 90 })
    const T = w.byName('T101'), S = w.byName('SPILL'), K = w.byName('K1')
    for (let k = 0; k < 600; k++) w.step(0.1)
    assert.equal(K.tripped, true, 'K1 tripped at HH')
    assert.ok(K.tripAt < 3, `hard HH trips fast (t=${K.tripAt?.toFixed(1)})`)
    assert.ok(S.spilled < 0.5, `no spill with hard interlock (${S.spilled} L)`)
    assert.ok(T.level <= 0.91, `level stops near HH (${(T.level * 100).toFixed(1)}%)`)
  }
})

test('module-06 interlocks: E-stop trips instantly; latched until manual reset with condition cleared', () => {
  const w = mkI({ level: 0.60, demand: 25, pumpMax: 0.6, eStopAt: 5, latched: true, resetAt: 20 })
  const T = w.byName('T101'), P = w.byName('P101'), K = w.byName('K1')
  let trip = null, reset = null, onAfter = null, offBetween = false
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    if (trip === null && K.estop) trip = w.t
    if (K.estop && !P.running && w.t > trip + 0.5 && w.t < 19) offBetween = true
    if (reset === null && K.resetDone) reset = w.t
    if (reset !== null && onAfter === null && P.running) onAfter = w.t
  }
  assert.ok(Math.abs(trip - 5) < 0.15, `E-stop trips at 5 s (t=${trip?.toFixed(1)})`)
  assert.ok(offBetween, 'pump stays OFF while latched (5–20 s)')
  assert.ok(Math.abs(reset - 20) < 0.15, 'reset only at resetAt')
  assert.ok(Math.abs(onAfter - 20) < 0.15, 'pump restarts right after reset')
  // before reset: pump must not restart by itself (no auto-restart)
  const w2 = mkI({ level: 0.60, demand: 25, pumpMax: 0.6, eStopAt: 5, latched: true })
  const P2 = w2.byName('P101'), K2 = w2.byName('K1')
  for (let k = 0; k < 600; k++) {
    w2.step(0.1)
    if (w2.t > 5.2) {                              // after E-stop moment
      assert.equal(P2.running, false, 'latched: no auto-restart without reset')
      assert.equal(K2.tripped, true, 'latched stays tripped')
    }
  }
})

// ─── 3. failsafe behavior ────────────────────────────────────────────────────

test('module-06 failsafe: naive 0 mA → pump ON forever → overflow; detected → fail-safe cut', () => {
  // naive: wire break at 0 mA read as 0% → pump ON, tank overflows
  {
    const w = mkF({ level: 0.55, demand: 25, fault: 'break', naive: true })
    const T = w.byName('T101'), P = w.byName('P101'), S = w.byName('SPILL'), A = w.byName('AIT')
    let cap = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      assert.equal(A.mA, 0, 'broken loop reads 0 mA')
      assert.equal(P.running, true, 'naive PLC keeps pump ON')
      if (cap === null && T.level >= 0.999) cap = w.t
    }
    assert.ok(cap !== null && cap < 30, `naive overflows (cap=${cap?.toFixed(1)})`)
    assert.ok(S.spilled > 60, `spill measured (${S.spilled.toFixed(0)} L)`)
  }
  // safe: out-of-range detected → quality Bad → pump cut immediately
  {
    const w = mkF({ level: 0.55, demand: 25, fault: 'break', safe: true })
    const A = w.byName('AIT'), P = w.byName('P101'), S = w.byName('SPILL'), T = w.byName('T101')
    const l0 = T.level
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      assert.equal(P.running, false, 'fail-safe cuts pump on Bad quality')
    }
    assert.ok(A.detected, 'fault detected')
    assert.match(A.quality, /Bad/, 'quality flags Bad')
    assert.equal(S.spilled, 0, 'no spill')
    assert.ok(Math.abs(T.level - l0) < 0.02, 'level holds (drain balances evaporation-free off state)')
  }
})

test('module-06 failsafe: power loss → pump OFF (de-energize-to-trip), no overflow', () => {
  const w = mkF({ level: 0.55, demand: 25, powerLossAt: 10 })
  const T = w.byName('T101'), P = w.byName('P101'), S = w.byName('SPILL'), L = w.byName('PLC1')
  let peak = 0
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    peak = Math.max(peak, T.level)
    if (w.t > 10.2) assert.equal(P.running, false, 'pump OFF after power loss')
  }
  assert.equal(L.powerLost, true)
  assert.ok(S.spilled === 0, 'no spill')
  assert.ok(peak < 0.85, `no overflow after power loss (peak ${(peak * 100).toFixed(1)}%)`)
})

test('module-06 failsafe: hold-last-value hides the fault — pump ON, overflow like naive', () => {
  const w = mkF({ level: 0.55, demand: 25, fault: 'break', holdLast: true, naive: true })
  const T = w.byName('T101'), P = w.byName('P101'), S = w.byName('SPILL')
  let cap = null
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    assert.equal(P.running, true, 'held value keeps pump ON')
    if (cap === null && T.level >= 0.999) cap = w.t
  }
  assert.ok(cap !== null && cap < 30, `hold-last overflows (cap=${cap?.toFixed(1)})`)
  assert.ok(S.spilled > 60, `hold-last spill (${S.spilled.toFixed(0)} L)`)
})

// ─── 4. handover behavior ────────────────────────────────────────────────────

test('module-06 handover: naive MAN→AUTO bumps output hard; bumpless keeps output continuous', () => {
  // naive: PID starts from zero → output jumps 60 → ~11 (bump ~49%)
  {
    const w = mkH({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 10, mode: 'AUTO' }], bumpless: false })
    const S = w.byName('TK1')
    let outAt = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      if (w.t >= 10.15 && outAt === null) outAt = S.output
    }
    assert.ok(outAt < 30, `naive output drops right after transfer (${outAt?.toFixed(0)}%)`)
    assert.ok(S.maxBump > 40, `naive bump recorded (${S.maxBump.toFixed(0)}%)`)
  }
  // bumpless: output continuous through the transfer
  {
    const w = mkH({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 10, mode: 'AUTO' }], bumpless: true })
    const S = w.byName('TK1')
    for (let k = 0; k < 600; k++) w.step(0.1)
    assert.ok(S.maxBump < 3, `bumpless bump ~0 (${S.maxBump.toFixed(1)}%)`)
  }
})

test('module-06 handover: AUTO→MAN transfers output continuously (3 transfers, max bump small)', () => {
  const w = mkH({
    level: 0.40, demand: 25, manOutput: 60,
    transfers: [{ at: 10, mode: 'AUTO' }, { at: 20, mode: 'MAN' }, { at: 35, mode: 'AUTO' }],
    bumpless: true,
  })
  const S = w.byName('TK1')
  for (let k = 0; k < 600; k++) w.step(0.1)
  assert.ok(S.maxBump < 5, `all three transfers bumpless (max ${S.maxBump.toFixed(1)}%)`)
  assert.equal(S.mode, 'AUTO')
})

test('module-06 handover: bumpless still overshoots when transfer happens far from setpoint', () => {
  const w = mkH({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 2, mode: 'AUTO' }], bumpless: true })
  const T = w.byName('T101'), S = w.byName('TK1')
  let peak = 0
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    peak = Math.max(peak, T.level)
  }
  assert.ok(S.maxBump < 3, `no bump at transfer (${S.maxBump.toFixed(1)}%)`)
  assert.ok(peak > 0.72, `but overshoot from large initial error (peak ${(peak * 100).toFixed(1)}%)`)
})

// ─── 5. registry ─────────────────────────────────────────────────────────────

test('module-06: all three lessons ready in course index', async () => {
  const { modules } = await import('../src/course/index.js')
  const m6 = modules.find(m => m.lessons.some(l => ['interlocks', 'failsafe', 'handover'].includes(l.id)))
  assert.ok(m6, 'module 06 exists')
  for (const id of ['interlocks', 'failsafe', 'handover']) {
    const l = m6.lessons.find(l => l.id === id)
    assert.ok(l?.ready, `${id} ready`)
  }
})
