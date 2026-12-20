// Lesson 04.4: MQTT & cloud SCADA — publish/subscribe qua broker
// Edge đẩy telemetry lên topic, broker route theo wildcard tới cloud dashboard.
// WAN có độ trễ ~800 ms vòng và có lúc mất: điều khiển đặt trong cloud sẽ mù/
// chậm; vòng điều khiển cục bộ ở PLC thì không. QoS 0 mất tin trên link chập
// chờn, QoS 1 gửi lại tới khi tới nơi; store-and-forward đệm qua outage.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, resetIds, uid } from '../../engine/sim.js'

const drainLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 2 } = {}) => ({
  kind: 'line', id: uid(), name: 'drain',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

const pumpLine = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'line', id: uid(), name: 'supply',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && p.running) t.inflow += p.flow()
  },
})

const spillMeter = ({ tankName = 'T101', pumpName = 'P101', valveName = 'V102', maxFlow = 2 } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName), v = w.byName(valveName)
    if (t && p && t.level >= 0.999) {
      const net = p.flow() - (v ? v.flow(maxFlow) : 0)
      if (net > 0) this.spilled += net * dt
    }
  },
})

const dryMeter = ({ tankName = 'T101' } = {}) => ({
  kind: 'dryMeter', id: uid(), name: 'DRY', dry: 0,
  step(dt) {
    const t = this.world?.byName(tankName)
    if (t && t.level <= 0.001) this.dry += dt
  },
})

// ── MQTT topic filter: '+' một tầng, '#' phần còn lại ───────────────────────
export const matchTopic = (filter, topic) => {
  const f = filter.split('/'), t = topic.split('/')
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true
    if (f[i] === '+') { if (t[i] == null) return false; continue }
    if (f[i] !== t[i]) return false
  }
  return f.length === t.length
}

export const mqttBroker = ({ name = 'BROKER' } = {}) => ({
  kind: 'mqttBroker', id: uid(), name, subs: [], routed: 0, flash: 0,
  step(dt) { this.flash = Math.max(0, this.flash - dt * 6) },
  subscribe(client, filter) { this.subs.push({ client, filter }) },
  publish(msg) {
    this.routed++; this.flash = 1
    for (const s of this.subs) if (matchTopic(s.filter, msg.topic)) s.client.receive(msg)
  },
})

// ── Cloud dashboard subscriber (nhận telemetry đã qua WAN) ───────────────────
export const cloudDashboard = ({
  name = 'CLOUD', brokerName = 'BROKER', filter = 'plant/line1/#', rttMs = 800,
  pumpName = 'P101', control = null, stopAt = null, script = [],
} = {}) => ({
  kind: 'cloudDashboard', id: uid(), name, brokerName, filter, rttMs, pumpName,
  control, stopAt, script: [...script].sort((a, b) => a.at - b.at),
  lastLevel: null, lastAt: 0, msgs: 0, perTopic: {}, flash: 0,
  desired: null, stopSent: false, cmdsSent: 0, cmdDropped: 0, pendingCmds: [],
  _i: 0, _dec: 0,
  receive(msg) {
    if (msg.kind === 'telemetry') { this.lastLevel = msg.payload; this.lastAt = this.world.t }
    this.msgs++; this.flash = 1
    const pt = this.perTopic[msg.topic] ?? (this.perTopic[msg.topic] = { msgs: 0 })
    pt.msgs++
  },
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    while (this._i < this.script.length && w.t >= this.script[this._i].at - 1e-9) {
      const a = this.script[this._i++]
      if (a.op === 'pump') { this.cmdsSent++; this.pendingCmds.push({ state: !!a.value, at: w.t + this.rttMs / 2000 }) }
    }
    // Vòng điều khiển đặt hẳn trên cloud (mù khi mất WAN, trễ 1 vòng RTT)
    if (this.control) {
      const { lo, hi, linkUp, decisionMs = 200 } = this.control
      this._dec += dt * 1000
      while (this._dec >= decisionMs) {
        this._dec -= decisionMs
        const p = w.byName(this.pumpName)
        if (this.lastLevel == null || !p) continue
        let want = this.desired == null ? p.running : this.desired
        if (this.lastLevel < lo) want = true
        else if (this.lastLevel > hi) want = false
        if (want !== this.desired) {
          this.desired = want; this.cmdsSent++
          this.pendingCmds.push({ state: want, at: w.t + this.rttMs / 2000 })
        }
      }
    }
    // Ngưỡng dừng khẩn trên cloud (bước pitfall): chỉ thấy mức trễ 0,4 s, lệnh tới trễ thêm 0,4 s
    if (this.stopAt != null && !this.stopSent && this.lastLevel != null && this.lastLevel >= this.stopAt) {
      this.stopSent = true; this.cmdsSent++
      this.pendingCmds.push({ state: false, at: w.t + this.rttMs / 2000 })
    }
    while (this.pendingCmds.length && w.t >= this.pendingCmds[0].at - 1e-9) {
      const c = this.pendingCmds.shift()
      if (this.control?.linkUp && !this.control.linkUp(w.t)) { this.cmdDropped++; continue }
      const p = w.byName(this.pumpName)
      if (p) p.running = c.state
    }
  },
})

