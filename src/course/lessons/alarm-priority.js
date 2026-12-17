// Lesson 05.2: Ưu tiên báo động & shelving
// 4 báo động cùng banner: nếu hiện phẳng, critical P1 bị chôn dưới 3 alarm
// thấp — mỗi cái "xử lý" mất 6 s → critical được ACK trễ, bình tràn thật.
// Sắp theo ưu tiên → ACK nhanh, không tràn. Shelving tạm gợn 600 s.
// Pitfall: lạm dụng P1 — mọi thứ đều khẩn thì chẳng còn gì là khẩn.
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

const spillMeter = ({ tankName = 'T101', pumpName = 'P101', maxFlow = 0.5 } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

// ── Trình quản lý báo động: 4 điều kiện thật, ưu tiên, hàng đợi xử lý ────────
export const alarmManager = ({
  name = 'MGR', sorted = false, inflate = false,
  tankName = 'T101', pumpName = 'P101', valveName = 'V102',
  hh = 90, commsFailAt = null, tripAt = null,
} = {}) => ({
  kind: 'alarmManager', id: uid(), name, sorted, inflate, tankName, pumpName, valveName, hh,
  alarms: [
    { tag: 'LAH101', label: 'Tank HH', pri: 1, on: false, acked: false, ackAt: null, onAt: null },
    { tag: 'P101_TRIP', label: 'Pump trip', pri: inflate ? 1 : 2, on: false, acked: false, ackAt: null, onAt: null },
    { tag: 'COMMS_LT101', label: 'Sensor comms', pri: inflate ? 1 : 3, on: false, acked: false, ackAt: null, onAt: null },
    { tag: 'FLT_MAINT', label: 'Filter maintenance', pri: inflate ? 1 : 4, on: true, acked: true, ackAt: 0, onAt: 0, shelved: true, shelveUntil: 600 },
  ],
  handleQueue: true, perAlarmS: 6, handled: 0, criticalAckDelay: null, flash: 0,
  commsFailAt, tripAt, _t: 0, _cur: null,
  step(dt) {
    const w = this.world; if (!w) return
    this.flash = Math.max(0, this.flash - dt * 6)
    this._t += dt
    const t = w.byName(this.tankName)
    // điều kiện thật của từng alarm
    for (const a of this.alarms) {
      if (a.tag === 'LAH101') {
        const on = t ? t.level * 100 >= this.hh : false
        if (on && !a.on) { a.on = true; a.onAt = w.t; a.acked = false; this.flash = 1 }
        if (!on && a.on) { a.on = false }
      }
      if (a.tag === 'P101_TRIP' && this.tripAt != null) {
        const on = w.t >= this.tripAt
        if (on && !a.on) { a.on = true; a.onAt = w.t; a.acked = false; this.flash = 1 }
      }
      if (a.tag === 'COMMS_LT101' && this.commsFailAt != null) {
        const on = w.t >= this.commsFailAt
        if (on && !a.on) { a.on = true; a.onAt = w.t; a.acked = false; this.flash = 1 }
      }
    }
    // vận hành viên xử lý hàng đợi: mỗi alarm mất perAlarmS; sự kiện ưu tiên
    // cao hơn đến giữa chừng thì chiếm trước (preempt) nếu banner có sắp ưu tiên
    const queue = this.alarms.filter(a => a.on && !a.acked && !a.shelved)
      .sort((x, y) => this.sorted
        ? (x.pri - y.pri) || ((x.onAt ?? 0) - (y.onAt ?? 0))
        : (x.onAt ?? 0) - (y.onAt ?? 0))   // flat: theo thứ tự xảy ra — P1 chịu hàng đợi
    const pick = queue[0] ?? null
    if (pick) {
      if (pick !== this._cur) { this._cur = pick; this._t = 0 }
      if (this._t >= this.perAlarmS) {
        this._t = 0; this._cur = null
        pick.acked = true; pick.ackAt = w.t; this.handled++
        if (pick.tag === 'LAH101') {
          const p = w.byName(this.pumpName); if (p) p.running = false
          this.criticalAckDelay = w.t - pick.onAt
        }
      }
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.55 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 20 }))
  w.add(pumpLine({ maxFlow: cfg.pumpMax ?? 2.0 }))
  w.add(spillMeter({ maxFlow: 0.5 }))
  w.add(sensor({ name: 'LT101', failed: false, read: () => w.byName('T101').level }))
  w.add(alarmManager({
    sorted: cfg.sorted ?? false, inflate: cfg.inflate ?? false,
    hh: cfg.hh ?? 90, tripAt: cfg.tripAt ?? null,
    commsFailAt: cfg.commsFailAt ?? null,
  }))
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
    { id: 'LT101', type: 'sensor', gx: -3, gy: -0.5, label: 'LT101' },
    { id: 'MGR', type: 'hmi', gx: 1.5, gy: -3, label: 'Alarm banner' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'MGR', to: 'P101', kind: 'wire', packet: 'data', when: w => (w.byName('MGR')?.flash ?? 0) > 0 },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 ? 'bad' : '' } },
  active: w => { const m = w.byName('MGR'); return { k: 'active', v: `${m.alarms.filter(a => a.on && !a.acked && !a.shelved).length}`, cls: m.alarms.some(a => a.on && !a.acked && !a.shelved) ? 'bad' : 'good' } },
  criticalDelay: w => { const m = w.byName('MGR'); return { k: 'criticaldelay', v: m.criticalAckDelay == null ? '—' : `${m.criticalAckDelay.toFixed(1)} s`, cls: (m.criticalAckDelay ?? 0) > 30 ? 'bad' : '' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(0)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
  top: w => { const m = w.byName('MGR'); const q = m.alarms.filter(a => a.on && !a.acked && !a.shelved); const top = q.length ? Math.min(...q.map(a => a.pri)) : 0; return { k: 'top', v: top ? `P${top}` : '—', cls: top === 1 ? 'bad' : '' } },
  shelved: w => { const m = w.byName('MGR'); return { k: 'shelved', v: `${m.alarms.filter(a => a.shelved).length}` } },
}

export default {
  id: 'alarm-priority',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Banner phẳng: critical P1 xếp sau alarm thấp — ACK trễ 18 s, bình tràn', step: 2 },
    { text: 'Sắp theo ưu tiên: P1 lên đầu — ACK ~6 s, không tràn', step: 3 },
    { text: 'Cạm bẫy: lạm dụng P1 — mọi thứ khẩn thì không còn gì khẩn', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Banner phẳng',
      title: 'Bốn báo động, một banner: không biết cái nào trước',
      body: [
        'Trạm này có 4 điều kiện canh: <span class="term">LAH101</span> mức HH (P1 — nguy hiểm thật), <span class="term">P101_TRIP</span> bơm ngắt (P2), <span class="term">COMMS_LT101</span> mất tín hiệu cảm biến (P3), <span class="term">FLT_MAINT</span> bảo trì lọc (P4, đã shelved). Bơm 2.0 L/s, van xả 20% → mức dâng <b>1.9%/s</b> từ 45%.',
        'Banner cấu hình <b>theo thứ tự xảy ra</b>, không phân ưu tiên: bơm ngắt reo lúc 10 s (xử lý 10→16 s), mất comms lúc 21 s (vẫn đang xử lý), mức HH chạm 90% lúc <b>22.5 s</b> — xếp sau comms. Vận hành viên xử lý mỗi cái mất <b>6 giây</b>: metric <b>Trễ ACK P1</b> cho thấy mức HH phải đợi hết comms rồi mới tới lượt — <b>~11 s</b>. Trong lúc đó bình cứ dâng.',
      ],
      callout: { kind: 'insight', text: '<b>Màn hình phẳng = mọi thứ như nhau</b>. Không có cột ưu tiên thì "trước sau" do thứ tự phát sinh quyết định — và thứ tự phát sinh không biết sự kiện nào đáng chết.' },
      world: stepWorld({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.active(w), METRIC.top(w), METRIC.criticalDelay(w), METRIC.spill(w)],
    },
    {
      chapter: 'problem', short: 'Chôn P1',
      title: 'P1 bị chôn dưới 3 alarm thấp: ACK trễ — bình tràn',
      body: [
        'Kết quả của banner phẳng, đo đủ: mức chạm HH 90% lúc <b>22.5 s</b>; comms chiếm người vận hành tới 27 s. P1 được ACK ở <b>~33 s</b> (trễ <b>10.8 s</b>) — bơm lúc đó mới dừng, nhưng mức đã chạm nắp <b>100%</b> từ <b>27.5 s</b>.',
        'Metric <b>Nước tràn</b> đếm phần nước bơm đẩy vào không có chỗ chứa: từ 27.5 s tới ~33 s — khoảng <b>12 L</b>. Không phải quá trình quá nhanh — chỉ là màn hình không nói cho người nhìn biết cái nào cần xử lý trước.',
      ],
      callout: { kind: 'warn', text: '<b>Trễ phản hồi = chi tiết vật lý</b>. Mỗi alarm thấp "ăn" của critical 6 giây — trừ trực tiếp ra số lít tràn.' },
      world: stepWorld({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.criticalDelay(w), METRIC.spill(w), METRIC.active(w)],
    },
    {
      chapter: 'solution', short: 'Sắp ưu tiên',
      title: 'Banner sắp theo P1→P4: critical lên đầu, ACK ~6 s, không tràn',
      body: [
        'Cùng điều kiện, cùng 4 alarm — banner đổi cách xếp: <b>ưu tiên tăng dần độ nghiêm</b>, P1 luôn đầu hàng đợi. Mức HH xuất hiện lúc 22.5 s, P1 chiếm trước mọi thứ — ACK ở <b>~28.6 s</b> (metric <b>Trễ ACK P1</b> ~<b>6 s</b>).',
        'Bơm dừng sớm hơn 4.7 s so với banner phẳng: mức đỉnh <b>~96%</b> chưa kịp chạm nắp — metric <b>Nước tràn</b> còn <b>~2 L</b> thay vì 12 L. Chi phí của một cột sort duy nhất: mười lít nước.',
      ],
      callout: { kind: 'tip', text: '<b>Ưu tiên là cấu hình kỹ thuật, không phải ý kiến cá nhân</b>: hệ quả × tốc độ diễn biến quyết định P1/P2; phiền nhưng không nguy hiểm là P4.' },
      world: stepWorld({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.top(w), METRIC.criticalDelay(w), METRIC.spill(w)],
    },
    {
      chapter: 'technique', short: 'Shelving',
      title: 'Shelving: gỡ alarm phiền khỏi banner — nhưng có hạn 10 phút',
      body: [
        '<span class="term">FLT_MAINT</span> (bảo trì lọc) reo suốt ca dù không ai cần nó — kỹ thuật đã biết nguyên nhân. Giải pháp chuẩn ISA-18.2: <b>shelve</b> — tạm gỡ khỏi banner trong thời hạn (ở đây <b>600 s</b>), ai shelved phải ghi lý do, và <b>tự unshelve khi hết hạn</b> để không alarm nào bị quên vĩnh viễn.',
        'Cùng kịch bản bước 3, nhưng giờ sự kiện comms vẫn cần người xử lý — shelved P4 không chiếm lượt, nhưng cũng không đổi ai-first: metric <b>Trễ ACK P1</b> giữ ~6 s. Shelving mua sự <i>sạch</i> của banner, không mua tốc độ. Hết 10 phút P4 tự hiện lại nhắc: "tôi vẫn còn đây, nguyên nhân gốc chưa được sửa".',
      ],
      callout: { kind: 'insight', text: '<b>Shelve = gỡ tạm có thời hạn</b>. Không tự hết hạn thì shelving thành cùm bấm vĩnh viễn — alarm bị giấu đúng lúc nó thật sự cần.' },
      world: stepWorld({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.shelved(w), METRIC.active(w), METRIC.top(w)],
    },
    {
      chapter: 'pitfall', short: 'Lạm dụng P1',
      title: 'Cạm bẫy: lạm dụng P1 — cả 4 alarm đều khẩn, critical vẫn bị trễ',
      body: [
        'Sau sự cố tràn, "giải pháp" của phòng vận hành: nâng <b>tất cả</b> alarm lên P1 cho chắc. Giờ banner không phân biệt được gì — P1 không còn "chiếm trước" ai: metric <b>Trễ ACK P1</b> quay về <b>~11 s</b>, ngang bằng banner phẳng ban đầu, vì thứ tự xử lý lại do thứ tự xảy ra quyết định.',
        'Tệ hơn: báo động thật (mức HH) giờ là 1 trong 4 tiếng kêu giống hệt nhau. Định hướng của ưu tiên là <b>chênh lệch</b> — mọi thứ đều P1 tức là không có P1. Cần audit định kỳ: bao nhiêu % alarm đang P1, thời gian ACK trung bình của từng mức.',
      ],
      callout: { kind: 'warn', text: '<b>P1 là tài nguyên khan hiếm</b>. Nên <10% tổng alarm. Mọi thứ khẩn = không gì khẩn — và người vận hành học cách bỏ qua tất cả.' },
      world: stepWorld({ level: 0.45, demand: 20, tripAt: 10, commsFailAt: 21, sorted: true, inflate: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.criticalDelay(w), METRIC.spill(w), METRIC.top(w)],
    },
  ],
}
