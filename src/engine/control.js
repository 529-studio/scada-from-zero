// ─── Discrete PID controller primitive ───────────────────────────────────────
// Pure JS, DOM-free, deterministic. Used by the PID lesson (module 02) to drive
// the inlet valve from a level measurement, one call per PLC scan.
//
// Form: parallel ideal PID with derivative on MEASUREMENT (no setpoint kick),
// first-order filtered derivative, and conditional-integration anti-windup
// (integration pauses while the output is pinned at a limit and the error
// would push it further out). Output is always clamped to [outMin, outMax].

import { clamp } from './sim.js'

export function pidController({
  kp = 1, ki = 0, kd = 0,
  setpoint = 0,
  outMin = 0, outMax = 100,
  dt = 0.1,
  derivativeOn = 'measurement',   // 'measurement' (default) | 'error'
  dFilter = 0.7,                  // 0..1 — 1 = no filtering, lower = smoother
  antiWindup = true,
} = {}) {
  let integral = 0
  let lastError = null
  let lastMeas = null
  let dFilt = 0
  let output = outMin

  const controller = {
    get setpoint() { return setpoint },
    set setpoint(v) { if (Number.isFinite(v)) setpoint = v },   // reject NaN/Infinity
    get integral() { return integral },
    set integral(v) { integral = Number(v) },
    get lastError() { return lastError },
    get output() { return output },
    get gains() { return { kp, ki, kd } },

    reset() { integral = 0; lastError = null; lastMeas = null; dFilt = 0; output = outMin },

    // one controller update: measurement (same unit as setpoint) → output
    update(measurement, dtStep = dt) {
      if (!Number.isFinite(measurement) || !Number.isFinite(dtStep) || dtStep <= 0) return output
      const error = setpoint - measurement

      // derivative: on measurement (default) so a setpoint step can't kick;
      // first-order filtered to stay sane on noisy signals
      let dTerm = 0
      if (kd !== 0) {
        if (derivativeOn === 'error') {
          if (lastError !== null) dTerm = kd * (error - lastError) / dtStep
        } else if (lastMeas !== null) {
          const dRaw = -(measurement - lastMeas) / dtStep
          dFilt += (dRaw - dFilt) * dFilter
          dTerm = kd * dFilt
        }
      }

      // provisional output WITHOUT the new integral contribution
      const provisional = kp * error + integral + dTerm
      // conditional integration: don't keep winding while saturated in the
      // direction the error would push (clamped-integration anti-windup)
      const saturatedHi = provisional >= outMax && error > 0
      const saturatedLo = provisional <= outMin && error < 0
      if (!antiWindup || (!saturatedHi && !saturatedLo)) integral += ki * error * dtStep
      // With anti-windup ON the integral is held inside the output range.
      // With it OFF the integral is allowed to "wind up" — that is the bug
      // this lesson demonstrates, so it must NOT be silently clamped.
      if (antiWindup) integral = clamp(integral, outMin, outMax)
      else integral = clamp(integral, -1e6, 1e6)   // numeric guard only

      output = clamp(kp * error + integral + dTerm, outMin, outMax)
      lastError = error
      lastMeas = measurement
      return output
    },
  }
  return controller
}
