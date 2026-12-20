// Unit tests for the sim engine — run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { World, tank, pump, valve, plc, processLine, conveyor, filler, hysteresisLogic, resetIds } from '../src/engine/sim.js'
import { rich, esc } from '../src/engine/sanitize.js'

// ─── sanitizer (DoD: no XSS) ─────────────────────────────────────────────────

test('sanitizer strips script/img/iframe tags entirely', () => {
  assert.equal(rich('<script>alert(1)</script>'), 'alert(1)')
  assert.equal(rich('<img src=x onerror=alert(1)>'), '')
  assert.equal(rich('<iframe src="evil"></iframe>'), '')
  assert.equal(rich('<body onload=alert(1)>hi'), 'hi')
  assert.equal(rich('<b onclick=alert(1)>bold</b>'), '<b>bold</b>')
  assert.equal(rich('<span class="term" onmouseover=alert(1)>PLC</span>'), '<span class="term">PLC</span>')
})

test('sanitizer escapes trick nesting and keeps allowed formatting', () => {
  // vector: '<<script>' — tokenizer sees '<' text + '<script>' tag; the '<' text
  // must be escaped and the script tag dropped, leaving no executable markup
  const out = rich('<<script>script>alert(1)</script>')
  assert.ok(!out.includes('<script'), 'no script tag survives')
  assert.ok(!out.includes('<'), 'no raw < survives')
  assert.equal(rich('<b>bold</b> and <code>x &lt; 30%</code>'), '<b>bold</b> and <code>x &lt; 30%</code>')
  assert.equal(rich('<span class="term">PLC</span>'), '<span class="term">PLC</span>')
  assert.equal(esc('<b>&'), '&lt;b&gt;&amp;')
})

// ─── audit r2 major 3: DOM-layer contract tests (DOM-free) ──────────────────

test('every ready lesson step: world factory, scene links resolvable, metrics valid', async () => {
  const { modules } = await import('../src/course/index.js')
  const { rich } = await import('../src/engine/sanitize.js')
  const vi = (await import('../src/i18n/vi.js')).default
  const en = (await import('../src/i18n/en.js')).default
  for (const m of modules) {
    for (const l of m.lessons) {
      if (!l.ready) continue
      const { default: lesson } = await import(`../src/course/lessons/${l.id}.js`)
      for (const [i, s] of lesson.steps.entries()) {
        assert.ok(s.world, `${l.id} step ${i}: has world factory`)
        const w = s.world()
        assert.ok(s.scene, `${l.id} step ${i}: has scene`)
        const spec = s.scene(w)
        const ids = new Set(spec.entities.map(e => e.id))
        for (const link of spec.links)
          assert.ok(ids.has(link.from) && ids.has(link.to),
            `${l.id} step ${i}: link ${link.from}->${link.to} resolvable`)
        if (s.metrics) {
          for (const mt of s.metrics(w))
            assert.ok(vi.metrics[mt.k] && en.metrics[mt.k],
              `${l.id} step ${i}: metric '${mt.k}' exists in vi+en`)
        }
        // lesson rich text survives the sanitizer without crashing
        for (const p of s.body ?? []) rich(p)
        if (s.callout) rich(s.callout.text)
      }
    }
  }
})

test('sanitize: comparison text and uppercase tags behave sanely', async () => {
  const { rich } = await import('../src/engine/sanitize.js')
  // plain comparison text must not be eaten by the tag tokenizer
  assert.ok(rich('5 < 10 > 2').includes('&lt; 10'), 'comparison survives')
  assert.ok(!rich('a < b > c').includes('<b>'), 'no accidental tag from < b >')
  assert.ok(!rich('a < b > c').includes('<'), 'no raw < survives')
  // uppercase / unquoted attrs
  assert.equal(rich('<SPAN CLASS="term">PLC</SPAN>'), '<span class="term">PLC</span>')
  assert.ok(!rich('<b class=term onclick=alert(1)>x</b>').includes('onclick'))
})

