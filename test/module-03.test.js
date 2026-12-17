// Module 03 tests: plc-scada-hmi + tags-scanrate + historian
// Contract checks (DOM-contract style) + behavioral sim tests. DOM-free, deterministic.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rich } from '../src/engine/sanitize.js'

const vi = (await import('../src/i18n/vi.js')).default
const en = (await import('../src/i18n/en.js')).default
const LESSONS = {}
for (const id of ['plc-scada-hmi', 'tags-scanrate', 'historian']) {
  LESSONS[id] = (await import(`../src/course/lessons/${id}.js`)).default
}

// ─── 1. structure: default export shape, 5–6 steps, fresh worlds ─────────────

test('module-03: default export shape, 5–6 steps, makeWorld exported, fresh worlds', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    assert.equal(L.id, id)
    assert.equal(L.level, 'beginner')
    assert.ok(typeof L.makeWorld === 'function', `${id}: makeWorld`)
    assert.ok(L.steps.length >= 5 && L.steps.length <= 6, `${id}: ${L.steps.length} steps in [5,6]`)
    assert.ok(L.goals.length >= 2, `${id}: goals`)
    for (const [i, s] of L.steps.entries()) {
      assert.ok(['problem', 'solution', 'technique', 'pitfall'].includes(s.chapter), `${id} step ${i}: chapter`)
      assert.ok(s.short && s.title && s.body.length >= 1 && s.callout?.text, `${id} step ${i}: short/title/body/callout`)
      assert.ok(['insight', 'tip', 'warn'].includes(s.callout.kind), `${id} step ${i}: callout kind`)
      assert.ok(typeof s.world === 'function' && typeof s.scene === 'function' && typeof s.metrics === 'function', `${id} step ${i}: world/scene/metrics`)
      const a = s.world(), b = s.world()
      assert.notEqual(a, b, `${id} step ${i}: fresh world instance`)
      for (const e of a.entities.values()) {
        const other = b.byName(e.name)
        assert.ok(other && other !== e, `${id} step ${i}: entity ${e.name} is a fresh instance`)
      }
    }
  }
})

// ─── 2. scene contract: DRAW types, id === world name, link endpoints ────────

const DRAW_TYPES = new Set(['tank', 'pump', 'valve', 'plc', 'hmi', 'sensor', 'conveyor', 'filler'])

test('module-03: scene ids resolve as world names, DRAW types valid, links resolvable', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      const spec = s.scene(w)
      const ids = new Set(spec.entities.map(e => e.id))
      for (const e of spec.entities) {
        assert.ok(DRAW_TYPES.has(e.type), `${id} step ${i}: entity ${e.id} type '${e.type}' is an existing DRAW key`)
        const live = w.byName(e.id)
        assert.ok(live, `${id} step ${i}: scene id '${e.id}' resolves in world`)
        assert.equal(live.name, e.id, `${id} step ${i}: scene id === world name`)
      }
      for (const l of spec.links)
        assert.ok(ids.has(l.from) && ids.has(l.to), `${id} step ${i}: link ${l.from}->${l.to} resolvable`)
    }
  }
})

// ─── 3. metrics contract: keys in vi+en, computed from live state ────────────

test('module-03: metric keys exist in vi+en and respond to world state', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      for (const m of s.metrics(w)) {
        assert.ok(vi.metrics[m.k] && en.metrics[m.k], `${id} step ${i}: metric '${m.k}' exists in vi+en`)
        assert.ok(!/NaN|Infinity/.test(String(m.v)), `${id} step ${i}: metric ${m.k}=${m.v}`)
      }
    }
  }
  // live-derived: level metric follows the tank
  const w = LESSONS['historian'].steps[0].world()
  const before = LESSONS['historian'].steps[0].metrics(w).find(m => m.k === 'level').v
  w.byName('T101').level = 0.99
  const after = LESSONS['historian'].steps[0].metrics(w).find(m => m.k === 'level').v
  assert.notEqual(before, after, 'level metric follows world state')
})

test('module-03: rich() sanitizes all body + callout text', () => {
  for (const L of Object.values(LESSONS))
    for (const s of L.steps) {
      for (const p of s.body) assert.ok(!rich(p).includes('<script'), 'no script survives')
      rich(s.callout.text)
    }
})

// ─── 4. behavioral: plc-scada-hmi ─────────────────────────────────────────────

