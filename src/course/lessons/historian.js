// Lesson 03.3: Historian — trend, deadband compression, và trend "nói dối"
// Historian lấy mẫu mức bình theo chu kỳ riêng: live-only (không lưu), lưu mỗi
// scan (nhiều điểm), deadband compression (ít điểm, sai số ≤ ngưỡng), deadband
// quá rộng (trend phẳng che sự cố). Mọi số liệu đo trực tiếp từ mô phỏng.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'

// ── lesson-local: historian — bộ nhớ chuỗi thời gian độc lập với PLC ─────────
// intervalMs: chu kỳ lưu bắt buộc; deadband: chỉ lưu thêm khi |Δ| vượt ngưỡng
// (theo % full-scale); maxMs: lưu cưỡng bức mỗi maxMs dù không đổi (nếu > 0).
// stopped: historian tắt (pitfall) — không lưu gì cả.
const historian = ({ intervalMs = 100, deadband = 0, maxMs = 0, tankName = 'T101' } = {}) => ({
  kind: 'hist', id: uid(), name: 'HIST', intervalMs, deadband, maxMs, tankName,
  points: [], truth: [],   // truth: vết tín hiệu THẬT mỗi tick (để tính sai số thật)
  _t: 0, _lastStored: null, _lastStoredT: 0,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(this.tankName)
    if (!t) return
    this.truth.push({ t: w.t, v: t.level * 100 })
    this._t += dt * 1000
    while (this._t >= this.intervalMs) {
      this._t -= this.intervalMs
      const v = t.level * 100                       // % full-scale
      const forced = this.maxMs > 0 && w.t - this._lastStoredT >= this.maxMs
      if (this._lastStored == null || forced || Math.abs(v - this._lastStored) > this.deadband) {
        this.points.push({ t: w.t, v })
        this._lastStored = v
        this._lastStoredT = w.t
      }
    }
  },
  // sai số thực của trend: giá trị đã lưu vs tín hiệu thật CÙNG thời điểm —
  // giữa hai điểm đã lưu, trend "đóng băng" ở giá trị cũ trong khi thật vẫn đổi.
  errMax() {
    let m = 0, pi = 0
    for (const tr of this.truth) {
      while (pi + 1 < this.points.length && this.points[pi + 1].t <= tr.t) pi++
      if (!this.points.length) continue
      const stored = this.points[pi].v
      m = Math.max(m, Math.abs(stored - tr.v))
    }
    return m
  },
})

// ── lesson-local: đỉnh/lòng chảo THẬT của tín hiệu (chỉ để so trend) ─────────
const truthTracker = ({ tankName = 'T101' } = {}) => ({
  kind: 'truth', id: uid(), name: 'TRUTH', tankName, min: 100, max: 0,
  step() {
    const t = this.world?.byName(this.tankName); if (!t) return
    this.min = Math.min(this.min, t.level * 100)
    this.max = Math.max(this.max, t.level * 100)
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.5 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.8, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 40 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 3.2 }))
  w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  const c = w.byName('PLC')
  if (cfg.auto) {
    c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.4, hi: cfg.hi ?? 0.6 })
    w._auto = true
  }
  // van xả "sự cố": từ cfg.crisisAt giây mở toang (mức tụt sâu)
  if (cfg.crisisAt != null) {
    const vOut = w.byName('V102')
    const inner = c.logic
    c.logic = () => {
      if (w.t >= cfg.crisisAt) vOut.target = cfg.crisisOpen ?? 100
      inner()
    }
  }
  if (cfg.hist) w.add(historian({ intervalMs: cfg.intervalMs ?? 100, deadband: cfg.deadband ?? 0, maxMs: cfg.maxMs ?? 0 }))
  if (cfg.truth) w.add(truthTracker({}))
  if (!cfg.hist) w.add({ kind: 'histStub', id: uid(), name: 'HIST', step() {} })   // scene id HIST vẫn resolve khi historian tắt
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'P101', type: 'pump', gx: -4, gy: 1, label: 'Pump P101' },
    { id: 'T101', type: 'tank', gx: -1, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 2, gy: 1, label: 'V102 demand' },
    { id: 'HIST', type: 'plc', gx: 1.5, gy: -3.5, label: 'Historian' },
    { id: 'PLC', type: 'plc', gx: -1.5, gy: -3.5, label: 'PLC' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', when: w => !!w.byName('P101')?.running },
    { from: 'PLC', to: 'HIST', kind: 'wire', packet: 'data', rate: .5 },
  ],
})

