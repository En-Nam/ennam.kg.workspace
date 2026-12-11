# Chuyển file của DAAB và LAAM sang bucket S3 private có sẵn (Option A)

*Ngày 11/12/2026. Áp dụng cho môi trường đang chạy (app.laam.ennam.vn).*

## 1. Vì sao phải làm

DAAB và LAAM đang lưu file trong bucket **public** `devshared-ap-southeast-1-public-storage`. Ai có đường link là tải được file, không cần đăng nhập. Đã thử thật: file đính kèm chat và PDF hồ sơ vụ việc đều tải được khi chưa đăng nhập.

Trong bucket có:
- DAAB: file khách hàng upload (T-log XML, CSV) ở `media/daab/`;
- LAAM: avatar, logo tổ chức, file đính kèm chat ở `media/laam/`, PDF hồ sơ vụ việc ở `private/laam/`;
- LAAM: video và ảnh bằng chứng, hiện lấy từ bucket public của Salonbookly (`salonbookly-us-east-2-public-storage/laam-demo`).

Cả DAAB và LAAM đều đọc và ghi file qua AWS SDK, **không cần bucket public**.

Cách làm (Option A, theo khuyến nghị của DevOps): dùng bucket DEV private có sẵn **`devshared-ap-southeast-1-am-agents-private`** (ap-southeast-1, Singapore; Terraform `organizations/dev-shared/am-agents-s3.tf`). Cùng region với server nên không có độ trễ và phí truyền dữ liệu giữa hai region; cùng môi trường DEV nên không đụng dữ liệu PROD. Không tạo bucket mới. Mỗi app chỉ được quyền trong thư mục của mình.

**Không khoá (không đổi) bucket public hiện tại.** Bucket này dùng chung, app khác có thể đang cần nó.

## 2. Thay đổi trong file env (đã sửa sẵn)

| File | Biến | Giá trị cũ | Giá trị mới |
|---|---|---|---|
| `laam-app.env` | `LAAM_S3_BUCKET` | `devshared-ap-southeast-1-public-storage` | `devshared-ap-southeast-1-am-agents-private` |
| `laam-app.env` | `LAAM_S3_REGION` | `ap-southeast-1` | `ap-southeast-1` (giữ nguyên) |
| `laam-app.env` | `CASE_EXPORTS_S3_PREFIX` | (chưa có) | `private/laam/case-exports` |
| `laam-app.env` | `INTEL_MEDIA_S3_PREFIX` | (chưa có) | `media/laam/intel-media` |
| `kg-server.env` | `AWS_STORAGE_BUCKET_NAME` | `devshared-ap-southeast-1-public-storage` | `devshared-ap-southeast-1-am-agents-private` |
| `kg-server.env` | `AWS_S3_REGION_NAME` | `ap-southeast-1` | `ap-southeast-1` (giữ nguyên) |

Tên các thư mục giữ nguyên (`media/daab/`, `media/laam/`, `private/laam/`), nên việc copy là copy 1:1. Trước khi copy, kiểm tra trong bucket `devshared-ap-southeast-1-am-agents-private` **chưa có** các thư mục này của app khác.

`INTEL_MEDIA_BASE_URL` trong `laam-app.env` **tạm giữ** cho tới khi xong bước 6, rồi xoá ở bước 8.

## 3. Các bước làm (theo đúng thứ tự)

### Bước 1. Kiểm tra bucket chặn public
Trong S3 console, mở `devshared-ap-southeast-1-am-agents-private` → tab **Permissions**:
- **Block public access**: cả 4 mục phải **On**.
- **Bucket policy**: không có dòng nào cho `"Principal": "*"` quyền `s3:GetObject`.

Chỉ xem, **không đổi** cấu hình bucket (bucket dùng chung).

### Bước 2. Cấp quyền IAM

