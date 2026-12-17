// Lesson 01.3: Từ công tắc tay đến tự động hóa
// Thang bậc điều khiển: MAN tại chỗ (tay van/bơm) → MAN từ xa (nút HMI) → AUTO
// (PLC đọc cảm biến + hysteresis giữ dải). Mọi metric đo trực tiếp từ sim.
import { World, tank, pump, valve, plc, processLine, sensor, resetIds, uid } from '../../engine/sim.js'
import { hysteresisLogic } from '../../engine/sim.js'

// ── lesson-local: đếm nước tràn thật = phần bơm đẩy vào vượt quá phần van xả
// thoát ra khi bình đã đầy nắp (net inflow − outflow, đo trực tiếp từ sim) ───
const spillMeter = ({ tankName, pumpName, valveName, maxFlow }) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world, t = w?.byName(tankName), p = w?.byName(pumpName), v = w?.byName(valveName)
    if (t && p && t.level >= 0.999) {
      const net = p.flow() - (v ? v.flow(maxFlow) : 0)
      if (net > 0) this.spilled += net * dt
    }
  },
})

// ── PLC law: trong AUTO, logic chỉ được đọc TÍN HIỆU từ LSL ─────────────────
// hysteresisLogic (sim.js) đọc `tank.level`; ta đưa nó một "bình ảo" whose
// level getter chính là giá trị tín hiệu LSL — luật giữ nguyên, nguồn tin là
// tín hiệu, đúng như PLC thật: nó không bao giờ chạm vào bình vật lý.
const autoLogic = ({ w }) => {
  const sigTank = { get level() { return w.byName('LSL')?.value ?? 0 } }
  const sigWorld = { byName: n => (n === 'T101' ? sigTank : w.byName(n)) }
  return hysteresisLogic({ world: sigWorld, tankName: 'T101', pumpName: 'P101', lo: 0.35, hi: 0.75 })
}

// ── lesson-local HMI: mặt nạ bấm nút — bản thân nó không điều khiển gì,
// mọi lệnh đều phải đi qua PLC. Có mặt trong world để scene gắn trạng thái sống.
const hmiStation = () => ({ kind: 'hmi', id: uid(), name: 'HMI', pressed: false, step() {} })

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.5 }))
  w.add(pump({ name: 'P101', maxFlow: 3.4, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.valveOpen ?? 40 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 1.36 }))
  w.add(sensor({ name: 'LSL', failed: cfg.lslFail ?? false, read: () => w.byName('T101').level }))
  w.add(spillMeter({ tankName: 'T101', pumpName: 'P101', valveName: 'V102', maxFlow: 1.36 }))
  w.add(hmiStation())
  const c = w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  c.mode = cfg.mode ?? 'auto'
  if (c.mode === 'auto') { c.logic = autoLogic({ w }); w.step(0) }   // w.step primes LSL.value before the first scan
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: 2.5, gy: 0, label: 'Tank T101' },
    { id: 'LSL', type: 'sensor', gx: 2.5, gy: -1.6, label: 'LSL · level switch' },
    { id: 'P101', type: 'pump', gx: -1, gy: 1.5, label: 'Pump P101' },
    { id: 'V102', type: 'valve', gx: 5, gy: 1.5, label: 'Valve V102' },
    { id: 'HMI', type: 'hmi', gx: -1, gy: -3.5, label: 'HMI' },
    { id: 'PLC', type: 'plc', gx: 2.5, gy: -3.5, label: 'PLC' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'LSL', to: 'PLC', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', when: w => !!w.byName('P101')?.running },
    { from: 'HMI', to: 'PLC', kind: 'wire', packet: 'data', when: w => w.byName('PLC')?.mode === 'man' },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.95 || t.level <= 0.05 ? 'bad' : '' } },
  mode: w => ({ k: 'mode', v: (w.byName('PLC')?.mode ?? 'man').toUpperCase() }),
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${Math.round(s.spilled)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
}
const metrics = (...keys) => w => keys.map(k => METRIC[k](w))

