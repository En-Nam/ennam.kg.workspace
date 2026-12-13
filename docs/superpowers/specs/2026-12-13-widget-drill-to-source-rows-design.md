# Thiết kế: bấm từ widget Home xuống dòng gốc, cho mọi ngành (card #9, mục 6)

Ngày: 2026-12-13. Trạng thái: bản nháp v1 (chờ Opus review và owner duyệt).
Repos: ennam.kg.go (DAAB), LAAM. Nhánh `task/improve_by_feedback_19112026`.

## 1. Mục đích và lý do

Card #9 yêu cầu: "Link each widget to the filtered report and source rows". Hiện chỉ có heatmap → finding, ranking → cửa hàng, và cột Refunds → danh sách giao dịch. Link cuối cùng chỉ chạy cho đúng một chỉ số ghi cứng (`TXN_METRIC = retail.refund_count`). Người dùng thấy một ngày doanh thu tụt nhưng không bấm vào để xem giao dịch được.

Owner yêu cầu (2026-12-13): làm thêm, và **không ghi cứng logic cho một ngành**.

## 2. Mục tiêu / không làm / phản mục tiêu

**Mục tiêu**
- G1. Bấm một kỳ (ngày) trên các widget theo thời gian sẽ mở danh sách dòng gốc của **đúng chỉ số widget đang hiện**, trong đúng kỳ đó và đúng cửa hàng đang chọn. Áp dụng cho: Sales trend, Gross margin trend, Basket (cả hai measure), Refunds and voids (cả hai measure), và chuỗi "Actual" của Actual vs forecast.
- G2. Bấm một nhóm trong Sales by category sẽ mở dòng gốc của nhóm đó trong kỳ Home đang xem.
- G3. Link chỉ hiện khi nguồn dữ liệu báo chỉ số có truy vấn dòng gốc. LAAM không chứa tên chỉ số nào để quyết định việc này.
- G4. Trang danh sách dùng chung cho mọi chỉ số đủ điều kiện. Tiêu đề lấy từ tên chỉ số (dùng chung helper tên của Home/Settings), không ghi cứng "Refund transactions".

- G5 (owner 2026-12-13): **chạy được trên cả hai nguồn T-log (landed, pharmacy demo) và NRF POSLog (retail demo)**. Mọi link mà widget hiện ra trên hai dự án này phải mở được trang có dòng thật, hoặc trang "không có dòng nào trong kỳ" khi kỳ đó thật sự rỗng. Không được ra lỗi. Truy vấn evidence trên nguồn landed (`sourceMode: 'landed'`) phải được kiểm riêng: hiệu năng dưới RLS (memory `landed-rls-blocks-jsonb-expression-index`) và các dim như category có lọc đúng không. Nếu evidence của một chỉ số không chạy được trên landed thì cờ `evidence` của chỉ số đó phải là `false` trên dự án landed, để không hiện link chết (A4). DAAB quyết định cờ này theo từng dự án, không theo pack.

**Không làm**
- Lọc theo khu vực (owner: để sau).
- Link cho Store heatmap, Store ranking, KPI row: giữ như hiện có.
- Labor productivity: không có dữ liệu trên hai demo. Cơ chế vẫn áp dụng nếu pack có truy vấn dòng gốc; không làm UI riêng.
- Export CSV từ trang danh sách.

**Phản mục tiêu** (nếu xảy ra thì coi như thất bại, dù chạy được)
- A1. Có bất kỳ tên chỉ số hay tên ngành nào trong code LAAM dùng để bật hoặc tắt link. Riêng `TXN_METRIC` phải bị xoá khỏi đường quyết định link.
- A2. Người chỉ được xem một số cửa hàng thấy dòng của cửa hàng khác, hoặc thấy `_source_ref`.
- A3. Mất link Refunds hiện có trên retail khi dùng mặc định.
- A4. Link dẫn tới trang lỗi hoặc trang trống chỉ vì chỉ số đó không có truy vấn dòng gốc.

## 3. Các cách đã cân nhắc