Hiện DAAB và LAAM (và cả máy dev) dùng **chung một access key**. Nên làm như sau:
- Tạo **2 IAM user (hoặc 2 role cho ECS task)** riêng cho DAAB và LAAM, mỗi bên một access key mới.
- Gắn policy dưới đây. Mỗi app chỉ được đụng **thư mục của mình** trong bucket dùng chung.

**LAAM** (giống danh sách trong `LAAM/docs/DEPLOYMENT.md`, mục S3):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": [
        "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/laam/avatars/*",
        "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/laam/org-logos/*",
        "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/private/laam/case-exports/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/laam/chat/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/laam/intel-media/*"]
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private",
      "Condition": { "StringLike": { "s3:prefix": [
        "media/laam/avatars/*", "media/laam/org-logos/*", "media/laam/chat/*",
        "media/laam/intel-media/*", "private/laam/case-exports/*"
      ] } }
    }
  ]
}
```

**DAAB:**
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/daab/*"]
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private",
      "Condition": { "StringLike": { "s3:prefix": ["media/daab/*"] } }
    }
  ]
}
```

`s3:ListBucket` (chỉ trong thư mục của app) để khi file không tồn tại, S3 trả "không tìm thấy" (404) thay vì "AccessDenied". Kiểm tra nhanh sau khi gắn policy: `aws s3api head-object --bucket devshared-ap-southeast-1-am-agents-private --key media/laam/chat/khong-ton-tai` bằng key của app phải trả **404**. Nếu vẫn ra 403 thì app vẫn chạy bình thường, chỉ khác là file bị thiếu sẽ hiện "Media unavailable" thay vì "không tìm thấy". Có bỏ điều kiện `s3:prefix` hay không là do owner quyết (bỏ thì app liệt kê được tên file của app khác trong bucket chung, nhưng vẫn không đọc được nội dung).

Môi trường hiện tại dùng **access key trong file env** (chưa dùng role của ECS task). Nếu chuyển sang role của ECS task thì gắn policy vào role và **xoá** hai biến key khỏi file env. Nếu vẫn dùng key thì cập nhật key mới vào env:
- `laam-app.env`: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`;
- `kg-server.env`: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.

Nếu chưa kịp tạo user riêng thì có thể tạm gắn **cả hai policy** cho IAM user của key hiện tại, rồi làm bước 9 sau.

#### Key riêng cho máy dev (local)
Máy dev hiện cũng dùng key của môi trường chính. Máy dev dùng **cùng bucket** nhưng chỉ trong các thư mục `-local`, nên không đụng file của môi trường đang chạy.

Tạo **một IAM user thứ ba cho dev** (ví dụ `ennam-dev-local`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": [
        "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/laam-local/*",
        "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/private/laam-local/*",
        "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private/media/daab-local/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::devshared-ap-southeast-1-am-agents-private",
      "Condition": { "StringLike": { "s3:prefix": [
        "media/laam-local/*", "private/laam-local/*", "media/daab-local/*"
      ] } }
    }
  ]
}
```

Gửi access key của user này cho dev team (qua kênh bảo mật, không gửi qua chat thường). Dev tự cập nhật file `.env` trên máy:

| App | Biến | Giá trị |
|---|---|---|
| LAAM (`LAAM/.env`) | `LAAM_S3_BUCKET` | `devshared-ap-southeast-1-am-agents-private` |
| | `LAAM_S3_REGION` | `ap-southeast-1` |
| | `AVATAR_S3_PREFIX` | `media/laam-local/avatars` |
| | `ORG_LOGO_S3_PREFIX` | `media/laam-local/org-logos` |
| | `CHAT_FILES_S3_PREFIX` | `media/laam-local/chat` |
| | `CASE_EXPORTS_S3_PREFIX` | `private/laam-local/case-exports` |
| | `INTEL_MEDIA_S3_PREFIX` | `media/laam-local/intel-media` |
| DAAB (`.env` ở thư mục gốc workspace) | `AWS_STORAGE_BUCKET_NAME` | `devshared-ap-southeast-1-am-agents-private` |
| | `AWS_S3_REGION_NAME` | `ap-southeast-1` |
| | `AWS_MAIN_FOLDER` | `media/daab-local` |
| Cả hai | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Key của user dev |

