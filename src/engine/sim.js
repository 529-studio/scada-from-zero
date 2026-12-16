// ─── Sim core ────────────────────────────────────────────────────────────────
// The plant runs on real integration: tank level = ∫(inflow − outflow) dt.
// Lessons only set initial conditions + parameters; the metrics you see are
// computed here, never hardcoded.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
let nextId = 1
export const uid = () => `e${nextId++}`
export const resetIds = () => { nextId = 1 }

// ─── Primitives ──────────────────────────────────────────────────────────────

// Tank: holds liquid, integrates net flow. Capacity in litres, level 0..1.
export function tank({ cap = 100, level = 0.4, name = 'tank' } = {}) {
  return {
    kind: 'tank', id: uid(), name, cap, level,
    inflow: 0, outflow: 0, vol: cap * level,
    step(dt) {
      this.vol = clamp(this.vol + (this.inflow - this.outflow) * dt, 0, this.cap)
      this.level = this.vol / this.cap
      this.inflow = 0; this.outflow = 0   // consumers re-declare each tick
    },
  }
}

// Pump: pushes flow when running. Flow scales with speed (0..1).
export function pump({ maxFlow = 4, running = false, speed = 1, name = 'pump' } = {}) {
  return {
    kind: 'pump', id: uid(), name, maxFlow, running, speed, hours: 0,
    flow() { return this.running ? this.maxFlow * this.speed : 0 },
    step(dt) { if (this.running) this.hours += dt / 3600 },
  }
}

// Valve: 0..100% opening, optional stuck fault.
export function valve({ open = 0, name = 'valve', stuck = false } = {}) {
  return {
    kind: 'valve', id: uid(), name, open, target: open, stuck,
    flow(maxFlow) { return (this.open / 100) * maxFlow },
    step(dt, rate = 60) {
      if (this.stuck) return
      this.target = clamp(this.target, 0, 100)   // target must stay in range
      if (this.open === this.target) return
      const dir = Math.sign(this.target - this.open)
      const next = this.open + dir * rate * dt
      // snap at target — never oscillate around it
      this.open = dir > 0 ? Math.min(next, this.target) : Math.max(next, this.target)
    },
  }
}

// Sensor: reads a value, can fail (flatline / drift).
export function sensor({ read = () => 0, name = 'sensor', failed = false } = {}) {
  return {
    kind: 'sensor', id: uid(), name, failed,
    value: 0,
    step() { this.value = this.failed ? this.value : read() },
  }
}

// PLC: runs a scan cycle — Read inputs, Think (logic), Write outputs.
// The scan itself takes time; that's the whole point of lesson "scan-cycle".
export function plc({ logic = () => {}, name = 'PLC', scanMs = 100 } = {}) {
  return {
    kind: 'plc', id: uid(), name, scanMs, phase: 'read', phaseT: 0,
    scans: 0, logic,
    step(dt) {
      this.phaseT += dt * 1000
      while (this.phaseT >= this.scanMs) {
        this.phaseT -= this.scanMs
        this.scans++
        this.logic()      // Think: outputs computed from last-read inputs
      }
      this.phase = this.phaseT < this.scanMs / 3 ? 'read'
        : this.phaseT < (2 * this.scanMs) / 3 ? 'think' : 'write'
    },
  }
}

// ─── Process line: wires pump → tank → valve so flows actually integrate ────
export function processLine({ pumpName, tankName, valveName, maxFlow = 3.4, name = 'line' } = {}) {
  return {
    kind: 'line', id: uid(), name,
    step() {
      const w = this.world
      if (!w) return
      const t = w.byName(tankName), p = w.byName(pumpName), v = w.byName(valveName)
      if (!t || !p || !v) return
      if (p.running) t.inflow += p.flow()
      t.outflow += v.flow(maxFlow)
    },
  }
}

