// Module 01b: sensors-actuators + manual-auto lessons — contract & behavior tests
// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: sensors } = await import('../src/course/lessons/sensors-actuators.js')
const { default: manual } = await import('../src/course/lessons/manual-auto.js')

const LESSONS = [sensors, manual]

// ─── 1. structure: default export shape, step count, fresh worlds ────────────

test('module-01b: default export shape, 5–6 steps, makeWorld exported', () => {
  for (const L of LESSONS) {
    assert.equal(L.level, 'beginner', `${L.id}: level beginner`)
    assert.ok(Array.isArray(L.goals) && L.goals.length >= 2, `${L.id}: goals`)
    assert.ok(L.steps.length >= 5 && L.steps.length <= 6, `${L.id}: ${L.steps.length} steps in [5,6]`)
    for (const [i, s] of L.steps.entries()) {
      assert.ok(['problem', 'solution', 'technique', 'pitfall'].includes(s.chapter), `${L.id} step ${i}: chapter`)
      assert.ok(s.short && s.title && s.body.length >= 1 && s.callout?.text, `${L.id} step ${i}: short/title/body/callout`)
      assert.ok(typeof s.world === 'function' && typeof s.scene === 'function' && typeof s.metrics === 'function', `${L.id} step ${i}: world/scene/metrics fns`)
    }
  }
  assert.equal(sensors.id, 'sensors-actuators')
  assert.equal(manual.id, 'manual-auto')
})

test('module-01b: every step.world() produces a fresh, independent world', async () => {
  const { World } = await import('../src/engine/sim.js')
  for (const L of LESSONS) {
    // fresh world per call, state does not leak between invocations
    const w1 = L.steps[0].world()
    const w2 = L.steps[0].world()
    assert.ok(w1 instanceof World && w2 instanceof World)
    assert.notEqual(w1, w2, `${L.id}: separate world instances`)
    assert.notEqual(w1.byName('T101'), w2.byName('T101'), `${L.id}: separate tank instances`)
    assert.equal(w1.byName('P101').running, w2.byName('P101').running, `${L.id}: same initial state`)
    for (const [i, s] of L.steps.entries()) {
      const a = s.world(), b = s.world()
      assert.equal(a.byName('PLC').scans, 0, `${L.id} step ${i}: fresh scans`)
      assert.equal(a.byName('T101').level, b.byName('T101').level, `${L.id} step ${i}: deterministic initial level`)
      assert.notEqual(a.byName('T101'), b.byName('T101'), `${L.id} step ${i}: fresh tank instance`)
    }
  }
})

// ─── 2. scene & metrics & sanitizer contract ─────────────────────────────────

test('module-01b: every link endpoint resolves; metric keys exist in vi+en; scene id === world name', () => {
  for (const L of LESSONS) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      const spec = s.scene(w)
      assert.ok(spec.entities.length >= 4, `${L.id} step ${i}: has entities`)
      const ids = new Set(spec.entities.map(e => e.id))
      for (const e of spec.entities) {
        const live = w.byName(e.id)
        assert.ok(live, `${L.id} step ${i}: scene id '${e.id}' resolves in world (id must equal entity name)`)
        assert.equal(live.name, e.id, `${L.id} step ${i}: scene id === entity name`)
      }
      for (const l of spec.links) {
        assert.ok(ids.has(l.from) && ids.has(l.to), `${L.id} step ${i}: link ${l.from}->${l.to} resolvable`)
      }
      for (const m of s.metrics(w)) {
        assert.ok(vi.metrics[m.k], `${L.id} step ${i}: metric '${m.k}' in vi.metrics`)
        assert.ok(en.metrics[m.k], `${L.id} step ${i}: metric '${m.k}' in en.metrics`)
      }
      for (const p of s.body) rich(p)
      rich(s.callout.text)
    }
  }
})

test('module-01b: metrics are computed from live sim state, not constants', () => {
  const s0 = sensors.steps[0]
  const w = s0.world()
  const before = s0.metrics(w).find(m => m.k === 'level').v
  w.byName('T101').level = 0.99
  const after = s0.metrics(w).find(m => m.k === 'level').v
  assert.notEqual(before, after, 'level metric follows world state')
  const wm = manual.steps[0].world()
  const manRow = manual.steps[0].metrics(wm).find(m => m.k === 'mode').v
  assert.equal(manRow, 'MAN', 'mode metric reflects PLC mode')
  wm.byName('PLC').mode = 'auto'
  assert.equal(manual.steps[0].metrics(wm).find(m => m.k === 'mode').v, 'AUTO')
})

