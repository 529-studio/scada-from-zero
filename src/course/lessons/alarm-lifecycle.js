// Lesson 05.1: Vòng đời báo động (ISA-18.2)
// Bình chất đầy vượt ngưỡng HH: Normal → Unack (đang kêu) → Acked (ngừng kêu,
// vẫn hoạt động) → RTN-unack (đã về thường nhưng CHƯA được xác nhận) → Normal.
// Bước cuối: tự xoá không cần ack — sự kiện biến mất khỏi banner, người vận
// hành không bao giờ biết nó đã xảy ra. Mọi số liệu đo trực tiếp từ mô phỏng.
import { World, tank, pump, valve, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

const pumpLine = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'line', id: uid(), name: 'supply',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && p.running) t.inflow += p.flow()
  },
})

const drainLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 0.5 } = {}) => ({
  kind: 'line', id: uid(), name: 'drain',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

// ── Annunciator: máy trạng thái ISA-18.2 gắn với một điều kiện thật ──────────
// states: normal | unack (active) | acked (active) | rtn (cleared, unacked)
export const annunciator = ({
  name = 'ANN', tag = 'LAH101', tankName = 'T101', threshold = 80, hysteresis = 1,
  autoClear = false, fillUntil = null, stopAt = null,
} = {}) => ({
  kind: 'annunciator', id: uid(), name, tag, tankName, threshold, hysteresis, autoClear,
  state: 'normal', active: false, unacked: 1, acks: 0, trips: 0,
  firstTripAt: null, ackAt: null, rtnAt: null, clearAt: null, flash: 0,
  _fill: fillUntil != null, _fillUntil: fillUntil, _stopAt: stopAt, _i: 0,
  _script: [
    ...(fillUntil != null ? [{ at: 0, op: 'pumpOn' }] : []),
    ...(stopAt != null ? [{ at: stopAt, op: 'pumpOff' }] : []),
  ],
  step(dt) {
    const w = this.world; if (!w) return
    this.flash = Math.max(0, this.flash - dt * 6)
    while (this._i < this._script.length && w.t >= this._script[this._i].at - 1e-9) {
      const a = this._script[this._i++]
      if (a.op === 'pumpOn') { const p = w.byName('P101'); if (p) p.running = true }
      if (a.op === 'pumpOff') { const p = w.byName('P101'); if (p) p.running = false }
    }
    const t = w.byName(this.tankName); if (!t) return
    const lvl = t.level * 100
    const wasActive = this.active
    if (!this.active && lvl >= this.threshold) {
      this.active = true; this.unacked++; this.trips++
      if (this.firstTripAt == null) this.firstTripAt = w.t
      this.state = 'unack'; this.flash = 1
    } else if (this.active && lvl < this.threshold - this.hysteresis) {
      this.active = false; this.rtnAt = w.t
      if (this.autoClear) { this.state = 'normal'; this.unacked--; this.clearAt = w.t }   // pitfall: tự xoá
      else this.state = 'rtn'
    }
    if (wasActive && !this.active && this.state === 'rtn') { /* chờ ack */ }
    // scripted ack: khi này ack bất chấp trạng thái (demo từng trạng thái)
  },
  ack(w) {
    if (this.state === 'unack') { this.state = 'acked'; this.acks++; this.ackAt = w.t; this.flash = 1 }
    else if (this.state === 'rtn') { this.state = 'normal'; this.acks++; this.ackAt = w.t; this.flash = 1 }
  },
})

// Operator kịch bản: bấm ACK đúng thời điểm yêu cầu
const operator = ({ name = 'OP', ackAt = [], annName = 'ANN' } = {}) => ({
  kind: 'operator', id: uid(), name, ackAt: [...ackAt].sort((a, b) => a - b), annName,
  acks: 0, _i: 0,
  step(dt) {
    const w = this.world; if (!w) return
    while (this._i < this.ackAt.length && w.t >= this.ackAt[this._i] - 1e-9) {
      this._i++
      const ann = w.byName(this.annName)
      if (ann && (ann.state === 'unack' || ann.state === 'rtn')) { ann.ack(w); this.acks++ }
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.62 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 0.8, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 50 }))
  w.add(pumpLine({ maxFlow: cfg.pumpMax ?? 0.8 }))
  w.add(drainLine({ maxFlow: cfg.drainMax ?? 0.5 }))
  w.add(annunciator({ threshold: cfg.threshold ?? 80, autoClear: cfg.autoClear ?? false, fillUntil: cfg.fillUntil ?? null, stopAt: cfg.stopAt ?? null }))
  w.add(operator({ ackAt: cfg.ackAt ?? [] }))
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 demand' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101' },
    { id: 'ANN', type: 'plc', gx: 1, gy: -3, label: 'Alarm ANN · LAH101' },
    { id: 'OP', type: 'hmi', gx: 4, gy: -3, label: 'Operator · ack' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'T101', to: 'ANN', kind: 'wire', packet: 'alarm', when: w => (w.byName('ANN')?.flash ?? 0) > 0 },
    { from: 'OP', to: 'ANN', kind: 'wire', packet: 'data', when: w => (w.byName('OP')?.acks ?? 0) > 0 },
  ],
})

