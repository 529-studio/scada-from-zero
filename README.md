# SCADA From Zero 🔭

Khóa học SCADA tương tác — mỗi khái niệm là một sơ đồ isometric động bạn bước qua từng bước, lấy cảm hứng từ [designed-to-scale](https://designed-to-scale.vercel.app/).

Học từ con số 0: nhà máy, dây chuyền, PLC, scan cycle, HMI, historian, alarm — đến thiết kế một hệ thống hoàn chỉnh.

## Chạy local

```bash
npm install
npm run dev      # http://localhost:5175/scada-from-zero/
npm run build
```

## Kiến trúc

```
src/
├─ main.js            # router + boot
├─ engine/
│  ├─ sim.js          # mô phỏng vật lý thật: tank, pump, valve, PLC scan
│  └─ scene.js        # SVG isometric renderer + packets
├─ course/lessons/    # mỗi lesson 1 file: steps + scene DSL
└─ i18n/              # vi / en
```

Nguyên tắc: **metrics là con số thật tính từ sim**, không hardcode. Mỗi lesson chỉ đặt điều kiện ban đầu + tham số.

## Roadmap

- [x] S1: sim engine + scene engine + lesson "Chu kỳ scan"
- [ ] S2: course map, routing, progress
- [ ] S3: modules 01–04
- [ ] S4: sandbox mode
