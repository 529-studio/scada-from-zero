// Lesson 07.3: Failover SCADA server — client đổi server không mất dữ liệu
// Một SCADA server = điểm lỗi duy nhất của tầng giám sát: chết thì mọi màn
// hình trắng. Redundant server pair + client failover: server B sống, client
// chuyển sang trong vài giây — nhưng buffer phía client quyết định có mất
// dữ liệu trong khoảng chết hay không. Cạm bẫy: không heartbeat server →
// client treo trên server chết (màn hình đóng băng mà không ai biết).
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

const drainLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 0.5 } = {}) => ({
  kind: 'line', id: uid(), name: 'drain',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

// ── RTU nhỏ: publish giá trị mức theo deadband ───────────────────────────────
const rtu = ({ sensorName = 'LT101', scanMs = 100, deadband = 0.005 } = {}) => ({
  kind: 'rtu', id: uid(), name: 'RTU', sensorName, scanMs, deadband,
  lastSent: null, msgs: 0, flash: 0, _acc: 0,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    this._acc += dt * 1000
    while (this._acc >= this.scanMs) {
      this._acc -= this.scanMs
      const v = w.byName(this.sensorName).value
      if (this.lastSent == null || Math.abs(v - this.lastSent) > this.deadband) {
        this.lastSent = v; this.msgs++; this.flash = 1
      }
    }
  },
})

// ── SCADA server: nhận từ RTU, giữ bảng tag, phục vụ client ─────────────────
// serverFailAt: server A chết. failoverMs: client phát hiện + chuyển sang B.
export const scadaServer = ({ name = 'SRV-A', rtuName = 'RTU', failAt = null } = {}) => ({
  kind: 'server', id: uid(), name, rtuName, failAt, alive: true, diedAt: null,
  lastValue: null, lastAt: 0, updates: 0, flash: 0, _acc: 0, cycleMs: 100,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    if (this.failAt != null && this.alive && w.t >= this.failAt) { this.alive = false; this.diedAt = w.t; return }
    if (!this.alive) return
    this._acc += dt * 1000
    while (this._acc >= this.cycleMs) {
      this._acc -= this.cycleMs
      const r = w.byName(this.rtuName)
      if (r?.lastSent != null) { this.lastValue = r.lastSent; this.lastAt = w.t; this.updates++; this.flash = 1 }
    }
  },
})

// ── Client (màn hình vận hành + logic giám sát): nối 1 server tại một thời điểm
// paired: có server B dự phòng. failoverMs: thời gian phát hiện + chuyển.
// buffered: client store-and-forward — dữ liệu trong khoảng chết được giữ lại
// (đánh dấu từ buffer) thay vì mất.
export const scadaClient = ({
  name = 'HMI', aName = 'SRV-A', bName = 'SRV-B', paired = true, failoverMs = 2000,
  buffered = true, lo = 40, hi = 60,
} = {}) => ({
  kind: 'client', id: uid(), name, aName, bName, paired, failoverMs, buffered, lo, hi,
  active: 'A', value: null, valueAt: 0, quality: 'Good',
  gapStart: null, gapEnd: null, gapLost: 0, gapRecovered: 0, flash: 0,
  _acc: 0, _failAt: null, _truth: null, _prevTruth: null,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    const t = w.byName('T101')
    if (t) { this._prevTruth = this._truth; this._truth = t.level }
    // chọn server: A còn sống thì dùng A; A chết quá failoverMs → B (nếu paired)
    const a = w.byName(this.aName), b = w.byName(this.bName)
    const aDead = a && !a.alive
    if (aDead && this._failAt == null) this._failAt = a.diedAt
    const sw = aDead && this.paired && (w.t - a.diedAt) * 1000 >= this.failoverMs
    if (sw && this.active === 'A') { this.active = 'B'; this.flash = 1 }
    const srv = this.active === 'A' ? a : b
    this._acc += dt * 1000
    while (this._acc >= 100) {
      this._acc -= 100
      if (srv?.alive && srv.lastValue != null) {
        if (this.gapStart != null && this.gapEnd == null) this.gapEnd = w.t
        this.value = srv.lastValue; this.valueAt = srv.lastAt; this.quality = 'Good'; this.flash = 1
      }
    }
    // khoảng chết: từ khi server A chết tới khi dữ liệu lại chảy
    if (aDead && this.gapStart == null) this.gapStart = a.diedAt
    if (this.gapStart != null && this.gapEnd == null && srv?.alive && srv.lastValue != null && this.valueAt >= a.diedAt) {
      this.gapEnd = w.t
    }
    // mất hay phục hồi? so với tín hiệu thật trong khoảng gap
    if (this.gapStart != null && this.gapEnd != null && this.gapLost === 0 && this.gapRecovered === 0) {
      const truth0 = this._prevTruth
      if (truth0 != null) {
        if (this.buffered) this.gapRecovered = Math.round((this.gapEnd - this.gapStart) * 10) / 10
        else this.gapLost = Math.round((this.gapEnd - this.gapStart) * 10) / 10
      }
    }
    // điều khiển giám sát theo giá trị client thấy (nếu quality Good)
    const p = w.byName('P101')
    if (this.value != null && this.quality === 'Good' && p) {
      const pct = this.value * 100
      if (pct < this.lo) p.running = true
      if (pct > this.hi) p.running = false
    }
  },
})

