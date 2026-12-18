// Course map: 9 modules → lessons. Mirror of designed-to-scale's structure.
const M = (id, num, title, color, lessons) => ({ id, num, title, color, lessons })
const L = (id, title, ready = false) => ({ id, title, ready })

export const modules = [
  M('plant', '01', 'Nhà máy & Dây chuyền', 'amber', [
    L('bottling-line', 'Một dây chuyền chiết rót hoạt động thế nào', true),
    L('sensors-actuators', 'Sensor & Actuator', true),
    L('manual-auto', 'Từ công tắc tay đến tự động hóa', true),
  ]),
  M('plc', '02', 'PLC & Vòng điều khiển', 'green', [
    L('scan-cycle', 'Chu kỳ scan: Đọc — Nghĩ — Ghi', true),
    L('tank-control', 'Điều khiển bình chứa: open vs closed loop', true),
    L('pid', 'PID: bình nước không tràn', true),
  ]),
  M('scada', '03', 'SCADA & HMI', 'violet', [
    L('plc-scada-hmi', 'PLC vs SCADA vs HMI', true),
    L('tags-scanrate', 'Tags, data types & scan rate', true),
    L('historian', 'Historian & trends', true),
  ]),
  M('comms', '04', 'Giao tiếp công nghiệp', 'orange', [
    L('polling-rbe', 'Polling vs report-by-exception', true),
    L('modbus', 'Modbus: bảng thanh ghi', true),
    L('opcua', 'OPC UA', true),
    L('mqtt-cloud', 'MQTT & cloud SCADA', true),
  ]),
  M('alarms', '05', 'Báo động', 'rose', [
    L('alarm-lifecycle', 'Alarm lifecycle', true),
    L('alarm-priority', 'Priority & shelving', true),
    L('alarm-flood', 'Alarm flooding', true),
  ]),
  M('safety', '06', 'Điều khiển & An toàn', 'red', [
    L('interlocks', 'Interlocks & E-stop', true),
    L('failsafe', 'Fail-safe design', true),
    L('handover', 'Manual/Auto handover', true),
  ]),
  M('reliability', '07', 'Độ tin cậy', 'blue', [
    L('stale-watchdog', 'Stale data & watchdog', true),
    L('redundant-plc', 'Redundant PLC', true),
    L('scada-failover', 'Failover SCADA server', true),
  ]),
  M('otsec', '08', 'Bảo mật OT', 'teal', [
    L('purdue', 'Purdue model', true),
    L('it-ot', 'IT vs OT mindset', true),
    L('stuxnet', 'Stuxnet & bài học', true),
  ]),
  M('design', '09', 'Thiết kế toàn hệ thống', 'slate', [
    L('design-water', 'Thiết kế trạm cấp nước', true),
    L('design-bottling', 'Thiết kế dây chuyền chiết rót', true),
    L('design-interview', 'Thiết kế phỏng vấn SCADA', true),
  ]),
]

export const lessons = modules.flatMap(m => m.lessons.map((l, i) => ({ ...l, module: m, index: i + 1, of: m.lessons.length })))

export const findLesson = id => lessons.find(l => l.id === id)
// next *playable* lesson — skips ones not implemented yet
export const nextLesson = id => {
  const i = lessons.findIndex(l => l.id === id)
  if (i < 0) return null
  return lessons.slice(i + 1).find(l => l.ready) ?? null
}