// ─── Conveyor: moves bottles along, counting good/fill/capped units ─────────
export function conveyor({ speed = 1, name = 'conveyor', running = false, interval = 2.2, auto = true } = {}) {
  return {
    kind: 'conveyor', id: uid(), name, running, speed, interval, auto,
    bottles: [],           // each: { x: 0..1 progress, filled: bool, capped: bool }
    produced: 0, filled: 0, capped: 0, rejected: 0,
    spawn(bottle = {}) { this.bottles.push({ x: 0, filled: false, capped: false, ...bottle }) },
    step(dt) {
      // infeed: a new empty bottle every `interval` seconds while running
      if (this.running && this.auto) {
        this._t = (this._t ?? this.interval) + dt
        if (this._t >= this.interval) { this._t = 0; if (this.bottles.length < 12) this.spawn() }
      }
      if (!this.running) return
      for (const b of this.bottles) b.x += this.speed * dt * 0.08
      // bottles exiting the line are counted & removed
      this.bottles = this.bottles.filter(b => {
        if (b.x >= 1) { this.produced++; if (b.filled) { this.filled++; this.capped++ } else this.rejected++; return false }
        return true
      })
    },
  }
}

// Filler station: dispenses product into bottles beneath it.
// mode 'position' (default): only fills a bottle inside the station window.
// mode 'timer' (the pitfall): dispenses on a fixed cadence ignoring position —
// product lands on the belt between bottles; bottles pass through unfilled.
export function filler({ dose = 1.2, name = 'filler', mode = 'position', period = 3.7 } = {}) {
  return {
    kind: 'filler', id: uid(), name, dose, mode, period, busy: 0, wasted: 0,
    step(dt, conveyor, tank) {
      if (this.busy > 0) { this.busy -= dt }
      if (!conveyor?.running || !tank) return
      if (this.mode === 'timer') {
        // blind dispensing: squirt every `period` seconds no matter what is below
        this._t = (this._t ?? 0) + dt
        if (this._t >= this.period && tank.vol > 0.5) {
          this._t = 0
          const under = conveyor.bottles.some(b => Math.abs(b.x - 0.35) < 0.04 && !b.filled)
          if (under) {
            const b = conveyor.bottles.find(b => Math.abs(b.x - 0.35) < 0.04 && !b.filled)
            b.filled = true
            tank.vol = clamp(tank.vol - this.dose, 0, tank.cap)
            tank.level = tank.vol / tank.cap
            this.busy = this.dose
          } else {
            this.wasted += this.dose                       // product on the floor
            tank.vol = clamp(tank.vol - this.dose, 0, tank.cap)
            tank.level = tank.vol / tank.cap
          }
        }
        return
      }
      // position mode: fill any bottle currently in the station window
      for (const b of conveyor.bottles) {
        if (!b.filled && Math.abs(b.x - 0.35) < 0.04 && this.busy <= 0 && tank.vol > 0.5) {
          b.filled = true
          this.busy = this.dose
          tank.vol = clamp(tank.vol - this.dose, 0, tank.cap)
          tank.level = tank.vol / tank.cap
        }
      }
    },
  }
}

// ─── World ───────────────────────────────────────────────────────────────────

export class World {
  constructor() { this.entities = new Map(); this.t = 0 }
  add(e) { e.world = this; this.entities.set(e.id, e); return e }
  get(id) { return this.entities.get(id) }
  byName(n) { return [...this.entities.values()].find(e => e.name === n) }
  step(dt) {
    this.t += dt
    const conv = [...this.entities.values()].find(e => e.kind === 'conveyor')
    const tankE = [...this.entities.values()].find(e => e.kind === 'tank')
    for (const e of this.entities.values()) {
      if (e.kind === 'filler') { e.step(dt, conv, tankE); continue }
      if (e.step) e.step(dt)
    }
  }
}

// ─── Typical control loop: pump keeps tank between two levels ────────────────
// (used by open/closed-loop lessons; deliberately crude so PID has room)
export function hysteresisLogic({ world, tankName, pumpName, lo = 0.3, hi = 0.8, conveyorName = null, LL = 0.15, LLreset = 0.2 }) {
  return () => {
    const t = world.byName(tankName), p = world.byName(pumpName)
    if (!t || !p) return
    if (t.level < lo) p.running = true
    if (t.level > hi) p.running = false
    // interlock with latch: trip at LL, reset only above LL + deadband.
    // Without the latch the line would flicker RUN/STOP as the pump refills
    // across LL every scan (classic chattering interlock — a real plant bug).
    if (conveyorName) {
      const c = world.byName(conveyorName)
      if (!c) return
      if (t.level <= LL) { c.running = false; c._tripped = true }
      else if (c._tripped && t.level > LLreset) c._tripped = false
      else if (!c._tripped && !c.running && t.level > LLreset) c.running = true
    }
  }
}
