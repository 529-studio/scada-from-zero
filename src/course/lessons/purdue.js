// Lesson 08.1: Purdue model — các tầng, ranh giới, và vì sao phân tầng
// Level 0-1: quá trình + cảm biến/bơm (thiết bị). Level 2: HMI/SCADA tại chỗ.
// Level 3: MES/site operations. Level 4-5: IT doanh nghiệp. Ranh giới quan
// trọng nhất: level 3.5 (OT ↔ IT). Mỗi tầng bị xâm phạm thì những gì lộ ra?
// Đo bằng mô phỏng: trạm nước 3 tầng — PLC điều khiển, SCADA giám sát,
// IT-zone client "truy cập" từ tầng 4. Firewall mở sai → người IT ghi được
// lệnh thật. Mọi số liệu đo trực tiếp từ mô phỏng.
import { World, tank, pump, valve, plc, processLine, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

// ── lesson-local: SCADA server với "khách từ tầng IT" ───────────────────────
// segMode: 'firewalled' | 'flat' — mạng phẳng cho phép ai ghi cũng được.
// itWriteAt: client tầng IT ghi lệnh (ép bơm) lúc đó. itCmd: 'off'|'on'.
const scadaServer = ({ pollMs = 1000, tankName = 'T101', segMode = 'firewalled', itWriteAt = null, itCmd = 'off' } = {}) => ({
  kind: 'scada', id: uid(), name: 'SCADA', pollMs, tankName, segMode, itWriteAt, itCmd,
  samples: 0, itWrites: 0, itWriteLanded: null, itRejected: null, _t: 0, _last: null,
  step(dt) {
    const w = this.world; if (!w) return
    this._t += dt * 1000
    while (this._t >= this.pollMs) {
      this._t -= this.pollMs
      this.samples++
      const t = w.byName(this.tankName)
      if (t) this._last = t.level
    }
    // client tầng IT gửi lệnh ghi — chỉ mạng phẳng mới nhận
    if (this.itWriteAt != null && w.t >= this.itWriteAt && this.itWriteLanded == null && this.itRejected == null) {
      const p = w.byName('P101')
      if (this.segMode === 'flat') {
        p.running = this.itCmd === 'on'                  // lệnh ngoại lọt vào ngõ thật
        this.itWrites++; this.itWriteLanded = w.t
      } else {
        this.itWrites++; this.itRejected = w.t            // firewall chặn: chỉ là log
      }
    }
  },
})

// ── "Kẻ xâm nhập": sau khi vào tầng 2, nó quét và tiếp cận bao nhiêu tầng? ──
// flat network: từ 1 điểm lọt là thấy cả仪表 + ghi lệnh. segmented: kẹt trong 1 tầng.
export const intrusionProbe = ({ segMode = 'firewalled', landAt = 10 } = {}) => ({
  kind: 'probe', id: uid(), name: 'PROBE', segMode, landAt,
  reached: [], firstAt: null, flash: 0,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    if (w.t >= this.landAt && this.firstAt == null) {
      this.firstAt = w.t
      this.reached = this.segMode === 'flat'
        ? ['HMI', 'SCADA', 'PLC', 'P101', 'T101']          // phẳng: cày từ đầu tới cuối
        : ['HMI']                                           // segmented: kẹt ở tầng nó lọt
    }
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.30 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? false }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 2.0 }))
  const c = w.add(plc({ name: 'PLC', scanMs: 100 }))
  c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80 })
  if (cfg.scada !== false) w.add(scadaServer({ segMode: cfg.segMode ?? 'firewalled', itWriteAt: cfg.itWriteAt ?? null, itCmd: cfg.itCmd ?? 'off' }))
  if (cfg.probe) w.add(intrusionProbe({ segMode: cfg.segMode ?? 'firewalled' }))
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = w => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'L0-1 · Tank + instruments' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'L0 · valve' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'L1 · Pump P101' },
    { id: 'PLC', type: 'plc', gx: -1, gy: -3, label: 'L1 · PLC' },
    { id: 'SCADA', type: 'hmi', gx: 2.5, gy: -3, label: 'L2 · SCADA (DMZ)' },
  ].filter(e => w.byName(e.id)),
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w2 => !!w2.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w2 => (w2.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'SCADA', to: 'PLC', kind: 'wire', packet: 'data', rate: .15,
      when: w2 => w2.byName('SCADA')?.segMode !== 'flat' || w2.t < (w2.byName('SCADA')?.itWriteAt ?? Infinity) },
  ].filter(l => w.byName(l.from) && w.byName(l.to)),
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  itWrite: w => { const s = w.byName('SCADA'); return { k: 'itwrite', v: s.itWriteLanded != null ? pick('VÀO NGÕ THẬT', 'REACHED OUTPUT') : (s.itRejected != null ? pick('Bị chặn', 'Blocked') : '—'), cls: s.itWriteLanded != null ? 'bad' : 'good' } },
  blast: w => { const r = w.byName('PROBE'); return { k: 'blast', v: r?.reached?.length ? (isEn() ? `${r.reached.length} devices` : `${r.reached.length} thiết bị`) : '—', cls: (r?.reached?.length ?? 0) > 2 ? 'bad' : 'good' } },
}

