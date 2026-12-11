# Owner/Admin chỉnh ngưỡng cảnh báo — thiết kế

Ngày: 2026-12-11 · Quyết định owner: `mem:decisions/nrf-poslog-demo-and-rule-thresholds` (cách B, vị trí trang)

## Mục đích

Ngưỡng của luật trong pack đa số là "Demo default — pending customer confirmation" (`threshold_status: provisional`).
Khách hàng cần tự đặt ngưỡng của mình mà không phải nhờ dev chạy SQL. Ví dụ trực tiếp: demo NRF POSLog cần
RET-VOID-002 báo ở Store 00440 ngày 2026-12-09 (1 lần huỷ, $106.50) trong khi mặc định là `sample_size >= 2 or value >= 200`.

## Hiện trạng (đã kiểm tra trong code)

- Bộ máy đã có ngưỡng riêng: bảng `rule_override` (projectId, targetKey, scope {location_id?, category?}, value, updatedBy,
  updatedAt), thứ tự ưu tiên customer → location → category → pack (`src/lib/intel/overrides.ts`, `resolveRule`, dùng trong
  `src/lib/intel/engine/rules.ts`). `value` cho phép `condition`, `severity`, `min_sample`, `cooldown_days`, `disabled_reason`,
  `threshold_status`, `threshold_note`. Đặt ngưỡng → finding thành `confirmed`.
- Không có route, UI hay script nào ghi `rule_override`. `audit_log` không có cột chi tiết (không lưu được giá trị cũ/mới).
- Finding lưu `thresholdStatus`, `thresholdNote`, không lưu giá trị ngưỡng đã dùng.
- Pack: 17 luật retail + 2 luật pharmacy có `condition` là biểu thức chữ.

## Mục tiêu

- Owner/Admin của tổ chức chỉnh **con số** ngưỡng của từng luật, cho cả dự án hoặc riêng một cửa hàng.
- Không gõ được biểu thức sai: người dùng chỉ nhập số trong giới hạn pack cho phép.
- Biết ai đổi gì, lúc nào, giá trị cũ → mới; khôi phục mặc định được.
- Mỗi cảnh báo ghi lại ngưỡng đã dùng, để cảnh báo/hồ sơ/PDF truy được vì sao nó báo.

## Không làm

- Không cho sửa logic của luật (biểu thức, chỉ số, cách so sánh) — chỉ con số.
- Không chỉnh theo ngành hàng (category) trong UI lần này (bộ máy hỗ trợ, để sau).
- Không chỉnh trọng số ưu tiên, kịch bản, health score.
- Không tự chạy lại phân tích khi lưu (người dùng bấm "Run it now" ở Daily check nếu muốn thấy ngay).

## Cách đã cân nhắc

- A. Ô nhập biểu thức (`condition`): nhanh, chỉ đổi LAAM; nhưng quản lý cửa hàng không hiểu cú pháp, dễ đặt sai. Loại.
- **B. Tham số có tên trong pack (chọn).** Pack khai báo `params` cho mỗi luật; `condition` (và severity tiers nếu cần) dùng
  tên tham số; UI hiện ô số theo tham số. Đổi pack + LAAM.

## Thiết kế

### 1. Pack (ennam.kg.packs, cùng đợt 0.7.8 với crosswalk NRF)

```yaml
- rule_id: RET-VOID-002
  params:
    min_count:  { default: 2,   min: 1, max: 50,     unit: count,    label: { en: "Post-voids in a day", vi: "Số lần huỷ trong ngày" } }
    min_amount: { default: 200, min: 0, max: 100000, unit: currency, label: { en: "Voided amount in a day", vi: "Tổng tiền huỷ trong ngày" } }
  condition: "sample_size >= min_count or value >= min_amount"
```
- Mọi luật có `condition` là hằng số được chuyển sang `params` + tên tham số, **kết quả mặc định không đổi** (test so sánh
  trước/sau trên dữ liệu demo). Luật không có số nào để chỉnh thì không có `params` (UI hiện chỉ đọc).
- Nhãn tham số có vi/en (zh nếu pack có); `unit` ∈ count | currency | percent | days.
- Bộ đọc pack (LAAM `pack/schema.ts`) kiểm: tên tham số là identifier, không trùng biến hệ thống (`value`, `sample_size`, ...),
  default nằm trong [min, max], mọi tên dùng trong `condition`/`severity` đã khai báo. Guard trong `packs-content.test.ts`.

### 2. Bộ máy (LAAM)

- `ruleOverrideValue` thêm `params: Record<string, number>`; khi resolve, kiểm từng giá trị theo min/max của pack (sai → `OverrideError`
  như hiện tại, luật bỏ qua với ghi chú, không crash lượt chạy). Đặt `params` = đặt ngưỡng → `confirmed`.
