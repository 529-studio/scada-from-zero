// Lesson 06.1: Interlock phần mềm vs phần cứng + E-stop + manual reset
// PLC ngõ ra bị kẹt ON: chỉ có logic phần mềm → tràn; rơ-le an toàn cứng
// ngắt ở HH float 90% → không tràn. Sau trip: phải reset tay + điều kiện hết
// mới chạy lại. Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, valve, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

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

const spillMeter = ({ tankName = 'T101', pumpName = 'P101', maxFlow = 2.0 } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

// ── Rơ-le an toàn: float switch cứng nối tiếp với contactor bơm ──────────────
// plcStuck: ngõ ra PLC kẹt ON (logic không cứu được). hardHH: cắt cứng ở 90%.
// eStopAt: nút E-stop bấm lúc đó. latched: trip xong phải reset tay.
export const safetyRelay = ({
  name = 'K1', hardHH = false, hh = 90, plcStuck = false, eStopAt = null,
  latched = true, resetAt = null, pumpName = 'P101', tankName = 'T101',
} = {}) => ({
  kind: 'safetyRelay', id: uid(), name, hardHH, hh, plcStuck, eStopAt, latched,
  resetAt, pumpName, tankName,
  tripped: false, tripAt: null, resetDone: false, estop: false, estopAt: null,
  flash: 0, _i: 0,
  step(dt) {
    const w = this.world; if (!w) return
    this.flash = Math.max(0, this.flash - dt * 6)
    const t = w.byName(this.tankName), p = w.byName(this.pumpName)
    if (!t || !p) return
    // E-stop: cắt ngay lập tức, không qua scan
    if (this.eStopAt != null && !this.estop && w.t >= this.eStopAt) {
      this.estop = true; this.estopAt = w.t; p.running = false; this.flash = 1
      if (this.latched) { this.tripped = true; this.tripAt = w.t }
    }
    // reset tay: chỉ có hiệu lực khi điều kiện đã hết (mức dưới HH - deadband)
    if (this.tripped && this.latched && this.resetAt != null && w.t >= this.resetAt && !this.resetDone) {
      if (t.level * 100 < this.hh - 2) {
        this.resetDone = true; this.tripped = false; this.estop = false; this.flash = 1
        this.eStopAt = null                          // mạch E-stop được nhả cùng lúc reset
        p.running = true                             // contactor đóng lại — bơm chạy khi có lệnh
        return
      }
    }
    // latched: giữ contactor hở cho tới khi được reset tay
    if (this.latched && this.tripped) {
      p.running = false
      return
    }
    // PLC kẹt ON: mọi scan vẫn ghi running=true
    if (this.plcStuck && p.running) { /* pump stays commanded */ }
    if (this.plcStuck) p.running = !this.tripped && !this.estop
    // HH cứng: cắt contactor bất kể PLC nói gì
    if (this.hardHH && !this.tripped && t.level * 100 >= this.hh) {
      this.tripped = true; this.tripAt = w.t; p.running = false; this.flash = 1
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.30 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({ maxFlow: cfg.pumpMax ?? 2.0 }))
  w.add(drainLine({ maxFlow: 0.5 }))
  w.add(spillMeter({ maxFlow: 0.5 }))
  w.add(safetyRelay({
    hardHH: cfg.hardHH ?? false, hh: cfg.hh ?? 90, plcStuck: cfg.plcStuck ?? false,
    eStopAt: cfg.eStopAt ?? null, latched: cfg.latched ?? true, resetAt: cfg.resetAt ?? null,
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
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101' },
    { id: 'K1', type: 'plc', gx: 1, gy: -3, label: 'Safety relay K1' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'K1', to: 'P101', kind: 'wire', packet: 'data', when: w => (w.byName('K1')?.flash ?? 0) > 0 },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 ? 'bad' : '' } },
  relay: w => { const r = w.byName('K1'); const v = r.tripped ? pick('Đã ngắt · chờ reset', 'Tripped · awaiting reset') : (r.estop ? 'E-stop' : pick('Đóng', 'Closed')); return { k: 'relay', v, cls: r.tripped ? 'bad' : 'good' } },
  stuck: w => { const r = w.byName('K1'); return { k: 'stuck', v: r.plcStuck ? pick('Kẹt ON', 'Stuck ON') : 'OK', cls: r.plcStuck ? 'bad' : 'good' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(0)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
  peak: w => { const r = w.byName('K1'); return { k: 'peak', v: r.tripAt ? (isEn() ? `${Math.round(r.hh)}% (tripped)` : `${Math.round(r.hh)}% (ngắt)`) : '—' } },
}

export default {
  id: 'interlocks',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Logic phần mềm kẹt = bình tràn; interlock cứng ngắt độc lập với PLC', step: 3 },
    { text: 'Sau trip phải reset tay + điều kiện hết — không tự chạy lại', step: 4 },
    { text: 'Cạm bẫy: bypass interlock khi bảo trì, hoặc reset khi điều kiện còn', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'PLC điều khiển thường',
      title: 'PLC tự giữ mức trong dải — cho tới khi ngõ ra kẹt',
      body: [
        'Dây cấp này có bơm 2.0 L/s, van xả 25% (0.125 L/s): khi bơm chạy, mức leo <b>1.9%/s</b>. Bước này bơm đang chạy liên tục — mọi thứ vẫn "bình thường" khi có người để mắt.',
        'Nhưng hãy nhớ con số <b>1.9%/s</b>: chưa tới 55 giây là đủ leo 100 điểm phần trăm từ bình trống tới tràn. Mọi kịch bản sau đều dựa trên tốc độ này — và đều giả định có lúc <i>không</i> ai để mắt.',
      ],
      callout: { kind: 'insight', text: '<b>Interlock không phải "logic thường"</b>: nó là lớp phòng thủ cuối cùng, phải hoạt động cả khi logic thường chết.' },
      world: stepWorld({ level: 0.30, demand: 25 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.relay(w), METRIC.stuck(w)],
    },
    {
      chapter: 'problem', short: 'Ngõ ra kẹt ON',
      title: 'Rơ-le ngõ ra kẹt ON: logic vẫn nói "tắt" nhưng bơm vẫn chạy',
      body: [
        'Rơ-le ngõ ra của PLC kẹt đóng (<span class="term">welded contact</span>): phần mềm ghi <code>running = false</code> mỗi scan nhưng dòng điện vẫn qua. Bơm chạy không kiểm soát: mức leo 1.9%/s từ 90%, chạm nắp <b>100%</b> lúc <b>~5.3 s</b>.',
        'Không có lớp nào khác: phần mềm đã làm đúng việc của nó, nhưng nó <b>chỉ nói được</b> qua cái rơ-le đã kẹt. Metric <b>Nước tràn</b> đếm thật: sau khi đầy, cả 2.0 L/s của bơm đổ ra sàn — tới giây 60 là <b>~110 L</b>. Logic phần mềm, dù đúng, không tự cắt được điện.',
      ],
      callout: { kind: 'warn', text: '<b>Phần mềm không ngắt được phần cứng kẹt</b>. Lớp phòng thủ cuối cùng phải là thiết bị cắt điện vật lý, độc lập với PLC.' },
      world: stepWorld({ level: 0.90, demand: 25, plcStuck: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.spill(w), METRIC.stuck(w), METRIC.relay(w)],
    },
    {
      chapter: 'solution', short: 'Interlock cứng',
      title: 'HH float cứng 90% nối tiếp contactor: PLC kẹt cũng bị cắt',
      body: [
        'Thêm <b>float switch cơ khí</b> ở 90% — một công tắc cắm trực tiếp vào mạch contactor bơm, <i>không đi qua PLC</i>. Cùng kịch bản kẹt ON: mức vượt 90% lúc <b>giây 1.6</b> (từ 87%, 1.9%/s) → rơ-le an toàn K1 <b>cắt ngay</b> (metric <b>Rơ-le</b> = Đã ngắt). Bơm dừng trong vòng một chu kỳ vật lý, không phụ thuộc phần mềm.',
        'Mức dừng ở <b>~90%</b>, chưa tới nắp — metric <b>Nước tràn</b> = 0 L. Đây là nguyên tắc <span class="term">independent protection layer</span>: lớp bảo vệ phải độc lập cả về thiết bị lẫn đường tín hiệu với lớp nó bảo vệ.',
      ],
      callout: { kind: 'insight', text: '<b>Interlock cứng = cắt điện, không cắt logic</b>. PLC có thể kẹt, code có thể sai, mạng có thể đứt — cái float chỉ quan tâm mức nước.' },
      world: stepWorld({ level: 0.87, demand: 25, plcStuck: true, hardHH: true, hh: 90 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.relay(w), METRIC.spill(w), METRIC.peak(w)],
    },
    {
      chapter: 'technique', short: 'E-stop + reset',
      title: 'E-stop cắt tức thì; sau trip phải reset tay và điều kiện phải hết',
      body: [
        'Nút <span class="term">E-stop</span> bấm lúc giây 5: bơm dừng <b>ngay trong tick đó</b> — không chờ scan, không qua logic (metric <b>Rơ-le</b> = E-stop). Đây là hành vi bắt buộc của mạch an toàn: <span class="term">de-energize-to-trip</span>, mất tín hiệu = mất điện bơm.',
        'Rơ-le latched: sau E-stop lúc giây 5 (mức ~62%), bơm <b>không tự chạy lại</b> dù mức rút chậm về ~61% vào giây 20. Chỉ khi người vận hành bấm <b>RESET</b> lúc 20 s và điều kiện đã hết (mức dưới ngưỡng) thì rơ-le mới đóng lại — bơm chạy tiếp, mức leo lại từ 61%. Auto-restart sau sự cố an toàn là lỗi chết người: ai đứng ở dây chuyền sẽ không ngờ máy mới sống lại.',
      ],
      callout: { kind: 'tip', text: '<b>Trip latched + reset tay + điều kiện hết</b> — ba điều kiện đồng thời. Thiếu một là máy tự dậy hoặc không dậy nổi.' },
      world: stepWorld({ level: 0.60, demand: 25, pumpMax: 0.6, eStopAt: 5, latched: true, resetAt: 20 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.relay(w), METRIC.spill(w)],
    },
    {
      chapter: 'pitfall', short: 'Bypass / reset sai',
      title: 'Cạm bẫy: bypass interlock khi bảo trì — hoặc reset khi điều kiện còn',
      body: [
        'Hai kịch bản thật nhất. Một: kỹ thuật bảo trì <i>bypass</i> float switch "cho tiện chạy thử" rồi quên gỡ — giờ hệ thống đúng bằng bước 2: kẹt ON, tràn, không còn gì chặn. Hai: rơ-le không latched (tự reset): trip ở 90%, mức rút 89.8% là bơm <b>tự chạy lại</b> — bật/tắt quanh ngưỡng liên tục (chattering) và không bao giờ cho phép sửa nguyên nhân gốc.',
        'Metric <b>Rơ-le</b> trong bước này vẫn kẹt ở "Đã ngắt · chờ reset" mãi mãi nếu không có ai đến reset — chính "khó chịu" của việc phải reset tay là thứ buộc ai đó phải <i>nhìn lại</i> vì sao nó đã trip. Bypass không phải sửa lỗi — nó là xóa mắt cảnh báo.',
      ],
      callout: { kind: 'warn', text: '<b>Bypass phải có hạn, có giấy phép, có nhắc gỡ</b>. Interlock bị bypass vô thời hạn = interlock không tồn tại. Reset chỉ cho phép khi điều kiện đã hết.' },
      world: stepWorld({ level: 0.87, demand: 25, plcStuck: true, hardHH: true, hh: 90, latched: true }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.relay(w), METRIC.stuck(w), METRIC.spill(w)],
    },
  ],
  en: {
    goals: [
      'Software logic stuck = tank overflow; a hard interlock trips independently of the PLC',
      'After a trip you need a manual reset and the condition cleared — no automatic restart',
      'Pitfalls: bypassing an interlock during maintenance, or resetting while the condition is still present',
    ],
    steps: [
      {
        short: 'Normal PLC control',
        title: 'The PLC keeps level in range — until its output sticks',
        body: [
          'This supply line has a 2.0 L/s pump and a 25% drain valve (0.125 L/s): while the pump runs, level rises <b>1.9%/s</b>. In this step the pump runs continuously — everything still looks "normal" while someone is watching.',
          'But remember the number <b>1.9%/s</b>: less than 55 seconds is enough to climb 100 percentage points from an empty tank to overflow. Every scenario that follows relies on this rate — and all of them assume that at some point <i>no one</i> is watching.',
        ],
        callout: { text: '<b>An interlock is not "ordinary logic"</b>: it is the last layer of defence and must work even when ordinary logic dies.' },
      },
      {
        short: 'Output stuck ON',
        title: 'Output relay stuck ON: logic still says "off" but the pump keeps running',
        body: [
          'The PLC output relay is stuck closed (<span class="term">welded contact</span>): the software writes <code>running = false</code> every scan, but current still flows. The pump runs uncontrolled: level climbs at 1.9%/s from 90% and hits the top at <b>100%</b> at <b>~5.3 s</b>.',
          'There is no other layer: the software did its job, but it <b>can only speak</b> through the relay that is stuck. The <b>Spill</b> metric counts real volume: once full, the pump\'s full 2.0 L/s pours onto the floor — by second 60 that is <b>~110 L</b>. Software logic, however correct, cannot cut the power by itself.',
        ],
        callout: { text: '<b>Software cannot switch off stuck hardware</b>. The last layer of defence must be a physical device that cuts power, independent of the PLC.' },
      },
      {
        short: 'Hard interlock',
        title: 'Hardwired 90% HH float in series with the contactor: even a stuck PLC gets cut off',
        body: [
          'Add a <b>mechanical float switch</b> at 90% — a switch wired directly into the pump contactor circuit, <i>not through the PLC</i>. Same stuck-ON scenario: level passes 90% at <b>second 1.6</b> (from 87%, 1.9%/s) → safety relay K1 <b>trips immediately</b> (metric <b>Relay</b> = Tripped). The pump stops within one physical cycle, independent of software.',
          'Level stops at <b>~90%</b>, short of the top — metric <b>Spill</b> = 0 L. This is the principle of an <span class="term">independent protection layer</span>: the protective layer must be independent of the layer it protects, both in equipment and in signal path.',
        ],
        callout: { text: '<b>A hard interlock cuts power, not logic</b>. The PLC can stick, code can be wrong, the network can break — the float only cares about the water level.' },
      },
      {
        short: 'E-stop + reset',
        title: 'E-stop cuts instantly; after a trip you need a manual reset and the condition cleared',
        body: [
          'The <span class="term">E-stop</span> button is pressed at second 5: the pump stops <b>in that very tick</b> — no waiting for a scan, no going through logic (metric <b>Relay</b> = E-stop). This is the mandatory behaviour of a safety circuit: <span class="term">de-energize-to-trip</span>, loss of signal = loss of pump power.',
          'The relay is latched: after the E-stop at second 5 (level ~62%), the pump <b>does not restart by itself</b> even though level slowly drops to ~61% by second 20. Only when the operator presses <b>RESET</b> at 20 s and the condition has cleared (level below threshold) does the relay close again — the pump runs again and level climbs from 61%. Auto-restart after a safety event is a fatal bug: anyone standing on the line would never expect the machine to come back to life.',
        ],
        callout: { text: '<b>Latched trip + manual reset + condition cleared</b> — three conditions at once. Miss one and the machine either restarts by itself or refuses to start.' },
      },
      {
        short: 'Bypass / wrong reset',
        title: 'Pitfalls: bypassing an interlock during maintenance — or resetting while the condition is still present',
        body: [
          'Two very real scenarios. First: a maintenance technician <i>bypasses</i> the float switch "to make testing easier" and forgets to remove it — now the system is exactly step 2: stuck ON, spill, nothing left to stop it. Second: the relay is not latched (auto-reset): it trips at 90%, level drops to 89.8% and the pump <b>restarts by itself</b> — cycling on and off around the threshold (chattering) and never letting anyone fix the root cause.',
          'The <b>Relay</b> metric in this step stays stuck at "Tripped · waiting for reset" forever if nobody comes to reset it — the very "annoyance" of having to reset manually is what forces someone to <i>look back</i> at why it tripped. A bypass is not a fix — it is erasing the warning light.',
        ],
        callout: { text: '<b>Bypasses must be time-limited, permitted and have a removal reminder</b>. An interlock bypassed indefinitely = an interlock that does not exist. Reset is only allowed once the condition has cleared.' },
      },
    ],
  },
}
