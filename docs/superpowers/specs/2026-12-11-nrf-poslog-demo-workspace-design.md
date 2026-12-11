# Demo workspace từ file mock NRF POSLog (Store 00440) — thiết kế (v2)

Ngày: 2026-12-11 · Trello card #9, comment của Huy 2026-12-11 05:53 · Quyết định owner: `mem:decisions/nrf-poslog-demo-and-rule-thresholds`
v2 sửa theo Opus review `.superpowers/sdd/2026-12-11-nrf-poslog-spec-review.md` (C1–C2, I1–I10, M1–M12).
Phụ thuộc: `2026-12-11-rule-thresholds-settings-design.md` (làm trước, cùng pack 0.7.8).

## Mục đích

Huy gửi file mock `poslog_store00440_20261209_batch.xml` (NRF POSLog 6.0, không phải dữ liệu thật). Cần một demo workspace riêng
để chạy Home → báo cáo → lý do giao dịch bất thường → hồ sơ nháp cho manager xem, và đối soát với checklist của Huy. Giữ nguyên demo
hiện tại ("Pharmacy T-log Demo Co"). AIOS sẽ gửi đúng định dạng này, nên phần đọc file phải dùng lại được cho mọi cửa hàng.

## Mục tiêu

- DAAB đọc đúng file: 8 bản ghi gốc = 6 sale, 1 return (liên kết 1002), 1 post-void (liên kết 1001).
  Số bản ghi mong đợi (M6): sale 7, sale_line 7, tender 8, refund 1, void 1 (post_void, sale_id = 1001), register_event 0.
- Đối soát ngày 2026-12-09: net sales **$400**, thuế **$26**, tổng **$426**; tenders Cash $0, Credit $56.50, Check $106.50,
  Gift Card $156.50, Debit $106.50; split tender = **một** lần bán; nạp lại không nhân đôi.
- Không có thông tin thẻ, tài khoản ngân hàng, mã xác thực thanh toán, mã/tên nhân viên thật trong file lưu trữ lẫn trong bảng unmapped.
- Tổ chức demo mới trên **local** (qua Ennam Admin local) có cấu hình giống tổ chức tlog trên prod, nối dự án DAAB mới; 5 cửa hàng;
  luồng Home → post-void 09/12 → hồ sơ nháp chạy được (nhờ ngưỡng do Owner đặt).

## Không làm

- Không sửa nghĩa của `poslog-6.0` (chỉ đổi pin `canonical:` khi bump — M3).
- Không đổi code bộ nạp **ngoài một thay đổi đã duyệt** (C1): field form đổi dấu `neg(<path>)` trong Python + validator Go + test parity.
- Không nạp vào prod ở giai đoạn này. Không đọc database prod, không mang bí mật.
- Không chép hội thoại, hồ sơ, cảnh báo cũ; không chép lịch sử phiên bản preset (không có đường ghi — I5).
- Không nhân bản file mock thành nhiều ngày.

## Quyết định đã chốt (owner 2026-12-11)

1. Crosswalk mới trong pack (cách A), pack 0.7.8.
2. Một thay đổi bộ nạp: `neg()` (C1).
3. Ngày 09/12 chỉ dùng file gốc; cảnh báo post-void ngày đó có được nhờ Owner hạ ngưỡng RET-VOID-002 cho Store 00440 bằng tính năng
   chỉnh ngưỡng (C2) — không SQL, không dữ liệu giả.
4. Sửa `net_sales` theo định nghĩa của Huy: bán − trả hàng − giao dịch bị post-void (mọi báo cáo doanh thu đổi, owner chấp nhận; giải R4).
5. Dự án dùng retail + pharmacy như prod; tz America/New_York; ngày phân tích 2026-12-09.
6. 5 cửa hàng: 00440 + 4 cửa hàng tổng hợp (M12: 6/20 luật so sánh cửa hàng).
7. Nhân viên của file Huy → một nhân viên tổng hợp có lịch sử (pseudonym có khoá).
8. `@CancelFlag=true` / `@TrainingModeFlag=true` không tính doanh thu; ghi lên card để Huy xác nhận.
9. Bố cục Home: Owner bật đủ 9 widget (kiểm trên prod), Admin/Store manager mặc định — làm lại bằng tay.
10. Prod không có `rule_override` (không có đường ghi) → không cần chép.

## Thiết kế

### 1. Bộ nạp landed: field form `neg()` (ennam.kg.python + ennam.kg.go)

- `neg(<path>)` (và `neg(sum(...))`) trả về số đối của giá trị; null giữ null; không phải số → coercion_error như hiện tại.
- Thêm ở `landed_ingest/paths.py` (+ `crosswalk.py` forms), validator Go `internal/intel/crosswalk_validate.go`,
  khớp `matchpaths.go`; test parity Go/Python (`test_path_parity.py`) và test đơn vị.

### 2. Crosswalk `retail/daab/crosswalks/nrf-poslog-6.0.yaml` (ennam.kg.packs)

