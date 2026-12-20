// Lesson 03.2: Tags & scan rate — đặt tên biến, và tần suất lấy mẫu
// Mỗi chai chỉ nằm dưới cảm biến 0.4 s. Poller lấy mẫu tag BPS mỗi pollMs:
// 2000 ms bỏ lỡ gần hết, 500 ms bắt được phần lớn, 100 ms bắt chắc chắn.
// Mọi số liệu đo trực tiếp: true bottles = conveyor đếm, detected = poller đếm.
import { World, tank, pump, valve, plc, processLine, conveyor, filler, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'

// ── lesson-local: tag bảng — "named variable + type + live value + quality" ──
const tagTable = ({ names }) => ({
  kind: 'tags', id: uid(), name: 'TAGS', names,
  step() {},
})

// ── lesson-local: poller — máy khách lấy mẫu tag mỗi pollMs ──────────────────
// Sample khi CÓ chai trong cửa sổ cảm biến (BPS=1): đếm "detected bottles".
// over-poll (bước 5): mỗi poll lấy `tagsPerPoll` tag → tags/sec = rate × tags.
const poller = ({ pollMs = 500, tagsPerPoll = 1, tankName = 'T101' } = {}) => ({
  kind: 'poller', id: uid(), name: 'POLL', pollMs, tagsPerPoll, tankName,
  polls: 0, detected: 0, _t: 0, _prev: 0,
  rate() { return 1000 / this.pollMs * this.tagsPerPoll },
  step(dt) {
    const w = this.world; if (!w) return
    this._t += dt * 1000
    while (this._t >= this.pollMs) {
      this._t -= this.pollMs
      this.polls++
      const bps = w.byName('BPS')
      if (bps?.value >= 0.5 && this._prev < 0.5) this.detected++   // rising edge
      this._prev = bps?.value ?? 0
      // lưu snapshot tag (minh hoạ live value trong bảng tag)
      const t = w.byName(this.tankName)
      this.snapshot = { BPS: bps?.value ?? 0, LT101: t?.level ?? 0, P101: w.byName('P101')?.running ? 1 : 0 }
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  const t = w.add(tank({ name: 'T101', cap: 60, level: cfg.level ?? 0.8 }))
  w.add(pump({ name: 'P101', maxFlow: 0.22, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: 0 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 0.22 }))
  const c = w.add(conveyor({ name: 'C101', running: cfg.lineRunning ?? true, speed: 2.5, interval: 2.4 }))
  w.add(filler({ name: 'F101', mode: 'position', dose: 1, period: 2.9 }))
  // cảm biến gần: 1 khi có chai trong cửa sổ trạm chiết
  w.add({
    kind: 'sensor', id: uid(), name: 'BPS', failed: false, value: 0,
    step() {
      const c2 = this.world.byName('C101')
      this.value = (c2?.bottles ?? []).some(b => Math.abs(b.x - 0.35) < 0.04) ? 1 : 0
    },
  })
  w.add(plc({ name: 'PLC', scanMs: 100, logic: hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: 0.25, hi: 0.85 }) }))
  w.add(tagTable({ names: ['LT101', 'BPS', 'P101', 'C101_speed'] }))
  w.add(poller({ pollMs: cfg.pollMs ?? 500, tagsPerPoll: cfg.tagsPerPoll ?? 3 }))
  w.step(0)   // prime: BPS snapshot trước poll đầu tiên
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -4, gy: 0, label: 'Tank T101' },
    { id: 'P101', type: 'pump', gx: -1.5, gy: 1.5, label: 'Pump P101' },
    { id: 'C101', type: 'conveyor', gx: 1, gy: 2, label: 'Conveyor C101' },
    { id: 'F101', type: 'valve', gx: 1, gy: 1.2, label: 'Filler F101' },
    { id: 'BPS', type: 'sensor', gx: 1, gy: -0.3, label: 'BPS · bottle prox' },
    { id: 'PLC', type: 'plc', gx: -1.5, gy: -3.5, label: 'PLC' },
    { id: 'POLL', type: 'hmi', gx: 2.6, gy: -3.5, label: 'Poll client' },
    { id: 'TAGS', type: 'plc', gx: 0.5, gy: -5, label: 'Tag table' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'T101', to: 'F101', kind: 'pipe', when: w => (w.byName('F101')?.busy ?? 0) > 0 },
    { from: 'BPS', to: 'PLC', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', when: w => !!w.byName('P101')?.running },
    { from: 'PLC', to: 'TAGS', kind: 'wire', packet: 'data', rate: .6 },
    { from: 'TAGS', to: 'POLL', kind: 'wire', packet: 'data', rate: 3 },
  ],
})