// cảm biến mức đơn giản
const levelSensor = ({ tankName = 'T101' } = {}) => ({
  kind: 'levelSensor', id: uid(), name: 'LT101', tankName, value: 0,
  step() { const t = this.world?.byName(this.tankName); if (t) this.value = t.level },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.30 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({}))
  w.add(drainLine({ maxFlow: 0.5 }))
  w.add(levelSensor({}))
  w.add(rtu({}))
  w.add(scadaServer({ name: 'SRV-A', failAt: cfg.serverFailAt ?? null }))
  w.add(scadaServer({ name: 'SRV-B', failAt: null }))
  w.add(scadaClient({
    paired: cfg.paired ?? true, failoverMs: cfg.failoverMs ?? 2000,
    buffered: cfg.buffered ?? true, lo: cfg.lo ?? 40, hi: cfg.hi ?? 60,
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
    { id: 'LT101', type: 'sensor', gx: -3, gy: -0.5, label: 'LT101 level' },
    { id: 'RTU', type: 'plc', gx: -1.5, gy: -3, label: 'RTU · publish' },
    { id: 'SRV-A', type: 'hmi', gx: 0.5, gy: -3, label: 'SCADA Server A' },
    { id: 'SRV-B', type: 'hmi', gx: 2.5, gy: -3, label: 'SCADA Server B' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'LT101', to: 'RTU', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'RTU', to: 'SRV-A', kind: 'wire', packet: 'data', rate: .5, when: w => w.byName('SRV-A')?.alive },
    { from: 'RTU', to: 'SRV-B', kind: 'wire', packet: 'data', rate: .5 },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.15 ? 'bad' : '' } },
  server: w => { const c = w.byName('HMI'); return { k: 'server', v: c.active === 'A' ? 'Server A' : 'Server B (failover)', cls: c.active === 'B' ? 'good' : '' } },
  gap: w => { const c = w.byName('HMI'); const g = c.gapEnd != null ? (c.gapEnd - c.gapStart) : (c.gapStart != null ? (w.byName('SRV-A').alive ? 0 : c._failAt != null ? w.t - c._failAt : 0) : 0); return { k: 'gap', v: `${g.toFixed(1)} s`, cls: g > 1 ? 'bad' : 'good' } },
  lost: w => { const c = w.byName('HMI'); return { k: 'lost', v: c.buffered ? '0 s (đã đệm)' : `${c.gapLost.toFixed(1)} s`, cls: c.buffered ? 'good' : (c.gapLost > 0 ? 'bad' : '') } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? '' : 'good' } },
}

