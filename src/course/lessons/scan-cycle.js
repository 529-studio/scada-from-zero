// Lesson: The scan cycle — Read, Think, Write
// The scene runs on the live sim; each step reconfigures it.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds } from '../../engine/sim.js'

const mkWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: 0.5 }))
  const p = w.add(pump({ name: 'P101', maxFlow: 3.4 }))
  w.add(valve({ name: 'V102', open: 40 }))
  const c = w.add(plc({ name: 'PLC', scanMs: 1000, logic: () => {} }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 3.4 }))
  // standard closed-loop control, applied from step 3 onward
  if (cfg.autoControl) {
    c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: 0.35, hi: 0.75 })
  }
  if (cfg.level != null) { const t = w.byName('T101'); t.level = cfg.level; t.vol = t.cap * cfg.level }
  if (cfg.pumpRunning != null) p.running = cfg.pumpRunning
  if (cfg.scanMs != null) c.scanMs = cfg.scanMs
  if (cfg.stuckValve) { const v = w.byName('V102'); v.stuck = true; v.open = 0 }
  return w
}
export { mkWorld as makeWorld }

// step factories: each step owns its full initial state (no cross-step leakage)
const stepWorld = (cfg) => () => mkWorld(cfg)

// scene spec builder: fixed layout, states pulled from live sim.
// `when` decides if the link shows moving packets this frame.
const sceneOf = () => ({
  entities: [
    { id: 'P101', type: 'pump', gx: -3, gy: 2, label: 'Pump P101' },
    { id: 'T101', type: 'tank', gx: 3, gy: 2, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 6, gy: 0.4, label: 'Valve V102' },
    { id: 'PLC', type: 'plc', gx: 0, gy: -3, label: 'PLC' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => w.byName('P101').running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => w.byName('V102').open > 1 && !w.byName('V102').stuck },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .4 },
    { from: 'PLC', to: 'V102', kind: 'wire', packet: 'data', rate: .4 },
  ],
})

const metrics = (w) => [
  { k: 'level', v: `${Math.round(w.byName('T101').level * 100)}%`, cls: w.byName('T101').level > 0.9 || w.byName('T101').level < 0.08 ? 'bad' : '' },
  { k: 'pump', v: w.byName('P101').running ? 'ON' : 'OFF', cls: w.byName('P101').running ? 'good' : '' },
  { k: 'scan', v: `${w.byName('PLC').scanMs} ms` },
  { k: 'scans', v: String(w.byName('PLC').scans) },
]

