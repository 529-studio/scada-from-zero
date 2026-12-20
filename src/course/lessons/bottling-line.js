// Lesson 01.1: Một dây chuyền chiết rót hoạt động thế nào?
// Bottling line: conveyor + filler + capper — bottles flow left to right.
import { World, tank, pump, valve, plc, processLine, conveyor, filler, hysteresisLogic, resetIds } from '../../engine/sim.js'

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 60, level: cfg.level ?? 0.8 }))
  // pump refills SLOWER than the filler draws (filler ~1 L per 2.2 s ≈ 0.45 L/s
  // vs pump 0.22 L/s) so the tank visibly drains during the lesson
  w.add(pump({ name: 'P101', maxFlow: 0.22, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: 0 }))        // demo line: no side outlet
  w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 0.22 }))
  const c = w.add(conveyor({ name: 'C101', running: cfg.lineRunning ?? false }))
  w.add(filler({ name: 'F101', mode: cfg.blind ? 'timer' : 'position', dose: 1, period: 2.9 }))
  if (cfg.autoControl) {
    const plcE = w.byName('PLC')
    plcE.logic = hysteresisLogic({
      world: w, tankName: 'T101', pumpName: 'P101',
      lo: 0.25, hi: 0.85, conveyorName: 'C101', LL: 0.15, LLreset: 0.3,
    })
  }
  return w
}
export { makeWorld }

const stepWorld = (cfg) => () => makeWorld(cfg)

// scene: draw the line; bottle dots rendered as entities with dynamic x
const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -4, gy: -2, label: 'Tank T101' },
    { id: 'P101', type: 'pump', gx: -1, gy: -1, label: 'Pump' },
    { id: 'C101', type: 'conveyor', gx: 1, gy: 2, label: 'Conveyor C101' },
    { id: 'F101', type: 'valve', gx: 1, gy: 1.2, label: 'Filler F101' },
    { id: 'PLC', type: 'plc', gx: -1, gy: -4, label: 'PLC' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => w.byName('P101')?.running },
    { from: 'T101', to: 'F101', kind: 'pipe', when: w => (w.byName('F101')?.busy ?? 0) > 0 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .4 },
    { from: 'PLC', to: 'C101', kind: 'wire', packet: 'data', rate: .4 },
    { from: 'PLC', to: 'F101', kind: 'wire', packet: 'data', rate: .4 },
  ],
})

