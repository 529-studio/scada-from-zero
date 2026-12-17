// Module 08: purdue + it-ot + stuxnet — contract & behavior tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'
import { makeWorld as mkP } from '../src/course/lessons/purdue.js'
import { makeWorld as mkI } from '../src/course/lessons/it-ot.js'
import { makeWorld as mkS } from '../src/course/lessons/stuxnet.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: purdue } = await import('../src/course/lessons/purdue.js')
const { default: itOt } = await import('../src/course/lessons/it-ot.js')
const { default: stuxnet } = await import('../src/course/lessons/stuxnet.js')

const LESSONS = [purdue, itOt, stuxnet]
const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

// ─── 1. contract ─────────────────────────────────────────────────────────────

test('module-08: default export shape, 4–6 steps, makeWorld exported', () => {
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
  assert.equal(purdue.id, 'purdue')
  assert.equal(itOt.id, 'it-ot')
  assert.equal(stuxnet.id, 'stuxnet')
})

test('module-08: fresh worlds, scene ids resolve with existing DRAW types, links resolvable, i18n keys present', () => {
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

test('module-08: no NaN/Infinity in any lesson world after long simulated time', () => {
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

// ─── 2. purdue behavior ──────────────────────────────────────────────────────

test('module-08 purdue: flat network lets IT write land on real output; segmented rejects it', () => {
  // flat: IT write (pump OFF sabotage at 10 s) lands → fill stops early
  {
    const w = mkP({ level: 0.45, pumpRunning: true, segMode: 'flat', itWriteAt: 10, itCmd: 'off' })
    const S = w.byName('SCADA'), T = w.byName('T101'), P = w.byName('P101')
    let peak = 0
    for (let k = 0; k < 600; k++) { w.step(0.1); peak = Math.max(peak, T.level) }
    assert.ok(S.itWriteLanded != null, 'flat: IT write landed')
    assert.equal(S.itRejected, null, 'flat: nothing rejected')
    assert.ok(peak < 0.65, `sabotage visible: fill stopped early (peak ${(peak * 100).toFixed(1)}%)`)
  }
  // segmented: same write rejected → process continues as designed
  {
    const w = mkP({ level: 0.45, pumpRunning: true, segMode: 'firewalled', itWriteAt: 10, itCmd: 'off' })
    const S = w.byName('SCADA'), T = w.byName('T101'), P = w.byName('P101')
    let peak = 0
    for (let k = 0; k < 600; k++) { w.step(0.1); peak = Math.max(peak, T.level) }
    assert.ok(S.itRejected != null, 'segmented: IT write rejected')
    assert.equal(S.itWriteLanded, null, 'segmented: nothing landed')
    assert.ok(peak >= 0.80, `process continues to design peak (peak ${(peak * 100).toFixed(1)}%)`)
  }
})

test('module-08 purdue: blast radius — flat reaches everything, segmented stays in one zone', () => {
  {
    const w = mkP({ level: 0.50, segMode: 'flat', probe: true })
    const R = w.byName('PROBE')
    for (let k = 0; k < 600; k++) w.step(0.1)
    assert.ok(R.reached.length >= 5, `flat: probe reaches many (got ${R.reached.length})`)
  }
  {
    const w = mkP({ level: 0.50, segMode: 'firewalled', probe: true })
    const R = w.byName('PROBE')
    for (let k = 0; k < 600; k++) w.step(0.1)
    assert.equal(R.reached.length, 1, 'segmented: probe stuck in entry zone')
  }
})

// ─── 3. it-ot behavior ───────────────────────────────────────────────────────

test('module-08 it-ot: IT task on PLC CPU stretches scan 100→400 ms and stalls control logic', () => {
  const w = mkI({ level: 0.30, demand: 25, itScanAt: 10, itScanSecs: 5, slowFactor: 4 })
  const IT = w.byName('IT'), C = w.byName('PLC')
  let runsBefore = null, runsAfter = null
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    if (IT.running && runsBefore == null) runsBefore = C._logicRuns ?? 0
    if (!IT.running && IT.endedAt != null && runsAfter == null) runsAfter = C._logicRuns ?? 0
  }
  assert.equal(IT.maxScanMs, 400, 'scan stretched to 400 ms')
  assert.ok(IT.startedAt >= 10 && IT.endedAt <= 16, `task ran 10–15 s (${IT.startedAt?.toFixed(1)}–${IT.endedAt?.toFixed(1)})`)
  // logic stalled: during 5 s window at 400 ms scan, logic runs ~1/4 as often (~13 of ~51)
  const runs = runsAfter - runsBefore
  assert.ok(runs <= 20, `logic runs slowed during task (${runs} ≲ 20 of 51)`)
})

test('module-08 it-ot: reboot freezes output OFF for the reboot window', () => {
  const w = mkI({ level: 0.55, demand: 25, pumpRunning: true, rebootAt: 10, rebootSecs: 8 })
  const T = w.byName('T101'), P = w.byName('P101'), C = w.byName('PLC')
  let l0 = null, l1 = null
  for (let k = 0; k < 600; k++) {
    w.step(0.1)
    if (w.t > 10.2 && l0 == null) l0 = T.level
    if (w.t > 17.5 && w.t < 18.5 && l1 == null) l1 = T.level
    if (w.t > 10.2 && w.t < 17.8) assert.equal(P.running, false, 'pump forced OFF during reboot')
  }
  assert.ok(C._rebootUntil != null, 'reboot happened')
  assert.ok(l1 < l0, `level fell during reboot (${l0} → ${l1})`)
})

// ─── 4. stuxnet behavior ─────────────────────────────────────────────────────

test('module-08 stuxnet: compromised logic never stops pump; HMI freezes → overflow nobody sees', () => {
  // healthy: HMI matches reality, hysteresis cuts at 80
  {
    const w = mkS({ level: 0.30, demand: 25 })
    const H = w.byName('HMI'), T = w.byName('T101')
    let peak = 0
    for (let k = 0; k < 600; k++) { w.step(0.1); peak = Math.max(peak, T.level) }
    assert.ok(peak < 0.82, `healthy hysteresis cuts at ~80 (peak ${(peak * 100).toFixed(1)}%)`)
    assert.ok(Math.abs(H.real - H.display) < 0.02, 'healthy: display matches reality')
  }
  // compromised: pump ON forever, tank caps, HMI frozen at compromise value
  {
    const w = mkS({ level: 0.30, demand: 25, compromiseAt: 10 })
    const H = w.byName('HMI'), T = w.byName('T101'), S = w.byName('SPILL'), P = w.byName('P101')
    let cap = null
    for (let k = 0; k < 600; k++) {
      w.step(0.1)
      if (w.t > 10.2) assert.equal(P.running, true, 'compromised logic never cuts pump')
      if (cap === null && T.level >= 0.999) cap = w.t
    }
    assert.ok(cap !== null && cap < 50, `overflow happens (cap=${cap?.toFixed(1)})`)
    assert.ok(H.compromised, 'HMI compromised')
    assert.ok(H.display < 0.5 && H.real >= 0.999, `HMI frozen at ${(H.display * 100).toFixed(0)}% while real is 100%`)
    assert.ok(S.spilled > 20, `spill measured (${S.spilled.toFixed(0)} L)`)
  }
})

test('module-08 stuxnet: MITM display mismatch is detectable (real vs display divergence)', () => {
  const w = mkS({ level: 0.55, demand: 25, pumpRunning: true, compromiseAt: 10 })
  const H = w.byName('HMI')
  for (let k = 0; k < 600; k++) w.step(0.1)
  const divergence = Math.abs(H.real - H.display) * 100
  assert.ok(H.compromised, 'HMI taken at compromise time')
  assert.ok(divergence > 20, `divergence detectable (${divergence.toFixed(0)} points)`)
})

// ─── 5. registry ─────────────────────────────────────────────────────────────

test('module-08: all three lessons ready in course index', async () => {
  const { modules } = await import('../src/course/index.js')
  const m8 = modules.find(m => m.lessons.some(l => ['purdue', 'it-ot', 'stuxnet'].includes(l.id)))
  assert.ok(m8, 'module 08 exists')
  for (const id of ['purdue', 'it-ot', 'stuxnet']) {
    const l = m8.lessons.find(l => l.id === id)
    assert.ok(l?.ready, `${id} ready`)
  }
})
