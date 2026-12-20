// Lesson 04.1: Polling vs Report-by-Exception (RBE)
// Master hỏi từng slave theo vòng (chu kỳ = số tag × thời gian 1 request) —
// chậm thì SCADA giữ dữ liệu cũ, độ trễ đo được khi mức rơi xuyên ngưỡng.
// RBE: slave chỉ gửi khi giá trị lệch quá deadband (kèm heartbeat) — nhẹ hơn
// hẳn với tín hiệu ổn; nhưng tín hiệu flapping past deadband mỗi scan → bão
// tin ngang polling. Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, valve, sensor, resetIds, uid } from '../../engine/sim.js'

// line xả theo nhu cầu khỏi bình (không cần bơm trong bài này)
const drainLine = ({ tankName = 'T101', valveName = 'V102', maxFlow = 1.0, name = 'demand', id = 'demand' } = {}) => ({
  kind: 'line', id, name,
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), v = w.byName(valveName)
    if (t && v) t.outflow += v.flow(maxFlow)
  },
})

// ── Master kiểu polling: hỏi vòng qua tags, mỗi request mất perRequestMs ────
// Chu kỳ poll = tags × perRequestMs. Mỗi vòng hỏi–đáp = 2 tin trên dây.
// Lag: khi mức thật rơi xuyên một biên nguyên-%, đo khoảng tới lần poll đầu
// tiên mà bản copy của master cũng xuống dưới biên đó (trung bình nhiều lần).
const pollMaster = ({ slaveName = 'RTU', tags = 8, perRequestMs = 25, name = 'SCADA' } = {}) => ({
  kind: 'pollMaster', id: uid(), name, slaveName, tags, perRequestMs,
  cycleMs: tags * perRequestMs,
  polls: 0, msgs: 0, lastValue: null, lastAt: 0, flash: 0,
  lag: null, lagSamples: 0, lagSum: 0, lagMax: 0,
  _acc: 0, _prevL: null, _prevT: 0, _pending: null,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    const v = w.byName('LT101').value
    // 1) mức thật vừa rơi xuyên một biên nguyên-%? nội suy đúng thời điểm
    if (this._prevL != null && v < this._prevL) {
      const b = Math.ceil(v * 100)
      if (b <= this._prevL * 100 && b > v * 100) {
        const frac = (this._prevL * 100 - b) / ((this._prevL - v) * 100)
        this._pending = { b, at: this._prevT + frac * (w.t - this._prevT) }
      }
    }
    this._prevL = v; this._prevT = w.t
    // 2) vòng poll: mỗi chu kỳ 1 request + 1 response
    this._acc += dt * 1000
    while (this._acc >= this.cycleMs) {
      this._acc -= this.cycleMs
      this.polls++
      this.msgs += 2                       // request + response
      this.lastValue = w.byName(this.slaveName).value()
      this.lastAt = w.t
      this.flash = 1
      const sl = w.byName(this.slaveName)
      if (sl) sl.flash = 1                     // điệp đáp trên dây (slave nháy)
      if (this._pending && this.lastValue * 100 < this._pending.b) {
        const l = (w.t - this._pending.at) * 1000
        this.lagSum += l; this.lagSamples++
        this.lagMax = Math.max(this.lagMax, l)
        this.lag = this.lagSum / this.lagSamples
        this._pending = null
      }
    }
  },
})

// ── Slave kiểu RBE: chỉ gửi khi |mới − đã gửi| > deadband, hoặc heartbeat ───
const rbeSlave = ({ sensorName = 'LT101', deadband = 0.02, heartbeat = 10, scanMs = 100, name = 'RTU' } = {}) => ({
  kind: 'rbeSlave', id: uid(), name, sensorName, deadband, heartbeat, scanMs,
  msgs: 0, reports: 0, beats: 0, lastSent: null, lastAt: 0, flash: 0,
  _acc: 0, _beat: 0,
  value() { return this.world.byName(this.sensorName).value },
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    this._acc += dt * 1000
    this._beat += dt * 1000
    while (this._acc >= this.scanMs) {
      this._acc -= this.scanMs
      const v = this.value()
      if (this.lastSent == null || Math.abs(v - this.lastSent) > this.deadband) {
        this.lastSent = v; this.lastAt = w.t
        this.msgs++; this.reports++; this.flash = 1
        this._beat = 0                         // vừa báo thì chưa cần heartbeat
      }
    }
    while (this._beat >= this.heartbeat * 1000) {
      this._beat -= this.heartbeat * 1000
      this.lastSent = this.value(); this.lastAt = w.t
      this.msgs++; this.beats++; this.flash = 1
    }
  },
})

