// Module 04a: polling-rbe + modbus lessons — contract & behavior tests
// Contract style from sim.test.js / module-02.test.js; DOM-free, deterministic.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'
import { makeWorld as mkPoll } from '../src/course/lessons/polling-rbe.js'
import { makeWorld as mkMod, scale, packFloat, unpackFloat } from '../src/course/lessons/modbus.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: polling } = await import('../src/course/lessons/polling-rbe.js')
const { default: modbus } = await import('../src/course/lessons/modbus.js')

const LESSONS = [polling, modbus]

// ─── 1. contract: default export shape, fresh worlds, scene, i18n, sanitizer ─

test('module-04a: default export shape, 5–6 steps, makeWorld exported', () => {
  for (const L of LESSONS) {
    assert.equal(L.level, 'beginner', `${L.id}: level beginner`)
    assert.ok(typeof L.makeWorld === 'function', `${L.id}: makeWorld exported`)
    assert.ok(Array.isArray(L.goals) && L.goals.length >= 2, `${L.id}: goals`)
    assert.ok(L.steps.length >= 5 && L.steps.length <= 6, `${L.id}: ${L.steps.length} steps in [5,6]`)
    for (const [i, s] of L.steps.entries()) {
      assert.ok(['problem', 'solution', 'technique', 'pitfall'].includes(s.chapter), `${L.id} step ${i}: chapter`)
      assert.ok(s.short && s.title && s.body.length >= 1 && s.callout?.text, `${L.id} step ${i}: short/title/body/callout`)
      assert.ok(typeof s.world === 'function' && typeof s.scene === 'function' && typeof s.metrics === 'function', `${L.id} step ${i}: world/scene/metrics fns`)
      assert.ok(['insight', 'tip', 'warn'].includes(s.callout.kind), `${L.id} step ${i}: callout kind`)
    }
  }
  assert.equal(polling.id, 'polling-rbe')
  assert.equal(modbus.id, 'modbus')
})

test('module-04a: every step.world() builds a FRESH world (no module-level world)', () => {
  for (const L of LESSONS) {
    for (const [i, s] of L.steps.entries()) {
      const a = s.world(), b = s.world()
      assert.ok(a instanceof World && b instanceof World)
      assert.notEqual(a, b, `${L.id} step ${i}: separate world instances`)
      assert.notEqual(a.byName('T101'), b.byName('T101'), `${L.id} step ${i}: fresh tank`)
      // deterministic initial state
      assert.equal(a.byName('T101').level, b.byName('T101').level, `${L.id} step ${i}: same initial level`)
      const ca = [...a.entities.values()].find(e => e.name === 'RTU')
      const cb = [...b.entities.values()].find(e => e.name === 'RTU')
      for (let k = 0; k < 20; k++) a.step(0.1)   // chạy thế giới a — b phải còn nguyên
      assert.equal(cb.requests ?? 0, 0, `${L.id} step ${i}: world b untouched by stepping a`)
      assert.equal(b.byName('T101').level, s.world().byName('T101').level, `${L.id} step ${i}: b still at t=0`)
      assert.ok(ca !== cb)
    }
  }
})

test('module-04a: scene id === world name, link endpoints resolve, metric keys in vi+en', () => {
  const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])
  for (const L of LESSONS) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      const spec = s.scene(w)
      assert.ok(spec.entities.length >= 4, `${L.id} step ${i}: has entities`)
      const ids = new Set(spec.entities.map(e => e.id))
      for (const e of spec.entities) {
        assert.ok(DRAW.has(e.type), `${L.id} step ${i}: type '${e.type}' is an existing DRAW key`)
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
      for (const p of s.body) rich(p)
      rich(s.callout.text)
    }
  }
})

