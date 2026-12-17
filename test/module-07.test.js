// Module 07: stale-watchdog + redundant-plc + scada-failover — contract & behavior
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'
import { makeWorld as mkW } from '../src/course/lessons/stale-watchdog.js'
import { makeWorld as mkR } from '../src/course/lessons/redundant-plc.js'
import { makeWorld as mkF } from '../src/course/lessons/scada-failover.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: staleWatchdog } = await import('../src/course/lessons/stale-watchdog.js')
const { default: redundantPlc } = await import('../src/course/lessons/redundant-plc.js')
const { default: scadaFailover } = await import('../src/course/lessons/scada-failover.js')

const LESSONS = [staleWatchdog, redundantPlc, scadaFailover]
const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

// ─── 1. contract ─────────────────────────────────────────────────────────────

test('module-07: default export shape, 4–6 steps, makeWorld exported', () => {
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
  assert.equal(staleWatchdog.id, 'stale-watchdog')
  assert.equal(redundantPlc.id, 'redundant-plc')
  assert.equal(scadaFailover.id, 'scada-failover')
})

test('module-07: fresh worlds, scene ids resolve with existing DRAW types, links resolvable, i18n keys present', () => {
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

test('module-07: no NaN/Infinity in any lesson world after long simulated time', () => {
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

// ─── 2. stale-watchdog behavior ──────────────────────────────────────────────

test('module-07 watchdog: frozen link → pump ON forever → overflow; watchdog 3 s cuts before cap', () => {
  // without watchdog: comms die at 10 s, display frozen mid-band, pump ON, overflow
  {
    const w = mkW({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, frozenAt: 10, naive: false })
    const T = w.byName('T101'), S = w.byName('SCADA'), P = w.byName('P101'), SP = w.byName('SPILL')
    let cap = null, frozenDisplay = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      if (w.t > 10.5 && frozenDisplay == null) frozenDisplay = S.display
      if (frozenDisplay != null) assert.equal(S.display, frozenDisplay, 'display frozen after comms death')
      if (cap === null && T.level >= 0.999) cap = w.t
    }
    assert.ok(cap !== null && cap < 35, `no watchdog overflows (cap=${cap?.toFixed(1)})`)
    assert.ok(SP.spilled > 50, `spill measured (${SP.spilled.toFixed(0)} L)`)
  }
  // watchdog 3 s: quality Bad → pump cut → no overflow
  {
    const w = mkW({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, frozenAt: 10, watchdog: true, wdtTimeout: 3, naive: false })
    const T = w.byName('T101'), S = w.byName('SCADA'), P = w.byName('P101'), SP = w.byName('SPILL')
    let badAt = null, cutAt = null, peak = 0
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      peak = Math.max(peak, T.level)
      if (badAt === null && S.quality !== 'Good') badAt = w.t
      if (S.quality !== 'Good' && cutAt === null && !P.running) cutAt = w.t
    }
    assert.ok(badAt !== null && badAt < 15, `watchdog flags Bad fast (t=${badAt?.toFixed(1)})`)
    assert.ok(Math.abs(badAt - cutAt) < 0.2, 'fail-safe cut right at Bad')
    assert.equal(SP.spilled, 0, 'no spill with watchdog')
    assert.ok(peak < 0.75, `level stays well below cap (peak ${(peak * 100).toFixed(1)}%)`)
  }
})

test('module-07 watchdog: long timeout ≈ no watchdog; stuck sensor defeats comms watchdog', () => {
  // timeout 30 s: overflow happens before Bad
  {
    const w = mkW({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, frozenAt: 10, watchdog: true, wdtTimeout: 30, naive: false })
    const T = w.byName('T101'), S = w.byName('SCADA')
    let cap = null, badAt = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      if (cap === null && T.level >= 0.999) cap = w.t
      if (badAt === null && S.quality !== 'Good') badAt = w.t
    }
    assert.ok(cap < badAt, `cap (${cap?.toFixed(1)}) happens before Bad (${badAt?.toFixed(1)})`)
  }
  // stuck sensor + healthy comms: watchdog stays Good, overflow anyway
  {
    const w = mkW({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, sensorStuckAt: 10, watchdog: true, wdtTimeout: 3, naive: false })
    const T = w.byName('T101'), S = w.byName('SCADA')
    let cap = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      assert.equal(S.quality, 'Good', 'comms watchdog blind to stuck sensor (fresh data keeps flowing)')
      if (cap === null && T.level >= 0.999) cap = w.t
    }
    assert.ok(cap !== null && cap < 35, `stuck sensor overflows despite watchdog (cap=${cap?.toFixed(1)})`)
  }
})

// ─── 3. redundant-plc behavior ───────────────────────────────────────────────

