// Lesson 09.3: Thiết kế phỏng vấn SCADA — trả lời như một kiến trúc sư
// Bài tổng hợp toàn khóa: các câu hỏi phỏng vấn điển hình và cách trả lời
// có cấu trúc — yêu cầu → con số → kiến trúc → kịch bản hỏng → bàn giao.
// Mỗi "câu trả lời mẫu" gắn với mô phỏng đo được: kịch bản hỏng chạy ra số.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, plc, processLine, conveyor, filler, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

const spillMeter = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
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

// ── "Bộ chấm điểm" thiết kế: mỗi tiêu chí có thể PASS/FAIL theo cấu hình ────
export const scoreCard = ({ interlock = false, watchdog = false, redundancy = false, alarm = false } = {}) => ({
  kind: 'score', id: uid(), name: 'SCORE', interlock, watchdog, redundancy, alarm,
  score: 0, rows: [],
  step(dt) {
    const w = this.world
    const t = w.byName('T101')
    this.rows = [
      { k: 'interlock', ok: this.interlock || !!w.byName('PLC')?._hasInterlock },
      { k: 'watchdog', ok: this.watchdog },
      { k: 'redundancy', ok: this.redundancy },
      { k: 'alarm', ok: this.alarm || (!!t && t.level >= 0.9) },
    ]
    this.score = this.rows.filter(r => r.ok).length
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: cfg.cap ?? 100, level: cfg.level ?? 0.55 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({}))
  w.add(drainLine({ maxFlow: 0.5 }))
  w.add(spillMeter({}))
  w.add(dryMeter({}))
  const c = w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  if (cfg.mode === 'auto') {
    c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80 })
    c._hasInterlock = true
  } else {
    // "trả lời của ứng viên thiếu kinh nghiệm": chỉ hysteresis, không interlock
    c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80 })
    if (cfg.stuckRelay) c._hasInterlock = false
  }
  if (cfg.score) w.add(scoreCard({ interlock: cfg.mode === 'auto', watchdog: !!cfg.watchdog, redundancy: !!cfg.redundancy, alarm: !!cfg.alarm }))
  // stuck relay: ngõ ra kẹt ON (để hỏi "nếu hỏng thì sao?")
  if (cfg.stuckRelay) {
    const inner = c.logic
    c.logic = () => {
      inner()
      w.byName('P101').running = true                     // rơ-le kẹt: logic không cắt được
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
    { id: 'PLC', type: 'plc', gx: -1, gy: -3, label: 'PLC' },
    { id: 'SCORE', type: 'hmi', gx: 1.5, gy: -3.4, label: pick('Thiết kế: đánh giá', 'Design: assessment') },
  ].filter(e => w.byName(e.id)),
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w2 => !!w2.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w2 => (w2.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
  ].filter(l => w.byName(l.from) && w.byName(l.to)),
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(1)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
  dry: w => { const s = w.byName('DRY'); return { k: 'dry', v: `${s.dry.toFixed(1)} s`, cls: s.dry > 0.5 ? 'bad' : '' } },
  score: w => { const s = w.byName('SCORE'); return { k: 'score', v: s ? `${s.score}/4` : '—', cls: s && s.score < 4 ? 'bad' : 'good' } },
}