test('module-04a: metrics computed from live state, not constants', () => {
  const w = polling.steps[0].world()
  const before = polling.steps[0].metrics(w).find(m => m.k === 'level').v
  w.byName('T101').level = 0.99
  assert.notEqual(before, polling.steps[0].metrics(w).find(m => m.k === 'level').v)
  const wm = modbus.steps[1].world()
  const rawBefore = modbus.steps[1].metrics(wm).find(m => m.k === 'raw').v
  const tankM = wm.byName('T101')
  tankM.vol = tankM.cap * 0.25; tankM.level = 0.25
  wm.step(0.1)   // AI card refreshes IR0 from the tank (100 ms scan)
  assert.equal(modbus.steps[1].metrics(wm).find(m => m.k === 'raw').v, '1024')
  assert.notEqual(rawBefore, '1024')
})

// ─── 2. polling-rbe behavior ─────────────────────────────────────────────────

test('poll cycle = tags × per-request time, msgs = 2 per cycle', () => {
  const w = mkPoll({ mode: 'poll', tags: 8, perRequest: 25 })
  const m = w.byName('SCADA')
  assert.equal(m.cycleMs, 200)
  for (let i = 0; i < 300; i++) w.step(0.1)   // 30 s
  assert.equal(m.polls, 150, '200 ms cycle → 150 polls in 30 s')
  assert.equal(m.msgs, 300, 'each poll = request + response = 2 messages')
  assert.equal(m.msgs / 30, 10, '10 msg/s at 8 tags')
  // reconfigure: 4 tags → 100 ms cycle → 20 msg/s
  const w2 = mkPoll({ mode: 'poll', tags: 4, perRequest: 25 })
  const m2 = w2.byName('SCADA')
  assert.equal(m2.cycleMs, 100)
  for (let i = 0; i < 300; i++) w2.step(0.1)
  assert.equal(m2.msgs / 30, 20, 'halving the cycle doubles the message rate')
})

test('slow poll lags the process: observed lag ≈ half cycle, never beyond one cycle', () => {
  const run = (tags) => {
    const w = mkPoll({ mode: 'poll', tags, perRequest: 25 })
    const m = w.byName('SCADA')
    for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s of draining
    return { avg: m.lag, max: m.lagMax, n: m.lagSamples }
  }
  const slow = run(8)     // 200 ms cycle
  const fast = run(4)     // 100 ms cycle
  assert.ok(slow.n >= 10, `enough threshold crossings observed (${slow.n})`)
  assert.ok(Math.abs(slow.avg - 100) <= 15, `slow poll avg lag ≈ 100 ms (got ${slow.avg?.toFixed(0)} ms)`)
  assert.ok(slow.max <= 200, `slow poll max lag ≤ one cycle (got ${slow.max.toFixed(0)} ms)`)
  assert.ok(Math.abs(fast.avg - 50) <= 12, `fast poll avg lag ≈ 50 ms (got ${fast.avg?.toFixed(0)} ms)`)
  assert.ok(fast.avg < slow.avg * 0.7, `faster cycle halves the lag (${fast.avg?.toFixed(0)} < ${slow.avg?.toFixed(0)})`)
})

test('i18n: module-04a keys do not shadow existing labels (setpoint vs mbSetpoint)', () => {
  assert.equal(vi.metrics.setpoint, 'Đích')
  assert.equal(en.metrics.setpoint, 'Setpoint')
  assert.ok(vi.metrics.mbSetpoint && en.metrics.mbSetpoint, 'mbSetpoint defined in both languages')
  assert.notEqual(vi.metrics.mbSetpoint, vi.metrics.setpoint)
})

