// Lesson 02.2: Điều khiển bình chứa — open loop vs closed loop
// Open loop (van/bơm cố định) trôi khi nhu cầu đổi; closed loop on/off giữ
// mức trong dải hysteresis. Mọi số liệu đều tính từ mô phỏng thật.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds } from '../../engine/sim.js'

// line xả theo nhu cầu (demand) khỏi bình — van V102
const demandLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 3.6, name = 'demand', id = 'demand' } = {}) => ({
  kind: 'line', id, name,
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.5 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.8, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V101', open: cfg.valveOpen ?? 0 }))          // van chân bơm (demo, thường đóng)
  w.add(valve({ name: 'V102', open: cfg.demand ?? 40 }))            // van xả theo nhu cầu
  w.add(plc({ name: 'PLC', scanMs: cfg.scanMs ?? 100, logic: () => {} }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V101', maxFlow: 3.2 }))
  w.add(demandLine({ valveName: 'V102', tankName: 'T101', maxFlow: 3.6 }))
  w._auto = !!cfg.autoControl
  w._target = (((cfg.lo ?? 0.4) + (cfg.hi ?? 0.6)) / 2) * 100
  if (cfg.autoControl) {
    const c = w.byName('PLC')
    let logic = hysteresisLogic({
      world: w, tankName: 'T101', pumpName: 'P101',
      lo: cfg.lo ?? 0.4, hi: cfg.hi ?? 0.6,
    })
    // disturbance: từ cfg.disturbAt giây, van nhu cầu mở cfg.disturbOpen%
    if (cfg.disturbAt != null) {
      const vOut = w.byName('V102')
      const inner = logic
      logic = () => {
        if (w.t >= cfg.disturbAt) vOut.target = cfg.disturbOpen ?? 100
        inner()
      }
    }
    c.logic = logic
  }
  return w
}
export { makeWorld }

const stepWorld = (cfg) => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'P101', type: 'pump', gx: -4, gy: 1, label: 'Pump P101' },
    { id: 'T101', type: 'tank', gx: 0, gy: 1, label: 'Tank T101' },
    { id: 'V101', type: 'valve', gx: 3.5, gy: -0.6, label: 'V101 vent' },
    { id: 'V102', type: 'valve', gx: 3.5, gy: 2.4, label: 'V102 demand' },
    { id: 'PLC', type: 'plc', gx: 0, gy: -3, label: 'PLC' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => w.byName('P101')?.running },
    { from: 'T101', to: 'V101', kind: 'pipe', when: w => (w.byName('V101')?.open ?? 0) > 1 },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .4 },
  ],
})