export default {
  id: 'manual-auto',
  minutes: 8,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Ba bậc điều khiển: MAN tại chỗ → MAN từ xa (HMI) → AUTO có phản hồi', step: 1 },
    { text: 'AUTO = PLC đọc cảm biến + hysteresis giữ mức trong dải 35–75%', step: 3 },
    { text: 'AUTO chỉ tốt khi cảm biến còn sống; AUTO với cảm biến chết còn tệ hơn MAN', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Van bằng tay',
      title: 'Bậc 1 — MAN tại chỗ: đi tới thiết bị và gạt tay',
      body: [
        'Điều khiển thủ công tại chỗ: <b>mode = MAN</b>. Muốn bơm chạy thì phải đi tới <span class="term">P101</span>, gạt công tắc trên tủ; muốn đổi lưu lượng thì xoay tay van <span class="term">V102</span> ngay trên đường ống. Ai ra lệnh, người đó đứng cạnh thiết bị.',
        'Với một bình và một người trực, cách này chạy được. Nhưng người không trực 24/7 — hãy xem điều gì xảy ra với bình bắt đầu 45% khi chỉ có van xả mở 40% và không ai bơm bù.',
      ],
      callout: { kind: 'insight', text: '<b>MAN tại chỗ</b> = quyết định và lực đều ở tay người. Đơn giản, chắc chắn — nhưng không nhân bản được và không có ai trực lúc 3 giờ sáng.' },
      world: stepWorld({ mode: 'man', pumpRunning: false, level: 0.45 }),
      scene: sceneOf, metrics: metrics('level', 'mode', 'pump'),
    },
    {
      chapter: 'problem', short: 'Bình rơi khỏi dải',
      title: 'Không ai gạt công tắc → bình cạn dần',
      body: [
        'Van V102 vẫn xả 40% (0.54 L/s), không ai bật bơm: mức tụt khỏi dải 35–75% và lao về cạn. Toàn nhà máy đợi một người đi gạt công tắc.',
        'Bậc 2 — <b>MAN từ xa</b>: thay vì đi tới tủ, vận hành viên bấm nút <b>Bơm</b> trên <span class="term">HMI</span>; lệnh đi qua PLC tới bơm. Tay vẫn ra quyết định, chân không cần đi nữa. Nhưng bản chất chưa đổi: mỗi giây vẫn cần một người nhìn và bấm đúng lúc — và bước này chưa có ai bấm, nên bình cứ cạn dần trên màn hình HMI.',
      ],
      callout: { kind: 'tip', text: '<b>Remote MAN</b> tiện hơn MAN tại chỗ (người ở phòng điều khiển, an toàn hơn khi khu vực nguy hiểm) — nhưng vẫn là mắt người + tay người, không tự chạy được.' },
      world: stepWorld({ mode: 'man', pumpRunning: false, level: 0.23 }),
      scene: sceneOf, metrics: metrics('level', 'mode', 'pump'),
    },
    {
      chapter: 'solution', short: 'AUTO giữ dải',
      title: 'Bậc 3 — AUTO: PLC đọc LSL, hysteresis giữ dải 35–75%',
      body: [
        'Chuyển <b>mode = AUTO</b> và giao việc cho vòng kín: mỗi 100 ms PLC đọc <span class="term">LSL</span>, chạy luật hysteresis — dưới 35% bật bơm, trên 75% tắt bơm, ở giữa thì giữ nguyên trạng thái (đừng bật/tắt dập dềnh quanh một ngưỡng).',
        'Bình bắt đầu ở 50%, giữa dải, bơm OFF. Mức chậm rãi rơi vì van xả — tới 35% thì bơm tự bật (không ai bấm gì), đẩy ngược lên 75% rồi tự tắt. Người trực chỉ cần nhìn: mức lượn sóng trong dải, <b>mode = AUTO</b>, <b>bơm</b> tự ON/OFF đúng nhịp.',
      ],
      callout: { kind: 'insight', text: '<b>AUTO</b> = người không còn trong vòng lặp: cảm biến làm mắt, PLC làm não, actuator làm tay. Hysteresis tạo khoảng chết 35↔75% để thiết bị không gạt liên tục.' },
      world: stepWorld({ mode: 'auto', pumpRunning: false, level: 0.5 }),
      scene: sceneOf, metrics: metrics('level', 'mode', 'pump'),
    },
    {
      chapter: 'technique', short: 'Vì sao hai ngưỡng',
      title: 'Hai ngưỡng thay vì một: chống dập dềnh thiết bị',
      body: [
        'Thử nghĩ nếu chỉ có một ngưỡng 50%: bật dưới 50, tắt trên 50 — bơm sẽ bật–tắt mỗi vài giây quanh ngưỡng, contactor gõ như bấm điện tử, motor nóng, hỏng sớm. Hiện tượng đó gọi là <span class="term">chattering</span>.',
        'Với hai ngưỡng, cứ qua 35% là bơm chạy <i>liên tục</i> tới 75% mới được nghỉ. Ở đây vòng 35→75→35 mất khoảng 1,5 phút (14 giây bơm, 74 giây xả) — số lần đóng/ngắt giảm gấp trăm lần so với quanh một ngưỡng duy nhất. Cùng nguyên lý, lớn hơn: tank cấp nước thành phố bật bơm theo dải, máy nén điều hòa chạy theo dải.',
      ],
      callout: { kind: 'tip', text: '<b>Hysteresis (deadband)</b>: khoảng lệch giữa ngưỡng bật và ngưỡng tắt. Càng rộng — thiết bị càng ít đóng/ngắt, mức càng dao động nhiều. Chọn dải là bài toán kinh tế: tuổi thiết bị vs độ ổn định.' },
      world: stepWorld({ mode: 'auto', pumpRunning: false, level: 0.36 }),
      scene: sceneOf, metrics: metrics('level', 'mode', 'pump'),
    },
    {
      chapter: 'pitfall', short: 'AUTO mà mắt mù',
      title: 'AUTO với cảm biến chết: còn nguy hiểm hơn cả MAN',
      body: [
        'Cùng cấu hình AUTO, nhưng LSL đứt dây ngay từ lúc cấp nguồn — tín hiệu đóng băng ở 0%. Vòng hysteresis vẫn chạy "chuẩn", chỉ khác một điều: nó chạy trên một con số không bao giờ đổi nữa.',
        'PLC thấy "0% — bình rỗng" → bơm chạy không nghỉ; mực dâng tới nắp, nước tràn ra sàn (metric <b>Nước tràn</b>) — trong khi không có báo động nào, vì theo tín hiệu thì mọi thứ "đang đúng". Chiều ngược lại cũng chết tương tự: cảm biến đóng băng ở giá trị CAO → PLC mãi thấy "trên 75%" → bơm OFF mãi → bình cạn dần. MAN có người nhìn thật; AUTO mù có thiết bị tự tin làm sai — <b>tự động hóa với phản hồi hỏng còn nguy hiểm hơn thủ công</b>.',
      ],
      callout: { kind: 'warn', text: '<b>Từ công tắc tay lên AUTO</b> không phải là bỏ người đi — là đổi vai người: từ tay gạt công tắc sang người giám sát độ tin cậy của cảm biến và kiểm chéo thực địa.' },
      world: stepWorld({ mode: 'auto', lslFail: true, pumpRunning: false, level: 0.5 }),
      scene: sceneOf, metrics: metrics('level', 'mode', 'pump', 'spill'),
    },
  ],
}