const STATE_VI = { normal: 'Bình thường', unack: 'Kêu · chưa xác nhận', acked: 'Đang hoạt động · đã xác nhận', rtn: 'Đã về thường · chưa xác nhận' }
const STATE_EN = { normal: 'Normal', unack: 'Active · unacknowledged', acked: 'Active · acknowledged', rtn: 'Returned to normal · unacknowledged' }
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 ? 'bad' : '' } },
  alarmState: w => { const a = w.byName('ANN'); return { k: 'alarmstate', v: (isEn() ? STATE_EN : STATE_VI)[a.state], cls: a.state === 'normal' ? 'good' : 'bad' } },
  active: w => { const a = w.byName('ANN'); return { k: 'active', v: a.active ? '1' : '0' } },
  unacked: w => { const a = w.byName('ANN'); return { k: 'unacked', v: `${a.unacked}`, cls: a.unacked > 0 ? 'bad' : 'good' } },
  acks: w => { const o = w.byName('OP'); return { k: 'acks', v: `${o.acks}` } },
  timeSince: w => {
    const a = w.byName('ANN')
    if (a.firstTripAt == null) return { k: 'timesince', v: '—' }
    const end = a.clearAt ?? a.ackAt ?? w.t
    return { k: 'timesince', v: `${(end - a.firstTripAt).toFixed(1)} s` }
  },
}