test('plc-scada-hmi: HMI 200ms catches every slug window; SCADA 1s misses most', () => {
  const L = LESSONS['plc-scada-hmi']
  const run = (withScada) => {
    const s = L.steps[withScada ? 2 : 1]
    const w = s.world()
    for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
    const e = w.byName('EXC')
    const obs = withScada ? w.byName('SCADA') : w.byName('HMI')
    return { windows: e.windows, seen: obs.seen.size }
  }
  const hmi = run(false), scada = run(true)
  assert.ok(hmi.windows >= 8, `slugs occurred (${hmi.windows})`)
  assert.equal(hmi.seen, hmi.windows, `HMI 200 ms catches all (${hmi.seen}/${hmi.windows})`)
  assert.ok(scada.seen < hmi.windows, `SCADA 1 s misses (${scada.seen}/${scada.windows})`)
  assert.ok(scada.seen <= Math.ceil(hmi.windows / 2), `SCADA sees at most half (${scada.seen})`)
})

test('plc-scada-hmi: remote command latency ≈ 1 poll cycle (1000 ms)', () => {
  const L = LESSONS['plc-scada-hmi']
  const w = L.steps[3].world()
  for (let i = 0; i < 150; i++) w.step(0.1)
  const s = w.byName('SCADA'), p = w.byName('P101')
  assert.equal(p.running, false, 'command landed: pump stopped')
  const latency = (s.cmdLandAt - s.cmdClickAt) * 1000
  assert.ok(latency >= 990 && latency <= 1010, `latency ≈ 1000 ms (${latency.toFixed(0)})`)
})

test('plc-scada-hmi: interlock in PLC caps at ~95.8% no spill; in SCADA overflows 1.8 L', () => {
  const L = LESSONS['plc-scada-hmi']
  // PLC-side guard (correct tier)
  const wp = L.makeWorld({ mode: 'man', pumpRunning: true, level: 0.85, cap: 40, demand: 10, plcGuard: true })
  let maxL = 0
  for (let i = 0; i < 300; i++) { wp.step(0.1); maxL = Math.max(maxL, wp.byName('T101').level) }
  assert.ok(maxL < 0.97, `PLC interlock holds just above threshold (${(maxL * 100).toFixed(1)}%)`)
  assert.equal(wp.byName('P101').running, false, 'PLC interlock stopped the pump')
  // SCADA-side interlock (pitfall)
  const ws = L.steps[4].world()
  let cappedAt = null
  for (let i = 0; i < 300; i++) {
    ws.step(0.1)
    const t = ws.byName('T101')
    if (cappedAt == null && t.level >= 0.999) cappedAt = ws.t
  }
  const s = ws.byName('SCADA'), t = ws.byName('T101'), sp = ws.byName('SPILL')
  assert.ok(s.cmdLandAt != null, 'SCADA eventually acted')
  assert.ok(s.cmdLandAt - s.crossedAt >= 1.3, `reaction ≥ 1.3 s (${((s.cmdLandAt - s.crossedAt) * 1000).toFixed(0)} ms)`)
  assert.ok(sp.spilled > 1 && sp.spilled < 3, `spill ≈ 1.8 L (${sp.spilled.toFixed(1)})`)
  assert.ok(cappedAt != null && cappedAt < s.cmdLandAt, `tank hit the brim at ${cappedAt?.toFixed(1)} s, BEFORE the command landed (${s.cmdLandAt?.toFixed(1)} s)`)
})

// ─── 5. behavioral: tags-scanrate ─────────────────────────────────────────────

test('tags-scanrate: poll 2000ms misses most bottles, 100ms catches all', () => {
  const L = LESSONS['tags-scanrate']
  const run = (pollMs) => {
    const w = L.makeWorld({ lineRunning: true, pollMs })
    for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
    const c = w.byName('C101'), p = w.byName('POLL')
    const passed = c.produced + c.bottles.filter(b => b.x >= 0.39).length
    return { passed, detected: p.detected }
  }
  const slow = run(2000), fast = run(100)
  assert.ok(slow.passed >= 20, `bottles passed the sensor (${slow.passed})`)
  assert.ok(slow.detected <= slow.passed * 0.4, `slow poll catches ≤40% (${slow.detected}/${slow.passed})`)
  assert.equal(fast.detected, fast.passed, `fast poll catches all (${fast.detected}/${fast.passed})`)
})