const MB = 8 / 1024   // 8 bytes/điểm → KB
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  points: w => { const h = w.byName('HIST'); return { k: 'points', v: String(h?.points?.length ?? 0) } },
  memory: w => {
    const n = w.byName('HIST')?.points?.length ?? 0
    return { k: 'memory', v: n < 128 ? `${(n * 8 / 1024).toFixed(2)} KB` : `${(n * 8 / 1024).toFixed(1)} KB` }
  },
  errmax: w => {
    const h = w.byName('HIST')
    if (!h || h.points.length < 2) return { k: 'errmax', v: '—' }
    const m = h.errMax()
    return { k: 'errmax', v: `${m.toFixed(1)}%`, cls: m > 15 ? 'bad' : '' }
  },
  trendmax: w => {
    const h = w.byName('HIST')
    const peak = h && h.points.length ? Math.max(...h.points.map(p => p.v)) : NaN
    return { k: 'trendmax', v: Number.isFinite(peak) ? `${Math.round(peak)}%` : '—', cls: Number.isFinite(peak) && peak < 95 ? '' : 'bad' }
  },
  rate: w => {
    const h = w.byName('HIST')
    const r = h ? 1000 / h.intervalMs : 0
    return { k: 'rate', v: `${r}/s` }
  },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
}
const metrics = (...keys) => w => keys.map(k => METRIC[k](w))