**Phải gửi key dev trước bước 9.** Ở bước 9, key cũ bị vô hiệu hoá; nếu máy dev chưa có key mới thì upload và xem file ở local sẽ lỗi.

### Bước 3. Copy file cũ sang bucket private
Chạy bằng tài khoản có quyền đọc bucket nguồn và ghi bucket đích:

```bash
SRC=s3://devshared-ap-southeast-1-public-storage
DST=s3://devshared-ap-southeast-1-am-agents-private

aws s3 sync "$SRC/media/daab/"   "$DST/media/daab/"  
aws s3 sync "$SRC/media/laam/"   "$DST/media/laam/"  
aws s3 sync "$SRC/private/laam/" "$DST/private/laam/"

# Video/ảnh bằng chứng demo (bucket nguồn ở us-east-2)
aws s3 sync s3://salonbookly-us-east-2-public-storage/laam-demo/ "$DST/media/laam/intel-media/" --source-region us-east-2 --region ap-southeast-1
```

### Bước 4. Cập nhật env, báo team dev deploy
Cập nhật `laam-app.env` và `kg-server.env` (bản đã sửa sẵn, cộng access key mới ở bước 2) vào nơi pipeline lấy env. Env chỉ có hiệu lực khi có lần deploy code mới.

Xong thì **báo team dev**. Team dev deploy LAAM bản mới (hỗ trợ `INTEL_MEDIA_S3_PREFIX`) và kg-server; lần deploy này áp dụng luôn env mới. **Chỉ làm bước 5 trở đi khi team dev báo đã deploy xong.**

### Bước 5. Copy lại một lần nữa
Bắt những file được upload trong lúc chuyển (chạy lại 3 lệnh `aws s3 sync` đầu tiên của bước 3).

### Bước 6. Đổi link video/ảnh bằng chứng sang file trong bucket private
Image chạy app **không có** script này. Chạy từ một bản checkout repo LAAM (cùng commit với bản đã deploy) trên máy kết nối được database prod, giống cách chạy `scripts/backfill-internal-org.ts`:

```bash
cd LAAM
npm ci
# File env cần có DATABASE_URL (database prod) và INTEL_MEDIA_BASE_URL (giá trị đang có trong laam-app.env)
# Chạy thử: chỉ in số dòng sẽ đổi, chưa ghi gì
node --env-file=<file env> node_modules/.bin/tsx scripts/migrate-intel-media-to-s3.ts
# Ghi thật
SEED_CONFIRM=yes node --env-file=<file env> node_modules/.bin/tsx scripts/migrate-intel-media-to-s3.ts --apply
```

- `INTEL_MEDIA_BASE_URL` phải đúng là `https://salonbookly-us-east-2-public-storage.s3.us-east-2.amazonaws.com/laam-demo` (**có** `/laam-demo` ở cuối, như trong `laam-app.env` hiện tại), khớp với lệnh copy ở bước 3. Lần chạy thử in vài dòng mẫu "link cũ → key mới". Key mới phải có dạng `media/laam/intel-media/<đường dẫn file>`, **không** có `laam-demo/` ở giữa.
- Chạy lại nhiều lần cũng không sao: dòng nào đã đổi sẽ được bỏ qua.
- Nếu lần chạy thử báo **0 dòng** thì môi trường này chưa có media bằng chứng, bỏ qua bước này.