| Cách | Nội dung | Đánh đổi |
|---|---|---|
| **(A) DAAB báo cờ `evidence` trong danh mục chỉ số** — chọn | `kg_list_metrics` thêm `evidence: true\|false` cho mỗi chỉ số (DAAB đã có `cat.Evidence[key]`). LAAM đọc cờ này qua provider. | Một thay đổi nhỏ ở Go. LAAM vẫn độc lập với connector (memory `laam-must-stay-connector-agnostic`): connector nào cũng có thể báo cờ này. |
| (B) LAAM tự đọc `<pack>/daab/evidence/*.sql` | Không cần sửa Go. | LAAM bị gắn vào cấu trúc thư mục của DAAB, sai nguyên tắc connector-agnostic. |
| (C) Luôn hiện link, trang tự báo "không có" | Không cần cờ. | Vi phạm A4: người dùng bấm vào thì gặp ngõ cụt. |

Chọn (A).

## 4. Thiết kế

### 4.1 DAAB (ennam.kg.go)
- `CatalogMetric` thêm `Evidence bool \`json:"evidence"\``. Giá trị là `cat.Evidence[k] != nil` **và** metric đang `Enabled` trên dự án đó. Nếu ma trận nguồn (§5) cho thấy evidence của một chỉ số không dùng được trên một loại nguồn (ví dụ landed), thì sửa truy vấn trong pack. Chỉ khi không sửa được mới thêm quy tắc tắt cờ theo loại nguồn, có test riêng.
- Có test: một chỉ số có file evidence trả `true`, một chỉ số không có trả `false`.
- Không đổi `kg_get_evidence`.

### 4.2 LAAM: biết chỉ số nào bấm được
- `MetricCatalogItem` thêm `evidence?: boolean`. Thiếu trường (DAAB cũ) thì coi là `false`.
- `SlotCatalog` / `catalogFor` (T3) mang theo cờ này. Mỗi slot đã resolve có thêm `drill: boolean` = metric khác null, catalog có, và `evidence === true`.
- Khi catalog lỗi hoặc hết thời gian (FALLBACK_CATALOG) thì `drill = false` cho mọi slot. Link không hiện, Home vẫn chạy bình thường.
- Hệ quả của A3: link Refunds trên retail giờ phụ thuộc cờ DAAB. Thứ tự phát hành: DAAB trước LAAM, đúng như đợt deploy thứ Hai.

### 4.3 LAAM: widget
- Một helper chung `drillHref({ project, metric, from, to, store, range, dims? })` dựng URL `/home/transactions`. Helper dùng lại `params.ts` hiện có và module link client-safe (`attention-links.ts`).
- Widget dạng chuỗi thời gian: mỗi kỳ (ngày) có một vùng bấm, kèm `aria-label` "Xem dòng gốc: <tên chỉ số> · <ngày>". Làm cùng cách cột Refunds hiện tại: mỗi cột/điểm là một `<a>` trong SVG, dùng bàn phím được.
  - Widget có hai chuỗi (Refunds A/B, Basket A/B): mỗi chuỗi có link riêng, theo đúng metric của chuỗi đó. Nếu một chuỗi không bấm được thì chỉ chuỗi đó không có link.
  - Actual vs forecast: chỉ các điểm "Actual" là bấm được. Điểm forecast không có dòng gốc.
- Sales by category: mỗi nhóm là một link, thêm `dim=<tên dim nhóm>:<giá trị>`. Tên dim lấy từ `SLOT_SPECS` (dim của slot category đã có sẵn), không ghi cứng "category".
- Kỳ = một ngày theo grain hiện tại của widget. Nếu grain khác ngày (tuần, tháng) thì `from`/`to` lấy đúng khoảng của kỳ đó, giới hạn ≤ 91 ngày như hiện tại.

