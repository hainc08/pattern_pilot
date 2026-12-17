# PatternPilot Cloud

Website thành viên, màn hình quản trị và API cho app PatternPilot. Chạy Node.js 20+ với MySQL/MariaDB, dự kiến đặt tại `https://patternpilot.manabihub.me` trên hosting Hostinger.

- **Trang cho khách:** đăng ký tài khoản (email + mật khẩu, xác minh email nhận dùng thử 14 ngày), đăng nhập, trang Tài khoản (gói, hạn dùng, lượt AI còn lại, máy đang gắn, tự gỡ máy, gia hạn, đổi mật khẩu). Không mở tính năng tự quên mật khẩu — quản trị đặt lại mật khẩu cho khách khi cần.
- **Quản trị** (`/admin`): tạo tài khoản cho khách (dùng được ngay, mật khẩu tự tạo hoặc tự đặt, có thể chỉ định luôn AI/API key riêng), đặt mật khẩu mới, tổng quan, khách hàng (tìm, lọc, gia hạn, tặng lượt, gỡ máy, khóa, đăng xuất app, ghi chú, **cấu hình AI & API key riêng cho từng tài khoản**), thanh toán, mức dùng AI và chi phí, gói dịch vụ, **cài đặt AI mặc định & hệ thống** (`/admin/cai-dat`: Base URL, Model chính/dự phòng, khóa API mã hóa AES-256-GCM, nút thử kết nối AI, thông tin chuyển khoản & hỗ trợ).
- **API cho app** (`/api/v1`): đăng nhập gắn máy, làm mới phiên, đăng xuất, thông tin gói, chuyển tiếp AI.

## Quy tắc

| Quy tắc | Cách làm |
|---|---|
| Mỗi tài khoản chỉ dùng trên 1 máy | Lần đăng nhập app đầu tiên gắn tài khoản với mã máy. Máy khác bị từ chối. Ràng buộc UNIQUE trong bảng `devices`. |
| Mỗi máy chỉ 1 tài khoản tại một thời điểm | Muốn đổi tài khoản phải đăng xuất trước. App có thể gửi `force: true` sau khi người dùng xác nhận, để đăng xuất tài khoản cũ trên máy đó. Ràng buộc UNIQUE trong bảng `api_sessions`. |
| Đổi máy | Khách tự gỡ máy trên trang Tài khoản, 1 lần mỗi 30 ngày. Quản trị gỡ được bất cứ lúc nào. |
| Dùng thử | 14 ngày sau khi xác minh email. Mỗi máy chỉ được dùng thử 1 lần. |
| Lượt AI | Một lượt là một tin nhắn của khách (app gửi cùng `X-Turn-Id` cho mọi lần gọi model trong một tin nhắn). Đặt lại từ ngày 1 hằng tháng, giờ Việt Nam. Lượt dùng thử tính trên cả thời gian dùng thử. |
| Hết hạn | App vẫn đăng nhập và xem được trạng thái, nhưng không gọi được AI (HTTP 402). |
| Gia hạn | Số ngày được cộng tiếp vào hạn hiện tại. 1 tháng = 30 ngày. Gia hạn từ gói dùng thử thì tính từ hôm nay. |
| Phiên app | Mã truy cập 60 phút. Mã làm mới 30 ngày, đổi mới mỗi lần dùng. Dùng lại mã làm mới cũ hoặc dùng mã trên máy khác thì phiên bị hủy. |
| Khóa AI | Chỉ nằm trên máy chủ. Model do máy chủ chọn (`AI_MODEL`). Máy chủ tự thử lại khi AI quá tải. |

## Deploy lên Hostinger

1. **Cơ sở dữ liệu:** hPanel → Cơ sở dữ liệu → Quản lý → tạo database MySQL và user. Ghi lại tên database, user và mật khẩu.
2. **Hộp thư gửi email:** hPanel → Email → tạo hộp thư, ví dụ `no-reply@manabihub.me`. Hộp thư này dùng để gửi email xác minh đăng ký.
3. **Tạo website Node.js:** hPanel → Websites → thêm website Node.js cho tên miền `patternpilot.manabihub.me`.
   - Nguồn: GitHub `hainc08/pattern_pilot`, nhánh `main`.
   - Thư mục gốc: `cloud`.
   - Lệnh cài đặt: `npm install`. Lệnh chạy: `npm start` (tức là `node src/server.js`).
   - Node.js 20 trở lên.
   - Nếu không deploy từ GitHub, nén thư mục `cloud` (không kèm `node_modules`) rồi tải lên.