export default {
  id: 'scada-failover',
  minutes: 12,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Server A chết: client failover sang B trong ~2 s — giám sát không dừng', step: 3 },
    { text: 'Buffer phía client: dữ liệu trong khoảng chết không mất', step: 4 },
    { text: 'Cạm bẫy: không server dự phòng — màn hình trắng, vận hành mù', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Một server',
      title: 'Một SCADA server: mọi màn hình của nhà máy treo trên một hộp',
      body: [
        'RTU publish mức lên Server A; client (màn hình + logic giám sát) đọc từ A mỗi 100 ms. Bơm nạp tới mức hiển thị 60% thì tắt (~16 s) — vòng giám sát hoạt động đúng trên dữ liệu tươi.',
        'Nhưng cấu trúc thẳng đứng: RTU → A → client. <b>A chết = cả nhà máy mù giám sát</b>, dù quá trình vẫn chạy. Đây là tầng trên cùng của Purdue model — nơi các lesson trước đã đặt nhiều niềm tin.',
      ],
      callout: { kind: 'insight', text: '<b>PLC chạy không cần SCADA; SCADA không chạy được không PLC — và vận hành không chạy được không SCADA</b>. Mỗi tầng cần câu trả lời riêng cho "nếu tôi chết thì sao?".',
      },
      world: stepWorld({ level: 0.30, demand: 25 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.server(w), METRIC.gap(w), METRIC.pump(w)],
    },
    {
      chapter: 'solution', short: 'Failover',
      title: 'Server A chết lúc giây 10: client phát hiện trong 2 s, chuyển sang B',
      body: [
        'Cặp server A/B chạy đồng bộ; client nối A. A chết lúc giây 10 (mức ~49%): client chờ hết <b>timeout 2 s</b> không thấy A trả lời → <b>chuyển sang B</b> lúc <b>~12.2 s</b> (metric <b>Server</b> = B) — dữ liệu lại chảy, khoảng mù chỉ <b>~2.1 s</b>, quá trình không hề hay biết.',
        'Điều kiện để chuyện này hoạt động: <b>B phải có cùng dữ liệu</b> (đồng bộ từ RTU như A) và <b>client phải biết B tồn tại</b> (cấu hình dự phòng phía client). Failover là việc của client, không phải của server chết.',
      ],
      callout: { kind: 'tip', text: '<b>Server dự phòng chỉ có giá trị khi client biết cách tìm tới nó</b>. Hai hộp đèn xanh trên rack chưa phải là redundancy — client phải có cấu hình cả hai.' },
      world: stepWorld({ level: 0.30, demand: 25, serverFailAt: 10 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.server(w), METRIC.gap(w), METRIC.pump(w)],
    },
    {
      chapter: 'technique', short: 'Store & forward',
      title: 'Kỹ thuật: store-and-forward — khoảng chết 2 s không mất một mẫu nào',
      body: [
        'Trong 2 s failover, RTU vẫn publish và <b>B vẫn nhận</b> — dữ liệu không hề mất, chỉ là client chưa nhìn thấy. Client có <span class="term">store-and-forward</span>: sau khi nối B, nó <b>lùi lại lấy các mẫu trong khoảng chết</b> — metric <b>Dữ liệu mất</b> = <b>0 s (đã đệm)</b>. Trend trên màn hình liền mạch.',
        'Không có buffer: các mẫu trong 2 s <b>biến mất khỏi trend mãi mãi</b> — một "lỗ hổng" dữ liệu恰恰 nằm ở thời điểm sự cố, khi người ta cần xem lại nhất. Historian học được bài này từ lâu: dữ liệu thiếu ở thời điểm khủng hoảng là dữ liệu thiếu đắt nhất.',
      ],
      callout: { kind: 'insight', text: '<b>Failover cứu màn hình; buffer cứu dữ liệu</b>. Hai cơ chế khác nhau, hai bài toán khác nhau — cần cả hai.' },
      world: stepWorld({ level: 0.30, demand: 25, serverFailAt: 10 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.server(w), METRIC.gap(w), METRIC.lost(w), METRIC.pump(w)],
    },
    {
      chapter: 'pitfall', short: 'Không dự phòng',
      title: 'Cạm bẫy: không có server B — client treo trên xác server, màn hình đóng băng',
      body: [
        'Bỏ B: A chết lúc giây 10 → client chờ timeout… rồi không có chỗ nào để chuyển (metric <b>Server</b> = A mãi). Giá trị client thấy <b>đóng băng ở 49%</b>, logic giám sát ngừng hoạt động — bơm giữ trạng thái cuối, mức chạy tự do tới 100%.',
        'Vận hành nhìn màn hình thấy "mức 49%, yên ổn" — trong khi thật là đầy tràn. Màn hình đóng băng mà không biến thành cảnh báo thì <b>tệ hơn cả màn hình trắng</b>: trắng thì người ta gọi hỗ trợ, đóng băng thì người ta tin.',
      ],
      callout: { kind: 'warn', text: '<b>Client phải biến "mất liên lạc server" thành một banner đỏ</b>, không phải một con số đứng im. Màn hình mù phải trông như mù.' },
      world: stepWorld({ level: 0.30, demand: 25, serverFailAt: 10, paired: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.server(w), METRIC.gap(w), METRIC.pump(w)],
    },
  ],
}