// ─── 3. sensors-actuators: sensor→PLC→actuator behavior ──────────────────────

test('sensors: LSL tracks tank level each scan', () => {
  const w = sensors.steps[0].world()
  const t = w.byName('T101'), s = w.byName('LSL')
  assert.ok(Math.abs(s.value - 0.5) < 1e-9, `primed at initial level (${s.value})`)
  t.level = 0.66; t.vol = t.cap * 0.66
  w.step(0.1)
  assert.ok(Math.abs(s.value - t.level) < 1e-9, `sensor mirrors tank level (${s.value} vs ${t.level})`)
  t.level = 0.11; t.vol = t.cap * 0.11
  w.step(0.1)
  assert.ok(Math.abs(s.value - t.level) < 1e-9, `sensor still mirrors after integration (${s.value} vs ${t.level})`)
})

test('sensors: BPS reads 1 only while a bottle is under the filler station', () => {
  const w = sensors.steps[0].world()
  const c = w.byName('C101'), b = w.byName('BPS')
  w.step(0.1)
  assert.equal(b.value, 0, 'no bottle → 0')
  c.running = true; c.spawn({ x: 0.35 })
  w.step(0.1)
  assert.equal(b.value, 1, 'bottle at station → 1')
  c.bottles[c.bottles.length - 1].x = 0.6
  w.step(0.1)
  assert.equal(b.value, 0, 'bottle passed → 0')
})

test('sensors: auto loop acts only on the SIGNAL — closing the loop holds band', () => {
  // world where the PLC reads LSL, not the tank: if the sensor mirrors the tank,
  // closed loop must behave like hysteresis (ON below lo, OFF above hi)
  const w = sensors.steps[1].world()   // step 2: auto loop, level 0.25, line running
  const t = w.byName('T101'), p = w.byName('P101')
  assert.ok(t.level < 0.35, 'starts below lo')
  let max = 0
  for (let i = 0; i < 300; i++) { w.step(0.1); max = Math.max(max, t.level) }   // 30 s
  assert.equal(p.running, false, 'pump off at/above hi (PLC saw it via LSL)')
  assert.ok(max >= 0.7, `level was pushed up during the window (peak ${(max * 100).toFixed(0)}%)`)
  // now push level below lo via the signal path only: PLC must react on next scans
  t.vol = t.cap * 0.2; t.level = 0.2
  for (let i = 0; i < 5; i++) w.step(0.1)
  assert.equal(p.running, true, 'pump on below lo')
})

test('sensors: welded output ON — actuator does not stop by itself, tank overfills', () => {
  const w = sensors.steps[2].world()   // welded relay, pump forced ON
  const p = w.byName('P101'), t = w.byName('T101')
  assert.equal(p.running, true, 'welded contact: output ON')
  const lvl0 = t.level
  for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
  assert.equal(p.running, true, 'actuator never self-stops')
  assert.ok(t.level >= 0.999, 'tank filled to the brim')
  assert.ok(t.level > lvl0)
  const spill = w.byName('SPILL').spilled
  assert.ok(spill > 5, `real overflow measured by sim (${spill.toFixed(1)} L)`)
  const spillMetric = sensors.steps[2].metrics(w).find(m => m.k === 'spill')
  assert.equal(spillMetric.cls, 'bad', 'spill metric flagged bad')
  assert.ok(Number.parseInt(spillMetric.v) > 5)
})