4. **Biến môi trường:** nhập các biến trong [.env.example](.env.example) vào phần Environment variables của website. Tối thiểu cần:
   - `APP_URL=https://patternpilot.manabihub.me`
   - `DB_HOST=127.0.0.1`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (từ bước 1)
   - `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` (từ bước 2)
   - `AI_API_KEY` (khóa Gemini mặc định), `AI_MODEL`
   - `SETTINGS_MASTER_KEY` (chuỗi ngẫu nhiên ≥ 16 ký tự để mã hóa khóa API khi lưu trên trang `/admin/cai-dat`)
   - `ADMIN_EMAILS=email-của-anh`
   - `BANK_INFO`, `SUPPORT_CONTACT` (hiện trong mục Gia hạn của khách). Trong `BANK_INFO` viết `\n` để xuống dòng.
5. **Deploy.** Lần chạy đầu tự tạo các bảng.
6. **Tài khoản quản trị:** đặt `ADMIN_INIT_EMAIL` và `ADMIN_INIT_PASSWORD` trong biến môi trường. Lần chạy sau đó máy chủ tự tạo tài khoản quản trị (đã xác minh), rồi anh đăng nhập ở `/dang-nhap` và vào `/admin`.
7. **Kiểm tra:** mở `https://patternpilot.manabihub.me/api/v1/health`. Kết quả phải là `{"ok":true,...}`. Sau đó vào `/admin/goi` để đặt giá và số lượt cho từng gói.

**Lưu ý khi dùng hosting chia sẻ:** mỗi yêu cầu AI có thể mất 10–60 giây. Trước khi bán rộng, nên cho vài máy dùng cùng lúc để thử tải. Nếu bị ngắt giữa chừng hoặc chậm, chuyển sang VPS.

## API cho app

Mọi lỗi đều có dạng `{"error": {"code", "message"}}`, với `message` bằng tiếng Việt để hiện thẳng cho người dùng. Các lệnh cần đăng nhập phải gửi kèm `Authorization: Bearer <access_token>` và `X-Machine-Id: <mã máy>`.

| Lệnh | Gửi | Trả về / lỗi chính |
|---|---|---|
| `POST /api/v1/auth/login` | `email, password, machine_id, machine_name, force?` | `access_token, refresh_token, access_expires_at, user, subscription, device, links`. Lỗi: `bad_login` 401, `unverified` 403, `locked` 403, `bound_elsewhere` 409, `machine_in_use` 409 (kèm `signedInAs`), `trial_used_on_machine` 403 |
| `POST /api/v1/auth/refresh` | `refresh_token, machine_id` | mã mới (lưu đè cả hai mã). Lỗi `session_ended` 401 thì phải đăng nhập lại |
| `POST /api/v1/auth/logout` | — | `{ok:true}` |
| `GET /api/v1/me` | — | `user, subscription {active, reason, plan, paidUntil, daysLeft, expiringSoon, quota, used, remaining}, device, links` |
| `POST /api/v1/chat/completions` | body giống OpenAI Chat Completions (`messages, tools, ...`), header `X-Turn-Id` | Trả về đúng như OpenAI. Lỗi: `subscription_expired` 402, `quota_exceeded` 429, `ai_busy` 503, `ai_error` 502, `token_expired` 401 (gọi refresh rồi thử lại) |

`machine_id` nên là mã ổn định của máy, ví dụ `MachineGuid` của Windows. Máy chủ chỉ lưu bản băm của mã này.

## Chạy và kiểm thử trên máy

```bash
cp .env.example .env    # sửa DB_*, đặt MAIL_TRANSPORT=console để email chỉ in ra màn hình
npm install
npm run dev             # http://localhost:3000
TEST_DB_URL=mysql://user:pass@127.0.0.1:3306/pp_test npm test   # cơ sở dữ liệu kiểm thử sẽ bị xóa và tạo lại
```
