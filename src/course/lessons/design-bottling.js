// Lesson 09.2: Thiết kế dây chuyền chiết rót — cân nhịp, interlock, phế phẩm
// Bài tổng hợp module 01 + 02 + 05: từ "200 chai/phút" tới tốc độ conveyor,
// công suất filler, interlock LL, và thống kê phế phẩm. Thiết kế dây chuyền
// là bài toán cân nhịp: trạm chậm nhất quyết định throughput toàn dây.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, plc, processLine, conveyor, filler, hysteresisLogic, resetIds } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 60, level: cfg.level ?? 0.8 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 0.22, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: 0 }))
  w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: cfg.pumpMax ?? 0.22 }))
  w.add(conveyor({ name: 'C101', running: cfg.lineRunning ?? false, speed: cfg.speed ?? 1, interval: cfg.interval ?? 2.2 }))
  w.add(filler({ name: 'F101', mode: cfg.blind ? 'timer' : 'position', dose: cfg.dose ?? 1, period: cfg.period ?? 2.9 }))
  if (cfg.autoControl) {
    const plcE = w.byName('PLC')
    plcE.logic = hysteresisLogic({
      world: w, tankName: 'T101', pumpName: 'P101',
      lo: cfg.lo ?? 0.25, hi: cfg.hi ?? 0.85, conveyorName: 'C101', LL: 0.15, LLreset: 0.3,
    })
  }
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -4, gy: -2, label: 'Tank T101' },
    { id: 'P101', type: 'pump', gx: -1, gy: -1, label: 'Pump P101' },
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
  const rate = c.produced > 0 ? (c.produced / w.t * 60) : 0
  return [
    { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.15 ? 'bad' : '' },
    { k: 'line', v: c.running ? 'RUN' : 'STOP', cls: c.running ? 'good' : '' },
    { k: 'bottles', v: `${c.filled}/${c.produced}` + (f.wasted ? ` (-${Math.round(f.wasted)}L)` : '') },
    { k: 'rate2', v: isEn() ? `${rate.toFixed(0)} bottles/min` : `${rate.toFixed(0)} chai/phút`, cls: c.produced > 0 && c.filled < c.produced ? 'bad' : 'good' },
  ]
}