// ── Edge gateway: publish telemetry, QoS0/QoS1, store-and-forward khi mất WAN ─
export const edgeGateway = ({
  name = 'EDGE', brokerName = 'BROKER', tankName = 'T101',
  topic = 'plant/line1/tank101/level', qos = 0, publishMs = 1000,
  latencyMs = 400, lossRate = 0, outage = null, bufferCap = 0, dualQos = false,
} = {}) => ({
  kind: 'edgeGateway', id: uid(), name, brokerName, tankName, topic, qos, publishMs,
  latencyMs, lossRate, outage, bufferCap, dualQos,
  seq: 0, lost: 0, retries: 0, bufMax: 0, replayed: 0,
  buffer: [], inflight: [], flash: 0, _pub: 0,
  linkUp(t) { return !(this.outage && t >= this.outage[0] && t < this.outage[1]) },
  // mất gói tất định: 30% khi lossRate=0.3; attempt 0 rơi, attempt 1 (dịch 7) không rơi
  isLoss(seq, attempt) {
    if (!this.lossRate) return false
    const r = (((seq + attempt * 7) % 10) + 10) % 10
    return r < Math.round(this.lossRate * 10)
  },
  _send(topic, level, seq, at) {
    this.inflight.push({ topic, kind: 'telemetry', payload: level, seq, at })
  },
  _publish(w) {
    const t = w.byName(this.tankName); if (!t) return
    const level = t.level
    this.seq++
    const seq = this.seq, now = w.t, lat = this.latencyMs / 1000
    if (this.dualQos) {
      if (this.isLoss(seq, 0)) this.lost++
      else this._send(`${this.topic}/q0`, level, seq, now + lat)
      let attempt = 0
      while (this.isLoss(seq, attempt)) { this.retries++; attempt++ }
      this._send(`${this.topic}/q1`, level, seq, now + (attempt + 1) * lat)
      return
    }
    if (!this.linkUp(now)) {
      if (this.bufferCap > 0 && this.buffer.length < this.bufferCap) {
        this.buffer.push({ level, seq })
        this.bufMax = Math.max(this.bufMax, this.buffer.length)
      } else this.lost++
      return
    }
    let attempt = 0
    if (this.qos === 0) {
      if (this.isLoss(seq, 0)) this.lost++
      else this._send(this.topic, level, seq, now + lat)
    } else {
      while (this.isLoss(seq, attempt)) { this.retries++; attempt++ }
      this._send(this.topic, level, seq, now + (attempt + 1) * lat)
    }
  },
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    for (let i = this.inflight.length - 1; i >= 0; i--) {
      const m = this.inflight[i]
      if (w.t >= m.at - 1e-9) {
        this.inflight.splice(i, 1)
        const b = w.byName(this.brokerName)
        if (b) b.publish(m)
      }
    }
    if (this.buffer.length && this.linkUp(w.t)) {
      const b = w.byName(this.brokerName)
      for (const item of this.buffer) b.publish({ topic: this.topic, kind: 'telemetry', payload: item.level, seq: item.seq })
      this.replayed += this.buffer.length
      this.buffer = []
    }
    this._pub += dt * 1000
    while (this._pub >= this.publishMs) {
      this._pub -= this.publishMs
      this._publish(w)
    }
  },
})

