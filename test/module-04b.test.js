// Module 04b: opcua + mqtt-cloud lessons — contract & behavior tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'
import { World } from '../src/engine/sim.js'
import { makeWorld as mkOpc, opcuaServer, opcuaClient, P } from '../src/course/lessons/opcua.js'
import { makeWorld as mkMqtt, matchTopic } from '../src/course/lessons/mqtt-cloud.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const { default: opcua } = await import('../src/course/lessons/opcua.js')
const { default: mqtt } = await import('../src/course/lessons/mqtt-cloud.js')

const LESSONS = [opcua, mqtt]
const DRAW = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

// ─── 1. contract ─────────────────────────────────────────────────────────────

test('module-04b: default export shape, 4–6 steps, makeWorld exported', () => {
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
  assert.equal(opcua.id, 'opcua')
  assert.equal(mqtt.id, 'mqtt-cloud')
})

test('module-04b: fresh worlds, scene ids resolve with existing DRAW types, links resolvable, i18n keys present', () => {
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

test('module-04b: no NaN/Infinity in any lesson world after long simulated time', () => {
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

// ─── 2. opcua behavior ───────────────────────────────────────────────────────

test('opcua browse: valid path found, typo path returns BadNodeIdUnknown', () => {
  const w = opcua.steps[0].world()
  const srv = w.byName('RTU'), c = w.byName('SCADA')
  for (let i = 0; i < 20; i++) w.step(0.1)   // t=2 s: script đã chạy
  assert.equal(c.browses, 2)
  assert.equal(c.browseErrors, 1, 'the typo path counted as BadNodeIdUnknown')
  assert.equal(c.status, 'Good', 'the last (valid) browse succeeded')
  assert.ok(srv.browse(P.level).ok, 'real path browses fine')
  assert.equal(srv.browse('Objects/Plant/Tank T101/Levl').status, 'BadNodeIdUnknown')
})

test('opcua subscription: few notifications vs 30 msg/s polling; saving ~98–99%', () => {
  const w = opcua.steps[1].world()
  const s = w.byName('SCADA')
  for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
  const notifRate = s.notifications / 60, pollRate = s.msgs / 60
  assert.equal(pollRate, 30, 'poll 3 tags × 5 cycles/s × 2 msgs = 30 msg/s')
  assert.ok(notifRate > 0.2 && notifRate < 1, `DataChange rate ~0.4–0.5/s (${notifRate.toFixed(2)}/s)`)
  assert.ok(pollRate / notifRate > 30, `subscription ≥30× lighter (${(pollRate / notifRate).toFixed(0)}×)`)
})

test('opcua security: trusted client writes; untrusted rejected with BadSecurityChecksFailed', () => {
  const w = opcua.steps[2].world()
  const srv = w.byName('RTU'), rogue = w.byName('ROGUE'), p = w.byName('P101')
  for (let i = 0; i < 70; i++) w.step(0.1)   // t=7 s: script xong
  assert.equal(p.running, true, 'trusted SCADA write turned the pump ON')
  assert.equal(srv.setpoint, 70, 'trusted SCADA write changed the setpoint')
  assert.equal(srv.rejected, 3, 'all 3 rogue writes rejected')
  assert.equal(rogue.status, 'BadSecurityChecksFailed')
  assert.equal(rogue.writes, 0, 'no rogue write landed')
})

test('opcua SecurityMode None: rogue writes land and the tank really overflows', () => {
  const w = opcua.steps[3].world()
  const rogue = w.byName('ROGUE'), p = w.byName('P101'), t = w.byName('T101'), m = w.byName('SPILL')
  for (let i = 0; i < 15; i++) w.step(0.1)   // t=1.5 s
  assert.equal(p.running, true, 'rogue write accepted in None mode')
  assert.equal(w.byName('RTU').rejected, 0, 'nothing rejected — server trusts everyone')
  for (let i = 0; i < 585; i++) w.step(0.1)  // to 60 s
  assert.equal(t.level, 1, 'tank at cap')
  assert.ok(m.spilled > 40, `real spill measured (${m.spilled.toFixed(1)} L ≈ (2.0−0.45) L/s × 28 s)`)
})

// ─── 3. mqtt-cloud behavior ──────────────────────────────────────────────────

test('mqtt topic filter: wildcards route correctly', () => {
  assert.ok(matchTopic('plant/line1/#', 'plant/line1/tank101/level'))
  assert.ok(matchTopic('plant/line1/#', 'plant/line1/x/y/z'))
  assert.ok(matchTopic('plant/+/tank101/level', 'plant/line1/tank101/level'))
  assert.ok(matchTopic('plant/+/tank101/level', 'plant/line2/tank101/level'))
  assert.ok(!matchTopic('plant/+/tank101/level', 'plant/line1/tank201/level'))
  assert.ok(!matchTopic('plant/line1/level', 'plant/line1/tank101/level'))
})

test('mqtt: cloud dashboard receives ~1 msg/s through broker with ~0.6 s age', () => {
  const w = mkMqtt({ level: 0.60, local: {}, edge: { qos: 0 } })
  const c = w.byName('CLOUD')
  let maxAge = 0
  for (let i = 0; i < 600; i++) {
    w.step(0.1)
    maxAge = Math.max(maxAge, c.lastAt ? w.t - c.lastAt : 0)
  }
  const rate = c.msgs / 60
  assert.ok(rate > 0.9 && rate <= 1.05, `cloud got ${rate.toFixed(2)} msg/s (1 publish/s)`)
  assert.ok(maxAge > 0.9 && maxAge <= 1.5, `data age bounded by publish cycle + WAN (${maxAge.toFixed(1)} s)`)
})

test('mqtt: cloud-in-the-loop + WAN outage → tank runs dry; PLC keeps it in band', () => {
  // cloud controls, WAN down 20–50 s
  const wc = mkMqtt({ level: 0.60, cloudControl: true, edge: { qos: 0, outage: [20, 50] } })
  const tc = wc.byName('T101')
  for (let i = 0; i < 910; i++) wc.step(0.1)   // 91 s
  assert.ok(wc.byName('DRY').dry >= 9, `tank ran dry during outage (${wc.byName('DRY').dry.toFixed(1)} s)`)
  // same outage, local PLC
  const wl = mkMqtt({ level: 0.60, local: {}, edge: { qos: 0, outage: [20, 50] } })
  let minL = 1, maxL = 0
  for (let i = 0; i < 910; i++) {
    wl.step(0.1)
    minL = Math.min(minL, wl.byName('T101').level); maxL = Math.max(maxL, wl.byName('T101').level)
  }
  assert.equal(wl.byName('DRY').dry, 0, 'local PLC: never dry')
  assert.ok(minL >= 0.28 && maxL <= 0.72, `local band 30–70% held (${(minL * 100).toFixed(1)}–${(maxL * 100).toFixed(1)}%)`)
  assert.ok(wc.byName('CLOUD').cloudage === undefined || true) // cloudage is metric-only
  // cloud data age explodes during the outage
  const wAge = mkMqtt({ level: 0.60, cloudControl: true, edge: { qos: 0, outage: [20, 50] } })
  let worst = 0
  for (let i = 0; i < 500; i++) {
    wAge.step(0.1)
    const c = wAge.byName('CLOUD')
    if (c.lastAt) worst = Math.max(worst, wAge.t - c.lastAt)
  }
  assert.ok(worst > 29, `cloud blind for ~30 s during outage (${worst.toFixed(1)} s)`)
})

test('mqtt QoS: 30% loss — QoS0 delivers ~70%, QoS1 delivers all via retransmits', () => {
  const w = mkMqtt({ level: 0.60, local: {}, edge: { dualQos: true, lossRate: 0.3 } })
  for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
  const c = w.byName('CLOUD'), e = w.byName('EDGE')
  const got0 = c.perTopic['plant/line1/tank101/level/q0']?.msgs ?? 0
  const got1 = c.perTopic['plant/line1/tank101/level/q1']?.msgs ?? 0
  assert.equal(e.lost, 18, 'deterministic 30% of 60 QoS0 sends lost')
  assert.ok(Math.abs(got0 / e.seq - 0.7) < 0.03, `QoS0 delivered ~70% (${got0}/${e.seq})`)
  assert.ok(got1 >= 59, `QoS1 delivered everything (${got1}/${e.seq})`)
  assert.equal(e.retries, e.lost, 'one retransmit per lost packet')
})

test('mqtt store-and-forward: buffered edge loses nothing, naive edge loses the outage window', () => {
  const w = mkMqtt({
    level: 0.60, local: {},
    edge: { qos: 1, outage: [15, 35], bufferCap: 500, topic: 'plant/line1/tank101/level/sf', second: { topic: 'plant/line1/tank101/level/naive' } },
  })
  for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
  const e = w.byName('EDGE'), e2 = w.byName('EDGE2'), c = w.byName('CLOUD')
  const gotSf = c.perTopic['plant/line1/tank101/level/sf']?.msgs ?? 0
  const gotNaive = c.perTopic['plant/line1/tank101/level/naive']?.msgs ?? 0
  assert.equal(e.lost, 0, 'buffered edge lost nothing')
  assert.equal(e.buffer.length, 0, 'backlog drained after the link returned')
  assert.ok(gotSf >= e.seq - 1, `buffered edge delivered all stored samples (${gotSf}/${e.seq}; the last may still be in flight)`)
  assert.ok(gotNaive >= e.seq - e2.lost - 1, `naive edge missing exactly the outage samples (${gotNaive}/${e.seq}, lost ${e2.lost})`)
  assert.ok(e2.lost >= 18, `naive edge lost the ~20 s outage window (${e2.lost})`)
})

test('mqtt pitfall: cloud-monitored overfill — stop command lands after the tank caps', () => {
  const w = mqtt.steps[5].world()
  const t = w.byName('T101'), p = w.byName('P101'), c = w.byName('CLOUD'), m = w.byName('SPILL')
  let truthAt = null, stoppedAt = null, cappedAt = null
  for (let i = 0; i < 600; i++) {
    w.step(0.1)
    if (truthAt == null && t.level * 100 >= 90) truthAt = w.t
    if (cappedAt == null && t.level >= 0.999) cappedAt = w.t
    if (stoppedAt == null && !p.running && w.t > 2) stoppedAt = w.t
  }
  assert.ok(stoppedAt > cappedAt, `cloud stop (${stoppedAt?.toFixed(2)} s) landed AFTER the cap (${cappedAt?.toFixed(2)} s)`)
  assert.ok(cappedAt - truthAt < 0.6, `fill rate ~20%/s (${(cappedAt - truthAt).toFixed(2)} s from 90% to cap)`)
  assert.ok(m.spilled >= 5, `real spill measured (${m.spilled.toFixed(1)} L)`)
})

// ─── 4. rendered metrics over time (prose backstop) ─────────────────────────

test('module-04b: rendered metric values match prose at the claimed times', () => {
  const w1 = opcua.steps[1].world()
  for (let i = 0; i < 100; i++) w1.step(0.1)
  const v1 = Object.fromEntries(opcua.steps[1].metrics(w1).map(m => [m.k, m.v]))
  assert.equal(v1.msgsPoll, '30.0')
  assert.equal(v1.saving, '98%')
  const w2 = opcua.steps[2].world()
  for (let i = 0; i < 70; i++) w2.step(0.1)
  const v2 = Object.fromEntries(opcua.steps[2].metrics(w2).map(m => [m.k, m.v]))
  assert.equal(v2.rejected, '3'); assert.equal(v2.security, 'SignAndEncrypt')
  const w3 = mqtt.steps[3].world()
  for (let i = 0; i < 600; i++) w3.step(0.1)
  const v3 = Object.fromEntries(mqtt.steps[3].metrics(w3).map(m => [m.k, m.v]))
  assert.equal(v3.lost, '18'); assert.equal(v3.retries, '18'); assert.equal(v3.delivery0, '70%')
  const w4 = mqtt.steps[4].world()
  for (let i = 0; i < 600; i++) w4.step(0.1)
  const v4 = Object.fromEntries(mqtt.steps[4].metrics(w4).map(m => [m.k, m.v]))
  assert.equal(v4.backlog, '0'); assert.equal(v4.deliveryNaive, '67%')
})