### Bước 7. Kiểm tra
Đăng nhập app.laam.ennam.vn và kiểm tra:
- [ ] Avatar và logo tổ chức hiện đúng.
- [ ] Mở một cuộc chat cũ có file đính kèm: file và ảnh thu nhỏ mở được. Gửi một file mới cũng được.
- [ ] Trên một finding có video hoặc ảnh hoá đơn: xem được, tua video được.
- [ ] Mở một case có bằng chứng: xem được media. Export PDF thành công và tải về được.
- [ ] DAAB: upload một file T-log/CSV thành công, dữ liệu được xử lý như bình thường.

Kiểm tra bucket không mở công khai (thay `<key>` bằng một file có thật, ví dụ một file trong `media/laam/chat/`):
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://devshared-ap-southeast-1-am-agents-private.s3.ap-southeast-1.amazonaws.com/<key>
```
Kết quả phải là **403**.

### Bước 8. Bỏ biến cũ
Xoá dòng `INTEL_MEDIA_BASE_URL=...` trong `laam-app.env`. Biến này có hiệu lực ở lần deploy tiếp theo; sau lần đó kiểm tra lại mục media ở bước 7.

### Bước 9. Dọn dẹp (chỉ làm khi bước 7 đã ổn)
1. Xoá bản cũ trên bucket public, để những link đã lọt ra ngoài không mở được nữa:
   ```bash
   aws s3 rm "$SRC/media/daab/"   --recursive
   aws s3 rm "$SRC/media/laam/"   --recursive
   aws s3 rm "$SRC/private/laam/" --recursive
   ```
   Không xoá `laam-demo/` trong bucket Salonbookly nếu không chắc bên Salonbookly có dùng hay không.
2. Xác nhận dev team đã nhận key dev và đã cập nhật `.env` trên máy (mục "Key riêng cho máy dev" ở bước 2).
3. **Vô hiệu hoá (deactivate) access key cũ.** Đợi vài ngày, không thấy service nào báo lỗi thì **xoá hẳn**. Key này nằm trong nhiều file env và trên máy dev.

## 4. Nếu có lỗi

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Upload file báo lỗi 500/503, log có `AccessDenied` | Thiếu quyền IAM | Kiểm tra policy ở bước 2, đúng tên bucket và thư mục |
| Log có `PermanentRedirect` hoặc lỗi region | Region trong env sai | `LAAM_S3_REGION` và `AWS_S3_REGION_NAME` phải là `ap-southeast-1` |
| Avatar, logo, file chat cũ không hiện | Chưa copy file | Chạy lại bước 3 hoặc bước 5 |
| Video/ảnh bằng chứng không hiện | Chưa chạy bước 6, hoặc chưa copy `laam-demo` | Làm lại bước 3 (dòng intel-media) rồi bước 6 |
| Video/ảnh báo "Media unavailable", log có `S3 AccessDenied — check IAM` | Thiếu quyền đọc `media/laam/intel-media/*` hoặc `s3:ListBucket` | Kiểm tra policy LAAM ở bước 2 |
| Cần quay lại ngay | — | Đổi 2 biến bucket ở mục 2 về giá trị cũ rồi deploy lại (file cũ vẫn còn cho tới bước 9). **Lưu ý:** nếu đã chạy bước 6 thì video/ảnh bằng chứng sẽ không hiện khi quay lại bucket cũ. Nên quay lại trước bước 6, hoặc copy thêm `media/laam/intel-media/` vào bucket cũ |

## 5. Khi chuyển server DAAB và LAAM sang Mỹ

Bucket `devshared-ap-southeast-1-am-agents-private` là bucket DEV ở Singapore. Khi DAAB và LAAM chạy môi trường PROD ở Mỹ, DevOps chọn bucket private cùng region với server Mỹ, rồi làm lại các bước trên:
- đổi `LAAM_S3_BUCKET`, `LAAM_S3_REGION`, `AWS_STORAGE_BUCKET_NAME`, `AWS_S3_REGION_NAME`;
- copy bằng `aws s3 sync … --source-region ap-southeast-1 --region <region mới>`;
- IAM giữ nguyên cấu trúc, chỉ đổi tên bucket.
