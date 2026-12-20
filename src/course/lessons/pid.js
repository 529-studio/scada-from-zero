// Lesson 02.3: PID — bình nước không tràn
// P tạo offset, I xoá offset (nhưng vọt lố), D giảm vọt lố.
// Bộ điều khiển thật: pidController() từ engine/control.js, chạy 1 lần mỗi
// scan PLC, driving tốc độ bơm. Mọi số liệu đo từ mô phỏng — không hardcode.
import { World, tank, pump, valve, plc, sensor, resetIds } from '../../engine/sim.js'
import { pidController } from '../../engine/control.js'

// line cấp: bơm P101 đẩy nước vào bình
const pumpLine = ({ tankName = 'T101', pumpName = 'P101', name = 'supply', id = 'supply' } = {}) => ({
  kind: 'line', id, name,
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p) t.inflow += p.flow()
  },
})

// line xả theo nhu cầu (demand) khỏi bình — van V102
const demandLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 3.6, name = 'demand', id = 'demand' } = {}) => ({
  kind: 'line', id, name,
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

const TUNINGS = {
  P:   { kp: 2, ki: 0,   kd: 0 },
  PI:  { kp: 2, ki: 4,   kd: 0 },
  PID: { kp: 2, ki: 4,   kd: 15 },
}

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  const t = w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.3 }))
  const p = w.add(pump({ name: 'P101', maxFlow: 3, running: true, speed: cfg.speed0 ?? 0 }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 40 }))            // van xả theo nhu cầu
  w.add(sensor({ name: 'LT101', read: () => t.level }))
  const s = w.byName('LT101')
  const dt = 0.1
  const c = w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  const L1 = w.add(pumpLine({ tankName: 'T101', pumpName: 'P101' }))
  const L2 = w.add(demandLine({ valveName: 'V102', tankName: 'T101', maxFlow: 3.6 }))
  w._auto = !cfg.manual
  w._peak = t.level * 100
  const sp = cfg.setpoint ?? 60
  w._setpoint = sp
  // demand schedule: từ cfg.disturbBackAt giây, van xả về cfg.disturbBackOpen%
  const vOut = w.byName('V102')
  if (cfg.disturbBackAt != null) {
    const inner = c.logic
    c.logic = () => {
      if (w.t >= cfg.disturbBackAt) vOut.target = cfg.disturbBackOpen ?? 40
      inner()
    }
  }
  if (cfg.manual) {
    // open loop: bơm chạy tốc độ cố định, PLC không làm gì
    const speed = cfg.manual === 'on' ? 1 : 0.5
    c.logic = () => { p.speed = speed }
  } else {
    // closed loop: PID thật chạy mỗi scan, ghi tốc độ bơm 0..100%
    const g = TUNINGS[cfg.tuning ?? 'PID']
    const pid = pidController({
      kp: g.kp, ki: g.ki, kd: g.kd, setpoint: sp,
      outMin: 0, outMax: 100, dt,
      antiWindup: cfg.aw !== false,
    })
    w._pid = pid
    const inner = c.logic
    c.logic = () => {
      const u = pid.update(s.value * 100, dt)   // feedback from the real sensor
      p.speed = u / 100
      inner()
    }
  }
  const trackPeak = c.logic
  c.logic = () => { trackPeak(); w._peak = Math.max(w._peak, t.level * 100) }
  return w
}
export { makeWorld }

const stepWorld = (cfg) => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'P101', type: 'pump', gx: -4, gy: 1, label: 'Pump P101' },
    { id: 'T101', type: 'tank', gx: 0, gy: 1, label: 'Tank T101' },
    { id: 'LT101', type: 'sensor', gx: 1.8, gy: -1.2, label: 'LT101' },
    { id: 'V102', type: 'valve', gx: 3.5, gy: 2.4, label: 'V102 demand' },
    { id: 'PLC', type: 'plc', gx: 0, gy: -3.2, label: 'PLC · PID' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => (w.byName('P101')?.speed ?? 0) > 0.01 },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'LT101', to: 'PLC', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
  ],
})

const metrics = (w) => {
  const t = w.byName('T101'), p = w.byName('P101')
  const lvl = t.level * 100
  const err = w._setpoint - lvl
  const list = [
    { k: 'level', v: `${Math.round(lvl)}%`, cls: lvl >= 99.5 || lvl <= 0.5 ? 'bad' : '' },
    { k: 'setpoint', v: `${Math.round(w._setpoint)}%` },
    { k: 'error', v: `${err >= 0 ? '+' : ''}${Math.round(err)}%` },
    { k: 'output', v: `${Math.round(p.speed * 100)}%` },
    { k: 'peak', v: `${Math.round(w._peak)}%` },
    { k: 'mode', v: w._auto ? 'AUTO' : 'MAN' },
  ]
  if (w._pid) list.push({ k: 'integral', v: `${Math.round(w._pid.integral)}%` })
  return list
}