export default {
  id: 'historian',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Giá trị live ≠ dữ liệu đã lưu: nhìn away là mất, trừ khi historian ghi', step: 1 },
    { text: 'Deadband compression: ít điểm hơn nhiều, sai số vẫn trong ngưỡng', step: 4 },
    { text: 'Deadband quá rộng / historian tắt → trend phẳng che sự cố thật', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Live-only',
      title: 'Giá trị live: nhìn thấy — rồi biến mất',
      body: [
        'Metric <b>Mức bình</b> đang hiển thị live — nhưng không có <span class="term">historian</span>: không một điểm dữ liệu nào được ghi lại. Đáy bình này là vòng hysteresis AUTO 40–60%: mỗi chu kỳ bơm ON/OFF là một đường răng cưa đẹp, và mỗi đường như thế <b>biến mất vĩnh viễn</b> ngay khi vẽ xong. Metric <b>Điểm lưu</b> đứng ở 0 dù mô phỏng đang chạy.',
        'Ngày mai ai đó hỏi "tối qua tại sao bơm P101 đóng/ngắt 40 lần?" — không ai trả lời được: giá trị live không phải lịch sử. Đó là lý do mọi SCADA thật đều có historian.',
      ],
      callout: { kind: 'insight', text: '<b>Live value</b> = hiện tại. <b>Historian</b> = chuỗi mẫu theo thời gian (time-series). Không có mẫu thì không có trend, không có "chuyện gì đã xảy ra".' },
      world: stepWorld({ auto: true, level: 0.5, demand: 40 }),
      scene: sceneOf, metrics: metrics('level', 'pump', 'points', 'memory'),
    },
    {
      chapter: 'solution', short: 'Lưu mỗi scan',
      title: 'Historian ghi mỗi 100 ms: trend trung thực — và đắt',
      body: [
        'Bật historian, chu kỳ ghi <b>100 ms</b>: mỗi giây lưu <b>10 điểm</b> (metric <b>Tần suất</b>). Mỗi điểm 8 byte — nhìn metric <b>Bộ nhớ</b> sau một phút chạy. Trend giờ có tất cả: mỗi răng cưa của vòng hysteresis, cả góc gãy khi bơm bật.',
        'Trung thực tuyệt đối, nhưng nhân lên: 10 điểm/giây × 8 byte = 80 byte/giây, cho <b>một</b> tag. Một nhà máy thật có 50.000 tag — lưu thế này là nghìn GB mỗi ngày. Cái giá của "ghi hết" là cái giá của bài này.',
      ],
      callout: { kind: 'tip', text: '<b>Lưu mỗi scan</b> = trung thực 100%, không bỏ sót — nhưng kích thước dữ liệu = (1/chu kỳ) × 8 byte × số tag. Với hàng chục nghìn tag, đây là điểm nghẽn thật.' },
      world: stepWorld({ auto: true, level: 0.5, demand: 40, hist: true, intervalMs: 100 }),
      scene: sceneOf, metrics: metrics('level', 'points', 'memory', 'rate'),
    },
    {
      chapter: 'technique', short: 'Deadband',
      title: 'Deadband compression: lưu ít hơn 10× mà sai số không vượt ngưỡng',
      body: [
        'Cùng cấu hình, nhưng thêm quy tắc: <b>chỉ lưu điểm mới khi giá trị lệch quá 2% full-scale</b> so với điểm đã lưu gần nhất (<span class="term">deadband/compression</span> — thuật toán Swinging Door của historian thật cũng nằm ở đây). Mực trong hysteresis dốc thoải mái: đường dâng 40→60% ở 2.8 l/s trên bình 100 l là <b>~2.8%/giây</b> — cứ ~0.7 giây là mức rời 2% khỏi mẫu cuối, một điểm mới lại được chốt.',
        'So metric với bước trước: <b>Điểm lưu</b> ít đi rõ rệt (900 → 59 điểm sau 90 giây, gấp ~15 lần ít hơn), <b>Bộ nhớ</b> theo đó, trong khi <b>Sai số tối đa</b> — độ lệch lớn nhất giữa trend và tín hiệu thật tại cùng thời điểm — giữ ở <b>2.0%</b>, đúng ngưỡng deadband. Đó là lời hứa của compression: <i>ít dữ liệu, sai số bị kẹp</i>.',
      ],
      callout: { kind: 'insight', text: '<b>Deadband compression</b>: lưu khi |Δ| > deadband. Kết quả: gấp nhiều lần ít điểm hơn, với sai số đảm bảo ≤ deadband — chọn được trade-off thay vì "ghi hết".' },
      world: stepWorld({ auto: true, level: 0.5, demand: 40, hist: true, intervalMs: 100, deadband: 2, maxMs: 2 }),
      scene: sceneOf, metrics: metrics('level', 'points', 'memory', 'errmax'),
    },
    {
      chapter: 'technique', short: 'Max interval',
      title: 'Vẫn sống khi tín hiệu đứng im: lưu cưỡng bức mỗi 2 s',
      body: [
        'Deadband có một lỗ hổng: nếu tín hiệu <i>đứng im</i> — van đóng, bơm tắt, mức kẹp một chỗ suốt một tiếng — thì chẳng có điểm nào được lưu, và trend lại trống trơn như thể tag chết. Historian thật đối phó bằng <b>lưu cưỡng bức</b> (max interval): dù không đổi gì, cứ mỗi <b>2 giây</b> vẫn ghi một điểm "còn sống".',
        'Van xả V102 mở 10% trong bước này: bơm bù kịp, mức gần như phẳng ~58% — và metric <b>Điểm lưu</b> vẫn tăng đều (~17 điểm mỗi 30 giây, đúng nhịp lưu cưỡng bức 2 s). Một tag phẳng vẫn <i>được ghi</i>: đồng nghĩa "tôi còn sống, giá trị là 58%". Đây là nền của watchdog dữ liệu (module 07).',
      ],
      callout: { kind: 'tip', text: '<b>Max interval</b>: lưu cưỡng bức mỗi N giây dù giá trị không đổi. Trend phẳng nhưng đều đặn = tag sống; im hẳn = mất tín hiệu.' },
      world: stepWorld({ auto: true, level: 0.58, demand: 10, hist: true, intervalMs: 100, deadband: 2, maxMs: 2 }),
      scene: sceneOf, metrics: metrics('level', 'points', 'memory', 'errmax'),
    },
    {
      chapter: 'pitfall', short: 'Trend che sự cố',
      title: 'Deadband 10% hoặc historian tắt: sự cố 40% biến mất khỏi trend',
      body: [
        'Cùng một kịch bản khủng hoảng, hai cấu hình. Từ giây thứ 8, van <span class="term">V102</span> mở toang: mức tụt từ 50% xuống ~8% — đó là <b>sự thật</b> (theo dõi <b>Mức bình</b> live). Nhưng trend ghi với deadband <b>10%</b> chỉ chốt được 5 điểm — mỗi điểm cách mẫu trước đúng ngưỡng, dừng ở ~30% khi vòng hysteresis cắt bơm. Lòng chảo thật 8% <b>không bao giờ xuất hiện trên trend</b>: nhìn <b>Trend max</b> 50% tưởng bình vẫn giữa dải, còn đáy trend 30% tưởng chỉ là dao động thường.',
        'Tệ hơn nữa: nếu historian <i>tắt</i> (ai đó dừng service "cho nhẹ server") thì ngay cả bóng mờ đó cũng không có — <b>Điểm lưu = 0</b>, sự cố đã xảy ra và không một byte nào ghi lại. Trend trông bình thường, nhà máy thì không.',
      ],
      callout: { kind: 'warn', text: '<b>Compression có giá: chi tiết.</b> Deadband phải nhỏ hơn "dao động tối thiểu bạn phải thấy". Trend phẳng không có nghĩa là nhà máy phẳng — kiểm tra live trước khi kết luận.' },
      world: stepWorld({ auto: true, level: 0.5, demand: 40, hist: true, intervalMs: 100, deadband: 10, crisisAt: 8, truth: true }),
      scene: sceneOf, metrics: metrics('level', 'trendmax', 'errmax', 'points'),
    },
  ],
}
