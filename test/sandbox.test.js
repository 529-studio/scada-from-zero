// Sandbox mode (S4): engine contract + behavior + i18n parity
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { World } from '../src/engine/sim.js'
import { makeSandbox, applyControl, sandboxMetrics, sandboxScene, SANDBOX_DEFAULTS } from '../src/engine/sandbox.js'
import vi from '../src/i18n/vi.js'
import en from '../src/i18n/en.js'

const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler', 'crate', 'bottle'])
const run = (w, seconds) => { for (let k = 0; k < Math.round(seconds * 10); k++) w.step(0.1) }
const metric = (w, k) => sandboxMetrics(w).find(m => m.k === k)

test('sandbox: world, scene ids resolve with DRAW types, links resolvable, metrics in vi+en', () => {
  const w = makeSandbox()
  assert.ok(w instanceof World)
  const spec = sandboxScene(w)
  const ids = new Set(spec.entities.map(e => e.id))
  assert.equal(ids.size, spec.entities.length, 'unique scene ids')
  for (const e of spec.entities) {
    assert.ok(DRAW.has(e.type), `scene type ${e.type} is a DRAW key`)
    const live = w.byName(e.id)
    assert.ok(live, `scene id ${e.id} resolves in world`)
    assert.equal(live.name, e.id)
  }
  for (const l of spec.links) {
    assert.ok(ids.has(l.from) && ids.has(l.to), `link ${l.from}->${l.to} resolvable`)
    if (l.when != null) assert.equal(typeof l.when, 'function', `link ${l.from}->${l.to} when is a fn`)
    assert.ok(['pipe', 'wire'].includes(l.kind), `link kind ${l.kind}`)
  }
  for (const m of sandboxMetrics(w)) {
    assert.ok(vi.metrics[m.k], `metric ${m.k} in vi.metrics`)
    assert.ok(en.metrics[m.k], `metric ${m.k} in en.metrics`)
    assert.ok(['good', 'bad', '', undefined].includes(m.cls), `cls '${m.cls}' valid`)
    assert.ok(!/NaN|Infinity/.test(String(m.v)), `metric ${m.k} sane`)
  }
})

test('sandbox: panel i18n has identical keys in vi and en, no empty strings', () => {
  const vk = Object.keys(vi.sb).sort(), ek = Object.keys(en.sb).sort()
  assert.deepEqual(vk, ek, 'vi.sb / en.sb same keys')
  for (const k of vk) {
    assert.ok(typeof vi.sb[k] === 'string' && vi.sb[k].length > 0, `vi.sb.${k}`)
    assert.ok(typeof en.sb[k] === 'string' && en.sb[k].length > 0, `en.sb.${k}`)
  }
})

test('sandbox: no NaN/Infinity under every fault combination after 200 s', () => {
  const modes = ['auto', 'manual']
  for (const mode of modes)
    for (const relayStuck of [false, true])
      for (const sensorStuck of [false, true])
        for (const pumpDead of [false, true])
          for (const valveStuck of [false, true]) {
            const w = makeSandbox({ mode, lo: 0.4, hi: 0.8, valve: 50, relayStuck, sensorStuck, pumpDead, valveStuck })
            run(w, 200)
            for (const e of w.entities.values())
              for (const [k, v] of Object.entries(e))
                if (typeof v === 'number') assert.ok(Number.isFinite(v), `${mode}/${relayStuck}/${sensorStuck}/${pumpDead}/${valveStuck}: ${e.name}.${k}=${v}`)
            for (const m of sandboxMetrics(w))
              assert.ok(!/NaN|Infinity/.test(String(m.v)), `${m.k} = ${m.v}`)
          }
})

test('sandbox auto: holds level in band, no spill, no dry, no alarms; metrics match state', () => {
  const w = makeSandbox({ mode: 'auto', level: 0.5, lo: 0.35, hi: 0.75 })
  let min = 1, peak = 0
  for (let k = 0; k < 3000; k++) {
    w.step(0.1)
    const l = w.byName('T101').level
    min = Math.min(min, l); peak = Math.max(peak, l)
  }
  assert.ok(min >= 0.34, `never falls below LO (min ${(min * 100).toFixed(1)}%)`)
  assert.ok(peak <= 0.76, `never rises above HI (peak ${(peak * 100).toFixed(1)}%)`)
  assert.equal(metric(w, 'spill').v, '0.0 L')
  assert.equal(metric(w, 'dry').v, '0.0 s')
  assert.equal(metric(w, 'alarms').v, '0')
  assert.equal(metric(w, 'mode').v, 'AUTO')
  assert.equal(metric(w, 'inband').v, '100%')
  // metrics are measurement, not decoration
  const T = w.byName('T101')
  assert.equal(metric(w, 'level').v, `${Math.round(T.level * 100)}%`)
  assert.equal(metric(w, 'pump').v, w.byName('P101').running ? 'ON' : 'OFF')
})

