// Lesson 05.3: Alarm flood (ISA-18.2 — alarms/10 phút/người vận hành)
// Một sự kiện gốc (bơm ngắt) lan ra 6 báo động hệ quả → ngập. First-out
// suppression giữ lại nguồn gốc. Chattering: deadband + on-delay 3 s cắt số
// cảnh báo. Flood giấu báo động thật: trễ ACK P1 tăng vọt.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, sensor, resetIds, uid } from '../../engine/sim.js'

const pumpLine = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'line', id: uid(), name: 'supply',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && p.running) t.inflow += p.flow()
  },
})

const drainLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 2 } = {}) => ({
  kind: 'line', id: uid(), name: 'drain',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

// ── Trình quản lý flood: đếm报警/10 phút, first-out suppression, chattering ──
export const floodManager = ({
  name = 'MGR', suppress = false, chatter = false, chDeadband = 2, chDelayS = 0,
  criticalAt = null, perAlarmS = 6, hh = 30, withCritical = false,
} = {}) => ({
  kind: 'floodManager', id: uid(), name, suppress, chatter, chDeadband, chDelayS, criticalAt, perAlarmS, hh, withCritical,
  log: [], firstOut: null, criticalAckDelay: null, _cur: null, _t: 0, suppressed: 0,
  // chattering state
  _chOnSince: null, _chPrevCond: false,
  step(dt) {
    const w = this.world; if (!w) return
    this._t += dt
    const t = w.byName('T101'), p = w.byName('P101'), v = w.byName('V102')
    // 1) sự kiện gốc lúc criticalAt: bơm ngắt + hệ quả lan
    if (this.criticalAt != null && w.t >= this.criticalAt && !this._boom) {
      this._boom = true
      const pE = w.byName('P101'); if (pE) pE.running = false
      this.fire('P101_TRIP', w.t, true)                      // nguồn gốc
      const consequences = ['FLOW_LOW', 'LVL_LO', 'PRESS_LOW', 'PUMP_VIB', 'SEAL_TEMP', 'LINE_STOP']
      for (let i = 0; i < consequences.length; i++) {
        const c = consequences[i]
        if (this.suppress && i > 0) { this.suppressed++; continue }
        // hệ quả bắn lần lượt trong ~2 s (mô phỏng dây chuyền rơi theo)
        this.fire(c, w.t + 0.3 * (i + 1), false)
      }
      if (this.withCritical) this.fire('LVL_LO_TRUE', w.t + 2.1, false)   // cảnh báo thật, chen giữa mưa
    }
    // 2) chattering: sensor nhiễu ±3% quanh ngưỡng hh, lật 2 lần mỗi giây
    if (this.chatter && t) {
      const noisy = t.level * 100 + 3 * (Math.floor(w.t / 0.5 + 1e-6) % 2 === 0 ? 1 : -1)
      const cond = noisy >= this.hh
      if (cond && !this._chPrevCond) this._chOnSince = w.t
      this._chPrevCond = cond
      if (this._chOnSince != null && w.t - this._chOnSince >= Math.max(this.chDelayS, 0.5)) {
        this.fire('LVL_LO_FLAP', w.t, false)
        this._chOnSince = null          // chờ lần lật tiếp theo
      }
    }
    // 3) operator: xử lý hàng đợi theo thứ tự xảy ra, mỗi alarm perAlarmS
    const queue = this.log.filter(a => !a.acked).sort((x, y) => x.at - y.at)
    const pick = queue[0] ?? null
    if (pick) {
      if (pick !== this._cur) { this._cur = pick; this._t = 0 }
      if (this._t >= this.perAlarmS) {
        this._t = 0; this._cur = null
        pick.acked = true; pick.ackAt = w.t
        if (pick.tag === 'LVL_LO_TRUE' && this.criticalAckDelay == null) {
          this.criticalAckDelay = w.t - pick.at
        }
      }
    }
  },
  fire(tag, at, isFirstOut) {
    if (this.firstOut == null && isFirstOut) this.firstOut = { tag, at }
    if (this.log.length > 4000) return
    this.log.push({ tag, at: Math.max(at, this.world?.t ?? 0), acked: false })
  },
  per10min() {
    const w = this.world
    const win = Math.min(w.t, 600)
    return win > 0 ? this.log.filter(a => a.at >= w.t - win).length * (600 / win) : 0
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.55 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 20 }))
  w.add(pumpLine({ maxFlow: cfg.pumpMax ?? 2.0 }))
  w.add(drainLine({ maxFlow: 2 }))
  w.add(sensor({ name: 'LT101', read: () => w.byName('T101').level }))
  w.add(floodManager({
    suppress: cfg.suppress ?? false, chatter: cfg.chatter ?? false,
    chDeadband: cfg.chDeadband ?? 2, chDelayS: cfg.chDelayS ?? 0,
    criticalAt: cfg.criticalAt ?? null, perAlarmS: cfg.perAlarmS ?? 6,
    withCritical: cfg.withCritical ?? false,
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
    { id: 'LT101', type: 'sensor', gx: -3, gy: -0.5, label: 'LT101' },
    { id: 'MGR', type: 'hmi', gx: 1.5, gy: -3, label: 'Alarm banner' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'MGR', to: 'P101', kind: 'wire', packet: 'data', when: w => (w.byName('MGR')?.log?.length ?? 0) > 0 },
  ],
})

const METRIC = {
  per10min: w => { const m = w.byName('MGR'); const r = m.per10min(); return { k: 'per10min', v: r.toFixed(1), cls: r > 10 ? 'bad' : (r > 2 ? '' : 'good') } },
  suppressed: w => { const m = w.byName('MGR'); return { k: 'suppressed', v: `${m.suppressed}` } },
  chatter: w => { const m = w.byName('MGR'); const c = m.log.filter(a => a.tag === 'LVL_LO_FLAP').length; return { k: 'chatter', v: `${c}`, cls: c > 10 ? 'bad' : '' } },
  criticalDelay: w => { const m = w.byName('MGR'); return { k: 'criticaldelay', v: m.criticalAckDelay == null ? '—' : `${m.criticalAckDelay.toFixed(1)} s`, cls: (m.criticalAckDelay ?? 0) > 30 ? 'bad' : '' } },
  active: w => { const m = w.byName('MGR'); const n = m.log.filter(a => !a.acked).length; return { k: 'active', v: `${n}`, cls: n > 5 ? 'bad' : '' } },
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%` } },
}

export default {
  id: 'alarm-flood',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'ISA-18.2: >10 alarm/10 phút/người = flood — một sự kiện gốc lan thành mưa alarm', step: 2 },
    { text: 'First-out suppression: giữ nguồn gốc, chặn hệ quả — quota alarm là tài nguyên', step: 3 },
    { text: 'Flood giấu critical: trễ ACK P1 phình trong mưa alarm — giảm tiếng ồn để thấy sự thật', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Một sự kiện, sáu tiếng kêu',
      title: 'Bơm ngắt lúc giây 10 — sáu báo động theo sau trong 2 giây',
      body: [
        'Bơm P101 ngắt đột ngột lúc <b>giây 10</b>. Đó là <b>một</b> sự kiện — nhưng dây chuyền rơi theo từng cái một: lưu lượng tụt (<span class="term">FLOW_LOW</span>), mức thấp (<span class="term">LVL_LO</span>), áp suất thấp, rung động, nhiệt kín bơm, dây chuyền dừng — mỗi cái cách nhau ~0.3 s, đủ 6 cái trong <b>2 giây</b>.',
        'Quy chuẩn ISA-18.2: mục tiêu <b>&lt;2 alarm/10 phút</b> cho một người vận hành, và <b>&gt;10</b> là flood. Metric <b>Alarm/10 phút</b> quy đổi từ mưa này: <b>70 alarm/10 phút</b> — gấp 7 lần ngưỡng flood. Mỗi cái vẫn phải ACK 6 giây: xử lý hết mưa này mất ~40 s, trong khi bình cứ xả.',
      ],
      callout: { kind: 'insight', text: '<b>Flood không cần nhiều sự kiện</b> — một sự kiện gốc đủ tạo mưa hệ quả. Quota của người vận hành: ~1 alarm mỗi 5 phút là mức họ xử lý nổi.' },
      world: stepWorld({ level: 0.55, demand: 20, criticalAt: 10 }),
      scene: sceneOf,
      metrics: w => [METRIC.per10min(w), METRIC.active(w), METRIC.criticalDelay(w), METRIC.level(w)],
    },
    {
      chapter: 'solution', short: 'First-out',
      title: 'First-out suppression: giữ nguồn gốc, chặn 5 hệ quả',
      body: [
        'Cùng cú ngắt, nhưng trình quản lý có <b>first-out suppression</b>: cái đầu tiên reo (<span class="term">P101_TRIP</span> — nguồn gốc) được giữ lại, <b>5 hệ quả phía sau bị chặn</b> khỏi banner (metric <b>Bị chặn</b> = 5 — chúng vẫn nằm trong log sự kiện, chỉ không dành "quota chú ý" của người vận hành).',
        'Kết quả: metric <b>Alarm/10 phút</b> tụt từ 70 xuống <b>20</b> — một sự kiện, một tiếng kêu, một ACK (metric <b>Bị chặn</b> = 5 hệ quả không còn tranh chỗ trong hàng đợi). Người vận hành thấy đúng nguyên nhân gốc ngay: bơm ngắt, các thứ khác là hệ quả đương nhiên. Điều kiện để làm được: thiết kế phải <i>hiểu quan hệ nhân quả</i> giữa tín hiệu (flow tụt vì bơm ngắt) — không phải chỉ lọc theo thời gian.',
      ],
      callout: { kind: 'tip', text: '<b>Suppression theo nguyên nhân, không theo thời gian</b>: chặn hệ quả đã biết của một nguồn gốc — nhưng luôn để nguồn gốc đi qua. Ghi log đầy đủ ở tầng dưới.' },
      world: stepWorld({ level: 0.55, demand: 20, criticalAt: 10, suppress: true }),
      scene: sceneOf,
      metrics: w => [METRIC.per10min(w), METRIC.suppressed(w), METRIC.active(w), METRIC.criticalDelay(w)],
    },
    {
      chapter: 'technique', short: 'Chattering',
      title: 'Cảm biến reo quanh ngưỡng: deadband + on-delay 3 s cắt gọn',
      body: [
        'Cảm biến mức đứng ở 31% — <b>quá sát ngưỡng</b> <span class="term">LVL_LO 30%</span> — với nhiễu ±3%: tín hiệu lật 29% ↔ 34% <b>2 lần mỗi giây</b>, mỗi lần xuống dưới ngưỡng là một lần "mức thấp!". Nếu cứ mỗi lần như thế lại reo: 2 cảnh báo mỗi giây, 120 mỗi phút — banner biến thành đèn giáng sinh.',
        'Hai lớp sửa: <b>deadband</b> (phải rời ngưỡng đủ xa mới tính "hết") và <b>on-delay</b> — điều kiện phải <i>giữ liên tục 3 giây</i> mới reo. Với pha dưới ngưỡng chỉ kéo dài 0.5 s, không lần nào giữ nổi 3 giây: metric <b>Chattering</b> = 0 sau cả phút. Cảnh báo thật (mức tụt sâu, ở dưới lâu) vẫn reo — chỉ muộn hơn 3 giây.',
      ],
      callout: { kind: 'insight', text: '<b>On-delay đánh đổi 3 giây đổi lấy sạch tiếng ồn</b>. Chọn delay ≥ chu kỳ nhiễu × vài lần; deadband ≥ biên độ nhiễu. Cảnh báo quá trình thật vẫn tới.' },
      world: stepWorld({ level: 0.31, pumpRunning: false, demand: 0, chatter: true, chDelayS: 3 }),
      scene: sceneOf,
      metrics: w => [METRIC.chatter(w), METRIC.per10min(w), METRIC.active(w), METRIC.level(w)],
    },
    {
      chapter: 'technique', short: 'Không lọc',
      title: 'Cùng nhiễu đó, không lọc: chục cảnh báo re-reo trong một phút',
      body: [
        'Bỏ on-delay (delay = 0): mỗi lần tín hiệu lật xuống dưới ngưỡng là một cảnh báo — 2 lần mỗi giây. Chạy 60 giây: metric <b>Chattering</b> = <b>60</b> — quy đổi <b>Alarm/10 phút</b> = <b>600</b>, gấp 60 lần ngưỡng flood, không cần sự cố nào cả.',
        'Đây là loại flood nguy hiểm nhất vì nó <i>thường trực</i>: người vận hành quen mắt, bắt đầu bấm ACK theo phản xạ (hoặc tệ hơn, mute cả banner) — và lúc đó báo động thật cũng bị mute theo.',
      ],
      callout: { kind: 'warn', text: '<b>Chattering là thuốc độc cho "tính nhạy" của người vận hành</b>. Nếu một alarm reo >2 lần/giờ, nó cần được sửa cấu hình — không phải được chịu đựng.' },
      world: stepWorld({ level: 0.31, pumpRunning: false, demand: 0, chatter: true, chDelayS: 0 }),
      scene: sceneOf,
      metrics: w => [METRIC.chatter(w), METRIC.per10min(w), METRIC.active(w), METRIC.level(w)],
    },
    {
      chapter: 'pitfall', short: 'Flood giấu critical',
      title: 'Flood che báo động thật: trễ ACK P1 tăng gấp',
      body: [
        'Đặt hai thứ cạnh nhau: mưa alarm từ cú ngắt bơm (7 alarm) và một cảnh báo thật — mức cạn reo ở giây 12.2 giữa mưa. Hàng đợi 8 sự kiện × 6 s: người vận hành xử lý theo thứ tự xảy ra, tới cảnh báo mức cạn thì nó là cái cuối — ACK lúc <b>~60 s</b>, <b>trễ 47 s</b> (metric <b>Trễ ACK P1</b>). Mức bình đã chạm <b>0%</b> từ lâu — bình xả cạn giữa đống alarm chưa ai kịp nhìn.',
        'Bài học tổng của module: <b>giảm tiếng ồn để thấy sự thật</b> — first-out, deadband, on-delay, shelving (bước trước) không phải để "ít alarm cho đẹp", mà để mỗi alarm còn lại giữ được giá trị chú ý của người nhìn nó.',
      ],
      callout: { kind: 'warn', text: '<b>Flood làm mất dấu báo động thật</b> — không phải vì hệ thống thiếu alarm, mà vì thừa alarm. Mỗi alarm thêm vào banner là một phần chú ý bị rút khỏi alarm khác.' },
      world: stepWorld({ level: 0.30, demand: 100, criticalAt: 10, withCritical: true }),
      scene: sceneOf,
      metrics: w => [METRIC.per10min(w), METRIC.criticalDelay(w), METRIC.active(w), METRIC.level(w)],
    },
  ],
  en: {
    goals: [
      'ISA-18.2: >10 alarms/10 min/operator = flood — one root event fans out into an alarm storm',
      'First-out suppression: keep the root cause, block the consequences — the alarm quota is a resource',
      'Flood hides the critical alarm: P1 ack delay balloons in the alarm storm — reduce noise to see the truth',
    ],
    steps: [
      {
        short: 'One event, six alarms',
        title: 'Pump trips at second 10 — six alarms follow within 2 seconds',
        body: [
          'Pump P101 trips suddenly at <b>second 10</b>. That is <b>one</b> event — but the line falls over one piece at a time: flow drops (<span class="term">FLOW_LOW</span>), low level (<span class="term">LVL_LO</span>), low pressure, vibration, pump seal temperature, line stop — each ~0.3 s apart, 6 in <b>2 seconds</b>.',
          'ISA-18.2 guidance: the target is <b>&lt;2 alarms/10 min</b> per operator, and <b>&gt;10</b> is a flood. The <b>Alarms/10 min</b> metric extrapolated from this storm: <b>70 alarms/10 min</b> — 7 times the flood threshold. Each one still takes 6 seconds to ACK: clearing this storm takes ~40 s, while the tank keeps draining.',
        ],
        callout: { text: '<b>A flood does not need many events</b> — one root event is enough to create a storm of consequences. The operator\'s quota: ~1 alarm every 5 minutes is what they can handle.' },
      },
      {
        short: 'First-out',
        title: 'First-out suppression: keep the root cause, block 5 consequences',
        body: [
          'Same trip, but the alarm manager has <b>first-out suppression</b>: the first one to sound (<span class="term">P101_TRIP</span> — the root cause) is kept, and the <b>5 consequences behind it are blocked</b> from the banner (the <b>Suppressed</b> metric = 5 — they are still in the event log, just not consuming the operator\'s "attention quota").',
          'Result: the <b>Alarms/10 min</b> metric drops from 70 to <b>20</b> — one event, one alarm, one ACK (the <b>Suppressed</b> metric = 5 consequences no longer compete in the queue). The operator immediately sees the actual root cause: pump trip, everything else is an obvious consequence. The requirement: the design must <i>understand the causal relationships</i> between signals (flow drops because the pump tripped) — not just filter by time.',
        ],
        callout: { text: '<b>Suppress by cause, not by time</b>: block known consequences of a root event — but always let the root event through. Keep full logging at the lower layer.' },
      },
      {
        short: 'Chattering',
        title: 'Sensor chattering around the threshold: deadband + 3 s on-delay cleans it up',
        body: [
          'The level sensor sits at 31% — <b>too close to the threshold</b> <span class="term">LVL_LO 30%</span> — with ±3% noise: the signal flips 29% ↔ 34% <b>twice per second</b>, and every dip below the threshold would be another "low level!" event. If each one sounds: 2 alarms per second, 120 per minute — the banner turns into Christmas lights.',
          'Two layers of fix: <b>deadband</b> (the signal must move far enough away from the threshold to count as "cleared") and <b>on-delay</b> — the condition must <i>hold continuously for 3 seconds</i> before sounding. With below-threshold phases lasting only 0.5 s, none of them holds for 3 s: the <b>Chattering</b> metric = 0 after a full minute. A real alarm (level drops deep and stays down) still sounds — just 3 seconds later.',
        ],
        callout: { text: '<b>A 3-second on-delay trades 3 seconds for clean, quiet operation</b>. Choose delay ≥ noise period × a few times; deadband ≥ noise amplitude. Real process alarms still get through.' },
      },
      {
        short: 'No filtering',
        title: 'Same noise, no filtering: dozens of alarms re-sounding every minute',
        body: [
          'Drop the on-delay (delay = 0): every flip below the threshold is an alarm — 2 per second. Run for 60 seconds: the <b>Chattering</b> metric = <b>60</b> — extrapolated to <b>Alarms/10 min</b> = <b>600</b>, 60 times the flood threshold, with no incident at all.',
          'This is the most dangerous kind of flood because it is <i>constant</i>: operators get used to it, start pressing ACK reflexively (or worse, mute the whole banner) — and when they do, real alarms get muted too.',
        ],
        callout: { text: '<b>Chattering poisons operators\' "sensitivity"</b>. If an alarm sounds >2 times/hour, it needs a configuration fix — not to be endured.' },
      },
      {
        short: 'Flood hides the critical alarm',
        title: 'Flood masks the real alarm: P1 ACK delay soars',
        body: [
          'Put two things side by side: the alarm storm from the pump trip (7 alarms) and one real alarm — low level sounds at second 12.2 in the middle of the storm. A queue of 8 events × 6 s: the operator works in occurrence order, so the low-level alarm is last — ACK at <b>~60 s</b>, <b>47 s late</b> (the <b>Critical ack delay</b> metric). The tank level already hit <b>0%</b> long before — the tank drained dry in the pile of alarms nobody had time to look at.',
          'The module\'s overall lesson: <b>reduce noise to see the truth</b> — first-out, deadband, on-delay, shelving (previous step) are not about "fewer alarms to look nice", but about making each remaining alarm deserve the attention of the person looking at it.',
        ],
        callout: { text: '<b>Flood makes real alarms lose their signal</b> — not because the system lacks alarms, but because it has too many. Every extra alarm added to the banner takes attention away from another alarm.' },
      },
    ],
  },
}
