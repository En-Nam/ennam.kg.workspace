# Runbook — triển khai demo NRF POSLog lên server (thứ Hai 14/12/2026)

Đã chạy đủ trên local ngày 11–12/12/2026. Ledger: `.superpowers/sdd/2026-12-11-nrf-poslog-demo-workspace/progress.md`
(gồm bằng chứng E2E). Spec: `docs/superpowers/specs/2026-12-11-nrf-poslog-demo-workspace-design.md`.
Plan: `docs/superpowers/plans/2026-12-11-nrf-poslog-demo-workspace.md`. Ghi chú card (chưa đăng): `.superpowers/nrf-demo/card-note.md`.

> Mọi bước deploy / push / tag / thao tác trên prod chỉ làm khi owner (Danh) đồng ý trong phiên đó.
> Không in key, mật khẩu, DSN ra màn hình hay vào file theo dõi bởi git.

## 0. Chuẩn bị (máy local)
- Nhánh `task/improve_by_feedback_19112026` ở 5 repo: ennam.kg.go, ennam.kg.python, ennam.kg.packs, LAAM, workspace. Kiểm `git status` sạch.
- Dữ liệu đã sinh sẵn (không nằm trong git, ở `.superpowers/nrf-demo/`, đã exclude):
  - `history/00440..00444/<ngày>.xml` (425 file, 15/09 → 08/12/2026) + `history/location.csv`, `product.csv`, `employee.csv`
  - `sanitized/` — bản đã làm sạch file Huy (09/12). **Chỉ upload bản đã làm sạch, không bao giờ upload file gốc.**
  - `demo.env` — có `POSLOG_PSEUDONYM_KEY` (giữ nguyên để mã nhân viên ổn định), `DAAB_URL` local, `PROJECT_ID` local → đổi cho server.
  - `prod-config.json` — cấu hình đã xuất từ tổ chức T-log trên prod (đọc lại được bằng `export.js` nếu cần bản mới).
- Nếu mất thư mục này: dump lại landed T-log (`ennam.kg.python/scripts/landed_demo/dump_landed_records.sh`) → `landed_to_nrf.py` (xem `README-nrf-demo.md`).

## 1. Phát hành code + pack (thứ tự bắt buộc — X1)
1. Merge nhánh → `main` → `deploy-dev` cho **ennam.kg.go (kg-server/DAAB)**, **ennam.kg.python (worker, `deploy-dev-worker`)**, **LAAM**.
   Cùng đợt có: tính năng chỉnh ngưỡng (LAAM migration 0066), sửa hồ sơ `e9dabc5d`, `neg()`, net sales v4.
   Cũng có: sửa hồ sơ sau E2E (checklist nhận giờ 12h, AI check biết luật + đủ dữ kiện, PDF không lộ tên connector),
   giao diện khung "Police report", bảng giao dịch cuộn ngang cố định cột đầu.
   Đầu nhánh đã push 2026-12-12: go `437f928`, python `754ccc4`, packs `24e5f0d`, LAAM `63b51e44`, workspace `fd68fe2`+.
2. Chờ CodePipeline xanh (`devshared-dev-kg-server`, worker, `devshared-dev-laam-app`).
3. Kiểm server vẫn chạy pack **0.7.7** bình thường (Home T-log có số, không lỗi nạp pack).
4. Push packs `main` rồi tag **`v0.7.8`** (publish.yml). Cài 0.7.8 cho các dự án (DAAB → Industry templates).
5. Ghi chú: lần chạy đầu sau 0.7.8 **tính lại toàn bộ lịch sử**; net sales đổi ở ngày có hàng trả lại (đã báo trong CHANGELOG).

### 1b. Báo cáo "POS exceptions" (P0 #4, spec `2026-12-12-pos-exceptions-report-design.md`) — nếu phát hành cùng đợt
- Pack: thay bước 4 bằng tag **`v0.7.9`** (0.7.8 + cột bằng chứng mới; không tính lại lịch sử). **Pack 0.7.9 phải chạy
  trên server TRƯỚC khi mở trang `/home/exceptions`**: trên 0.7.8, tab Voids tạo hồ sơ/ghi kết luận trả 422, không ẩn được
  post-void, và bảng theo nhân viên báo 0 post-void.