test('sensors: failed LSL flatlines at 0%; PLC misjudges and overfills', () => {
  const w = sensors.steps[3].world()   // lslFail from t=0, level 0.5
  const t = w.byName('T101'), s = w.byName('LSL'), p = w.byName('P101'), c = w.byName('C101')
  w.step(0.1)
  assert.equal(s.value, 0, 'failed from power-up: signal frozen at 0%')
  assert.equal(s.failed, true)
  for (let i = 0; i < 1200; i++) w.step(0.1)   // 120 s
  assert.equal(s.value, 0, 'flatline: value never changes')
  assert.equal(p.running, true, 'PLC saw low signal → pump ON forever')
  assert.ok(t.level >= 0.999, 'tank overfilled while screen showed frozen low signal')
  assert.equal(c.running, false, 'PLC saw signal ≤ LL → line interlocked off')
  const m = sensors.steps[3].metrics(w)
  assert.equal(m.find(x => x.k === 'sensor').cls, 'bad', 'sensor metric flagged bad')
  assert.ok(w.byName('SPILL').spilled > 5, `overflow is real (${w.byName('SPILL').spilled.toFixed(1)} L)`)
})

test('sensors: output ON with broken coupling → zero flow, undetected, level falls', () => {
  const w = sensors.steps[4].world()   // pumpFlow 0, level 0.4, line running
  const p = w.byName('P101'), t = w.byName('T101'), c = w.byName('C101')
  assert.equal(p.running, false, 'output idle at entry')
  for (let i = 0; i < 200; i++) w.step(0.1)   // 20 s: level falls below lo 35% → PLC energizes
  assert.equal(p.running, true, 'PLC turned the pump ON below 35%')
  assert.equal(p.flow(), 0, 'command ON but no water moves')
  assert.ok(t.level < 0.4, `level fell despite output ON (${(t.level * 100).toFixed(0)}%)`)
  const out = sensors.steps[4].metrics(w).find(m => m.k === 'output').v
  const flow = sensors.steps[4].metrics(w).find(m => m.k === 'flow').v
  assert.equal(out, 'ON')
  assert.equal(flow, '0.0 L/s')
  // keep draining: LL interlock trips the conveyor; with zero flow the tank empties
  for (let i = 0; i < 900; i++) w.step(0.1)
  assert.equal(c.running, false, 'LL interlock stopped the line')
  assert.ok(t.level < 0.05, `tank drained dry (${(t.level * 100).toFixed(1)}%)`)
})

// ─── 4. manual-auto: MAN drifts, AUTO holds band, AUTO+dead sensor drifts ────

test('manual-auto: step worlds start in the right mode/level', () => {
  const cfgs = manual.steps.map(s => {
    const w = s.world()
    return { mode: w.byName('PLC').mode, level: w.byName('T101').level }
  })
  assert.equal(cfgs[0].mode, 'man')
  assert.ok(Math.abs(cfgs[0].level - 0.45) < 1e-9)
  assert.equal(cfgs[1].mode, 'man')
  assert.ok(Math.abs(cfgs[1].level - 0.23) < 1e-9, 'step 2 shows the already-drifted world')
  assert.equal(cfgs[2].mode, 'auto')
  assert.ok(Math.abs(cfgs[2].level - 0.5) < 1e-9)
  assert.equal(cfgs[4].mode, 'auto')
  assert.equal(manual.steps[4].world().byName('LSL').failed, true, 'pitfall has failed LSL')
})

test('manual-auto: MAN with no operator → level drifts out of band', () => {
  const w = manual.steps[0].world()   // mode man, pump off, level 0.45
  const t = w.byName('T101'), p = w.byName('P101'), c = w.byName('PLC')
  assert.equal(c.mode, 'man')
  assert.equal(p.running, false)
  for (let i = 0; i < 400; i++) w.step(0.1)   // 40 s unattended
  assert.equal(p.running, false, 'nobody flipped the switch')
  assert.ok(t.level < 0.25, `drained far below band lo 0.35 (${(t.level * 100).toFixed(0)}%)`)
})

test('manual-auto: MAN drain rate matches physics: 45% → ~27% in 33 s (0.544 L/s net on a 100 L tank)', () => {
  const w = manual.steps[0].world()
  const t = w.byName('T101')
  for (let i = 0; i < 330; i++) w.step(0.1)   // 33 s
  assert.ok(Math.abs(t.level - 0.271) < 0.01, `level ≈ 27% after 33 s (${(t.level * 100).toFixed(1)}%)`)
})