// ── PLC cục bộ: hysteresis 30–70%, không phụ thuộc WAN ─────────────────────
export const localPlc = ({ name = 'PLC1', tankName = 'T101', pumpName = 'P101', lo = 0.30, hi = 0.70, scanMs = 100 } = {}) => ({
  kind: 'localPlc', id: uid(), name, tankName, pumpName, lo, hi, scanMs, scans: 0, flash: 0, _acc: 0,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    this._acc += dt * 1000
    while (this._acc >= this.scanMs) {
      this._acc -= this.scanMs
      this.scans++
      const t = w.byName(this.tankName), p = w.byName(this.pumpName)
      if (!t || !p) continue
      if (t.level < this.lo) { p.running = true; this.flash = 1 }
      if (t.level > this.hi) { p.running = false; this.flash = 1 }
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.60 }))
  w.add(valve({ name: 'V102', open: cfg.valveOpen ?? 100 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMaxFlow ?? 6, running: cfg.pumpRunning ?? true }))
  w.add(drainLine({ maxFlow: cfg.valveMaxFlow ?? 2 }))
  w.add(pumpLine({}))
  w.add(spillMeter({ maxFlow: cfg.valveMaxFlow ?? 2 }))
  w.add(dryMeter({}))
  w.add(mqttBroker({ name: 'BROKER' }))
  const ec = cfg.edge ?? {}
  const edge = w.add(edgeGateway({
    name: 'EDGE', brokerName: 'BROKER', tankName: 'T101',
    topic: ec.topic ?? 'plant/line1/tank101/level',
    qos: ec.qos ?? 0, publishMs: ec.publishMs ?? 1000, latencyMs: ec.latencyMs ?? 400,
    lossRate: ec.lossRate ?? 0, outage: ec.outage ?? null,
    bufferCap: ec.bufferCap ?? 0, dualQos: ec.dualQos ?? false,
  }))
  if (ec.second) {
    w.add(edgeGateway({
      name: 'EDGE2', brokerName: 'BROKER', tankName: 'T101',
      topic: ec.second.topic, qos: 0, publishMs: 1000, latencyMs: 400,
      outage: ec.outage ?? null, bufferCap: 0,
    }))
  }
  const cc = cfg.cloud ?? {}
  const cloud = w.add(cloudDashboard({
    name: 'CLOUD', brokerName: 'BROKER', filter: cc.filter ?? 'plant/line1/#',
    rttMs: cc.rttMs ?? 800, pumpName: 'P101',
    control: cfg.cloudControl ? { lo: 0.30, hi: 0.70, linkUp: t => edge.linkUp(t) } : null,
    stopAt: cc.stopAt ?? null, script: cc.script ?? [],
  }))
  w.byName('BROKER').subscribe(cloud, cloud.filter)
  if (cfg.local) {
    w.add(localPlc({ name: 'PLC1', tankName: 'T101', pumpName: 'P101', lo: cfg.local.lo ?? 0.30, hi: cfg.local.hi ?? 0.70 }))
  }
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = w => {
  const has = n => !!w.byName(n)
  const entities = [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 drain' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101' },
    ...(has('PLC1') ? [{ id: 'PLC1', type: 'plc', gx: -6.5, gy: -3, label: 'Local PLC' }] : []),
    ...(has('EDGE2') ? [{ id: 'EDGE2', type: 'plc', gx: 3.5, gy: -4, label: 'Edge (no buffer)' }] : []),
    { id: 'EDGE', type: 'plc', gx: 0, gy: -3, label: 'Edge gateway' },
    { id: 'BROKER', type: 'plc', gx: 3.5, gy: -1, label: 'MQTT broker' },
    { id: 'CLOUD', type: 'hmi', gx: 6.5, gy: -3, label: 'Cloud SCADA' },
  ].filter(e => has(e.id))
  const links = [
    { from: 'P101', to: 'T101', kind: 'pipe', when: ww => !!ww.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: ww => (ww.byName('V102')?.open ?? 0) > 1 },
    { from: 'EDGE', to: 'BROKER', kind: 'wire', packet: 'data', when: ww => (ww.byName('EDGE')?.flash ?? 0) > 0 },
    { from: 'BROKER', to: 'CLOUD', kind: 'wire', packet: 'data', when: ww => (ww.byName('BROKER')?.flash ?? 0) > 0 },
  ]
  if (has('PLC1')) links.push({ from: 'PLC1', to: 'P101', kind: 'wire', packet: 'data', when: ww => (ww.byName('PLC1')?.flash ?? 0) > 0 })
  if (has('EDGE2')) links.push({ from: 'EDGE2', to: 'BROKER', kind: 'wire', packet: 'data', when: ww => (ww.byName('EDGE2')?.flash ?? 0) > 0 })
  return { entities, links }
}