- LAAM migration **0067** (finding.origin, exception_review, workflow.suggestedSchedule) chạy cùng deploy.
- Ngay sau deploy LAAM: chạy **`npm run schedules:recompute -- --dry-run`**, đọc các dòng `failed` (múi giờ không hợp lệ),
  rồi chạy thật `npm run schedules:recompute`. Không chạy thì mỗi lịch workflow bắn thêm 1 lần ở giờ cũ.
  Lịch cũ lưu `Asia/Ho_Chi_Minh` → từ nay chạy theo giờ VN (owner đã chấp nhận).
- Thêm cột bằng chứng làm đổi `evidenceHash`: hồ sơ đang mở trên post-void/void/refund sẽ báo "evidence changed" một lần
  và có thể quay về In review (prod chưa có khách → chỉ ảnh hưởng hồ sơ demo; kiểm lại INC demo sau deploy).
- Workflow "Weekly POS exceptions review" chỉ có ở org cài preset Sales sau bản này → với org demo: Settings → áp lại preset
  Sales (hoặc thêm workflow tay), rồi bật lịch thứ Hai 07:00 (form điền sẵn, người dùng tự bật).

## 2. Ennam Admin (prod) — kiểm cấu hình trước
- `DAAB_ORG_PROVISIONING=1` phải bật trên Admin prod (local đang tắt nên phải chạy `npm run daab:backfill --org <id> --apply`).
  Nếu prod tắt: báo DevOps hoặc dùng backfill như local.
- Go `KG_ORG_LINKING_ENABLED=1` trên kg-server.

## 3. Tạo tổ chức + tài khoản (đúng luồng khách)
Tài khoản demo (mật khẩu: hỏi owner; giống bộ T-log demo):
- `owner.poslog@yopmail.com` — Owner, mọi cửa hàng
- `admin.poslog@yopmail.com` — Admin, mọi cửa hàng (mặc định Executive)
- `member.poslog@yopmail.com` — Store manager, **chỉ 00440**

Các bước:
1. `owner.poslog` tự đăng ký trên app.laam, tên công ty **AIOS POSLog Demo Co**.
   Stripe trên prod vẫn là **sandbox** (owner xác nhận 2026-12-12) → làm như local: chọn gói **Pro**, 1 chi nhánh → Continue to payment →
   thẻ test `4242 4242 4242 4242`, hạn bất kỳ trong tương lai (vd 12/30), CVC bất kỳ, tên/địa chỉ giả (vd US, 10001) → Subscribe.
   Thanh toán xong tổ chức tự **Hoạt động** (credit kèm gói). Lưu ý: yopmail không chọn được Free trial ("disposable email").
2. Admin: tổ chức hoạt động → mục DAAB → **"Tạo project mới"** (Admin tự tạo dự án DAAB + kết nối LAAM). Kiểm "Chủ tổ chức đã liên kết".
3. `owner.poslog` vào DAAB qua SSO (link DAAB trong LAAM):
   - Industry templates: bật **Retail** + **Pharmacy** (0.7.9, xem §1b).
   - Refresh numbers → Business time zone **America/New_York** → xác nhận đổi.
4. Nhân viên Ennam (tài khoản staff DAAB): tab **POS data** → bật, ghi chú đồng ý "Internal demo data: synthetic history + AIOS mock file".
5. LAAM `owner.poslog` → Settings → Users → tạo link mời **Admin** (dùng ngay cho `admin.poslog`), tạo link mời **Member** (dùng cho `member.poslog`).
   Link chỉ hiện một lần: tạo → mở ngay → đăng ký.

## 4. Nạp dữ liệu vào DAAB server
1. Nhân viên Ennam tạo **API key tạm** trong DAAB (Settings → API keys): role Admin, **để trống Project IDs**
   (key giới hạn dự án chỉ gọi được MCP; owner khách không tạo được key). Đặt nhãn "TEMP NRF load – delete after use".
2. Ghi key vào `demo.env` (không in), sửa `DAAB_URL` (server) và `PROJECT_ID` (dự án Admin vừa tạo).
3. Chạy thử: `cd ennam.kg.python && set -a; . ../.superpowers/nrf-demo/demo.env; set +a; uv run python scripts/landed_demo/build_nrf_demo.py --history-dir ../.superpowers/nrf-demo/history --huy-file ../.superpowers/poslog_store00440_20261209_batch.xml --dry-run`
   (driver tự làm sạch file Huy trước khi upload).