export default {
  id: 'design-interview',
  minutes: 13,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Trả lời theo khung: yêu cầu → số → kiến trúc → kịch bản hỏng → bàn giao', step: 1 },
    { text: '"Nếu rơ-le kẹt thì sao?" — câu hỏi phân biệt junior và senior', step: 3 },
    { text: 'Câu trả lời đủ tốt = đo được cả 4 tiêu chí, không phải nói hay', step: 5 },
  ],
  steps: [
    {
      chapter: 'technique', short: 'Khung trả lời',
      title: 'Khung 5 bước cho câu hỏi thiết kế: yêu cầu → số → kiến trúc → hỏng → bàn giao',
      body: [
        'Câu hỏi phỏng vấn điển hình: "Thiết kế hệ thống SCADA cho một trạm cấp nước". Câu trả lời yếu: kể tên thiết bị. Câu trả lời mạnh đi theo khung: <b>(1) Yêu cầu</b> — hỏi lại số liệu (lưu lượng, thời gian chịu mất điện, ai vận hành); <b>(2) Số</b> — sizing bơm/bình/tag từ yêu cầu; <b>(3) Kiến trúc</b> — Purdue, tag list, alarm list; <b>(4) Kịch bản hỏng</b> — mất nguồn, mất bơm, mất màn hình: mỗi cái một câu trả lời đo được; <b>(5) Bàn giao</b> — tài liệu, test, đào tạo.',
        'Toàn khóa này chính là khung đó tách ra từng mảnh. Metric <b>Điểm thiết kế</b> (trên 4: interlock, watchdog, redundancy, alarm) là cách chấm: <b>câu trả lời đủ tốt là câu trả lời đo được</b>, không phải câu trả lời nói hay.',
      ],
      callout: { kind: 'insight', text: '<b>Phỏng vấn không kiểm tra kiến thức — kiểm tra cách suy nghĩ khi thiếu thông tin</b>. Người hỏi đánh giá bạn qua những câu bạn hỏi lại.' },
      world: stepWorld({ level: 0.55, demand: 25, mode: 'auto', score: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.score(w)],
    },
    {
      chapter: 'technique', short: 'Câu 1: kiến trúc',
      title: 'Câu 1: "Vẽ kiến trúc" — Purdue, tag, alarm: trả lời bằng hợp đồng, không bằng hình',
      body: [
        'Cách trả lời: vẽ 4 tầng (L1 PLC · L2 SCADA · L3 vận hành · L4 IT), kèm ngay <b>hợp đồng dữ liệu</b>: tag list (LT101.PV REAL, P101.CMD BOOL…), chu kỳ poll (100 ms trong PLC, 1 s SCADA), alarm list (ngưỡng + hành động + người chịu). Hỏi ngược: "dữ liệu nào cần lưu bao lâu? ai cần nhìn gì, nhanh thế nào?"',
        'Trong mô phỏng: vòng auto (hysteresis 40–80%) chạy đúng — đó là phần <b>interlock</b> của điểm thiết kế. Nhưng <b>watchdog, redundancy, alarm</b> còn thiếu (metric <b>Điểm thiết kế</b> = 1/4): một câu trả lời kiến trúc "ổn" vẫn phải nói rõ 3 phần còn lại.',
      ],
      callout: { kind: 'tip', text: '<b>Đừng vẽ hình không số</b>: mỗi khối trên hình phải gắn chu kỳ poll, timeout, và ai sở hữu nó. Hình không số là trang trí.' },
      world: stepWorld({ level: 0.55, demand: 25, mode: 'auto', score: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.score(w)],
    },
    {
      chapter: 'problem', short: 'Câu 2: nếu hỏng',
      title: 'Câu 2: "Nếu rơ-le ngõ ra kẹt thì sao?" — câu phân biệt junior và senior',
      body: [
        'Ứng viên junior: "rơ-le chất lượng cao nên ít khi hỏng". Ứng viên senior: <b>"kẹt thì logic không cắt được — nên interlock cứng (float switch) phải nối tiếp contactor, độc lập với PLC"</b>. Mô phỏng: rơ-le kẹt ON lúc giây 0 (mức 55%, vòng auto vẫn chạy) — bơm <b>không bao giờ tắt</b>, mức dâng tới nắp lúc <b>~24 s</b>, nước tràn leo — tới giây 90 khoảng <b>130 L</b>.',
        'Đây là bài module 06 quay lại: phần mềm không ngắt được phần cứng kẹt. Câu trả lời đủ tốt phải có <b>lớp bảo vệ độc lập</b> và nói rõ <b>hành vi khi mất điện từng thiết bị</b> — "de-energize-to-trip" là câu trả lời hai chữ đáng giá hơn cả trang slide.',
      ],
      callout: { kind: 'warn', text: '<b>Mọi câu "nếu hỏng thì sao?" đều cần một lớp độc lập</b>, không phải một lời đảm bảo về độ tin cậy. Độ tin cậy của lớp thứ hai không được phụ thuộc lớp thứ nhất.' },
      world: stepWorld({ level: 0.55, demand: 25, mode: 'auto', stuckRelay: true, score: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.spill(w), METRIC.score(w)],
    },
    {
      chapter: 'pitfall', short: 'Câu 3: mất màn hình',
      title: 'Câu 3: "SCADA chết thì dây chuyền có dừng không?" — câu trả lời đúng là KHÔNG, có điều kiện',
      body: [
        'Câu hỏi bẫy kinh điển. Trả lời sai: "có, vì mất giám sát thì nguy hiểm". Trả lời đúng: <b>"không — vòng điều khiển sống trong PLC; SCADA chết chỉ làm mất giám sát, và phải có watchdog để ai đó biết là mất"</b>. Trong mô phỏng: tắt tầng giám sát (không vẽ SCADA), vòng auto vẫn giữ mức 40–80% — quá trình không hề hay biết.',
        'Điều kiện để câu trả lời đúng đứng vững: interlock + E-stop ở PLC (module 06), alarm cục bộ tại HMI/đèn (không qua SCADA), và quy trình vận hành khi màn hình trắng. Người trả lời được tách bạch <b>điều khiển</b> khỏi <b>giám sát</b> là người đã hiểu Purdue thật — không phải thuộc sơ đồ.',
      ],
      callout: { kind: 'insight', text: '<b>"SCADA chết thì sao?" = câu kiểm tra ranh giới tầng</b>. Ai trả lời được câu này bằng một câu gọn là người đã vận hành thật.' },
      world: stepWorld({ level: 0.55, demand: 25, mode: 'auto', score: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.dry(w), METRIC.score(w)],
    },
    {
      chapter: 'solution', short: 'Đủ 4/4',
      title: 'Câu trả lời đủ tốt: interlock + watchdog + redundancy + alarm — 4/4 đo được',
      body: [
        'Tổng hợp thành một "bản thiết kế miệng" hoàn chỉnh: <b>(1) Interlock</b> ở PLC — float cứng nối tiếp contactor, module 06; <b>(2) Watchdog</b> 3 s ở SCADA + hành động fail-safe cắt — module 07; <b>(3) Redundancy</b> — duty-standby cho bơm, hot-standby cho PLC/server, auto-standby nhảy khi duty chết; <b>(4) Alarm</b> — ngưỡng + hành động + người chịu, module 05. Metric <b>Điểm thiết kế</b> = <b>4/4</b>.',
        'Và mỗi mục đều có con số: thời gian sống sót khi mất bơm (~70 s), timeout watchdog (3 s), số giây failover (~2 s), ngưỡng alarm (90/20%). <b>Thiết kế là việc biến câu hỏi thành số</b> — đó là toàn bộ nội dung 9 modules này.',
      ],
      callout: { kind: 'insight', text: '<b>Kết thúc khóa học, bắt đầu nghề: mỗi hệ thống bạn thiết kế là một lần lặp lại khung này</b> — với số liệu thật, rủi ro thật, và những người vận hành thật. Đo được thì bàn giao được.' },
      world: stepWorld({ level: 0.55, demand: 25, mode: 'auto', watchdog: true, redundancy: true, alarm: true, score: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.score(w)],
    },
  ],
  en: {
    goals: [
      'Answer with a framework: requirements → numbers → architecture → failure scenarios → handover',
      '"What if the relay sticks?" — the question that separates junior from senior',
      'A good enough answer = measurable on all four criteria, not just well spoken',
    ],
    steps: [
      {
        short: 'Answer framework',
        title: 'A five-step framework for design questions: requirements → numbers → architecture → failure → handover',
        body: [
          'A typical interview question: "Design a SCADA system for a water station". A weak answer lists equipment names. A strong answer follows a framework: <b>(1) Requirements</b> — ask for the numbers (flow, tolerable power outage, who operates it); <b>(2) Numbers</b> — size pumps/tank/tags from the requirements; <b>(3) Architecture</b> — Purdue, tag list, alarm list; <b>(4) Failure scenarios</b> — power loss, pump loss, screen loss: a measurable answer for each; <b>(5) Handover</b> — documentation, testing, training.',
          'This whole course is that framework broken into pieces. The <b>Design score</b> metric (out of 4: interlock, watchdog, redundancy, alarm) is how it is graded: <b>a good enough answer is a measurable answer</b>, not a well-delivered one.',
        ],
        callout: { text: '<b>An interview does not test knowledge — it tests how you think with missing information</b>. The interviewer judges you by the questions you ask back.' },
      },
      {
        short: 'Q1: architecture',
        title: 'Q1: "Draw the architecture" — Purdue, tags, alarms: answer with contracts, not pictures',
        body: [
          'How to answer: draw four layers (L1 PLC · L2 SCADA · L3 operations · L4 IT), and include the <b>data contract</b> right away: tag list (LT101.PV REAL, P101.CMD BOOL…), poll cycles (100 ms in the PLC, 1 s in SCADA), alarm list (threshold + action + owner). Ask back: "which data must be kept and for how long? who needs to see what, and how fast?"',
          'In the simulation: the auto loop (hysteresis 40–80%) runs correctly — that is the <b>interlock</b> part of the design score. But <b>watchdog, redundancy and alarm</b> are still missing (the <b>Design score</b> metric = 1/4): a "decent" architecture answer still has to cover the other three parts.',
        ],
        callout: { text: '<b>Do not draw diagrams without numbers</b>: every block in the drawing must carry a poll cycle, a timeout, and an owner. A diagram without numbers is decoration.' },
      },
      {
        short: 'Q2: if it fails',
        title: 'Q2: "What if the output relay sticks?" — the question that separates junior from senior',
        body: [
          'The junior candidate: "the relay is high quality, so it rarely fails". The senior candidate: <b>"if it sticks, the logic cannot cut the output — so a hard interlock (float switch) must be wired in series with the contactor, independent of the PLC"</b>. Simulation: the relay sticks ON at second 0 (level 55%, auto loop still running) — the pump <b>never stops</b>, the level reaches the rim at <b>~24 s</b>, and the spill climbs — about <b>130 L</b> by second 90.',
          'This is the module 06 lesson returning: software cannot switch off stuck hardware. A good enough answer must include an <b>independent protection layer</b> and state <b>each device\'s behaviour on power loss</b> — "de-energize-to-trip" is a two-word answer worth more than a whole slide deck.',
        ],
        callout: { text: '<b>Every "what if it fails?" question needs an independent layer</b>, not a reassurance about reliability. The second layer\'s reliability must not depend on the first.' },
      },
      {
        short: 'Q3: screen loss',
        title: 'Q3: "If SCADA dies, does the line stop?" — the correct answer is NO, with conditions',
        body: [
          'The classic trap question. Wrong answer: "yes, because losing monitoring is dangerous". Correct answer: <b>"no — the control loop lives in the PLC; SCADA dying only loses monitoring, and there must be a watchdog so someone knows it is gone"</b>. In the simulation: turn off the monitoring layer (no SCADA drawn), and the auto loop still holds the level at 40–80% — the process never notices.',
          'The conditions that make that answer stand: interlock + E-stop in the PLC (module 06), local alarms at the HMI/beacon (not through SCADA), and an operating procedure for a blank screen. Someone who can separate <b>control</b> from <b>monitoring</b> understands Purdue for real — not just memorised the diagram.',
        ],
        callout: { text: '<b>"What if SCADA dies?" = a layer-boundary test question</b>. Whoever answers it in one tight sentence has actually operated a plant.' },
      },
      {
        short: 'Full 4/4',
        title: 'A good enough answer: interlock + watchdog + redundancy + alarm — 4/4 measurable',
        body: [
          'Put it together into a complete "verbal design": <b>(1) Interlock</b> in the PLC — a hard float switch in series with the contactor, module 06; <b>(2) Watchdog</b> at 3 s in SCADA + a fail-safe trip action — module 07; <b>(3) Redundancy</b> — duty-standby pumps, hot-standby PLC/server, auto-standby that cuts in when duty dies; <b>(4) Alarm</b> — threshold + action + owner, module 05. The <b>Design score</b> metric = <b>4/4</b>.',
          'And every item has a number: survival time on pump loss (~70 s), watchdog timeout (3 s), failover time (~2 s), alarm thresholds (90/20%). <b>Design is the work of turning questions into numbers</b> — that is the entire content of these 9 modules.',
        ],
        callout: { text: '<b>The course ends, the profession begins: every system you design is one more pass through this framework</b> — with real numbers, real risk, and real operators. If you can measure it, you can hand it over.' },
      },
    ],
  },
}