const METRIC = {
  // chai THẬT = đã qua cảm biến (ra khỏi cửa sổ x ≥ 0.39) + đã rời dây
  passed: w => {
    const c = w.byName('C101')
    return c.produced + c.bottles.filter(b => b.x >= 0.39).length
  },
  bottles: w => {
    const p = w.byName('POLL')
    const seen = METRIC.passed(w)
    const det = p?.detected ?? 0
    return { k: 'bottles', v: `${Math.min(det, seen)}/${seen}`, cls: seen - det > 0 ? 'bad' : '' }
  },
  poll: w => ({ k: 'poll', v: `${w.byName('POLL')?.pollMs ?? 0} ms` }),
  missed: w => {
    const p = w.byName('POLL')
    const miss = Math.max(0, METRIC.passed(w) - (p?.detected ?? 0))
    return { k: 'missed', v: String(miss), cls: miss > 0 ? 'bad' : '' }
  },
  rate: w => ({ k: 'rate', v: `${Math.round(w.byName('POLL')?.rate() ?? 0)}/s` }),
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  line: w => { const c = w.byName('C101'); return { k: 'line', v: c.running ? 'RUN' : 'STOP', cls: c.running ? 'good' : '' } },
}
const metrics = (...keys) => w => keys.map(k => METRIC[k](w))