4. Chạy thật (bỏ `--dry-run`). Mong đợi: 3 master, 425 lịch sử, 1 file 09/12, 0 lỗi, autofill 13 entity, recalculate 15/09 → 10/12.
5. **Xoá API key tạm ngay** và xoá dòng `DAAB_API_KEY` khỏi `demo.env`.

## 5. Đối soát (phải khớp trước khi demo)
Cửa hàng 00440, ngày 2026-12-09:
- Metrics: `retail.net_sales` **400** (n=5), `retail.avg_ticket` **80**, `retail.sc_net_sales_tlog` **500**, `retail.sc_tax` **32.50**, `retail.post_void_count` **106.50** (n=1).
- Đối soát theo checklist Huy: net **400.00**, thuế **26.00**, tổng **426.00**; Credit 56.50, Check 106.50, GiftCard 156.50, Debit 106.50, Cash 0.
  Câu SQL tham chiếu: `ennam.kg.python/scripts/landed_demo/reconcile_poslog_day.sql` (`build_nrf_demo.py --print-reconcile-sql --loc 00440 --day 2026-12-09`).
- 14 chỉ số `sr_*` / `sc_savings` ẩn là **bình thường** (dữ liệu không có dòng huỷ / điều chỉnh giá).

## 6. LAAM business project + cấu hình
1. `owner.poslog` → Settings → Business projects → New: kết nối DAAB, dự án "AIOS POSLog Demo Co · …", tên **AIOS POSLog Demo**,
   múi giờ **New York**, người phụ trách = owner.
2. Basics → Advanced (for demos) → **Use data up to 2026-12-09** → Save (gõ phím vào ô ngày, không dán).
3. People → Add person: `member.poslog` = Store manager, tick **00440**. Admin tự có "All stores · Executive (default)".
4. Daily check → **Run it now** một lần (để LAAM nạp danh sách luật — script nhập cấu hình cần bước này).
5. Chép cấu hình từ prod T-log (owner.tlog, chỉ GET): chạy `scripts/demo_data/laam_config/export.js` trên trang app.laam đã đăng nhập owner.tlog,
   quét `node scripts/demo_data/laam_config/scan.mjs <file>` (secretLike phải = 0), rồi `import.bundle.js` trên trang owner.poslog với idMap:
   `user`: owner.tlog → owner.poslog, member.tlog → member.poslog (lấy id bằng `GET /api/users` hai bên); `connector`: {} (gmail, google-calendar là id danh mục).
   Chạy lại lần 2 phải toàn "unchanged". Mong đợi: 3 agent, 5 workflow, 3 preset, 3 người nhận, 1 workflow cá nhân.
6. Owner Home: bật đủ **9 widget** (như owner.tlog). Admin/member để mặc định.

## 7. Ngưỡng + luồng demo (E2E bằng Chrome DevTools)
1. `owner.poslog` → business project → **Ngưỡng cảnh báo** → "Applies to" **00440** → **Post-voids above threshold**: Post-voids in a day = **1** (giữ $200) → Save.
2. Run it now → Home: cảnh báo **"Post-voids above threshold — 00440"** (09/12, $106.50, void 1007 → sale 1001, EMP-0006),
   dòng "Thresholds: Post-voids in a day: 1; … · Edit".
3. Review items → tick 1007 → **Create incident case** → hồ sơ **INC-…** (Draft), có dòng Threshold đã đóng băng.
4. `member.poslog`: thấy dòng ngưỡng, **không** có Edit; API ngưỡng trả 403.
5. Dọn: không xoá hồ sơ (không xoá được); mọi thứ khác là dữ liệu demo nên giữ.

## 8. Sau demo
- Đăng ghi chú card #9 (`.superpowers/nrf-demo/card-note.md`) — điền số T-log trước/sau, môi trường/build, link.
- 3 câu hỏi cho Huy (CancelFlag/TrainingMode, trả hàng không liên kết, line void).
- Follow-up còn mở: `mem:backlog/laam-thresholds-followups` và mục "Parked-item triage" trong `final-review.md` của SDD NRF.
