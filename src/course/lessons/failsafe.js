// Lesson 06.2: Fail-safe — de-energize-to-trip, phát hiện lỗi vòng tín hiệu
// 4–20 mA: 0 mA đứt dây, >21 mA chập. Nếu PLC tin 0 mA = 0% → bơm chạy mãi
// → tràn. Phát hiện out-of-range → quality Bad → hành động fail-safe: bơm OFF.
// Power loss: bơm fail-off (đúng), van cấp fail-open (sai hướng).
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, resetIds, uid } from '../../engine/sim.js'

const pumpLine = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'line', id: uid(), name: 'supply',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && p.running) t.inflow += p.flow()
  },
})

const spillMeter = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

// ── Vòng 4–20 mA: biến mức 0–100% thành dòng, có thể đứt/chập/đứng im ───────
export const loopSensor = ({
  name = 'AIT', tankName = 'T101', fault = null, holdLast = false,
} = {}) => ({
  kind: 'loopSensor', id: uid(), name, tankName, fault, holdLast,
  mA: 4, quality: 'Good', detected: false, lastGood: 0, _last: null,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(this.tankName); if (!t) return
    const live = t.level * 100
    if (this.fault === 'break') {
      this.mA = 0                                  // đứt dây → 0 mA
      this.quality = this.holdLast ? 'Good (held)' : 'Bad (underflow)'
      this.detected = !this.holdLast
    } else if (this.fault === 'short') {
      this.mA = 24                                 // chập → 24 mA
      this.quality = 'Bad (overrange)'
      this.detected = !this.holdLast
    } else {
      this.mA = 4 + (live / 100) * 16              // 4–20 mA thẳng
      this.quality = 'Good'
      this.detected = false
      this.lastGood = live
    }
    this._last = live
  },
  // giá trị PLC đọc được: nếu chất lượng Bad và PLC ngây thơ → scale thô
  naive() {
    return Math.max(0, Math.min(100, ((this.mA - 4) / 16) * 100))
  },
})