export default {
  id: 'scan-cycle',
  minutes: 8,
  level: 'beginner',
  makeWorld: mkWorld,
  goals: [
    { text: 'PLC không chạy liên tục — nó lặp một chu kỳ 3 pha', step: 2 },
    { text: 'Đọc inputs → Nghĩ logic → Ghi outputs', step: 2 },
    { text: 'Chu kỳ càng chậm, phản ứng với sự cố càng trễ', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Ai điều khiển?',
      title: 'Một bình, một bơm, một van — và không ai điều phối',
      body: [
        'Đây là một mảnh nhỏ của nhà máy: bơm <span class="term">P101</span> đẩy nước vào bình <span class="term">T101</span>, van <span class="term">V102</span> xả ra dây chiết. Ai quyết định khi nào bơm chạy?',
        'Chỉ có bạn — bằng tay. Hãy xem điều gì xảy ra nếu bình đầy mà không ai tắt bơm.',
      ],
      callout: { kind: 'warn', text: 'Bình tràn = nước đổ ra sàn = dừng dây chuyền.' },
      run(w) { w.byName('P101').running = true },
      world: stepWorld({ pumpRunning: true }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'problem', short: 'Bình tràn',
      title: 'Không ai tắt bơm — bình tràn',
      body: [
        'Mực nước vượt 90%… rồi tràn. Trong nhà máy thật, đây là lúc <span class="term">alarm</span> hú và vận hành viên chạy tới.',
        'Vậy thiết bị nào "nhìn" được mức nước và ra quyết định kịp thời? → PLC.',
      ],
      callout: { kind: 'insight', text: '<b>PLC</b> (Programmable Logic Controller) là máy tính công nghiệp chịu rung, bụi, nhiệt — chạy 24/7 trong tủ điện.' },
      world: stepWorld({ pumpRunning: true, level: 0.85 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'solution', short: 'PLC vào cuộc',
      title: 'PLC lặp vô hạn: Đọc → Nghĩ → Ghi',
      body: [
        'PLC không "quan sát liên tục". Nó lặp một <span class="term">chu kỳ scan</span> với 3 pha:',
        '<b>1. Đọc (Read)</b> — chụp nhanh mọi input: mức bình, trạng thái van.<br><b>2. Nghĩ (Think)</b> — chạy chương trình: <code>IF level &lt; 30% THEN bật bơm</code>.<br><b>3. Ghi (Write)</b> — đẩy lệnh ra outputs: chạy/dừng bơm, mở/đóng van.',
        'Rồi lặp lại — ở đây 1 lần mỗi giây. Hãy theo dõi 3 pha trên PLC và bơm phản ứng đúng lúc.',
      ],
      callout: { kind: 'tip', text: 'Giữa 2 lần Đọc, PLC "mù" — nó hành động theo ảnh chụp cũ. Đây là nguồn gốc nhiều sự cố hay.' },
      world: stepWorld({ autoControl: true, level: 0.5 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Scan nhanh hơn',
      title: 'Chu kỳ 100 ms — phản ứng gần như tức thì',
      body: [
        'Giảm chu kỳ scan xuống 100 ms: bơm được bật/tắt gần như ngay khi nước vượt ngưỡng. Bình giữ được trong dải 35–75%.',
        'Nhưng scan nhanh = tốn CPU nhiều hơn. PLC thật thường scan 1–10 ms cho logic khẩn, 100 ms–1 s cho các việc chậm.',
      ],
      callout: { kind: 'tip', text: '<b>Scan time</b> hiển thị trên metric là cấu hình; thời gian scan <i>thật</i> còn phụ thuộc độ dài chương trình.' },
      world: stepWorld({ autoControl: true, level: 0.5, scanMs: 100 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'pitfall', short: 'Giữa 2 lần đọc',
      title: 'Sự cố xảy ra "đúng lúc" PLC đang nghĩ',
      body: [
        'Bây giờ van V102 bị kẹt đóng (hãy quan sát packet dừng): nước vẫn vào nhưng không thoát ra. PLC chỉ phát hiện được ở lần Đọc <i>tiếp theo</i> — tối đa 1 chu kỳ trễ.',
        'Với chu kỳ 100 ms, trễ không đáng kể. Với chu kỳ 2 s cho 1 bình nhỏ, đó là cả một vũng nước.',
      ],
      callout: { kind: 'warn', text: 'Mọi phản ứng của PLC đều trễ tối thiểu 1 chu kỳ scan. Thiết kế an toàn (E-stop, interlock) phải tính trễ này.' },
      world: stepWorld({ autoControl: true, level: 0.6, scanMs: 100, stuckValve: true, pumpRunning: true }),
      scene: sceneOf, metrics,
    },
  ],
  en: {
    goals: [
      'The PLC does not run continuously — it repeats a 3-phase cycle',
      'Read inputs → Think logic → Write outputs',
      'The slower the cycle, the later the reaction to a fault',
    ],
    steps: [
      {
        short: 'Who is in control?',
        title: 'One tank, one pump, one valve — and nobody coordinating',
        body: [
          'This is a small piece of the plant: pump <span class="term">P101</span> pushes water into tank <span class="term">T101</span>, and valve <span class="term">V102</span> drains it to the filling line. Who decides when the pump runs?',
          'Only you — by hand. Watch what happens if the tank fills up and nobody turns off the pump.',
        ],
        callout: { text: 'Tank overflow = water on the floor = line stopped.' },
      },
      {
        short: 'Tank overflow',
        title: 'Nobody turns off the pump — the tank overflows',
        body: [
          'The level passes 90%… then overflows. In a real plant, this is when the <span class="term">alarm</span> sounds and the operator comes running.',
          'So which device can "see" the level and decide in time? → The PLC.',
        ],
        callout: { text: '<b>PLC</b> (Programmable Logic Controller) is an industrial computer built to withstand vibration, dust, and heat — running 24/7 in a control cabinet.' },
      },
      {
        short: 'The PLC steps in',
        title: 'The PLC loops forever: Read → Think → Write',
        body: [
          'The PLC does not "observe continuously". It repeats a <span class="term">scan cycle</span> with 3 phases:',
          '<b>1. Read</b> — snapshot every input: tank level, valve state.<br><b>2. Think</b> — run the program: <code>IF level &lt; 30% THEN turn pump ON</code>.<br><b>3. Write</b> — push commands to the outputs: start/stop the pump, open/close the valve.',
          'Then repeat — here once per second. Watch the 3 phases on the PLC and the pump reacting right on time.',
        ],
        callout: { text: 'Between two Reads, the PLC is "blind" — it acts on the old snapshot. This is the source of many familiar incidents.' },
      },
      {
        short: 'Faster scan',
        title: '100 ms cycle — near-instant reaction',
        body: [
          'Cut the scan cycle to 100 ms: the pump switches on/off almost as soon as the level crosses a threshold. The tank stays within the 35–75% band.',
          'But a fast scan = more CPU load. Real PLCs typically scan 1–10 ms for urgent logic, 100 ms–1 s for slow tasks.',
        ],
        callout: { text: 'The <b>Scan time</b> shown in the metrics is the configuration; the <i>actual</i> scan time also depends on program length.' },
      },
      {
        short: 'Between two reads',
        title: 'A fault happens "right while" the PLC is thinking',
        body: [
          'Now valve V102 is stuck closed (watch the packet stop): water still flows in but cannot get out. The PLC can only detect it on the <i>next</i> Read — up to 1 cycle of delay.',
          'With a 100 ms cycle, the delay is negligible. With a 2 s cycle on a small tank, that is a whole puddle of water.',
        ],
        callout: { text: 'Every PLC reaction is delayed by at least 1 scan cycle. Safety design (E-stop, interlock) must account for this delay.' },
      },
    ],
  },
}
