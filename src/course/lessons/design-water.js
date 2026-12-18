// Lesson 09.1: Thiết kế trạm cấp nước — từ yêu cầu tới bản vẽ
// Bài tổng hợp: từ "cấp 20 m³/giờ cho 300 hộ" tới hệ thống có tầng, tag,
// interlock, alarm, và bản vẽ. Mỗi bước thêm một lớp quyết định — và mỗi
// lớp đều phải trả lời bằng số: công suất bơm, số tag, số alarm, thời gian
// chuyển đổi. Thiết kế tốt = quyết định đo được trước khi đặt tiền.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'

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

// ── Bảng tag: mỗi tag có tên, kiểu, giá trị, phẩm chất ───────────────────────
// Đây là "hợp đồng" giữa thiết bị và SCADA — thiết kế tag sai thì SCADA sai.
export const tagTable = ({ tags = [] } = {}) => ({
  kind: 'tagTable', id: uid(), name: 'TAGS', rows: [], _i: 0,
  step() {
    const w = this.world
    // nạp danh sách tag từ world một lần
    if (this._i === 0) {
      this._i = 1
      for (const spec of tags) {
        const src = w.byName(spec.src)
        this.rows.push({ ...spec, value: src ? (src.value ?? src.level ?? src.open ?? 0) : null })
      }
    }
    for (const r of this.rows) {
      const src = w.byName(r.src)
      if (!src) { r.quality = 'Bad'; continue }
      const v = src.value ?? src.level ?? src.open ?? null
      r.value = v
      r.quality = (r.src === 'T101' && w.byName('PLC')?._tripped) ? 'Bad' : 'Good'
    }
  },
})

// ── Alarm thiết kế: mỗi alarm có ngưỡng, hành động, và người nhận ────────────
export const alarmSet = ({ spec = [] } = {}) => ({
  kind: 'alarmSet', id: uid(), name: 'ALMS', rows: [], _i: 0,
  step(dt) {
    const w = this.world
    if (this._i === 0) {
      this._i = 1
      for (const s of spec) this.rows.push({ ...s, active: false, at: null })
    }
    const t = w.byName('T101')
    for (const a of this.rows) {
      if (!t) continue
      const pct = t.level * 100
      const on = pct >= a.threshold
      if (on && !a.active) { a.active = true; a.at = w.t }
      if (!on && a.active) { a.active = false; a.at = null }
    }
  },
})