- Khi đánh giá: biến của biểu thức = biến hệ thống + params hiệu lực (override, không thì default).
- Finding thêm cột `thresholdParams jsonb` (migration): params hiệu lực + nguồn (`pack` | `customer` | `location`).
  Trang cảnh báo và dòng "Phát hiện bởi" của hồ sơ/PDF hiện các số này.

### 3. API (LAAM)

- `GET /api/intel/admin/projects/[id]/thresholds?location=<id>`: danh sách luật có params, giá trị pack, giá trị hiệu lực ở phạm vi
  đó và nguồn; lịch sử 50 thay đổi gần nhất.
- `PUT .../thresholds` body `{ ruleId, location?: string, params: {..} }`; `DELETE .../thresholds?ruleId=&location=` = khôi phục mặc định.
- Chỉ owner/admin của tổ chức sở hữu dự án (cùng gate với các route `intel/admin/projects/[id]/*`). `location` phải thuộc dự án.
  Thêm vào `route-inventory.ts` + case cách ly 2 tổ chức.
- Bảng mới `rule_override_history` (projectId, targetKey, scopeKey, old jsonb, new jsonb, userId, at) ghi trong cùng giao dịch.
  `audit_log` thêm action `intel.threshold.update` / `intel.threshold.reset`.

### 4. UI (LAAM)

- Settings → Business projects → [dự án], khung **"Ngưỡng cảnh báo"** đặt ngay sau **Daily check** (`ScheduleSection`).
- Chọn phạm vi: "Tất cả cửa hàng" hoặc một cửa hàng của dự án. Mỗi luật: tên (theo ngôn ngữ), nhãn "Mặc định · tạm" / "Đã chỉnh
  (toàn dự án | cửa hàng X)", các ô số theo params với đơn vị, nút "Khôi phục mặc định", "Lưu". Ghi chú: "Áp dụng từ lần phân tích kế tiếp".
- "Lịch sử thay đổi" thu gọn: ai, lúc nào, luật, phạm vi, cũ → mới.
- Trang chi tiết cảnh báo: owner/admin thấy "Ngưỡng: … · Chỉnh" mở khung trên tại đúng luật (anchor). Người khác chỉ thấy ngưỡng.
- i18n vi/en/zh đầy đủ.

## Để lại cho người làm

- Giới hạn min/max cụ thể từng tham số (đề xuất theo phân bố dữ liệu demo, ghi lý do trong pack).
- Có chuyển cả severity tiers sang params ở đợt này không: chỉ khi tier dùng hằng số trùng nghĩa với ngưỡng báo; còn lại để sau.

## Rủi ro

- Đổi biểu thức của 19 luật: phải chứng minh kết quả mặc định giống hệt (test trên dữ liệu demo hiện có).
- Pack 0.7.8 đi cùng crosswalk NRF và `net_sales` mới: một lần bump, đủ pin.
- Hạ ngưỡng quá thấp gây nhiều cảnh báo: giới hạn min trong pack + nhãn "Đã chỉnh" để dễ nhận ra.

## Bổ sung sau review 2 (2026-12-11) — ưu tiên hơn các phần trên nếu mâu thuẫn

Nguồn: `.superpowers/sdd/2026-12-11-specs-review-2.md` (S1-I1..I3, S1-M1..M10, X1–X2). Quyết định owner (sau khi nghiên cứu best practice):
`mem:decisions/nrf-poslog-demo-and-rule-thresholds` mục "Second review round".

### Thứ tự ưu tiên (S1-I1) — mức cụ thể hơn thắng, tra từng tham số
- Thứ tự: **cửa hàng → toàn dự án → pack**. Mỗi tham số tra riêng: cửa hàng không đặt thì lấy của dự án, rồi pack. Đảo ngược thứ tự
  "customer → location → category" của plan 2026-10-02 (chưa có dòng override nào ở đâu, đổi an toàn). Danh sách mức khai báo **một chỗ**
  (sau này: cửa hàng+ngành hàng → cửa hàng → ngành hàng → dự án → pack). Cập nhật comment đầu `overrides.ts` và test precedence cũ.
- Trường không phải params (`condition`, `cooldown_days`, `disabled_reason`, ...) theo cùng thứ tự, từng trường.
- Nếu ở một mức có `condition` tự viết (không qua params) thì condition đó thắng params ở mức đó; UI hiện luật là "biểu thức riêng (chỉ đọc)".
- GET trả nguồn của **từng giá trị**; UI hiện "2 · từ toàn dự án".
- Test: giá trị cửa hàng thắng khi có giá trị dự án; tham số thiếu ở cửa hàng lùi về dự án rồi pack.

### Params dùng chung (S1-I2, S1-M9, S1-M10)
- Params dùng được ở `condition`, các mức `severity`, `impact`, `driver.expr` và `min_sample` (min_sample nhận số hoặc tên param). Không dùng
  trong `count_days` (biến ngày riêng; hiện không luật nào dùng) — ghi rõ.
