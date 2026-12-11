# Demo workspace từ file mock NRF POSLog (Store 00440) — thiết kế

Ngày: 2026-12-11 · Trello card #9, comment của Huy 2026-12-11 05:53

## Mục đích

Huy gửi file mock `poslog_store00440_20261209_batch.xml` (NRF POSLog 6.0, không phải dữ liệu thật). Cần một demo
workspace riêng để chạy Home → báo cáo → lý do giao dịch bất thường → hồ sơ nháp cho manager xem, và đối soát số
liệu với checklist của Huy. Giữ nguyên demo hiện tại ("Pharmacy T-log Demo Co").

Sau này AIOS sẽ gửi đúng định dạng này, nên phần đọc file phải dùng lại được cho mọi cửa hàng/khách hàng.

## Mục tiêu

- DAAB đọc đúng file mock: 8 bản ghi gốc (7 RetailTransaction, 1 ControlTransaction) = 6 sale, 1 return, 1 post-void
  liên kết giao dịch gốc.
- Đối soát: net sales **$400**, thuế **$26**, tổng **$426**; tenders Cash $0, Credit $56.50, Check $106.50,
  Gift Card $156.50, Debit $106.50; split tender ($50 Gift Card + $56.50 Credit) là **một** lần bán; nạp lại cùng file
  không nhân đôi.
- Dữ liệu nạp vào đã bỏ thông tin thẻ, tài khoản ngân hàng, mã xác thực thanh toán, mã nhân viên thật.
- Một tổ chức demo mới trên **local** có cấu hình giống tổ chức tlog trên prod (custom agents, skills, presets,
  workflows, cài đặt dự án phân tích, cài đặt Home), nối vào dự án DAAB mới.

## Không làm

- Không đổi code bộ nạp landed (chỉ thêm crosswalk = dữ liệu cấu hình).
- Không đụng tổ chức demo hiện tại, không nạp vào prod ở giai đoạn này. Lên server là bước sau, khi owner đồng ý.
- Không đọc database prod; không mang theo bí mật (token connector, mật khẩu, billing).
- Không chép hội thoại, hồ sơ, cảnh báo cũ (cảnh báo được sinh lại từ dữ liệu mới).

## Những gì đã kiểm tra (2026-12-11)

Chạy thử crosswalk `retail/daab/crosswalks/poslog-6.0.yaml` (ghi chú đầu file: UNVERIFIED) lên file mock, không ghi DB:

| # | File mock | Crosswalk hiện tại | Hậu quả |
|---|---|---|---|
| 1 | `RetailStoreID` | `BusinessUnit/UnitID` | 8/8 giao dịch bị từ chối (`missing_id_part`) |
| 2 | `TransactionStatus="Finished"` | Totaled/Return/... | 6 sale bị từ chối (`missing_required status`) |
| 3 | Post-void: `ControlTransaction/PostVoid/TransactionLink`, không có `@TypeCode` | `@TypeCode=PostVoid` + `OriginalTransaction` | 1007 không thành void |
| 4 | Return liên kết bằng `TransactionLink` | `OriginalTransaction` | mất liên kết 1006 → 1002 |
| 5 | Return có số tiền âm | giả định dương | net sales sai dấu |
| 6 | `TenderType="CreditDebit"` + `CreditDebit/@CardType` | một TenderType mỗi loại | Credit/Debit gộp chung |
| 7 | Thuế lặp ở dòng `LineItem/Tax` riêng | — | phải lấy một nguồn (Total TransactionTaxAmount) |

Tính tay từ file: 6×$100 − $100 (return) − $100 (post-void 1001) = $400; thuế 6×$6.50 − 2×$6.50 = $26. Khớp Huy.

## Cách đã cân nhắc

- **A. Crosswalk mới trong pack (chọn).** `retail/daab/crosswalks/nrf-poslog-6.0.yaml` kế thừa `poslog-6.0`, chỉ ghi đè
  7 điểm trên. Dùng lại cho mọi feed cùng định dạng; checklist của Huy thành test của pack. Cần pack 0.7.8.
- B. Ghi đè riêng trong dự án demo (Data mapping): nhanh, không phát hành pack, nhưng chỉ dùng được một chỗ và không có test.
- C. Biến đổi XML về dạng crosswalk cũ hiểu: loại vì là xử lý riêng cho một file.

## Thiết kế

### 1. Pack 0.7.8 — crosswalk `nrf-poslog-6.0` (ennam.kg.packs + test Python)

- File crosswalk mới, `extends: poslog-6.0`, ghi đè: khoá cửa hàng `RetailStoreID`; enum status thêm `Finished`;
  post-void dạng `ControlTransaction/PostVoid/TransactionLink` (không cần `@TypeCode`); liên kết return qua
  `TransactionLink`; dấu số tiền return; tender type lấy `CreditDebit/@CardType` khi TenderType là `CreditDebit`;
  thuế lấy từ `Total[@TotalType='TransactionTaxAmount']`.
