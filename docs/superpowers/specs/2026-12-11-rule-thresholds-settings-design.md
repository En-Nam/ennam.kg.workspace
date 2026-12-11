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
