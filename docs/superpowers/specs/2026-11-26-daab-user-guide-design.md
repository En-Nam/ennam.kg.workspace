# Thiết kế: User guide cho DAAB (tab riêng trong /guide)

Ngày: 2026-11-26. Nhánh: `task/improve_by_feedback_19112026` (LAAM). Tiếp nối `2026-11-25-user-guide-refresh-design.md`.

## Vì sao
- DAAB đã có giao diện Sáng / Tối và kiểu LAAM (đã lên prod ngày 2026-11-26), nhưng chưa có hướng dẫn.
- Người dùng không rành kỹ thuật cần làm theo được: đưa dữ liệu POS vào, kết nối database, xem dữ liệu đã đủ chưa.

## Yêu cầu của chủ dự án (2026-11-26)
- Trang `/guide` có 2 tab: **LAAM** (nội dung hiện tại) và **DAAB** (mới).
- Ở Portal, mỗi card (LAAM, DAAB) có link tới hướng dẫn của riêng nó.
- Viết dễ hiểu, dễ đọc, người không rành kỹ thuật cũng làm theo được.
- Ảnh chụp ở chế độ Sáng.

## Quyết định (mình chọn, chủ dự án có thể sửa)
1. **Cách chuyển tab:**
   - `/guide?tab=daab` mở tab DAAB; không có tham số thì mở LAAM.
   - Link `#daab-…` cũng mở tab DAAB.
   - Id các mục DAAB đều bắt đầu bằng `daab-` để không trùng neo với LAAM (`chat`, `welcome`…).
2. **Ai thấy tab DAAB:**
   - Chỉ người có tài khoản DAAB liên kết (cùng điều kiện `hasDaabLink` mà Portal dùng để hiện card DAAB).
   - Người khác chỉ thấy hướng dẫn LAAM như hôm nay.
3. **Portal:**
   - Dưới nút "Open LAAM" / "Open DAAB" có link nhỏ "User guide", trỏ tới `/guide?tab=laam` hoặc `/guide?tab=daab`.
   - Bỏ dòng "New here? Read the user guide" chung ở cuối trang, vì mỗi card đã có link riêng.
   - Chữ mới có đủ vi / en / zh.
4. **Phạm vi:**
   - Chỉ những gì khách hàng thấy. Tài khoản Owner của org khách là người có DAAB. Trên local, Admin và Store manager không có DAAB.
   - Các màn hình nội bộ (Usage, Template library, API keys, AI providers, Settings) không đưa vào.
5. **Ngôn ngữ và ảnh:**
   - Chỉ tiếng Anh, giống phần LAAM.
   - Ảnh chụp từ local (`:3500` bản afbe44c, giống prod) bằng tài khoản Owner T-log, chế độ Sáng, rộng 1280, định dạng webp.
   - Che thông tin kết nối database (host, user) nếu hiện trên ảnh.
6. **Code:**
   - Nội dung DAAB nằm ở file riêng `src/lib/guide/daab-content.ts`, vì `content.ts` đã hơn 1.200 dòng.
   - Ảnh đặt tên phẳng `public/guide/daab-*.webp`.
   - Test kiểm cho từng tab: ảnh tồn tại, đúng kích thước, không ảnh thừa, mục nào cũng nằm trong đúng một chương.
7. **Phần LAAM:** chỉ sửa câu "A guide to DAAB will follow" ở mục Welcome.

## Dàn ý tab DAAB (sắp theo việc cần làm, không theo menu)
1. **Getting started**
   - DAAB là gì.
   - Mở DAAB từ Portal.
   - Đi quanh màn hình: menu, chọn project, Sáng / Tối, thanh AIO ở cuối trang.
   - Projects.
2. **Bring your data in**
   - POS data: hệ thống POS, thêm hệ thống POS, tải file, tải danh sách.
   - Kết nối database (PostgreSQL / SQL Server / MySQL / MariaDB).
   - Industry templates.
   - Data mapping.
   - Refresh numbers.
3. **Check and explore**
   - Schema graph và Generate KG.
   - Graph.
   - Chat trong DAAB.
   - Activity.
   - Knowledge sources (tài liệu).
4. **Team**
   - Thành viên của project.
   - Users: cho thành viên LAAM vào DAAB, hoặc tạo tài khoản chỉ dùng DAAB.
   - Sync portal.
5. **Help:** câu hỏi thường gặp.

## Kiểm tra
- `vitest` cho `content.test.ts`, `npm run build` của LAAM.
- Xem trên trình duyệt: 2 tab, link sâu (`?tab=daab`, `#daab-…`), màn hình 390px, Portal có 2 link.
- Không deploy cho tới khi chủ dự án đồng ý.