export default {
  id: 'design-bottling',
  minutes: 13,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Cân nhịp: trạm chậm nhất quyết định throughput toàn dây', step: 2 },
    { text: 'Interlock LL: tank cạn dừng dây — dừng có chủ đích, phải thiết kế', step: 3 },
    { text: 'Phế phẩm: timer thay position feedback = rót ra sàn đo được', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Từ số liệu bán',
      title: 'Yêu cầu "200 chai/phút" — trạm nào quyết định được con số đó?',
      body: [
        'Khách hàng muốn dây 200 chai/phút. Thiết kế bắt đầu bằng phép chia: 200/phút = <b>mỗi chai 0.3 giây</b> trên toàn dây — tức các trạm phải xử lý từng chai trong 0.3 s hoặc chạy nhiều đầu song song. Trong mô phỏng dây nhỏ này: conveyor phóng chai mỗi 2.2 s, filler chiết 1 L mỗi chai → đo được <b>~24 chai/phút</b> (metric <b>Tốc độ</b>).',
        'Bài học cân nhịp đầu tiên: <b>không thể "hứa" 200 chai/phút</b> nếu trạm chậm nhất (thường là filler hay capper) chỉ làm nổi 24. Nhịp dây = nhịp trạm chậm nhất, chia đều cho số đầu song song — muốn 200 phải gấp ~8 lần hoặc chạy 8 đầu song song.',
      ],
      callout: { kind: 'insight', text: '<b>Throughput dây = nhịp trạm chậm nhất × số đầu song song</b>. Muốn gấp đôi phải gấp đôi đầu máy — hoặc làm trạm chậm nhất nhanh hơn.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, autoControl: true }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'solution', short: 'Cân nhịp',
      title: 'Tank + pump: nguồn cấp phải theo nhịp tiêu thụ, không theo hy vọng',
      body: [
        'Filler "ăn" 1 L mỗi chai — mỗi 2.2 s tức <b>0.45 L/s</b> trung bình. Bơm bù chỉ <b>0.22 L/s</b> — một nửa. Kết quả đo được: mức bình <b>giảm dần</b> (metric <b>Mức bình</b>) trong khi dây vẫn chạy — nguồn đang bị hút cạn từng chút một.',
        'Đây là phép tính sizing trung tâm: <b>lưu lượng nguồn ≥ lưu lượng tiêu thụ trung bình × hệ số an toàn</b>, cộng dung tích bình đủ cho "thời gian đổi bình/đổi mẻ" mà không dừng dây. Thiết kế sai ở đây không nổ ngay — nó khiến dây dừng "vì hết nước" vài lần mỗi ca, và không ai biết vì sao OEE thấp.',
      ],
      callout: { kind: 'tip', text: '<b>Sizing nguồn = tiêu thụ trung bình × hệ số đỉnh + dự trữ</b>. Hệ số đỉnh lấy từ nhịp lấy chai thật, không phải số liệu danh nghĩa trên catalogue.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, autoControl: true, level: 0.8 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Interlock LL',
      title: 'Interlock LL: dừng dây có chủ đích — thiết kế "dừng an toàn" trước khi cần',
      body: [
        'Mức chạm <span class="term">LL</span> 15%: PLC dừng conveyor (metric <b>Dây chuyền</b> = STOP) — filler ngừng "ăn", bơm đuổi kịp, mức lên lại 30% thì dây tự chạy tiếp. Đo được: dây dừng lúc <b>~13 s</b>, lặp lại chu kỳ dừng–chạy <b>~82 s</b> một lần vì nguồn cấp thiếu kinh niên.',
        'Con số thiết kế: khoảng cách giữa <b>LL (15%)</b> và <b>LLreset (30%)</b> là độ trễ hysteresis — quá hẹp thì dây bật/tắt liên tục (chattering), quá rộng thì dành quá nhiều dung tích cho vùng chết. Nhưng chu kỳ dừng lặp lại <b>82 s</b> là lời nhắc: interlock đang bù đắp cho một thiết kế nguồn sai — phải sửa nguồn (bơm to hơn), không phải mừng vì interlock hoạt động tốt.',
      ],
      callout: { kind: 'insight', text: '<b>Interlock không phải "nút dừng khẩn" — là biên làm việc thiết kế</b>. Mỗi interlock cần: ngưỡng, hành động, điều kiện hồi phục, và ai được phép bypass. Interlock kích hoạt thường xuyên = thiết kế nguồn có lỗi.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, autoControl: true, level: 0.18 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'pitfall', short: 'Timer thay sensor',
      title: 'Phế phẩm đo được: rót theo thời gian thay vì vị trí — chai dở + nước đổ sàn',
      body: [
        'Đổi filler sang chế độ <span class="term">timer</span>: rót mỗi 2.9 s theo đồng hồ, bất kể chai có dưới chân hay không. Metric <b>Chai</b> cho thấy hậu quả: 90 giây là <b>12 chai đầy / 36 chai</b> — hai phần ba chai qua dây bị rót thiếu, và <b>~18 L</b> sản phẩm đổ sàn (metric <b>Chai</b> đếm sẵn).',
        'Phép tính thiết kế phế phẩm: mỗi lần rót hỏng = <b>1 L sản phẩm + 1 chai phải rửa lại</b>. Chạy 8 tiếng là hàng trăm lít mất mát — đủ để trả cảm biến vị trí cả năm. Quy tắc thiết kế: <b>mọi hành động cơ khí phải bám vị trí thật (feedback), không bám thời gian dự kiến</b>.',
      ],
      callout: { kind: 'warn', text: '<b>Timer là kẻ lừa theo đồng hồ — sensor là người nhìn thật</b>. Chi phí cảm biến luôn rẻ hơn phế phẩm chạy hàng ngày.' },
      world: stepWorld({ lineRunning: true, pumpRunning: true, blind: true, level: 0.8 }),
      scene: sceneOf, metrics,
    },
  ],
  en: {
    goals: [
      'Line balancing: the slowest station sets the throughput of the whole line',
      'LL interlock: a dry tank stops the line — an intentional stop, and it must be designed',
      'Scrap: a timer instead of position feedback = measurable product on the floor',
    ],
    steps: [
      {
        short: 'From sales numbers',
        title: 'The "200 bottles/minute" requirement — which station decides that number?',
        body: [
          'The customer wants a line at 200 bottles/minute. Design starts with a division: 200/minute = <b>0.3 seconds per bottle</b> across the whole line — meaning stations must handle each bottle in 0.3 s or run several heads in parallel. In this small simulated line: the conveyor releases a bottle every 2.2 s, the filler doses 1 L per bottle → measured <b>~24 bottles/minute</b> (the <b>Line rate</b> metric).',
          'The first line-balancing lesson: <b>you cannot "promise" 200 bottles/minute</b> if the slowest station (usually the filler or capper) only manages 24. Line rate = the rate of the slowest station, spread across the number of parallel heads — to reach 200 you need about 8 times the speed or 8 parallel heads.',
        ],
        callout: { text: '<b>Line throughput = slowest station rate × number of parallel heads</b>. To double it you double the machine heads — or make the slowest station faster.' },
      },
      {
        short: 'Line balancing',
        title: 'Tank + pump: supply must follow consumption, not hope',
        body: [
          'The filler "eats" 1 L per bottle — every 2.2 s, so <b>0.45 L/s</b> on average. The make-up pump supplies only <b>0.22 L/s</b> — half. The measured result: the tank level <b>falls steadily</b> (the <b>Tank level</b> metric) while the line keeps running — the source is being drained little by little.',
          'This is the central sizing calculation: <b>source flow ≥ average consumption × safety factor</b>, plus enough tank volume for the "tank change / batch change" time without stopping the line. A wrong design here does not explode immediately — it makes the line stop "because it ran out of water" a few times per shift, and nobody knows why OEE is low.',
        ],
        callout: { text: '<b>Source sizing = average consumption × peak factor + reserve</b>. Take the peak factor from the real bottle take-off rate, not the nominal number in the catalogue.' },
      },
      {
        short: 'LL interlock',
        title: 'LL interlock: stopping the line on purpose — design the "safe stop" before you need it',
        body: [
          'The level hits <span class="term">LL</span> at 15%: the PLC stops the conveyor (the <b>Line</b> metric = STOP) — the filler stops "eating", the pump catches up, and once the level is back at 30% the line restarts by itself. Measured: the line stops at <b>~13 s</b>, repeating the stop–run cycle <b>~82 s</b> apart because supply is chronically short.',
          'The design numbers: the gap between <b>LL (15%)</b> and <b>LLreset (30%)</b> is hysteresis — too narrow and the line chatters on/off, too wide and you give up too much volume to a dead zone. But the repeating <b>82 s</b> stop cycle is a reminder: the interlock is compensating for a wrong supply design — fix the supply (a bigger pump), do not celebrate that the interlock works well.',
        ],
        callout: { text: '<b>An interlock is not an "emergency stop button" — it is a design operating boundary</b>. Every interlock needs: threshold, action, recovery condition, and who may bypass it. An interlock that trips often = a faulty supply design.' },
      },
      {
        short: 'Timer instead of sensor',
        title: 'Measurable scrap: filling by time instead of position — half-filled bottles and product on the floor',
        body: [
          'Switch the filler to <span class="term">timer</span> mode: it doses every 2.9 s by the clock, whether or not a bottle is underneath. The <b>Bottles</b> metric shows the result: in 90 seconds, <b>12 full bottles / 36 bottles</b> — two thirds of the bottles through the line are underfilled, and <b>~18 L</b> of product goes on the floor (the <b>Bottles</b> metric counts it).',
          'The scrap design calculation: every bad fill = <b>1 L of product + 1 bottle to wash again</b>. Eight hours of running means hundreds of litres lost — enough to pay for the position sensor for a year. Design rule: <b>every mechanical action must follow real position (feedback), not expected time</b>.',
        ],
        callout: { text: '<b>A timer is a clock-driven liar — a sensor is what actually looks</b>. The sensor always costs less than daily scrap.' },
      },
    ],
  },
}