- **Viết độc lập (standalone), không `extends`** — quyết định của tác giả: overlay phải viết lại khoá cửa hàng ở ~22 block (list
  thay thế nguyên khối, anchor không qua file), nên kế thừa không còn lợi; tiền lệ `salesforce-pos-poslog.yaml` cũng độc lập.
  Không có `title:` (M7). `canonical: retail@0.7.8`.
- Khác biệt so với `poslog-6.0` (checklist cho kế hoạch):
  - Khoá cửa hàng `RetailStoreID` ở `group_key`, mọi `natural_key`/`ids`/ref/`location_id` (I1).
  - Status: `Finished` → completed, cả trong `enum_map` và mọi `where` so sánh text như `price_override.where` (I1, M2: 7 RetailTransaction).
  - Post-void: `void_post_control.each: p:ControlTransaction[p:PostVoid]`, sale_id từ `p:PostVoid/p:TransactionLink/*`,
    amount = `neg(p:PostVoid/p:Amount)`; `event_control.where` loại PostVoid qua scratch `_pv: exists(p:PostVoid)` (I1).
  - Return: liên kết `p:Return/p:TransactionLink/*` (`orig_sale_ref`, `original_sale_id`); `has_receipt: exists(.../TransactionLink)`;
    `transaction_type` từ `@TypeCode` rồi `TransactionLink/@ReasonCode` (`Return` → return) (I2); lý do từ `p:Return/p:Reason` (I1);
    amount/quantity dùng `neg()` (C1). `refund.item_count`: đếm dòng Return không dựa @TypeCode (I1).
  - Tender: loại = `CreditDebit/@CardType` khi `@TenderType='CreditDebit'`, còn lại `@TenderType`; tender hoàn của return giữ dấu âm.
  - Thuế: giữ `Total[@TotalType='TransactionTaxAmount']` (M1); dòng `LineItem/Tax` riêng đưa vào scratch `_ignored` để không ồn unmapped.
  - `_training: "^@TrainingModeFlag"`; CancelFlag=true → status cancelled (scratch + where) (I10).
  - `_not_stored` (đường dẫn chính xác — I3): `p:Tender/p:CreditDebit/p:{PrimaryAccountNumber,ExpirationDate,CardBrand}`,
    `p:Tender/p:GiftCard/p:CardNumber`, `p:Tender/p:Check/p:{BankID,AccountNumber,CheckNumber}`,
    `p:Tender/p:Authorization/p:{AuthorizationCode,ReferenceNumber}`, `^p:OperatorID/@OperatorName`.
- Ghi rõ trong file: không có `TransactionGrossAmount` → `sale.gross_amount` null, reconcile `sale_lines_sum_to_gross`,
  `gross_minus_discount_is_net` = unavailable (M5).
- Test Python (helper merge crosswalk dùng chung, không hard-code poslog-6.0 — M4): đếm bản ghi (M6); dấu; liên kết; tender theo loại;
  không trường nhạy cảm nào trong `unmapped` (như `test_salesforce_pii.py`); file khác byte cùng nội dung → `unchanged` (I8).

### 3. Pack 0.7.8: `net_sales` theo định nghĩa của Huy

- `retail.net_sales` v4: tiền bán (dòng bán của giao dịch completed, không bị post-void) **trừ** tiền trả hàng. `sc_net_sales_tlog`,
  `sc_tax` theo cùng quy ước (thuế 09/12 = $26). Sửa thuật ngữ `net_sales` trong `semantics.yaml` cho khớp (đang lệch: không loại post-void).
- Test: mock 09/12 → $400; QA card (2 sale $100+$60, return $25, sale $40 bị post-void) → $135.
- Báo cáo doanh thu đổi số: ghi CHANGELOG pack + LAAM; cập nhật test pin của QA (R4, workspace commit 879898e đang assert 160).
- Đối soát tender: truy vấn SQL trên landed (không thêm metric): tổng `tender.amount` theo loại, loại giao dịch bị post-void
  (ControlTransaction PostVoid không mang tender — I4). Câu SQL nằm trong test và trong ghi chú lên card.
- Bump 0.7.8: pin `canonical:` ở poslog-6.0, mockpos-demo-1, salesforce-pos-poslog, poslog-6.0-rx, nrf-poslog-6.0; retail + pharmacy
  cùng phát hành; pin test Go `pack_070_test.go`, `crosswalk_test.go` (M3). Cùng đợt với `params` của tính năng chỉnh ngưỡng.

### 4. Script làm sạch POSLog (ennam.kg.python/scripts/landed_demo)

- Xoá các phần tử như danh sách `_not_stored` + `@OperatorName`. `OperatorID` → pseudonym HMAC với khoá cố định (không băm trần — M9),
  hoặc theo bảng ánh xạ (ID của Huy → nhân viên tổng hợp có lịch sử — quyết định 7).
- Xác định: cùng đầu vào → cùng byte đầu ra (I8). Danh sách phần tử là cấu hình, không viết riêng cho file này.
- Test: không còn phần tử nhạy cảm; số tiền/ngày giờ giữ nguyên; chạy 2 lần ra byte giống nhau.

