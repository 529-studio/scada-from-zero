// Lesson 04.2: Modbus — bảng thanh ghi phẳng
// Master hỏi theo unit id + function code + địa chỉ thanh ghi; giá trị là số
// nguyên 16-bit thô, phải scale mới ra giá trị kỹ thuật. Off-by-one (PDU 0-based
// vs "40001" 1-based của người) ghi nhầm thanh ghi; float 32-bit nằm ở 2 thanh
// ghi mà chỉ ghi một nửa → giải mã ra rác; FC/địa chỉ sai → exception 0x01/0x02.
// Mọi số liệu đo trực tiếp từ mô phỏng — không hardcode.
import { World, tank, pump, resetIds, uid } from '../../engine/sim.js'

// ── Function codes mà slave này hỗ trợ ───────────────────────────────────────
export const FUNCTION = {
  3: { name: 'Read Holding Registers', area: 'HR' },
  4: { name: 'Read Input Registers', area: 'IR' },
  6: { name: 'Write Single Register', area: 'HR' },
}

// ── Slave Modbus: ngân hàng thanh ghi 16-bit + bộ xử lý exception ────────────
// regs: { HR: {addr: {tag, size?}}, IR: {addr: {tag, size?}} } — addr PDU 0-based
export const modbusSlave = ({ name = 'RTU', unitId = 1, regs = {} } = {}) => ({
  kind: 'modbusSlave', id: uid(), name, unitId,
  HR: new Array(64).fill(0),           // holding registers (đọc/ghi được)
  IR: new Array(64).fill(0),           // input registers (chỉ đọc)
  map: Object.entries(regs).flatMap(([area, rows]) =>
    Object.entries(rows).map(([addr, spec]) => ({ area, addr: Number(addr), size: spec.size ?? 1, tags: spec.tags ?? [spec.tag] }))),
  requests: 0, responses: 0, exceptions: 0, lastEx: null,
  lastFn: null, lastAddr: null, lastVal: null, flash: 0, _acc: 0,
  // (fn, addr) có rơi đúng vào một hàng đã khai báo không? (không nhận lỗ hổng giữa bảng)
  valid(fn, addr) {
    const f = FUNCTION[fn]
    if (!f) return false
    const rows = this.map.filter(r => r.area === f.area)
    return rows.some(r => addr >= r.addr && addr <= r.addr + r.size - 1)
  },
  // một giao dịch → {ok, value?, ex?}; fn=6 ghi HR; sai → exception 0x01/0x02
  transact({ fn, addr, value }) {
    this.requests++
    this.flash = 1
    if (!FUNCTION[fn]) { this.exceptions++; this.lastEx = 0x01; return { ok: false, ex: 0x01 } }      // illegal function
    if (!this.valid(fn, addr)) { this.exceptions++; this.lastEx = 0x02; return { ok: false, ex: 0x02 } } // illegal data address
    if (fn === 6) this.HR[addr] = value & 0xFFFF
    const raw = (FUNCTION[fn].area === 'HR' ? this.HR : this.IR)[addr]
    this.responses++
    this.lastFn = fn; this.lastAddr = addr; this.lastVal = raw
    return { ok: true, value: raw }
  },
  // khởi tạo bảng: IR0 snapshot mức bình ban đầu (AI card làm việc ngay lúc cấp nguồn)
  prime(w) {
    const t = w.byName('T101')
    if (t) this.IR[0] = Math.round(Math.min(1, Math.max(0, t.level)) * 4095)
    return this
  },
  // mỗi 100 ms: AI card cập nhật IR0 từ cảm biến; ngõ ra copy HR0 ra bơm
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    this._acc += dt * 1000
    while (this._acc >= 100) {
      this._acc -= 100
      const t = w.byName('T101')
      if (t) this.IR[0] = Math.round(Math.min(1, Math.max(0, t.level)) * 4095)
      const p = w.byName('P101')
      if (p) p.running = this.HR[0] > 0
    }
  },
})