const metrics = (w) => {
  const t = w.byName('T101'), p = w.byName('P101'), v = w.byName('V102')
  return [
    { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' },
    { k: 'target', v: `${Math.round(w._target)}%` },
    { k: 'output', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' },
    { k: 'error', v: `${Math.round(Math.abs(50 - t.level * 100))}%` },
    { k: 'demand', v: `${Math.round(v.open)}%` },
    { k: 'mode', v: w._auto ? 'AUTO' : 'MAN' },
  ]
}

export default {
  id: 'tank-control',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Open loop: lệnh cố định — không nhìn kết quả', step: 2 },
    { text: 'Closed loop on/off: hysteresis giữ mức trong dải', step: 4 },
    { text: 'Phản ứng với thay đổi nhu cầu (disturbance)', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Mở van cố định',
      title: 'Open loop: bật bơm rồi… hy vọng',
      body: [
        'Trạm cấp nước cho dây chiết: bình <span class="term">T101</span> 100 lít, bơm <span class="term">P101</span> bơm vào, van <span class="term">V102</span> xả ra dây theo nhu cầu (đang mở 40%).',
        'Cách điều khiển đơn giản nhất: <b>open loop</b> — vận hành viên bật bơm chạy hết công suất rồi đi làm việc khác. PLC không đọc mức bình, chỉ ghi lệnh ON. Bấm chạy và để ý mực nước: dư cung so với cầu, bình lên đều — và không có gì dừng nó.',
      ],
      callout: { kind: 'insight', text: '<b>Open loop</b> = ra lệnh không đo phản hồi. Nhanh, rẻ, không cần cảm biến — nhưng không biết kết quả.' },
      world: stepWorld({ pumpRunning: true, demand: 40, level: 0.5 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'problem', short: 'Nhu cầu tăng',
      title: 'Open loop không biết dừng — bình tràn',
      body: [
        'Bình đã gần đầy (98%) mà bơm vẫn ON — chỉ vài giây sau metric <b>Mức bình</b> kẹt đỏ ở 100%, không ai tắt bơm vì open loop không hề nhìn mức. Trong nhà máy thật, lúc này nước tràn qua miệng bình và <span class="term">alarm</span> mới hú.',
        'Open loop không sai lệnh — nó thiếu <i>phản hồi</i>: không cảm biến, không so sánh với mục tiêu, nên không bao giờ dừng đúng lúc.',
      ],
      callout: { kind: 'warn', text: 'Open loop chỉ "đúng" khi thế giới đứng yên. Không phản hồi thì không ai biết hồ đã đầy — tràn là câu hỏi khi nào, không phải có hay không.' },
      world: stepWorld({ pumpRunning: true, demand: 40, level: 0.98 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'solution', short: 'PLC đo mức',
      title: 'Closed loop on/off: hysteresis 40–60%',
      body: [
        'Bây giờ PLC <b>đọc mức bình</b> mỗi scan và tự quyết định: dưới 40% → bật bơm, trên 60% → tắt. Giữa hai ngưỡng thì giữ nguyên trạng thái.',
        'Đây là vòng điều khiển <b>closed loop</b> kiểu <span class="term">two-position (on/off)</span>. Mức bị kẹp trong dải <span class="term">hysteresis</span> 40–60% — metric <b>Lỗi</b> không vượt quá ~10% so với điểm giữa 50%.',
      ],
      callout: { kind: 'insight', text: '<b>Hysteresis</b>: hai ngưỡng khác nhau cho bật và tắt. Khoảng cách giữa chúng ngăn rơle gõ liên tục (chattering).' },
      world: stepWorld({ autoControl: true, demand: 40, level: 0.5 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Giữ dải bất chấp',
      title: 'Nhu cầu vượt công suất — vòng không tạo thêm nước',
      body: [
        'Cùng cấu hình, nhưng từ giây thứ 10 dây chuyền tăng tốc: van <span class="term">V102</span> mở toang 100% — nhu cầu xả 3.6 l/s, vượt công suất bơm 2.8 l/s.',
        'PLC <i>đo được</i> sự thay đổi này qua mức bình: chạm <b>40%</b> là bơm ON và giữ ON liên tục. Nhưng bơm hết cỡ vẫn thiếu 0.8 l/s — mức tiếp tục rơi về 0 và bơm chạy khô. Đây là giới hạn thật của điều khiển: vòng lặp giỏi <i>phản ứng</i>, nhưng không thể tạo ra nước. Muốn cứu phải giảm tải dây chuyền hoặc tăng công suất cấp.',
      ],
      callout: { kind: 'warn', text: 'Closed loop không hứa giữ được mức trong mọi tình huống. Khi cầu > cung, mọi thuật toán đều thua — phải can thiệp vào <i>hệ</i>, không phải vào tham số.' },
      world: stepWorld({ autoControl: true, demand: 40, level: 0.5, disturbAt: 10, disturbOpen: 100 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'pitfall', short: 'Dải hẹp',
      title: 'Pitfall: dải hẹp 2% — bơm gõ như búa',
      body: [
        'Ai đó "tối ưu" bằng cách thu dải hysteresis còn <b>49–51%</b> — muốn mức chính xác hơn. Kết quả: chu kỳ bật/tắt co từ ~14 giây xuống ~1.5 giây — gần 10 lần nhanh hơn, tức bơm khớp hàm mỗi 1.5 s.',
        'Mỗi lần đóng/ngắt là một cú điện và cơ khí. Chạy vậy cả ngày = đốt <span class="term">contactor</span> và motor. Đây là lỗi <b>chattering</b> kinh điển của điều khiển on/off — dải chết (deadband) là bạn, không phải kẻ thù.',
      ],
      callout: { kind: 'warn', text: 'Đừng thu hẹp dải hysteresis vì "muốn chính xác hơn" — mỗi chu kỳ đóng/ngắt bơm phải trả giá bằng tuổi thọ thiết bị.' },
      world: stepWorld({ autoControl: true, demand: 40, level: 0.5, lo: 0.49, hi: 0.51 }),
      scene: sceneOf, metrics,
    },
  ],
  en: {
    goals: [
      'Open loop: fixed command — no feedback on the result',
      'Closed loop on/off: hysteresis keeps the level within a band',
      'Responding to demand changes (disturbance)',
    ],
    steps: [
      {
        short: 'Fixed valve opening',
        title: 'Open loop: turn on the pump and… hope',
        body: [
          'The water station for the bottling line: <span class="term">T101</span> tank of 100 litres, pump <span class="term">P101</span> filling it, valve <span class="term">V102</span> draining to the line on demand (currently 40% open).',
          'The simplest control method: <b>open loop</b> — the operator switches the pump to full power and goes off to do something else. The PLC never reads the tank level; it only records an ON command. Press start and watch the level: supply exceeds demand, the tank fills steadily — and nothing stops it.',
        ],
        callout: { text: '<b>Open loop</b> = issue a command without measuring feedback. Fast, cheap, no sensor needed — but you never know the result.' },
      },
      {
        short: 'Demand rises',
        title: 'Open loop does not know when to stop — the tank overflows',
        body: [
          'The tank is nearly full (98%) yet the pump is still ON — a few seconds later the <b>Tank level</b> metric sticks red at 100%, and nobody turns the pump off because open loop never looks at the level. In a real plant, water is now spilling over the rim of the tank and only then does the <span class="term">alarm</span> sound.',
          'Open loop does not issue the wrong command — it lacks <i>feedback</i>: no sensor, no comparison with the target, so it never stops at the right moment.',
        ],
        callout: { text: 'Open loop is only "right" when the world stands still. With no feedback nobody knows the tank is full — an overflow is a question of when, not if.' },
      },
      {
        short: 'PLC reads the level',
        title: 'Closed loop on/off: hysteresis 40–60%',
        body: [
          'Now the PLC <b>reads the tank level</b> every scan and decides on its own: below 40% → pump ON, above 60% → OFF. Between the two thresholds it keeps the current state.',
          'This is a <b>closed loop</b> of the <span class="term">two-position (on/off)</span> kind. The level is held within a <span class="term">hysteresis</span> band of 40–60% — the <b>Error</b> metric never exceeds ~10% from the 50% midpoint.',
        ],
        callout: { text: '<b>Hysteresis</b>: two different thresholds for turning on and off. The gap between them prevents the relay from chattering.' },
      },
      {
        short: 'Hold the band anyway',
        title: 'Demand exceeds capacity — the loop cannot create more water',
        body: [
          'Same configuration, but from second 10 the line speeds up: valve <span class="term">V102</span> opens wide to 100% — drain demand 3.6 l/s, above the pump capacity of 2.8 l/s.',
          'The PLC <i>senses</i> this change through the tank level: at <b>40%</b> it turns the pump ON and keeps it ON continuously. But even at full speed the pump is still 0.8 l/s short — the level keeps falling to 0 and the pump runs dry. This is a real limit of control: the loop is good at <i>reacting</i>, but it cannot create water. To fix it you must reduce the line load or increase supply capacity.',
        ],
        callout: { text: 'Closed loop does not promise to hold the level in every situation. When demand > supply, no algorithm wins — you must intervene in the <i>system</i>, not in the parameters.' },
      },
      {
        short: 'Narrow band',
        title: 'Pitfall: narrow 2% band — the pump hammers like a hammer',
        body: [
          'Someone "optimises" by shrinking the hysteresis band to <b>49–51%</b> — hoping for tighter level control. Result: the on/off cycle shrinks from ~14 seconds to ~1.5 seconds — nearly 10 times faster, meaning the pump starts and stops every 1.5 s.',
          'Every close/open is an electrical and mechanical jolt. Run like that all day = burning out the <span class="term">contactor</span> and motor. This is the classic <b>chattering</b> fault of on/off control — the deadband is your friend, not your enemy.',
        ],
        callout: { text: 'Do not narrow the hysteresis band because you "want more accuracy" — every pump on/off cycle is paid for in equipment lifetime.' },
      },
    ],
  },
}
