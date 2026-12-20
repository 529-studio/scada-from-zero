// Lesson 08.2: IT vs OT — hai tư duy, hai ưu tiên, một quả tim
// IT: patch周二, reboot ổn, uptime 99.9%, thử và sai được. OT: quy trình chạy
// 24/7, restart = mất lô hàng; thay đổi = phải hoá giải + test; "nếu nó chạy
// thì đừng đụng". Khác biệt đo được: một "update security" quét CPU 100% làm
// PLC trễ scan → vòng điều khiển chậm đo được; reboot PLC = mất điều khiển
// N giây. Mọi số liệu đo trực tiếp từ mô phỏng.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'

const spillMeter = ({ tankName = 'T101', pumpName = 'P101', maxFlow = 2.0 } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world, t = w?.byName(tankName), p = w?.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

const dryMeter = ({ tankName = 'T101' } = {}) => ({
  kind: 'dryMeter', id: uid(), name: 'DRY', dry: 0,
  step(dt) {
    const t = this.world?.byName(tankName)
    if (t && t.level <= 0.001) this.dry += dt
  },
})

// ── "AV scan" trên cùng CPU với PLC: giả lập tác vụ IT cài lên thiết bị OT ──
// scanAt/scanSecs: trong khoảng đó PLC bị chiếm CPU — scan lệch, logic chờ.
// maxScanMs: scan-time thực tế bị kéo tới bao nhiêu (đo được).
export const itTask = ({ tankName = 'T101', pumpName = 'P101', scanAt = null, scanSecs = 5, slowFactor = 4 } = {}) => ({
  kind: 'itTask', id: uid(), name: 'IT', tankName, pumpName, scanAt, scanSecs, slowFactor,
  running: false, startedAt: null, endedAt: null, maxScanMs: 0, flash: 0, _done: false,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    if (this.scanAt != null && !this.running && !this._done && w.t >= this.scanAt) {
      this.running = true; this.startedAt = w.t
    }
    if (this.running) {
      if (w.t - this.startedAt >= this.scanSecs) { this.running = false; this.endedAt = w.t; this._done = true }
      const c = w.byName('PLC')
      if (c) this.maxScanMs = Math.max(this.maxScanMs, c.scanMs * this.slowFactor)
    }
  },
})