// ── Master: thời gian 1 giao dịch suy từ baud (8-byte hỏi + 7-byte đáp) ──────
export const modbusMaster = ({ slaveName = 'RTU', name = 'SCADA', baud = 9600 } = {}) => ({
  kind: 'modbusMaster', id: uid(), name, slaveName, baud,
  txMs: Math.round(((8 + 7) * 10 / baud) * 1000 * 10) / 10,   // 15.6 ms @ 9600
  regs: {}, exceptions: 0, last: null, lastEx: null, flash: 0,
  queue: [], pollTags: [], _acc: 0, _i: 0,
  // đọc/ghi chủ động (dùng trong test và kịch bản); mọi giao dịch đi qua _tx
  read(slave, fn, addr) { return this._tx(slave, { fn, addr }) },
  write(slave, addr, value) { return this._tx(slave, { fn: 6, addr, value }) },
  _tx(slave, tx) {
    const r = slave.transact(tx)
    this.flash = 1
    this.last = { ...tx, ...r }
    if (!r.ok) { this.exceptions++; this.lastEx = r.ex }
    else this.regs[`${FUNCTION[tx.fn]?.area}:${tx.addr}`] = r.value
    return r
  },
  step(dt) {
    const w = this.world
    const slave = w.byName(this.slaveName)
    if (!slave) return
    this.flash = Math.max(0, this.flash - dt * 6)
    this._acc += dt * 1000
    // kịch bản one-shot: mỗi mục chạy đúng một lần khi tới thời điểm `at`
    while (this.queue.length && w.t >= this.queue[0].at - 1e-9) {
      const item = this.queue.shift()
      this._tx(slave, item.tx)
    }
    // poll vòng tròn qua pollTags, mỗi giao dịch mất txMs
    if (this.pollTags.length) {
      while (this._acc >= this.txMs) {
        this._acc -= this.txMs
        this._tx(slave, this.pollTags[this._i++ % this.pollTags.length])
      }
    } else this._acc = 0
  },
})

// ── scaling: raw 0..4095 → 0..100 % (thang phổ biến của card AI 12-bit) ──────
export const scale = (raw, rawMax = 4095, engMax = 100) => (raw / rawMax) * engMax

// ── 32-bit float gói vào 2 thanh ghi: trả [word đầu, word sau] theo thứ tự
// little-endian của bộ nhớ float (word thấp trước) — đủ cho bài học; Modbus
// thật phải quy ước thứ tự byte/word giống nhau giữa master và slave ────────
export const packFloat = v => {
  const b = new Uint8Array(new Float32Array([v]).buffer)
  return [(b[0] << 8) | b[1], (b[2] << 8) | b[3]]
}
export const unpackFloat = (hi, lo) => {
  const b = new Uint8Array([(hi >> 8) & 0xFF, hi & 0xFF, (lo >> 8) & 0xFF, lo & 0xFF])
  return new Float32Array(b.buffer)[0]
}

// line: bơm đẩy nước vào bình (không van trong bài này)
const pumpLine = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'line', id: uid(), name: 'supply',
  step() {
    const w = this.world; if (!w) return
    const t = w.byName(tankName), p = w.byName(pumpName)
    if (t && p && p.running) t.inflow += p.flow()
  },
})

const SETPOINT_F32 = 42.7          // đích mức demo, nằm ở HR 2–3
const [SP_W0, SP_W1] = packFloat(SETPOINT_F32)

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.5 }))
  w.add(pump({ name: 'P101', maxFlow: 1.0, running: false }))
  w.add(pumpLine({}))
  const rtu = w.add(modbusSlave({ name: 'RTU', regs: {
    HR: { 0: { tag: 'PUMP_CMD' }, 1: { tag: 'LEVEL_SET' }, 2: { tag: 'LEVEL_F32', size: 2 } },
    IR: { 0: { tag: 'LEVEL_RAW' } },
  } }))
  const master = w.add(modbusMaster({ slaveName: 'RTU' }))
  master.queue = (cfg.script ?? []).map(s => ({ at: s.at, tx: s.tx }))
  master.pollTags = cfg.pollTags ?? []
  rtu.prime(w)   // AI card snapshots the initial level before the first transaction
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = () => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'P101', type: 'pump', gx: 0, gy: 1, label: 'Pump P101' },
    { id: 'RTU', type: 'plc', gx: 0, gy: -3, label: 'RTU · unit 1' },
    { id: 'SCADA', type: 'hmi', gx: 3.5, gy: -3, label: 'SCADA · master' },
  ],
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w => !!w.byName('P101')?.running },
    { from: 'SCADA', to: 'RTU', kind: 'wire', packet: 'data', when: w => (w.byName('SCADA')?.flash ?? 0) > 0 },
    { from: 'RTU', to: 'SCADA', kind: 'wire', packet: 'data', when: w => (w.byName('RTU')?.flash ?? 0) > 0 },
  ],
})