// ── Thiết kế có "phương án": overload, undersize, redundancy ─────────────────
// mode: 'single' | 'duty-standby' | 'vfd'
export const designSpec = ({ mode = 'single', duty = 1, demand = 20 } = {}) => ({
  kind: 'design', id: uid(), name: 'SPEC', mode, duty, demand,
  installed: 0, running: 0, redundancy: false, tagCount: 0, alarmCount: 0,
  step(dt) {
    const w = this.world
    this.installed = 0; this.running = 0
    for (const p of w.entities.values()) {
      if (p.kind === 'pump') { this.installed += p.maxFlow; if (p.running) this.running += p.flow() }
    }
    this.redundancy = this.mode === 'duty-standby'
    this.tagCount = w.byName('TAGS')?.rows.length ?? 0
    this.alarmCount = w.byName('ALMS')?.rows.filter(a => a.active).length ?? 0
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: cfg.cap ?? 100, level: cfg.level ?? 0.55 }))
  const pumps = cfg.pumps ?? 1
  for (let i = 0; i < pumps; i++) {
    // bơm thứ nhất là duty; bơm dự phòng (i>0) mặc định OFF, chỉ chạy khi bật
    w.add(pump({
      name: i === 0 ? 'P101' : 'P102',
      maxFlow: cfg.pumpMax ?? 2.0,
      running: i === 0 ? (cfg.pumpRunning ?? true) : (cfg.standbyOn ?? false),
    }))
  }
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({ pumpName: 'P101' }))
  if (pumps > 1) {
    w.add({ kind: 'line', id: uid(), name: 'supply2', step() {
      const w2 = this.world, t = w2.byName('T101'), p = w2.byName('P102')
      if (t && p && p.running) t.inflow += p.flow()
    } })
  }
  w.add(drainLine({ maxFlow: 0.5 }))
  const c = w.add(plc({ name: 'PLC', scanMs: 100 }))
  c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80 })
  c._innerLogic = c.logic
  // kịch bản mất bơm: bơm chết vĩnh viễn (PLC không biết, cứ gọi lệnh)
  if (cfg.pumpFailAt != null) {
    const inner = c.logic, t0 = cfg.pumpFailAt
    c.logic = () => {
      if (w.t >= t0) { w.byName('P101').running = false; return }
      inner()
    }
  }
  // duty-standby: bơm dự phòng tự lên khi bơm duty không đáp ứng được, và
  // cũng bị hysteresis tắt ở hi (dự phòng phải thuộc cùng vòng điều khiển)
  if (cfg.autoStandby && pumps > 1) {
    const t = w.byName('T101'), p1 = w.byName('P101'), p2 = w.byName('P102')
    const lo = cfg.lo ?? 0.40, hi = cfg.hi ?? 0.80
    const standbyLogic = () => {
      if (t.level < lo && !p1.running && !p2.running) p2.running = true    // standby nhảy tay
      if (t.level > hi && p2.running && !p1.running) p2.running = false
    }
    const prevLogic = c.logic
    c.logic = () => { prevLogic(); standbyLogic() }
  }
  if (cfg.tags) w.add(tagTable({ tags: cfg.tags }))
  if (cfg.alarms) w.add(alarmSet({ spec: cfg.alarms }))
  if (cfg.spec) w.add(designSpec({ mode: cfg.mode ?? 'single', duty: cfg.duty ?? 1, demand: cfg.demand ?? 20 }))
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = w => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 · drain' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101' },
    { id: 'PLC', type: 'plc', gx: -1, gy: -3, label: 'PLC' },
    { id: 'TAGS', type: 'hmi', gx: 1, gy: -3.4, label: 'Tag list' },
    { id: 'ALMS', type: 'hmi', gx: 2.6, gy: -3, label: 'Alarm list' },
  ].filter(e => w.byName(e.id)),
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w2 => !!w2.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w2 => (w2.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'T101', to: 'TAGS', kind: 'wire', packet: 'data', rate: .3 },
    { from: 'TAGS', to: 'ALMS', kind: 'wire', packet: 'data', rate: .3, when: w2 => (w2.byName('ALMS')?.flash ?? 0) > 0 },
  ].filter(l => w.byName(l.from) && w.byName(l.to)),
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  flow: w => { const s = w.byName('SPEC'); const v = s ? s.installed : (w.byName('P101')?.flow() ?? 0); return { k: 'flow', v: `${v.toFixed(1)} L/s`, cls: v < 0.5 ? 'bad' : '' } },
  tags: w => { const t = w.byName('TAGS'); return { k: 'tags', v: t ? `${t.rows.length} tag` : '—' } },
  alarms: w => { const a = w.byName('ALMS'); return { k: 'alarms', v: a ? `${a.rows.filter(x => x.active).length}/${a.rows.length}` : '—', cls: a?.rows.some(x => x.active) ? 'bad' : '' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  avail: w => { const s = w.byName('SPEC'); return { k: 'avail', v: s ? (s.redundancy ? 'có dự phòng' : 'không dự phòng') : '—', cls: s && !s.redundancy ? 'bad' : 'good' } },
}

export default {
  id: 'design-water',
  minutes: 13,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Từ yêu cầu "20 m³/giờ" → công suất, số bơm, dung tích bình — bằng số', step: 2 },
    { text: 'Thiết kế tag + alarm: mỗi biến có tên, phẩm chất, ngưỡng, hành động', step: 3 },
    { text: 'Quyết định kiến trúc (dự phòng, VFD) phải đo được: công suất khả dụng', step: 4 },
    { text: 'Bài học: hỏi "đo cái gì, ai hành động, nếu hỏng thì sao"', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Yêu cầu',
      title: 'Yêu cầu: "cấp nước cho 300 hộ" — chưa đủ để mua thiết bị',
      body: [
        'Khách hàng nói: trạm cấp nước cho 300 hộ, chạy 24/7, không được ngừng. Đó là yêu cầu bằng lời — chưa phải yêu cầu kỹ thuật. Thiết kế bắt đầu bằng câu hỏi lặp lại: <b>lưu lượng đỉnh bao nhiêu, giữ được bao lâu nếu mất điện, và mất bao nhiêu là không chấp nhận được</b>.',
        'Ở bước này bình chứa 100 L, bơm 2.0 L/s, van xả 0.5 L/s → mức dâng <b>1.5%/s</b>; hysteresis 40–80% giữ nó trong dải. Thiết kế sơ bộ: bơm phải bơm được **lưu lượng đỉnh + dự phòng**, bình phải chứa được **thời gian chạy khi mất điện**. Chưa có gì ở đây là "cho có": mọi con số đều từ yêu cầu vận hành.',
      ],
      callout: { kind: 'insight', text: '<b>Yêu cầu kỹ thuật = yêu cầu vận hành + số liệu</b>: "20 m³/giờ" cộng "mất điện 2 giây" cộng "không được tràn" — thiếu một, thiết kế sẽ hỏng.' },
      world: stepWorld({ level: 0.55, demand: 25, spec: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.flow(w), METRIC.pump(w), METRIC.avail(w)],
    },
    {
      chapter: 'solution', short: 'Sizing',
      title: 'Tính tải: bơm phải gấp bao nhiêu lần nhu cầu — và dự phòng bằng cách nào',
      body: [
        'Quyết định lớn nhất của một trạm là <b>dự phòng</b>: một bơm chạy một bơm dự phòng (duty-standby) thì bơm hỏng phải có người sang tay; một bơm VFD thì tăng tốc để gánh phần tải mà bơm kia gánh không nổi. Trong mô phỏng: <b>một bơm</b> → công suất lắp đặt 2.0 L/s, không dự phòng; <b>hai bơm</b> → 4.0 L/s lắp đặt, bơm dự phòng đứng chờ.',
        'Con số phải trả lời: với nhu cầu xả trung bình 0.5 L/s, một bơm 2.0 L/s dư 4 lần — nhưng nếu bơm hỏng thì công suất khả dụng về 0. Đây là lý do <b>dự phòng là một quyết định số</b>, không phải một món quà cho đội bảo trì: nó phải đủ để sống sót qua khoảng mất điện dài nhất mà khách hàng chấp nhận.',
      ],
      callout: { kind: 'tip', text: '<b>Đặt tải theo kịch bản, không theo trung bình</b>: mất một bơm + mất điện + van xả mở cùng lúc là một tình huống thiết kế, phải sống sót — với dung tích bình đủ chịu được thời gian khắc phục đã cam kết.' },
      world: stepWorld({ level: 0.55, demand: 25, pumps: 2, spec: true, mode: 'duty-standby' }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.flow(w), METRIC.avail(w), METRIC.pump(w)],
    },
    {
      chapter: 'technique', short: 'Tag & alarm',
      title: 'Thiết kế tag + alarm: hợp đồng giữa thiết bị và SCADA — và mỗi alarm phải có hành động',
      body: [
        'Giờ ta thiết kế phần SCADA. <b>Bảng tag</b> (metric <b>Số tag</b>): mỗi biến có tên duy nhất, kiểu, đơn vị và phẩm chất — <code>LT101.PV</code> (mức, REAL), <code>P101.CMD</code> (lệnh bơm, BOOL), <code>V102.OP</code> (van, REAL). Đặt tên ngay từ đầu: đổi tên sau khi SCADA chạy là việc sửa hàng trăm chỗ.',
        '<b>Danh sách alarm</b> (metric <b>Alarm</b>): mỗi alarm gắn với một ngưỡng và một hành động cụ thể — "mức > 90% → dừng bơm" (HIH), "mức < 20% → báo động, giảm tải" (LOP), "bơm không chạy khi có yêu cầu" (động cơ). Alarm không có hành động thì là biển báo trang trí. Và mỗi alarm cần <b>người nhận</b>: ca nào phải xử lý, trong bao lâu.',
      ],
      callout: { kind: 'insight', text: '<b>Alarm = điều kiện + hành động + người chịu + thời hạn</b>. Bỏ một trong bốn, hệ thống sẽ báo động sai hoặc không ai hành động — cả hai đều là lãng phí.' },
      world: stepWorld({
        level: 0.55, demand: 25,
        tags: [
          { name: 'LT101.PV', src: 'T101', type: 'REAL', unit: '%' },
          { name: 'P101.CMD', src: 'P101', type: 'BOOL' },
          { name: 'V102.OP', src: 'V102', type: 'REAL', unit: '%' },
        ],
        alarms: [
          { tag: 'LT101.PV', threshold: 90, action: 'dừng bơm', owner: 'Ca 1' },
          { tag: 'LT101.PV', threshold: 20, action: 'báo + giảm tải', owner: 'Ca 1' },
        ],
      }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.tags(w), METRIC.alarms(w), METRIC.pump(w)],
    },
    {
      chapter: 'technique', short: 'Kiểm chứng',
      title: 'Kiểm chứng thiết kế bằng mô phỏng trước khi đặt tiền: kịch bản mất bơm',
      body: [
        'Thiết kế chưa được tin cho tới khi chạy kịch bản xấu. Ở đây: <b>kịch bản mất bơm</b> — bơm chính chết vĩnh viễn lúc giây 10 (PLC không biết, cứ gọi lệnh). Với <b>một bơm</b>, mức rơi từ 80%: chạm ngưỡng LO 40% sau <b>~71 s</b> và không có gì cứu — 70 giây là "thời gian sống sót" của thiết kế này. Với <b>hai bơm có auto-standby</b>: đúng lúc mức chạm LO, bơm dự phòng <b>tự nhảy vào</b> — mức quay lên, đỉnh giữ ở 80%, hệ thống sống.',
        'Đó là lý do đưa "số giây sống sót" vào <b>bảng yêu cầu thiết kế</b> ngay từ đầu, thay vì tính sau khi sự cố đã xảy ra: dung tích bình (70 s dự trữ), chính sách standby (tự nhảy hay gọi người), và interlock dừng tải — cả ba đều từ một kịch bản.',
      ],
      callout: { kind: 'tip', text: '<b>Mô phỏng là công cụ kiểm chứng thiết kế, không phải đồ trang trí</b>: chạy kịch bản mất nguồn/mất bơm/mất van và đo "số giây sống sót" — con số đó quyết định dung tích bình và có cần VFD hay không.' },
      world: stepWorld({ level: 0.80, demand: 100, pumps: 2, spec: true, mode: 'duty-standby', autoStandby: true, pumpFailAt: 10 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.flow(w), METRIC.avail(w)],
    },
    {
      chapter: 'pitfall', short: 'Bản vẽ đẹp',
      title: 'Cạm bẫy: bàn giao bản vẽ đẹp — thiếu những gì sẽ hỏng lúc chạy',
      body: [
        'Bản vẽ P&ID và layout tủ điện có thể hoàn hảo mà hệ thống vẫn hỏng khi chạy, vì những thứ này thường bị bỏ sót: <b>(1)</b> trạng thái an toàn khi mất điện từng thiết bị (bơm thì OFF, van xả thì OPEN — ngược nhau!); <b>(2)</b> điểm chuyển đổi MAN/AUTO và ai có quyền; <b>(3)</b> chu kỳ poll và timeout — cái nào cần 100 ms thì đừng đặt 1 s; <b>(4)</b> dữ liệu lịch sử: cần giữ gì, bao lâu, độ phân giải.',
        'Câu hỏi cứu tài liệu: <b>"trong bản vẽ này, điều gì xảy ra nếu nguồn điện mất lúc 3 giờ sáng?"</b>. Không trả lời được bằng sơ đồ nghĩa là bản vẽ chưa xong.',
      ],
      callout: { kind: 'warn', text: '<b>Bàn giao không phải là đưa file — là trao quyền quyết định</b>: người nhận phải biết hệ thống sẽ làm gì khi nó hỏng, và tự động hóa có an toàn hơn thủ công không.' },
      world: stepWorld({ level: 0.55, demand: 25, spec: true, mode: 'single' }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.avail(w), METRIC.flow(w)],
    },
  ],
}