test('sanitize: tag stack is balanced (unclosed, stray closing, crossing tags)', () => {
  assert.equal(rich('<b>open'), '<b>open</b>')
  assert.equal(rich('</b>stray'), 'stray')
  assert.equal(rich('<b><i>x</b></i>'), '<b><i>x</i></b>')
  assert.equal(rich('<span class="term"><b>x</span>'), '<span class="term"><b>x</b></span>')
  assert.equal(rich('<b><i>a</b><code>b</code>'), '<b><i>a</i></b><code>b</code>')
  assert.equal(rich('<br></br>'), '<br>')
  assert.equal(rich('<b>1<br>2</b>'), '<b>1<br>2</b>')
})
test('progress.load rejects non-integer / negative steps', async () => {
  const store = {}
  globalThis.localStorage = {
    getItem: k => store[k] ?? null,
    setItem: (k, v) => { store[k] = v },
  }
  // fresh module instance reads the corrupted store
  store['sc:progress'] = JSON.stringify({
    x: 9, 'bottling-line': 3, 'scan-cycle': 2.9, 'made-up-lesson': 99, 'pid': -2,
  })
  const mod = await import(`../src/progress.js?corrupt=${Math.random()}`)
  const p = mod.progress
  // unknown keys and corrupted values dropped, valid lessons kept
  assert.equal(p.get('x'), 0)
  assert.equal(p.get('made-up-lesson'), 0)
  assert.equal(p.get('pid'), 0)
  assert.equal(p.get('bottling-line'), 3)
  assert.equal(p.get('scan-cycle'), 0, 'non-integer step dropped on load')
  assert.equal(p.totalPct(), 1, 'only valid lessons count toward progress')
  p.set('made-up-lesson', 5)
  assert.equal(p.get('made-up-lesson'), 0, 'unknown id cannot be written')
  assert.equal(p.totalPct(), 1)
  p.set('scan-cycle', 2.9)
  assert.equal(p.get('scan-cycle'), 2, 'set() floors floats')
  assert.ok(Number.isInteger(p.get('scan-cycle')))
  assert.equal(p.totalPct(), 2)
  // step 0 still marks the lesson as seen (first step reached)
  p.set('pid', 0)
  assert.equal(p.get('pid'), 0)
  assert.equal(p.done('pid'), true, 'first step counts as seen')
  assert.equal(p.totalPct(), 3)
  delete globalThis.localStorage   // cleanup — don't leak the mock into other tests
})

const mk = () => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T', cap: 100, level: 0.5 }))
  w.add(pump({ name: 'P', maxFlow: 3.4 }))
  w.add(valve({ name: 'V', open: 40 }))
  w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  w.add(processLine({ pumpName: 'P', tankName: 'T', valveName: 'V', maxFlow: 3.4 }))
  return w
}

test('tank integrates net flow', () => {
  const w = mk()
  const t = w.byName('T'), p = w.byName('P'), v = w.byName('V')
  p.running = true                      // +3.4 l/s
  // outflow = 40% of 3.4 = 1.36 → net +2.04 l/s
  for (let i = 0; i < 100; i++) w.step(0.1)   // 10 s
  assert.ok(t.vol > 50 + 20 - 0.5 && t.vol < 50 + 20 + 0.5, `vol=${t.vol}`)
})

test('stuck valve uses percent flow like a normal valve', () => {
  const w = mk()
  const v = w.byName('V')
  v.stuck = true
  assert.equal(v.flow(3.4), 0.4 * 3.4)
})

test('stuck-closed valve (lesson pitfall case) passes zero flow', () => {
  const w = mk()
  const v = w.byName('V')
  v.stuck = true; v.open = 0
  assert.equal(v.flow(3.4), 0)
})

// ─── regression: audit blockers ──────────────────────────────────────────────

test('lesson steps own their full world state (blocker: cross-step leak)', async () => {
  const { default: lesson } = await import('../src/course/lessons/scan-cycle.js')
  assert.ok(lesson.makeWorld, 'lesson exports makeWorld')
  // each step must ship its own world factory
  for (const [i, s] of lesson.steps.entries()) {
    const w = s.world()
    assert.equal(w.byName('PLC').scans, 0, `step ${i} world is fresh`)
  }
  // step 3 (index 2): autoControl wired — pump turns on below lo
  const w3 = lesson.steps[2].world()
  const c3 = w3.byName('PLC'), t3 = w3.byName('T101'), p3 = w3.byName('P101')
  t3.level = 0.2; t3.vol = 20
  c3.logic()
  assert.equal(p3.running, true, 'step 3 has hysteresis logic')
  // step 5 (index 4): stuck valve + fast scan
  const w5 = lesson.steps[4].world()
  assert.equal(w5.byName('V102').stuck, true)
  assert.equal(w5.byName('PLC').scanMs, 100)
})

