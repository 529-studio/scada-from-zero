# SCADA From Zero 🔭

Khóa học SCADA tương tác — mỗi khái niệm là một sơ đồ isometric động bạn bước qua từng bước, lấy cảm hứng từ [designed-to-scale](https://designed-to-scale.vercel.app/).

Học từ con số 0: nhà máy, dây chuyền, PLC, scan cycle, HMI, historian, alarm — đến thiết kế một hệ thống hoàn chỉnh.

## Chạy local

```bash
npm install
npm run dev      # http://localhost:5175/
npm run build
npm test         # node:test — sim physics + sanitizer XSS suite
```

## Kiến trúc

```
src/
├─ main.js            # router + lesson runner
├─ progress.js        # localStorage progress (validated)
├─ engine/
│  ├─ sim.js          # mô phỏng vật lý thật: tank, pump, valve, PLC scan, conveyor, filler
│  ├─ sandbox.js      # S4 sandbox: plant tự do (auto/manual, sự cố tiêm được), DOM-free
│  ├─ scene.js        # SVG isometric renderer + packets
│  └─ sanitize.js     # strict allowlist sanitizer (XSS defense, testable)
├─ course/
│  ├─ index.js        # course map: 9 modules
│  └─ lessons/        # mỗi lesson 1 file: makeWorld + steps[].world/scene/metrics
└─ i18n/              # vi / en
test/                 # node:test — sim physics + audit regressions
public/
├─ boot.js            # theme/lang restore trước first paint (classic script, Vite copy vào dist)
└─ vercel.json        # security headers (CSP, X-Frame-Options, …) cho Vercel
```

Nguyên tắc: **metrics là con số thật tính từ sim**, không hardcode. Mỗi lesson chỉ đặt điều kiện ban đầu + tham số.

## CI guard

```bash
npm test && npm run build \
  && ! grep -q 'src="/src/' dist/index.html \
  && test -f dist/boot.js
```
(đảm bảo boot script được bundle vào dist, không rò rỉ tham chiếu /src)

## CI & Deploy

- Hosting: **Vercel** — production **https://scada-course.vercel.app**
- `.github/workflows/ci.yml` — mọi push/PR vào `dev`/`main`: `npm ci` → `npm test` → `npm run build` → build-output guard → `npm audit --audit-level=high`.
- `.github/workflows/build-guard.yml` — guard như trên cho nhánh còn lại (test + build + guard + audit).
- **Deploy thủ công**: sau khi merge/push `dev`, chạy `vercel --prod --yes` từ máy có Vercel CLI đã login (`vercel whoami`).
- Security headers (CSP `script-src 'self'`, X-Frame-Options…) cấu hình trong `vercel.json`, được guard kiểm tra trong CI.
- Preview deploy: `vercel` (không `--prod`) — URL preview bị Deployment Protection (SSO), chỉ xem được khi login Vercel.

## Roadmap

- [x] S1: sim engine + scene engine + lesson "Chu kỳ scan"
- [x] S2: course map, routing, progress (→ `dev`)
- [x] S3: modules 01–09 — **9 modules · 28 lessons đã sẵn sàng**
  - [x] S3a: module 01 — bottling-line
  - [x] S3b: module 01 — sensors-actuators, manual-auto
  - [x] S3c: module 02 — tank-control, pid
  - [x] S3d: module 03 — plc-scada-hmi, tags-scanrate, historian
  - [x] S3e: module 04 — polling-rbe, modbus, opcua, mqtt-cloud
  - [x] S3f: module 05 — alarm-lifecycle, alarm-priority, alarm-flood
  - [x] S3g: module 06 — interlocks, failsafe, handover
  - [x] S3h: module 07 — stale-watchdog, redundant-plc, scada-failover
  - [x] S3i: module 08 — purdue, it-ot, stuxnet
  - [x] S3j: module 09 — design-water, design-bottling, design-interview
- [x] S4: sandbox mode — `#/sandbox`: tự tay điều khiển trạm cấp nước (auto/manual, van, dải LO/HI, tiêm sự cố kẹt rơ-le/bơm chết/kẹt cảm biến/kẹt van)
- [x] S5: UI refresh theo cảm hứng os-visualized — design system cream/terracotta, header chung (nav/lang/theme), lesson 3 cột (sidebar TOC + stage isometric động + step rail/goals), floating stepper bar, landing/map/sandbox mới, mobile drawer + reduced-motion, favicon mới, test parity i18n UI
- [x] CI + deploy pipeline (GitHub Actions + Vercel)
