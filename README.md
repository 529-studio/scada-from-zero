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
public/
├─ boot.js            # theme/lang restore trước first paint (classic script, Vite copy vào dist)
└─ _headers           # security headers (CSP, X-Frame-Options, …)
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

- `.github/workflows/ci.yml` — mọi push/PR vào `dev`/`main`: `npm ci` → `npm test` → `npm run build` → build-output guard → `npm audit --audit-level=high`.
- `.github/workflows/deploy.yml` — push vào `dev`: chạy lại toàn bộ test + guard rồi deploy `dist/` lên GitHub Pages.
- URL: `https://529-studio.github.io/scada-from-zero/` (khớp `base` trong `vite.config.js`).
- Bật Pages lần đầu: Settings → Pages → Source = **GitHub Actions** (hoặc `gh api -X POST repos/529-studio/scada-from-zero/pages -f build_type=workflow`).

## Roadmap

- [x] S1: sim engine + scene engine + lesson "Chu kỳ scan"
- [x] S2: course map, routing, progress (→ `dev`)
- [ ] S3: modules 01–04
  - [x] S3a: module 01 — bottling-line
  - [x] S3b: module 01 — sensors-actuators, manual-auto
  - [x] S3c: module 02 — tank-control, pid
  - [x] S3d: module 03 — plc-scada-hmi, tags-scanrate, historian
  - [x] S3e: module 04 — polling-rbe, modbus, opcua, mqtt-cloud
  - [x] S3f: module 05 — alarm-lifecycle, alarm-priority, alarm-flood
  - [x] S3g: module 06 — interlocks, failsafe, handover
  - [ ] S3h: modules 07–09 — reliability, otsec, design
- [ ] S4: sandbox mode
- [x] CI + deploy pipeline (GitHub Actions → Pages)