export default {
  id: 'pid',
  minutes: 12,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'P-only nhanh nhưng để lại offset vĩnh viễn', step: 3 },
    { text: 'I xoá offset — cái giá là vọt lố (overshoot)', step: 4 },
    { text: 'D phanh lại — vọt lố nhỏ hơn, vào đích êm hơn', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Mở hết công suất',
      title: 'Bơm 100% — tràn trước khi kịp tắt',
      body: [
        'Lại là trạm nước: bình <span class="term">T101</span> đang 30%, van xả <span class="term">V102</span> mở 40% (1.44 l/s), mục tiêu giữ mức <b>60%</b>. Cảm biến <span class="term">LT101</span> đo liên tục.',
        'Vận hành viên chọn cách thô nhất: bơm <span class="term">P101</span> chạy 100% tới khi đủ 60% rồi… tự xử. Bơm 3.0 l/s, van lấy 1.44 l/s — bình đầy trong ~45 giây. Xem metric <b>Đỉnh (peak)</b>: mức chạm trần <b>100%</b>, vượt đích <b>40 điểm</b> phần trăm. Không ai kịp tắt trong 45 giây đó.',
      ],
      callout: { kind: 'warn', text: 'Bơm 100% chỉ dừng khi mức <i>đã vượt</i> 60% — và 40% bình còn trống bị lấp trong chớp mắt. Trong nhà máy thật, đó là tràn.' },
      world: stepWorld({ manual: 'on', level: 0.3, demand: 40 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'problem', short: 'Hạ còn 50%',
      title: 'Bơm 50% — càng chạy càng xa đích',
      body: [
        'Hạ bơm xuống 50% cho "nhẹ tay": bơm 1.5 l/s, van lấy 1.62 l/s (nhu cầu 45%) — thiếu 0.12 l/s. Mức không leo mà <i>tụt</i>: sau một phút rơi từ 30% xuống ~23%, và càng chạy càng xa đích 60%.',
        'Vì sao? Muốn đúng 60% phải canh tốc độ chính xác đến từng phần trăm — và canh lại mỗi khi nhu cầu đổi. Đây là giới hạn của điều khiển tay: một con số cố định không thể đúng cho mọi lúc.',
      ],
      callout: { kind: 'insight', text: 'Cân bằng lưu lượng quyết định mức dừng — không phải mục tiêu của bạn. Muốn đúng đích, cần thứ gì đó <b>đo sai lệch</b> và sửa liên tục.' },
      world: stepWorld({ manual: 'half', level: 0.3, demand: 45 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'solution', short: 'P-only',
      title: 'Vòng P: tự động hoá chính cách canh tay đó',
      body: [
        'Bây giờ PLC điều khiển thật: mỗi scan 100 ms, bộ điều khiển <b>P</b> tính <code>output = Kp × error</code> với <code>Kp = 2</code>. Mức thấp → sai lệch lớn → bơm chạy mạnh; mức gần đích → bơm nhả dần.',
        'Kết quả: vòng đáp ứng nhanh, mượt… nhưng metric <b>Lỗi</b> đứng im ở <b>~24%</b> — mức tự sát ở ~36%, cách đích 60% một khoảng vĩnh viễn. Đó là <span class="term">steady-state offset</span>: để bơm bù đúng 1.44 l/s của van, P cần error ≈ 24% tạo ra đúng 48% công suất — không có error thì không có lực bơm.',
      ],
      callout: { kind: 'insight', text: '<b>Offset của P-only không phải lỗi cấu hình</b> — nó là bản chất: P chỉ "biết bơm" khi còn sai lệch. Cân bằng lưu lượng buộc phải còn sai lệch.' },
      world: stepWorld({ tuning: 'P', level: 0.3, demand: 40 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Thêm I',
      title: 'PI: cộng tích phân — offset biến mất',
      body: [
        'Thêm chữ I: <code>output = Kp × error + Ki × ∫error dt</code> với <code>Ki = 4</code>. Mỗi scan, tích phân cộng dồn sai lệch vào ngõ ra — còn sai lệch là còn đẩy. Chừng nào mức chưa tới 60%, ngõ ra còn tăng.',
        'Xem metric <b>Lỗi</b> về đúng <b>0%</b>: mức chạm đích, không còn offset. Nhưng để ý <b>Đỉnh</b>: mức vượt đích chừng <b>4%</b> (peak ~64%) trước khi quay lại. Tích phân "ghi nợ" trong lúc leo dốc — khi tới đích thì đã thừa năng lượng.',
      ],
      callout: { kind: 'tip', text: '<b>I xoá offset bằng cách nhớ</b>: sai lệch kéo dài càng lâu, ngõ ra càng được đẩy. Cái giá của trí nhớ là quán tính — nhìn metric <b>Đỉnh</b>.' },
      world: stepWorld({ tuning: 'PI', level: 0.3, demand: 40 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'technique', short: 'Thêm D',
      title: 'PID: chữ D phanh lại trước đích',
      body: [
        'Thêm chữ D: <code>+ Kd × d(measurement)/dt</code> với <code>Kd = 15</code>. D không quan tâm còn cách bao xa — nó nhìn <b>tốc độ mức đang lên</b> và cắt ngõ ra cho kịp lúc phanh.',
        'So với bước PI: <b>Đỉnh</b> giảm từ ~64% xuống ~63% — vọt lố nhỏ hơn. Trên hệ chậm như bình lớn, D còn đáng giá hơn nữa: nó đón đầu thay vì chờ sai lệch. Đây là vai trò của D: <b>phanh sớm</b> dựa trên xu hướng, không phải chờ overshoot xong mới sửa.',
      ],
      callout: { kind: 'insight', text: '<b>P nhìn hiện tại, I nhìn quá khứ, D nhìn tương lai</b> (theo xu hướng). Trong bài này D đo tốc độ dâng của mức và phanh bơm sớm hơn.' },
      world: stepWorld({ tuning: 'PID', level: 0.3, demand: 40 }),
      scene: sceneOf, metrics,
    },
    {
      chapter: 'pitfall', short: 'Integral windup',
      title: 'Cạm bẫy: tích phân "quấn lên" khi bơm bế tắc',
      body: [
        'Cảnh thực tế: dây chiết lấy nước hết công suất — van <span class="term">V102</span> mở 100% (3.6 l/s) trong khi bơm tối đa 3.0 l/s. Mức rơi từ 60% xuống ~35% dù bơm chạy 100%. Sai lệch dương kéo dài, tích phân cộng dồn <b>không có điểm dừng</b> — metric <b>Tích phân</b> leo tới ~2700%.',
        'Ở giây thứ 30, nhu cầu trở lại 40%. Đống tích phân khổng lồ giữ bơm ở 100% rất lâu: mức leo từ 35% vượt đích và chạm <b>100%</b> — tràn bình, dù cuộc khủng hoảng đã kết thúc từ lâu. Đây là <span class="term">integral windup</span>. Bộ điều khiển thật chống bằng <span class="term">anti-windup</span>: ngừng cộng tích phân khi ngõ ra đã bão hoà — cùng kịch bản đó chỉ vọt lố ~64% (bước trước).',
      ],
      callout: { kind: 'warn', text: 'Windup không hiện ra trên sơ đồ — chỉ hiện trên trend: ngõ ra kẹt 100% quá lâu rồi mức vọt đích. Luôn bật anti-windup khi ngõ ra có giới hạn (luôn có).' },
      world: stepWorld({ tuning: 'PI', level: 0.6, demand: 100, disturbBackAt: 30, disturbBackOpen: 40, aw: false }),
      scene: sceneOf, metrics,
    },
  ],
  en: {
    goals: [
      'P-only is fast but leaves a permanent offset',
      'I removes the offset — at the price of overshoot',
      'D brakes it — smaller overshoot, smoother arrival at target',
    ],
    steps: [
      {
        short: 'Full power',
        title: 'Pump at 100% — overflow before you can switch it off',
        body: [
          'Back at the water station: tank <span class="term">T101</span> is at 30%, drain valve <span class="term">V102</span> is 40% open (1.44 l/s), and the target is to hold the level at <b>60%</b>. Sensor <span class="term">LT101</span> measures continuously.',
          'The operator picks the crudest method: pump <span class="term">P101</span> runs at 100% until the level reaches 60% and then… figure it out. Pump 3.0 l/s, valve takes 1.44 l/s — the tank fills in ~45 seconds. Look at the <b>Peak</b> metric: the level hits the ceiling at <b>100%</b>, overshooting the target by <b>40</b> percentage points. Nobody manages to switch it off within those 45 seconds.',
        ],
        callout: { text: 'A pump at 100% only stops when the level is <i>already above</i> 60% — and the remaining 40% of the tank is filled in a blink. In a real plant, that is an overflow.' },
      },
      {
        short: 'Drop to 50%',
        title: 'Pump at 50% — the longer it runs, the further from target',
        body: [
          'Drop the pump to 50% to "go easy": pump 1.5 l/s, valve takes 1.62 l/s (45% demand) — 0.12 l/s short. The level does not climb but <i>falls</i>: after a minute it drops from 30% to ~23%, and the longer it runs the further it gets from the 60% target.',
          'Why? To hit exactly 60% you must tune the speed to the exact percent — and retune every time demand changes. This is the limit of manual control: one fixed number cannot be right at all times.',
        ],
        callout: { text: 'Flow balance decides the resting level — not your target. To hit the target you need something that <b>measures the error</b> and corrects continuously.' },
      },
      {
        short: 'P-only',
        title: 'P loop: automating the very same manual tuning',
        body: [
          'Now the PLC really takes control: on each 100 ms scan, the <b>P</b> controller computes <code>output = Kp × error</code> with <code>Kp = 2</code>. Low level → large error → pump runs hard; level near target → pump eases off.',
          'Result: the loop responds quickly and smoothly… but the <b>Error</b> metric sits still at <b>~24%</b> — the level settles at ~36%, a permanent gap from the 60% target. That is <span class="term">steady-state offset</span>: to make the pump deliver the valve\'s 1.44 l/s, P needs error ≈ 24% to produce exactly 48% output — no error, no pumping effort.',
        ],
        callout: { text: '<b>P-only offset is not a configuration error</b> — it is inherent: P only "knows how to pump" while an error exists. Flow balance forces an error to remain.' },
      },
      {
        short: 'Add I',
        title: 'PI: add the integral — the offset disappears',
        body: [
          'Add the I term: <code>output = Kp × error + Ki × ∫error dt</code> with <code>Ki = 4</code>. On every scan the integral accumulates error into the output — as long as error remains, the output keeps pushing. Until the level reaches 60%, the output keeps rising.',
          'Watch the <b>Error</b> metric settle to <b>0%</b>: the level reaches target, no offset left. But note the <b>Peak</b>: the level overshoots by about <b>4%</b> (peak ~64%) before coming back. The integral "runs a tab" during the climb — by the time it reaches target there is excess energy.',
        ],
        callout: { text: '<b>I removes offset by remembering</b>: the longer the error persists, the more the output is pushed. The price of memory is inertia — watch the <b>Peak</b> metric.' },
      },
      {
        short: 'Add D',
        title: 'PID: the D term brakes before the target',
        body: [
          'Add the D term: <code>+ Kd × d(measurement)/dt</code> with <code>Kd = 15</code>. D does not care how far away you are — it looks at <b>how fast the level is rising</b> and cuts the output in time to brake.',
          'Compared with the PI step: <b>Peak</b> drops from ~64% to ~63% — smaller overshoot. On a slow system like a large tank, D is even more valuable: it anticipates instead of waiting for error. That is the role of D: <b>braking early</b> based on trend, not waiting for overshoot to happen and then fixing it.',
        ],
        callout: { text: '<b>P looks at the present, I looks at the past, D looks at the future</b> (via trend). In this lesson D measures how fast the level is rising and brakes the pump earlier.' },
      },
      {
        short: 'Integral windup',
        title: 'Pitfall: the integral "winds up" while the pump is stuck',
        body: [
          'A real-world scene: the bottling line draws water at full capacity — valve <span class="term">V102</span> is 100% open (3.6 l/s) while the pump maxes out at 3.0 l/s. The level falls from 60% to ~35% even with the pump at 100%. The positive error persists, and the integral accumulates <b>without any stopping point</b> — the <b>Integral</b> metric climbs to ~2700%.',
          'At second 30, demand returns to 40%. The huge pile of integral keeps the pump at 100% for a long time: the level climbs from 35% past the target and hits <b>100%</b> — tank overflow, even though the crisis ended long ago. This is <span class="term">integral windup</span>. A real controller prevents it with <span class="term">anti-windup</span>: stop integrating once the output is saturated — in the same scenario the overshoot is only ~64% (previous step).',
        ],
        callout: { text: 'Windup does not show up on the diagram — only on the trend: output stuck at 100% for too long, then the level shoots past the target. Always enable anti-windup when the output has limits (it always does).' },
      },
    ],
  },
}
