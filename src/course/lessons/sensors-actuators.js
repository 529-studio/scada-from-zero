// Lesson 01.2: Sensor & Actuator — mắt và tay sai của PLC
// Cảm biến biến trạng thái vật lý thành tín hiệu; actuator biến ngõ ra PLC thành chuyển động.
// Mọi luật PLC dưới đây chỉ được đọc TÍN HIỆU từ sensor — không bao giờ đọc trực tiếp tank:
// thế giới mà PLC biết là thế giới của tín hiệu, đúng bằng (hoặc sai bằng) cảm biến.
import { World, tank, pump, valve, plc, processLine, conveyor, filler, sensor, resetIds, uid } from '../../engine/sim.js'

// ── lesson-local instrument: sản phẩm đẩy vào khi bình đã đầy nắp là nước trên
// sàn — đo trực tiếp từ mô phỏng mỗi tick, không phải con số gán sẵn. ─────────
const spillMeter = ({ tankName, pumpName, valveName, maxFlow }) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world, t = w?.byName(tankName), p = w?.byName(pumpName), v = w?.byName(valveName)
    if (t && p && t.level >= 0.999) {
      const net = p.flow() - (v ? v.flow(maxFlow) : 0)   // true overflow = inflow − outflow
      if (net > 0) this.spilled += net * dt
    }
  },
})

// ── PLC law viết chỉ theo TÍN HIỆU: LSL báo gì thì đó là toàn bộ sự thật ─────
const autoLogic = ({ w, lo = 0.35, hi = 0.75, LL = 0.15, LLreset = 0.3 }) => () => {
  const s = w.byName('LSL'), p = w.byName('P101'), c = w.byName('C101')
  if (!s || !p) return
  if (s.value < lo) p.running = true            // output Q0.0 → bơm
  if (s.value > hi) p.running = false
  if (c) {                                       // interlock có chốt, chống chattering
    if (s.value <= LL) { c.running = false; c._tripped = true }
    else if (c._tripped && s.value > LLreset) c._tripped = false
    else if (!c._tripped && !c.running && s.value > LLreset) c.running = true
  }
}

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 60, level: cfg.level ?? 0.5 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpFlow ?? 2.4, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.valveOpen ?? 40 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 1.0 }))
  w.add(conveyor({ name: 'C101', running: cfg.lineRunning ?? false }))
  w.add(filler({ name: 'F101', mode: 'position', dose: 1, period: 2.9 }))
  // sensors — đôi mắt duy nhất mà PLC có
  w.add(sensor({ name: 'LSL', failed: cfg.lslFail ?? false, read: () => w.byName('T101').level }))
  w.add(sensor({ name: 'BPS', read: () =>
    (w.byName('C101')?.bottles ?? []).some(b => Math.abs(b.x - 0.35) < 0.04) ? 1 : 0 }))
  w.add(spillMeter({ tankName: 'T101', pumpName: 'P101', valveName: 'V102', maxFlow: 1.0 }))
  const c = w.add(plc({ name: 'PLC', scanMs: 100, logic: () => {} }))
  c.mode = cfg.mode ?? 'auto'
  if (cfg.welded) c.logic = () => { w.byName('P101').running = true }   // ngõ ra bị kẹt ON
  else if (c.mode === 'auto') c.logic = autoLogic({ w })
  w.step(0)   // prime sensors: LSL/BPS snapshot the initial level before the first scan
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

// scene: dây chuyền thu nhỏ — sensor bám lên bình & trạm chiết, PLC ở giữa
const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -4, gy: 0, label: 'Tank T101' },
    { id: 'LSL', type: 'sensor', gx: -4, gy: -1.6, label: 'LSL · level switch' },
    { id: 'P101', type: 'pump', gx: -1.5, gy: 1.5, label: 'Pump P101' },
    { id: 'V102', type: 'valve', gx: 1, gy: 1.5, label: 'Valve V102' },
    { id: 'F101', type: 'valve', gx: 3, gy: 1.2, label: 'Filler F101' },
    { id: 'BPS', type: 'sensor', gx: 3, gy: -0.3, label: 'BPS · bottle prox' },
    { id: 'C101', type: 'conveyor', gx: 3.5, gy: 2.8, label: 'Conveyor C101' },
    { id: 'PLC', type: 'plc', gx: -1.5, gy: -3.5, label: 'PLC' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'T101', to: 'F101', kind: 'pipe', when: w => (w.byName('F101')?.busy ?? 0) > 0 },
    { from: 'LSL', to: 'PLC', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'BPS', to: 'PLC', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', when: w => !!w.byName('P101')?.running },
    { from: 'PLC', to: 'C101', kind: 'wire', packet: 'data', when: w => !!w.byName('C101')?.running },
  ],
})