const perSec = (n, t) => t > 0 ? (n / t).toFixed(1) : '0.0'
const pctOf = (a, b) => b > 0 ? `${Math.round((a / b) * 100)}%` : '—'
const cloudRatio = (w, topic) => {
  const c = w.byName('CLOUD'), e = w.byName('EDGE')
  const got = c.perTopic[topic]?.msgs ?? 0
  return pctOf(got, e.seq)
}
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.05 ? 'bad' : '' } },
  msgs: w => { const c = w.byName('CLOUD'); return { k: 'msgs', v: perSec(c.msgs, w.t) } },
  cloudage: w => { const c = w.byName('CLOUD'); const age = c.lastAt ? w.t - c.lastAt : Infinity; return { k: 'cloudage', v: Number.isFinite(age) ? `${age.toFixed(1)} s` : '—', cls: age > 5 ? 'bad' : '' } },
  rtt: w => { const c = w.byName('CLOUD'); return { k: 'rtt', v: `${c.rttMs} ms` } },
  dry: w => { const m = w.byName('DRY'); return { k: 'dry', v: `${m.dry.toFixed(1)} s`, cls: m.dry > 0.5 ? 'bad' : '' } },
  spill: w => { const m = w.byName('SPILL'); return { k: 'spill', v: `${m.spilled.toFixed(0)} L`, cls: m.spilled > 0.5 ? 'bad' : '' } },
  pumpcmd: w => ({ k: 'pumpcmd', v: w.byName('P101').running ? 'ON' : 'OFF', cls: w.byName('P101').running ? 'good' : '' }),
  delivery0: w => ({ k: 'delivery0', v: cloudRatio(w, 'plant/line1/tank101/level/q0'), cls: Number(cloudRatio(w, 'plant/line1/tank101/level/q0').replace('%', '')) < 100 ? 'bad' : 'good' }),
  delivery1: w => ({ k: 'delivery1', v: cloudRatio(w, 'plant/line1/tank101/level/q1'), cls: 'good' }),
  lost: w => { const e = w.byName('EDGE'); return { k: 'lost', v: `${e.lost}`, cls: e.lost > 0 ? 'bad' : '' } },
  retries: w => { const e = w.byName('EDGE'); return { k: 'retries', v: `${e.retries}` } },
  backlog: w => { const e = w.byName('EDGE'); return { k: 'backlog', v: `${e.buffer.length}`, cls: e.buffer.length > 0 ? 'bad' : 'good' } },
  deliveryBuf: w => ({ k: 'deliveryBuf', v: cloudRatio(w, 'plant/line1/tank101/level/sf'), cls: 'good' }),
  deliveryNaive: w => ({ k: 'deliveryNaive', v: cloudRatio(w, 'plant/line1/tank101/level/naive'), cls: 'bad' }),
}