const hex4 = v => '0x' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0')
const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level <= 0.05 ? 'bad' : '' } },
  raw: w => { const r = w.byName('RTU'); return { k: 'raw', v: `${r.IR[0]}` } },
  hex: w => { const r = w.byName('RTU'); return { k: 'hex', v: hex4(r.IR[0]) } },
  eng: w => { const r = w.byName('RTU'); return { k: 'eng', v: `${scale(r.IR[0]).toFixed(1)}%` } },
  pumpcmd: w => { const r = w.byName('RTU'), p = w.byName('P101'); return { k: 'pumpcmd', v: r.HR[0] ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  setpoint: w => { const r = w.byName('RTU'); return { k: 'mbSetpoint', v: `${scale(r.HR[1]).toFixed(2)}%` } },
  float: w => { const r = w.byName('RTU'); return { k: 'float', v: unpackFloat(r.HR[2], r.HR[3]).toFixed(2) } },
  exceptions: w => { const r = w.byName('RTU'); return { k: 'exceptions', v: `${r.exceptions}`, cls: r.exceptions > 0 ? 'bad' : '' } },
  lastex: w => { const r = w.byName('RTU'); return { k: 'lastex', v: r.lastEx == null ? '—' : '0x' + r.lastEx.toString(16).toUpperCase().padStart(2, '0') } },
  requests: w => { const r = w.byName('RTU'); return { k: 'requests', v: `${r.requests}` } },
  reqms: w => { const m = w.byName('SCADA'); return { k: 'reqms', v: `${m.txMs} ms` } },
}

export default {
  id: 'modbus',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Modbus = bảng thanh ghi phẳng: unit id + function code + địa chỉ', step: 1 },
    { text: 'Giá trị là raw 16-bit — phải scale mới ra giá trị kỹ thuật', step: 2 },
    { text: 'Off-by-one ghi nhầm thanh ghi; float 2 thanh ghi ghi thiếu nửa → rác; sai FC/địa chỉ → exception', step: 4 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Bảng thanh ghi',
      title: 'Không có "tag" — chỉ có thanh ghi số 0, 1, 2…',
      body: [
        'Modbus không có khái niệm tên biến: slave lộ ra một <b>bảng thanh ghi phẳng</b> — mảng số nguyên 16-bit đánh số từ 0. Master đọc/ghi bằng bộ ba <span class="term">unit id + function code + địa chỉ</span>, ví dụ <code>unit 1, FC3 (đọc holding), addr 0</code>. RTU trong scene khai báo 3 vùng: addr 0 = lệnh bơm, addr 1 = đích mức, addr 2–3 = một cặp thanh ghi dành cho số 32-bit.',
        'Người gọi tên "hay dùng": <span class="term">40001</span> nghĩa là holding register <i>thứ nhất</i> (PDU addr 0), <span class="term">30001</span> là input register thứ nhất. Master SCADA dịch tên bạn gõ thành địa chỉ PDU — và đó chính là chỗ sinh ra lỗi off-by-one ở bước sau. Hiện các thanh ghi holding khởi đầu = 0 (bơm OFF, đích mức 0%); riêng input register đầu đã có raw mức bình 2048. Master vẫn poll đều mỗi 15.6 ms một giao dịch ở 9600 baud.',
      ],
      callout: { kind: 'insight', text: '<b>Modbus không biết tên</b>: không tag, không đơn vị, không kiểu dữ liệu. Chỉ có số 16-bit tại địa chỉ — ý nghĩa do con người quy ước.' },
      world: stepWorld({ pollTags: [{ fn: 3, addr: 0 }, { fn: 3, addr: 1 }, { fn: 4, addr: 0 }] }),
      scene: sceneOf,
      metrics: w => [METRIC.level(w), METRIC.pumpcmd(w), METRIC.reqms(w), METRIC.requests(w), METRIC.exceptions(w)],
    },
    {
      chapter: 'technique', short: 'Scale',
      title: 'Raw 16-bit → giá trị kỹ thuật: scale là bắt buộc',
      body: [
        'Cảm biến mức cắm vào card AI 12-bit: mức 0–100% được mã hoá thành số nguyên <b>0–4095</b> nằm ở input register đầu (tên gọi 30001, PDU addr 0, đọc bằng FC4). Metric <b>Raw</b> là số nguyên thô trên dây; <b>Hex</b> là dạng nó thực sự đi trong khung Modbus; <b>Giá trị KT</b> là sau khi master nhân ngược: <code>eng = raw ÷ 4095 × 100</code>.',
        'Mức bình đang 50% → raw 2048 → hex 0x0800 → giá trị kỹ thuật 50.0%. Quên scale, vẽ raw lên màn hình: bình "50%" hiện "2048" — hoặc tệ hơn, mọi ngưỡng so sánh đều sai bét. Số trong Modbus <b>luôn là số nguyên thô</b>: đơn vị và thang đo là việc của lớp trên.',
      ],
      callout: { kind: 'insight', text: '<b>Raw ≠ engineering</b>: 16-bit chỉ là thang. Quy ước thang (0–4095? 0–65535? bù 2?) phải khớp giữa slave và master, nếu không mọi giá trị đều sai.' },
      world: stepWorld({ pollTags: [{ fn: 4, addr: 0 }] }),
      scene: sceneOf,
      metrics: w => [METRIC.raw(w), METRIC.hex(w), METRIC.eng(w), METRIC.level(w)],
    },
    {
      chapter: 'technique', short: 'Ghi lệnh',
      title: 'Ghi thanh ghi = ra lệnh thật: FC6 addr 0 = 1 là bật bơm',
      body: [
        'Giây thứ 2, kịch bản ghi <code>FC6 (write single register) addr 0 = 1</code> — RTU copy giá trị đó ra ngõ vật lý: bơm <b>P101 chạy thật</b>, nước dâng thật trong bình. Giây thứ 5 ghi addr 1 = 2048 (đích mức 50,01%). Giây thứ 8 ghi addr 0 = 0 — bơm dừng.',
        'Mỗi giao dịch tốn 15.6 ms đường truyền ở 9600 baud; ghi xong muốn chắc thì đọc lại — hai giao dịch cho một lệnh. Thanh ghi không phải màn hình: <b>ghi là ra lệnh cho máy móc</b>. Xem metric <b>Mức bình</b>: bơm 1.0 l/s trên bình 100 lít — mức dâng đều đúng <b>1%/s</b> từ khi lệnh = 1 (giây 2) tới khi về 0 (giây 8): 50% → 56%.',
      ],
      callout: { kind: 'tip', text: '<b>Write rồi read-back</b>: thanh ghi không trả lời "đã xong". Với lệnh quan trọng, đọc lại địa chỉ vừa ghi để xác nhận giá trị đã nằm trong RTU.' },
      world: stepWorld({
        pollTags: [{ fn: 4, addr: 0 }],
        script: [
          { at: 2, tx: { fn: 6, addr: 0, value: 1 } },
          { at: 5, tx: { fn: 6, addr: 1, value: 2048 } },
          { at: 8, tx: { fn: 6, addr: 0, value: 0 } },
        ],
      }),
      scene: sceneOf,
      metrics: w => [METRIC.pumpcmd(w), METRIC.setpoint(w), METRIC.reqms(w), METRIC.level(w)],
    },
    {
      chapter: 'pitfall', short: 'Off-by-one',
      title: 'Off-by-one: ghi "40001" nhưng PDU addr 1 — lệnh rơi vào thanh ghi bên cạnh',
      body: [
        'Lỗi kinh điển: muốn bật bơm, kỹ sư nhìn bảng "40001 = PUMP_CMD" rồi ghi vào <i>địa chỉ 1</i> — vì công cụ của anh ta đếm 1-based. Nhưng "40001" là <b>tên gọi thứ tự</b>; địa chỉ PDU thật trên dây là <b>0</b>. Kết quả: addr 1 = 1 không bật bơm — nó ghi vào <b>thanh ghi đích mức</b> bên cạnh (metric <b>Đích</b> nhích lên 0.02%, bơm vẫn OFF).',
        'Chưa hết: đích mức thật ra là <b>số 32-bit nằm ở 2 thanh ghi liên tiếp</b> (addr 2–3). Giây 6, gỡ lỗi bằng cách ghi 42.7 (float 32-bit) vào… nhầm chỉ thanh ghi đầu (addr 2): thanh ghi đầu nhận 0xCDCC, thanh ghi kế vẫn 0x0000 → RTU ghép cặp giải mã ra <b>0.00</b> — số "hợp lệ" trên màn hình nhưng sai hoàn toàn, không exception nào báo. Giây 10, ghi nốt thanh ghi còn lại (addr 3 = 0x2A42): đủ cặp → giá trị về đúng <b>42.70</b>. Hai thanh ghi là <b>một</b> giá trị — ghi thiếu nửa là hỏng giá trị.',
      ],
      callout: { kind: 'warn', text: '<b>"40001" là tên, 0 là địa chỉ</b>. Kiểm tra công cụ của bạn đếm từ 0 hay từ 1 — lệch một là ghi nhầm sang thiết bị bên cạnh. Số 32-bit phải ghi đủ cả cặp.' },
      world: stepWorld({
        pollTags: [{ fn: 4, addr: 0 }],
        script: [
          { at: 2, tx: { fn: 6, addr: 1, value: 1 } },                      // off-by-one: "40001"→addr 1
          { at: 6, tx: { fn: 6, addr: 2, value: SP_W0 } },                  // float: chỉ word đầu
          { at: 10, tx: { fn: 6, addr: 3, value: SP_W1 } },                 // …giờ mới đủ cặp
        ],
      }),
      scene: sceneOf,
      metrics: w => [METRIC.pumpcmd(w), METRIC.setpoint(w), METRIC.float(w), METRIC.exceptions(w)],
    },
    {
      chapter: 'pitfall', short: 'Exception',
      title: 'Sai function code / địa chỉ — slave trả exception, không âm thầm',
      body: [
        'Kịch bản 4 cú đánh sai: giây 2 ghi FC6 vào addr 100 — ngoài bảng đã khai báo → exception <b>0x02</b> <span class="term">illegal data address</span>. Giây 4 gọi FC5 — hàm slave này không hỗ trợ (chỉ có FC3/4/6) → exception <b>0x01</b> <span class="term">illegal function</span>. Giây 6, đọc FC4 một addr IR chưa khai báo → 0x02. Giây 8, đọc FC3 addr 200 → 0x02.',
        'Slave <b>từ chối có văn hoá</b>: trả exception response thay vì dữ liệu, và metric <b>Exceptions</b> đếm đủ 4. Nguy hiểm nằm phía master: byte trả về khi có exception <i>không phải</i> dữ liệu — master mà không kiểm tra mã lỗi là hiển thị số cũ rồi tưởng mọi thứ ổn.',
      ],
      callout: { kind: 'warn', text: '<b>Exception response ≠ dữ liệu</b>. Đọc mã lỗi (0x01 illegal function, 0x02 illegal data address, 0x03 illegal data value…) trước khi tin bất kỳ số nào nhận được.' },
      world: stepWorld({
        pollTags: [{ fn: 4, addr: 0 }],
        script: [
          { at: 2, tx: { fn: 6, addr: 100, value: 1 } },   // ngoài bảng → 0x02
          { at: 4, tx: { fn: 5, addr: 0, value: 1 } },     // FC5 không hỗ trợ → 0x01
          { at: 6, tx: { fn: 4, addr: 1, value: 1 } },     // FC4 vào addr IR chưa khai báo → 0x02
          { at: 8, tx: { fn: 3, addr: 200, value: 1 } },   // đọc FC3 ngoài bảng → 0x02
        ],
      }),
      scene: sceneOf,
      metrics: w => [METRIC.exceptions(w), METRIC.lastex(w), METRIC.requests(w), METRIC.level(w)],
    },
  ],
  en: {
    goals: [
      'Modbus = a flat register table: unit id + function code + address',
      'Values are raw 16-bit — must be scaled to get engineering values',
      'Off-by-one writes the wrong register; a 2-register float written half-way → garbage; wrong FC/address → exception',
    ],
    steps: [
      {
        short: 'Register table',
        title: 'No "tags" — only registers numbered 0, 1, 2…',
        body: [
          'Modbus has no concept of variable names: the slave exposes a <b>flat register table</b> — an array of 16-bit integers numbered from 0. The master reads/writes with the triple <span class="term">unit id + function code + address</span>, e.g. <code>unit 1, FC3 (read holding), addr 0</code>. The RTU in the scene declares 3 areas: addr 0 = pump command, addr 1 = level setpoint, addr 2–3 = a register pair reserved for a 32-bit number.',
          'People use "folk" names: <span class="term">40001</span> means the <i>first</i> holding register (PDU addr 0), <span class="term">30001</span> is the first input register. The SCADA master translates the name you type into a PDU address — and that\'s exactly where the off-by-one bug in the next step comes from. Currently the holding registers start at 0 (pump OFF, level setpoint 0%); the first input register already holds the tank level raw value 2048. The master still polls steadily, one transaction every 15.6 ms at 9600 baud.',
        ],
        callout: { text: '<b>Modbus doesn\'t know names</b>: no tags, no units, no data types. Only a 16-bit number at an address — the meaning is a human convention.' },
      },
      {
        short: 'Scale',
        title: 'Raw 16-bit → engineering value: scaling is mandatory',
        body: [
          'The level sensor is wired to a 12-bit AI card: level 0–100% is encoded as an integer <b>0–4095</b> in the first input register (called 30001, PDU addr 0, read with FC4). The <b>Raw (decimal)</b> metric is the raw integer on the wire; <b>Raw (hex)</b> is how it actually travels in the Modbus frame; <b>Engineering</b> is after the master scales back: <code>eng = raw ÷ 4095 × 100</code>.',
          'Tank level is 50% → raw 2048 → hex 0x0800 → engineering value 50.0%. Forget to scale and plot raw on screen: a "50%" tank shows "2048" — or worse, every comparison threshold is wildly wrong. Numbers in Modbus are <b>always raw integers</b>: units and scaling are the upper layer\'s job.',
        ],
        callout: { text: '<b>Raw ≠ engineering</b>: 16-bit is only the scale. The scale convention (0–4095? 0–65535? two\'s complement?) must match between slave and master, or every value is wrong.' },
      },
      {
        short: 'Write command',
        title: 'Writing a register = a real command: FC6 addr 0 = 1 starts the pump',
        body: [
          'At second 2, the script writes <code>FC6 (write single register) addr 0 = 1</code> — the RTU copies that value to its physical output: pump <b>P101 really runs</b>, water really rises in the tank. At second 5 it writes addr 1 = 2048 (level setpoint 50.01%). At second 8 it writes addr 0 = 0 — the pump stops.',
          'Each transaction costs 15.6 ms of link time at 9600 baud; after writing, read back to be sure — two transactions for one command. Registers aren\'t a display: <b>writing is commanding machinery</b>. Watch the <b>Tank level</b> metric: pump 1.0 L/s into a 100 L tank — level rises steadily at exactly <b>1%/s</b> from when the command = 1 (second 2) until it returns to 0 (second 8): 50% → 56%.',
        ],
        callout: { text: '<b>Write then read back</b>: a register doesn\'t reply "done". For important commands, read the address you just wrote to confirm the value is in the RTU.' },
      },
      {
        short: 'Off-by-one',
        title: 'Off-by-one: writing "40001" but PDU addr 1 — the command lands in the next register',
        body: [
          'The classic bug: to start the pump, the engineer reads the table "40001 = PUMP_CMD" and writes to <i>address 1</i> — because their tool counts from 1. But "40001" is a <b>sequence name</b>; the real PDU address on the wire is <b>0</b>. Result: addr 1 = 1 doesn\'t start the pump — it writes to the <b>level setpoint register</b> next door (the <b>Level setpoint (HR1)</b> metric nudges to 0.02%, pump still OFF).',
          'Not done yet: the level setpoint is actually a <b>32-bit number spanning 2 consecutive registers</b> (addr 2–3). At second 6, trying to debug by writing 42.7 (32-bit float) into… only the first register (addr 2) by mistake: the first register gets 0xCDCC, the next stays 0x0000 → the RTU pairs them and decodes <b>0.00</b> — a "valid" number on screen but completely wrong, with no exception raised. At second 10, writing the remaining register (addr 3 = 0x2A42): now the pair is complete → value returns to the correct <b>42.70</b>. Two registers are <b>one</b> value — writing half of it corrupts the value.',
        ],
        callout: { text: '<b>"40001" is a name, 0 is the address</b>. Check whether your tool counts from 0 or 1 — one off and you write to the neighboring device. 32-bit numbers must be written as the full pair.' },
      },
      {
        short: 'Exception',
        title: 'Wrong function code / address — the slave returns an exception, not silence',
        body: [
          'A script of 4 bad hits: second 2 writes FC6 to addr 100 — outside the declared table → exception <b>0x02</b> <span class="term">illegal data address</span>. Second 4 calls FC5 — not supported by this slave (only FC3/4/6) → exception <b>0x01</b> <span class="term">illegal function</span>. Second 6 reads FC4 from an undeclared IR addr → 0x02. Second 8 reads FC3 addr 200 → 0x02.',
          'The slave <b>refuses politely</b>: it returns an exception response instead of data, and the <b>Exceptions</b> metric counts all 4. The danger is on the master side: bytes returned with an exception are <i>not</i> data — a master that doesn\'t check the error code displays the old number and thinks everything is fine.',
        ],
        callout: { text: '<b>Exception response ≠ data</b>. Read the error code (0x01 illegal function, 0x02 illegal data address, 0x03 illegal data value…) before trusting any number you receive.' },
      },
    ],
  },
}