const pct = v => `${Math.round(v * 100)}%`
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: pct(t.level), cls: t.level >= 0.95 || t.level <= 0.05 ? 'bad' : '' } },
  sensor: w => { const s = w.byName('LSL'); return { k: 'sensor', v: pct(s.value), cls: s.failed ? 'bad' : '' } },
  prox: w => ({ k: 'prox', v: w.byName('BPS').value > 0.5 ? '1' : '0' }),
  output: w => { const p = w.byName('P101'); return { k: 'output', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  line: w => { const c = w.byName('C101'); return { k: 'line', v: c.running ? 'RUN' : 'STOP', cls: c.running ? 'good' : '' } },
  flow: w => ({ k: 'flow', v: `${w.byName('P101').flow().toFixed(1)} L/s` }),
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${Math.round(s.spilled)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
}
const metrics = (...keys) => w => keys.map(k => METRIC[k](w))

export default {
  id: 'sensors-actuators',
  minutes: 9,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Cảm biến biến vật lý thành tín hiệu: LSL (mức), BPS (gần chai), công tắc áp', step: 1 },
    { text: 'Actuator biến ngõ ra thành chuyển động: bơm, van, motor — mù và tuyệt đối nghe lệnh', step: 3 },
    { text: 'Cảm biến chết → PLC quyết định sai; lệnh mà không có phản hồi thì không biết đúng/sai', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'PLC không có mắt',
      title: 'PLC là người mù: nó chỉ được thấy tín hiệu',
      body: [
        'PLC không nhìn thấy nước, không nhìn thấy chai. Mọi thứ nó biết về thế giới vật lý đều đi qua <b>cảm biến</b> — thiết bị biến trạng thái vật lý thành tín hiệu điện. Scene này có hai cái: <span class="term">LSL</span>, công tắc mức trên bình T101, và <span class="term">BPS</span>, cảm biến gần hồng ngoại tại trạm chiết — bật 1 khi có chai đi qua. (Trên đường ống còn có công tắc áp, cùng nguyên lý: vật lý → tín hiệu.)',
        'Nhìn metric: <b>Tín hiệu LSL</b> luôn bằng <b>Mức bình</b> — cảm biến đang kể lại sự thật cho PLC. Phía ngõ ra, <b>bơm P101</b>, <b>van V102</b> và <b>motor C101</b> là các <b>actuator</b>: biến tín hiệu thành dòng nước, góc mở, chuyển động. Hiện tại chưa có luật nào — PLC nhận tín hiệu nhưng không ai ra lệnh, và mức cứ rơi.',
      ],
      callout: { kind: 'insight', text: '<b>Cảm biến</b> = vật lý → tín hiệu (ngõ vào). <b>Actuator</b> = tín hiệu → chuyển động (ngõ ra). PLC đứng giữa, chỉ được nói chuyện với hai bên qua dây tín hiệu.' },
      world: stepWorld({ mode: 'manual', lineRunning: true, level: 0.5 }),
      scene: sceneOf, metrics: metrics('level', 'sensor', 'prox', 'output', 'line'),
    },
    {
      chapter: 'solution', short: 'Vòng kín',
      title: 'Cảm biến → PLC → actuator: vòng kín đầu tiên',
      body: [
        'Giờ viết luật cho PLC — nhưng luật chỉ được đọc <b>tín hiệu</b>, không được chạm vào bình: <code>IF LSL &lt; 35% THEN Q0.0 := ON</code>. Q0.0 là ngõ ra cấp điện cho bơm P101.',
        'Bình bắt đầu ở 25%: LSL báo dưới ngưỡng → PLC energize Q0.0 (xem packet chạy dọc dây PLC→P101) → bơm chạy → mức dâng → LSL báo con số mới. Vượt 75% → Q0.0 OFF, bơm dừng, mức rơi cho tới 35% rồi lặp lại. Bật ở ngưỡng dưới, tắt ở ngưỡng trên — khoảng chênh đó là <span class="term">hysteresis</span>, kỹ hơn ở module 02.',
      ],
      callout: { kind: 'insight', text: '<b>Vòng kín</b>: actuator đổi vật lý → cảm biến đo lại vật lý đó → PLC quyết định tiếp. PLC không bao giờ thấy "mức nước" — nó chỉ thấy con số LSL gửi lên.' },
      world: stepWorld({ mode: 'auto', lineRunning: true, level: 0.25 }),
      scene: sceneOf, metrics: metrics('level', 'sensor', 'output', 'line'),
    },
    {
      chapter: 'technique', short: 'Tay sai mù',
      title: 'Actuator: output bảo gì làm nấy — kể cả khi phá máy',
      body: [
        'Giả sử ngõ ra Q0.0 bị <i>kẹt ON</i> — relay đóng bám, hoặc ai đó ghi cứng <code>Q0.0 := ON</code> trong chương trình. Bơm P101 chạy. Và nó <b>không bao giờ tự dừng</b>: bơm không biết bình đầy hay cạn, nó chỉ khuếch đại tín hiệu ngõ ra thành dòng nước.',
        'LSL vẫn trung thực báo 100% — nhưng actuator không có tai. Mực chạm nắp, nước tràn ra sàn, và metric <b>Nước tràn</b> đếm từng lít đo trực tiếp từ mô phỏng. Van cũng vậy: lệnh 100% là mở 100%. Motor cũng vậy: lệnh RUN là chạy.',
      ],
      callout: { kind: 'warn', text: '<b>Actuator không có ý kiến</b>. Mọi sự thông minh phải nằm ở cảm biến + logic PLC; thiết bị chấp hành chỉ khuếch đại lệnh thành chuyển động.' },
      world: stepWorld({ mode: 'auto', welded: true, pumpRunning: true, lineRunning: true, level: 0.6 }),
      scene: sceneOf, metrics: metrics('level', 'sensor', 'output', 'spill'),
    },
    {
      chapter: 'pitfall', short: 'Cảm biến chết',
      title: 'LSL chết ở 0% — PLC tin bình rỗng và tràn bình',
      body: [
        'Lần này hỏng phía <b>tín hiệu vào</b>: LSL đứt dây ngay từ đầu — tín hiệu đóng băng ở 0%, dấu hiệu <i>flatline</i> kinh điển của cảm biến chết. PLC nhìn con số 0% và làm đúng luật: bình "rỗng" → bật bơm; 0% &lt; LL 15% → chặn luôn dây chiết.',
        'Hai quyết định, hai lần sai, vì chỉ có một nguồn tin: bình thật đang 50% đầy nhưng PLC không cách nào biết. Mực dâng tới nắp, nước tràn — trong khi màn hình vẫn vẽ "tín hiệu 0%". SCADA vẽ <b>tín hiệu</b>, không vẽ thực tại.',
      ],
      callout: { kind: 'warn', text: '<b>Tín hiệu ≠ sự thật vật lý</b>. Một cảm biến chết làm mọi quyết định phía sau sai theo. Vì thế mới cần watchdog, kiểm tra chất lượng tín hiệu và so chéo nhiều nguồn tin (module 07).' },
      world: stepWorld({ mode: 'auto', lslFail: true, lineRunning: true, level: 0.5 }),
      scene: sceneOf, metrics: metrics('level', 'sensor', 'output', 'line', 'spill'),
    },
    {
      chapter: 'pitfall', short: 'Lệnh ON, nước không chảy',
      title: 'Output ON nhưng không có phản hồi — không ai biết lệnh đã ăn',
      body: [
        'Chiều ngược lại: cảm biến vào ổn, nhưng <b>khớp nối bơm</b> đứt — bơm bị cấp điện, rotor quay, nhưng không đẩy nổi một giọt (metric <b>Lưu lượng</b> = 0.0 L/s dù <b>Ngõ ra</b> = ON).',
        'Mức rơi dưới 35% → PLC "bật bơm" — lệnh đã ra, PLC xong việc và mãi tin lệnh đã làm việc. Không có <span class="term">flow switch</span> trên đường ống để xác nhận nước có chảy thật, nên không ai phát hiện. Mực rơi tiếp, chạm LL, PLC ngắt dây — cả dòng sản phẩm dừng vì một trục gãy mà hệ thống không nhìn thấy.',
      ],
      callout: { kind: 'warn', text: '<b>Lệnh ≠ kết quả</b>. Actuator quan trọng phải có cảm biến phản hồi: flow switch, công tắc vị trí van, tiếp điểm phụ của contactor. Thiếu mắt kiểm tra ở ngõ ra, vòng điều khiển chỉ tròn một nửa.' },
      world: stepWorld({ mode: 'auto', pumpFlow: 0, pumpRunning: false, level: 0.4, lineRunning: true }),
      scene: sceneOf, metrics: metrics('level', 'output', 'flow', 'line'),
    },
  ],
}
