// ─── Sandbox: free-play plant model (DOM-free, shared by UI + tests) ─────────
// A small plant the learner drives by hand: tank T101, pump P101, valve V102,
// level sensor LT101, PLC (auto loop) and HMI. Faults can be injected live.
// Every metric is measured from the running world — nothing is hardcoded.
import { World, tank, pump, valve, sensor, plc, resetIds, uid, clamp } from './sim.js'

export const SANDBOX_DEFAULTS = {
  mode: 'auto', level: 0.5, lo: 0.35, hi: 0.75, valve: 50,
  pumpRunning: false, pumpDead: false, relayStuck: false,
  sensorStuck: false, valveStuck: false,
  cap: 100, pumpMax: 2.5, valveMax: 1.2, scanMs: 100,
}

export function makeSandbox(cfg = {}) {
  const c = { ...SANDBOX_DEFAULTS, ...cfg }
  resetIds()
  const w = new World()
  const sb = {
    mode: c.mode === 'manual' ? 'manual' : 'auto',
    lo: clamp(c.lo, 0.05, 0.85),
    hi: clamp(c.hi, 0.1, 0.95),
    pumpDead: !!c.pumpDead,
    relayStuck: !!c.relayStuck,
    sensorStuck: !!c.sensorStuck,
    valveStuck: !!c.valveStuck,
    manualPump: !!c.pumpRunning,
    valveTarget: clamp(c.valve, 0, 100),
  }
  if (sb.hi <= sb.lo + 0.05) sb.hi = Math.min(0.95, sb.lo + 0.05)
  w.sb = sb

  const T = w.add(tank({ name: 'T101', cap: c.cap, level: clamp(c.level, 0, 1) }))
  const P = w.add(pump({
    name: 'P101', maxFlow: c.pumpMax,
    running: sb.mode === 'manual' && !sb.pumpDead && (sb.relayStuck || sb.manualPump),
  }))
  P.dead = sb.pumpDead
  const V = w.add(valve({ name: 'V102', open: sb.valveTarget, stuck: sb.valveStuck }))
  V.dead = sb.valveStuck
  const LT = w.add(sensor({ name: 'LT101', read: () => T.level, failed: sb.sensorStuck }))
  LT.value = T.level
  LT.dead = sb.sensorStuck

  // supply pump → tank, tank → outlet valve
  w.add({
    kind: 'line', id: uid(), name: 'SUPPLY',
    step() {
      if (P.running && !sb.pumpDead) T.inflow += P.flow()
      T.outflow += V.flow(c.valveMax)
    },
  })

  w.add({
    kind: 'spill', id: uid(), name: 'SPILL', spilled: 0,
    step(dt) {
      if (T.level >= 0.999 && T.inflow > T.outflow)
        this.spilled += (T.inflow - T.outflow) * dt
    },
  })

  const HMI = w.add({
    kind: 'monitor', id: uid(), name: 'HMI',
    inBand: 0, total: 0, dry: 0, alarmCount: 0,
    alarmHigh: false, alarmLow: false, highLatch: false, lowLatch: false,
    step(dt) {
      this.total += dt
      if (T.level >= sb.lo - 0.005 && T.level <= sb.hi + 0.005) this.inBand += dt
      if (T.level <= 0.001) this.dry += dt
      if (!this.highLatch && T.level >= 0.9) { this.highLatch = true; this.alarmCount++ }
      else if (this.highLatch && T.level < 0.85) this.highLatch = false
      if (!this.lowLatch && T.level <= 0.1) { this.lowLatch = true; this.alarmCount++ }
      else if (this.lowLatch && T.level > 0.15) this.lowLatch = false
      this.alarmHigh = this.highLatch
      this.alarmLow = this.lowLatch
    },
  })

  // PLC auto loop: hysteresis on the LT101 reading (a stuck sensor lies to it)
  const PLC = w.add(plc({
    name: 'PLC', scanMs: c.scanMs,
    logic() {
      if (sb.mode !== 'auto') return
      let want = P.running
      if (LT.value < sb.lo) want = true
      else if (LT.value > sb.hi) want = false
      if (sb.relayStuck) want = true
      P.running = sb.pumpDead ? false : want
    },
  }))
  PLC.logic()
  w.step(0)
  return w
}