export default {
  id: 'purdue',
  minutes: 11,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Purdue: L0-1 thiết bị, L2 giám sát, L3 vận hành nhà máy, L4-5 IT', step: 1 },
    { text: 'Ranh giới quan trọng nhất là OT↔IT (3.5) — firewall giữa hai thế giới', step: 3 },
    { text: 'Cạm bẫy: mạng phẳng — một điểm lọt = chạm được ngõ ra thật', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Mạng phẳng',
      title: 'Một dải mạng duy nhất: mọi thứ nói chuyện với mọi thứ',
      body: [
        'Trạm nước nhỏ: PLC giữ mức 40–80% bằng bơm; SCADA hỏi 1 s để vẽ trend. Về "hoạt động" thì đúng. Nhưng nhìn cấu trúc mạng: <b>một dải phẳng</b> — laptop kỹ sư IT cắm vào công tắc tầng trệt là thấy luôn HMI, SCADA, và cổng ghi của PLC. Không tầng, không ranh giới, không câu hỏi "ai được nói chuyện với ai".',
        'Metric <b>Ghi từ IT</b> = <b>VÀO NGÕ THẬT</b>: giây 10 (mức 60%, bơm đang nạp), một client lạ gửi lệnh <b>tắt bơm</b> — và mạng phẳng nhận lệnh đó như lệnh vận hành. Đỉnh chỉ đạt <b>~60%</b> thay vì 80%: quá trình bị phá ngầm mà không một cảnh báo nào. Câu hỏi của bài: cần chia thành những tầng nào, và ranh giới nào phải chặn gì.',
      ],
      callout: { kind: 'warn', text: '<b>Mạng phẳng = mọi thiết bị là một thiết bị</b>. Bảo mật chỉ mạnh bằng mắt xích yếu nhất — thường là laptop của một nhà thầu.' },
      world: stepWorld({ level: 0.45, pumpRunning: true, segMode: 'flat', itWriteAt: 10, itCmd: 'off' }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.itWrite(w)],
    },
    {
      chapter: 'solution', short: 'Purdue L0–L5',
      title: 'Purdue model: 6 tầng, mỗi tầng một vai trò và một quy tắc trò chuyện',
      body: [
        '<span class="term">Purdue Enterprise Reference Architecture</span> chia nhà máy thành các tầng: <b>L0</b> quá trình vật lý (bình, bơm, van — metric <b>Mức bình</b>), <b>L1</b> điều khiển cơ bản (PLC quét 100 ms), <b>L2</b> giám sát tại chỗ (SCADA/HMI — poll 1 s), <b>L3</b> vận hành nhà máy (MES, lịch sản xuất), <b>L4/5</b> IT doanh nghiệp (ERP, email, internet).',
        'Bước này mạng đã chia tầng: cùng một lệnh tắt bơm từ client IT → metric <b>Ghi từ IT</b> = <b>Bị chặn</b>. Lệnh vẫn được log (an ninh thấy có người gõ cửa), nhưng bơm <b>tiếp tục nạp</b>, mức lên đỉnh <b>~80%</b> như thiết kế. Đó là ý nghĩa của ranh giới: <b>tầng IT không có ngôn ngữ để nói với thiết bị</b>.',
      ],
      callout: { kind: 'insight', text: '<b>Purdue không phải sơ đồ mạng — là hợp đồng quyền</b>: mỗi tầng chỉ được nói chuyện với tầng kề, và giao tiếp đi qua điểm kiểm soát có tên tuổi.' },
      world: stepWorld({ level: 0.45, pumpRunning: true, segMode: 'firewalled', itWriteAt: 10, itCmd: 'off' }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.itWrite(w)],
    },
    {
      chapter: 'technique', short: 'Ranh giới 3.5',
      title: 'Ranh giới OT/IT (3.5): DMZ, nghĩa là "gặp nhau ở phòng khách, không vào phòng ngủ"',
      body: [
        'Ranh giới giữa L3 (vận hành nhà máy) và L4 (IT) gọi là <span class="term">industrial DMZ</span> — nơi duy nhất hai thế giới được trao đổi: historian đẩy số liệu lên ERP, patch đi xuống qua máy trung gian, antivirus cập nhật qua jump server. <b>Không đường trực tiếp</b>: không rule nào cho phép ERP nói chuyện với PLC.',
        'Trong mô phỏng này ranh giới đó là lý do metric <b>Ghi từ IT</b> = Bị chặn không phải nhờ "PLC mạnh hơn" mà nhờ <b>đúng chỗ</b>. Tấn công thật (Stuxnet, bài sau) không đập ranh giới — nó <i>đi bộ qua</i> nó bằng USB và mạng nội bộ, từ máy kỹ thuật viên vào L1.',
      ],
      callout: { kind: 'tip', text: '<b>Thiết kế DMZ theo luồng dữ liệu, không theo thiết bị</b>: liệt kê từng cặp "ai cần gì của ai" rồi chỉ mở đúng cặp đó. Mọi thứ khác: chặn mặc định.' },
      world: stepWorld({ level: 0.50, segMode: 'firewalled', probe: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.blast(w)],
    },
    {
      chapter: 'pitfall', short: 'Một điểm lọt',
      title: 'Cạm bẫy: mạng phẳng — một điểm lọt là chạm được mọi thứ',
      body: [
        'Quay lại mạng phẳng, nhưng lần này nhìn bằng mắt kẻ tấn công: một điểm lọt duy nhất (USB trên laptop kỹ thuật, password nhà thầu, camera IP mở cổng mặc định) — probe đo <b>phạm vi lan</b>: từ 1 máy, nó <b>chạm được 5 vị trí</b> (metric <b>Phạm vi</b>), kể cả cổng ghi PLC.',
        'Chia tầng rồi: cùng một điểm lọt — phạm vi chỉ còn <b>1 vị trí</b> (tầng nó lọt vào). Phân tầng không ngăn việc bị xâm nhập — nó <b>giới hạn phần giá trị kẻ tấn công lấy được</b> và <b>mua thời gian</b> để phát hiện. An toàn là về phạm vi thiệt hại, không phải về "không bao giờ bị hack".',
      ],
      callout: { kind: 'warn', text: '<b>Segmentation không phải tường chắn — là compart hoá</b>: đám cháy không tắt, nhưng không lan sang kho bên cạnh. Hãy tự hỏi với thiết kế hiện tại: một máy bị chiếm rồi thì kẻ xâm nhập thấy được gì?' },
      world: stepWorld({ level: 0.50, segMode: 'flat', probe: true }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.blast(w)],
    },
  ],
  en: {
    goals: [
      'Purdue: L0-1 devices, L2 supervision, L3 plant operations, L4-5 IT',
      'The most important boundary is OT↔IT (3.5) — the firewall between two worlds',
      'Pitfall: a flat network — one foothold = touching the real output',
    ],
    steps: [
      {
        short: 'Flat network',
        title: 'One flat network segment: everything talks to everything',
        body: [
          'A small water station: the PLC keeps the level at 40–80% with the pump; SCADA polls every 1 s to draw the trend. In terms of "working", it is fine. But look at the network structure: <b>one flat segment</b> — an IT engineer\'s laptop plugged into the ground-floor switch immediately sees the HMI, SCADA, and the PLC\'s write port. No layers, no boundaries, no question of "who is allowed to talk to whom".',
          'Metric <b>IT write</b> = <b>REACHED THE REAL OUTPUT</b>: at second 10 (level 60%, pump filling), a strange client sends a <b>pump stop</b> command — and the flat network accepts it like an operations command. The peak only reaches <b>~60%</b> instead of 80%: the process is being sabotaged underground with no alarm at all. The question for this lesson: which layers do we need, and which boundary must block what.',
        ],
        callout: { text: '<b>A flat network = every device is one device</b>. Security is only as strong as the weakest link — usually a contractor\'s laptop.' },
      },
      {
        short: 'Purdue L0–L5',
        title: 'The Purdue model: 6 layers, each with a role and a conversation rule',
        body: [
          '<span class="term">Purdue Enterprise Reference Architecture</span> splits the plant into layers: <b>L0</b> physical process (tank, pump, valve — metric <b>Tank level</b>), <b>L1</b> basic control (PLC scanning every 100 ms), <b>L2</b> local supervision (SCADA/HMI — polling every 1 s), <b>L3</b> plant operations (MES, production schedule), <b>L4/5</b> enterprise IT (ERP, email, internet).',
          'In this step the network is layered: the same pump-stop command from the IT client → metric <b>IT write</b> = <b>Blocked</b>. The command is still logged (security sees someone knocking at the door), but the pump <b>keeps filling</b> and the level peaks at <b>~80%</b> as designed. That is the meaning of a boundary: <b>the IT layer has no language to talk to the devices</b>.',
        ],
        callout: { text: '<b>Purdue is not a network diagram — it is a contract of permissions</b>: each layer may only talk to its neighbour, and communication goes through a named control point.' },
      },
      {
        short: 'The 3.5 boundary',
        title: 'The OT/IT boundary (3.5): a DMZ, meaning "meet in the living room, never enter the bedroom"',
        body: [
          'The boundary between L3 (plant operations) and L4 (IT) is called the <span class="term">industrial DMZ</span> — the only place the two worlds exchange data: the historian pushes data up to ERP, patches come down through a broker machine, antivirus updates pass through a jump server. <b>No direct path</b>: no rule allows ERP to talk to the PLC.',
          'In this simulation that boundary is why metric <b>IT write</b> = Blocked, not because of a "stronger PLC" but because of the <b>right place</b>. Real attacks (Stuxnet, next lesson) do not smash the boundary — they <i>walk through</i> it using a USB and the internal network, from a technician\'s machine into L1.',
        ],
        callout: { text: '<b>Design the DMZ around data flows, not devices</b>: list every pair of "who needs what from whom" and open only that pair. Everything else: deny by default.' },
      },
      {
        short: 'One foothold',
        title: 'Pitfall: a flat network — one foothold touches everything',
        body: [
          'Back to the flat network, but this time through the attacker\'s eyes: a single foothold (a USB on a technician\'s laptop, a contractor password, an IP camera with default ports open) — the probe measures the <b>blast radius</b>: from 1 machine it <b>reaches 5 locations</b> (metric <b>Blast radius</b>), including the PLC\'s write port.',
          'With layers in place: the same foothold — the blast radius is only <b>1 location</b> (the layer it landed in). Segmentation does not prevent intrusion — it <b>limits how much value the attacker gets</b> and <b>buys time</b> to detect them. Safety is about the scope of damage, not about "never getting hacked".',
        ],
        callout: { text: '<b>Segmentation is not a wall — it is compartmentalisation</b>: the fire is not put out, but it does not spread to the next warehouse. Ask yourself about your current design: once one machine is compromised, what can the attacker see?' },
      },
    ],
  },
}
