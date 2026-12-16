# Thiết kế: Thuê bao tháng và AI theo gói cho PatternPilot

Trạng thái: **bản nháp, chờ duyệt**. Ngày 16/12/2026.

## 1. Yêu cầu đã chốt với chủ sản phẩm

- Khách **thuê bao theo tháng**.
- **AI nằm trong gói**: khách không phải tự có khóa Gemini, Claude hay OpenAI.
- Khách là **người Việt Nam**: thanh toán bằng VND, chuyển khoản hoặc quét mã QR.
- Khách vẫn phải tự có license Optitex 25 (BYOL). PatternPilot không động vào khóa CodeMeter của Optitex.

## 2. Ý tưởng chính

Vì AI đi theo gói, mọi yêu cầu AI phải đi qua **máy chủ PatternPilot Cloud** do mình vận hành. Như vậy:

- Khóa API của Gemini/Claude chỉ nằm trên máy chủ, không bao giờ có trong app.
- Hết hạn thuê bao thì máy chủ từ chối yêu cầu AI, app không dùng được. Đây là lớp kiểm soát chính, chắc chắn hơn nhiều so với kiểm tra license trong app. Sửa file app cũng không dùng được AI.
- Mình đo được mức dùng AI của từng khách để giới hạn theo gói và kiểm soát chi phí.

Phần điều khiển Optitex (MCP server, file PDS) **vẫn chạy trên máy khách**. File rập không bị gửi lên máy chủ; chỉ nội dung chat và kết quả của các tool đi qua máy chủ để tới AI.

```text
App PatternPilot (máy khách)            PatternPilot Cloud (máy chủ của mình)
 ├─ Đăng nhập (email + mã OTP) ───────►  Tài khoản, thiết bị
 ├─ Kiểm tra gói khi mở app ──────────►  Gói, hạn dùng, hạn mức
 ├─ Chat ─ yêu cầu AI ────────────────►  Proxy AI ──► Gemini / Claude (khóa của mình)
 │                                        └─ ghi nhận mức dùng, chặn khi hết hạn/hết hạn mức
 ├─ MCP server ──► Optitex 25 (local)
 └─ "Gia hạn" ─ mở trang thanh toán ──►  Trang thanh toán (QR) ◄── PayOS báo đã trả
                                          Trang quản trị (mình dùng)
```

## 3. Gói và thanh toán

### Gói (số liệu minh hoạ, chủ sản phẩm quyết định)

| Gói | Giá/tháng | Số máy | Hạn mức AI/tháng |
|---|---|---|---|
| Cơ bản | ? VND | 1 | ? lượt yêu cầu |
| Xưởng | ? VND | 3 | ? lượt yêu cầu |

- Hạn mức tính theo **token** ở máy chủ, nhưng hiển thị cho khách dạng dễ hiểu (lượt yêu cầu hoặc %).
- Cần ước tính chi phí AI trung bình mỗi lượt trước khi định giá (đo trong giai đoạn dùng thử).
- Có **dùng thử 14 ngày** với hạn mức nhỏ.

### Thanh toán

Ở Việt Nam, trừ tiền tự động hàng tháng qua thẻ chưa phổ biến. Đề xuất **trả trước theo kỳ**:

- Khách chọn 1, 3, 6 hoặc 12 tháng (kỳ dài giảm giá). Hệ thống tạo **mã QR VietQR** qua **PayOS**: khách quét bằng app ngân hàng, PayOS báo về máy chủ (webhook), máy chủ cộng thêm hạn dùng ngay.
- Nhắc gia hạn trước hạn 7 ngày và 1 ngày (trong app và qua email).
- Hết hạn: cho thêm **3 ngày ân hạn**, sau đó khoá AI. Dữ liệu task trên máy không mất.
- Giai đoạn đầu có thể **gia hạn thủ công** từ trang quản trị (khách chuyển khoản, mình bấm gia hạn), chưa cần PayOS.
- PayOS cần tài khoản doanh nghiệp hoặc hộ kinh doanh. **Hoá đơn điện tử (VAT)** xuất thủ công lúc đầu, sau nối MISA/VNPT nếu cần.

## 4. Tài khoản và thiết bị

- **Đăng nhập bằng email + mã OTP** gửi qua email: không cần mật khẩu, ít phải hỗ trợ quên mật khẩu.
- Một **tài khoản công ty** có thể có nhiều thành viên. Gói gắn với công ty.
- Mỗi máy đăng nhập được đăng ký là một **thiết bị** (mã máy băm từ Windows MachineGuid). Vượt số máy của gói thì phải gỡ máy cũ (khách tự gỡ trong app hoặc nhờ mình gỡ).
- Token: access token ngắn hạn (15 phút) và refresh token dài hạn (30 ngày), lưu bằng `safeStorage` (Windows DPAPI) như khóa API hiện nay.

## 5. Máy chủ PatternPilot Cloud