### 5. Lịch sử tổng hợp — dialect `nrf` cho `export_poslog.py`

- Thêm `--dialect nrf` (mặc định giữ dạng cũ), `--relabel-store` (header + mọi tham chiếu gốc), `--skip-date`, `_day_key` theo dialect,
  datetime có offset −05:00 (I9, M10: giờ bán trước 19:00 ET để không trượt ngày UTC khi metric `CAST(sold_at AS date)`).
- Dialect nrf: return âm (ExtendedAmount, Quantity, Totals), `TransactionLink`, `ControlTransaction/PostVoid/TransactionLink` không @TypeCode,
  `CreditDebit/@CardType`, tender hoàn cho return (cần cột nguồn phương thức hoàn), bỏ `@RX`/`ItemAttributes`.
- Xuất ~2–3 tháng cho 5 cửa hàng (00440 + 4), **không có ngày 2026-12-09**. Kiểm tra trước rằng `pharmacy_demo` có dữ liệu khoảng tháng 9–12/2026.
- Cùng **một feed** với file của Huy (id gắn feed — M8).

### 6. DAAB local — dự án "AIOS POSLog Demo"

- Tạo dự án, bật retail + pharmacy, tạo feed với crosswalk `nrf-poslog-6.0`; upload lịch sử rồi file 09/12 đã làm sạch.
- Sửa crosswalk sau khi đã upload: dùng replay (`POST .../batches/{id}/replay`, allow_supersede) hoặc feed mới (I8).
- Đối soát 09/12 bằng SQL ở §3; ghi lại cả giá trị metric hiện hành để giải thích khác biệt nếu có.
- Cẩn thận (M11): test landed Go/Python trên :5433 có thể đổi mật khẩu `landed_ai` → khôi phục từ `LANDED_AI_URL` sau khi chạy.

### 7. Ennam Admin local + LAAM local — tổ chức demo

- Pre-flight (I7): LAAM local đã nối Admin :3200 (đã kiểm 2026-12-11; "Ennam" internal, "Pharmacy T-log Demo Co" là khách hàng → không đổi
  hành vi). Admin cần `DAAB_API_URL`, `DAAB_MCP_URL`, `DAAB_ADMIN_KEY`; LAAM cần `MCP_HOST_ALLOWLIST`, `CONNECTOR_KEY`. Owner đăng nhập Admin khi cần.
- Admin: tạo tổ chức, cấp token/unlimited, gắn dự án DAAB ở §6 (attach existing), mời 3 người dùng (owner / admin / store manager, email mới).
  Sau đó mở lại "Pharmacy T-log Demo Co" để chắc không bị ảnh hưởng.
- LAAM: business project dùng connector slug của connection; tz America/New_York; as-of 2026-12-09 (không chép tz/asOf của prod — I6);
  phạm vi cửa hàng như prod (store manager chỉ 00440).
- Chép cấu hình từ prod (GET, tài khoản Owner tlog) theo bảng I5:
  - org agents + skills + liên kết (`/api/org-items`), personal agents/skills của owner (liên kết agent→skill cá nhân không đọc được: ghi chú, làm tay nếu có);
  - presets + items + assignments (bản publish hiện hành; không chép lịch sử phiên bản);
  - workflows + graph, finding-action, lịch, recipients — **đổi id** agent/skill/workflow/connector slug theo bản local, xoá email thật trong graph;
  - project schedule, finding-actions (rule id pharmacy hợp lệ vì dự án có pharmacy).
  Xuất ra JSON (không bí mật) → script nhập qua API local, chạy lại an toàn.
- Owner đặt ngưỡng RET-VOID-002 cho Store 00440 (tính năng chỉnh ngưỡng) → chạy phân tích → Home → post-void 09/12 → tạo hồ sơ nháp.

### 8. Lên server (sau, cần owner đồng ý)

Phát hành pack 0.7.8 + deploy LAAM/DAAB; lặp §6–7 trên app.laam/app.daab; ghi lên card: môi trường/build, kết quả đối soát (kèm SQL),
lịch sử là dữ liệu tổng hợp, câu hỏi CancelFlag/return không liên kết cho Huy, phần còn thiếu.

## Để lại cho người làm

- Tên tổ chức/dự án demo, mã nhân viên tổng hợp, mã 4 cửa hàng tổng hợp.
- Cách đếm `refund.item_count` không dựa @TypeCode.
- Nguồn phương thức hoàn tiền trong `pharmacy_demo` cho tender hoàn.

## Rủi ro

- Đổi `net_sales` làm đổi mọi báo cáo doanh thu và các test đang pin số cũ; phải rà mọi pin trước khi phát hành.
- Bump 0.7.8 chạm 3 repo (packs, Go pins, LAAM) — lần 0.7.1 từng lỗi vì thiếu pin.
- Crosswalk độc lập không tự nhận bản sửa của `poslog-6.0`; ghi chú đầu file nói rõ phải sửa song song khi cần.