test('RBE: steady signal sends far fewer messages than polling; heartbeat bounds a flat signal', () => {
  const w = mkPoll({ mode: 'compare' })
  const m = w.byName('SCADA'), r = w.byName('RTU')
  for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
  const pollRate = m.msgs / 60, rbeRate = r.msgs / 60
  assert.ok(rbeRate < pollRate / 20, `RBE ${rbeRate.toFixed(2)}/s << polling ${pollRate.toFixed(1)}/s (>20× fewer)`)
  assert.ok(rbeRate > 0.15 && rbeRate < 0.25, `RBE steady ~0.2 msg/s (${rbeRate.toFixed(2)}/s)`)
  assert.ok(r.reports >= 10, `deadband reports drive the traffic (${r.reports} reports in 60 s)`)
  // staleness bounded by report cadence while the level moves
  let maxGap = 0, prev = 0, prevAt = 0
  const w2 = mkPoll({ mode: 'rbe' })
  for (let i = 0; i < 600; i++) {
    w2.step(0.1)
    if (w2.byName('RTU').msgs > prev) { maxGap = Math.max(maxGap, w2.t - prevAt); prev = w2.byName('RTU').msgs; prevAt = w2.t }
  }
  assert.ok(maxGap <= 5.5, `max gap between RBE messages ${(maxGap * 1000).toFixed(0)} ms ≤ 5.5 s`)
  // flat signal (van đóng): heartbeat 10 s là thứ giữ kết nối sống
  const w3 = mkPoll({ mode: 'rbe', valveOpen: 0 })
  const r3 = w3.byName('RTU')
  let maxBeatGap = 0, lastAt = 0.1, prevM = 0
  for (let i = 0; i < 350; i++) {   // 35 s
    w3.step(0.1)
    if (r3.msgs > prevM) { maxBeatGap = Math.max(maxBeatGap, w3.t - lastAt); prevM = r3.msgs; lastAt = w3.t }
  }
  assert.ok(r3.beats >= 3, `flat signal: heartbeat fired (${r3.beats} beats in 35 s)`)
  assert.ok(maxBeatGap >= 9.5 && maxBeatGap <= 10.2, `heartbeat gap ≈ 10 s (${maxBeatGap.toFixed(1)} s)`)
})

test('RBE storm: flapping signal (noise > deadband every scan) floods the master', () => {
  const steady = mkPoll({ mode: 'rbe' })
  for (let i = 0; i < 600; i++) steady.step(0.1)
  const storm = mkPoll({ mode: 'rbe', noise: { amp: 0.03 } })
  for (let i = 0; i < 600; i++) storm.step(0.1)
  const rs = storm.byName('RTU').msgs / 60
  const st = steady.byName('RTU').msgs / 60
  const pollRate = mkPoll({ mode: 'poll', tags: 8 })
  for (let i = 0; i < 600; i++) pollRate.step(0.1)
  const pr = pollRate.byName('SCADA').msgs / 60
  assert.ok(rs > 9, `storm rate ~10/s (got ${rs.toFixed(1)}/s)`)
  assert.ok(rs > st * 30, `storm ${rs.toFixed(1)} ≫ steady ${st.toFixed(2)} msg/s`)
  assert.ok(rs >= pr * 0.95, `storm ≈ full polling rate (${rs.toFixed(1)} vs ${pr.toFixed(1)}/s)`)
})

// ─── 3. modbus behavior ──────────────────────────────────────────────────────

test('polling: request and response links both pulse; response link uses slave flash', () => {
  const w = mkPoll({ mode: 'poll', tags: 8 })
  for (let i = 0; i < 2; i++) w.step(0.1)   // t = 0.2 s: một vòng poll vừa xong
  const rtu = w.byName('RTU')
  assert.ok(rtu.flash > 0, 'stub slave flashes on reply (RTU→SCADA link active)')
  for (let i = 0; i < 5; i++) w.step(0.1)   // t = 0.7 s: giữa hai vòng poll
  assert.equal(rtu.flash, 0, 'response flash decays between polls')
})

test('modbus: valid() rejects holes in the register map', async () => {
  const { modbusSlave } = await import('../src/course/lessons/modbus.js')
  const s = modbusSlave({ regs: { HR: { 0: { tag: 'A' }, 2: { tag: 'B' } } } })
  assert.deepEqual(s.transact({ fn: 6, addr: 1, value: 1 }), { ok: false, ex: 0x02 })
  assert.deepEqual(s.transact({ fn: 4, addr: 0 }), { ok: false, ex: 0x02 }, 'no IR declared → illegal address')
  assert.ok(s.transact({ fn: 3, addr: 2 }).ok, 'declared register still readable')
  assert.deepEqual(packFloat(42.7), [0xCDCC, 0x2A42], 'explicit word order of packed float')
})

