// Unit tests for the sim engine — run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds } from '../src/engine/sim.js'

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