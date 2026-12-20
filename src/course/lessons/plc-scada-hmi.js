// Lesson 03.1: PLC vs HMI vs SCADA — ai làm gì, ở tầng nào
// PLC quét 100 ms: điều khiển xác định cục bộ + interlock. HMI hỏi PLC 200 ms:
// cửa sổ + nút bấm cho MỘT máy. SCADA hỏi 1 s: giám sát nhiều PLC, trend, alarm
// — KHÔNG nằm trong vòng điều khiển nhanh. Mọi số liệu đo trực tiếp từ mô phỏng:
// xả đột ngột 0.3 s mỗi 6 s — SCADA poll 1 s bỏ lỡ phần lớn, HMI 200 ms bắt hết.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

// ── lesson-local: van xả đột ngột (slug) 0.3 s mỗi 6 s — "sự kiện nhanh" ─────
// Mỗi lần xả là 1 window (đánh số); observer nào lấy mẫu trong window thì "thấy".
const exciter = ({ tankName = 'T101', period = 6.3, duration = 0.3, slugFlow = 6 } = {}) => ({
  kind: 'exciter', id: uid(), name: 'EXC', period, duration, slugFlow, windows: 0, _remain: 0, _tick: 0,
  step(dt) {
    const w = this.world; if (!w) return
    w._slugActive = false               // fresh mỗi tick; EXC đứng trước các poller
    this._tick++                        // tick id: pollers so sánh để bỏ slug của tick cũ
    this._t = (this._t ?? 0) + dt
    if (this._t >= this.period) { this._t -= this.period; this._remain = this.duration; this.windows++ }
    if (this._remain > 0) {
      this._remain -= dt
      w._slugActive = true
      w._slugTick = this._tick
      w._slugWin = this.windows
      const t = w.byName(tankName)
      if (t) t.outflow += this.slugFlow
    }
  },
})

// ── lesson-local: đếm nước tràn khi bình đầy mà bơm vẫn chạy ─────────────────
const spillMeter = ({ tankName, pumpName }) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world, t = w?.byName(tankName), p = w?.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

// ── lesson-local: HMI — panel tại chỗ, hỏi PLC 5 lần/giây ────────────────────
// Bản thân nó không điều khiển gì: chỉ ĐỌC giá trị lấy mẫu + ghi nhận windows.
const hmiStation = ({ pollMs = 200 } = {}) => ({
  kind: 'hmi', id: uid(), name: 'HMI', pollMs, samples: 0, seen: new Set(), _t: 0, _lastTick: -1,
  step(dt) {
    const w = this.world; if (!w) return
    this._t += dt * 1000
    while (this._t >= this.pollMs) {
      this._t -= this.pollMs
      this.samples++
      // slug của tick hiện tại (chưa tiêu thụ) mới tính là "thấy"
      if (w._slugActive && w._slugTick !== this._lastTick) {
        this._lastTick = w._slugTick
        this.seen.add(w._slugWin)
      }
    }
  },
})

// ── lesson-local: SCADA — giám sát, poll chậm; có thể nhận lệnh từ xa ────────
// interlock=true: SCADA bị giao nhiệm vụ chặn mức cao (pitfall) — quyết định
// chỉ chốt tại lúc poll, lệnh chỉ có hiệu lực ở poll KẾ TIẾP.
const scadaStation = ({ pollMs = 1000, tankName = 'T101', pumpName = 'P101', interlock = false, cmdAt = null } = {}) => ({
  kind: 'scada', id: uid(), name: 'SCADA', pollMs, interlock, cmdAt, tankName, pumpName,
  samples: 0, seen: new Set(), _t: 0,
  cmdClickAt: null, cmdLandAt: null, crossedAt: null, pending: false, _armed: false, _cmdDone: false, _lastTick: -1,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(this.tankName)
    // thời điểm mức THẬT vượt ngưỡng — thứ mà PLC nội bộ thấy ngay lập tức
    if (t && t.level >= 0.95 && this.crossedAt == null) this.crossedAt = w.t
    this._t += dt * 1000
    while (this._t >= this.pollMs) {
      this._t -= this.pollMs
      this.samples++
      if (w._slugActive && w._slugTick !== this._lastTick) {
        this._lastTick = w._slugTick
        this.seen.add(w._slugWin)
      }
      const p = w.byName(this.pumpName)
      if (!p) continue
      // lệnh từ xa (bước 4): click tại 1 poll → có hiệu lực ở poll KẾ TIẾP
      if (this.cmdAt != null && w.t >= this.cmdAt && this.cmdClickAt == null) this.cmdClickAt = w.t
      if (this.cmdClickAt != null && !this._cmdDone) {
        if (this._armed) { p.running = false; this.cmdLandAt = w.t; this._cmdDone = true }
        else this._armed = true
      }
      // "interlock qua SCADA" (pitfall): phát hiện tại poll, hành động ở poll sau
      if (this.interlock && t) {
        if (this.pending) { p.running = false; this.pending = false; this.cmdLandAt = w.t }
        else if (this.cmdLandAt == null && t.level >= 0.95) this.pending = true
      }
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: cfg.cap ?? 60, level: cfg.level ?? 0.55 }))
  w.add(pump({ name: 'P101', maxFlow: 3, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 3 }))
  if (cfg.exciter) w.add(exciter({}))
  if (cfg.hmi) w.add(hmiStation({}))
  if (cfg.scada) w.add(scadaStation({ pollMs: cfg.pollMs ?? 1000, interlock: !!cfg.interlock, cmdAt: cfg.cmdAt ?? null }))
  if (cfg.interlock) w.add(spillMeter({ tankName: 'T101', pumpName: 'P101' }))
  const c = w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  const t = w.byName('T101'), p = w.byName('P101')
  if (cfg.mode === 'man') {
    // tay: không có logic tự động (hoặc đã "chuyển law sang SCADA" trong pitfall)
    if (cfg.plcGuard) c.logic = () => { if (t.level >= 0.95) p.running = false }   // interlock ĐÚNG chỗ
  } else {
    c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: 0.4, hi: 0.75 })
  }
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

