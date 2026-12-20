// Lesson 07.1: Stale data & watchdog — dữ liệu cũ trông vẫn "tươi"
// Đường giao tiếp chết: SCADA vẫn hiển thị giá trị cuối cùng — nhìn như thật.
// Không watchdog: vận hành trên màn hình đóng băng → tràn. Có watchdog (timeout
// trên tuổi dữ liệu) → tag chuyển Bad → hành động fail-safe. Cạm bẫy: heartbeat
// giữ "tuổi dữ liệu" tươi trong khi cảm biến đã chết — watchdog đường truyền
// không thấy được lỗi cảm biến. Mọi số liệu đo trực tiếp từ mô phỏng.
import { World, tank, pump, valve, sensor, resetIds, uid } from '../../engine/sim.js'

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

const spillMeter = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

// ── RTU: quét cảm biến, publish theo deadband + heartbeat ────────────────────
// frozenAt: đường truyền chết lúc đó — không còn publish gì (bảng giá trị cũ
// nằm lại SCADA). sensorStuckAt: cảm biến đứng im (truyền vẫn sống!).
const rtu = ({ sensorName = 'LT101', scanMs = 100, deadband = 0.01, heartbeat = 5,
               frozenAt = null, sensorStuckAt = null } = {}) => ({
  kind: 'rtu', id: uid(), name: 'RTU', sensorName, scanMs, deadband, heartbeat,
  frozenAt, sensorStuckAt, lastSent: null, lastAt: 0, msgs: 0, flash: 0,
  _acc: 0, _beat: 0,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    if (this.frozenAt != null && w.t >= this.frozenAt) return            // im lặng hoàn toàn
    this._acc += dt * 1000; this._beat += dt * 1000
    while (this._acc >= this.scanMs) {
      this._acc -= this.scanMs
      const v = w.byName(this.sensorName).value
      if (this.lastSent == null || Math.abs(v - this.lastSent) > this.deadband) {
        this.lastSent = v; this.lastAt = w.t; this.msgs++; this.flash = 1; this._beat = 0
      }
    }
    while (this._beat >= this.heartbeat * 1000) {
      this._beat -= this.heartbeat * 1000
      this.lastSent = w.byName(this.sensorName).value; this.lastAt = w.t; this.msgs++; this.flash = 1
    }
  },
})

// ── SCADA: poll RTU mỗi chu kỳ; hiển thị giá trị copy cuối + tuổi dữ liệu ────
// naive: điều khiển bơm theo giá trị hiển thị, không hỏi tuổi/quality.
const scada = ({ rtuName = 'RTU', cycleMs = 200, lo = 40, hi = 60, watchdog = false,
                 wdtTimeout = 3, naive = true } = {}) => ({
  kind: 'scada', id: uid(), name: 'SCADA', rtuName, cycleMs, lo, hi, watchdog, wdtTimeout, naive,
  display: null, displayAt: 0, quality: 'Good', qualityAt: null, staleCut: false, flash: 0,
  _acc: 0, _failSafeDone: false,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    const p = w.byName('P101')
    this._acc += dt * 1000
    while (this._acc >= this.cycleMs) {
      this._acc -= this.cycleMs
      const r = w.byName(this.rtuName)
      if (r?.lastSent != null) { this.display = r.lastSent; this.displayAt = r.lastAt; this.flash = 1 }
    }
    const age = w.t - this.displayAt
    if (this.watchdog && this.quality === 'Good' && age > this.wdtTimeout) {
      this.quality = 'Bad (stale)'; this.qualityAt = w.t; this.flash = 1
    }
    if (this.display == null) return
    // logic bơm theo giá trị HIỂN THỊ (hysteresis lo/hi)
    if (!this.naive && this.quality !== 'Good') {
      if (!this._failSafeDone) { if (p) p.running = false; this._failSafeDone = true }   // fail-safe: cắt
      return
    }
    if (p) {
      const pct = this.display * 100
      if (pct < this.lo) p.running = true
      if (pct > this.hi) p.running = false
      // trong dải: giữ nguyên trạng thái (hysteresis)
    }
  },
})

