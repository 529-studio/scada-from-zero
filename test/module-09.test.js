// Module 09: design-water + design-bottling + design-interview — contract & behavior
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'
import { makeWorld as mkW } from '../src/course/lessons/design-water.js'
import { makeWorld as mkB } from '../src/course/lessons/design-bottling.js'
import { makeWorld as mkI } from '../src/course/lessons/design-interview.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: designWater } = await import('../src/course/lessons/design-water.js')
const { default: designBottling } = await import('../src/course/lessons/design-bottling.js')
const { default: designInterview } = await import('../src/course/lessons/design-interview.js')

const LESSONS = [designWater, designBottling, designInterview]
const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

// ─── 1. contract ─────────────────────────────────────────────────────────────

test('module-09: default export shape, 4–6 steps, makeWorld exported', () => {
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
  assert.equal(designWater.id, 'design-water')
  assert.equal(designBottling.id, 'design-bottling')
  assert.equal(designInterview.id, 'design-interview')
})

test('module-09: fresh worlds, scene ids resolve with existing DRAW types, links resolvable, i18n keys present', () => {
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

test('module-09: no NaN/Infinity in any lesson world after long simulated time', () => {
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

// ─── 2. design-water behavior ────────────────────────────────────────────────

test('module-09 design-water: single pump has no redundancy; duty-standby reports 4.0 L/s installed', () => {
  {
    const w = mkW({ level: 0.55, demand: 25, spec: true, mode: 'single' })
    const S = w.byName('SPEC')
    for (let k = 0; k < 300; k++) w.step(0.1)
    assert.equal(S.installed, 2.0, 'single pump: 2.0 L/s installed')
    assert.equal(S.redundancy, false, 'single pump: no redundancy')
  }
  {
    const w = mkW({ level: 0.55, demand: 25, pumps: 2, spec: true, mode: 'duty-standby' })
    const S = w.byName('SPEC'), P2 = w.byName('P102')
    for (let k = 0; k < 300; k++) w.step(0.1)
    assert.equal(S.installed, 4.0, 'duty-standby: 4.0 L/s installed')
    assert.equal(S.redundancy, true, 'duty-standby: redundancy flag')
    assert.equal(P2.running, false, 'standby waits (not running)')
  }
})

test('module-09 design-water: pump failure — single dies to LO; auto-standby rescues and holds band', () => {
  // single pump fails at t=10 → level falls, hits LO ~40% after ~70 s, nothing rescues
  {
    const w = mkW({ level: 0.80, demand: 100, pumps: 1, spec: true, mode: 'single', pumpFailAt: 10 })
    const T = w.byName('T101'), P = w.byName('P101')
    let lo = null
    for (let k = 0; k < 1500; k++) {
      w.step(0.1)
      if (w.t > 10.2) assert.equal(P.running, false, 'failed pump never restarts')
      if (lo === null && T.level <= 0.40) lo = w.t
    }
    assert.ok(lo !== null && lo > 60 && lo < 100, `single: level falls to LO at ${lo?.toFixed(1)} s`)
    assert.ok(T.level < 0.20, `no rescue — tank keeps draining (final ${(T.level * 100).toFixed(1)}%)`)
  }
  // duty-standby with autoStandby: P102 starts when LO reached, level recovers, band held
  {
    const w = mkW({ level: 0.80, demand: 100, pumps: 2, spec: true, mode: 'duty-standby', autoStandby: true, pumpFailAt: 10 })
    const T = w.byName('T101'), P2 = w.byName('P102')
    let p2on = null, peak = 0
    for (let k = 0; k < 1500; k++) {
      w.step(0.1)
      peak = Math.max(peak, T.level)
      if (p2on === null && P2.running) p2on = w.t
    }
    assert.ok(p2on !== null && p2on > 60, `standby starts when control needs it (t=${p2on?.toFixed(1)})`)
    assert.ok(peak < 0.82, `band still held after failover (peak ${(peak * 100).toFixed(1)}%)`)
    assert.ok(T.level > 0.40, `tank recovered (final ${(T.level * 100).toFixed(1)}%)`)
  }
})

// ─── 3. design-bottling behavior ─────────────────────────────────────────────

test('module-09 design-bottling: throughput limited by filler cadence; timer mode wastes product', () => {
  // position mode: nearly all bottles filled
  {
    const w = mkB({ lineRunning: true, pumpRunning: true, autoControl: true })
    const C = w.byName('C101')
    for (let k = 0; k < 900; k++) w.step(0.1)
    assert.ok(C.produced >= 30, `line produces (${C.produced} bottles)`)
    assert.ok(C.filled / C.produced > 0.95, `position mode: almost all filled (${C.filled}/${C.produced})`)
  }
  // timer mode (blind): most bottles miss the fill, product wasted
  {
    const w = mkB({ lineRunning: true, pumpRunning: true, blind: true, level: 0.8 })
    const C = w.byName('C101'), F = w.byName('F101')
    for (let k = 0; k < 900; k++) w.step(0.1)
    assert.ok(C.filled / C.produced < 0.5, `timer mode: most bottles miss fill (${C.filled}/${C.produced})`)
    assert.ok(F.wasted > 10, `product wasted (${F.wasted.toFixed(0)} L)`)
  }
})

test('module-09 design-bottling: LL interlock stops line at ~15% and restarts at ~30%', () => {
  const w = mkB({ lineRunning: true, pumpRunning: true, autoControl: true, level: 0.18 })
  const C = w.byName('C101'), T = w.byName('T101')
  let stops = [], restarts = [], minL = 100
  let prevRun = true
  for (let k = 0; k < 1800; k++) {
    w.step(0.1)
    minL = Math.min(minL, T.level)
    if (prevRun && !C.running) stops.push({ t: w.t, level: T.level })
    if (!prevRun && C.running) restarts.push({ t: w.t, level: T.level })
    prevRun = C.running
  }
  assert.ok(stops.length >= 2, `interlock cycles (${stops.length} stops)`)
  assert.ok(stops[0].level <= 0.16, `stops at LL ~15% (${(stops[0].level * 100).toFixed(1)}%)`)
  assert.ok(restarts[0].level >= 0.28, `restarts at LLreset ~30% (${(restarts[0].level * 100).toFixed(1)}%)`)
  assert.ok(minL >= 0.13, `level never crashes to 0 (${(minL * 100).toFixed(1)}%)`)
})

// ─── 4. design-interview behavior ────────────────────────────────────────────

test('module-09 design-interview: stuck relay overflows a "good" answer; complete design scores 4/4', () => {
  // stuck relay: logic can't cut pump → cap at ~24 s, big spill
  {
    const w = mkI({ level: 0.55, demand: 25, mode: 'auto', stuckRelay: true, score: true })
    const T = w.byName('T101'), S = w.byName('SPILL'), P = w.byName('P101')
    let cap = null
    for (let k = 0; k < 900; k++) {
      w.step(0.1)
      assert.equal(P.running, true, 'stuck relay keeps pump ON regardless of logic')
      if (cap === null && T.level >= 0.999) cap = w.t
    }
    assert.ok(cap !== null && cap < 30, `stuck relay overflows (cap=${cap?.toFixed(1)})`)
    assert.ok(S.spilled > 50, `spill measured (${S.spilled.toFixed(0)} L)`)
  }
  // complete design: 4/4 and process stays in band
  {
    const w = mkI({ level: 0.55, demand: 25, mode: 'auto', watchdog: true, redundancy: true, alarm: true, score: true })
    const S = w.byName('SCORE'), T = w.byName('T101')
    let peak = 0
    for (let k = 0; k < 900; k++) { w.step(0.1); peak = Math.max(peak, T.level) }
    assert.equal(S.score, 4, `complete design scores 4/4 (got ${S.score})`)
    assert.ok(peak < 0.82, `process in band (peak ${(peak * 100).toFixed(1)}%)`)
  }
})

// ─── 5. registry ─────────────────────────────────────────────────────────────

test('module-09: all three lessons ready in course index', async () => {
  const { modules } = await import('../src/course/index.js')
  const m9 = modules.find(m => m.lessons.some(l => ['design-water', 'design-bottling', 'design-interview'].includes(l.id)))
  assert.ok(m9, 'module 09 exists')
  for (const id of ['design-water', 'design-bottling', 'design-interview']) {
    const l = m9.lessons.find(l => l.id === id)
    assert.ok(l?.ready, `${id} ready`)
  }
})
