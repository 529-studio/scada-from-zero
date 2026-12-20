// Lesson 08.3: Stuxnet & bài học — sabotage lật ngược "an toàn vật lý"
// Stuxnet: qua USB (air gap không giúp), tự ký driver hợp lệ, PC tay cầm lỗi
// → quaystate vào L2 → L1; đổi giá trị hiển thị (man-in-the-middle) trong khi
// phá biến tần thật: vận hành viên nhìn màn hình thấy "bình thường" trong khi
// máy ly tâm bị phá. Bài học: màn hình không phải thực tại; thiết bị ghi được
// = thiết bị phá được; vũ khí hoá "hành vi vận hành bình thường".
// Mô phỏng: bơm/bình có "giám sát tin cậy" vs kẻ tấn công ghi cả tag hiển thị
// lẫn giá trị báo về: màn hình 60% trong khi mức thật 90% → tràn không ai thấy.
import { World, tank, pump, valve, sensor, plc, processLine, hysteresisLogic, resetIds, uid } from '../../engine/sim.js'
import { isEn, pick } from '../lang.js'

const spillMeter = ({ tankName = 'T101', pumpName = 'P101' } = {}) => ({
  kind: 'spillMeter', id: uid(), name: 'SPILL', spilled: 0,
  step(dt) {
    const w = this.world, t = w?.byName(tankName), p = w?.byName(pumpName)
    if (t && p && t.level >= 0.999 && p.flow() > 0) this.spilled += p.flow() * dt
  },
})

// ── "HMI trung gian": hiển thị giá trị từ PLC qua kênh "đã tin" ──────────────
// compromised: kẻ tấn công chặn kênh HMI — hiển thị giá trị ẢNH (frozenAt giá
// trị lúc chiếm) trong khi hệ thống thật chạy tự do. Vận hành viên nhìn thấy
// "ổn định". Đây là bản chất MITM của Stuxnet: ảo hoá dữ liệu quan sát.
export const mitmHmi = ({ tankName = 'T101', compromiseAt = null } = {}) => ({
  kind: 'mitmHmi', id: uid(), name: 'HMI', tankName, compromiseAt,
  display: 0, real: 0, compromised: false, takenAt: null, flash: 0,
  step(dt) {
    const w = this.world
    this.flash = Math.max(0, this.flash - dt * 6)
    const t = w.byName(this.tankName)
    if (!t) return
    this.real = t.level
    if (this.compromised) return                       // màn hình đóng băng ở giá trị ả
    if (this.compromiseAt != null && w.t >= this.compromiseAt) {
      this.compromised = true; this.takenAt = w.t; this.flash = 1
    }
    this.display = t.level
  },
})

const makeWorld = (cfg = {}) => {
  resetIds()
  const w = new World()
  w.add(tank({ name: 'T101', cap: 100, level: cfg.level ?? 0.30 }))
  w.add(pump({ name: 'P101', maxFlow: cfg.pumpMax ?? 2.0, running: cfg.pumpRunning ?? true }))
  w.add(valve({ name: 'V102', open: cfg.demand ?? 25 }))
  w.add(processLine({ pumpName: 'P101', tankName: 'T101', valveName: 'V102', maxFlow: 2.0 }))
  w.add(spillMeter({}))
  const c = w.add(plc({ name: 'PLC', scanMs: 100 }))
  // "vòng điều khiển bị phá": kẻ tấn công ghi lại logic — hi = 110% nghĩa là
  // bơm KHÔNG BAO GIỜ tự tắt (như Stuxnet đổi giới hạn tần suất quay)
  c.logic = hysteresisLogic({ world: w, tankName: 'T101', pumpName: 'P101', lo: cfg.lo ?? 0.40, hi: cfg.hi ?? 0.80 })
  if (cfg.compromiseAt != null) {
    const inner = c.logic
    c.logic = () => {
      const w2 = c.world
      if (w2.t >= cfg.compromiseAt) {
        // kẻ tấn công đã ở trong L1: nâng ngưỡng tắt lên vô hiệu — bơm chạy mãi
        hysteresisLogic({ world: w2, tankName: 'T101', pumpName: 'P101', lo: 0.10, hi: 1.10 })()
        return
      }
      inner()
    }
  }
  w.add(mitmHmi({ compromiseAt: cfg.compromiseAt ?? null }))
  w.step(0)
  return w
}
export { makeWorld }