// PLC "đo được": logic hysteresis chạy trên scan; scan chậm → vòng điều khiển chậm
const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.30 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 2.0 }))
  w.add(spillMeter({}))
  w.add(dryMeter({}))
  const c = w.add(plc({ name: 'PLC', scanMs: cfg.scanMs ?? 100 }))
  c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80 })
  // IT task cài trên PLC: trong khoảng scan → logic bị hoãn (CPU bận)
  if (cfg.itScanAt != null) {
    const t0 = cfg.itScanAt, dur = cfg.itScanSecs ?? 5, inner = c.logic
    c._logicRuns = 0
    w.add(itTask({ scanAt: t0, scanSecs: dur, slowFactor: cfg.slowFactor ?? 4 }))
    c.logic = () => {
      // CPU bận (trong cửa sổ tác vụ IT): logic điều khiển scan KHÔNG chạy
      if (w.t >= t0 && w.t < t0 + dur) return
      c._logicRuns++
      inner()
    }
  }
  // reboot PLC: restartAt — PLC chết N giây rồi sống lại (state mất)
  if (cfg.rebootAt != null) {
    const inner = c.logic
    c._rebootUntil = null
    c.logic = () => {
      const w2 = c.world
      if (w2.t >= cfg.rebootAt && c._rebootUntil == null) c._rebootUntil = w2.t + (cfg.rebootSecs ?? 8)
      if (c._rebootUntil != null && w2.t < c._rebootUntil) { w2.byName('P101').running = false; return }
      inner()
    }
  }
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = w => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 demand' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101' },
    { id: 'PLC', type: 'plc', gx: -1, gy: -3, label: 'PLC · scan' },
    { id: 'IT', type: 'hmi', gx: 1.5, gy: -3.6, label: 'IT task (AV scan)' },
  ].filter(e => w.byName(e.id)),
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w2 => !!w2.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w2 => (w2.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'IT', to: 'PLC', kind: 'wire', packet: 'data', rate: .2,
      when: w2 => !!w2.byName('IT')?.running },
  ].filter(l => w.byName(l.from) && w.byName(l.to)),
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  scan: w => { const c = w.byName('PLC'); const it = w.byName('IT'); const eff = it?.running ? (it.maxScanMs || c.scanMs) : c.scanMs; return { k: 'scan', v: `${eff} ms`, cls: it?.running ? 'bad' : '' } },
  downtime: w => { const c = w.byName('PLC'); return { k: 'downtime', v: c._rebootUntil != null ? `${((c._rebootUntil ?? 0) - (c._rebootFrom ?? 0)).toFixed(0)} s` : '0 s', cls: c._rebootUntil != null ? 'bad' : 'good' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(1)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
  dry: w => { const s = w.byName('DRY'); return { k: 'dry', v: `${s.dry.toFixed(1)} s`, cls: s.dry > 0.5 ? 'bad' : '' } },
}

export default {
  id: 'it-ot',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'IT: "patch + reboot là chuyện nhỏ" — OT: "restart = mất lô hàng"', step: 2 },
    { text: 'Tác vụ IT trên CPU PLC: scan lệch đo được → vòng điều khiển chậm', step: 3 },
    { text: 'Cạm bẫy: áp chính sách IT lên thiết bị OT mà không test trên Offline/test-bench', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Hai thế giới',
      title: 'Một nhà máy, hai "vật lý" khác nhau: server restart được, dây chuyền thì không',
      body: [
        'Trạm nước chạy hysteresis 40–80%: bơm nạp, van xả, PLC quét 100 ms. Bên IT của bức tường, đây chỉ là "một service": restart 30 giây là xong, uptime 99.9% là đủ, có lỗi thì rollback. Bên OT, <b>restart PLC = 8 giây không ai điều khiển bơm</b>, một lô dược phẩm đang chạy là hủy, một mẻ lên men là mất trắng.',
        'Bài này đo chính xác cái khoảng cách tư duy đó: cùng một "chính sách bảo mật tốt" (quét virus, patch, reboot định kỳ) áp lên thiết bị OT sẽ làm scan-time và ngõ ra đổi <i>thế nào</i> — bằng số, không bằng cảm tính.',
      ],
      callout: { kind: 'insight', text: '<b>IT đo bằng CIA (confidentiality, integrity, availability); OT đo bằng AIC — availability trước tiên</b>. Cùng chữ cái, thứ tự khác nhau = mọi quyết định khác nhau.' },
      world: stepWorld({ level: 0.30, demand: 25 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.scan(w)],
    },
    {
      chapter: 'problem', short: 'AV scan',
      title: 'Tác vụ IT trên cùng CPU: scan 100 ms phồng thành 400 ms — vòng điều khiển chậm đo được',
      body: [
        'Chính sách IT: "máy nào cũng phải cài antivirus". Một AV scan chạy trên chính CPU của PLC lúc giây 10 (mức ~45%, bơm đang nạp), kéo <b>5 giây</b>: metric <b>Chu kỳ scan</b> phồng <b>100 → 400 ms</b> — logic điều khiển chỉ chạy 1/4 tốc độ. Mức trôi tự do trong khoảng đó, phản ứng với biến động chậm hơn 4 lần.',
        'Không tràn trong kịch bản êm này — nhưng hãy giữ con số: <b>một tác vụ tưởng vô hại trên CPU điều khiển làm vòng kín chậm đo được</b>. Với quy trình nhanh (đóng gói 200 chai/phút, cánh tay robot), chậm 4 lần trong 5 s là hủy lô. Nguyên tắc: <b>CPU điều khiển chỉ làm việc điều khiển</b>.',
      ],
      callout: { kind: 'warn', text: '<b>"Chỉ là quét virus" không tồn tại trên PLC</b>. Mọi tác vụ chạy chung CPU với vòng điều khiển là tác vụ điều khiển — phải qua đánh giá tác động (impact assessment).' },
      world: stepWorld({ level: 0.30, demand: 25, itScanAt: 10, itScanSecs: 5, slowFactor: 4 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.scan(w)],
    },
    {
      chapter: 'technique', short: 'Cách làm đúng',
      title: 'Patch đúng kiểu OT: test-bench, cửa sổ bảo trì, rollback — không phải "máy con auto-update"',
      body: [
        'Cùng bản cập nhật, quy trình OT: (1) chạy trên <span class="term">test-bench</span> — bản sao hệ thống, đo scan-time trước/sau: không đổi thì mới qua bước (2); (2) <span class="term">maintenance window</span> — giờ ngừng line có chủ đích, người chứng kiến, kịch bản rollback sẵn sàng; (3) lên production từng thiết bị một, không hàng loạt.',
        'Trong bước này tác vụ được chạy <i>giờ bảo trì</i> — bơm OFF có chủ đích, bình ở mức an toàn: scan vẫn phồng 400 ms trong 5 giây, nhưng <b>không có gì đang chạy để gây hại</b> (metric <b>Nước tràn</b> = 0). Cùng kỹ thuật, khác thời điểm = khác kết quả. Đó là "vận hành giống bảo trì, không giống cập nhật app".',
      ],
      callout: { kind: 'tip', text: '<b>Ba câu hỏi trước khi đụng thiết bị OT</b>: nó đang chạy gì? nếu treo thì thiệt hại gì? quay lại được không? Thiếu một câu là chưa đủ điều kiện triển khai.' },
      world: stepWorld({ level: 0.55, demand: 25, pumpRunning: false, itScanAt: 2, itScanSecs: 5, slowFactor: 4 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.scan(w), METRIC.spill(w)],
    },
    {
      chapter: 'pitfall', short: 'Reboot "cho tươi"',
      title: 'Cạm bẫy: reboot PLC "cho chắc" — 8 giây không ai cầm lái giữa lúc đang nạp',
      body: [
        'Ai đó áp chính sách "restart hàng tuần cho máy khỏe": PLC reboot lúc giây 10 — mức đang <b>70%</b>, bơm đang nạp. Trong <b>8 giây</b> logic không chạy, bơm bị buộc OFF (metric <b>Downtime</b>), mức rơi ~0.5%/s tới <b>66%</b> lúc PLC sống lại.',
        'Và ngược lại với bình chứa kiểu này reboot còn "nhẹ" — đổi thành bơm chữa cháy, hệ thống lạnh, hay lò phản ứng: 8 giây là một sự cố báo chí. Điểm mù của tư duy IT: <b>reboot là hành vi phá hoại trong thế giới mà trạng thái không thể tạm dừng</b>.',
      ],
      callout: { kind: 'warn', text: '<b>Không có "reboot vô hại" trong OT</b>. Mọi restart phải có cửa sổ bảo trì, và câu trả lời cho "nếu nó chết giữa chừng thì sao?" phải là một kịch bản viết ra giấy.' },
      world: stepWorld({ level: 0.55, demand: 25, pumpRunning: true, rebootAt: 10, rebootSecs: 8 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.downtime(w)],
    },
  ],
  en: {
    goals: [
      'IT: "patch + reboot is no big deal" — OT: "restart = a lost batch"',
      'An IT task on the PLC CPU: measurable scan drift → a slower control loop',
      'Pitfall: forcing an IT policy onto OT devices without testing on an offline test-bench',
    ],
    steps: [
      {
        short: 'Two worlds',
        title: 'One plant, two different "physics": servers can restart, a line cannot',
        body: [
          'The water station runs hysteresis 40–80%: pump fills, valve drains, PLC scans every 100 ms. On the IT side of the wall, this is just "a service": a 30-second restart and you are done, 99.9% uptime is enough, roll back if something breaks. On the OT side, <b>a PLC restart = 8 seconds with nobody controlling the pump</b>, a running pharma batch is scrapped, a fermentation batch is a total loss.',
          'This lesson measures that mindset gap precisely: the same "good security policy" (virus scan, patch, periodic reboot) applied to an OT device changes scan time and the output <i>how</i> — in numbers, not feelings.',
        ],
        callout: { text: '<b>IT measures by CIA (confidentiality, integrity, availability); OT measures by AIC — availability first</b>. Same letters, different order = every decision is different.' },
      },
      {
        short: 'AV scan',
        title: 'An IT task on the same CPU: the 100 ms scan swells to 400 ms — a measurably slower control loop',
        body: [
          'IT policy: "every machine must have antivirus". An AV scan runs on the PLC\'s own CPU at second 10 (level ~45%, pump filling) for <b>5 seconds</b>: metric <b>Scan time</b> swells <b>100 → 400 ms</b> — the control logic runs at 1/4 speed. The level drifts freely during that window, responding to changes 4 times more slowly.',
          'No overflow in this gentle scenario — but remember the number: <b>a seemingly harmless task on the control CPU slows the closed loop measurably</b>. On a fast process (bottling 200 bottles/minute, a robot arm), being 4 times slower for 5 s means a scrapped batch. The principle: <b>the control CPU only does control work</b>.',
        ],
        callout: { text: '<b>"It\'s only a virus scan" does not exist on a PLC</b>. Any task sharing the CPU with the control loop is a control task — it must go through an impact assessment.' },
      },
      {
        short: 'The right way',
        title: 'Patching the OT way: test-bench, maintenance window, rollback — not "this machine auto-updates"',
        body: [
          'Same update, OT process: (1) run it on a <span class="term">test-bench</span> — a copy of the system, measure scan time before and after: only if unchanged do you move to step (2); (2) <span class="term">maintenance window</span> — a planned line stop, someone watching, a rollback plan ready; (3) roll out to production one device at a time, never in bulk.',
          'In this step the task runs <i>during the maintenance window</i> — pump deliberately OFF, tank at a safe level: the scan still swells to 400 ms for 5 seconds, but <b>nothing is running that could be harmed</b> (metric <b>Spilled</b> = 0). Same technique, different timing = different result. That is "operating like maintenance, not like an app update".',
        ],
        callout: { text: '<b>Three questions before touching an OT device</b>: what is it running right now? if it hangs, what is the damage? can we roll back? Miss one and you are not cleared to deploy.' },
      },
      {
        short: 'Reboot "to keep it fresh"',
        title: 'Pitfall: rebooting the PLC "just to be safe" — 8 seconds with nobody at the wheel while it is filling',
        body: [
          'Someone applies a "weekly restart keeps machines healthy" policy: the PLC reboots at second 10 — level at <b>70%</b>, pump filling. For <b>8 seconds</b> the logic does not run, the pump is forced OFF (metric <b>Downtime</b>), and the level falls ~0.5%/s to <b>66%</b> when the PLC comes back to life.',
          'And unlike this tank, a reboot here is still "mild" — swap in a fire pump, a refrigeration system, or a reactor: 8 seconds makes headlines. The blind spot of IT thinking: <b>a reboot is an act of sabotage in a world where state cannot be paused</b>.',
        ],
        callout: { text: '<b>There is no "harmless reboot" in OT</b>. Every restart needs a maintenance window, and the answer to "what if it dies halfway through?" must be a scenario written down on paper.' },
      },
    ],
  },
}
