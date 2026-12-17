export default {
  brand: 'SCADA Từ Con Số 0',
  startCourse: 'Bắt đầu học',
  continue: 'Tiếp tục',
  courseMap: 'Mục lục',
  mapSub: (m, l) => `${m} modules · ${l} lessons đã sẵn sàng`,
  nextStep: 'Tiếp ›',
  prevStep: '‹ Sau',
  step: 'Bước',
  of: '/',
  theme: '🌙/☀️',
  hero: {
    title: 'Nhà máy vận hành thế nào?',
    sub: 'Khóa học SCADA tương tác: mỗi khái niệm là một sơ đồ động bạn bước qua từng bước — từ bình chứa, bơm, van cho tới PLC, HMI và báo động. Không cần biết gì trước.',
  },
  chapters: { problem: 'Vấn đề', solution: 'Giải pháp', technique: 'Kỹ thuật', pitfall: 'Cạm bẫy' },
  metrics: {
    level: 'Mức bình', pump: 'Bơm', scan: 'Chu kỳ scan', scans: 'Số scan',
    flow: 'Lưu lượng', alarms: 'Báo động', mode: 'Chế độ', errors: 'Tràn/cạn',
    line: 'Dây chuyền', bottles: 'Số chai', capping: 'Ghép nắp',
    setpoint: 'Đích', target: 'Mục tiêu', output: 'Ngõ ra', error: 'Lỗi', demand: 'Nhu cầu',
    peak: 'Đỉnh', integral: 'Tích phân',
    sensor: 'Tín hiệu cảm biến', prox: 'Cảm biến gần chai', spill: 'Nước tràn',
  },
  lessons: {
    'scan-cycle': { title: 'Chu kỳ scan: Đọc — Nghĩ — Ghi' },
    'tank-control': { title: 'Điều khiển bình chứa' },
  },
}