**Đề xuất nền tảng: Cloudflare Workers + D1 (SQLite) + KV**, chi phí gần như 0 khi ít khách, không phải quản lý máy chủ, có HTTPS sẵn. Có thể chuyển sang VPS sau nếu cần.

### API

| Endpoint | Việc |
|---|---|
| `POST /auth/otp` | Gửi mã OTP tới email |
| `POST /auth/verify` | Xác nhận mã, đăng ký thiết bị, trả token |
| `POST /auth/refresh` | Lấy access token mới |
| `GET /me` | Công ty, gói, hạn dùng, hạn mức đã dùng, danh sách máy |
| `DELETE /devices/:id` | Gỡ một máy |
| `POST /ai/chat` | Proxy AI: kiểm tra gói và hạn mức, gọi Gemini/Claude bằng khóa của mình, trả kết quả, ghi số token |
| `POST /billing/checkout` | Tạo link/mã QR thanh toán PayOS cho số tháng đã chọn |
| `POST /billing/payos-webhook` | PayOS báo đã trả: cộng hạn dùng |
| `/admin/*` | Trang quản trị: khách, gói, gia hạn tay, mức dùng, khoá/mở |

### Dữ liệu

`companies`, `users`, `devices`, `subscriptions` (gói, `paid_until`), `payments`, `usage` (theo ngày: token vào/ra, số lượt), `otp_codes`.

**Không lưu nội dung chat** trên máy chủ, chỉ lưu số liệu đo mức dùng. Ghi rõ trong điều khoản sử dụng.

### An toàn

- Khóa AI chỉ nằm trong biến môi trường (secret) của máy chủ.
- Giới hạn tần suất theo thiết bị và theo công ty; giới hạn độ dài một yêu cầu.
- Chỉ cho gọi các model và tham số mình cho phép (khách không chọn model tuỳ ý).
- Ghi log quản trị: ai gia hạn, gỡ máy, khoá tài khoản.

## 6. Thay đổi trong app

- **Màn hình đăng nhập** khi chưa đăng nhập: nhập email, nhập mã OTP. Hướng dẫn lần đầu (đã có) thêm bước này.
- **Nhà cung cấp AI mới "PatternPilot Cloud"**, mặc định và duy nhất trong bản bán cho khách. Phần chọn nhà cung cấp và nhập khóa API **ẩn đi** trong bản thương mại, chỉ giữ cho bản nội bộ (cờ lúc build).
- Gọi AI qua `POST /ai/chat`. Vòng lặp tool hiện tại (gọi MCP, thẻ duyệt) giữ nguyên, chỉ đổi điểm gửi yêu cầu.
- **Thanh tài khoản** trên cùng: gói, hạn dùng, hạn mức còn lại; nút **Gia hạn** mở trang thanh toán trong trình duyệt.
- Thông báo rõ khi hết hạn hoặc hết hạn mức (không phải lỗi kỹ thuật như 503).
- Màn **Tài khoản** trong Cài đặt: email, công ty, danh sách máy, đăng xuất.
- Các chức năng local khác (task, file PDS, Optitex) không đổi.

## 7. Giới hạn cần chấp nhận

- App vẫn có thể bị sửa, nhưng **không dùng được AI nếu không có thuê bao**, nên bản crack gần như vô dụng.
- App **cần Internet** để dùng AI (vốn đã cần). Mất mạng thì vẫn xem lại được task cũ.
- Chi phí AI do mình chịu: phải giới hạn hạn mức và theo dõi mức dùng hằng ngày.
- Nội dung chat đi qua máy chủ của mình: cần điều khoản sử dụng và chính sách bảo mật.

## 8. Các giai đoạn

| Giai đoạn | Nội dung | Ước lượng |
|---|---|---|
| A | Máy chủ: đăng nhập OTP, thiết bị, gói, `/me`, proxy AI (Gemini), đo mức dùng, trang quản trị gia hạn tay | 4–5 ngày |
| B | App: màn đăng nhập, nhà cung cấp "PatternPilot Cloud", thanh tài khoản, thông báo hết hạn/hết hạn mức, ẩn cài đặt khóa API | 3–4 ngày |
| C | Thanh toán PayOS (QR), webhook, nhắc gia hạn qua email | 2–3 ngày |
| D | Hoá đơn điện tử, báo cáo mức dùng cho khách, thêm Claude vào proxy | sau |

Sau giai đoạn A + B có thể bán được ngay với gia hạn thủ công.

## 9. Cần chủ sản phẩm quyết định

1. Tên và giá các gói, số máy mỗi gói, hạn mức AI mỗi gói.
2. Model AI dùng cho khách (Gemini Flash rẻ, Claude chính xác hơn nhưng đắt hơn), hoặc mỗi gói một model.
3. Tên miền cho máy chủ (ví dụ `api.patternpilot.vn`) và tài khoản Cloudflare.
4. Pháp nhân nhận tiền (doanh nghiệp hoặc hộ kinh doanh) để đăng ký PayOS và xuất hoá đơn.
5. Dịch vụ gửi email OTP (ví dụ Resend hoặc Amazon SES) và địa chỉ gửi.