// slave stub: bản copy slave giữ cho master hỏi — value() trả về đọc hiện tại
const stub = (name, kind) => ({
  kind, id: uid(), name, flash: 0,
  step(dt) { this.flash = Math.max(0, this.flash - dt * 6) },
  value() { return this.world.byName('LT101').value },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.47 }))
  w.add(valve({ name: 'V102', open: cfg.valveOpen ?? 39 }))   // xả 0.39 L/s → 0.39%/s
  w.add(drainLine({ valveName: 'V102', maxFlow: 1.0 }))
  const noisy = cfg.noise != null
  // nhiễu học được từ mô phỏng: flip ±amp đúng mỗi 100 ms (mỗi lần quét slave)
  w.add(sensor({ name: 'LT101', read: () => {
    const t = w.byName('T101').level
    if (!noisy) return t
    return t + cfg.noise.amp * (Math.floor(w.t / 0.1 + 1e-6) % 2 === 0 ? 1 : -1)
  } }))
  const mode = cfg.mode ?? 'poll'
  if (mode === 'poll' || mode === 'compare') {
    w.add(pollMaster({ slaveName: 'RTU', tags: cfg.tags ?? 8, perRequestMs: cfg.perRequest ?? 25 }))
    if (mode === 'poll') w.add(stub('RTU', 'rtu'))
  }
  if (mode === 'rbe' || mode === 'compare') {
    w.add(rbeSlave({ deadband: cfg.deadband ?? 0.02, heartbeat: cfg.heartbeat ?? 10 }))
    if (mode === 'rbe') w.add(stub('SCADA', 'scada'))
  }
  w.step(0)   // prime: sensor snapshot mức ban đầu trước scan đầu tiên
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 demand' },
    { id: 'LT101', type: 'sensor', gx: -3, gy: -1.2, label: 'LT101 · level' },
    { id: 'RTU', type: 'plc', gx: 0, gy: -3, label: 'RTU · slave' },
    { id: 'SCADA', type: 'hmi', gx: 3.5, gy: -3, label: 'SCADA · master' },
  ],
  links: [
    { from: 'T101', to: 'V102', kind: 'pipe', when: w => (w.byName('V102')?.open ?? 0) > 1 },
    { from: 'LT101', to: 'RTU', kind: 'wire', packet: 'data', rate: .4 },
    { from: 'SCADA', to: 'RTU', kind: 'wire', packet: 'data', when: w => (w.byName('SCADA')?.flash ?? 0) > 0 },
    { from: 'RTU', to: 'SCADA', kind: 'wire', packet: 'data', when: w => (w.byName('RTU')?.flash ?? 0) > 0 },
  ],
})

const pct = v => `${Math.round(v * 100)}%`
const perSec = (n, t) => t > 0 ? (n / t).toFixed(1) : '0.0'

// mỗi mode một bộ metric — đều đọc từ trạng thái sống của world
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: pct(t.level), cls: t.level <= 0.05 ? 'bad' : '' } },
  cycle: w => ({ k: 'cycle', v: `${w.byName('SCADA').cycleMs} ms` }),
  msgsPoll: w => { const m = w.byName('SCADA'); return { k: 'msgsPoll', v: perSec(m.msgs, w.t), cls: m.msgs / Math.max(w.t, 1e-9) > 15 ? 'bad' : '' } },
  msgsRbe: w => { const m = w.byName('RTU'); return { k: 'msgsRbe', v: perSec(m.msgs, w.t) } },
  msgs: w => { const m = w.byName('RTU'); const r = m.msgs / Math.max(w.t, 1e-9); return { k: 'msgs', v: perSec(m.msgs, w.t), cls: r > 5 ? 'bad' : '' } },
  staleness: w => {
    const src = w.byName('SCADA')?.kind === 'pollMaster' ? w.byName('SCADA') : w.byName('RTU')
    const age = Math.max(0, w.t - src.lastAt) * 1000
    return { k: 'staleness', v: age >= 1000 ? `${(age / 1000).toFixed(1)} s` : `${Math.round(age)} ms`, cls: age > 4500 ? 'bad' : '' }
  },
  lag: w => { const m = w.byName('SCADA'); return { k: 'lag', v: m.lag == null ? '—' : `${Math.round(m.lag)} ms` } },
  sensor: w => { const s = w.byName('LT101'); return { k: 'sensor', v: pct(s.value), cls: s.failed ? 'bad' : '' } },
  saving: w => {
    const rbe = w.byName('RTU').msgs / Math.max(w.t, 1e-9)
    const poll = w.byName('SCADA').msgs / Math.max(w.t, 1e-9)
    const s = poll > 0 ? Math.max(0, 1 - rbe / poll) * 100 : 0
    return { k: 'saving', v: `${Math.round(s)}%`, cls: s > 90 ? 'good' : '' }
  },
}