test('manual-auto: AUTO hysteresis holds level inside the band 35–75%', () => {
  const w = manual.steps[2].world()   // auto, level 0.5
  const t = w.byName('T101'), p = w.byName('P101')
  let min = 1, max = 0
  for (let i = 0; i < 900; i++) {   // 90 s ≈ one full band cycle
    w.step(0.1)
    min = Math.min(min, t.level); max = Math.max(max, t.level)
  }
  assert.ok(min >= 0.345, `never dropped meaningfully below lo (min ${(min * 100).toFixed(1)}%)`)
  assert.ok(max <= 0.755, `never rose meaningfully above hi (max ${(max * 100).toFixed(1)}%)`)
  assert.ok(w.byName('SPILL').spilled === 0, 'no spill in auto mode')
  assert.ok(max >= 0.74, `cycle reached the top of the band (max ${(max * 100).toFixed(1)}%)`)
})

test('manual-auto: hysteresis avoids chattering around a single threshold', () => {
  const w = manual.steps[3].world()   // auto, level 0.36 (just above lo)
  const p = w.byName('P101')
  let toggles = 0, prev = p.running, longestOn = 0, onRun = 0
  for (let i = 0; i < 800; i++) {   // 80 s — one full ~88 s band cycle (minus tail)
    w.step(0.1)
    if (p.running !== prev) { toggles++; prev = p.running; longestOn = Math.max(longestOn, onRun); onRun = 0 }
    else if (p.running) onRun++
  }
  longestOn = Math.max(longestOn, onRun)
  // a single-threshold controller would toggle many times; the band gives one
  // continuous ON leg of ≥12 s (40 L at ~2.86 L/s ≈ 14 s) instead of flapping
  assert.ok(toggles <= 2, `pump switched at most once per band run (${toggles} toggles)`)
  assert.ok(longestOn * 0.1 >= 12, `ON leg continuous ≥12 s (${(longestOn * 0.1).toFixed(1)} s)`)
})

test('manual-auto: AUTO with failed sensor drifts — worst case overfills, no alarm', () => {
  const w = manual.steps[4].world()   // auto, LSL failed frozen at 0% from power-up, level 0.5
  const t = w.byName('T101'), s = w.byName('LSL'), p = w.byName('P101')
  assert.equal(s.failed, true)
  w.step(0.1)
  assert.equal(s.value, 0, 'signal frozen at 0% (PLC believes tank empty)')
  for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
  assert.equal(s.value, 0, 'signal still flatlined')
  assert.equal(p.running, true, 'PLC believes tank empty → pump never stops')
  assert.ok(t.level >= 0.999, 'tank overfilled while screen said 0%')
  assert.ok(w.byName('SPILL').spilled > 5, `spill measured from sim (${w.byName('SPILL').spilled.toFixed(1)} L)`)
  assert.equal(manual.steps[4].metrics(w).find(m => m.k === 'spill').cls, 'bad')
})

test('manual-auto: AUTO with sensor frozen HIGH would drain dry (mirror case)', () => {
  // same pitfall world, but freeze the dead signal at a HIGH value:
  // the PLC now believes the tank is full and never starts the pump
  const w = manual.steps[4].world()
  const s = w.byName('LSL'), p = w.byName('P101'), t = w.byName('T101')
  s.value = 0.8   // the "stuck at high" flavor
  for (let i = 0; i < 1200; i++) w.step(0.1)   // 120 s
  assert.equal(s.value, 0.8, 'signal still frozen at 0.8')
  assert.equal(p.running, false, 'PLC believes tank full → pump never starts')
  assert.ok(t.level < 0.1, `tank drained while screen said 80% (${(t.level * 100).toFixed(0)}%)`)
  assert.equal(manual.steps[4].metrics(w).find(m => m.k === 'level').cls, 'bad', 'level metric flagged bad')
})

// ─── 5. runner-fallback contract: makeWorld usable directly ──────────────────

test('module-01b: lesson.makeWorld yields fresh configured worlds', async () => {
  const { resetIds } = await import('../src/engine/sim.js')
  for (const L of LESSONS) {
    resetIds()
    const a = L.makeWorld(), b = L.makeWorld()
    assert.notEqual(a.byName('T101'), b.byName('T101'))
    assert.equal(a.byName('PLC').scans, 0)
    assert.ok(a.byName('LSL'), `${L.id}: makeWorld includes the LSL sensor`)
  }
})
