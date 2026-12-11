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

## Bổ sung sau review 2 (2026-12-11) — ưu tiên hơn các phần trên nếu mâu thuẫn

Nguồn: `.superpowers/sdd/2026-12-11-specs-review-2.md` (S2-I1..I5, S2-M1..M10, X1). Quyết định owner: `mem:decisions/nrf-poslog-demo-and-rule-thresholds`
mục "Second review round".

### Phạm vi đổi net sales (S2-I1, S2-I2 — quyết định 4, 5, 6)
- **Một bộ chỉ số gốc dùng chung** cho mọi chỉ số doanh thu: dòng bán, giảm giá, dòng trả hàng (`is_return`), giao dịch bị post-void,
  cùng một bộ lọc quần thể (completed, không training, không cancelled, không bị post-void).
- `retail.net_sales` v4 = bán − giảm giá − trả hàng, trên dữ liệu chuẩn hoá (số dương), trừ **dòng `is_return`** chứ không dựa
  `transaction_type = 'return'` (để return không liên kết vẫn bị trừ). Đổi hàng = trả + bán mới (dòng trả của exchange bị trừ).
  Kèm evidence `retail/daab/evidence/net_sales.sql` liệt kê cả dòng trả bị trừ.
- `retail.avg_ticket` = `retail.net_sales` v4 ÷ số giao dịch bán completed (không tính giao dịch chỉ có trả hàng, không tính bị post-void).
- Bộ AIOS Sales Capture **giữ nguyên giá trị** (`sc_net_sales_tlog`, `sc_tax`, `sr_*` và bản `rx_sc_*`) để còn khớp báo cáo AIOS; viết lại
  để dùng cùng bộ lọc quần thể ở trên. Test đồng nhất: `sc_net_sales_tlog − sr_value(refund) = retail.net_sales` trên cùng dữ liệu
  (mock 09/12: 500 − 100 = 400). Mục §3 cũ "sc_net_sales_tlog, sc_tax theo cùng quy ước" **bỏ**.
- Thuật ngữ Chat: `net_sales` (retail) và bản pharmacy (`pharmacy/daab/semantics.yaml`, đang trỏ `sc_net_sales_tlog`) đều trỏ định nghĩa v4;
  các thuật ngữ `rx_revenue`/`front_store_revenue` theo cùng quy ước. `TestSemanticsMatchMetrics` đổi đồng bộ.
- Ảnh hưởng xuôi dòng (ghi CHANGELOG): forecast (`forecasts.yaml`), scenario (`scenarios.yaml`), `severity_by_impact.sales_metric`
  (`scoring.yaml`), RET-SALES-001 so với `target_net_sales` (mục tiêu đặt theo định nghĩa cũ — giữ nguyên, ghi chú), companion của RET-MARGIN-002.
- Pin cần sửa (thay câu "879898e" — đó là README): Go `filedata/golden_070_return_test.go` (`TestLegacyMetricsIgnoreReturnTransactions`
  viết lại theo luật mới: return và dòng trả của exchange **làm giảm** net sales), `filedata/parity_sc_070_test.go`
  (`TestSalesCaptureGolden`, `TestRxSplitRollup`, `TestSummaryReconciles`, `TestRxMetricsMirrorRetail`), `filedata/golden_070_rx_sc_return_test.go`,
  `landedsource/mockpos_fit_integration_test.go`, `service/semantics_integration_test.go`; README QA (`scripts/landed/qa/README.md`) → $135.

### Dấu tổng tiền của return (S2-I3)
- Block `sale_return` riêng (`where: _has_return`) dùng `neg()` cho `net_amount`, `tax_amount`, `total_due`; block `sale` loại return.
  Mọi dữ liệu canonical của return là **số dương**, như các feed khác.

### Liên kết giao dịch gốc (S2-I5)
- `void.sale_id`, `sale_line.orig_sale_ref`, `refund.original_sale_id`: liệt kê **4 đường dẫn theo thứ tự khoá**:
  `…/p:TransactionLink/p:RetailStoreID`, `…/p:WorkstationID`, `…/p:BusinessDayDate`, `…/p:SequenceNumber` (con của TransactionLink
  xếp Sequence trước Date; `*` chỉ lấy phần tử đầu). Test: void.sale_id = sale_id của 1001; refund.original_sale_id = sale_id của 1002.

### Dữ liệu danh mục (S2-I4)
- Bước mới trong §6: upload đầy đủ danh mục cửa hàng (5 cửa hàng, tên, `America/New_York`), sản phẩm (gồm SKU 123456789 với ngành hàng),
  nhân viên (gồm nhân viên được ánh xạ). Sinh từ danh mục `pharmacy_demo` với cùng bảng đổi mã. Kiểm: bằng chứng 09/12 hiện tên, không hiện mã.

### `neg()` (S2-M1)
- Dạng cho phép: `neg(<path>)` và `neg(sum(<path>))` (đúng một mức lồng); không trộn trong tổng nhiều vế; bị từ chối ở id/ref/khoá/ngày/group_key;
  đường dẫn chữ được ép kiểu số trước; coverage của unmapped coi `neg(p)` như `p`.
- File: Python `paths.py`, `crosswalk.py`; Go `internal/intel/crosswalk_paths.go` (`formFuncRe`, `CheckFormPath`), `crosswalk_validate.go`,
  `internal/landedapi/matchpaths.go`; corpus dùng chung `ennam.kg.packs/_testdata/crosswalk_paths.json`, `crosswalk_coverage.json`.