// scene: chỉ vẽ những gì world bước này có; id === tên entity trong world
const sceneOf = cfg => w => ({
  entities: [
    { id: 'P101', type: 'pump', gx: -4, gy: 1, label: 'Pump P101' },
    { id: 'T101', type: 'tank', gx: -1, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 2, gy: 1, label: 'V102 demand' },
    { id: 'EXC', type: 'valve', gx: 0.2, gy: -0.9, label: 'X101 slug' },
    { id: 'HMI', type: 'hmi', gx: -4.2, gy: -3, label: pick('HMI tại máy', 'Local HMI') },
    { id: 'SCADA', type: 'plc', gx: 2.6, gy: -3.4, label: 'SCADA server' },
    { id: 'PLC', type: 'plc', gx: -1, gy: -3, label: 'PLC · 100 ms' },
  ].filter(e => w.byName(e.id)),
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w2 => !!w2.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w2 => (w2.byName('V102')?.open ?? 0) > 1 },
    { from: 'T101', to: 'EXC', kind: 'pipe', when: w2 => !!w2._slugActive },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'HMI', to: 'PLC', kind: 'wire', packet: 'data', rate: .8 },
    { from: 'SCADA', to: 'PLC', kind: 'wire', packet: 'data', rate: .15 },
  ].filter(l => w.byName(l.from) && w.byName(l.to)),
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  scan: w => ({ k: 'scan', v: `${w.byName('PLC').scanMs} ms` }),
  poll: w => { const s = w.byName('SCADA'); return { k: 'poll', v: s ? `${s.pollMs} ms` : '—' } },
  samples: w => {
    const who = w.byName('SCADA') ?? w.byName('HMI')
    return { k: 'samples', v: String(who?.samples ?? 0) }
  },
  missed: w => {
    const e = w.byName('EXC'), who = w.byName('SCADA') ?? w.byName('HMI')
    const total = e?.windows ?? 0, seen = who?.seen.size ?? 0
    const miss = Math.max(0, total - seen)
    return { k: 'missed', v: `${miss}/${total}`, cls: miss > 0 ? 'bad' : '' }
  },
  latency: w => {
    const s = w.byName('SCADA')
    let ms = null
    if (s?.cmdClickAt != null && s?.cmdLandAt != null) ms = (s.cmdLandAt - s.cmdClickAt) * 1000
    else if (s?.crossedAt != null && s?.cmdLandAt != null) ms = (s.cmdLandAt - s.crossedAt) * 1000
    return { k: 'latency', v: ms == null ? '—' : `${Math.round(ms)} ms`, cls: ms != null && ms > 300 ? 'bad' : '' }
  },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${(s?.spilled ?? 0).toFixed(1)} L`, cls: (s?.spilled ?? 0) > 0.5 ? 'bad' : '' } },
}
const metrics = (...keys) => w => keys.map(k => METRIC[k](w))

export default {
  id: 'plc-scada-hmi',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'PLC: điều khiển nhanh, xác định, có interlock — nhưng không hiển thị', step: 1 },
    { text: 'HMI = cửa sổ + nút bấm cho MỘT máy; SCADA = giám sát NHIỀU PLC', step: 2 },
    { text: 'SCADA không nằm trong vòng điều khiển nhanh — interlock phải ở PLC', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Chạy mà không ai thấy',
      title: 'Chỉ có PLC: máy chạy tốt — nhưng không ai thấy gì',
      body: [
        'Trạm nước này đang chạy <i>hoàn hảo</i>: PLC quét mỗi <span class="term">100 ms</span>, giữ mức bình trong dải 40–75%, phản ứng với cả cú xả đột ngột (van <span class="term">X101</span>) kéo 0.3 giây. Vấn đề không nằm ở logic — vấn đề là <b>không có màn hình nào</b>: muốn biết mức bao nhiêu, bơm đang ON hay OFF, vận hành viên phải đi tới tủ điện, mở cửa tủ và nhìn.',
        'Metric <b>Sự kiện bỏ lỡ</b> nói lên tất cả: các cú xả 0.3 s xảy ra đều đặn, nhưng <b>không có tầng nào quan sát</b> — mọi sự kiện đều "không ai thấy". PLC làm chủ vòng điều khiển, nhưng nó không có nhiệm vụ (và không có màn hình) để kể chuyện gì đang xảy ra cho người khác.',
      ],
      callout: { kind: 'insight', text: '<b>PLC</b> = điều khiển cục bộ nhanh và xác định (quét 1–100 ms, chạy 24/7, chịu rung/nhiệt). Hiển thị không phải việc của nó.' },
      world: stepWorld({ mode: 'auto', level: 0.55, exciter: true }),
      scene: sceneOf({}), metrics: metrics('level', 'pump', 'scan', 'missed'),
    },
    {
      chapter: 'solution', short: 'Thêm HMI',
      title: '+ HMI: panel tại máy — thấy được cả sự kiện 0.3 s',
      body: [
        'Gắn một <span class="term">HMI</span> cạnh máy: nó <b>hỏi PLC 5 lần mỗi giây</b> (chu kỳ 200 ms) và vẽ mức, trạng thái bơm lên màn hình tại chỗ. Muốn bật/tắt bơm cho máy này, vận hành viên bấm ngay trên HMI — lệnh vẫn đi qua PLC, HMI không tự quyết điều gì.',
        'Nhìn metric <b>Sự kiện bỏ lỡ</b>: các cú xả 0.3 s giờ <b>được bắt hết</b> — 200 ms ngắn hơn nhiều so với 0.3 s của sự kiện, nên mỗi lần xả luôn rơi vào ít nhất một lần lấy mẫu. Đây là tốc độ của "tầng máy": đủ nhanh để kể lại những gì vừa xảy ra ngay tại chỗ.',
      ],
      callout: { kind: 'insight', text: '<b>HMI</b> = view + lệnh cho MỘT máy, gắn tại chỗ, hỏi PLC nhanh. Nó không chứa logic điều khiển — chỉ cửa sổ và nút bấm.' },
      world: stepWorld({ mode: 'auto', level: 0.55, exciter: true, hmi: true }),
      scene: sceneOf({}), metrics: metrics('level', 'pump', 'scan', 'samples', 'missed'),
    },
    {
      chapter: 'technique', short: 'Thêm SCADA',
      title: '+ SCADA: phòng điều khiển hỏi mỗi 1 s — và bỏ lỡ điều đang xảy ra',
      body: [
        'Nhà máy lớn lên: một máy chủ <span class="term">SCADA</span> ở phòng điều khiển giờ hỏi PLC này mỗi <b>1 giây</b> (cùng lúc với hàng chục PLC khác). PLC vẫn tự quét <b>100 ms</b> — tức PLC làm việc nhanh gấp 10 lần SCADA kịp nhìn.',
        'Hệ quả thấy ngay trên metric <b>Sự kiện bỏ lỡ</b>: cú xả chỉ kéo 0.3 s trong khi SCADA ghé thăm mỗi 1 s — chạy 1 phút là 9 cú xả, SCADA bắt đúng <b>3</b>, bỏ lỡ 6 (hai phần ba). Với mức bình, bơm (biến chậm) thì 1 s là đủ; với sự kiện nhanh, SCADA chỉ thấy "bóng mờ lấy mẫu". Muốn sự kiện nhanh phải xem ở HMI/PLC hoặc tăng tốc poll — bài sau.',
      ],
      callout: { kind: 'insight', text: '<b>SCADA</b> = giám sát nhiều PLC: trend, alarm, lệnh từ xa. Nó nằm <i>ngoài</i> vòng điều khiển nhanh — không bao giờ kịp can thiệp việc tính bằng phần trăm giây.' },
      world: stepWorld({ mode: 'auto', level: 0.55, exciter: true, hmi: true, scada: true, pollMs: 1000 }),
      scene: sceneOf({}), metrics: metrics('level', 'scan', 'poll', 'samples', 'missed'),
    },
    {
      chapter: 'technique', short: 'Lệnh từ xa',
      title: 'Bấm STOP từ phòng điều khiển — lệnh đi đường vòng 1 giây',
      body: [
        'SCADA không chỉ xem — còn gửi <b>lệnh từ xa</b>. Ở giây thứ 10, vận hành viên bấm STOP bơm trên màn hình SCADA. Lệnh không tới bơm ngay: nó đợi đến lần poll kế tiếp để xuống PLC, rồi PLC mới ghi ra ngõ ra. Khoảng cách <b>click → có hiệu lực</b> hiển thị ở metric <b>Trễ lệnh</b> — khoảng 1 giây, đúng bằng chu kỳ poll.',
        'Với biến chậm (mức bình leo ~3.7%/giây) trễ 1–2 s chẳng là gì: giữa lúc bấm (giây 10) và lúc lệnh có hiệu lực (giây 12 — đợi poll kế tiếp rồi PLC ghi ngõ ra), mức dâng thêm ~7.5%. Đó là lý do lệnh vận hành thường qua SCADA được. Nhưng hãy nhớ con số này — bước sau sẽ lạm dụng nó.',
      ],
      callout: { kind: 'tip', text: 'Lệnh qua SCADA có trễ tối thiểu = 1 chu kỳ poll (+ mạng). Chuẩn vận hành: lệnh từ xa cho biến chậm; việc khẩn phải có nút tại chỗ/interlock ở PLC.' },
      world: stepWorld({ mode: 'man', pumpRunning: true, level: 0.5, hmi: true, scada: true, pollMs: 1000, cmdAt: 10 }),
      scene: sceneOf({}), metrics: metrics('level', 'pump', 'poll', 'latency'),
    },
    {
      chapter: 'pitfall', short: 'Interlock nhầm tầng',
      title: 'Interlock đặt ở SCADA — bình tràn trước khi lệnh tới',
      body: [
        'Ai đó "đơn giản hoá": bỏ interlock mức cao khỏi PLC, chuyển lên SCADA — "SCADA thấy mức vượt 95% thì gửi lệnh tắt bơm". Bây giờ bơm chạy không kiểm soát: mức chạm 95% ở giây ~1.6, SCADA chỉ <i>nhìn thấy</i> ở lần poll kế tiếp và lệnh chỉ <b>có hiệu lực ở poll sau nữa</b> — chặn ở giây ~3.0, trễ ~1.4 s so với lúc vượt ngưỡng; nước đã tràn (metric <b>Nước tràn</b> ~1.8 lít).',
        'Cùng kịch bản, nếu interlock nằm ở PLC (quét 100 ms): bơm bị chặn trong vòng <b>1 scan</b> — đỉnh chỉ 95.8%, không tràn một giọt nào. Khoảng cách giữa "chặn sau 0.1 s" và "chặn sau ~1.4 s" chính là lý do <b>interlock và an toàn phải sống trong PLC</b>; SCADA chỉ giám sát, báo động và ra lệnh cho biến chậm.',
      ],
      callout: { kind: 'warn', text: 'Quy tắc tầng: an toàn + interlock = PLC. HMI/SCADA = nhìn, báo, lệnh chậm. Đừng bao giờ để vòng điều khiển khẩn phụ thuộc vào đường mạng giám sát.' },
      world: stepWorld({ mode: 'man', pumpRunning: true, level: 0.85, cap: 40, demand: 10, hmi: true, scada: true, pollMs: 1000, interlock: true }),
      scene: sceneOf({}), metrics: metrics('level', 'spill', 'poll', 'latency', 'scan'),
    },
  ],
  en: {
    goals: [
      'PLC: fast, deterministic control with interlocks — but no display',
      'HMI = window + buttons for ONE machine; SCADA = monitoring MANY PLCs',
      'SCADA is not part of the fast control loop — interlocks must live in the PLC',
    ],
    steps: [
      {
        short: 'Running with nobody watching',
        title: 'PLC only: the machine runs well — but nobody sees anything',
        body: [
          'This water station is running <i>perfectly</i>: the PLC scans every <span class="term">100 ms</span>, holds the tank level within 40–75%, and reacts even to a sudden drain (valve <span class="term">X101</span>) lasting 0.3 seconds. The problem is not the logic — the problem is <b>there is no screen</b>: to know the level or whether the pump is ON or OFF, the operator must walk to the cabinet, open the door and look.',
          'The <b>Missed events</b> metric says it all: 0.3 s drains happen regularly, but <b>no layer is observing</b> — every event goes "unseen". The PLC owns the control loop, but it has no job (and no screen) to tell anyone else what is happening.',
        ],
        callout: { text: '<b>PLC</b> = fast, deterministic local control (1–100 ms scan, runs 24/7, tolerates vibration/heat). Display is not its job.' },
      },
      {
        short: 'Add HMI',
        title: '+ HMI: local panel — catches even the 0.3 s event',
        body: [
          'Mount an <span class="term">HMI</span> next to the machine: it <b>polls the PLC 5 times per second</b> (200 ms cycle) and draws the level and pump state on the local screen. To start or stop this machine\'s pump, the operator presses right on the HMI — the command still goes through the PLC; the HMI never decides anything on its own.',
          'Look at the <b>Missed events</b> metric: the 0.3 s drains are now <b>all caught</b> — 200 ms is far shorter than the 0.3 s event, so each drain always falls into at least one sample. This is the speed of the "machine layer": fast enough to tell what just happened right on the spot.',
        ],
        callout: { text: '<b>HMI</b> = view + commands for ONE machine, mounted locally, polling the PLC fast. It holds no control logic — just a window and buttons.' },
      },
      {
        short: 'Add SCADA',
        title: '+ SCADA: control room polling every 1 s — and missing what is happening',
        body: [
          'The plant grows: a <span class="term">SCADA</span> server in the control room now polls this PLC every <b>1 second</b> (along with dozens of other PLCs). The PLC still scans by itself every <b>100 ms</b> — it works 10 times faster than SCADA can look.',
          'The consequence is clear on the <b>Missed events</b> metric: a drain lasts only 0.3 s while SCADA visits every 1 s — over 1 minute there are 9 drains, SCADA catches exactly <b>3</b> and misses 6 (two thirds). For slow variables like tank level and pump state, 1 s is enough; for fast events, SCADA only sees a "blurry snapshot". To catch fast events you need the HMI/PLC or a faster poll — next lesson.',
        ],
        callout: { text: '<b>SCADA</b> = monitoring many PLCs: trends, alarms, remote commands. It sits <i>outside</i> the fast control loop — it can never intervene on things timed in hundredths of a second.' },
      },
      {
        short: 'Remote command',
        title: 'Pressing STOP from the control room — the command takes a 1-second detour',
        body: [
          'SCADA does more than watch — it also sends <b>remote commands</b>. At second 10, the operator presses the pump STOP on the SCADA screen. The command does not reach the pump immediately: it waits for the next poll to go down to the PLC, and only then does the PLC write the output. The gap <b>click → takes effect</b> is shown in the <b>Command latency</b> metric — about 1 second, exactly one poll cycle.',
          'For slow variables (the tank level rises ~3.7%/s) a 1–2 s delay is nothing: between the click (second 10) and the command taking effect (second 12 — waiting for the next poll, then the PLC writes the output), the level rises another ~7.5%. That is why operational commands usually go through SCADA. But remember this number — the next step will abuse it.',
        ],
        callout: { text: 'A SCADA command has a minimum delay of 1 poll cycle (+ network). Operating rule: remote commands for slow variables; anything urgent needs a local button or an interlock in the PLC.' },
      },
      {
        short: 'Interlock at the wrong layer',
        title: 'Interlock placed in SCADA — the tank overflows before the command arrives',
        body: [
          'Someone "simplifies": remove the high-level interlock from the PLC and move it up to SCADA — "when SCADA sees the level above 95%, it sends a pump stop command". Now the pump runs unchecked: the level reaches 95% at ~1.6 s, SCADA only <i>sees</i> it on the next poll, and the command only <b>takes effect on the poll after that</b> — shutting down at ~3.0 s, about 1.4 s late compared with crossing the threshold; water has already spilled (<b>Spilled</b> metric ~1.8 litres).',
          'Same scenario, with the interlock in the PLC (100 ms scan): the pump is stopped within <b>1 scan</b> — peak only 95.8%, not a drop spilled. The gap between "stopped after 0.1 s" and "stopped after ~1.4 s" is exactly why <b>interlocks and safety must live in the PLC</b>; SCADA only monitors, alarms and commands slow variables.',
        ],
        callout: { text: 'Layer rule: safety + interlock = PLC. HMI/SCADA = view, alert, slow commands. Never let an urgent control loop depend on the monitoring network.' },
      },
    ],
  },
}
