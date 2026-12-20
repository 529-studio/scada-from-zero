// Lesson 04.3: OPC UA — không gian địa chỉ, subscription, bảo mật
// Modbus là bảng thanh ghi phẳng; OPC UA là cây đối tượng có tên/kiểu/đơn vị,
// client browse theo path, subscribe nhận DataChange khi vượt deadband, và
// phiên phải có chứng chỉ tin cậy + mã hoá. Tắt bảo mật → client lạ ghi được
// lệnh thật. Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

const drainLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 1.0 } = {}) => ({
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

const spillMeter = ({ tankName = 'T101', pumpName = 'P101', valveName = 'V102', maxFlow = 1.0 } = {}) => ({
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

const P = {
  level: 'Objects/Plant/Tank T101/Level',
  setpoint: 'Objects/Plant/Tank T101/Setpoint',
  runcmd: 'Objects/Plant/Pump P101/RunCmd',
}
export { P }

// ── OPC UA server: cây node có path/kiểu/đơn vị/quyền truy cập ───────────────
export const opcuaServer = ({ name = 'RTU', tankName = 'T101', pumpName = 'P101', securityMode = 'SignAndEncrypt' } = {}) => ({
  kind: 'opcuaServer', id: uid(), name, tankName, pumpName, securityMode,
  setpoint: 60, rejected: 0, lastStatus: 'Good', flash: 0,
  paths: {
    [P.level]: { nodeId: 'ns=2;s=Plant.T101.Level', type: 'Float', unit: '%', access: 'r' },
    [P.setpoint]: { nodeId: 'ns=2;s=Plant.T101.Setpoint', type: 'Float', unit: '%', access: 'rw' },
    [P.runcmd]: { nodeId: 'ns=2;s=Plant.P101.RunCmd', type: 'Bool', unit: '', access: 'rw' },
  },
  step(dt) { this.flash = Math.max(0, this.flash - dt * 6) },
  browse(path) {
    const n = this.paths[path]
    return n ? { ok: true, ...n, path } : { ok: false, status: 'BadNodeIdUnknown' }
  },
  // SecurityMode None = anonymous: ai cũng qua. Có bảo mật: cần cert tin cậy + kênh mã hoá.
  canAccess(client) {
    if (this.securityMode === 'None') return true
    return !!(client && client.trusted && client.securityMode !== 'None')
  },
  valueOf(path) {
    const w = this.world
    if (path === P.level) { const t = w.byName(this.tankName); return t ? t.level * 100 : 0 }
    if (path === P.setpoint) return this.setpoint
    if (path === P.runcmd) return !!w.byName(this.pumpName)?.running
    return 0
  },
  read(path, client) {
    if (!this.paths[path]) { this.lastStatus = 'BadNodeIdUnknown'; return { ok: false, status: 'BadNodeIdUnknown' } }
    if (!this.canAccess(client)) { this.rejected++; this.lastStatus = 'BadSecurityChecksFailed'; this.flash = 1; return { ok: false, status: 'BadSecurityChecksFailed' } }
    this.flash = 1
    return { ok: true, value: this.valueOf(path) }
  },
  write(path, value, client) {
    const node = this.paths[path]
    if (!node) { this.lastStatus = 'BadNodeIdUnknown'; return { ok: false, status: 'BadNodeIdUnknown' } }
    if (!this.canAccess(client)) { this.rejected++; this.lastStatus = 'BadSecurityChecksFailed'; this.flash = 1; return { ok: false, status: 'BadSecurityChecksFailed' } }
    if (node.access !== 'rw') { this.lastStatus = 'BadNotWritable'; return { ok: false, status: 'BadNotWritable' } }
    if (path === P.setpoint) {
      const v = Number(value)
      if (!Number.isFinite(v)) return { ok: false, status: 'BadTypeMismatch' }
      this.setpoint = Math.min(100, Math.max(0, v))
    } else if (path === P.runcmd) {
      const p = this.world.byName(this.pumpName)
      if (p) p.running = !!value
    }
    this.lastStatus = 'Good'; this.flash = 1
    return { ok: true }
  },
})

// ── OPC UA client: script browse/read/write + monitored item + polling ──────
export const opcuaClient = ({ name = 'SCADA', serverName = 'RTU', trusted = true, securityMode = 'SignAndEncrypt', script = [], monitor = null, poll = null } = {}) => ({
  kind: 'opcuaClient', id: uid(), name, serverName, trusted, securityMode,
  script: [...script].sort((a, b) => a.at - b.at),
  browses: 0, browseErrors: 0, reads: 0, writes: 0, rejected: 0,
  notifications: 0, msgs: 0, requests: 0, status: 'Good',
  lastSent: null, lastNotifyAt: 0, flash: 0, _i: 0, _samp: 0, _pollT: 0,
  _mon: monitor, _pollCfg: poll,
  step(dt) {
    const w = this.world
    const srv = w.byName(this.serverName)
    if (!srv) return
    this.flash = Math.max(0, this.flash - dt * 6)
    while (this._i < this.script.length && w.t >= this.script[this._i].at - 1e-9) {
      const a = this.script[this._i++]
      this.requests++; this.flash = 1
      if (a.op === 'browse') {
        this.browses++
        const r = srv.browse(a.path)
        if (r.ok) this.status = 'Good'
        else { this.browseErrors++; this.status = r.status }
      } else if (a.op === 'read') {
        const r = srv.read(a.path, this)
        if (r.ok) { this.reads++; this.status = 'Good' }
        else { this.status = r.status; if (r.status === 'BadSecurityChecksFailed') this.rejected++ }
      } else if (a.op === 'write') {
        const r = srv.write(a.path, a.value, this)
        if (r.ok) { this.writes++; this.status = 'Good' }
        else { this.status = r.status; if (r.status === 'BadSecurityChecksFailed') this.rejected++ }
      }
    }
    // subscription: monitored item lấy mẫu theo samplingMs, chỉ gửi khi vượt deadband
    const mon = this._mon
    if (mon) {
      this._samp += dt * 1000
      while (this._samp >= mon.samplingMs) {
        this._samp -= mon.samplingMs
        const v = srv.valueOf(mon.path)
        if (this.lastSent == null || Math.abs(v - this.lastSent) >= mon.deadband) {
          this.lastSent = v; this.lastNotifyAt = w.t
          this.notifications++; this.flash = 1
        }
      }
    }
    // polling truyền thống: mỗi vòng đọc hết danh sách tag, mỗi tag 2 tin (hỏi + đáp)
    const poll = this._pollCfg
    if (poll) {
      this._pollT += dt * 1000
      while (this._pollT >= poll.cycleMs) {
        this._pollT -= poll.cycleMs
        for (const path of poll.paths) {
          this.requests++
          const r = srv.read(path, this)
          if (r.ok) this.reads++
          this.msgs += 2
        }
        this.flash = 1
      }
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.52 }))
  w.add(valve({ name: 'V102', open: cfg.valveOpen ?? 45 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMaxFlow ?? 1.0, running: cfg.pumpRunning ?? false }))
  w.add(drainLine({}))
  w.add(pumpLine({}))
  w.add(spillMeter({ maxFlow: 1.0 }))
  w.add(opcuaServer({ name: 'RTU', securityMode: cfg.securityMode ?? 'SignAndEncrypt' }))
  const scadaCfg = cfg.scada ?? {}
  w.add(opcuaClient({
    name: 'SCADA', serverName: 'RTU',
    trusted: scadaCfg.trusted ?? true,
    securityMode: scadaCfg.securityMode ?? 'SignAndEncrypt',
    script: scadaCfg.script ?? [],
    monitor: scadaCfg.monitor ?? null,
    poll: scadaCfg.poll ?? null,
  }))
  const rogueCfg = cfg.rogue ?? {}
  w.add(opcuaClient({
    name: 'ROGUE', serverName: 'RTU',
    trusted: rogueCfg.trusted ?? false,
    securityMode: rogueCfg.securityMode ?? 'None',
    script: rogueCfg.script ?? [],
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
    { id: 'RTU', type: 'plc', gx: 0, gy: -3, label: 'OPC UA server · RTU' },
    { id: 'SCADA', type: 'hmi', gx: 3.5, gy: -3, label: 'SCADA · client' },
    { id: 'ROGUE', type: 'hmi', gx: 6.5, gy: -1.5, label: pick('Client lạ', 'Rogue client') },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'RTU', to: 'SCADA', kind: 'wire', packet: 'data', when: w => (w.byName('SCADA')?.flash ?? 0) > 0 },
    { from: 'SCADA', to: 'RTU', kind: 'wire', packet: 'data', when: w => (w.byName('SCADA')?.flash ?? 0) > 0 },
    { from: 'ROGUE', to: 'RTU', kind: 'wire', packet: 'alarm', when: w => (w.byName('ROGUE')?.flash ?? 0) > 0 },
  ],
})

const perSec = (n, t) => t > 0 ? (n / t).toFixed(1) : '0.0'
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.05 ? 'bad' : '' } },
  eng: w => { const s = w.byName('RTU'); return { k: 'eng', v: `${s.valueOf(P.level).toFixed(1)}%` } },
  badnode: w => { const s = w.byName('SCADA'); return { k: 'badnode', v: `${s.browseErrors}`, cls: s.browseErrors > 0 ? 'bad' : '' } },
  status: w => { const s = w.byName('RTU'); return { k: 'status', v: s.lastStatus, cls: s.lastStatus === 'Good' ? 'good' : 'bad' } },
  notif: w => { const s = w.byName('SCADA'); return { k: 'notif', v: perSec(s.notifications, w.t), cls: s.notifications / Math.max(w.t, 1e-9) > 20 ? 'bad' : '' } },
  msgsPoll: w => { const s = w.byName('SCADA'); return { k: 'msgsPoll', v: perSec(s.msgs, w.t), cls: s.msgs / Math.max(w.t, 1e-9) > 15 ? 'bad' : '' } },
  saving: w => {
    const s = w.byName('SCADA')
    const poll = s.msgs / Math.max(w.t, 1e-9)
    const sub = s.notifications / Math.max(w.t, 1e-9)
    const sv = poll > 0 ? Math.max(0, 1 - sub / poll) * 100 : 0
    return { k: 'saving', v: `${Math.round(sv)}%`, cls: sv > 90 ? 'good' : '' }
  },
  security: w => { const s = w.byName('RTU'); return { k: 'security', v: s.securityMode, cls: s.securityMode === 'None' ? 'bad' : 'good' } },
  rejected: w => { const s = w.byName('RTU'); return { k: 'rejected', v: `${s.rejected}`, cls: s.rejected > 0 ? 'good' : '' } },
  pumpcmd: w => { const s = w.byName('RTU'); return { k: 'pumpcmd', v: s.valueOf(P.runcmd) ? 'ON' : 'OFF', cls: s.valueOf(P.runcmd) ? 'good' : '' } },
  spill: w => { const m = w.byName('SPILL'); return { k: 'spill', v: `${m.spilled.toFixed(0)} L`, cls: m.spilled > 0.5 ? 'bad' : '' } },
}

export default {
  id: 'opcua',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'OPC UA lộ cây đối tượng có tên/kiểu/đơn vị — browse theo path, sai node → BadNodeIdUnknown', step: 2 },
    { text: 'Subscription + deadband gửi DataChange khi cần — ít tin hơn polling hẳn', step: 3 },
    { text: 'Bảo mật phiên: cert tin cậy + Sign&Encrypt; tắt bảo mật → client lạ ghi được lệnh thật', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Không gian địa chỉ',
      title: 'OPC UA không có "thanh ghi 40001" — có cây đối tượng',
      body: [
        'Modbus chỉ đưa cho bạn một ô số tại địa chỉ 0. OPC UA đưa cả <b>cây đối tượng</b> kiểu file: <code>Objects → Plant → Tank T101 → Level</code> (Float, %, chỉ đọc), <code>Setpoint</code> (Float, %, đọc-ghi), <code>Pump P101 → RunCmd</code> (Bool, đọc-ghi). Từng node có <span class="term">NodeId</span>, kiểu dữ liệu, đơn vị và quyền truy cập — client <b>browse</b> để khám phá chứ không phải nhớ địa chỉ.',
        'Client SCADA browse node Level rồi đọc: <b>52.0%</b> — con số đã kèm đơn vị. Nhưng gõ nhầm đường dẫn <code>.../Tank T101/Levl</code> (thiếu chữ "e") thì server không trả số rác: nó trả status <span class="term">BadNodeIdUnknown</span> — metric <b>Node sai</b> nhảy lên. Đọc một node sai phải báo lỗi rõ ràng, không được im lặng trả 0.',
      ],
      callout: { kind: 'insight', text: '<b>Node có ngữ nghĩa, thanh ghi thì không</b>. OPC UA mang theo kiểu + đơn vị + quyền — đổi lại client phải hiểu cây đối tượng và kiểm tra status code của từng lần đọc.' },
      world: stepWorld({
        level: 0.52, valveOpen: 0,
        scada: { script: [
          { at: 0.5, op: 'browse', path: P.level },
          { at: 1.0, op: 'browse', path: 'Objects/Plant/Tank T101/Levl' },
          { at: 1.5, op: 'read', path: P.level },
        ] },
      }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.eng(w), METRIC.badnode(w), METRIC.status(w)],
    },
    {
      chapter: 'solution', short: 'Subscription',
      title: 'Subscription: một monitored item thay vì poll ba tag mỗi 200 ms',
      body: [
        'Cách cũ: client <b>poll</b> — cứ 200 ms đọc lại 3 tag (Level, Setpoint, RunCmd): 5 vòng/s × 3 tag × 2 tin (hỏi + đáp) = <b>30 tin/s</b>, kể cả khi chẳng có gì đổi.',
        'OPC UA lật ngược: client tạo <b>monitored item</b> trên node Level với <code>samplingInterval = 100 ms</code>, <code>deadband = 1%</code>. Server tự lấy mẫu, chỉ gửi <span class="term">DataChange</span> khi giá trị lệch ít nhất 1% so với lần gửi trước. Mức đang rơi đều 0,45%/s (van xả 45%): mỗi ~2,2 giây mới có một tin — cỡ <b>0,4–0,5 DataChange/s</b> thay vì 30 tin/s, metric <b>Tiết kiệm băng thông</b> ~98–99% (tới giây 60 bình còn 25%).',
      ],
      callout: { kind: 'insight', text: '<b>Subscription = để server canh giùm</b>. Deadband quyết định độ mượt: deadband nhỏ thì theo sát nhưng nhiều tin; deadband lớn thì nhẹ nhưng bỏ qua dao động nhỏ.' },
      world: stepWorld({
        level: 0.52, valveOpen: 45,
        scada: {
          monitor: { path: P.level, samplingMs: 100, deadband: 1, publishMs: 500 },
          poll: { cycleMs: 200, paths: [P.level, P.setpoint, P.runcmd] },
        },
      }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.notif(w), METRIC.msgsPoll(w), METRIC.saving(w)],
    },
    {
      chapter: 'technique', short: 'Chứng chỉ & mã hoá',
      title: 'Phiên OPC UA: cert tin cậy + Sign&Encrypt — client lạ bị chặn',
      body: [
        'SCADA có chứng chỉ nằm trong danh sách tin cậy của server, phiên <b>Sign&amp;Encrypt</b>: nó ghi <code>RunCmd = true</code> ở giây 1 (bật bơm thật) và <code>Setpoint = 70</code> ở giây 3 — cả hai thành công.',
        'Client lạ (ROGUE) không có cert tin cậy, thử ghi <code>RunCmd</code> và <code>Setpoint</code> ở các giây 2, 4, 6: lần nào server cũng trả <span class="term">BadSecurityChecksFailed</span> và không đổi gì. Metric <b>Bị từ chối</b> đếm đủ 3 lần; bơm chỉ chạy vì lệnh hợp lệ của SCADA. Bơm 1,0 L/s trừ van xả 0,45 L/s → mức dâng 0,55%/s từ 52%.',
      ],
      callout: { kind: 'tip', text: '<b>Bảo mật là bắt tay trước khi đọc/ghi</b>: tin cậy chứng chỉ + chọn SecurityMode có ký/mã hoá. Đừng dùng chung một chứng chỉ cho mọi client — mất một máy là mất cả quyền ghi.' },
      world: stepWorld({
        level: 0.52, valveOpen: 45, securityMode: 'SignAndEncrypt',
        scada: { trusted: true, securityMode: 'SignAndEncrypt', script: [
          { at: 1, op: 'write', path: P.runcmd, value: true },
          { at: 3, op: 'write', path: P.setpoint, value: 70 },
        ] },
        rogue: { trusted: false, securityMode: 'SignAndEncrypt', script: [
          { at: 2, op: 'write', path: P.runcmd, value: false },
          { at: 4, op: 'write', path: P.setpoint, value: 10 },
          { at: 6, op: 'write', path: P.runcmd, value: false },
        ] },
      }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.security(w), METRIC.rejected(w), METRIC.pumpcmd(w), METRIC.status(w)],
    },
    {
      chapter: 'pitfall', short: 'SecurityMode None',
      title: 'Cạm bẫy: tắt bảo mật cho "dễ kết nối" — client lạ bật bơm, bình tràn',
      body: [
        'Ai đó cấu hình server <b>SecurityMode = None</b> + cho phép anonymous để tích hợp nhanh. Giờ client lạ không cần chứng chỉ: nó ghi <code>RunCmd = true</code> (giây 1) và <code>Setpoint = 100</code> (giây 2) — server nhận cả hai, metric <b>Bị từ chối</b> vẫn 0.',
        'Bơm chạy 2,0 L/s trong khi van xả chỉ 0,45 L/s → mức dâng <b>1,55%/s</b>. Từ 52%, bình chạm nắp 100% sau ~32 giây rồi tràn thật: tới giây 60 metric <b>Nước tràn</b> đã ~43 L. Không có exception nào — vì server đã được cấu hình để tin mọi người.',
      ],
      callout: { kind: 'warn', text: '<b>Vận hành OT không có "anonymous cho nhanh"</b>. Tắt bảo mật = mở cửa ghi lệnh vật lý. Tối thiểu: Sign&Encrypt + danh sách cert tin cậy + phân quyền ghi theo vai trò.' },
      world: stepWorld({
        level: 0.52, valveOpen: 45, pumpMaxFlow: 2.0, securityMode: 'None',
        scada: { trusted: true, securityMode: 'SignAndEncrypt' },
        rogue: { trusted: false, securityMode: 'None', script: [
          { at: 1, op: 'write', path: P.runcmd, value: true },
          { at: 2, op: 'write', path: P.setpoint, value: 100 },
        ] },
      }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.spill(w), METRIC.security(w), METRIC.pumpcmd(w), METRIC.rejected(w)],
    },
  ],
  en: {
    goals: [
      'OPC UA exposes an object tree with names/types/units — browse by path, wrong node → BadNodeIdUnknown',
      'Subscription + deadband send DataChange only when needed — far fewer messages than polling',
      'Session security: trusted cert + Sign&Encrypt; security off → a rogue client can write real commands',
    ],
    steps: [
      {
        short: 'Address space',
        title: 'OPC UA has no "register 40001" — it has an object tree',
        body: [
          'Modbus only gives you a number cell at address 0. OPC UA gives you a whole file-like <b>object tree</b>: <code>Objects → Plant → Tank T101 → Level</code> (Float, %, read-only), <code>Setpoint</code> (Float, %, read-write), <code>Pump P101 → RunCmd</code> (Bool, read-write). Each node has a <span class="term">NodeId</span>, data type, unit, and access rights — the client <b>browses</b> to discover rather than memorizing addresses.',
          'The SCADA client browses node Level then reads it: <b>52.0%</b> — the number already carries its unit. But mistype the path <code>.../Tank T101/Levl</code> (missing the "e") and the server doesn\'t return garbage: it returns status <span class="term">BadNodeIdUnknown</span> — the <b>Bad node path</b> metric jumps up. Reading a bad node must report a clear error, never silently return 0.',
        ],
        callout: { text: '<b>Nodes have semantics, registers don\'t</b>. OPC UA carries type + unit + access rights — in return the client must understand the object tree and check the status code of every read.' },
      },
      {
        short: 'Subscription',
        title: 'Subscription: one monitored item instead of polling three tags every 200 ms',
        body: [
          'The old way: the client <b>polls</b> — every 200 ms it re-reads 3 tags (Level, Setpoint, RunCmd): 5 rounds/s × 3 tags × 2 messages (request + reply) = <b>30 msg/s</b>, even when nothing changes.',
          'OPC UA flips it: the client creates a <b>monitored item</b> on node Level with <code>samplingInterval = 100 ms</code>, <code>deadband = 1%</code>. The server samples on its own and only sends a <span class="term">DataChange</span> when the value differs by at least 1% from the last send. The level is dropping steadily at 0.45%/s (drain valve 45%): only one message every ~2.2 seconds — around <b>0.4–0.5 DataChange/s</b> instead of 30 msg/s, and the <b>Bandwidth saved</b> metric is ~98–99% (by second 60 the tank is at 25%).',
        ],
        callout: { text: '<b>Subscription = let the server watch for you</b>. Deadband sets smoothness: small deadband tracks closely but sends more messages; large deadband is light but skips small swings.' },
      },
      {
        short: 'Certificate & encryption',
        title: 'OPC UA session: trusted cert + Sign&Encrypt — rogue client blocked',
        body: [
          'SCADA has a certificate in the server\'s trusted list and a <b>Sign&amp;Encrypt</b> session: it writes <code>RunCmd = true</code> at second 1 (really starts the pump) and <code>Setpoint = 70</code> at second 3 — both succeed.',
          'The rogue client (ROGUE) has no trusted cert and tries to write <code>RunCmd</code> and <code>Setpoint</code> at seconds 2, 4, 6: every time the server returns <span class="term">BadSecurityChecksFailed</span> and changes nothing. The <b>Rejected</b> metric counts all 3; the pump only runs because of SCADA\'s valid command. Pump 1.0 L/s minus drain valve 0.45 L/s → level rises 0.55%/s from 52%.',
        ],
        callout: { text: '<b>Security is a handshake before any read/write</b>: trust the certificate + choose a SecurityMode with signing/encryption. Don\'t share one certificate across all clients — lose one machine and you lose all write access.' },
      },
      {
        short: 'SecurityMode None',
        title: 'Trap: turning off security "for easy connection" — rogue client starts the pump, tank overflows',
        body: [
          'Someone configures the server <b>SecurityMode = None</b> + allows anonymous for quick integration. Now the rogue client needs no certificate: it writes <code>RunCmd = true</code> (second 1) and <code>Setpoint = 100</code> (second 2) — the server accepts both, the <b>Rejected</b> metric stays 0.',
          'The pump runs 2.0 L/s while the drain valve only takes 0.45 L/s → level rises <b>1.55%/s</b>. From 52%, the tank hits the 100% top after ~32 seconds and really overflows: by second 60 the <b>Spilled</b> metric is already ~43 L. No exception at all — because the server was configured to trust everyone.',
        ],
        callout: { text: '<b>OT operations don\'t have "anonymous for speed"</b>. Security off = an open door to writing physical commands. Minimum: Sign&Encrypt + trusted cert list + role-based write permissions.' },
      },
    ],
  },
}
