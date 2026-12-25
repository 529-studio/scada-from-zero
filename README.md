# SCADA From Zero 🔭

Khóa học SCADA tương tác — mỗi khái niệm là một sơ đồ isometric động bạn bước qua từng bước, lấy cảm hứng từ [designed-to-scale](https://designed-to-scale.vercel.app/).

Học từ con số 0: nhà máy, dây chuyền, PLC, scan cycle, HMI, historian, alarm — đến thiết kế một hệ thống hoàn chỉnh.

## Phạm vi & nguồn tham khảo

> **Khóa học này không phải giáo án chính thức của một nhà máy, tập đoàn hay nhà cung cấp nào.** Mỗi nhà máy có tag name, dải đo, quy trình vận hành và chuẩn nội bộ khác nhau (ví dụ trong ngành nước/dược/thực phẩm, các tập đoàn lớn thường có thêm tiêu chuẩn riêng như quy ước đặt tên tag, phân vùng mạng, quy trình quản lý thay đổi). Nội dung ở đây là bản nhập môn **trung lập với nhà cung cấp (vendor-neutral)**, tổng hợp từ các chuẩn quốc tế phổ biến và mô hình mẫu **trạm cấp nước + dây chuyền chiết rót** để minh họa.

Các tài liệu/chuẩn nền tảng được tham chiếu:

| Chủ đề trong khóa | Tài liệu / chuẩn tham chiếu |
|---|---|
| Phân tầng nhà máy – doanh nghiệp, mô hình Purdue (Level 0–4) | **ISA-95 / IEC 62264** — Enterprise-Control System Integration; mô tả trong [NIST SP 800-82 Rev. 3](https://csrc.nist.gov/pubs/sp/800/82/r3/final) |
| Thiết kế HMI, màu sắc, cảnh báo màn hình | **ISA-101.01** — Human-Machine Interfaces for Process Automation Systems ([ISA](https://www.isa.org/standards-and-publications/isa-standards/isa-101-standards)) |
| Quản lý báo động, ưu tiên, shelving, floating | **ISA-18.2 / IEC 62682** — Management of Alarm Systems for the Process Industries; **EEMUA 191** — Alarm Systems: A Guide to Design, Management and Procurement ([EEMUA](https://www.eemua.org/)) |
| PLC, scan cycle, ngôn ngữ lập trình | **IEC 61131-3** — Programmable controllers, Part 3: Programming languages ([IEC 61131-3:2013](https://webstore.iec.ch/en/publication/4552); bản 2025 đã thay thế) |
| An toàn chức năng, interlock, lớp bảo vệ độc lập | **IEC 61511** — Functional safety: Safety instrumented systems for the process industry sector |
| An ninh OT, phân vùng, DMZ, Zero Trust / IT–OT | **IEC 62443** series (Security for industrial automation and control systems); [NIST SP 800-82 Rev. 3](https://csrc.nist.gov/pubs/sp/800/82/r3/final) — Guide to Operational Technology (OT) Security |
| Giao tiếp công nghiệp | **IEC 62541** — OPC Unified Architecture ([OPC Foundation](https://opcfoundation.org/about/opc-technologies/opc-ua/)); **Modbus Application Protocol V1.1b3** ([Modbus Organization](https://www.modbus.org/)); **MQTT 5.0** — OASIS Standard ([OASIS](https://www.oasis-open.org/standard/mqtt/)) |
| Historian, xu hướng, độ trễ dữ liệu | Thực hành chung ngành (time-series historian, deadband, nén dữ liệu, chất lượng tag) — không gắn với một sản phẩm cụ thể |

Ghi chú: tên chuẩn và số hiệu chỉ dùng để tra cứu; nội dung bài học minh họa các nguyên tắc phổ biến, không thay thế tiêu chuẩn gốc hay quy trình nội bộ của nhà máy. Bản dịch/tóm tắt trên trang chỉ là mô tả ngắn gọn do khóa học tự soạn.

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
├─ progress.js        # localStorage progress (validated + known lesson ids only)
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
└─ boot.js            # theme/lang restore trước first paint (classic script, Vite copy vào dist)
vercel.json           # security headers (CSP, X-Frame-Options, COOP/CORP, …) cho Vercel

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
- Security headers (CSP `script-src 'self'`, `style-src 'self'` không `unsafe-inline`, X-Frame-Options, COOP/CORP…) cấu hình trong `vercel.json`; CSP trong `index.html` được test parity khớp 100% với header; workflow pin actions theo commit SHA.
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
- [x] Audit hardening: siết CSP (`style-src 'self'` không `unsafe-inline'`, parity meta/header, COOP/CORP), pin GitHub Actions theo SHA, validate progress theo lesson ID, `rich()` stack-balanced, sửa contrast WCAG ≥ 4.5:1, drawer mobile (Escape/focus trap/inert/restore), SVG icons thay emoji, touch targets coarse pointer, i18n `sb.on/off`, `nextLesson/finish`, mục Phạm vi & nguồn tham khảo
- [x] Song ngữ toàn khóa: tiêu đề 9 module + 28 bài có bản EN, mỗi bài có overlay `en` (goals, steps, callout) căn theo index, `localizeLesson()` giữ nguyên world/scene/metrics, `document.title` + meta description đổi theo ngôn ngữ, test `course-i18n` kiểm tra parity/HTML/không còn dấu tiếng Việt trong bản EN
- [x] CI + deploy pipeline (GitHub Actions + Vercel)
- [x] S6: CSP dev-only fix, hero rotor tâm hub, hero art isometric slab, handoff + sprint tooling (`docs/HANDOFF-s6.md`, `tools/sprint/`), backlog issues #3–#6 trên Kanban board [SCADA From Zero](https://github.com/orgs/529-studio/projects/8)

## Sprint workflow

- Đóng sprint: viết `docs/HANDOFF-s<N>.md` (theo `tools/sprint/handoff-template.md`), commit, rồi chạy `tools/sprint/close.sh --sprint <N>` để validate handoff + quét toàn bộ repo dưới `~/repos` (`tools/sprint/sweep.sh`) + in bootstrap prompt cho sprint kế tiếp.
- Mở sprint mới: `tools/sprint/close.sh --launch` (mặc định model `omni/auto`) hoặc `--launch opencode-tui`; hoặc chạy lệnh `opencode run --model omni/auto "..."` mà script in ra.
- Quét codebase sót: `tools/sprint/sweep.sh --root ~/repos` (thêm `--strict` để fail nếu còn repo dirty/unpushed).