export default {
  id: 'mqtt-cloud',
  minutes: 12,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'MQTT: edge publish telemetry lên topic, broker route theo wildcard tới cloud dashboard', step: 1 },
    { text: 'WAN trễ ~800 ms và có lúc mất: cloud-only mù → bình cạn; vòng điều khiển phải nằm ở PLC cục bộ', step: 3 },
    { text: 'QoS 1 gửi lại khi mất gói; store-and-forward đệm qua outage; đừng đặt interlock trong đường lệnh cloud', step: 6 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Topic & broker',
      title: 'Publish/subscribe: telemetry đi qua broker tới cloud dashboard',
      body: [
        'Edge gateway ở nhà máy <b>publish</b> mỗi giây một bản tin lên topic <code>plant/line1/tank101/level</code> — payload là mức bình đo thật. Nó không biết ai đang nghe. <b>Broker</b> nhận rồi <b>route</b> cho mọi client đã subscribe hợp lệ: cloud dashboard subscribe wildcard <code>plant/line1/#</code> nên nhận mọi topic con của line 1.',
        'Metric <b>Tin nhắn/s</b> ~1,0 cho thấy cloud nhận telemetry đều mỗi giây, <b>Tuổi dữ liệu cloud</b> dao động quanh 0,6 s (1 s chu kỳ publish + 0,4 s một chiều WAN). Dưới đáy, PLC cục bộ vẫn tự giữ bình trong dải 30–70% — cloud chỉ đang <i>quan sát</i>, chưa điều khiển gì.',
      ],
      callout: { kind: 'insight', text: '<b>MQTT tách người gửi khỏi người nhận</b> bằng topic + broker. Thêm dashboard mới chỉ cần subscribe — edge không phải sửa code, không phải biết có bao nhiêu người nghe.' },
      world: stepWorld({ level: 0.60, local: {}, edge: { qos: 0 } }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.msgs(w), METRIC.cloudage(w), METRIC.pumpcmd(w)],
    },
    {
      chapter: 'problem', short: 'Mất WAN, cloud cầm lái',
      title: 'Đặt vòng điều khiển trên cloud: mất WAN 30 giây — bình cạn',
      body: [
        'Thử cho cloud <b>cầm lái</b>: bỏ PLC cục bộ, cloud nhận mức qua WAN rồi gửi lệnh bật/tắt bơm ngược xuống (vòng RTT <b>800 ms</b>). Lúc bình thường vẫn chạy được — chỉ hơi vọt quá ngưỡng vì lệnh tới trễ.',
        'Rồi WAN mất từ giây 20 tới giây 50: cloud không nhận được telemetry nên <b>mù</b> — metric <b>Tuổi dữ liệu cloud</b> leo tới ~31 s. Bơm đang tắt lúc mất mạng thì không có lệnh nào bật lại; mức rơi từ ~43% (lúc mất mạng) xuống 0% quanh giây 42 và <b>cạn khô 9,3 giây</b> cho tới khi WAN về lúc giây 50, telemetry tới cloud, lệnh bật bơm mới xuống tới nơi (trễ thêm 0,8 s). Tới giây 60 bình mới hồi lại ~36%.',
      ],
      callout: { kind: 'warn', text: '<b>WAN không phải đường điều khiển</b>. Lệnh an toàn/vận hành đặt sau cloud = thêm 800 ms + rủi ro mất mạng. Cloud để giám sát, lưu trữ, phân tích — không nằm trong vòng điều khiển nhanh.' },
      world: stepWorld({ level: 0.60, cloudControl: true, edge: { qos: 0, outage: [20, 50] } }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.dry(w), METRIC.cloudage(w), METRIC.rtt(w), METRIC.pumpcmd(w)],
    },
    {
      chapter: 'solution', short: 'PLC cục bộ giữ nhịp',
      title: 'Cùng cú mất WAN đó, PLC cục bộ vẫn giữ bình trong dải 30–70%',
      body: [
        'Trả vòng điều khiển về <b>PLC cục bộ</b> (hysteresis 30–70%, quét 100 ms). Cloud chỉ còn subscribe để xem. Cũng mất WAN từ giây 20 tới giây 50: cloud vẫn mù — <b>Tuổi dữ liệu cloud</b> leo tới ~30 s — nhưng PLC không hề biết WAN mất.',
        'Bơm vẫn đóng/ngắt đúng lúc: mức chỉ chạy trong dải <b>30–70%</b>, <b>Thời gian cạn</b> = 0 s, không tràn. WAN trở lại lúc giây 50, telemetry ùa về, cloud thấy lại bình thường. Bài học: <b>điều khiển tại chỗ, quan sát từ xa</b>.',
      ],
      callout: { kind: 'tip', text: '<b>Local first</b>: PLC quyết định trong mili-giây, cloud chỉ đọc. Mọi lệnh ghi từ cloud phải đi qua lớp kiểm tra của PLC/edge (interlock, limit, rate limit) — cloud không bao giờ được là đường duy nhất.' },
      world: stepWorld({ level: 0.60, local: {}, edge: { qos: 0, outage: [20, 50] } }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.dry(w), METRIC.spill(w), METRIC.cloudage(w), METRIC.pumpcmd(w)],
    },
    {
      chapter: 'technique', short: 'QoS 0 vs QoS 1',
      title: 'Link chập chờn 30%: QoS 0 mất 18/60 tin, QoS 1 gửi lại và tới đủ',
      body: [
        'Edge phát telemetry 1 tin/s trên link mất gói 30%: mỗi tin gửi hai đường — một đường <b>QoS 0</b> (bắn một lần, không báo nhận) và một đường <b>QoS 1</b> (chờ ack, không có ack thì gửi lại).',
        'Sau 60 giây: đường QoS 0 giao <b>42/60 = 70%</b> — mất đúng <b>18 tin</b>, dashboard cloud có lỗ hổng. Đường QoS 1 giao <b>59/60 ≈ 98%</b> (tin cuối vẫn đang trên đường) nhờ <b>gửi lại 18 lần</b>; đổi lại, tin nào mất gói cũng tới muộn thêm ~0,4 s. QoS 1 = tới-ít-nhất-một-lần (có thể trùng nếu ack mất), QoS 0 = tới-nhiều-nhất-một-lần.',
      ],
      callout: { kind: 'tip', text: '<b>Chọn QoS theo giá trị dữ liệu</b>: cảm biến nhiệt môi trường 1 s/lần có thể QoS 0; telemetry mức bình/báo động dùng QoS 1 (và subscriber chịu được bản tin trùng).' },
      world: stepWorld({ level: 0.60, local: {}, edge: { dualQos: true, lossRate: 0.3 } }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.delivery0(w), METRIC.delivery1(w), METRIC.lost(w), METRIC.retries(w)],
    },
    {
      chapter: 'technique', short: 'Store-and-forward',
      title: 'Outage 20 giây: edge đệm 20 tin rồi phát lại — không mất điểm nào',
      body: [
        'Mất WAN từ giây 15 tới giây 35. Edge <b>không có bộ đệm</b> (EDGE2) bỏ luôn <b>19</b> bản tin phát trong lúc mất mạng: tới giây 60 chỉ <b>41/60 = 67%</b> tới cloud. Edge <b>có store-and-forward</b> (EDGE) xếp 19 bản tin vào hàng đợi — metric <b>Hàng đợi edge</b> leo lên 19 — rồi lúc WAN trở lại (giây 35) phát bù ngay toàn bộ.',
        'Kết quả: edge có đệm giao đủ <b>60/60 tin đã lưu</b> (98% tính tới giây 60 — tin cuối vẫn trên đường), <b>không mất tin nào</b>, chỉ trễ pha ~20 giây. Đổi lại hàng đợi cần giới hạn dung lượng và chính sách khi đầy: chấp nhận mất mẫu cũ nhất hay mất mẫu mới.',
      ],
      callout: { kind: 'insight', text: '<b>Store-and-forward mua tính đầy đủ bằng độ trễ</b>. Hợp với telemetry, không hợp với lệnh điều khiển thời gian thực — lệnh cũ phát bù sau 20 giây thường đã vô nghĩa.' },
      world: stepWorld({
        level: 0.60, local: {},
        edge: { qos: 1, outage: [15, 35], bufferCap: 500, topic: 'plant/line1/tank101/level/sf', second: { topic: 'plant/line1/tank101/level/naive' } },
      }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.backlog(w), METRIC.deliveryBuf(w), METRIC.deliveryNaive(w), METRIC.lost(w)],
    },
    {
      chapter: 'pitfall', short: 'Cloud trong đường an toàn',
      title: 'Cạm bẫy: để cloud canh tràn — lệnh dừng tới trễ, bình tràn ~8 L',
      body: [
        'Có người nối ngưỡng dừng bơm vào cloud: cloud nhận mức telemetry mỗi 100 ms nhưng qua WAN một chiều 0,4 s, rồi gửi lệnh dừng ngược xuống mất thêm 0,4 s — vòng <b>800 ms</b>. Bơm 22 L/s trừ van xả 2 L/s → mức dâng <b>20%/s</b>.',
        'Bơm bật lúc ~1,4 s (lệnh bật từ cloud cũng tới trễ). Mức thật vượt 90% lúc <b>3,7 s</b> nhưng cloud chỉ thấy 90% lúc ~4,1 s (dữ liệu đã cũ 0,4 s); lệnh dừng tới bơm lúc <b>4,5 s</b> — khi mức thật đã chạm trần 100% từ 4,2 s. Trong ~0,3 s tràn, <b>~8 L</b> nước đổ ra ngoài. Một interlock cứng/PLC cục bộ ngắt tại 90% sẽ cắt tại đúng 3,7 s — trong vòng một quét 100 ms.',
      ],
      callout: { kind: 'warn', text: '<b>Không đặt an toàn sau WAN</b>. Interlock tràn phải nằm ở PLC cục bộ hoặc mạch cứng độc lập — nơi độ trễ là mili-giây và không phụ thuộc mạng/cloud.' },
      world: stepWorld({
        level: 0.50, pumpMaxFlow: 22, valveMaxFlow: 2, pumpRunning: false,
        edge: { publishMs: 100, latencyMs: 400 },
        cloud: { rttMs: 800, stopAt: 0.90, script: [{ at: 1, op: 'pump', value: true }] },
      }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.spill(w), METRIC.rtt(w), METRIC.cloudage(w), METRIC.pumpcmd(w)],
    },
  ],
  en: {
    goals: [
      'MQTT: the edge publishes telemetry to a topic, and the broker routes it by wildcard to the cloud dashboard',
      'WAN latency is ~800 ms and the link sometimes drops: cloud-only control is blind → tank runs dry; the control loop must live in the local PLC',
      'QoS 1 retransmits on packet loss; store-and-forward buffers through an outage; never put an interlock on the cloud command path',
    ],
    steps: [
      {
        short: 'Topic & broker',
        title: 'Publish/subscribe: telemetry travels through the broker to the cloud dashboard',
        body: [
          'The plant <b>edge gateway</b> <b>publishes</b> one message per second to topic <code>plant/line1/tank101/level</code> — the payload is the real measured tank level. It does not know who is listening. The <b>broker</b> receives the message and <b>routes</b> it to every valid subscribed client: the cloud dashboard subscribes to the wildcard <code>plant/line1/#</code>, so it receives every child topic of line 1.',
          'The <b>Messages/s</b> metric at ~1.0 shows the cloud receives telemetry every second; <b>Cloud data age</b> hovers around 0.6 s (1 s publish period + 0.4 s one-way WAN). At the bottom, the local PLC still keeps the tank in the 30–70% range by itself — the cloud is only <i>observing</i> and not controlling anything yet.',
        ],
        callout: { text: '<b>MQTT decouples sender from receiver</b> through topics + broker. Adding a new dashboard only needs a subscription — the edge does not change code and does not need to know how many listeners there are.' },
      },
      {
        short: 'WAN loss, cloud takes the wheel',
        title: 'Putting the control loop on the cloud: 30 s WAN outage — the tank runs dry',
        body: [
          'Let\'s try letting the cloud <b>take the wheel</b>: remove the local PLC, and the cloud receives the level over the WAN and sends pump on/off commands back down (an <b>800 ms</b> RTT loop). It still works under normal conditions — just slightly overshooting the limit because commands arrive late.',
          'Then the WAN goes down from second 20 to second 50: the cloud stops receiving telemetry, so it goes <b>blind</b> — the <b>Cloud data age</b> metric climbs to ~31 s. If the pump was off when the link dropped, no command turns it back on; the level falls from ~43% (at the outage start) to 0% around second 42 and the tank stays <b>dry for 9.3 seconds</b> until the WAN returns at second 50, telemetry reaches the cloud, and the pump-on command finally arrives (another 0.8 s delay). By second 60 the tank has only recovered to ~36%.',
        ],
        callout: { text: '<b>The WAN is not a control path</b>. Putting safety or operating commands behind the cloud adds 800 ms and the risk of link loss. The cloud is for monitoring, storage and analytics — not for the fast control loop.' },
      },
      {
        short: 'Local PLC keeps pace',
        title: 'Same WAN outage, but the local PLC keeps the tank in the 30–70% range',
        body: [
          'Move the control loop back to the <b>local PLC</b> (hysteresis 30–70%, 100 ms scan). The cloud now only subscribes to watch. Same WAN outage from second 20 to second 50: the cloud is still blind — <b>Cloud data age</b> climbs to ~30 s — but the PLC has no idea the WAN is down.',
          'The pump still switches on/off at the right times: the level stays within <b>30–70%</b>, <b>Time dry</b> = 0 s, and nothing spills. The WAN comes back at second 50, telemetry floods in, and the cloud sees normal operation again. Lesson: <b>control locally, observe remotely</b>.',
        ],
        callout: { text: '<b>Local first</b>: the PLC decides in milliseconds, while the cloud only reads. Any write command from the cloud must pass through a validation layer in the PLC/edge (interlock, limit, rate limit) — the cloud must never be the only path.' },
      },
      {
        short: 'QoS 0 vs QoS 1',
        title: 'Flaky link 30% loss: QoS 0 loses 18/60 messages, QoS 1 retransmits and delivers all',
        body: [
          'The edge publishes telemetry at 1 msg/s over a link with 30% packet loss: each message goes down two paths — one <b>QoS 0</b> path (fire once, no acknowledgement) and one <b>QoS 1</b> path (wait for ack, retransmit if no ack arrives).',
          'After 60 seconds: the QoS 0 path delivered <b>42/60 = 70%</b> — exactly <b>18 messages</b> lost, leaving gaps in the cloud dashboard. The QoS 1 path delivered <b>59/60 ≈ 98%</b> (the last message is still in flight) thanks to <b>18 retransmits</b>; in exchange, any message that was lost arrives ~0.4 s later. QoS 1 = at-least-once (duplicates possible if an ack is lost), QoS 0 = at-most-once.',
        ],
        callout: { text: '<b>Choose QoS by data value</b>: an ambient temperature sensor sending once per second can use QoS 0; tank level telemetry and alarms should use QoS 1 (and subscribers must tolerate duplicate messages).' },
      },
      {
        short: 'Store-and-forward',
        title: '20 s outage: the edge buffers 20 messages and replays them — zero points lost',
        body: [
          'WAN down from second 15 to second 35. The edge <b>without a buffer</b> (EDGE2) simply drops the <b>19</b> messages published during the outage: by second 60 only <b>41/60 = 67%</b> reach the cloud. The edge <b>with store-and-forward</b> (EDGE) queues 19 messages — the <b>Edge queue</b> metric climbs to 19 — and replays the whole backlog as soon as the WAN returns (second 35).',
          'Result: the buffered edge delivers all <b>60/60 stored messages</b> (98% counted through second 60 — the last message is still in flight), with <b>no messages lost</b>, just delayed by ~20 seconds. The trade-off: the queue needs a capacity limit and a policy when full — drop the oldest sample or drop the newest.',
        ],
        callout: { text: '<b>Store-and-forward buys completeness at the cost of latency</b>. Good for telemetry, not for real-time control commands — a command replayed 20 seconds late is usually meaningless.' },
      },
      {
        short: 'Cloud in the safety path',
        title: 'Pitfall: letting the cloud watch for overflow — stop command arrives late, tank spills ~8 L',
        body: [
          'Someone wired the pump stop threshold into the cloud: the cloud receives level telemetry every 100 ms, but over the WAN one-way 0.4 s, then sends a stop command back down taking another 0.4 s — an <b>800 ms</b> loop. The pump moves 22 L/s minus 2 L/s drain → the level rises at <b>20%/s</b>.',
          'The pump turns on at ~1.4 s (the on command from the cloud is delayed too). The real level crosses 90% at <b>3.7 s</b>, but the cloud only sees 90% at ~4.1 s (its data is already 0.4 s old); the stop command reaches the pump at <b>4.5 s</b> — by which time the real level hit 100% at 4.2 s. During ~0.3 s of overflow, <b>~8 L</b> of water spills out. A hard interlock or local PLC trip at 90% would cut at exactly 3.7 s — within one 100 ms scan.',
        ],
        callout: { text: '<b>Never put safety behind the WAN</b>. The overflow interlock must live in the local PLC or an independent hardwired circuit — where latency is milliseconds and does not depend on the network or cloud.' },
      },
    ],
  },
}