### 4.4 LAAM: trang `/home/transactions`
- Bỏ `if (q.metric !== TXN_METRIC) notFound()`. Thay bằng: metric phải có trong catalog của dự án, `enabled`, và có `evidence === true`. Không thoả thì 404, giống mọi tham số xấu khác.
- Có thể nhận thêm tham số `dim=<name>:<value>`. Chỉ chấp nhận khi `<name>` nằm trong `dims` của metric đó theo catalog và khác dim cửa hàng (cửa hàng đã có tham số `store` riêng). Giá trị tối đa 128 ký tự. Gửi xuống provider qua `dims` và `dimsFilter`.
- Tiêu đề: "Dòng gốc: <tên chỉ số>" dùng helper tên chung `metric-name.ts`. Có ghi chú kỳ, cửa hàng, nhóm (nếu có). Key i18n mới đủ vi/en/zh. Key "refund" cũ thay bằng key chung.
- Cột: giữ cách hiện tại (`columnLabel` cho cột đã biết, tên gốc cho cột lạ, ẩn cột nội bộ). Truy vấn evidence của mỗi pack trả cột khác nhau, nên bảng không giả định cột cố định.
- Giữ nguyên các lớp bảo vệ:
  - `sanitizeEvidencePage`;
  - người chỉ được xem một số cửa hàng chỉ đọc cửa hàng của mình;
  - 50 dòng mỗi trang, tối đa 91 ngày, mỗi lần gọi có thời gian chờ;
  - mở hoá đơn bằng ReceiptDrawer như hiện tại.
- Quyền xem: giống trang hiện tại. Viewer được xem dòng gốc như hôm nay, không mở thêm quyền mới.
- Nút "← Quay lại" về Home, giữ nguyên `range`, `store`, `heatmap`.

### 4.5 Dữ liệu chỉ số tỉ lệ
Margin %, void rate…: trang hiện đúng những gì truy vấn evidence của pack trả về (thường là các dòng làm nên tử số và mẫu số). LAAM không tự diễn giải. Trang có một dòng ghi chú chung, ví dụ "Các dòng tạo nên con số này theo định nghĩa của gói dữ liệu".

## 5. Kiểm thử
- **Go:** test cờ `evidence` trong `ListMetrics`.
- **LAAM unit:**
  - `drill` của slot đúng với từng trường hợp: có cờ, không cờ, thiếu trường, catalog lỗi, metric null.
  - Mỗi widget chỉ hiện link khi `drill` đúng. Link có đúng metric, kỳ, store và dim.
  - Test đọc source: không file nào trong `src/components/intel/home/dashboard/` và `src/app/(app)/home/transactions/` so sánh với một metric key cụ thể để bật hoặc tắt link.
  - Trang transactions:
    - metric không có evidence → 404;
    - dim không hợp lệ → 404;
    - người bị giới hạn cửa hàng sửa `store` sang cửa hàng khác → vẫn chỉ đọc cửa hàng của mình;
    - tiêu đề lấy từ helper tên.
- **Characterisation:** snapshot step-0 của Home (T5) giữ nguyên truy vấn. Link chỉ thêm `href`, không thêm truy vấn.
- **Ma trận nguồn (G5), kiểm trước khi code:** liệt kê mọi chỉ số mặc định và lựa chọn của từng widget, trên cả dự án NRF POSLog (`bp-aios-poslog-demo-4643`) và T-log (`bp-pharmacy-demo-t-log-9d42`). Gọi `kg_get_evidence` cho một ngày có dữ liệu và ghi lại: số dòng, thời gian chạy, có lỗi không. Chỉ số nào lỗi hoặc chậm quá thời gian chờ thì sửa truy vấn trong pack, hoặc để DAAB báo `evidence=false` cho chỉ số đó trên dự án đó. Ma trận này là đầu vào của plan.
- **E2E (cả hai dự án):**
  - NRF POSLog (retail): bấm một ngày Sales trend, một ngày Refunds, một nhóm Category, xem trang và mở hoá đơn.
  - T-log (pharmacy, landed): bấm Sales trend, Refunds, Category, Basket, Gross margin. Sau đó chọn `rx_revenue` cho Sales trend trong Settings → bấm được.
  - Member bị giới hạn cửa hàng: không thấy cửa hàng khác.

## 6. Để builder tự quyết
- Hình dạng vùng bấm trên biểu đồ đường: điểm, cột trong suốt, hay band theo ngày. Yêu cầu bắt buộc: dùng được bằng bàn phím và có `aria-label`.
- Cách đặt tên i18n key mới.
- Khi khung hiện tại đã có dữ liệu thì chỉ dùng thêm `numerator`/`sample_size`; không cần thêm truy vấn mới.
