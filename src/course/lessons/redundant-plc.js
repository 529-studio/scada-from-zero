// Lesson 07.2: Redundant PLC — hot-standby: primary chết, backup lên
// Dự phòng nóng (hot standby): hai PLC chạy song song, backup đồng bộ state;
// primary chết → backup接管 trong khoảng "bump time". Không đồng bộ → backup
// lên với state cũ/stale → hành vi lệch. Không có heartbeat primary → không
// ai biết primary đã chết (silent failure). Mọi số liệu đo trực tiếp.
import { World, tank, pump, valve, resetIds, uid, hysteresisLogic } from '../../engine/sim.js'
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

// ── Bộ ghép redundancy: primary + backup cùng đọc 1 logic, một cái "ghi" ────
// primaryFailAt: primary chết lúc đó. sync: backup có đồng bộ state không.
// bumpMs: thời gian chuyển đổi (switch-over). leader: ai đang ghi ngõ ra.
export const redundantPair = ({
  name = 'RED', tankName = 'T101', pumpName = 'P101',
  lo = 0.40, hi = 0.80, primaryFailAt = null, sync = true, bumpMs = 0,
  monitorPrimary = true,
} = {}) => ({
  kind: 'redundantPair', id: uid(), name, tankName, pumpName, lo, hi,
  primaryFailAt, sync, bumpMs, monitorPrimary,
  leader: 'A', primaryDown: false, detectedAt: null, failoverAt: null,
  bump: null, flash: 0,
  _a: null, _b: null,                      // trạng thái logic nội bộ mỗi PLC
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    const t = w.byName(this.tankName), p = w.byName(this.pumpName)
    if (!t || !p) return
    const logic = hysteresisLogic({ world: w, tankName: this.tankName, pumpName: this.pumpName, lo: this.lo, hi: this.hi })
    // primary chết
    if (this.primaryFailAt != null && !this.primaryDown && w.t >= this.primaryFailAt) {
      this.primaryDown = true
      // monitor: phát hiện qua heartbeat mất — mất bumpMs để backup lên
      if (this.monitorPrimary) {
        this.detectedAt = w.t + this.bumpMs / 1000
        this.failoverAt = this.detectedAt
      } else {
        // không monitor: không bao giờ phát hiện — leader chết, ngõ ra đứng im
        this.detectedAt = null; this.failoverAt = null
        return
      }
    }
    if (this.primaryDown && this.monitorPrimary && this.failoverAt != null && w.t >= this.failoverAt) {
      if (this.bump == null) {
        this._beforeBump = p.running            // trạng thái ngõ ra lúc_primary chết
        this.leader = 'B'
        this.flash = 1
      }
      // backup điều khiển mỗi scan từ đây (B là leader mới)
      if (this.sync) {
        logic()
      } else {
        // backup không sync: giữ quyết định stale của nó — bơm theo _b (không có → off)
        p.running = this._b ?? false
      }
      if (this.bump == null)
        this.bump = Math.abs((p.running ? 1 : 0) - (this._beforeBump ? 1 : 0))
      return
    }
    if (this.primaryDown && !this.monitorPrimary) return   // ngõ ra đứng im mãi
    // bình thường: leader A chạy logic
    if (this.leader === 'A') {
      logic()
      this._a = p.running
      if (this.sync) this._b = p.running    // backup đồng bộ state mỗi scan
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.30 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(pumpLine({}))
  w.add(drainLine({ maxFlow: 0.5 }))
  w.add(redundantPair({
    lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80,
    primaryFailAt: cfg.primaryFailAt ?? null, sync: cfg.sync ?? true,
    bumpMs: cfg.bumpMs ?? 0, monitorPrimary: cfg.monitorPrimary ?? true,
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
    { id: 'RED', type: 'plc', gx: 1, gy: -3, label: 'PLC A ⇄ B · hot standby' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'RED', to: 'P101', kind: 'wire', packet: 'data', when: w => (w.byName('RED')?.flash ?? 0) > 0 },
  ],
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.15 ? 'bad' : '' } },
  leader: w => { const r = w.byName('RED'); return { k: 'leader', v: r.primaryDown ? `PLC ${r.leader} (failover)` : 'PLC A (primary)', cls: r.primaryDown && r.bump == null ? 'bad' : 'good' } },
  bump: w => { const r = w.byName('RED'); return { k: 'bump', v: r.bump == null ? '—' : (r.bump > 0 ? pick('có giật', 'bump') : pick('liên tục', 'bumpless')), cls: r.bump > 0 ? 'bad' : 'good' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? '' : 'good' } },
}

export default {
  id: 'redundant-plc',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Primary chết: backup hot-standby lên, quá trình không biết có chuyện gì', step: 3 },
    { text: 'Không sync state: backup lên với quyết định cũ → hành vi lệch', step: 4 },
    { text: 'Cạm bẫy: không heartbeat → primary chết im lặng, ngõ out đứng mãi', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Một PLC duy nhất',
      title: 'Một PLC: chết là mất điều khiển — điểm yếu hiển nhiên của điểm lỗi duy nhất',
      body: [
        'PLC A chạy hysteresis 40–80%: bơm nạp tới 80% thì tắt, xả về 40% thì chạy — dao động đều. Nhưng nhìn cấu trúc: <b>một thiết bị duy nhất</b> giữa cảm biến và bơm. Nó chết → không ai ra lệnh.',
        'Đây là <span class="term">single point of failure</span> kinh điển. Câu hỏi của bài: thêm PLC B thì cần thêm <i>những gì</i> — không phải chỉ cái vỏ.',
      ],
      callout: { kind: 'insight', text: '<b>Redundancy không phải mua thêm phần cứng — là thiết kế cơ chế chuyển</b>: ai biết ai sống, state ai giữ, ai có quyền ghi.' },
      world: stepWorld({ level: 0.30, demand: 25 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.leader(w), METRIC.pump(w)],
    },
    {
      chapter: 'solution', short: 'Hot standby',
      title: 'Hot standby có sync: PLC A chết, B lên trong 0.5 s — bơm không hề hay biết',
      body: [
        'Hai PLC chạy song song, B đồng bộ state mỗi scan. PLC A chết lúc giây 10 (mức ~49%, bơm đang nạp): heartbeat mất <b>0.5 s</b> → B nhận quyền ghi lúc <b>~10.7 s</b>, chạy tiếp cùng logic → bơm <b>giữ nguyên trạng thái</b> (metric <b>Giật</b> = liên tục), mức lên 80% rồi hysteresis tắt bơm bình thường.',
        'Quá trình không hề biết có chuyện gì xảy ra trên tủ điều khiển. Đó là mục tiêu của <span class="term">hot-standby redundancy</span>: <b>failover vô hình với quá trình</b> — không dừng, không giật, không cần ai can thiệp.',
      ],
      callout: { kind: 'tip', text: '<b>Ba thành phần bắt buộc của hot standby</b>: heartbeat giữa hai PLC, đồng bộ state liên tục, và cơ chế phân quyền ghi (chỉ MỘT leader ghi ngõ ra mỗi lúc).' },
      world: stepWorld({ level: 0.30, demand: 25, primaryFailAt: 10, bumpMs: 500 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.leader(w), METRIC.bump(w), METRIC.pump(w)],
    },
    {
      chapter: 'technique', short: 'Bumpless',
      title: 'Kỹ thuật: failover "bumpless" — vì sao sync state là điều kiện tiên quyết',
      body: [
        'Đổi kịch bản: A chết lúc bơm đang <b>ON</b> (mức ~49%) nhưng B không được đồng bộ state (chỉ chạy "khô" không ghi). B lên với quyết định cuối cùng của riêng nó — <b>không có</b> → bơm <b>tắt ngay khi failover</b>: metric <b>Giật</b> = có giật, mức rơi dần (van xả 0.125 L/s), tới giây 60 còn <b>~44%</b> — với bình chứa chưa tới nguy hiểm, nhưng với dây chuyền đây là một cú dừng thật.',
        'Một cú failover "có bump" cho dây chuyền = dừng line, hủy lô hàng đang chạy. State cần đồng bộ không chỉ output: timer, counter, step của sequence — thiếu một là backup lên "trẻ lại" từ đầu.',
      ],
      callout: { kind: 'insight', text: '<b>Backup không sync = một tờ giấy dự phòng</b>: có ý chí nhưng không có trí nhớ. Failover bumpless là kết quả của sync liên tục, không phải của phần cứng dự phòng.' },
      world: stepWorld({ level: 0.30, demand: 25, primaryFailAt: 10, bumpMs: 500, sync: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.leader(w), METRIC.bump(w), METRIC.pump(w)],
    },
    {
      chapter: 'pitfall', short: 'Không heartbeat',
      title: 'Cạm bẫy: hai PLC không nói chuyện — primary chết im lặng, ngõ out đứng mãi',
      body: [
        'Có PLC B nhưng <b>không có heartbeat/monitor</b>: B không biết A chết, A không nhường quyền ghi. A chết lúc giây 10 → <b>không ai ra lệnh nữa</b>: bơm giữ trạng thái chết (metric <b>Leader</b> = PLC A mãi mãi), mức chạy tự do.',
        'Đây là lỗi âm thầm nguy hiểm nhất: hệ thống <i>trông</i> có dự phòng (hai hộp đèn xanh trên tủ) nhưng thực ra <b>đang chạy không điều khiển</b>. Redundancy thiếu cơ chế phát hiện lỗi = trang trí.',
      ],
      callout: { kind: 'warn', text: '<b>Thiếu một trong ba thành phần (heartbeat, sync, leader election) là mất toàn bộ</b>. Kiểm tra failover định kỳ — bằng cách tắt primary thật, không phải tin đèn LED.' },
      world: stepWorld({ level: 0.30, demand: 25, primaryFailAt: 10, monitorPrimary: false }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.leader(w), METRIC.pump(w)],
    },
  ],
  en: {
    goals: [
      'Primary dies: the hot-standby backup takes over and the process never notices',
      'No state sync: the backup takes over with a stale decision → behaviour drifts',
      'Pitfall: no heartbeat → the primary dies silently and the output stays frozen for good',
    ],
    steps: [
      {
        short: 'A single PLC',
        title: 'One PLC: if it dies, control is lost — the obvious weakness of a single point of failure',
        body: [
          'PLC A runs hysteresis 40–80%: the pump fills to 80% then stops, and starts again when the drain brings the level back to 40% — a steady oscillation. But look at the structure: <b>a single device</b> between the sensor and the pump. If it dies → nobody gives the orders.',
          'This is the classic <span class="term">single point of failure</span>. The question for this lesson: adding PLC B requires adding <i>what</i> — not just a second box.',
        ],
        callout: { text: '<b>Redundancy is not about buying more hardware — it is about designing the switch-over mechanism</b>: who knows who is alive, who holds the state, who has the right to write.' },
      },
      {
        short: 'Hot standby',
        title: 'Hot standby with sync: PLC A dies, B takes over in 0.5 s — the pump never notices',
        body: [
          'Two PLCs run in parallel, B syncs state on every scan. PLC A dies at second 10 (level ~49%, pump filling): the heartbeat is lost for <b>0.5 s</b> → B takes write authority at <b>~10.7 s</b> and continues with the same logic → the pump <b>keeps its exact state</b> (metric <b>Bump</b> = continuous), the level rises to 80% and then hysteresis stops the pump as usual.',
          'The process never knows anything happened in the control cabinet. That is the goal of <span class="term">hot-standby redundancy</span>: <b>failover invisible to the process</b> — no stop, no bump, no one needs to intervene.',
        ],
        callout: { text: '<b>Three mandatory components of hot standby</b>: a heartbeat between the two PLCs, continuous state sync, and a write-authority mechanism (only ONE leader writes the output at any time).' },
      },
      {
        short: 'Bumpless',
        title: 'Technique: "bumpless" failover — why state sync is a prerequisite',
        body: [
          'Change the scenario: A dies while the pump is <b>ON</b> (level ~49%) but B was never synced (it only runs "dry" without writing). B takes over with its own last decision — <b>there is none</b> → the pump <b>turns off the moment failover happens</b>: metric <b>Bump</b> = bumped, the level falls steadily (drain valve 0.125 L/s) and by second 60 is down to <b>~44%</b> — harmless for a tank, but on a line this is a real stoppage.',
          'A "bumped" failover on a line = the line stops and the running batch is scrapped. The state to sync is not only the output: timers, counters, sequence steps — miss one and the backup wakes up "young again" from the start.',
        ],
        callout: { text: '<b>An unsynced backup = a blank sheet of paper</b>: it has the will but no memory. Bumpless failover is the result of continuous sync, not of redundant hardware.' },
      },
      {
        short: 'No heartbeat',
        title: 'Pitfall: the two PLCs never talk — the primary dies silently and the output stays frozen for good',
        body: [
          'PLC B is there but <b>there is no heartbeat/monitor</b>: B does not know A is dead, A does not hand over write authority. A dies at second 10 → <b>nobody gives orders anymore</b>: the pump holds its dead state (metric <b>Leader</b> = PLC A forever) and the level drifts freely.',
          'This is the most dangerous silent failure: the system <i>looks</i> redundant (two green-light boxes on the cabinet) yet is actually <b>running uncontrolled</b>. Redundancy without a fault-detection mechanism is decoration.',
        ],
        callout: { text: '<b>Missing one of the three components (heartbeat, sync, leader election) loses the whole thing</b>. Test failover regularly — by actually killing the primary, not by trusting LED lights.' },
      },
    ],
  },
}