const stepWorld = cfg => () => makeWorld(cfg)

const sceneOf = w => ({
  entities: [
    { id: 'T101', type: 'tank', gx: -3, gy: 1, label: 'Tank T101' },
    { id: 'V102', type: 'valve', gx: 0.5, gy: 2, label: 'V102 demand' },
    { id: 'P101', type: 'pump', gx: -3, gy: -2.2, label: 'Pump P101 (VFD)' },
    { id: 'PLC', type: 'plc', gx: -1, gy: -3, label: pick('PLC (bị ghi)', 'PLC (compromised)') },
    { id: 'HMI', type: 'hmi', gx: 1.5, gy: -3, label: 'HMI (MITM)' },
  ].filter(e => w.byName(e.id)),
  links: [
    { from: 'P101', to: 'T101', kind: 'pipe', when: w2 => !!w2.byName('P101')?.running },
    { from: 'T101', to: 'V102', kind: 'pipe', when: w2 => (w2.byName('V102')?.open ?? 0) > 1 },
    { from: 'PLC', to: 'P101', kind: 'wire', packet: 'data', rate: .5 },
    { from: 'PLC', to: 'HMI', kind: 'wire', packet: 'data', rate: .8,
      when: w2 => !w2.byName('HMI')?.compromised },
  ].filter(l => w.byName(l.from) && w.byName(l.to)),
})

const METRIC = {
  level: w => { const t = w.byName('T101'); return { k: 'level', v: `${Math.round(t.level * 100)}%`, cls: t.level >= 0.98 || t.level <= 0.02 ? 'bad' : '' } },
  hmi: w => { const h = w.byName('HMI'); return { k: 'hmidisp', v: `${Math.round(h.display * 100)}%`, cls: h.compromised ? 'bad' : 'good' } },
  pump: w => { const p = w.byName('P101'); return { k: 'pump', v: p.running ? 'ON' : 'OFF', cls: p.running ? 'good' : '' } },
  spill: w => { const s = w.byName('SPILL'); return { k: 'spill', v: `${s.spilled.toFixed(1)} L`, cls: s.spilled > 0.5 ? 'bad' : '' } },
  delta: w => { const h = w.byName('HMI'); const d = Math.abs(h.real - h.display) * 100; return { k: 'mitm', v: d < 1 ? pick('khớp', 'match') : (isEn() ? `off by ${Math.round(d)} pts` : `lệch ${Math.round(d)} điểm`), cls: d >= 1 ? 'bad' : 'good' } },
}