// UI mutations go through here so invariants (ranges, stuck faults, dead pump)
// stay in one place and are testable without a DOM.
export function applyControl(world, patch = {}) {
  const sb = world.sb
  const P = world.byName('P101'), V = world.byName('V102'), LT = world.byName('LT101')
  if (!sb || !P || !V || !LT) return sb

  if (patch.mode === 'auto' || patch.mode === 'manual') sb.mode = patch.mode
  if (patch.lo != null) sb.lo = clamp(Number(patch.lo), 0.05, 0.85)
  if (patch.hi != null) sb.hi = clamp(Number(patch.hi), 0.1, 0.95)
  if (sb.hi <= sb.lo + 0.05) sb.hi = Math.min(0.95, sb.lo + 0.05)
  if (patch.valve != null) {
    sb.valveTarget = clamp(Number(patch.valve) || 0, 0, 100)
    if (!sb.valveStuck) V.target = sb.valveTarget
  }
  if (patch.pumpOn != null && sb.mode === 'manual')
    sb.manualPump = !!patch.pumpOn
  if (patch.pumpDead != null) {
    sb.pumpDead = !!patch.pumpDead
    P.dead = sb.pumpDead
    if (sb.pumpDead) P.running = false
  }
  if (patch.relayStuck != null) sb.relayStuck = !!patch.relayStuck
  if (patch.sensorStuck != null) {
    sb.sensorStuck = !!patch.sensorStuck
    LT.failed = sb.sensorStuck
    LT.dead = sb.sensorStuck
  }
  if (patch.valveStuck != null) {
    sb.valveStuck = !!patch.valveStuck
    V.stuck = sb.valveStuck
    V.dead = sb.valveStuck
    if (!sb.valveStuck) V.target = sb.valveTarget
  }
  // Output stage invariant: a welded relay holds the pump ON in BOTH modes
  // (manual OFF cannot stop it); a dead pump always wins. In auto the PLC scan
  // logic owns the output, so re-run it once for immediate UI consistency.
  if (sb.mode === 'manual') P.running = !sb.pumpDead && (sb.relayStuck || sb.manualPump)
  else world.byName('PLC')?.logic()
  return sb
}

export function sandboxMetrics(w) {
  const T = w.byName('T101'), P = w.byName('P101'), V = w.byName('V102'), S = w.byName('SPILL'), H = w.byName('HMI'), sb = w.sb
  const net = T.inflow - T.outflow
  const lvl = Math.round(T.level * 100)
  return [
    { k: 'level', v: `${lvl}%`, cls: lvl >= 90 || lvl <= 10 ? 'bad' : '' },
    { k: 'pump', v: P.running ? 'ON' : 'OFF', cls: P.running ? 'good' : '' },
    { k: 'flow', v: `${net >= 0 ? '+' : ''}${net.toFixed(1)} L/s` },
    { k: 'valve', v: `${Math.round(V.open)}%`, cls: sb.valveStuck ? 'bad' : '' },
    { k: 'mode', v: sb.mode === 'auto' ? 'AUTO' : 'MAN' },
    { k: 'inband', v: H.total > 0 ? `${Math.round((H.inBand / H.total) * 100)}%` : '—', cls: H.total > 1 && H.inBand / H.total > 0.9 ? 'good' : '' },
    { k: 'spill', v: `${S.spilled.toFixed(1)} L`, cls: S.spilled > 0.5 ? 'bad' : '' },
    { k: 'dry', v: `${H.dry.toFixed(1)} s`, cls: H.dry > 0.5 ? 'bad' : '' },
    { k: 'alarms', v: `${H.alarmCount}`, cls: H.alarmHigh || H.alarmLow ? 'bad' : '' },
  ]
}

export function sandboxScene() {
  return {
    entities: [
      { id: 'T101', type: 'tank', gx: -2, gy: 1.2, label: 'T101' },
      { id: 'P101', type: 'pump', gx: -2.4, gy: -2.2, label: 'P101' },
      { id: 'V102', type: 'valve', gx: 1.2, gy: 2.2, label: 'V102' },
      { id: 'LT101', type: 'sensor', gx: -0.2, gy: 2.6, label: 'LT101' },
      { id: 'PLC', type: 'plc', gx: 1.2, gy: -2.2, label: 'PLC' },
      { id: 'HMI', type: 'hmi', gx: 2.9, gy: -0.4, label: 'HMI' },
    ],
    links: [
      { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
      { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 0.5 },
      { from: 'LT101', to: 'PLC', kind: 'wire', packet: 'data', rate: 2 },
      { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: 0.6, when: w => w.sb?.mode === 'auto' },
      { from: 'PLC', to: 'HMI', kind: 'wire', packet: 'data', rate: 0.8 },
    ],
  }
}