test('scene spec keeps entity ids when merging live state (blocker: id overwrite)', async () => {
  const { default: lesson } = await import('../src/course/lessons/scan-cycle.js')
  const w = lesson.steps[0].world()
  const spec = lesson.steps[0].scene(w)
  // replicate main.js merge: live state must NOT clobber the scene id
  for (const e of spec.entities) {
    const live = w.byName(e.id)
    const merged = live ? { ...live, ...e } : e
    assert.equal(merged.id, e.id, 'scene id survives merge')
  }
  // and every link endpoint resolves to a scene entity
  const ids = new Set(spec.entities.map(e => e.id))
  for (const l of spec.links) {
    assert.ok(ids.has(l.from) && ids.has(l.to), `link ${l.from}->${l.to} resolvable`)
  }
})

test('valve clamps out-of-range targets', () => {
  const w = mk()
  const v = w.byName('V')
  v.target = 150
  for (let i = 0; i < 50; i++) w.step(0.1)
  assert.equal(v.open, 100)
})

// ─── module 01: conveyor & filler ────────────────────────────────────────────

test('conveyor moves bottles and counts produced', () => {
  const w = new World()
  const c = w.add(conveyor({ name: 'C', running: true, speed: 1, auto: false }))
  c.spawn()
  for (let i = 0; i < 300; i++) w.step(0.1)   // 30 s
  assert.equal(c.produced, 1, 'bottle exits line')
  assert.equal(c.filled, 0, 'unfilled bottle counts as rejected')
  assert.equal(c.rejected, 1)
})

test('conveyor auto-infeed spawns bottles while running', () => {
  const w = new World()
  const c = w.add(conveyor({ name: 'C', running: true, speed: 1 }))
  for (let i = 0; i < 100; i++) w.step(0.1)   // 10 s → ~4-5 bottles
  assert.ok(c.bottles.length + c.produced >= 4, `infeed works (${c.bottles.length} on line, ${c.produced} out)`)
})

test('filler fills bottles at its station and drains tank', () => {
  resetIds()
  const w = new World()
  const t = w.add(tank({ name: 'T', cap: 60, level: 0.8 }))
  const c = w.add(conveyor({ name: 'C', running: true, speed: 1, auto: false }))
  const f = w.add(filler({ name: 'F', dose: 0.5 }))
  c.spawn()
  const v0 = t.vol
  for (let i = 0; i < 200; i++) w.step(0.1)   // 20 s
  assert.equal(c.filled, 1, 'bottle was filled')
  assert.ok(t.vol < v0, 'tank lost volume to filler')
})

test('filler cannot drain tank below zero and rejects when tank empty', () => {
  resetIds()
  const w = new World()
  const t = w.add(tank({ name: 'T', cap: 60, level: 0.02 }))  // 1.2 L — enough for 1 dose
  const c = w.add(conveyor({ name: 'C', running: true, speed: 1, auto: false }))
  w.add(filler({ name: 'F', dose: 1 }))
  c.spawn()
  for (let i = 0; i < 400; i++) w.step(0.1)
  assert.ok(Math.abs(t.vol - 0.2) < 1e-9, `first fill leaves 0.2 L (got ${t.vol})`)
  assert.equal(c.filled, 1)
  c.spawn()                                   // second bottle: tank below dose threshold
  for (let i = 0; i < 200; i++) w.step(0.1)
  assert.equal(c.filled, 1, 'no second fill — tank below threshold')
  assert.ok(t.vol >= 0)
})

test('lesson stepWorld factories: bottling-line steps are fresh & configured', async () => {
  const { default: lesson } = await import('../src/course/lessons/bottling-line.js')
  for (const [i, s] of lesson.steps.entries()) {
    const w = s.world()
    assert.equal(w.byName('C101').produced, 0, `step ${i} fresh conveyor`)
  }
  const w3 = lesson.steps[2].world()
  assert.equal(w3.byName('C101').running, true, 'step 3 line running')
  // interlock check (step 4): hysteresis + low level → after PLC logic, line behaves
  const w4 = lesson.steps[3].world()
  assert.ok(w4.byName('T101').level < 0.25, 'step 4 starts low')
})

// ─── audit round-1 blockers: LL interlock, blind fill, endpoint resolvability ─