const metrics = w => {
  const t = w.byName('T101'), c = w.byName('C101'), p = w.byName('P101'), f = w.byName('F101')
  return [
    { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.15 ? 'bad' : '' },
    { k: 'line', v: c.running ? 'RUN' : 'STOP', cls: c.running ? 'good' : '' },
    { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' },
    { k: 'bottles', v: `${c.filled}/${c.produced}` + (f.wasted ? ` (-${Math.round(f.wasted)}L)` : '') },
  ]
}

export default {
  id: 'bottling-line',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Dây chuyền = các trạm nối tiếp: chiết → ghép nắp → đóng thùng', step: 2 },
    { text: 'Mỗi trạm là các actuator được PLC điều phối theo nhịp', step: 3 },
    { text: 'Tank cấp cho filler — hết nước thì cả dây dừng', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Tay không kịp',
      title: 'Chiết rót bằng tay: chậm và không đều',
      body: [
        'Một nhà máy nước giải khát cần chiết hàng nghìn chai mỗi giờ. Làm tay: một người giữ vòi, một người đặt chai, một người đậy nắp — mỗi chai mất ~10 giây và mực nước mỗi chai một khác.',
        'Hãy nhìn cách dây chuyền tự động thay thế cả ba người: <span class="term">conveyor</span> chở chai đi qua các trạm, mỗi trạm làm đúng một việc.',
      ],
      callout: { kind: 'insight', text: '<b>Dây chuyền chiết rót</b> là chuỗi các trạm (stations) nối tiếp trên băng tải. Tốc độ dây = số chai/giờ.' },
      world: stepWorld({}),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'solution', short: 'Băng tải chạy',
      title: 'Conveyor: xương sống của dây chuyền',
      body: [
        'Bấm chạy: <span class="term">C101</span> trở đi, chai trống được đưa vào từ đầu dây và trôi qua từng trạm. Đây mới chỉ là "đường", chưa có gì được làm — nhưng đã thấy bài toán đầu tiên: chai đi quá nhanh qua trạm chiết thì chưa kịp đầy.',
        'Mỗi trạm cần biết "khi nào có chai dưới chân mình" — đó là việc của cảm biến + PLC, sẽ thấy ở bước sau.',
      ],
      callout: { kind: 'tip', text: 'Tốc độ băng tải công nghiệp thật: 20–80 m/phút, tức hàng trăm chai mỗi phút.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Trạm chiết',
      title: 'Filler: chiết đúng mực, đúng nhịp',
      body: [
        'Trạm chiết <span class="term">F101</span> nhận lệnh từ PLC: khi cảm biến thấy chai ở vị trí, nó mở van rót trong đúng <code>nhịp</code> rồi đóng. Chai rời trạm đã đầy.',
        'Nước rót ra từ <b>T101</b> — bơm P101 bù liên tục. Hãy theo dõi mực bình giảm dần khi dây chạy: filler "ăn" từ bình nhiều hơn bơm bù được.',
      ],
      callout: { kind: 'warn', text: 'Nếu tank cạn giữa dây chuyền → chai bị rót dở. Nhà máy thật có cảm biến mức thấp (LL) sẽ SLOW DOWN hoặc STOP dây trước khi cạn.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, autoControl: true, level: 0.8 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Hết nước',
      title: 'Tank chạm LL — PLC tự dừng dây',
      body: [
        'Bây giờ bình bắt đầu ở mức thấp và bơm bù chậm hơn filler rót. Mực nước chạm <span class="term">LL</span> (level low 15%), PLC buộc phải dừng conveyor — dừng có chủ đích, không phải sự cố. Chú ý metric <b>Dây chuyền</b> chuyển STOP khi mức xuống ~15%.',
        'Đây là lần đầu bạn thấy <b>liên kết giữa các phần</b>: mức tank (module 02) quyết định vận hành dây chuyền (module 01). SCADA chính là thứ nhìn thấy được mối liên kết đó trên một màn hình.',
      ],
      callout: { kind: 'insight', text: '<b>Interlock</b>: điều kiện "KHÔNG được chạy nếu…". Ví dụ này: không chạy dây khi tank < LL.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, autoControl: true, level: 0.18 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'pitfall', short: 'Quên cảm biến',
      title: 'Không có position sensor: chai dở ngay',
      body: [
        'Cùng một dây, nhưng filler rót theo <i>thời gian</i> thay vì theo <i>vị trí</i> — chai chưa tới chỗ đã bị rót ra ngoài, chai tới nơi thì trống.',
        'Kết quả: đếm <b>bottles</b> tăng nhưng tỉ lệ chai đầy thấp. Trong nhà máy thật, đây là lỗi lập trình PLC kinh điển: dùng timer thay vì <span class="term">position feedback</span> từ cảm biến.',
      ],
      callout: { kind: 'warn', text: 'Quy tắc: hành động cơ khí phải bám theo vị trí thật (sensor), không bám theo thời gian dự kiến.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, autoControl: true, blind: true, level: 0.8 }),
      scene: sceneOf, metrics,
    },
  ],
  en: {
    goals: [
      'A line = stations in series: fill → cap → case packing',
      'Each station is a set of actuators coordinated by the PLC in rhythm',
      'The tank feeds the filler — when water runs out, the whole line stops',
    ],
    steps: [
      {
        short: 'Hands cannot keep up',
        title: 'Manual filling: slow and uneven',
        body: [
          'A soft drink plant needs to fill thousands of bottles per hour. By hand: one person holds the nozzle, one places the bottle, one puts on the cap — each bottle takes ~10 seconds and the level in every bottle is different.',
          'Look at how an automated line replaces all three people: a <span class="term">conveyor</span> carries bottles past the stations, and each station does exactly one job.',
        ],
        callout: { text: '<b>A bottling line</b> is a chain of stations in series on a conveyor. Line speed = bottles/hour.' },
      },
      {
        short: 'Conveyor runs',
        title: 'Conveyor: the backbone of the line',
        body: [
          'Press run: <span class="term">C101</span> starts, empty bottles enter from the start of the line and drift past each station. This is only the "road", nothing is being done yet — but you can already see the first problem: if a bottle passes the filler too fast, it is not full yet.',
          'Each station needs to know "when a bottle is in front of it" — that is the job of sensors + PLC, which you will see in the next step.',
        ],
        callout: { text: 'Real industrial conveyor speed: 20–80 m/min, which means hundreds of bottles per minute.' },
      },
      {
        short: 'Filling station',
        title: 'Filler: right level, right rhythm',
        body: [
          'The filling station <span class="term">F101</span> receives commands from the PLC: when the sensor sees a bottle in position, it opens the fill valve for the right <code>rhythm</code> and then closes it. The bottle leaves the station full.',
          'Water comes from <b>T101</b> — pump P101 refills it continuously. Watch the tank level drop as the line runs: the filler "eats" more from the tank than the pump can replace.',
        ],
        callout: { text: 'If the tank runs dry mid-line → bottles get half-filled. A real plant has a low-level sensor (LL) that will SLOW DOWN or STOP the line before it runs dry.' },
      },
      {
        short: 'Out of water',
        title: 'Tank hits LL — the PLC stops the line',
        body: [
          'Now the tank starts at a low level and the pump refills slower than the filler draws. The level reaches <span class="term">LL</span> (level low 15%), and the PLC is forced to stop the conveyor — a deliberate stop, not a fault. Notice the <b>Line</b> metric switches to STOP when the level drops to ~15%.',
          'This is the first time you see a <b>link between sections</b>: the tank level (module 02) decides how the line runs (module 01). SCADA is exactly what makes that link visible on one screen.',
        ],
        callout: { text: '<b>Interlock</b>: a condition "MUST NOT run if…". In this example: do not run the line when the tank < LL.' },
      },
      {
        short: 'Forgot the sensor',
        title: 'No position sensor: bottles are half-filled right away',
        body: [
          'Same line, but the filler doses by <i>time</i> instead of by <i>position</i> — water pours out before the bottle arrives, and the bottle in place stays empty.',
          'Result: the <b>bottles</b> count goes up but the full-bottle rate is low. In a real plant, this is a classic PLC programming mistake: using a timer instead of <span class="term">position feedback</span> from a sensor.',
        ],
        callout: { text: 'Rule: a mechanical action must follow the real position (sensor), not the expected time.' },
      },
    ],
  },
}