export default {
  id: 'tags-scanrate',
  minutes: 10,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Tag = biến có tên + kiểu + giá trị sống + chất lượng', step: 1 },
    { text: 'Poll chậm hơn sự kiện → bỏ lỡ sự kiện; poll ≥ 2–3× nhanh hơn', step: 3 },
    { text: 'Poll quá nhanh × quá nhiều tag → ngập link', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Tag là gì',
      title: 'Tag: đặt tên cho mỗi điểm dữ liệu của nhà máy',
      body: [
        'Dây chiết này có một bảng <span class="term">tag</span>: mỗi điểm dữ liệu có tên, kiểu và giá trị sống — <code>LT101</code> (mức bình, REAL), <code>BPS</code> (cảm biến gần chai, BOOL), <code>P101</code> (bơm chạy, BOOL), <code>C101_speed</code> (tốc độ băng tải). PLC cập nhật giá trị mỗi scan 100 ms; SCADA đọc từ bảng này, không bao giờ chạm vào thiết bị.',
        'Và mỗi tag có một <b>chất lượng poll</b>: máy khách hỏi bao lâu một lần. Metric <b>Poll</b> đang 500 ms — cảm giác "nhanh". Nhưng nhìn trạm chiết: mỗi chai chỉ nằm dưới <span class="term">BPS</span> trong ~0.4 giây. Câu hỏi của cả bài: poll 500 ms với sự kiện 0.4 s thì bắt được bao nhiêu?',
      ],
      callout: { kind: 'insight', text: '<b>Tag</b> = biến có tên + kiểu (BOOL/INT/REAL) + giá trị sống + chất lượng. SCADA đọc tag; tag là hợp đồng giữa PLC và tầng giám sát.' },
      world: stepWorld({ lineRunning: true, pollMs: 500 }),
      scene: sceneOf, metrics: metrics('level', 'line', 'poll', 'bottles'),
    },
    {
      chapter: 'problem', short: 'Poll 2 s',
      title: 'Poll 2000 ms: bỏ lỡ gần hết các chai',
      body: [
        'Máy khách poll <code>BPS</code> mỗi <b>2000 ms</b> — không hiếm ở hệ thống "tiết kiệm". Chai đi qua cảm biến trong 0.4 s: xác suất một lần poll rơi trúng cửa sổ chai chỉ ~0.4/2.0 = <b>20%</b>. Chạy thử 90 giây: <b>37</b> chai qua cảm biến, poller chỉ bắt được <b>8</b> — <b>29 chai</b> lướt qua mà hệ thống không hề biết.',
        'So hai metric: <b>Chai</b> (thật = đã rời dây + đang trên dây, từ conveyor) với <b>bỏ lỡ</b> (hiệu của thật − poller đếm được). Sự kiện nhanh + poll chậm = dữ liệu SCADA đẹp mà sự thật đã đi rồi.',
      ],
      callout: { kind: 'warn', text: 'Poll chậm không làm dữ liệu "trễ" — nó <b>xoá</b> sự kiện ngắn khỏi thế giới quan sát được. Trend vẫn vẽ, số vẫn cập nhật, nhưng thiếu thật.' },
      world: stepWorld({ lineRunning: true, pollMs: 2000 }),
      scene: sceneOf, metrics: metrics('bottles', 'missed', 'poll', 'line'),
    },
    {
      chapter: 'solution', short: 'Poll 500 ms',
      title: 'Poll 500 ms: bắt được phần lớn — nhưng chưa phải tất cả',      body: [
        'Giảm poll xuống <b>500 ms</b>: cửa sổ chai 0.4 s có cơ hội rơi vào lần hỏi kế tiếp. Metric <b>bỏ lỡ</b> co lại — 90 giây, 37 chai qua cảm biến, poller bắt được <b>29</b> (78%): <i>phần lớn</i>, nhưng vẫn lọt 8 chai đến–đi gọn giữa hai lần poll.',
        'Đây là vùng ranh giới: <b>được</b> chứ không <b>chắc</b>. Hệ thống thật chạy vậy là "được việc" đến một ngày băng tải nhanh hơn một chút — và dữ liệu bắt đầu im lặng.',
      ],
      callout: { kind: 'insight', text: 'Poll chỉ ngắn hơn sự kiện một chút = bắt được <i>phần lớn</i>, không phải <i>tất cả</i>. Muốn chắc chắn, cần dư biên — xem bước sau.' },
      world: stepWorld({ lineRunning: true, pollMs: 500 }),
      scene: sceneOf, metrics: metrics('bottles', 'missed', 'poll'),
    },
    {
      chapter: 'technique', short: 'Quy tắc 3×',
      title: 'Quy tắc: poll nhanh hơn sự kiện ngắn nhất ít nhất 2–3 lần',
      body: [
        'Poll <b>100 ms</b>: trong cửa sổ 0.4 s của một chai, poller ghé <b>4 lần</b> — không chai nào thoát được, metric <b>bỏ lỡ</b> giữ 0. Đây là quy tắc thực dụng của ngành: <code>poll ≤ (sự kiện ngắn nhất) / 3</code> — hay nói ngược lại, poll nhanh hơn sự kiện ngắn nhất bạn <i>phải</i> thấy ít nhất 2–3 lần.',
        'Lưu ý tầng: PLC vẫn scan 100 ms và <b>tự đếm chai chuẩn xác từng chai</b> (nó thấy BPS ngay trong vòng quét). Ta đang nói về tốc độ <b>tầng giám sát nhìn xuống</b> — SCADA không cần chạy nhanh bằng PLC, nhưng phải nhanh hơn sự kiện nó hứa quan sát.',
      ],
      callout: { kind: 'tip', text: '<b>Rule of thumb</b>: f_poll ≥ 2–3 × f_event. Sự kiện ngắn nhất bạn phải thấy quyết định poll — không phải thói quen "500 ms là chuẩn".' },
      world: stepWorld({ lineRunning: true, pollMs: 100 }),
      scene: sceneOf, metrics: metrics('bottles', 'missed', 'poll', 'line'),
    },
    {
      chapter: 'pitfall', short: 'Ngập link',
      title: 'Pitfall: poll nhanh × nhiều tag = ngập đường truyền',
      body: [
        'Giải pháp "poll 100 ms cho tất cả" gặp bức tường: máy khách này không poll 1 tag — nó poll cả bảng <b>3 tag mỗi chu kỳ</b> (LT101, BPS, P101). Tần số message = poll × số tag: 10 poll/s × 3 tag = <b>30 tag/s</b> chạy trên một đường link. Nhân với 200 PLC trong nhà máy: 6.000 giá trị/giây — link thật sẽ nghẽn, phản hồi trễ, và mọi tag chậm hơn cùng ngạt thở.',
        'Chữa là <span class="term">deadband + report-by-exception</span> (module 04): chỉ gửi khi giá trị đổi quá ngưỡng. Poll nhanh chỉ dành cho số ít tag sự kiện nhanh — không phải cho cả bảng.',
      ],
      callout: { kind: 'warn', text: '<b>tags/sec = (1/poll) × số tag mỗi poll</b>. Trước khi tăng tốc poll, hỏi: bao nhiêu tag THỰC SỰ cần nhanh? Phần còn lại nên deadband hoặc RBE.' },
      world: stepWorld({ lineRunning: true, pollMs: 100, tagsPerPoll: 3 }),
      scene: sceneOf, metrics: metrics('bottles', 'missed', 'poll', 'rate', 'level'),
    },
  ],
  en: {
    goals: [
      'Tag = named variable + type + live value + quality',
      'Poll slower than the event → missed events; poll ≥ 2–3× faster',
      'Poll too fast × too many tags → flooded link',
    ],
    steps: [
      {
        short: 'What is a tag',
        title: 'Tag: a name for every data point on the plant',
        body: [
          'This bottling line has a <span class="term">tag</span> table: every data point has a name, a type and a live value — <code>LT101</code> (tank level, REAL), <code>BPS</code> (bottle proximity sensor, BOOL), <code>P101</code> (pump running, BOOL), <code>C101_speed</code> (conveyor speed). The PLC updates the values every 100 ms scan; SCADA reads from this table and never touches the equipment.',
          'And every tag has a <b>poll quality</b>: how often the client asks for it. The <b>Poll rate</b> metric is 500 ms — feels "fast". But look at the filling station: each bottle stays under <span class="term">BPS</span> for only ~0.4 seconds. The question for the whole lesson: with a 500 ms poll and a 0.4 s event, how many bottles do you catch?',
        ],
        callout: { text: '<b>Tag</b> = named variable + type (BOOL/INT/REAL) + live value + quality. SCADA reads tags; a tag is the contract between the PLC and the monitoring layer.' },
      },
      {
        short: 'Poll 2 s',
        title: 'Poll 2000 ms: missing nearly all the bottles',
        body: [
          'The client polls <code>BPS</code> every <b>2000 ms</b> — not rare in "budget" systems. A bottle passes the sensor in 0.4 s: the chance that a poll lands inside the bottle window is only ~0.4/2.0 = <b>20%</b>. Run for 90 seconds: <b>37</b> bottles pass the sensor, the poller catches only <b>8</b> — <b>29 bottles</b> slip by without the system ever knowing.',
          'Compare the two metrics: <b>Bottles</b> (real = already left the line + still on the line, from the conveyor) and <b>Missed events</b> (real − counted by the poller). Fast event + slow poll = clean SCADA data while the truth has already moved on.',
        ],
        callout: { text: 'A slow poll does not make data "late" — it <b>erases</b> short events from the observable world. The trend still draws, numbers still update, but the truth is missing.' },
      },
      {
        short: 'Poll 500 ms',
        title: 'Poll 500 ms: catches most — but still not all',
        body: [
          'Drop the poll to <b>500 ms</b>: the 0.4 s bottle window now has a chance to land inside the next poll. The <b>Missed events</b> metric shrinks — over 90 seconds, 37 bottles pass the sensor, the poller catches <b>29</b> (78%): <i>most</i> of them, but 8 bottles still slip through between two polls.',
          'This is the borderline zone: <b>works</b> but not <b>guaranteed</b>. A real system running like this "gets by" until one day the conveyor speeds up a little — and the data starts going quiet.',
        ],
        callout: { text: 'A poll only slightly shorter than the event = catching <i>most</i>, not <i>all</i>. To be sure, you need margin — see the next step.' },
      },
      {
        short: '3× rule',
        title: 'Rule: poll at least 2–3 times faster than the shortest event',
        body: [
          'Poll at <b>100 ms</b>: within a bottle\'s 0.4 s window, the poller visits <b>4 times</b> — no bottle escapes, the <b>Missed events</b> metric stays at 0. This is the practical industry rule: <code>poll ≤ (shortest event) / 3</code> — or the other way round, poll 2–3 times faster than the shortest event you <i>must</i> see.',
          'Note the layer: the PLC still scans every 100 ms and <b>counts every bottle accurately on its own</b> (it sees BPS within its scan). We are talking about the speed of the <b>monitoring layer looking down</b> — SCADA does not need to run as fast as the PLC, but it must be faster than the event it promises to observe.',
        ],
        callout: { text: '<b>Rule of thumb</b>: f_poll ≥ 2–3 × f_event. The shortest event you must see decides the poll — not the habit "500 ms is the standard".' },
      },
      {
        short: 'Flooded link',
        title: 'Pitfall: fast poll × many tags = flooded link',
        body: [
          'The solution "poll 100 ms for everything" hits a wall: this client does not poll 1 tag — it polls the whole table at <b>3 tags per cycle</b> (LT101, BPS, P101). Message rate = poll rate × tag count: 10 polls/s × 3 tags = <b>30 tags/s</b> on one link. Multiply by 200 PLCs in the plant: 6,000 values/second — a real link will congest, responses lag, and every tag slows down together.',
          'The fix is <span class="term">deadband + report-by-exception</span> (module 04): only send when the value changes beyond the threshold. A fast poll is only for the few fast-event tags — not for the whole table.',
        ],
        callout: { text: '<b>tags/sec = (1/poll) × tags per poll</b>. Before speeding up the poll, ask: how many tags ACTUALLY need to be fast? The rest should use deadband or RBE.' },
      },
    ],
  },
}