- Các phần tử nhạy cảm không được map (và không vào bảng unmapped với giá trị).
- Bump version, pin `canonical:` trong mọi crosswalk + pin test Go (theo `pack-version-bump-crosswalk-pin`).
- Test Python dùng file mock **đã làm sạch** (fixture trong packs `_testdata/`): đếm entity, net/thuế/tổng, tender theo
  loại, split tender = 1 sale, post-void liên kết 1001, return liên kết 1002, apply 2 lần cho cùng khoá.

### 2. Script làm sạch POSLog (dùng trước mọi lần upload)

- Xoá: `PrimaryAccountNumber`, `ExpirationDate`, `CardBrand`, `GiftCard/CardNumber`, `Check/{BankID,AccountNumber,CheckNumber}`,
  `Authorization/{AuthorizationCode,ReferenceNumber}`, `@OperatorName`.
- `OperatorID` → mã giả ổn định (cùng mã gốc luôn ra cùng mã giả, để luật vẫn gom theo nhân viên).
- Danh sách phần tử là cấu hình của script, không viết riêng cho file này. Test: không còn phần tử nào trong danh sách; số tiền giữ nguyên.

### 3. DAAB local — dự án "AIOS POSLog Demo (Store 00440)"

- Tạo dự án, bật pack retail, chọn crosswalk `nrf-poslog-6.0`, upload file đã làm sạch, upload lại lần 2 (kiểm tra không nhân đôi).
- Đối soát bằng truy vấn trên landed: net $400, thuế $26, tender theo loại.

### 4. LAAM local — tổ chức demo mới, cấu hình chép từ prod

- **Xuất từ prod**: đăng nhập tài khoản Owner tlog, chỉ gọi GET: custom agents (+skills), skills, presets (+items, versions),
  workflows, cài đặt dự án phân tích (lịch chạy, finding actions), cài đặt Home. Ghi ra một file JSON (không có bí mật).
- **Nhập vào local**: tạo tổ chức mới, 3 người dùng với email mới (owner / admin / store manager như prod), phạm vi cửa hàng
  = 00440, nhập cấu hình từ file JSON, business project nối dự án DAAB ở bước 3.
- Chạy phân tích, đi thử Home → báo cáo → post-void → tạo hồ sơ nháp.

### 4b. Lịch sử tổng hợp cho Store 00440 (owner 2026-12-11: tự sinh, không xin thêm)

- Thêm định dạng đầu ra `nrf` cho `ennam.kg.python/scripts/landed_demo/export_poslog.py` (đúng biến thể của file mock:
  `RetailStoreID`, `TransactionStatus="Finished"`, `TransactionLink`, `ControlTransaction/PostVoid`, `CreditDebit/@CardType`,
  return âm), giữ định dạng cũ là mặc định. Xuất ~2–3 tháng từ DB tổng hợp `pharmacy_demo` cho một cửa hàng, gán mã 00440.
- Ngày 2026-12-09 chỉ chứa file của Huy (đã làm sạch); lịch sử tổng hợp không có ngày đó. Đối soát chỉ chạy trên ngày 09/12.
- Không nhân bản file mock thành nhiều ngày giống nhau (baseline phẳng, không có bất thường).
- Trên card ghi rõ: lịch sử là dữ liệu tổng hợp; chỉ 09/12 là file mock của Huy.

### 5. Lên server (sau, cần owner đồng ý)

Phát hành pack 0.7.8; tạo tổ chức demo trên app.laam.ennam.vn bằng cùng script nhập; upload file đã làm sạch; ghi kết quả
lên card (môi trường/build, đối soát, phần còn thiếu).

## Để lại cho người làm

- Tổ chức khách hàng trên local **cần Ennam Admin local** (owner 2026-12-11): tạo tổ chức qua Admin (entitlement,
  connections DAAB), giống cách prod cấp phát; không seed thẳng vào DB LAAM.
- Nếu lịch sử tổng hợp vẫn không sinh cảnh báo cho một luật cần demo, ghi rõ và đề xuất ngưỡng demo riêng cho dự án
  (không đổi ngưỡng pack).
- Tên mã giả nhân viên, tên tổ chức/dự án demo.

## Rủi ro

- Crosswalk `poslog-6.0` đang dùng cho demo hiện tại: crosswalk mới phải là file riêng, không sửa `poslog-6.0`.
- Pack bump kéo theo pin ở nhiều repo (lần 0.7.1 từng lỗi trên prod vì thiếu pin).