// ── Cảm biến: có thể đứng im (chết) trong khi đường truyền vẫn sống ─────────
const levelSensor = ({ tankName = 'T101', stuckAt = null } = {}) => ({
  kind: 'levelSensor', id: uid(), name: 'LT101', tankName, stuckAt, value: 0, _frozen: null,
  step() {
    const w = this.world; if (!w) return
    if (this.stuckAt != null && w.t >= this.stuckAt) {
      if (this._frozen == null) this._frozen = this.value
      return                                   // cảm biến chết: value đứng im
    }
    this.value = w.byName(this.tankName).level
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.47 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({}))
  w.add(drainLine({ maxFlow: 0.5 }))
  w.add(spillMeter({}))
  w.add(levelSensor({ stuckAt: cfg.sensorStuckAt ?? null }))
  w.add(rtu({ frozenAt: cfg.frozenAt ?? null, sensorStuckAt: cfg.sensorStuckAt ?? null, heartbeat: cfg.heartbeat ?? 5 }))
  w.add(scada({ lo: cfg.lo ?? 40, hi: cfg.hi ?? 80, watchdog: cfg.watchdog ?? false, wdtTimeout: cfg.wdtTimeout ?? 3, naive: cfg.naive ?? true }))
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
    { id: 'LT101', type: 'sensor', gx: -3, gy: -0.5, label: 'LT101 level' },
    { id: 'RTU', type: 'plc', gx: -1, gy: -3, label: 'RTU · publish' },
    { id: 'SCADA', type: 'hmi', gx: 1.5, gy: -3, label: 'SCADA + watchdog' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'LT101', to: 'RTU', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'RTU', to: 'SCADA', kind: 'wire', packet: 'data', rate: .5, when: w => (w.byName('SCADA')?.flash ?? 0) > 0 },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 ? 'bad' : '' } },
  display: w => { const s = w.byName('SCADA'); return { k: 'frozen', v: s.display == null ? '—' : `${Math.round(s.display * 100)}%`, cls: (w.t - s.displayAt > 3) ? 'bad' : '' } },
  staleness: w => { const s = w.byName('SCADA'); return { k: 'staleness', v: `${(w.t - s.displayAt).toFixed(1)} s`, cls: (w.t - s.displayAt > 3) ? 'bad' : 'good' } },
  quality: w => { const s = w.byName('SCADA'); return { k: 'quality', v: s.quality, cls: s.quality !== 'Good' ? 'bad' : 'good' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? '' : 'good' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(0)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
}

export default {
  id: 'stale-watchdog',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Đường truyền chết: SCADA hiển thị giá trị cũ mãi — nhìn như thật', step: 2 },
    { text: 'Watchdog: tuổi dữ liệu quá timeout → tag Bad → fail-safe cắt bơm', step: 3 },
    { text: 'Cạm bẫy: heartbeat giữ tuổi dữ liệu tươi trong khi cảm biến đã chết', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Poll khỏe',
      title: 'Màn hình sống: giá trị hiển thị bám theo mức thật, tuổi dữ liệu dưới 1 giây',
      body: [
        'RTU quét cảm biến 10 lần/s, publish khi giá trị đổi quá 1% và gửi heartbeat mỗi 1 s; SCADA hỏi vòng 200 ms và điều khiển bơm qua hysteresis 40–80%. Màn hình luôn muộn thật <b>dưới 1 giây</b> — metric <b>Tuổi dữ liệu</b> không bao giờ vượt quá heartbeat.',
        'Bơm chạy từ đầu, mức leo <b>1.9%/s</b>, chạm biên trên 80% lúc <b>~18 s</b> rồi hysteresis tắt bơm — vòng điều khiển đóng ting hoạt động đúng trên dữ liệu tươi. Đây là trạng thái "bình thường" mà mọi kịch bản sau sẽ phá vỡ một cách im lặng.',
      ],
      callout: { kind: 'insight', text: '<b>Màn hình không hiển thị "bây giờ" — nó hiển thị bản copy cuối cùng</b>. Câu hỏi duy nhất đáng hỏi: bản copy đó tuổi bao nhiêu?' },
      world: stepWorld({ level: 0.47, demand: 25, hi: 80, heartbeat: 1 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.display(w), METRIC.staleness(w), METRIC.pump(w)],
    },
    {
      chapter: 'problem', short: 'Đường chết',
      title: 'Đường truyền chết lúc giây 10: màn hình đóng băng ở 65% — bơm chạy mãi',
      body: [
        'Cáp đứt lúc giây 10 (mức thật ~67%, màn hình 65%): RTU im lặng hoàn toàn. SCADA không hề biết — nó vẫn hiển thị <b>65%</b> mãi (metric <b>Giá trị hiển thị</b> đứng im), nằm "an toàn" trong dải 40–80% → hysteresis giữ bơm <b>ON</b>.',
        'Mức thật dâng tiếp <b>1.9%/s</b>: chạm nắp <b>~28 s</b>, rồi tràn — metric <b>Nước tràn</b> tới giây 60 khoảng <b>65 L</b>. Tuổi dữ liệu leo lên vô hạn nhưng không ai đo nó: <b>màn hình trông bình thường chính lúc nó sai hoàn toàn</b>.',
      ],
      callout: { kind: 'warn', text: '<b>Dữ liệu cũ không tự làm mình xám đi</b>. Không có cơ chế nào gắn chất lượng vào giá trị thì giá trị cuối cùng mãi trông như thật.' },
      world: stepWorld({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, frozenAt: 10, naive: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.display(w), METRIC.staleness(w), METRIC.pump(w), METRIC.spill(w)],
    },
    {
      chapter: 'solution', short: 'Watchdog',
      title: 'Watchdog 3 s: tuổi dữ liệu vượt ngưỡng → tag Bad → cắt bơm (fail-safe)',
      body: [
        'Cùng đường chết lúc 10 s — nhưng SCADA giờ đo <b>tuổi dữ liệu</b>: quá <b>3 s</b> không có tin mới, tag chuyển <b>Bad (stale)</b> (metric <b>Chất lượng</b>) và hành động fail-safe là <b>cắt bơm</b>. Điều đó xảy ra lúc <b>~12.8 s</b>, khi mức chỉ <b>~71%</b> — còn cách nắp 29 điểm.',
        'Mức ngừng dâng, rút chậm về dải — <b>Nước tràn = 0 L</b>. Sự cố từ "tràn 65 L" thành "một đường truyền chết cần sửa". Nguyên tắc: <b>giá trị không có timestamp thì không đáng tin; có timestamp thì phải có ai đó kiểm tra nó</b>.',
      ],
      callout: { kind: 'tip', text: '<b>Watchdog nằm ở nơi dùng dữ liệu, không phải nơi sinh ra</b>. RTU nghĩ mình đang gửi là một chuyện; SCADA có nhận được không mới là chuyện cần đo.' },
      world: stepWorld({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, frozenAt: 10, watchdog: true, wdtTimeout: 3, naive: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.staleness(w), METRIC.quality(w), METRIC.pump(w), METRIC.spill(w)],
    },
    {
      chapter: 'pitfall', short: 'Timeout quá dài',
      title: 'Cạm bẫy: watchdog 30 s — đúng ý tưởng, sai tham số: nắp ở 28 s, tag Bad lúc 40 s',
      body: [
        'Watchdog nhưng timeout <b>30 s</b>: tag chỉ chuyển Bad lúc <b>~40 s</b> — mức đã chạm nắp <b>~28 s</b> và tràn trước đó. Metric <b>Nước tràn</b> khoảng <b>23 L</b> lúc được cắt — không bằng 0, chỉ là ít hơn.',
        'Một watchdog mà timeout dài hơn "thời gian để gây hại" của quá trình (ở đây ~18 s từ mức đóng băng tới nắp) thì gần như <b>không có watchdog</b> — chỉ thêm chút chậm trễ trước thảm họa. Timeout phải tính từ động học quá trình: tốc độ xấu nhất × biên an toàn, không phải "cỡ 30 giây cho lành".',
      ],
      callout: { kind: 'warn', text: '<b>Timeout là thông số an toàn, không phải thông số mạng</b>. Hãy hỏi: nếu dữ liệu im lặng bao lâu thì quá trình vào vùng nguy hiểm? Đặt ngắn hơn con số đó.' },
      world: stepWorld({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, frozenAt: 10, watchdog: true, wdtTimeout: 30, naive: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.quality(w), METRIC.staleness(w), METRIC.pump(w), METRIC.spill(w)],
    },
    {
      chapter: 'pitfall', short: 'Cảm biến chết',
      title: 'Cạm bẫy cuối: heartbeat giữ "tuổi tươi" — watchdog đường truyền mù trước cảm biến chết',
      body: [
        'Đường truyền khỏe, RTU vẫn gửi heartbeat mỗi 1 s — nhưng <b>cảm biến mức chết đứng</b> lúc giây 10 ở ~67% (metric <b>Giá trị hiển thị</b> đóng băng). SCADA nhận tin đều đặn → tuổi dữ liệu luôn < 1 s → <b>watchdog 3 s không bao giờ reo</b>.',
        'Bơm ON mãi, mức chạm nắp <b>~28 s</b>, tràn <b>~65 L</b> — y hệt bài đường chết, nhưng lần này mọi kiểm tra truyền thông đều xanh. Bài học: <b>watchdog chứng minh đường ống sống, không chứng minh nước trong ống thật</b>. Cần thêm: quality từ phía nguồn (cảm biến tự chẩn đoán), kiểm tra hợp lý (plausibility — mức không thể tăng 30% trong 1 s), và so chéo hai cảm biến độc lập.',
      ],
      callout: { kind: 'insight', text: '<b>Tươi ≠ đúng</b>. Watchdog truyền thông bắt được đường đứt; giá trị đứng im giữa dòng chảy dữ liệu phải bắt bằng plausibility và chất lượng phía nguồn.' },
      world: stepWorld({ level: 0.47, demand: 25, hi: 80, heartbeat: 1, sensorStuckAt: 10, watchdog: true, wdtTimeout: 3, naive: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.display(w), METRIC.staleness(w), METRIC.quality(w), METRIC.pump(w), METRIC.spill(w)],
    },
  ],
  en: {
    goals: [
      'Dead link: SCADA keeps displaying the old value — it looks real',
      'Watchdog: data age past timeout → tag Bad → fail-safe cuts the pump',
      'Pitfall: heartbeat keeps data age fresh while the sensor is already dead',
    ],
    steps: [
      {
        short: 'Healthy polling',
        title: 'A live screen: displayed value tracks real level, data age under 1 second',
        body: [
          'The RTU scans the sensor 10 times/s, publishes when the value changes by more than 1% and sends a heartbeat every 1 s; SCADA polls every 200 ms and controls the pump via 40–80% hysteresis. The screen is always truly <b>under 1 second</b> behind — metric <b>Data age</b> never exceeds the heartbeat.',
          'The pump runs from the start, level rises <b>1.9%/s</b>, reaches the 80% upper bound at <b>~18 s</b>, and then hysteresis stops the pump — the closed loop works correctly on fresh data. This is the "normal" state that every scenario below will break silently.',
        ],
        callout: { text: '<b>The screen does not show "now" — it shows the latest copy</b>. The only question worth asking: how old is that copy?' },
      },
      {
        short: 'Dead link',
        title: 'Link dies at second 10: screen freezes at 65% — pump runs forever',
        body: [
          'The cable breaks at second 10 (real level ~67%, screen 65%): the RTU goes completely silent. SCADA has no idea — it keeps displaying <b>65%</b> forever (metric <b>Display value</b> frozen), sitting "safely" inside the 40–80% band → hysteresis keeps the pump <b>ON</b>.',
          'The real level keeps rising <b>1.9%/s</b>: hits the top at <b>~28 s</b>, then spills — metric <b>Spill</b> about <b>65 L</b> by second 60. Data age climbs to infinity but nobody measures it: <b>the screen looks normal at the exact moment it is completely wrong</b>.',
        ],
        callout: { text: '<b>Old data does not turn grey by itself</b>. Without a mechanism that attaches quality to the value, the last value looks real forever.' },
      },
      {
        short: 'Watchdog',
        title: 'Watchdog 3 s: data age exceeds threshold → tag Bad → pump cut (fail-safe)',
        body: [
          'Same dead link at 10 s — but SCADA now measures <b>data age</b>: more than <b>3 s</b> without a new message, the tag turns <b>Bad (stale)</b> (metric <b>Quality</b>) and the fail-safe action is to <b>cut the pump</b>. That happens at <b>~12.8 s</b>, when level is only <b>~71%</b> — still 29 points below the top.',
          'Level stops rising and slowly drains back into range — <b>Spill = 0 L</b>. The incident goes from "65 L spilled" to "a dead link that needs fixing". The principle: <b>a value without a timestamp is not trustworthy; with a timestamp, someone must check it</b>.',
        ],
        callout: { text: '<b>The watchdog belongs where data is used, not where it is produced</b>. The RTU thinking it is sending is one thing; whether SCADA receives it is what must be measured.' },
      },
      {
        short: 'Timeout too long',
        title: 'Pitfall: 30 s watchdog — right idea, wrong parameter: top at 28 s, tag Bad at 40 s',
        body: [
          'A watchdog but with a <b>30 s</b> timeout: the tag only turns Bad at <b>~40 s</b> — level hit the top at <b>~28 s</b> and spilled before that. Metric <b>Spill</b> is about <b>23 L</b> when the pump is finally cut — not zero, just less.',
          'A watchdog whose timeout is longer than the process\'s "time to harm" (here ~18 s from the frozen level to the top) is practically <b>no watchdog</b> — just a little extra delay before disaster. The timeout must come from process dynamics: worst-case rate × safety margin, not "30 seconds to be safe".',
        ],
        callout: { text: '<b>Timeout is a safety parameter, not a network parameter</b>. Ask: if data goes silent for how long, does the process enter the danger zone? Set it shorter than that number.' },
      },
      {
        short: 'Dead sensor',
        title: 'Final pitfall: heartbeat keeps "fresh age" — the link watchdog is blind to a dead sensor',
        body: [
          'The link is healthy, the RTU still sends a heartbeat every 1 s — but the <b>level sensor dies</b> at second 10 at ~67% (metric <b>Display value</b> freezes). SCADA receives messages regularly → data age always < 1 s → <b>the 3 s watchdog never fires</b>.',
          'The pump stays ON forever, level hits the top at <b>~28 s</b>, spills <b>~65 L</b> — exactly like the dead-link lesson, but this time every communication check is green. The lesson: <b>a watchdog proves the pipe is alive, not that the water in the pipe is real</b>. You also need: source-side quality (sensor self-diagnostics), plausibility checks (level cannot rise 30% in 1 s), and cross-checking two independent sensors.',
        ],
        callout: { text: '<b>Fresh ≠ correct</b>. A communication watchdog catches a broken link; a value frozen in the middle of a data stream must be caught by plausibility and source-side quality.' },
      },
    ],
  },
}
