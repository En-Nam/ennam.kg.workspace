# Chuyển file của DAAB và LAAM sang bucket S3 private mới (us-east-2)

*Ngày 11/12/2026. Áp dụng cho môi trường đang chạy (app.laam.ennam.vn).*

## 1. Vì sao phải làm

DAAB và LAAM đang lưu file trong bucket **public** `devshared-ap-southeast-1-public-storage`. Ai có đường link là tải được file, không cần đăng nhập. Đã thử thật: file đính kèm chat và PDF hồ sơ vụ việc đều tải được khi chưa đăng nhập.

Trong bucket có:
- DAAB: file khách hàng upload (T-log XML, CSV) ở `media/daab/`;
- LAAM: avatar, logo tổ chức, file đính kèm chat ở `media/laam/`, PDF hồ sơ vụ việc ở `private/laam/`;
- LAAM: video và ảnh bằng chứng, hiện lấy từ bucket public của Salonbookly (`salonbookly-us-east-2-public-storage/laam-demo`).

Cả DAAB và LAAM đều đọc và ghi file qua AWS SDK, **không cần bucket public**.

Cách làm: tạo **2 bucket private mới, mỗi app một bucket, đặt luôn ở us-east-2 (Ohio)**, cùng region với hạ tầng hiện có ở Mỹ. Khi server DAAB/LAAM chuyển sang Mỹ thì không phải chuyển file lần nữa.

**Không khoá (không đổi) bucket public hiện tại.** Bucket này dùng chung, app khác có thể đang cần nó.

> Trong lúc server còn ở Singapore, app đọc và ghi file ở Ohio. App vẫn chạy bình thường, chỉ chậm hơn khoảng 0,2 giây mỗi lần mở file, và có phí truyền dữ liệu giữa hai region (khoảng 0,02 USD/GB, không đáng kể với lượng file hiện tại).

## 2. Thay đổi trong file env (đã sửa sẵn)

| File | Biến | Giá trị cũ | Giá trị mới |
|---|---|---|---|
| `laam-app.env` | `LAAM_S3_BUCKET` | `devshared-ap-southeast-1-public-storage` | `ennam-laam-prod-us-east-2` |
| `laam-app.env` | `LAAM_S3_REGION` | `ap-southeast-1` | `us-east-2` |
| `laam-app.env` | `CASE_EXPORTS_S3_PREFIX` | (chưa có) | `private/laam/case-exports` |
| `laam-app.env` | `INTEL_MEDIA_S3_PREFIX` | (chưa có) | `media/laam/intel-media` |
| `kg-server.env` | `AWS_STORAGE_BUCKET_NAME` | `devshared-ap-southeast-1-public-storage` | `ennam-daab-prod-us-east-2` |
| `kg-server.env` | `AWS_S3_REGION_NAME` | `ap-southeast-1` | `us-east-2` |

Tên các thư mục bên trong bucket giữ nguyên, nên việc copy là copy 1:1.

`INTEL_MEDIA_BASE_URL` trong `laam-app.env` **tạm giữ** cho tới khi xong bước 6, rồi xoá ở bước 8.

## 3. Các bước làm (theo đúng thứ tự)

### Bước 1. Tạo 2 bucket
Trong S3 console, chọn region **US East (Ohio) us-east-2** → **Create bucket**, làm 2 lần:
- `ennam-laam-prod-us-east-2`
- `ennam-daab-prod-us-east-2`

Với mỗi bucket:
- **Block all public access**: để **On** (mặc định).
- **Object Ownership**: để mặc định "ACLs disabled".
- **Default encryption**: để mặc định (SSE-S3).
- Các mục khác để mặc định.

Tên bucket là duy nhất trên toàn AWS. Nếu tên đã có người dùng, đặt tên khác rồi sửa lại `LAAM_S3_BUCKET` / `AWS_STORAGE_BUCKET_NAME` trong env và tên bucket trong các lệnh, policy bên dưới.

### Bước 2. Cấp quyền IAM

Hiện DAAB và LAAM (và cả máy dev) dùng **chung một access key**. Nên làm như sau:
- Tạo **2 IAM user (hoặc 2 role cho ECS task)** riêng cho DAAB và LAAM, mỗi bên một access key mới.
- Gắn policy dưới đây. Mỗi app được dùng **toàn bộ bucket của mình**, không đụng được bucket của app kia.

**LAAM:**
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::ennam-laam-prod-us-east-2/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::ennam-laam-prod-us-east-2"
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
      "Resource": "arn:aws:s3:::ennam-daab-prod-us-east-2/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::ennam-daab-prod-us-east-2"
    }
  ]
}
```

`s3:ListBucket` để khi file không tồn tại, S3 trả "không tìm thấy" (404) thay vì "AccessDenied".

Môi trường hiện tại dùng **access key trong file env** (chưa dùng role của ECS task). Nếu chuyển sang role của ECS task thì gắn policy vào role và **xoá** hai biến key khỏi file env. Nếu vẫn dùng key thì cập nhật key mới vào env:
- `laam-app.env`: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`;
- `kg-server.env`: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.

Nếu chưa kịp tạo user riêng thì có thể tạm gắn **cả hai policy** cho IAM user của key hiện tại, rồi làm bước 9 sau.