test('tags-scanrate: bottle window ≈ 0.4 s (poll 500 ms sits in the gray zone)', () => {
  const L = LESSONS['tags-scanrate']
  const w = L.makeWorld({ lineRunning: true, pollMs: 500 })
  for (let i = 0; i < 600; i++) w.step(0.1)
  const c = w.byName('C101'), p = w.byName('POLL')
  const passed = c.produced + c.bottles.filter(b => b.x >= 0.39).length
  // gray zone: catches most but not all
  assert.ok(p.detected > passed * 0.5 && p.detected < passed, `500 ms catches most, not all (${p.detected}/${passed})`)
})

test('tags-scanrate: message rate = polls/s × tags per poll', () => {
  const L = LESSONS['tags-scanrate']
  const w = L.steps[4].world()   // pitfall: 100 ms × 3 tags
  const p = w.byName('POLL')
  assert.equal(p.pollMs, 100)
  assert.equal(p.tagsPerPoll, 3)
  assert.equal(p.rate(), 30, '30 tags/sec')
  const metric = L.steps[4].metrics(w).find(m => m.k === 'rate').v
  assert.equal(metric, '30/s')
})

// ─── 6. behavioral: historian ─────────────────────────────────────────────────

test('historian: live-only stores nothing', () => {
  const L = LESSONS['historian']
  const w = L.steps[0].world()
  for (let i = 0; i < 300; i++) w.step(0.1)   // 30 s of live values
  assert.equal(w.byName('HIST')?.points?.length ?? 0, 0, 'no historian → 0 points')
})

test('historian: every-scan keeps full fidelity; deadband compresses ~15x within error ≤ deadband', () => {
  const L = LESSONS['historian']
  const run = (deadband) => {
    const w = L.makeWorld({ auto: true, level: 0.5, demand: 40, hist: true, intervalMs: 100, deadband, maxMs: 2 })
    for (let i = 0; i < 600; i++) w.step(0.1)   // 60 s
    const h = w.byName('HIST')
    return { n: h.points.length, err: h.errMax() }
  }
  const full = run(0), comp = run(2)
  assert.equal(full.n, 600, '100 ms cadence → 600 points in 60 s')
  assert.equal(full.err, 0, 'no compression → zero recorded error')
  assert.ok(comp.n < full.n / 10, `compression ≥10× (${full.n} → ${comp.n})`)
  assert.ok(comp.err <= 2, `error clamped by deadband (${comp.err.toFixed(2)} ≤ 2)`)
})

test('historian: max interval keeps flat tags alive', () => {
  const L = LESSONS['historian']
  const w = L.steps[3].world()
  const h = w.byName('HIST')
  const p0 = h.points.length
  for (let i = 0; i < 300; i++) w.step(0.1)   // 30 s
  const added = h.points.length - p0
  assert.ok(added >= 13 && added <= 17, `forced sample every 2 s → ~15 points/30 s (${added})`)
})

test('historian: wide deadband hides a real excursion (trend min 30% vs truth 20%)', () => {
  const L = LESSONS['historian']
  const w = L.steps[4].world()   // deadband 10, crisis at 8 s
  for (let i = 0; i < 600; i++) w.step(0.1)
  const h = w.byName('HIST'), tr = w.byName('TRUTH')
  const trendMin = Math.min(...h.points.map(p => p.v))
  assert.equal(h.points.length, 3, `wide deadband stores only 3 points (${h.points.length})`)
  assert.ok(trendMin >= 29 && trendMin <= 31, `trend bottoms at ~30% (${trendMin.toFixed(0)}%)`)
  assert.ok(tr.min < 21, `truth dipped to ~20% (${tr.min.toFixed(1)}%)`)
  assert.ok(trendMin - tr.min >= 9, `trend hides ≥9 points of the excursion (${(trendMin - tr.min).toFixed(1)})`)
})

// ─── 7. no NaN/Infinity anywhere after long simulated time ────────────────────

test('module-03: no NaN/Infinity in any lesson world after 150 s', () => {
  for (const [id, L] of Object.entries(LESSONS)) {
    for (const [i, s] of L.steps.entries()) {
      const w = s.world()
      for (let k = 0; k < 1500; k++) w.step(0.1)
      for (const e of w.entities.values())
        for (const [key, v] of Object.entries(e))
          if (typeof v === 'number')
            assert.ok(Number.isFinite(v), `${id} step ${i}: ${e.name}.${key} = ${v}`)
      if (s.metrics)
        for (const mt of s.metrics(w))
          assert.ok(!/NaN|Infinity/.test(String(mt.v)), `${id} step ${i}: metric ${mt.k}=${mt.v}`)
    }
  }
})