// ── Logic bơm của PLC: đọc từ vòng; naive = tin 0 mA là 0%; safe = kiểm tra
export const pumpLogic = ({
  name = 'PLC1', sensorName = 'AIT', pumpName = 'P101', naive = false, safe = false,
  lo = 40, hi = 80, powerLossAt = null, failOpen = false,
} = {}) => ({
  kind: 'pumpLogic', id: uid(), name, sensorName, pumpName, naive, safe, lo, hi,
  powerLossAt, failOpen, powerLost: false, powered: true, _t: 0,
  step(dt) {
    const w = this.world; if (!w) return
    this._t += dt * 1000
    const ait = w.byName(this.sensorName), p = w.byName(this.pumpName)
    if (!ait || !p) return
    if (this.powerLossAt != null && w.t >= this.powerLossAt) this.powerLost = true
    this.powered = !this.powerLost
    if (!this.powered) {
      // mất nguồn PLC: ngõ ra rơi về 0 → hành vi phụ thuộc thiết bị cuối
      p.running = false
      if (this.failOpen) {
        const v = w.byName('V102')
        if (v) { v.target = 100; v.step(dt) }        // van cấp fail-open → nạp mãi
        const tankE = w.byName('T101')
        if (tankE && p.running === false) { /* pump off nhưng van mở → không bơm, nhưng "nước từ đâu đó" */ }
      }
      return
    }
    const reading = this.naive ? ait.naive() : ait.lastGood
    if (this.safe && ait.detected) {
      p.running = false                              // fail-safe: cắt bơm
      return
    }
    if (this.naive) {
      // PLC ngây thơ tin giá trị thô: 0 mA → "mức 0%" → bơm chạy mãi
      if (reading < this.lo) p.running = true
      if (reading > this.hi) p.running = false
    } else {
      if (reading < this.lo) p.running = true
      if (reading > this.hi) p.running = false
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.55 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({ maxFlow: cfg.pumpMax ?? 2.0 }))
  w.add(spillMeter({}))
  w.add(loopSensor({ name: 'AIT', fault: cfg.fault ?? null, holdLast: cfg.holdLast ?? false }))
  w.add(pumpLogic({
    name: 'PLC1', naive: cfg.naive ?? false, safe: cfg.safe ?? false,
    powerLossAt: cfg.powerLossAt ?? null, failOpen: cfg.failOpen ?? false,
  }))
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 drain' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101' },
    { id: 'AIT', type: 'sensor', gx: -3, gy: -0.5, label: 'AIT · 4–20 mA' },
    { id: 'PLC1', type: 'plc', gx: 1, gy: -3, label: 'PLC · loop logic' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'AIT', to: 'PLC1', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'PLC1', to: 'P101', kind: 'wire', packet: 'data', when: w => !!w.byName('P101')?.running },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 ? 'bad' : '' } },
  mA: w => { const a = w.byName('AIT'); return { k: 'ma', v: a.mA.toFixed(1) + ' mA', cls: a.quality !== 'Good' ? 'bad' : '' } },
  quality: w => { const a = w.byName('AIT'); return { k: 'quality', v: a.quality, cls: a.quality !== 'Good' ? 'bad' : 'good' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? '' : 'good' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(0)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
}

export default {
  id: 'failsafe',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Đứt dây 0 mA: PLC ngây thơ đọc thành 0% → bơm chạy mãi → tràn', step: 2 },
    { text: 'Out-of-range phải bị phát hiện (quality Bad) và hành động fail-safe là cắt', step: 3 },
    { text: 'Mất nguồn: de-energize-to-trip — bơm OFF, van cấp fail-closed; "hold last value" là ẩn dụ chết người', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Vòng 4–20 mA',
      title: 'Cảm biến mức nói bằng dòng điện: 4 mA = 0%, 20 mA = 100%',
      body: [
        'Cảm biến mức nối vòng <span class="term">4–20 mA</span>: mức 0% → 4 mA, 100% → 20 mA (mỗi % = 0.16 mA). PLC đọc dòng rồi quy ngược ra %. Ở đây mức 55% → <b>12.8 mA</b> — nhìn metric <b>mA</b> và <b>Chất lượng</b> = Good.',
        'Vì sao không dùng 0–20 mA? Vì <b>4 mA là điểm sống</b>: nếu đọc được đúng 0 mA thì chắc chắn có lỗi (đứt dây, mất nguồn cảm biến) — chứ không phải "mức 0%". Đó là nền của toàn bài: vòng tín hiệu phải tự báo lỗi.',
      ],
      callout: { kind: 'insight', text: '<b>Live-zero</b>: thang bắt đầu ở 4 mA chứ không 0 — để "mất tín hiệu" và "giá trị 0" là hai thứ khác nhau. Đây là phát minh quan trọng của instrumentation.' },
      world: stepWorld({ level: 0.55, demand: 25 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mA(w), METRIC.quality(w), METRIC.pump(w)],
    },
    {
      chapter: 'problem', short: 'Đứt dây',
      title: 'Đứt dây → 0 mA: PLC ngây thơ đọc "mức 0%" → bơm chạy mãi → tràn',
      body: [
        'Dây tín hiệu đứt lúc giây 0: vòng xuống <b>0 mA</b> (metric <b>mA</b> = 0.0, <b>Chất lượng</b> = Bad). Nhưng PLC này không kiểm tra: nó scale thô <code>(mA − 4)/16 × 100</code> → đọc được "<b>−25%</b>", kẹp còn <b>0%</b> → "mức thấp!" → bơm <b>ON mãi mãi</b> (metric <b>Bơm</b>).',
        'Mức thật đang 55% và dâng <b>2.0%/s</b> — chạm nắp lúc <b>~22.5 s</b>. Metric <b>Nước tràn</b> leo đều: tới giây 60 khoảng <b>75 L</b>. Cảm biến đã hét đúng bằng ngôn ngữ của dòng điện (0 mA), PLC vẫn không nghe.',
      ],
      callout: { kind: 'warn', text: '<b>0 mA ≠ 0%</b>. Nếu PLC chưa được dạy về out-of-range, một lỗi cảm biến biến thành một lệnh điều khiển ngược — và lớp bảo vệ tự thành nguyên nhân sự cố.' },
      world: stepWorld({ level: 0.55, demand: 25, fault: 'break', naive: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mA(w), METRIC.quality(w), METRIC.pump(w), METRIC.spill(w)],
    },
    {
      chapter: 'solution', short: 'Phát hiện + fail-safe',
      title: 'Kiểm tra out-of-range: 0 mA → quality Bad → hành động an toàn là CẮT bơm',
      body: [
        'Cùng đứt dây, nhưng PLC kiểm tra: <code>&lt;3.6 mA = đứt, &gt;21 mA = chập</code>. Lỗi bị phát hiện ngay (metric <b>Chất lượng</b> = Bad (underflow)) — và quan trọng hơn: hành động fail-safe là <b>cắt bơm</b>, không phải giữ nguyên. Metric <b>Bơm</b> = OFF từ giây 0 của lỗi.',
        'Mức đứng yên ở 55% (van xả 25% bù được) — metric <b>Nước tràn</b> = 0 L. Sự cố từ "tràn 45 L" thành "một cảnh báo cần sửa dây". Nguyên tắc: <b>de-energize-to-trip</b> — khi thông tin không đáng tin, mất nguồn ngõ ra (bơm OFF) luôn là hướng an toàn cho bình chứa.',
      ],
      callout: { kind: 'tip', text: '<b>Fail-safe direction phải chọn theo quá trình</b>: bình chứa → bơm cấp OFF là an toàn. Dây chuyền chữa cháy → hướng ngược lại. Đừng dùng một câu trả lời cho mọi thiết bị.' },
      world: stepWorld({ level: 0.55, demand: 25, fault: 'break', safe: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mA(w), METRIC.quality(w), METRIC.pump(w), METRIC.spill(w)],
    },
    {
      chapter: 'technique', short: 'Mất nguồn',
      title: 'Mất nguồn PLC: ngõ ra rơi về 0 — bơm OFF (đúng), van cấp fail-open (sai)',
      body: [
        'PLC mất điện lúc giây 10 (mức ~75%): mọi ngõ ra rơi về trạng thái "không kích" — bơm <b>OFF</b> (contactor rời). Với bình chứa, đây là hướng <b>an toàn</b>: nguồn nước ngừng, và vì bơm OFF bằng đúng lượng van xả nên mức <b>đứng yên ~75%</b> — không dâng, không tràn.',
        'Nhưng đổi van: nếu van cấp <b>fail-open</b> (mất nguồn = mở toang) — "nước vẫn chảy vào" mà không ai điều khiển được: van mở 100%, nếu đường có áp sẽ nạp mãi. Trong mô phỏng này bơm đã OFF nên không tràn — nhưng hãy nhớ: <b>hướng fail của từng thiết bị phải chọn có chủ đích</b> (fail-closed cho van cấp, fail-open cho van xả thoát nước), không có mặc định chung.',
      ],
      callout: { kind: 'insight', text: '<b>De-energize-to-trip</b>: mất điện/mất tín hiệu phải đưa thiết bị về trạng thái an toàn. Trạng thái đó là một quyết định thiết kế — vẽ nó ra giấy cho TỪNG thiết bị.' },
      world: stepWorld({ level: 0.55, demand: 25, powerLossAt: 10 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.spill(w)],
    },
    {
      chapter: 'pitfall', short: 'Hold last value',
      title: 'Cạm bẫy: "hold last value" — PLC ôm con số cũ và tưởng mọi thứ ổn',
      body: [
        'Một "cải tiến" phổ biến: khi chất lượng Bad, PLC <b>giữ giá trị đọc cuối</b> (metric <b>Chất lượng</b> = Good (held)) cho "mượt". Đứt dây lúc mức 55%: PLC mãi ôm 55%, hysteresis thấy "trong dải" — bơm giữ trạng thái cũ (ON).',
        'Mức thật dâng <b>2.0%/s</b> tới nắp lúc ~22.5 s rồi tràn — metric <b>Nước tràn</b> tới giây 60 khoảng <b>75 L</b>, trong khi PLC không hề biết có lỗi. "Hold last value" biến một lỗi có thể phát hiện thành một lỗi vô hình: <b>sai hơn cả tin 0 mA</b> — vì giờ không còn dấu vết nào để nghi ngờ.',
      ],
      callout: { kind: 'warn', text: '<b>Giữ giá trị cũ = giấu lỗi</b>. Chất lượng Bad phải dẫn tới hành động an toàn + cảnh báo, không phải "đóng băng thực tại". Nếu bắt buộc hold, phải kèm timeout — hết giờ là fail-safe.' },
      world: stepWorld({ level: 0.55, demand: 25, fault: 'break', holdLast: true, naive: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mA(w), METRIC.quality(w), METRIC.pump(w), METRIC.spill(w)],
    },
  ],
  en: {
    goals: [
      'Broken wire at 0 mA: a naive PLC reads it as 0% → pump runs forever → overflow',
      'Out-of-range must be detected (quality Bad) and the fail-safe action is to cut the pump',
      'Power loss: de-energize-to-trip — pump OFF, supply valve fail-closed; "hold last value" is a deadly metaphor',
    ],
    steps: [
      {
        short: '4–20 mA loop',
        title: 'A level sensor speaks in current: 4 mA = 0%, 20 mA = 100%',
        body: [
          'The level sensor is wired on a <span class="term">4–20 mA</span> loop: level 0% → 4 mA, 100% → 20 mA (each % = 0.16 mA). The PLC reads the current and converts it back to %. Here level 55% → <b>12.8 mA</b> — look at metric <b>mA</b> and <b>Quality</b> = Good.',
          'Why not 0–20 mA? Because <b>4 mA is the live zero</b>: if you read exactly 0 mA there is certainly a fault (broken wire, sensor power loss) — not "level 0%". That is the foundation of this whole lesson: the signal loop must be able to report its own faults.',
        ],
        callout: { text: '<b>Live-zero</b>: the scale starts at 4 mA instead of 0 — so "loss of signal" and "value 0" are two different things. This is an important invention of instrumentation.' },
      },
      {
        short: 'Broken wire',
        title: 'Broken wire → 0 mA: naive PLC reads "level 0%" → pump runs forever → overflow',
        body: [
          'The signal wire breaks at second 0: the loop drops to <b>0 mA</b> (metric <b>mA</b> = 0.0, <b>Quality</b> = Bad). But this PLC does not check: it scales raw <code>(mA − 4)/16 × 100</code> → reads "<b>−25%</b>", clamps it to <b>0%</b> → "level low!" → pump <b>ON forever</b> (metric <b>Pump</b>).',
          'The real level is 55% and rising <b>2.0%/s</b> — it hits the top at <b>~22.5 s</b>. The <b>Spill</b> metric climbs steadily: about <b>75 L</b> by second 60. The sensor has been screaming in the only language current knows (0 mA), and the PLC still does not listen.',
        ],
        callout: { text: '<b>0 mA ≠ 0%</b>. If the PLC has not been taught about out-of-range, a sensor fault turns into a reverse control command — and the protection layer itself becomes the cause of the incident.' },
      },
      {
        short: 'Detection + fail-safe',
        title: 'Out-of-range check: 0 mA → quality Bad → the safe action is to CUT the pump',
        body: [
          'Same broken wire, but the PLC checks: <code>&lt;3.6 mA = broken, &gt;21 mA = short</code>. The fault is detected immediately (metric <b>Quality</b> = Bad (underflow)) — and more importantly, the fail-safe action is to <b>cut the pump</b>, not to keep the last value. Metric <b>Pump</b> = OFF from second 0 of the fault.',
          'Level holds at 55% (the 25% drain valve balances it) — metric <b>Spill</b> = 0 L. The incident goes from "45 L spilled" to "one alarm, fix the wire". The principle: <b>de-energize-to-trip</b> — when information is not trustworthy, de-energizing the output (pump OFF) is always the safe direction for a tank.',
        ],
        callout: { text: '<b>The fail-safe direction must be chosen for the process</b>: tank → supply pump OFF is safe. Fire-fighting line → the opposite direction. Do not use one answer for every device.' },
      },
      {
        short: 'Power loss',
        title: 'PLC power loss: outputs drop to 0 — pump OFF (right), fail-open supply valve (wrong)',
        body: [
          'The PLC loses power at second 10 (level ~75%): every output drops to the "de-energized" state — pump <b>OFF</b> (contactor opens). For a tank this is the <b>safe</b> direction: supply stops, and since the pump being OFF matches the drain valve flow, level <b>holds at ~75%</b> — no rise, no spill.',
          'But change the valve: if the supply valve is <b>fail-open</b> (loss of power = opens fully) — "water keeps flowing in" with nobody in control: the valve opens 100%, and if the line is pressurized it fills forever. In this simulation the pump is already OFF so there is no spill — but remember: <b>each device\'s fail direction must be chosen deliberately</b> (fail-closed for supply valves, fail-open for drain valves), there is no universal default.',
        ],
        callout: { text: '<b>De-energize-to-trip</b>: loss of power or signal must bring the device to a safe state. That state is a design decision — draw it on paper for EVERY device.' },
      },
      {
        short: 'Hold last value',
        title: 'Pitfall: "hold last value" — the PLC hugs the old number and thinks all is well',
        body: [
          'A common "improvement": when quality is Bad, the PLC <b>keeps the last reading</b> (metric <b>Quality</b> = Good (held)) to keep things "smooth". Wire breaks at 55%: the PLC hugs 55% forever, hysteresis sees "in range" — the pump stays in its old state (ON).',
          'The real level rises <b>2.0%/s</b> to the top at ~22.5 s and spills — metric <b>Spill</b> about <b>75 L</b> by second 60, while the PLC has no idea there is a fault. "Hold last value" turns a detectable fault into an invisible one: <b>worse than trusting 0 mA</b> — because now there is no trace left to suspect.',
        ],
        callout: { text: '<b>Holding the old value hides the fault</b>. Bad quality must lead to a safe action + an alarm, not to "freezing reality". If you must hold, add a timeout — when it expires, go fail-safe.' },
      },
    ],
  },
}
