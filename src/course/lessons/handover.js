// Lesson 06.3: Bumpless transfer — giao tiếp MAN ↔ AUTO không giật
// Naïve MAN→AUTO: controller bắt đầu integral 0, setpoint khác mức hiện tại →
// output nhảy → overshoot. Bumpless: setpoint khởi tạo bằng mức đo hiện tại →
// output liên tục. AUTO→MAN tại đúng output đang chạy → không giật.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, resetIds, uid, clamp } from '../../engine/sim.js'
import { pidController } from '../../engine/control.js'

const pumpLine = ({ tankName = 'T101', pumpName = 'P101', outRef = null } = {}) => ({
  kind: 'line', id: uid(), name: 'supply',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p) {
      const out = outRef ? outRef() : (p.running ? 100 : 0)   // 0–100 %
      t.inflow += (out / 100) * 2.0          // bơm biến tần: 0–100% → 0–2 L/s
    }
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

// ── Bộ chuyển chế độ: MAN (tay giữ output) ↔ AUTO (PID) ──────────────────────
// transferAt: [{at, mode}] — thời điểm chuyển. bumpless: init setpoint = level.
export const modeSwitch = ({
  name = 'TK1', tankName = 'T101', manOutput = 60, setpoint = 60,
  transfers = [], bumpless = true, kp = 1.2, ki = 0.25,
} = {}) => ({
  kind: 'modeSwitch', id: uid(), name, tankName, manOutput, setpoint, bumpless, kp, ki,
  mode: 'MAN', output: manOutput, transfers: [...transfers].sort((a, b) => a.at - b.at),
  maxBump: 0, lastTransferAt: null, lastTransferMode: null, preOut: null, flash: 0,
  pid: null, _i: 0,
  step(dt) {
    const w = this.world; if (!w) return
    this.flash = Math.max(0, this.flash - dt * 6)
    const t = w.byName(this.tankName); if (!t) return
    const meas = t.level * 100
    // chuyển chế độ theo kịch bản
    while (this._i < this.transfers.length && w.t >= this.transfers[this._i].at - 1e-9) {
      const tr = this.transfers[this._i++]
      const prev = this.output
      this.mode = tr.mode
      this.lastTransferAt = w.t; this.lastTransferMode = tr.mode; this.preOut = prev
      this.flash = 1
      if (tr.mode === 'AUTO') {
        // PID mới: integral khởi đầu = output tay (bumpless) hay 0 (naïve)?
        this.pid = pidController({ kp: this.kp, ki: this.ki, setpoint: this.setpoint, outMin: 0, outMax: 100 })
        const err = this.setpoint - meas
        this.pid.integral = this.bumpless
          ? clamp(prev - this.kp * err, -100, 100)   // P + I = output tay → không nhảy
          : 0                                        // naïve: integral 0 → có bump
      } else {
        // AUTO → MAN: tay nhận đúng output đang chạy (bumpless về phía tay)
        this.manOutput = prev
        this.output = prev
      }
    }
    // chạy vòng hiện tại
    if (this.mode === 'MAN') {
      this.output = this.manOutput
    } else if (this.pid) {
      this.output = this.pid.update(meas, dt)
    }
    this.maxBump = Math.max(this.maxBump, Math.abs(this.output - (this.preOut ?? this.output)) * (this.lastTransferAt != null && w.t - this.lastTransferAt < 0.5 ? 1 : 0))
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.40 }))
  w.add(pump({ name: 'P101', maxFlow: 2.0, running: true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  const outRef = () => w.byName('TK1').output          // 0–100 %
  w.add(pumpLine({ outRef }))
  w.add(drainLine({ maxFlow: 0.5 }))
  w.add(modeSwitch({
    manOutput: cfg.manOutput ?? 60, setpoint: cfg.setpoint ?? 60,
    transfers: cfg.transfers ?? [], bumpless: cfg.bumpless ?? true,
    kp: cfg.kp ?? 1.2, ki: cfg.ki ?? 0.25,
  }))
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 drain' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101 · VFD' },
    { id: 'TK1', type: 'hmi', gx: 1, gy: -3, label: 'MAN / AUTO · TK1' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => (w.byName('TK1')?.output ?? 0) > 2 },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'TK1', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%` } },
  mode: w => { const s = w.byName('TK1'); return { k: 'mode', v: s.mode, cls: s.mode === 'AUTO' ? 'good' : '' } },
  output: w => { const s = w.byName('TK1'); return { k: 'output', v: `${s.output.toFixed(0)}%` } },
  bump: w => { const s = w.byName('TK1'); return { k: 'bump', v: `${s.maxBump.toFixed(0)}%`, cls: s.maxBump > 20 ? 'bad' : 'good' } },
}

export default {
  id: 'handover',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Naïve MAN→AUTO: output giật cú (bump ~49%) — quá trình chịu sốc', step: 2 },
    { text: 'Bumpless: setpoint khởi tạo bằng mức hiện tại + integral = output tay', step: 3 },
    { text: 'Cạm bẫy: chuyển lúc lỗi lớn mà không track → bump trở lại', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'MAN giữ output',
      title: 'Chế độ MAN: tay vận hành giữ bơm 60% — mức tự tìm chỗ',
      body: [
        'Bơm biến tần chạy theo <b>output %</b>: 0–100% → 0–2 L/s. Tay vận hành giữ <b>60%</b> (1.2 L/s), van xả 25% (0.125 L/s): mức leo <b>1.07%/s</b> từ 40% — tới setpoint 60% lúc <b>~18.7 s</b>. Metric <b>Output</b> = 60%, <b>Chế độ</b> = MAN.',
        'Muốn đổi cách điều khiển — giao cho AUTO — phải "bắt tay" hai thế giới: tay đang output 60%, máy tính chưa chạy vòng nào. Toàn bài là về chỗ bắt tay đó.',
      ],
      callout: { kind: 'insight', text: '<b>MAN và AUTO là hai người khác nhau cầm lái</b>. Giao lái mượt hay giật là do người lái mới nhận ra sao tại thời điểm nhận — không phải do đường sau đó.' },
      world: stepWorld({ level: 0.40, demand: 25, manOutput: 60 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mode(w), METRIC.output(w)],
    },
    {
      chapter: 'problem', short: 'Chuyển naïve',
      title: 'MAN→AUTO naïve lúc giây 10: output rơi 60→11% — cú giật 49%',
      body: [
        'Giây 10 (mức ~51%), chuyển AUTO với setpoint 60%: vòng PID khởi động <b>từ con số không</b> — integral 0, output đầu tiên = kp × lỗi ≈ 1.2 × 9 ≈ <b>11%</b>: output rơi từ 60% xuống ~11% tức thì (metric <b>Giật</b> = <b>~49%</b>), bơm giảm tốc đột ngột, mức chững lại — rồi integral tích dần, output leo lại từ từ, mức chỉ chạm 60% lúc <b>~33 s</b> (đỉnh <b>~65%</b>).',
        'Cú giật 49% tại output là một nhiễu loạn thật cho máy bơm và quá trình: vật liệu dồn ứ rồi bị hút lại. Một cú chuyển chế độ không cẩn thận = máy móc chịu một cú sốc — dù đường mức nhìn qua tưởng êm.',
      ],
      callout: { kind: 'warn', text: '<b>Chuyển chế độ là một sự kiện quá trình</b>, không phải thao tác vô hình. Thiếu track = một cú bump mỗi lần đổi mode.' },
      world: stepWorld({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 10, mode: 'AUTO' }], bumpless: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mode(w), METRIC.output(w), METRIC.bump(w)],
    },
    {
      chapter: 'solution', short: 'Bumpless',
      title: 'Bumpless transfer: setpoint = mức hiện tại, integral = output tay',
      body: [
        'Cùng thời điểm, cùng setpoint 60% — nhưng lúc chuyển AUTO, vòng PID được <b>khởi tạo mượt</b>: integral được đặt sao cho <b>P + I = đúng output tay 60%</b> → PID bắt đầu output <b>60%</b> — metric <b>Giật</b> = <b>~1%</b> (không nhảy).',
        'Output giữ liên tục nên mức leo đều, chạm setpoint 60% sớm hơn hẳn — lúc <b>~18.5 s</b> (đỉnh sau đó ~72%, vòng PI tự kéo về). Đó là định nghĩa <span class="term">bumpless transfer</span>: <b>output liên tục qua biên chuyển</b> — phần dư hoặc thiếu sau đó là việc của vòng điều khiển, không phải của cú chuyển.',
      ],
      callout: { kind: 'insight', text: '<b>Bumpless = track trước, chuyển sau</b>: trước khi giao, người lái mới phải "nhìn thấy" những gì người lái cũ đang làm (integral = output hiện tại, setpoint = giá trị đang có).' },
      world: stepWorld({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 10, mode: 'AUTO' }], bumpless: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mode(w), METRIC.output(w), METRIC.bump(w)],
    },
    {
      chapter: 'technique', short: 'AUTO→MAN',
      title: 'AUTO→MAN cũng phải mượt: tay nhận đúng output vòng đang xuất',
      body: [
        'Chiều ngược lại: đang AUTO output ~55%, chuyển MAN lúc giây 20 — nút tay phải <b>khởi đầu bằng output đang chạy</b> (không phải 0 hay 100). Metric <b>Giật</b> vẫn ~1%: mức không hề biết có chuyện gì xảy ra trên tủ điều khiển. Giây 35, giao lại AUTO — output nhận liên tục, cộng dồn cả bài metric <b>Giật</b> chỉ ~3%.',
        'Tay giờ chỉnh thoải mái — nhưng nguyên tắc giữ nguyên ở lần chuyển kế tiếp: mỗi lần đổi mode là một lần track lại. Trong DCS thật, cả hai chiều được gọi chung là <span class="term">output tracking</span>: chế độ không active phải liên tục theo giá trị của chế độ active.',
      ],
      callout: { kind: 'tip', text: '<b>Output tracking hai chiều</b>: MAN theo AUTO (để giao mượt) và AUTO theo MAN (để nhận mượt). Nếu DCS của bạn không track một chiều nào đó — đó là quả bom hẹn giờ.' },
      world: stepWorld({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 10, mode: 'AUTO' }, { at: 20, mode: 'MAN' }, { at: 35, mode: 'AUTO' }], bumpless: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mode(w), METRIC.output(w), METRIC.bump(w)],
    },
    {
      chapter: 'pitfall', short: 'Chuyển khi lỗi lớn',
      title: 'Cạm bẫy: bumpless đúng công thức nhưng chuyển lúc lỗi lớn — vẫn overshoot',
      body: [
        'Bumpless "đúng sách" nhưng chuyển lúc mức 40% với setpoint 60% (lỗi ~19 điểm): output bắt đầu 60% (liên tục — metric <b>Giật</b> ~1%), nhưng vòng PID phải kéo một khoảng cách lớn — output leo lên 100% và mức vọt tới đỉnh <b>~77%</b> mới hạ về. Không có "bump" lúc chuyển — nhưng vẫn có một cú overshoot vì <b>điểm bắt đầu quá xa đích</b>.',
        'Bài học đầy đủ: bumpless chỉ xử lý <b>liên tục của output</b>. Nếu mức đang lệch xa setpoint, hãy chuyển khi quá trình <i>gần</i> đích, hoặc chuyển rồi <b>tăng setpoint từ từ</b> (ramp) — đừng để vòng PID tự trả nợ một cú nhảy 20 điểm.',
      ],
      callout: { kind: 'warn', text: '<b>Bumpless ≠ an toàn trong mọi tình huống</b>. Nó chỉ xóa cú giật lúc chuyển. Lỗi lớn lúc chuyển cần ramp setpoint — hoặc đợi quá trình vào gần đích rồi hẵng giao.' },
      world: stepWorld({ level: 0.40, demand: 25, manOutput: 60, transfers: [{ at: 2, mode: 'AUTO' }], bumpless: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.mode(w), METRIC.output(w), METRIC.bump(w)],
    },
  ],
  en: {
    goals: [
      'Naive MAN→AUTO: output jerks (bump ~49%) — the process takes a shock',
      'Bumpless: initialize setpoint from the current level + integral = manual output',
      'Pitfall: switching with a large error without tracking → the bump returns',
    ],
    steps: [
      {
        short: 'MAN holds output',
        title: 'MAN mode: the operator holds the pump at 60% — level finds its own place',
        body: [
          'The VFD pump runs on <b>output %</b>: 0–100% → 0–2 L/s. The operator holds <b>60%</b> (1.2 L/s), drain valve 25% (0.125 L/s): level rises <b>1.07%/s</b> from 40% — reaching setpoint 60% at <b>~18.7 s</b>. Metric <b>Output</b> = 60%, <b>Mode</b> = MAN.',
          'To change how control is done — hand it to AUTO — the two worlds must "shake hands": the operator is outputting 60%, and the computer has not run a single loop yet. This whole lesson is about that handshake.',
        ],
        callout: { text: '<b>MAN and AUTO are two different drivers at the wheel</b>. Whether the handover is smooth or jerky depends on how the new driver takes over at the moment of handover — not on the road afterwards.' },
      },
      {
        short: 'Naive switch',
        title: 'Naive MAN→AUTO at second 10: output drops 60→11% — a 49% jerk',
        body: [
          'At second 10 (level ~51%), switch to AUTO with setpoint 60%: the PID loop starts <b>from zero</b> — integral 0, first output = kp × error ≈ 1.2 × 9 ≈ <b>11%</b>: output drops from 60% to ~11% instantly (metric <b>Bump</b> = <b>~49%</b>), the pump slows abruptly, level stalls — then the integral accumulates, output climbs back slowly, and level only reaches 60% at <b>~33 s</b> (peak <b>~65%</b>).',
          'A 49% jerk in output is a real disturbance for the pump and the process: material piles up and then gets sucked back. A careless mode switch = the machinery takes a shock — even though the level curve looks smooth at first glance.',
        ],
        callout: { text: '<b>A mode switch is a process event</b>, not an invisible operation. No tracking = one bump every time you change mode.' },
      },
      {
        short: 'Bumpless',
        title: 'Bumpless transfer: setpoint = current level, integral = manual output',
        body: [
          'Same moment, same 60% setpoint — but when switching to AUTO, the PID loop is <b>initialized smoothly</b>: the integral is set so that <b>P + I = exactly the manual output 60%</b> → the PID starts at <b>60%</b> output — metric <b>Bump</b> = <b>~1%</b> (no jump).',
          'Output stays continuous, so level rises steadily and reaches setpoint 60% much earlier — at <b>~18.5 s</b> (peak ~72% afterwards, the PI loop pulls it back). That is the definition of <span class="term">bumpless transfer</span>: <b>output continuous across the boundary</b> — any overshoot or undershoot afterwards is the controller\'s job, not the switch\'s.',
        ],
        callout: { text: '<b>Bumpless = track first, switch later</b>: before handing over, the new driver must "see" what the old driver is doing (integral = current output, setpoint = current value).' },
      },
      {
        short: 'AUTO→MAN',
        title: 'AUTO→MAN must be smooth too: the operator takes the exact output the loop is producing',
        body: [
          'The other direction: while in AUTO at ~55% output, switch to MAN at second 20 — the manual knob must <b>start from the running output</b> (not 0 or 100). Metric <b>Bump</b> is still ~1%: the level has no idea anything happened on the control panel. At second 35, hand back to AUTO — output is continuous again, cumulative <b>Bump</b> for the whole lesson is only ~3%.',
          'The operator can now adjust freely — but the principle stays the same for the next switch: every mode change means tracking again. In a real DCS, both directions are collectively called <span class="term">output tracking</span>: the inactive mode must continuously follow the active mode\'s value.',
        ],
        callout: { text: '<b>Bidirectional output tracking</b>: MAN follows AUTO (for a smooth handover) and AUTO follows MAN (for a smooth takeover). If your DCS does not track one of those directions — that is a time bomb.' },
      },
      {
        short: 'Switch with large error',
        title: 'Pitfall: bumpless by the book but switching with a large error — still overshoots',
        body: [
          'Bumpless "by the book" but switching at 40% level with a 60% setpoint (error ~19 points): output starts at 60% (continuous — metric <b>Bump</b> ~1%), but the PID loop has to cover a large distance — output climbs to 100% and level overshoots to a peak of <b>~77%</b> before settling back. There is no "bump" at the switch — but there is still an overshoot because <b>the starting point is too far from the target</b>.',
          'The full lesson: bumpless only handles <b>continuity of the output</b>. If level is far from setpoint, switch when the process is <i>close</i> to the target, or switch and then <b>ramp the setpoint up slowly</b> (ramp) — do not make the PID loop pay off a 20-point jump in one go.',
        ],
        callout: { text: '<b>Bumpless ≠ safe in every situation</b>. It only removes the jerk at the switch. A large error at the switch needs a setpoint ramp — or wait for the process to get close to the target before handing over.' },
      },
    ],
  },
}
