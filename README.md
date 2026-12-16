# SCADA From Zero 🔭

Khóa học SCADA tương tác — mỗi khái niệm là một sơ đồ isometric động bạn bước qua từng bước, lấy cảm hứng từ [designed-to-scale](https://designed-to-scale.vercel.app/).

Học từ con số 0: nhà máy, dây chuyền, PLC, scan cycle, HMI, historian, alarm — đến thiết kế một hệ thống hoàn chỉnh.

## Chạy local

```bash
npm install
npm run dev      # http://localhost:5175/scada-from-zero/
npm run build
npm test         # node:test — sim physics + sanitizer XSS suite
```

## Kiến trúc

```
src/
├─ main.js            # router + lesson runner
├─ boot.js            # theme/lang restore before first paint (classic script)
├─ progress.js        # localStorage progress (validated)
├─ engine/
│  ├─ sim.js          # mô phỏng vật lý thật: tank, pump, valve, PLC scan, conveyor, filler
│  ├─ scene.js        # SVG isometric renderer + packets
│  └─ sanitize.js     # strict allowlist sanitizer (XSS defense, testable)
├─ course/
│  ├─ index.js        # course map: 9 modules
│  └─ lessons/        # mỗi lesson 1 file: makeWorld + steps[].world/scene/metrics
└─ i18n/              # vi / en
test/                 # node:test — sim physics + audit regressions
public/_headers       # security headers (Netlify/CF Pages)
```

Nguyên tắc: **metrics là con số thật tính từ sim**, không hardcode. Mỗi lesson chỉ đặt điều kiện ban đầu + tham số.

## CI guard

```bash
npm test && npm run build \
  && ! grep -q 'src="/src/' dist/index.html \
  && test -f dist/boot.js
```
(đảm bảo boot script được bundle vào dist, không rò rỉ tham chiếu /src)

## Roadmap

- [x] S1: sim engine + scene engine + lesson "Chu kỳ scan"
- [x] S2: course map, routing, progress (→ `dev`)
- [ ] S3: modules 01–04 (module 01 đã có lesson đầu tiên: bottling-line)
- [ ] S4: sandbox mode