export default {
  id: 'stuxnet',
  minutes: 12,
  level: 'beginner',
  makeWorld,
  goals: [
    { text: 'Air gap không chặn USB + insider — ranh giới vật lý không phải bảo mật', step: 2 },
    { text: 'MITM giám sát: màn hình ảo hoá — nhìn "ổn định" trong khi thật đang phá', step: 3 },
    { text: 'Bài học: đối chiếu độc lập + đo lường vật lý riêng, không tin 1 kênh', step: 5 },
  ],
  steps: [
    {
      chapter: 'problem', short: 'Trước tấn công',
      title: 'Hệ thống khỏe: màn hình và thực tại khớp nhau — vì sao tin màn hình?',
      body: [
        'Trạm cấp nước chạy hysteresis 40–80%: metric <b>Mức bình</b> (thật) và <b>Màn hình</b> luôn <b>khớp</b> (metric <b>Miễn hiện</b> = khớp). Bơm tắt đúng ở 80%, van xả đều. Mọi kênh giám sát đang nói cùng một câu chuyện.',
        'Đó chính là lý do vận hành viên tin màn hình: kinh nghiệm nói "màn hình và thực tại là một". Stuxnet khai thác đúng niềm tin này — không phá màn hình trước, nó chờ và chuẩn bị.',
      ],
      callout: { kind: 'insight', text: '<b>Màn hình là bản kể lại, không phải thực tại</b>. Nó đáng tin trong những ngày bình thường — và chính vì thế mà trở thành công cụ lừa hoàn hảo lúc bất thường.' },
      world: stepWorld({ level: 0.30, demand: 25 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.hmi(w), METRIC.pump(w), METRIC.delta(w)],
    },
    {
      chapter: 'problem', short: 'Air gap bị đi bộ qua',
      title: 'Air gap: "không nối mạng thì không hack được" — Stuxnet đi bộ qua bằng USB',
      body: [
        'Truyền thuyết phòng tuyến OT: <span class="term">air gap</span> — mạng điều khiển không nối internet nên an toàn. Stuxnet (phát hiện 2010, nhắm cơ sở làm giàu uranium Iran) không cần mạng: nó lây qua <b>USB flash</b> từ laptop kỹ thuật viên/nhà thầu, dùng chứng chỉ số hợp lệ của hai hãng thật để khiến Windows tin nó, tự cài driver — rồi đi từ PC văn phòng vào máy chạy phần mềm SCADA, từ đó xuống PLC.',
        'Trong mô phỏng: lúc giây 10 ("USB được cắm", mức ~45%), kẻ tấn công <b>đã ở trong L1</b>: logic PLC bị ghi lại — ngưỡng tắt bơm <b>80% bị nâng lên "không bao giờ"</b> (bơm chạy mãi): mức dâng tới nắp lúc <b>~47 s</b>, metric <b>Nước tràn</b> leo. Bài học không phải "tường lửa yếu": <b>air gap chỉ chặn đường mạng, không chặn con người mang thiết bị qua cửa</b>.',
      ],
      callout: { kind: 'warn', text: '<b>Air gap là ranh giới vật lý, không phải biện pháp bảo mật</b>: nó không thấy được USB, laptop nhà thầu, hay thiết bị được "trao tặng". Kiểm soát vật lý + kiểm soát thiết bị di động là bắt buộc.' },
      world: stepWorld({ level: 0.30, demand: 25, compromiseAt: 10 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.pump(w), METRIC.delta(w)],
    },
    {
      chapter: 'solution', short: 'MITM giám sát',
      title: 'Phần 2 của Stuxnet: ảo hoá màn hình — vận hành nhìn 70% trong khi thật 100%',
      body: [
        'Cú đánh thứ hai tinh vi hơn: kẻ tấn công cũng <b>chặn kênh HMI</b> (lúc giây 10, mức 70%) — màn hình đóng băng ở <b>70%</b> "bình thường" (metric <b>Màn hình</b>), trong khi mức thật dâng tới nắp lúc <b>~30 s</b> rồi tràn — metric <b>Nước tràn</b> tới giây 60 khoảng <b>60 L</b>. Metric <b>Miễn hiện</b> = <b>lệch hàng chục điểm</b> — chênh lệch chỉ thấy được khi có <i>một kênh quan sát độc lập</i>.',
        'Stuxnet thật: PLC báo dữ liệu "bình thường" lên HMI trong khi phá biến tần quay máy ly tâm ra ngoài dải thiết kế — hàng tháng trời. Người dò tìm tin mãi mãi nếu chỉ có một kênh: <b>tín hiệu không được đối chiếu thì tin giả = tin thật</b>.',
      ],
      callout: { kind: 'warn', text: '<b>Kẻ tấn công không phá màn hình — nó giữ màn hình đúng như bạn muốn thấy</b>. Phát hiện đòi hỏi nguồn dữ liệu thứ hai mà nó không chiếm được.' },
      world: stepWorld({ level: 0.55, demand: 25, pumpRunning: true, compromiseAt: 10 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.hmi(w), METRIC.spill(w), METRIC.delta(w)],
    },
    {
      chapter: 'technique', short: 'Đối chiếu độc lập',
      title: 'Kỹ thuật: nguồn sự thật độc lập — nhiệt, âm thanh, mắt người, cảm biến thứ hai',
      body: [
        'Phòng thủ thực tế sau Stuxnet: <b>đa kênh đối chiếu</b> — cảm biến mức thứ hai nguyên lý khác (radar so ultrasonic), đo vật lý riêng (nhiệt độ vòng bi, độ rung, tiếng ồn bơm — thứ Stuxnet thật phá và bị phát hiện bằng chứng nhận NRL), kiểm toán cấu hình định kỳ (logic PLC có bị đổi không?), và <b>du lịch hiện trường</b>: đi tới máy, nhìn mức thật.',
        'Trong mô phỏng: nếu vận hành có 30 giây một lần so <b>Màn hình</b> với một phép đo độc lập, cú lừa <b>lệch hàng chục điểm</b> vỡ ngay trong lần đầu. Mitigation rẻ nhất là kỷ luật quy trình, không phải thiết bị.',
      ],
      callout: { kind: 'tip', text: '<b>Thiết kế quy tắc phát hiện: hai kênh bất đồng = alarm P1, không hỏi lại ai</b>. Và lưu log logic PLC vĩnh viễn — thay đổi code điều khiển phải là sự kiện được ký và kiểm đếm.' },
      world: stepWorld({ level: 0.55, demand: 25, pumpRunning: true, compromiseAt: 10 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.hmi(w), METRIC.delta(w), METRIC.spill(w)],
    },
    {
      chapter: 'pitfall', short: 'Bài học tổng',
      title: 'Tổng kết Stuxnet: "hành vi bình thường" cũng là vũ khí — và danh sách phòng thủ 5 lớp',
      body: [
        'Điều khiến Stuxnet thành huyền thoại không phải kỹ thuật — là <b>lựa chọn mục tiêu</b>: nó không làm nhà máy nổ, nó phá âm thầm trong dải "vẫn chạy được", dùng chính quy trình vận hành bình thường làm vỏ bọc. Phòng thủ vì vậy cũng không phải một lớp: <b>(1)</b> kiểm soát USB/thiết bị di động có chính sách, <b>(2)</b> phân tầng Purdue + DMZ (bài trước) để lây lan khó, <b>(3)</b> integrity/signed cho logic điều khiển, <b>(4)</b> giám sát đa kênh đối chiếu, <b>(5)</b> giả định bị xâm nhập: đo vật lý độc lập, tập trận kịch bản "màn hình nói dối".',
        'Metric cuối cùng: <b>Nước tràn</b> trong kịch bản MITM — thiệt hại xảy ra <i>trong khi mọi màn hình xanh</i>. Đó là câu trả lời cho câu hỏi "sao phải tốn kém làm đối chiếu độc lập".',
      ],
      callout: { kind: 'insight', text: '<b>OT security không phải ngăn dữ liệu lộ — là ngăn vật lý bị đổi</b>. Mọi quyết định thiết kế hãy bắt đầu từ câu hỏi: kẻ xấu muốn thay đổi cái gì trong thế giới thật?' },
      world: stepWorld({ level: 0.55, demand: 25, pumpRunning: true, compromiseAt: 10 }),
      scene: sceneOf, metrics: w => [METRIC.level(w), METRIC.hmi(w), METRIC.delta(w), METRIC.spill(w)],
    },
  ],
  en: {
    goals: [
      'Air gap does not stop USB + insiders — a physical boundary is not security',
      'Monitoring MITM: the screen is faked — it looks "stable" while the real process is being destroyed',
      'Lesson: independent cross-checks + separate physical measurement, never trust one channel',
    ],
    steps: [
      {
        short: 'Before the attack',
        title: 'A healthy system: screen and reality agree — so why trust the screen?',
        body: [
          'The water station runs hysteresis 40–80%: the <b>Tank level</b> metric (real) and the <b>HMI display</b> always <b>agree</b> (the <b>HMI cross-check</b> metric = match). The pump stops right at 80%, the drain valve is steady. Every monitoring channel is telling the same story.',
          'That is exactly why operators trust the screen: experience says "the screen and reality are one". Stuxnet exploits precisely this belief — it does not break the screen first; it waits and prepares.',
        ],
        callout: { text: '<b>The screen is a retelling, not reality</b>. It is trustworthy on ordinary days — and that is exactly why it becomes a perfect deception tool when things go wrong.' },
      },
      {
        short: 'Air gap walked past',
        title: 'Air gap: "no network means no hack" — Stuxnet walked in on a USB stick',
        body: [
          'The OT defence myth: an <span class="term">air gap</span> — the control network is not connected to the internet, so it is safe. Stuxnet (discovered in 2010, aimed at Iran\'s uranium enrichment facility) needed no network: it spread via <b>USB flash</b> drives from technician and contractor laptops, used valid digital certificates from two real vendors to make Windows trust it, installed its own driver — then moved from an office PC to a machine running SCADA software, and from there down to the PLC.',
          'In the simulation: at second 10 ("USB plugged in", level ~45%), the attacker is <b>already inside L1</b>: the PLC logic has been rewritten — the pump stop threshold of <b>80% is raised to "never"</b> (the pump runs forever): the level reaches the rim at <b>~47 s</b> and the <b>Spilled</b> metric climbs. The lesson is not "the firewall was weak": <b>an air gap only blocks the network path, not a person carrying a device through the door</b>.',
        ],
        callout: { text: '<b>An air gap is a physical boundary, not a security control</b>: it cannot see a USB stick, a contractor laptop, or a "gifted" device. Physical controls + removable-media controls are mandatory.' },
      },
      {
        short: 'Monitoring MITM',
        title: 'Part 2 of Stuxnet: faking the screen — operators see 70% while reality is 100%',
        body: [
          'The second strike is subtler: the attacker also <b>intercepts the HMI channel</b> (at second 10, level 70%) — the screen freezes at a "normal" <b>70%</b> (the <b>HMI display</b> metric), while the real level climbs to the rim at <b>~30 s</b> and then overflows — the <b>Spilled</b> metric reaches about <b>60 L</b> by second 60. The <b>HMI cross-check</b> metric = <b>dozens of points apart</b> — a difference you can only see with <i>an independent observation channel</i>.',
          'The real Stuxnet: the PLC reported "normal" data to the HMI while driving centrifuge variable-frequency drives outside their design range — for months. Anyone looking for the truth with only one channel believes it forever: <b>an uncross-checked signal makes fake data equal real data</b>.',
        ],
        callout: { text: '<b>The attacker does not break the screen — it keeps the screen exactly as you want to see it</b>. Detection requires a second data source that the attacker does not control.' },
      },
      {
        short: 'Independent cross-check',
        title: 'Technique: independent sources of truth — heat, sound, human eyes, a second sensor',
        body: [
          'Real-world defence after Stuxnet: <b>multi-channel cross-checking</b> — a second level sensor on a different principle (radar vs ultrasonic), separate physical measurements (bearing temperature, vibration, pump noise — what the real Stuxnet damaged and what NRL analysis detected), regular configuration audits (has the PLC logic changed?), and <b>field walks</b>: go to the machine and look at the real level.',
          'In the simulation: if operations compared the <b>HMI display</b> with an independent measurement every 30 seconds, the <b>dozens-of-points</b> deception would break on the very first check. The cheapest mitigation is process discipline, not equipment.',
        ],
        callout: { text: '<b>Design the detection rule: two channels disagree = P1 alarm, no asking anyone first</b>. And keep PLC logic logs forever — a change to control code must be a signed and auditable event.' },
      },
      {
        short: 'Key lesson',
        title: 'Stuxnet wrap-up: "normal behaviour" is a weapon too — and a five-layer defence list',
        body: [
          'What made Stuxnet legendary was not the technique — it was <b>target selection</b>: it did not blow up the plant, it destroyed quietly within the "still running" band, using normal operating procedure itself as cover. Defence therefore is not one layer either: <b>(1)</b> policy-based USB/removable-media control, <b>(2)</b> Purdue layering + DMZ (previous lesson) to make spread hard, <b>(3)</b> integrity/signing for control logic, <b>(4)</b> multi-channel cross-check monitoring, <b>(5)</b> assume compromise: independent physical measurement, drills for the "the screen is lying" scenario.',
          'The final metric: <b>Spilled</b> in the MITM scenario — damage happens <i>while every screen is green</i>. That is the answer to "why spend money on independent cross-checks".',
        ],
        callout: { text: '<b>OT security is not about stopping data leaks — it is about stopping physical change</b>. Start every design decision with the question: what does an attacker want to change in the real world?' },
      },
    ],
  },
}
