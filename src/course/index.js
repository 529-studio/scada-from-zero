// Course map: 9 modules → lessons. Mirror of designed-to-scale's structure.
// Every module/lesson carries its Vietnamese title plus an English title;
// the UI picks one via modTitle()/lesTitle() so language switching localizes
// the whole course map, TOC and lesson chrome.
const M = (id, num, title, titleEn, color, lessons) => ({ id, num, title, titleEn, color, lessons })
const L = (id, title, titleEn, ready = false) => ({ id, title, titleEn, ready })

export const modules = [
  M('plant', '01', 'Nhà máy & Dây chuyền', 'Plant & Production line', 'amber', [
    L('bottling-line', 'Một dây chuyền chiết rót hoạt động thế nào', 'How a bottling line works', true),
    L('sensors-actuators', 'Sensor & Actuator', 'Sensors & Actuators', true),
    L('manual-auto', 'Từ công tắc tay đến tự động hóa', 'From manual switches to automation', true),
  ]),
  M('plc', '02', 'PLC & Vòng điều khiển', 'PLC & Control loops', 'green', [
    L('scan-cycle', 'Chu kỳ scan: Đọc — Nghĩ — Ghi', 'The scan cycle: Read — Think — Write', true),
    L('tank-control', 'Điều khiển bình chứa: open vs closed loop', 'Tank control: open vs closed loop', true),
    L('pid', 'PID: bình nước không tràn', 'PID: keeping the tank from overflowing', true),
  ]),
  M('scada', '03', 'SCADA & HMI', 'SCADA & HMI', 'violet', [
    L('plc-scada-hmi', 'PLC vs SCADA vs HMI', 'PLC vs SCADA vs HMI', true),
    L('tags-scanrate', 'Tags, data types & scan rate', 'Tags, data types & scan rate', true),
    L('historian', 'Historian & trends', 'Historian & trends', true),
  ]),
  M('comms', '04', 'Giao tiếp công nghiệp', 'Industrial communications', 'orange', [
    L('polling-rbe', 'Polling vs report-by-exception', 'Polling vs report-by-exception', true),
    L('modbus', 'Modbus: bảng thanh ghi', 'Modbus: the register map', true),
    L('opcua', 'OPC UA', 'OPC UA', true),
    L('mqtt-cloud', 'MQTT & cloud SCADA', 'MQTT & cloud SCADA', true),
  ]),
  M('alarms', '05', 'Báo động', 'Alarms', 'rose', [
    L('alarm-lifecycle', 'Alarm lifecycle', 'Alarm lifecycle', true),
    L('alarm-priority', 'Priority & shelving', 'Priority & shelving', true),
    L('alarm-flood', 'Alarm flooding', 'Alarm flooding', true),
  ]),
  M('safety', '06', 'Điều khiển & An toàn', 'Control & Safety', 'red', [
    L('interlocks', 'Interlocks & E-stop', 'Interlocks & E-stop', true),
    L('failsafe', 'Fail-safe design', 'Fail-safe design', true),
    L('handover', 'Manual/Auto handover', 'Manual/Auto handover', true),
  ]),
  M('reliability', '07', 'Độ tin cậy', 'Reliability', 'blue', [
    L('stale-watchdog', 'Stale data & watchdog', 'Stale data & watchdog', true),
    L('redundant-plc', 'Redundant PLC', 'Redundant PLC', true),
    L('scada-failover', 'Failover SCADA server', 'Failover SCADA server', true),
  ]),
  M('otsec', '08', 'Bảo mật OT', 'OT security', 'teal', [
    L('purdue', 'Purdue model', 'Purdue model', true),
    L('it-ot', 'IT vs OT mindset', 'IT vs OT mindset', true),
    L('stuxnet', 'Stuxnet & bài học', 'Stuxnet & lessons learned', true),
  ]),
  M('design', '09', 'Thiết kế toàn hệ thống', 'Full-system design', 'slate', [
    L('design-water', 'Thiết kế trạm cấp nước', 'Designing a water supply station', true),
    L('design-bottling', 'Thiết kế dây chuyền chiết rót', 'Designing a bottling line', true),
    L('design-interview', 'Thiết kế phỏng vấn SCADA', 'SCADA design interview', true),
  ]),
]

export const modTitle = (m, lang) => (lang === 'en' ? m.titleEn ?? m.title : m.title)
export const lesTitle = (l, lang) => (lang === 'en' ? l.titleEn ?? l.title : l.title)

export const lessons = modules.flatMap(m => m.lessons.map((l, i) => ({ ...l, module: m, index: i + 1, of: m.lessons.length })))

export const findLesson = id => lessons.find(l => l.id === id)
// next *playable* lesson — skips ones not implemented yet
export const nextLesson = id => {
  const i = lessons.findIndex(l => l.id === id)
  if (i < 0) return null
  return lessons.slice(i + 1).find(l => l.ready) ?? null
}