test('modbus rendered metrics match prose over time', () => {
  const w = modbus.steps[2].world()          // pump ON t=2, setpoint t=5, OFF t=8
  for (let i = 0; i < 100; i++) w.step(0.1)  // 10 s
  const vals = Object.fromEntries(modbus.steps[2].metrics(w).map(m => [m.k, m.v]))
  assert.equal(vals.level, '56%')
  assert.equal(vals.mbSetpoint, '50.01%')
  assert.equal(vals.pumpcmd, 'OFF')
  assert.equal(vals.reqms, '15.6 ms')
  const w2 = modbus.steps[3].world()         // off-by-one + half float at t=6, đủ cặp t=10
  for (let i = 0; i < 70; i++) w2.step(0.1)
  let v2 = Object.fromEntries(modbus.steps[3].metrics(w2).map(m => [m.k, m.v]))
  assert.equal(v2.mbSetpoint, '0.02%'); assert.equal(v2.float, '0.00'); assert.equal(v2.pumpcmd, 'OFF')
  for (let i = 0; i < 50; i++) w2.step(0.1)
  v2 = Object.fromEntries(modbus.steps[3].metrics(w2).map(m => [m.k, m.v]))
  assert.equal(v2.float, '42.70')
  const w3 = modbus.steps[4].world()
  for (let i = 0; i < 100; i++) w3.step(0.1)
  const v3 = Object.fromEntries(modbus.steps[4].metrics(w3).map(m => [m.k, m.v]))
  assert.equal(v3.exceptions, '4'); assert.equal(v3.lastex, '0x02')
})

test('modbus scaling: raw 0..4095 → 0..100%, IR0 tracks tank level', () => {
  const w = mkMod({ pollTags: [{ fn: 4, addr: 0 }] })
  const r = w.byName('RTU'), t = w.byName('T101')
  assert.equal(r.IR[0], 2048, '50% level → raw 2048')
  assert.equal(scale(2048).toFixed(2), '50.01')
  assert.equal(scale(1024).toFixed(2), '25.01')
  assert.equal(scale(0), 0)
  assert.equal(scale(4095), 100)
  t.vol = t.cap * 0.25; t.level = 0.25
  w.step(0.1)
  assert.equal(r.IR[0], 1024, '25% → raw 1024')
  assert.equal(scale(r.IR[0]).toFixed(2), '25.01')
  // hex form on the wire
  const m = w.byName('SCADA')
  m.read(r, 4, 0)
  assert.equal(m.regs['IR:0'], 1024, 'master cache holds the raw value')
})

test('modbus off-by-one: writing "40001" as PDU addr 1 lands in LEVEL_SET, pump stays OFF', () => {
  const w = mkMod({
    pollTags: [{ fn: 4, addr: 0 }],
    script: [{ at: 2, tx: { fn: 6, addr: 1, value: 1 } }],
  })
  const r = w.byName('RTU'), p = w.byName('P101')
  for (let i = 0; i < 40; i++) w.step(0.1)   // past t=2 s
  assert.equal(r.HR[0], 0, 'pump command register untouched')
  assert.equal(p.running, false, 'pump never started')
  assert.equal(r.HR[1], 1, 'the 1 landed in the NEXT register (setpoint)')
  assert.equal(scale(r.HR[1]).toFixed(2), '0.02', 'setpoint now reads 0.02%')
})