export default {
  id: 'alarm-lifecycle',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Báo động là máy trạng thái: Normal → Unack → Acked → RTN-unack → Normal', step: 2 },
    { text: 'RTN-unack: điều kiện đã hết nhưng vẫn phải bấm ACK — trạng thái hay bị bỏ sót nhất', step: 4 },
    { text: 'Cạm bẫy: tự xoá không cần ACK → sự kiện biến mất, không ai biết nó đã xảy ra', step: 6 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Bình thường',
      title: 'Trạng thái Normal: mức 62%, dưới ngưỡng HH 80%',
      body: [
        'Báo động <span class="term">LAH101</span> (level alarm high) canh ngưỡng HH 80% của bình T101. Hiện mức 62%, van xả 50% — mọi thứ trong dải, banner hiển thị <b>Bình thường</b>.',
        'Trong ISA-18.2, một báo động không chỉ là "đèn đỏ": nó là <b>máy trạng thái</b> với hai tín hiệu độc lập — <span class="term">điều kiện</span> (mức có vượt ngưỡng không) và <span class="term">xác nhận</span> (người vận hành đã nhìn thấy chưa). Bốn tổ hợp của hai tín hiệu đó tạo ra toàn bộ vòng đời bạn sắp xem.',
      ],
      callout: { kind: 'insight', text: '<b>Báo động = điều kiện + xác nhận</b>. Điều kiện do quá trình quyết định; xác nhận chỉ có con người mới cho được. Tách hai cái đó ra mới thấy đủ các trạng thái.' },
      world: stepWorld({ level: 0.62, demand: 50 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.alarmState(w), METRIC.active(w), METRIC.unacked(w)],
    },
    {
      chapter: 'problem', short: 'Vượt ngưỡng',
      title: 'Mức chạm HH 80%: trạng thái Unack — banner nhấp nháy, chưa có ai biết',
      body: [
        'Bơm bật đẩy 0.4 L/s trong khi xả chỉ 0.25 L/s: mức dâng đều <b>0.55%/s</b> từ 75%, chạm 80% lúc <b>giây ~9.3</b>. Trạng thái nhảy sang <b>Kêu · chưa xác nhận</b>: điều kiện đã đúng, nhưng chưa có ai nhìn thấy — metric <b>Chưa xác nhận</b> = 1.',
        'Đây là lúc banner nhấp nháy và kêu. Thời gian nó kêu dài bao lâu là tùy bạn: bấm ACK càng sớm, khoảng "không ai biết" càng ngắn. Quá trình không chờ ai — mức vẫn cứ dâng.',
      ],
      callout: { kind: 'warn', text: '<b>Unack là khoảng tối</b>: điều kiện đang thật, chưa ai chịu trách nhiệm. Mọi thiết kế báo động đều nhằm rút ngắn khoảng này.' },
      world: stepWorld({ level: 0.75, demand: 50, fillUntil: 20 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.alarmState(w), METRIC.unacked(w), METRIC.timeSince(w)],
    },
    {
      chapter: 'technique', short: 'ACK khi đang hoạt động',
      title: 'Bấm ACK lúc 15 giây: ngừng kêu — nhưng điều kiện vẫn còn',
      body: [
        'Vận hành viên bấm ACK lúc <b>giây 15</b> — mức lúc đó ~83.7%, vẫn trên ngưỡng. Trạng thái chuyển sang <b>Đang hoạt động · đã xác nhận</b>: ngừng kêu, banner sáng <i>cố định</i> (không nhấp nháy nữa), nhưng vẫn hiện diện trên màn hình.',
        'Phân biệt quan trọng: ACK <b>không sửa điều kiện</b> — nó chỉ xác nhận "tôi đã thấy". Điều kiện chỉ tự hết khi mức rơi xuống dưới 80% (trừ hysteresis 1% để khỏi nhấp nháy quanh ngưỡng). Nếu bấm ACK rồi tưởng mọi thứ ổn — mức vẫn đang dâng.',
      ],
      callout: { kind: 'insight', text: '<b>ACK ≠ hết sự việc</b>. ACK = "đã thấy". Điều kiện hết = quá trình tự sửa (hoặc bạn sửa). Hai mốc thời gian khác nhau, banner phải thể hiện khác nhau.' },
      world: stepWorld({ level: 0.75, demand: 50, fillUntil: 20, ackAt: [15] }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.alarmState(w), METRIC.active(w), METRIC.unacked(w)],
    },
    {
      chapter: 'technique', short: 'RTN-unack',
      title: 'Mức rút về trước khi ACK: điều kiện hết — banner vẫn chưa được xác nhận',
      body: [
        'Lần này bơm chỉ chạy tới giây 9: mức chạm 80% lúc <b>~3.6 s</b> rồi rút xuống dưới 79% lúc <b>~14.5 s</b> — trước khi ai kịp bấm ACK. Trạng thái rơi vào <b>Đã về thường · chưa xác nhận</b> (<span class="term">return-to-normal unacknowledged</span>): điều kiện đã hết, banner ngừng nhấp nháy nhưng vẫn <i>khác thường</i> cho tới khi có người bấm ACK lúc 24 s.',
        'Đây là trạng thái bị bỏ sót nhiều nhất trong thực tế: đèn không kêu nữa, mức đã về dải — nhìn qua tưởng "chuyện gì cũng chẳng có". Nhưng metric <b>Chưa xác nhận</b> vẫn là 1: một sự kiện quá trình thật đã xảy ra mà chưa ai nhìn nhận. Bỏ quên RTN-unack là mất cả dòng lịch sử sự cố.',
      ],
      callout: { kind: 'tip', text: '<b>Nhìn banner lúc rảnh, đừng chỉ nghe chuông</b>. RTN-unack không gây ồn — nhưng đó chính là lý do nó cần được tổng hợp vào báo cáo cuối ca.' },
      world: stepWorld({ level: 0.79, demand: 100, fillUntil: 12, stopAt: 9, ackAt: [24] }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.alarmState(w), METRIC.unacked(w), METRIC.timeSince(w)],
    },
    {
      chapter: 'pitfall', short: 'Tự xoá',
      title: 'Cạm bẫy: cấu hình tự xoá — sự kiện tự biến mất, không ai biết nó từng xảy ra',
      body: [
        'Cùng kịch bản bước trước, nhưng ai đó cấu hình alarm <b>tự xoá khi điều kiện hết</b> (không cần ACK). Mức chạm 80% lúc ~3.6 s (metric <b>Chưa xác nhận</b> nhảy lên), rút xuống dưới 79% lúc ~14.5 s — và trạng thái nhảy thẳng về <b>Bình thường</b>, banner trơn tru như chưa từng có chuyện gì.',
        'Kẻ vận hành đến lúc 30s: không đèn, không banner, không gì phải ACK. Sự kiện <b>vẫn nằm trong log</b> (nếu có historian) nhưng không nằm ở bất kỳ đâu trên màn hình. Sự kiện nhỏ hôm nay là tiền báo động cho sự cố lớn — nếu không ai thấy nó, không ai kịp sửa nguyên nhân gốc.',
      ],
      callout: { kind: 'warn', text: '<b>Không cấu hình auto-clear cho báo động quá trình</b>. Mọi sự kiện phải đi hết vòng đời (có ACK), kể cả khi điều kiện tự hết — đó là cách giữ chân trách nhiệm.' },
      world: stepWorld({ level: 0.79, demand: 100, fillUntil: 12, stopAt: 9, autoClear: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.alarmState(w), METRIC.unacked(w), METRIC.timeSince(w)],
    },
  ],
  en: {
    goals: [
      'An alarm is a state machine: Normal → Unack → Acked → RTN-unack → Normal',
      'RTN-unack: the condition has cleared but ACK is still required — the most commonly overlooked state',
      'Pitfall: auto-clear without ACK → the event disappears and nobody knows it ever happened',
    ],
    steps: [
      {
        short: 'Normal',
        title: 'Normal state: level 62%, below the HH threshold of 80%',
        body: [
          'Alarm <span class="term">LAH101</span> (level alarm high) watches the HH threshold of 80% on tank T101. The current level is 62%, drain valve 50% — everything is in range, and the banner shows <b>Normal</b>.',
          'In ISA-18.2, an alarm is not just a "red light": it is a <b>state machine</b> with two independent signals — the <span class="term">condition</span> (is the level above the threshold?) and the <span class="term">acknowledgement</span> (has the operator seen it?). The four combinations of those two signals produce the whole lifecycle you are about to see.',
        ],
        callout: { text: '<b>Alarm = condition + acknowledgement</b>. The process determines the condition; only a human can acknowledge. Separating the two is what reveals all the states.' },
      },
      {
        short: 'Above threshold',
        title: 'Level hits HH 80%: Unack state — banner flashing, nobody knows yet',
        body: [
          'The pump turns on, pushing 0.4 L/s while the drain removes only 0.25 L/s: the level rises steadily at <b>0.55%/s</b> from 75% and hits 80% at <b>~9.3 s</b>. The state jumps to <b>Unack (sounding · unacknowledged)</b>: the condition is true, but nobody has seen it yet — the <b>Unacknowledged</b> metric = 1.',
          'This is when the banner flashes and sounds. How long it sounds is up to you: the sooner you press ACK, the shorter the "nobody knows" window. The process does not wait for anyone — the level keeps rising.',
        ],
        callout: { text: '<b>Unack is the blind window</b>: the condition is real, but nobody has taken responsibility yet. Every alarm design aims to shorten this window.' },
      },
      {
        short: 'ACK while active',
        title: 'Pressing ACK at second 15: sounding stops — but the condition remains',
        body: [
          'The operator presses ACK at <b>second 15</b> — the level is ~83.7% then, still above the threshold. The state moves to <b>Active · acknowledged</b>: the sound stops and the banner stays <i>steady</i> (no longer flashing), but it remains on screen.',
          'Important distinction: ACK <b>does not fix the condition</b> — it only confirms "I have seen it". The condition only clears when the level drops below 80% (with 1% hysteresis to avoid flapping around the threshold). If you press ACK and think everything is fine, the level is still rising.',
        ],
        callout: { text: '<b>ACK ≠ the incident is over</b>. ACK = "seen". Condition clear = the process fixed itself (or you fixed it). They are two different timestamps, and the banner must show them differently.' },
      },
      {
        short: 'RTN-unack',
        title: 'Level drops back before ACK: condition clears — banner still unacknowledged',
        body: [
          'This time the pump only runs until second 9: the level hits 80% at <b>~3.6 s</b> then falls below 79% at <b>~14.5 s</b> — before anyone presses ACK. The state lands in <b>Returned to normal · unacknowledged</b> (<span class="term">return-to-normal unacknowledged</span>): the condition is gone, the banner stops flashing but remains <i>abnormal</i> until someone presses ACK at 24 s.',
          'This is the most overlooked state in practice: the sound has stopped and the level is back in range — at a glance it looks like "nothing happened at all". But the <b>Unacknowledged</b> metric is still 1: a real process event occurred that nobody has acknowledged. Forgetting RTN-unack means losing the whole incident history.',
        ],
        callout: { text: '<b>Watch the banner when things are quiet, not just the horn</b>. RTN-unack is silent — which is exactly why it needs to be summarized into the end-of-shift report.' },
      },
      {
        short: 'Auto-clear',
        title: 'Pitfall: auto-clear configured — the event vanishes and nobody knows it ever happened',
        body: [
          'Same scenario as the previous step, but someone configured the alarm to <b>auto-clear when the condition clears</b> (no ACK required). The level hits 80% at ~3.6 s (the <b>Unacknowledged</b> metric jumps), falls below 79% at ~14.5 s — and the state jumps straight back to <b>Normal</b>, the banner smooth as if nothing ever happened.',
          'The operator arrives at 30 s: no light, no banner, nothing to ACK. The event is <b>still in the log</b> (if there is a historian) but appears nowhere on screen. Today\'s small event is a precursor to a major incident — if nobody sees it, nobody fixes the root cause in time.',
        ],
        callout: { text: '<b>Do not configure auto-clear for process alarms</b>. Every event must go through the full lifecycle (with ACK), even if the condition clears by itself — that is how accountability is kept.' },
      },
    ],
  },
}