test('LL interlock latches: stops at LL, stays stopped, restarts above reset band', async () => {
  const { default: lesson } = await import('../src/course/lessons/bottling-line.js')
  const w = lesson.steps[3].world()   // lineRunning + autoControl, level 0.18
  const t = w.byName('T101'), c = w.byName('C101')
  // run until the latch trips
  let stopped = false
  for (let i = 0; i < 1200; i++) { w.step(0.1); if (!c.running) { stopped = true; break } }
  assert.ok(stopped, 'interlock tripped at LL')
  assert.ok(t.level <= 0.16, `level pinned near LL (${t.level.toFixed(2)})`)
  // latch: ≥20 s with no intervention — line must NOT chatter back on
  for (let i = 0; i < 200; i++) w.step(0.1)
  assert.equal(c.running, false, 'stays stopped while level below reset band')
  assert.ok(t.level <= 0.31, `level stays under reset band (${t.level.toFixed(2)})`)
  // operator refills above reset band (LL + deadband) → PLC restarts line
  t.vol = t.cap * 0.5; t.level = 0.5
  for (let i = 0; i < 5; i++) w.step(0.1)
  assert.equal(c.running, true, 'line restarts after level exceeds reset band')
})

test('step 3: tank visibly drains — filler outpaces pump refill (stepped sim)', async () => {
  const { default: lesson } = await import('../src/course/lessons/bottling-line.js')
  const w = lesson.steps[2].world()   // level 0.8, line running, autoControl
  const t = w.byName('T101')
  for (let i = 0; i < 300; i++) w.step(0.1)   // 30 s of production
  assert.ok(t.level < 0.8, `tank drained (${(t.level * 100).toFixed(0)}%)`)
  assert.ok(t.level > 0.15, 'still above LL in this window (interlock not yet)')
  assert.ok(w.byName('C101').filled > 3, 'bottles were filled along the way')
})

test('blind (timer) filler wastes product: bottles exit unfilled', async () => {
  const { default: lesson } = await import('../src/course/lessons/bottling-line.js')
  const w = lesson.steps[4].world()   // blind: true → filler mode 'timer'
  const f = w.byName('F101'), c = w.byName('C101'), t = w.byName('T101')
  assert.equal(f.mode, 'timer', 'pitfall step uses timer mode')
  for (let i = 0; i < 400; i++) w.step(0.1)   // 40 s
  assert.ok(f.wasted > 0, 'product wasted on the belt')
  // poor yield: most exiting bottles are NOT filled
  const yieldPct = c.filled / Math.max(1, c.produced)
  assert.ok(yieldPct < 0.6, `yield low in blind mode (${(yieldPct * 100).toFixed(0)}%)`)
  assert.ok(t.level < 0.8, 'tank still drained (waste included)')
})

test('bottling-line scene links resolve to scene entities', async () => {
  const { default: lesson } = await import('../src/course/lessons/bottling-line.js')
  const w = lesson.steps[2].world()
  const spec = lesson.steps[2].scene(w)
  const ids = new Set(spec.entities.map(e => e.id))
  for (const l of spec.links)
    assert.ok(ids.has(l.from) && ids.has(l.to), `link ${l.from}->${l.to} resolvable`)
})

test('valve snaps to target without oscillation', () => {
  const w = mk()
  const v = w.byName('V')
  v.target = 50
  for (let i = 0; i < 200; i++) w.step(0.1)
  assert.equal(v.open, 50)
})

test('PLC scan runs logic at configured rate', () => {
  const w = mk()
  const c = w.byName('PLC')
  let calls = 0
  c.logic = () => calls++
  for (let i = 0; i < 100; i++) w.step(0.1)   // 10 s at 100 ms scan ≈ 100 scans
  assert.equal(calls, 100)
})

test('hysteresis: pump turns on below lo, off above hi', () => {
  const w = mk()
  const t = w.byName('T'), p = w.byName('P'), c = w.byName('PLC')
  c.logic = hysteresisLogic({ world: w, tankName: 'T', pumpName: 'P', lo: 0.35, hi: 0.75 })
  t.level = 0.2; t.vol = 20
  c.logic()
  assert.equal(p.running, true)
  t.level = 0.8; t.vol = 80
  c.logic()
  assert.equal(p.running, false)
  // in band: state kept
  t.level = 0.5; t.vol = 50
  c.logic()
  assert.equal(p.running, false)
})

test('tank clamps at 0 and cap', () => {
  const w = mk()
  const t = w.byName('T'), v = w.byName('V'), p = w.byName('P')
  p.running = false
  v.target = 100; v.open = 100
  for (let i = 0; i < 600; i++) w.step(0.1)
  assert.equal(t.vol, 0)
  p.running = true
  v.target = 0; v.open = 0
  for (let i = 0; i < 600; i++) w.step(0.1)
  assert.equal(t.vol, 100)
})