test('modbus FC6 addr 0 = 1 is a real command: pump runs and the tank fills', () => {
  const w = mkMod({ script: [{ at: 1, tx: { fn: 6, addr: 0, value: 1 } }] })
  const r = w.byName('RTU'), p = w.byName('P101'), t = w.byName('T101')
  w.step(0.1)
  assert.equal(p.running, false, 'before the write reaches t=1 s')
  for (let i = 0; i < 20; i++) w.step(0.1)   // to t=2 s
  assert.equal(r.HR[0], 1, 'command register = 1')
  assert.equal(p.running, true, 'output copied to the physical pump')
  const l0 = t.level
  for (let i = 0; i < 100; i++) w.step(0.1)   // 10 s of running
  assert.ok(t.level > l0 + 0.09, `tank filled at 1%/s (${((t.level - l0) * 100).toFixed(1)}%)`)
  // write 0 → pump stops, level freezes
  r.transact({ fn: 6, addr: 0, value: 0 })
  for (let i = 0; i < 10; i++) w.step(0.1)
  assert.equal(p.running, false, 'HR0=0 stops the pump')
  const l1 = t.level
  for (let i = 0; i < 10; i++) w.step(0.1)
  assert.equal(t.level, l1, 'no flow while pump OFF')
})

test('modbus 32-bit float: both halves decode correctly; one half is garbage', () => {
  assert.equal(unpackFloat(...packFloat(42.7)).toFixed(2), '42.70')
  const [hi, lo] = packFloat(42.7)
  const w = mkMod({
    script: [
      { at: 2, tx: { fn: 6, addr: 2, value: hi } },   // only the first half
    ],
  })
  const r = w.byName('RTU')
  for (let i = 0; i < 40; i++) w.step(0.1)
  const garbage = unpackFloat(r.HR[2], r.HR[3])
  assert.ok(Math.abs(garbage - 42.7) > 5, `half-written float decodes to garbage (${garbage.toFixed(2)})`)
  // writing the second half completes the value
  r.transact({ fn: 6, addr: 3, value: lo })
  assert.equal(unpackFloat(r.HR[2], r.HR[3]).toFixed(2), '42.70', 'both halves → correct decode')
})

test('modbus exceptions: illegal address (0x02), illegal function (0x01); no silent accept', () => {
  const w = mkMod({})
  const r = w.byName('RTU'), m = w.byName('SCADA')
  // FC6 outside the declared table → 0x02
  assert.deepEqual(m.read(r, 6, 100), { ok: false, ex: 0x02 })
  assert.equal(r.exceptions, 1); assert.equal(m.exceptions, 1)
  // FC5 unsupported → 0x01
  assert.deepEqual(r.transact({ fn: 5, addr: 0, value: 1 }), { ok: false, ex: 0x01 })
  assert.equal(r.exceptions, 2)
  // FC4 read of an undeclared IR → 0x02
  assert.deepEqual(r.transact({ fn: 4, addr: 1 }), { ok: false, ex: 0x02 })
  // legal reads still work and don't count as exceptions
  assert.ok(m.read(r, 4, 0).ok)
  assert.equal(r.exceptions, 3)
  assert.equal(m.lastEx, 0x02, 'master records the last exception code')
})

test('modbus request time derived from baud: 15-byte frame at 9600 → 15.6 ms, ~64 tx/s', () => {
  const w = mkMod({ pollTags: [{ fn: 3, addr: 0 }] })
  const m = w.byName('SCADA'), r = w.byName('RTU')
  assert.equal(m.txMs, 15.6)
  for (let i = 0; i < 300; i++) w.step(0.1)   // 30 s
  const rate = r.requests / 30
  assert.ok(rate > 60 && rate < 66, `tx rate matches frame time (${rate.toFixed(1)}/s ≈ 1000/15.6)`)
  assert.equal(r.responses, r.requests, 'every request got a response (no exceptions here)')
})

// ─── 4. long-run hygiene ─────────────────────────────────────────────────────

test('no NaN/Infinity in any lesson world after long simulated time', () => {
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
      if (s.metrics) {
        for (const mt of s.metrics(w))
          assert.ok(!/NaN|Infinity/.test(String(mt.v)), `${L.id} step ${i}: metric ${mt.k}=${mt.v}`)
      }
    }
  }
})