export default {
  id: 'polling-rbe',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Polling: chu kỳ = số tag × thời gian 1 request — poll chậm thì SCADA nhìn dữ liệu cũ', step: 2 },
    { text: 'RBE: chỉ gửi khi đổi quá deadband + heartbeat — giảm ~98% tin nhắn với tín hiệu ổn', step: 3 },
    { text: 'Cạm bẫy RBE storm: tín hiệu flapping past deadband mỗi scan → bão tin ngang polling', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Hỏi lần lượt',
      title: 'Master poll từng slave: chu kỳ 200 ms — độ trễ thấy được',
      body: [
        'Trên một đường truyền serial, SCADA (master) không đọc được bộ nhớ RTU — nó phải <b>hỏi từng tag lần lượt</b>: hỏi tag 1, đợi đáp, hỏi tag 2… Chu kỳ poll = số tag × thời gian một request. Ở đây 8 tag × 25 ms = <b>200 ms</b> — SCADA chỉ chạm vào mức bình 5 lần mỗi giây.',
        'Van xả lấy 0.39 L/s: mức rơi đều ~0.39%/s từ 47%. Mỗi khi mức thật rút xuống dưới một biên nguyên-%, master phải đợi tới vòng poll kế tiếp mới biết — metric <b>Trễ thấy</b> là trung bình những khoảng đó: khoảng <b>nửa chu kỳ</b>, và chậm nhất cũng chỉ xấp xỉ một chu kỳ 200 ms (cộng tối đa một nhịp mô phỏng). Nhìn thêm <b>Số liệu cũ</b>: tuổi bản copy SCADA đang giữ phập phù trong 0–100 ms ở nhịp mô phỏng 0,1 s (trần là trọn một chu kỳ 200 ms).',
      ],
      callout: { kind: 'insight', text: '<b>Poll cycle = tags × request time</b>. Thêm tag là chậm vòng poll — độ tươi dữ liệu đi theo số lượng tag, không theo ý muốn của bạn.' },
      world: stepWorld({ mode: 'poll', tags: 8, perRequest: 25 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.cycle(w), METRIC.msgsPoll(w), METRIC.staleness(w), METRIC.lag(w)],
    },
    {
      chapter: 'solution', short: 'Poll nhanh hơn',
      title: 'Poll nhanh: độ trễ giảm đôi — giá là tin nhắn gấp đôi',
      body: [
        'Muốn SCADA nhìn "sống" hơn: tách tag mức vào vòng poll ngắn — chỉ 4 tag mỗi vòng × 25 ms = <b>100 ms</b>. Độ trễ thấy giảm theo đúng tỉ lệ: trung bình còn khoảng <b>nửa</b> giá trị cũ.',
        'Nhưng nhìn <b>Polling tin/s</b>: từ 10 lên <b>20 tin/s</b> — gấp đôi, vì mỗi chu kỳ vẫn phải trả 2 tin (hỏi + đáp) dù giá trị không hề đổi. Poll nhanh hơn là mua độ tươi bằng <b>băng thông</b> — với hàng trăm tag thật, cách này chóng hết đường truyền.',
      ],
      callout: { kind: 'tip', text: 'Nhà máy thật chia lớp poll: tag quan trọng poll nhanh, tag chậm (nhiệt độ môi trường) poll dài — hiếm khi poll nhanh được tất cả.' },
      world: stepWorld({ mode: 'poll', tags: 4, perRequest: 25 }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.cycle(w), METRIC.msgsPoll(w), METRIC.staleness(w), METRIC.lag(w)],
    },
    {
      chapter: 'technique', short: 'RBE',
      title: 'Report-by-exception: chỉ gửi khi có gì đổi',
      body: [
        'Lật ngược trò chơi: slave tự canh giá trị của mình (quét 100 ms) và <b>chỉ gửi khi lệch quá deadband 2%</b> so với lần gửi trước; ngoài ra 1 tin <span class="term">heartbeat</span> mỗi 10 s để master biết nó còn sống.',
        'Mức rơi 0.39%/s — phải hơn 5 giây mới dời đủ 2%: RBE chỉ lên tiếng khi mức đổi, khoảng <b>0.2 tin/s</b> (báo đổi mỗi ~5,1 s; heartbeat 10 s chỉ xen vào khi tín hiệu đứng yên) thay vì 10. Đổi lại, metric <b>Số liệu cũ</b> phình tới ~5 s giữa hai tin — SCADA chấp nhận giữ dữ liệu cũ, heartbeat 10 s là chặn trên cho tuổi dữ liệu.',
      ],
      callout: { kind: 'insight', text: '<b>RBE = trả bằng độ tươi, mua bằng băng thông</b>. Với tín hiệu ổn 99% thời gian, đây là món hời; heartbeat quyết định độ cũ tối đa mà bạn chấp nhận.' },
      world: stepWorld({ mode: 'rbe' }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.msgsRbe(w), METRIC.staleness(w)],
    },
    {
      chapter: 'technique', short: 'Đặt cạnh nhau',
      title: 'Cùng một tín hiệu, hai giao thức: tiết kiệm ~98%',
      body: [
        'Cùng bình, cùng van xả — nhưng hai đường song song: master kiểu poll 8 tag (chu kỳ 200 ms) và slave kiểu RBE (deadband 2%, heartbeat 10 s). Chạy một lúc rồi so hai metric.',
        '<b>Polling tin/s</b> đứng yên ở 10 — trả giá đều đều kể cả khi chẳng có gì đổi. <b>RBE tin/s</b> nằm ở ~0.2 — chỉ giao thông khi dữ liệu thật sự đổi. Metric <b>Tiết kiệm</b> cho thấy phần băng thông RBE bỏ lại: khoảng <b>98%</b> với tín hiệu chậm như mức bình này.',
      ],
      callout: { kind: 'tip', text: 'RBE là gốc của nhiều giao thức hiện đại: OPC UA subscription, MQTT publish-on-change, SNMP trap — đều là "đừng hỏi, để tôi báo".' },
      world: stepWorld({ mode: 'compare' }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.msgsPoll(w), METRIC.msgsRbe(w), METRIC.saving(w)],
    },
    {
      chapter: 'pitfall', short: 'RBE storm',
      title: 'Cạm bẫy: tín hiệu flapping — RBE biến thành bão tin',
      body: [
        'Giờ cảm biến mức bị nhiễu: tín hiệu nhảy ±3% quanh mức thật (metric <b>Cảm biến</b>) — và nhiễu lật dấu đúng mỗi 100 ms, tức <b>mỗi lần slave quét</b> là lệch quá deadband 2% so với lần gửi trước. Slave lập tức gửi. Rồi lập tức gửi nữa.',
        'Kết quả: metric <b>Tin nhắn/s</b> phình tới <b>~10 tin/s</b> — ngang bằng nhịp polling đầy đủ 8 tag ở bước đầu, gấp ~45–50 lần RBE trên tín hiệu ổn. RBE trên tín hiệu flapping tệ không kém polling: bão tin quét sạch băng thông và kéo theo bão báo động phía sau. Trước khi bật RBE: lọc tín hiệu, hoặc chọn deadband lớn hơn biên độ nhiễu.',
      ],
      callout: { kind: 'warn', text: '<b>Deadband phải lớn hơn nhiễu</b>. Tín hiệu flapping past deadband mỗi scan = bão tin + bão báo động (module 05). Không lọc được thì quay lại polling có nhịp.' },
      world: stepWorld({ mode: 'rbe', noise: { amp: 0.03 } }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.sensor(w), METRIC.msgs(w), METRIC.staleness(w)],
    },
  ],
  en: {
    goals: [
      'Polling: cycle = number of tags × time for 1 request — slow polling means SCADA sees stale data',
      'RBE: send only when the change exceeds deadband + heartbeat — ~98% fewer messages on a steady signal',
      'RBE storm trap: a signal flapping past deadband every scan → message storm as bad as polling',
    ],
    steps: [
      {
        short: 'Poll one by one',
        title: 'Master polls each slave: 200 ms cycle — visible lag',
        body: [
          'On a serial link, SCADA (master) can\'t read the RTU\'s memory — it has to <b>ask each tag in turn</b>: ask tag 1, wait for reply, ask tag 2… Poll cycle = number of tags × time per request. Here 8 tags × 25 ms = <b>200 ms</b> — SCADA only touches the tank level 5 times per second.',
          'The drain valve takes 0.39 L/s: level falls steadily at ~0.39%/s from 47%. Every time the true level drops below a whole-% boundary, the master has to wait for the next poll round to know — the <b>Observed lag</b> metric is the average of those intervals: about <b>half a cycle</b>, and at worst roughly one 200 ms cycle (plus at most one simulation tick). Also watch <b>Data age</b>: the age of SCADA\'s copy fluctuates between 0–100 ms at the 0.1 s simulation tick (ceiling is a full 200 ms cycle).',
        ],
        callout: { text: '<b>Poll cycle = tags × request time</b>. More tags means a slower poll cycle — data freshness follows tag count, not your wishes.' },
      },
      {
        short: 'Poll faster',
        title: 'Poll faster: lag drops in half — the price is double the messages',
        body: [
          'To make SCADA look "livelier": split the level tag into a short poll cycle — only 4 tags per round × 25 ms = <b>100 ms</b>. Observed lag drops proportionally: on average about <b>half</b> the old value.',
          'But look at <b>Polling msg/s</b>: from 10 up to <b>20 msg/s</b> — double, because each cycle still pays 2 messages (request + reply) even when nothing changed. Polling faster buys freshness with <b>bandwidth</b> — with hundreds of real tags, this quickly runs out of link.',
        ],
        callout: { text: 'Real plants split polling into tiers: important tags poll fast, slow tags (ambient temperature) poll slowly — rarely can everything poll fast.' },
      },
      {
        short: 'RBE',
        title: 'Report-by-exception: send only when something changes',
        body: [
          'Flip the game: the slave watches its own value (scans every 100 ms) and <b>only sends when the change exceeds the 2% deadband</b> from the last send; plus one <span class="term">heartbeat</span> message every 10 s so the master knows it\'s alive.',
          'Level falls 0.39%/s — it takes over 5 seconds to move a full 2%: RBE only speaks when the level changes, about <b>0.2 msg/s</b> (report every ~5.1 s; the 10 s heartbeat only steps in when the signal is steady) instead of 10. In return, the <b>Data age</b> metric grows to ~5 s between messages — SCADA accepts stale data, and the 10 s heartbeat is the upper bound on data age.',
        ],
        callout: { text: '<b>RBE = trade freshness for bandwidth</b>. For a signal that\'s steady 99% of the time, it\'s a bargain; the heartbeat decides the maximum staleness you accept.' },
      },
      {
        short: 'Side by side',
        title: 'Same signal, two protocols: ~98% saved',
        body: [
          'Same tank, same drain valve — but two paths in parallel: a polling master with 8 tags (200 ms cycle) and an RBE slave (2% deadband, 10 s heartbeat). Run for a while and compare the two metrics.',
          '<b>Polling msg/s</b> sits at 10 — paying steadily even when nothing changes. <b>RBE msg/s</b> sits at ~0.2 — traffic only when data actually changes. The <b>Bandwidth saved</b> metric shows what RBE leaves on the table: about <b>98%</b> for a slow signal like this tank level.',
        ],
        callout: { text: 'RBE is the root of many modern protocols: OPC UA subscription, MQTT publish-on-change, SNMP trap — all are "don\'t ask, let me report".' },
      },
      {
        short: 'RBE storm',
        title: 'Trap: flapping signal — RBE turns into a message storm',
        body: [
          'Now the level sensor is noisy: the signal jumps ±3% around the true level (the <b>Sensor signal</b> metric) — and the noise flips sign exactly every 100 ms, i.e. <b>every slave scan</b> the value is more than the 2% deadband away from the last send. The slave sends immediately. Then sends again immediately.',
          'Result: the <b>Messages/s</b> metric swells to <b>~10 msg/s</b> — matching the full 8-tag polling rate from the first step, ~45–50× the RBE rate on a steady signal. RBE on a flapping signal is no better than polling: the message storm eats all the bandwidth and drags an alarm storm behind it. Before enabling RBE: filter the signal, or pick a deadband wider than the noise amplitude.',
        ],
        callout: { text: '<b>Deadband must be larger than the noise</b>. A signal flapping past deadband every scan = message storm + alarm storm (module 05). If you can\'t filter it, go back to paced polling.' },
      },
    ],
  },
}