test('sandbox manual: pump ON + valve closed overflows and raises HI alarm; pump OFF + valve open runs dry', () => {
  {
    const w = makeSandbox({ mode: 'manual', level: 0.5, valve: 0, pumpRunning: true })
    run(w, 100)
    assert.equal(metric(w, 'level').v, '100%')
    assert.ok(w.byName('SPILL').spilled > 100, `spilled ${w.byName('SPILL').spilled.toFixed(1)} L`)
    assert.ok(Number(metric(w, 'alarms').v) >= 1, 'high alarm latched')
    assert.equal(metric(w, 'alarms').cls, 'bad')
  }
  {
    const w = makeSandbox({ mode: 'manual', level: 0.3, valve: 100, pumpRunning: false })
    run(w, 100)
    assert.equal(metric(w, 'level').v, '0%')
    assert.ok(w.byName('HMI').dry > 50, `dry time ${w.byName('HMI').dry.toFixed(1)} s`)
    assert.ok(Number(metric(w, 'alarms').v) >= 1, 'low alarm latched')
  }
})

test('sandbox faults: dead pump cannot be started; stuck relay forces pump ON in auto; stuck sensor lies to PLC', () => {
  {
    const w = makeSandbox({ mode: 'manual', level: 0.3, valve: 50, pumpDead: true })
    applyControl(w, { pumpOn: true })
    assert.equal(w.byName('P101').running, false, 'dead pump refuses manual start')
    assert.equal(w.byName('P101').dead, true, 'dead pump renders dead')
    applyControl(w, { mode: 'auto' })
    run(w, 120)
    assert.equal(w.byName('P101').running, false, 'dead pump never runs in auto')
    assert.ok(w.byName('HMI').dry > 0, 'no supply → tank runs dry')
  }
  {
    const w = makeSandbox({ mode: 'auto', relayStuck: true })
    run(w, 100)
    assert.equal(w.byName('P101').running, true, 'stuck relay holds pump ON')
    assert.ok(w.byName('SPILL').spilled > 50, 'stuck relay overflows')
  }
  {
    // sensor frozen at 0.5 while LO=0.55: PLC thinks "low" forever → pump on → overflow
    const w = makeSandbox({ mode: 'auto', level: 0.5, lo: 0.55, hi: 0.8, sensorStuck: true })
    const LT = w.byName('LT101')
    run(w, 100)
    assert.equal(LT.value, 0.5, 'stuck sensor holds frozen reading')
    assert.equal(w.byName('P101').running, true, 'PLC acts on frozen low reading')
    assert.ok(w.byName('SPILL').spilled > 50, 'flat sensor causes overflow')
  }
})

test('sandbox faults: stuck relay holds the pump ON in manual too; dead pump still wins', () => {
  const w = makeSandbox({ mode: 'manual', level: 0.2, valve: 0, relayStuck: true })
  assert.equal(w.byName('P101').running, true, 'welded relay starts pump even in manual')
  applyControl(w, { pumpOn: false })
  assert.equal(w.byName('P101').running, true, 'manual OFF cannot stop a welded relay')
  applyControl(w, { pumpOn: true })
  applyControl(w, { relayStuck: false })
  assert.equal(w.byName('P101').running, true, 'manual ON command is remembered')
  applyControl(w, { pumpOn: false })
  assert.equal(w.byName('P101').running, false, 'cleared fault + manual OFF stops pump')
  // dead pump beats stuck relay in both modes
  applyControl(w, { relayStuck: true, pumpDead: true })
  assert.equal(w.byName('P101').running, false, 'dead pump cannot run even with welded relay')
  applyControl(w, { mode: 'auto', relayStuck: true, pumpDead: true })
  assert.equal(w.byName('P101').running, false)
})

test('sandbox applyControl: clamps ranges, keeps LO/HI gap, valve stuck ignores changes until cleared', () => {
  const w = makeSandbox({ mode: 'manual', valve: 80, valveStuck: true, level: 0.5 })
  applyControl(w, { valve: 0 })
  assert.equal(w.sb.valveTarget, 0)
  assert.equal(w.byName('V102').open, 80, 'stuck valve stays at 80%')
  run(w, 30)
  assert.ok(w.byName('T101').level < 0.5, 'stuck-open valve drains tank')
  applyControl(w, { valveStuck: false })
  run(w, 5)
  assert.equal(w.byName('V102').open, 0, 'cleared valve closes to target')
  // LO/HI gap invariant
  applyControl(w, { lo: 2, hi: -1 })
  assert.ok(w.sb.lo <= 0.85 && w.sb.hi <= 0.95)
  assert.ok(w.sb.hi >= w.sb.lo + 0.05, `gap kept (lo ${w.sb.lo}, hi ${w.sb.hi})`)
  // manual pump toggle ignored while auto
  applyControl(w, { mode: 'auto', pumpOn: true })
  assert.equal(w.sb.mode, 'auto')
  // reset via fresh factory equals defaults
  const fresh = makeSandbox()
  assert.equal(fresh.sb.mode, SANDBOX_DEFAULTS.mode)
  assert.equal(fresh.byName('SPILL').spilled, 0)
  assert.equal(fresh.byName('HMI').alarmCount, 0)
})