### Khác (S2-M2..M10)
- M2: crosswalk retail không có `sale_line.is_rx` → chỉ số `rx_*` trống trên demo; ghi trên card.
- M3: `_ignored` gồm cả `p:Sale/p:Tax/*`, `p:Return/p:Tax/*` (và thuộc tính) ngoài `LineItem/Tax`.
- M4: offset giờ lấy từ `zoneinfo` America/New_York (EDT −04:00 đến 2026-11-01), không cố định −05:00.
- M5: bảng ánh xạ nhân viên là chính (3830 → nhân viên tổng hợp có lịch sử); HMAC chỉ cho id chưa có trong bảng.
- M6: recipients của workflow thay bằng 3 người dùng demo; bảng đổi id gồm cả user id (preset assignments, scopes).
- M7: ngưỡng demo: RET-VOID-002, cửa hàng 00440, `min_count = 1`, `min_amount` giữ mặc định → finding value 106.50, sample 1.
- M8: SQL đối soát viết đầy đủ trong kế hoạch: loại post-void qua `void.sale_id`, bỏ tender của giao dịch bị post-void, giữ dấu tender hoàn,
  nhóm theo loại (Credit/Debit tách theo `@CardType`).
- M9: deploy gồm cả worker Python (`deploy-dev-worker`), vì `neg()` chạy ở worker.
- M10: `--relabel-store` nhận bảng nguồn→đích cho 5 cửa hàng (vd `PH-001=00440`), áp vào header, mọi tham chiếu và `_day_key`.

### Thứ tự phát hành (X1) — chung với thiết kế chỉnh ngưỡng
1. Deploy Go (DAAB), worker Python, LAAM (hỗ trợ `params` + `neg()`, vẫn nạp 0.7.7). 2. Kiểm 0.7.7 vẫn chạy. 3. Tag v0.7.8, cài vào LAAM.

## Bổ sung sau re-review 3 (2026-12-11) — ưu tiên hơn mọi phần trên

Nguồn: mục "Re-review 3" trong `.superpowers/sdd/2026-12-11-specs-review-2.md` (N1–N5).

- **N1 — block con của return.** Các block con đang nằm dưới `sale` (dòng bán/trả, refund, tender, adjustment, ...) được khai báo **cả dưới
  `sale_return`**, vì bộ nạp bỏ con của dòng cha bị loại. Test đếm: sale 7, sale_line 7, tender 8, refund 1, void 1 (tender −106.50 của 1006 còn).
- **N2 — chỉ return thuần vào `sale_return`.** Điều kiện: có dòng Return **và không có** dòng Sale. `transaction_type: "=return"` trong block đó.
  Giao dịch đổi hàng (có cả Sale và Return) ở lại block `sale`, tổng giữ nguyên dấu của file; dòng Return của nó dùng `neg()` ở cấp dòng như mọi dòng trả.
  Dòng §2 cũ "`transaction_type` từ `@TypeCode` rồi `TransactionLink/@ReasonCode`" **bị thay** bởi quy tắc này (N5). Kế hoạch phải kiểm
  `pharmacy_demo` có giao dịch đổi hàng không; dialect nrf xuất đổi hàng nếu có, và test có một fixture đổi hàng nhỏ.
- **N3 — thuốc kê đơn (regulated/Rx).**
  - `retail.net_sales` v4 **giữ** việc không tính dòng sản phẩm regulated (quy tắc "không tính trùng" của pack mở rộng, spec §6.2).
  - Thêm `retail.net_sales_total` = cùng công thức v4 trên **mọi dòng** (Rx gồm). Thuật ngữ Chat `net_sales` của pharmacy trỏ vào chỉ số này
    (giữ quyết định 2026-11-15 "Rx included", nay là sau trả hàng); thuật ngữ retail vẫn trỏ `retail.net_sales` (trên dữ liệu không có regulated, hai số bằng nhau).
    `TestSemanticsMatchMetrics` dùng cặp này.
  - Test đồng nhất: `sc_net_sales_tlog − sr_value(refund) = retail.net_sales_total`, chạy trên dữ liệu có cả dòng regulated; trên mock 09/12
    (không có regulated) thêm `= retail.net_sales = 400`.
- **N4 — thuế.** `sc_tax` giữ nguyên nên Home/Chat hiện thuế $32.50 cho 09/12 (chỉ tính giao dịch bán). $26 và $426 của Huy đến từ **SQL đối soát**
  (bán − trả − post-void); ghi rõ trên card để người xem không thắc mắc.

## Bổ sung sau re-review 4 (2026-12-11)

- **`rx_revenue`:** thêm chỉ số `pharmacy.rx_net_sales_total` (cùng công thức v4: dòng Rx bán − dòng Rx trả, giao dịch completed, không post-void);
  thuật ngữ `rx_revenue` trỏ vào chỉ số này. Giữ đẳng thức của pack: `net_sales` = `rx_revenue` + `front_store_revenue`. `TestSemanticsMatchMetrics`
  dùng cặp mới; `pharmacy.rx_sc_net_sales_tlog` giữ nguyên cho báo cáo AIOS.
- **Golden test** cho `retail.net_sales_total` và `pharmacy.rx_net_sales_total` (để `TestGoldensCoverEverySalesMetric` qua).
- **Đổi hàng trong file NRF** nạp với `transaction_type = sale` (file không có mã loại giao dịch): chấp nhận, vì mọi chỉ số v4 trừ theo dòng `is_return`
  nên kết quả như nhau. Ghi trong crosswalk.
- **Điều kiện của fixture test đồng nhất** (`sc_net_sales_tlog − sr_value(refund) = net_sales_total`): mỗi refund bằng đúng giá trị net của các dòng trả
  (không giảm giá dòng, không dòng trả bị huỷ), không giao dịch trả nào bị post-void. Ghi ở đầu test.