test('module-07 redundant: hot-standby with sync = bumpless failover; without sync = bump', () => {
  // sync: pump state continuous through failover, process unaffected
  {
    const w = mkR({ level: 0.30, demand: 25, primaryFailAt: 10, bumpMs: 500 })
    const T = w.byName('T101'), R = w.byName('RED'), P = w.byName('P101')
    let peak = 0, failover = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      peak = Math.max(peak, T.level)
      if (failover === null && R.leader === 'B') failover = w.t
    }
    assert.equal(R.leader, 'B', 'backup took over')
    assert.ok(failover !== null && failover < 12, `failover fast (t=${failover?.toFixed(1)})`)
    assert.equal(R.bump, 0, 'bumpless: pump state continuous')
    assert.ok(peak < 0.82, `hysteresis still controls after failover (peak ${(peak * 100).toFixed(1)}%)`)
  }
  // no sync: backup takes over with stale state → pump drops ON→OFF (bump 1)
  {
    const w = mkR({ level: 0.30, demand: 25, primaryFailAt: 10, bumpMs: 500, sync: false })
    const R = w.byName('RED'), P = w.byName('P101')
    let onBefore = false, offAfter = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      if (w.t > 9 && w.t < 10) onBefore = P.running
      if (w.t > 10.6 && offAfter === null && !P.running) offAfter = w.t
    }
    assert.equal(onBefore, true, 'pump ON before failover')
    assert.ok(offAfter !== null, 'pump forced OFF by stale backup (bump)')
    assert.equal(R.bump, 1, 'bump recorded')
  }
})

test('module-07 redundant: no heartbeat → silent failure, output frozen forever', () => {
  const w = mkR({ level: 0.30, demand: 25, primaryFailAt: 10, monitorPrimary: false })
  const T = w.byName('T101'), R = w.byName('RED'), P = w.byName('P101')
  let everSwitched = false
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    if (R.leader === 'B') everSwitched = true
  }
  assert.equal(everSwitched, false, 'backup never takes over without heartbeat')
  assert.equal(R.leader, 'A', 'leader stuck on dead primary')
  assert.equal(T.level, 1, 'pump frozen ON → tank fills to cap (uncontrolled)')
  assert.equal(P.running, true, 'pump never released')
})

// ─── 4. scada-failover behavior ──────────────────────────────────────────────

test('module-07 failover: server A dies → client switches to B in ~2 s; no pair → frozen screen + overflow', () => {
  // paired: client fails over, gap ~2 s, data resumes
  {
    const w = mkF({ level: 0.30, demand: 25, serverFailAt: 10 })
    const C = w.byName('HMI'), T = w.byName('T101')
    let sw = null, peak = 0
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      peak = Math.max(peak, T.level)
      if (sw === null && C.active === 'B') sw = w.t
    }
    assert.equal(C.active, 'B', 'client failed over to B')
    assert.ok(sw !== null && sw >= 12 && sw < 13, `failover after 2 s timeout (t=${sw?.toFixed(1)})`)
    assert.ok(C.gapEnd - C.gapStart < 2.5, `blind gap bounded (gap=${(C.gapEnd - C.gapStart).toFixed(1)} s)`)
    assert.ok(peak < 0.62, `monitoring resumed (peak ${(peak * 100).toFixed(1)}%)`)
  }
  // unpaired: client stuck on dead server, pump frozen ON, overflow
  {
    const w = mkF({ level: 0.30, demand: 25, serverFailAt: 10, paired: false })
    const C = w.byName('HMI'), T = w.byName('T101')
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      assert.equal(C.active, 'A', 'no backup: client stuck on A')
    }
    assert.equal(T.level, 1, 'frozen screen → uncontrolled fill → cap')
  }
})

test('module-07 failover: buffered client recovers the gap; unbuffered marks it lost', () => {
  {
    const w = mkF({ level: 0.30, demand: 25, serverFailAt: 10, buffered: true })
    const C = w.byName('HMI')
    for (let k = 0; k < 600; k++) w.step(0.1)
    assert.ok(C.gapEnd != null, 'gap closed')
    assert.ok(C.gapRecovered > 0, 'buffered: gap recovered')
    assert.equal(C.gapLost, 0, 'buffered: nothing lost')
  }
  {
    const w = mkF({ level: 0.30, demand: 25, serverFailAt: 10, buffered: false })
    const C = w.byName('HMI')
    for (let k = 0; k < 600; k++) w.step(0.1)
    assert.ok(C.gapLost > 0, 'unbuffered: gap lost')
    assert.equal(C.gapRecovered, 0, 'unbuffered: nothing recovered')
  }
})

// ─── 5. registry ─────────────────────────────────────────────────────────────

test('module-07: all three lessons ready in course index', async () => {
  const { modules } = await import('../src/course/index.js')
  const m7 = modules.find(m => m.lessons.some(l => ['stale-watchdog', 'redundant-plc', 'scada-failover'].includes(l.id)))
  assert.ok(m7, 'module 07 exists')
  for (const id of ['stale-watchdog', 'redundant-plc', 'scada-failover']) {
    const l = m7.lessons.find(l => l.id === id)
    assert.ok(l?.ready, `${id} ready`)
  }
})