- Mức severity có hằng số **trùng** hằng số ngưỡng báo dùng **cùng tên param** (5 luật: RET-SALES-001, RET-MARGIN-001, RET-VENDOR-001,
  RET-INV-003, PH-MARGIN-001); các mức khác là param riêng. Kiểm thứ tự các mức khi lưu. Guard trong `packs-content.test.ts`: sau khi
  chuyển, không mức nào còn lặp lại literal của ngưỡng báo.
- Luật "cứ xảy ra là báo" (RET-REF-004, RET-X-REPRINT-001: `value >= 1`) có param `min_count` mặc định 1. `min_sample` mang nghĩa ngưỡng
  (vd RET-VOID-001: 50 giao dịch tối thiểu) được khai báo param khi pack muốn mở.
- Param giữ **đơn vị** của hằng số nó thay (vd `2.5 * compare_value` → `peer_multiple * compare_value`, mặc định 2.5; không đổi thành %).

### Chứng minh mặc định không đổi (S1-M2, X2)
- So sánh **ở mức biểu thức**, không chạy trên dữ liệu demo (cùng đợt 0.7.8 đổi `net_sales`, làm RET-SALES-001 đổi vì lý do khác):
  với mỗi luật, biểu thức cũ (chuỗi literal) và biểu thức mới với params mặc định cho cùng kết quả trên lưới giá trị gồm mọi biên (bằng, ±1e-9),
  cho `condition`, từng mức severity, `impact`, `driver.expr`. Cập nhật các pin chuỗi điều kiện trong `packs-content.test.ts`
  (bảng `PROVISIONAL`, test "thresholds are copied from the request") thành biểu thức + params mặc định (S1-M5).
- Không bump `version` của luật khi chỉ đổi chữ mà kết quả không đổi (S1-M8).

### Tên param (S1-M3)
- Từ chối: biến hệ thống (`value`, `sample_size`, `numerator`, `denominator`, `compare_value`, `days_hit` — kể cả với `compare: none`),
  từ khoá `and or not true false`, tên hàm `abs min max`.

### Bộ máy (S1-M4, S1-M6, S1-M7)
- Thêm tên params vào tập biến hợp lệ ở **cả** `loader.ts` (kiểm khi nạp pack) và `resolveRule`. Override có `params` → `setsThreshold` → finding `confirmed`.
- PUT **gộp** vào `value` của dòng sẵn có, giữ các khoá nó không quản (`condition`, `cooldown_days`, `disabled_reason`).
- Param đã lưu nhưng không còn hợp lệ sau khi pack đổi (đổi tên, ngoài min/max mới): **lùi về mặc định của pack** cho riêng param đó, ghi
  run note, UI cảnh báo — không bỏ qua cả luật.
- Override đổi tên luật (`overrides:` của pack con) làm dòng cũ thành `unknownOverrideTargets`: ghi chú trong pack guide.
- `severityReason` thay tên param bằng số thực dùng.

### Hồ sơ giữ ngưỡng đã dùng (S1-I3)
- Thêm `thresholdParams jsonb` vào **cả** `finding` và `incident_case` (cùng migration). `createCase` chép từ finding cạnh `ruleVersion`.
  PDF/xuất đọc từ hồ sơ, trang cảnh báo đọc từ finding. Gồm params hiệu lực + nguồn từng giá trị.

### Danh sách cửa hàng (S1-M1)
- `location` hợp lệ = mã cửa hàng từ `sourceStoreCodes` (`lib/intel/admin/source-stores.ts`, như ô chọn cửa hàng sẵn có). Khi nguồn quá
  thời gian: chỉ nhận cửa hàng đã thấy trong findings và scopes.

### Thứ tự phát hành (X1)
1. Deploy DAAB (Go), worker Python và LAAM có hỗ trợ params nhưng **vẫn nạp được 0.7.7** (không có `params`).
2. Kiểm 0.7.7 vẫn chạy (test: LAAM mới nạp 0.7.7 không đổi kết quả).
3. Tag v0.7.8 → cài vào LAAM. (LAAM cũ gặp `params` sẽ lỗi mọi lượt chạy; DAAB cũ từ chối cả bản 0.7.8; bản đã phát hành không dùng lại được.)

## Bổ sung sau re-review 3 (2026-12-11)

- `min_sample` nhận **số hoặc tên param**: kiểu hợp (union) ở `ruleSchema` (`pack/schema.ts`) và `ruleOverrideValue` (`overrides.ts`); phép so ở
  `engine/rules.ts` đọc giá trị đã resolve.
- Kiểm thứ tự các mức severity theo **chiều của phép so**: luật dùng `<=`/`<` (giá trị càng thấp càng nặng) thì ngưỡng giảm dần theo mức;
  luật dùng `>=`/`>` thì tăng dần. Chiều suy ra từ biểu thức của từng mức trong pack (không khai báo tay); không suy ra được thì không cho chỉnh mức đó.