#### Key riêng cho máy dev (local)
Máy dev hiện cũng dùng key của môi trường chính. Máy dev **không dùng bucket prod**. Dùng bucket dev có sẵn `devshared-ap-southeast-1-private-storage` (ap-southeast-1), trong các thư mục `-local`.

Bước 1 không áp dụng cho bucket dev, nên kiểm tra trước: mở bucket → tab **Permissions** → **Block public access** cả 4 mục phải **On**.

Tạo **một IAM user thứ ba cho dev** (ví dụ `ennam-dev-local`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": [
        "arn:aws:s3:::devshared-ap-southeast-1-private-storage/media/laam-local/*",
        "arn:aws:s3:::devshared-ap-southeast-1-private-storage/private/laam-local/*",
        "arn:aws:s3:::devshared-ap-southeast-1-private-storage/media/daab-local/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::devshared-ap-southeast-1-private-storage",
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
| LAAM (`LAAM/.env`) | `LAAM_S3_BUCKET` | `devshared-ap-southeast-1-private-storage` |
| | `LAAM_S3_REGION` | `ap-southeast-1` |
| | `AVATAR_S3_PREFIX` | `media/laam-local/avatars` |
| | `ORG_LOGO_S3_PREFIX` | `media/laam-local/org-logos` |
| | `CHAT_FILES_S3_PREFIX` | `media/laam-local/chat` |
| | `CASE_EXPORTS_S3_PREFIX` | `private/laam-local/case-exports` |
| | `INTEL_MEDIA_S3_PREFIX` | `media/laam-local/intel-media` |
| DAAB (`.env` ở thư mục gốc workspace) | `AWS_STORAGE_BUCKET_NAME` | `devshared-ap-southeast-1-private-storage` |
| | `AWS_S3_REGION_NAME` | `ap-southeast-1` |
| | `AWS_MAIN_FOLDER` | `media/daab-local` |
| Cả hai | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Key của user dev |

**Phải gửi key dev trước bước 9.** Ở bước 9, key cũ bị vô hiệu hoá; nếu máy dev chưa có key mới thì upload và xem file ở local sẽ lỗi.

### Bước 3. Copy file cũ sang bucket mới
Chạy bằng tài khoản có quyền đọc bucket nguồn và ghi bucket đích:

```bash
SRC=s3://devshared-ap-southeast-1-public-storage
LAAM=s3://ennam-laam-prod-us-east-2
DAAB=s3://ennam-daab-prod-us-east-2

aws s3 sync "$SRC/media/daab/"   "$DAAB/media/daab/"   --source-region ap-southeast-1 --region us-east-2
aws s3 sync "$SRC/media/laam/"   "$LAAM/media/laam/"   --source-region ap-southeast-1 --region us-east-2
aws s3 sync "$SRC/private/laam/" "$LAAM/private/laam/" --source-region ap-southeast-1 --region us-east-2

# Video/ảnh bằng chứng demo (bucket nguồn cũng ở us-east-2)
aws s3 sync s3://salonbookly-us-east-2-public-storage/laam-demo/ "$LAAM/media/laam/intel-media/" --region us-east-2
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

Kiểm tra bucket mới không mở công khai (thay `<key>` bằng một file có thật trong mỗi bucket):
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://ennam-laam-prod-us-east-2.s3.us-east-2.amazonaws.com/<key>
curl -s -o /dev/null -w "%{http_code}\n" https://ennam-daab-prod-us-east-2.s3.us-east-2.amazonaws.com/<key>
```
Kết quả phải là **403**.

### Bước 8. Bỏ biến cũ
Xoá dòng `INTEL_MEDIA_BASE_URL=...` trong `laam-app.env` rồi deploy lại LAAM. Kiểm tra lại mục media ở bước 7.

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
| Upload file báo lỗi 500/503, log có `AccessDenied` | Thiếu quyền IAM | Kiểm tra policy ở bước 2, đúng tên bucket |
| Log có `PermanentRedirect` hoặc lỗi region | Region trong env sai | `LAAM_S3_REGION` và `AWS_S3_REGION_NAME` phải là `us-east-2` |
| Avatar, logo, file chat cũ không hiện | Chưa copy file | Chạy lại bước 3 hoặc bước 5 |
| Video/ảnh bằng chứng không hiện | Chưa chạy bước 6, hoặc chưa copy `laam-demo` | Làm lại bước 3 (dòng intel-media) rồi bước 6 |
| Video/ảnh báo "Media unavailable", log có `S3 AccessDenied — check IAM` | Thiếu quyền trên bucket LAAM | Kiểm tra policy LAAM ở bước 2 |
| Cần quay lại ngay | — | Đổi 4 biến bucket/region ở mục 2 về giá trị cũ rồi deploy lại (file cũ vẫn còn cho tới bước 9). **Lưu ý:** nếu đã chạy bước 6 thì video/ảnh bằng chứng sẽ không hiện khi quay lại bucket cũ. Nên quay lại trước bước 6, hoặc copy thêm `media/laam/intel-media/` vào bucket cũ |

## 5. Khi chuyển server DAAB và LAAM sang Mỹ

Nếu server đặt ở **us-east-2** thì **không phải làm gì thêm với S3**: bucket, env bucket/region và IAM giữ nguyên.

Nếu chọn region Mỹ khác (ví dụ us-east-1), app vẫn chạy với bucket ở us-east-2. Chỉ cần chuyển bucket nếu muốn bớt độ trễ và phí truyền dữ liệu giữa hai region.
