# Thiết kế: Thuê bao tháng và AI theo gói cho PatternPilot

Trạng thái: **bản nháp, chờ duyệt**. Ngày 16/12/2026. Bản 2: chuyển máy chủ sang Hostinger, quy tắc 1 tài khoản = 1 máy.

## 1. Yêu cầu đã chốt với chủ sản phẩm

- Khách **thuê bao theo tháng**.
- **AI nằm trong gói**: khách không phải tự có khóa Gemini, Claude hay OpenAI.
- Khách là **người Việt Nam**: thanh toán bằng VND, chuyển khoản hoặc quét mã QR.
- Khách vẫn phải tự có license Optitex 25 (BYOL). PatternPilot không động vào khóa CodeMeter của Optitex.
- **Web và API chạy trên Hostinger** chủ sản phẩm đang có (gói hiện có đã chạy nhiều web Node.js). Trên web có **đăng ký thành viên** và **thời gian sử dụng**.
- **Mỗi tài khoản chỉ dùng được trên 1 máy**, và **mỗi máy chỉ đăng nhập 1 tài khoản tại một thời điểm**.

## 2. Ý tưởng chính

Vì AI đi theo gói, mọi yêu cầu AI phải đi qua **máy chủ PatternPilot Cloud** do mình vận hành. Như vậy:

- Khóa API của Gemini/Claude chỉ nằm trên máy chủ, không bao giờ có trong app.
- Hết hạn thuê bao thì máy chủ từ chối yêu cầu AI, app không dùng được. Đây là lớp kiểm soát chính, chắc chắn hơn nhiều so với kiểm tra license trong app. Sửa file app cũng không dùng được AI.
- Mình đo được mức dùng AI của từng khách để giới hạn theo gói và kiểm soát chi phí.

Phần điều khiển Optitex (MCP server, file PDS) **vẫn chạy trên máy khách**. File rập không bị gửi lên máy chủ; chỉ nội dung chat và kết quả của các tool đi qua máy chủ để tới AI.

```text
App PatternPilot (máy khách)            Web + API PatternPilot (Node.js + MySQL trên Hostinger)
 ├─ Đăng nhập (email + mật khẩu) ─────►  Tài khoản, gắn 1 máy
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
| Nâng cao | ? VND | 1 | ? lượt yêu cầu (nhiều hơn) |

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

- Khách **đăng ký thành viên trên web** (email + mật khẩu, xác nhận email). Trong app đăng nhập bằng đúng email + mật khẩu đó. Quên mật khẩu thì đặt lại trên web qua email (dùng hộp thư của tên miền trên Hostinger).
- Thuê bao gắn với **tài khoản**. Công ty có nhiều máy thì mua nhiều tài khoản (mỗi tài khoản một máy).

### Quy tắc 1 tài khoản = 1 máy

- **Mã máy**: app tạo từ Windows `MachineGuid` (băm SHA-256 kèm một chuỗi riêng của PatternPilot), không gửi mã gốc lên máy chủ.
- Lần đăng nhập đầu tiên, tài khoản được **gắn với máy đó**. Đăng nhập tài khoản này từ máy khác bị từ chối, kèm thông báo “Tài khoản đang gắn với máy khác”.
- **Chuyển máy** (đổi máy, cài lại Windows): khách bấm “Gỡ gắn máy” trên web; mỗi tài khoản được tự gỡ **tối đa 1 lần / 30 ngày** để tránh dùng chung. Quá số lần thì liên hệ mình gỡ từ trang quản trị.
- Mọi yêu cầu (kể cả AI) đều kèm mã máy; máy chủ kiểm tra mã máy khớp với máy đã gắn.

### Quy tắc 1 máy = 1 tài khoản tại một thời điểm

- App chỉ giữ **một phiên đăng nhập**. Muốn dùng tài khoản khác thì phải Đăng xuất trước.
- Máy chủ cũng chặn: một mã máy đang có phiên của tài khoản A thì tài khoản B không đăng nhập được trên máy đó cho tới khi A đăng xuất (hoặc A gỡ gắn máy trên web).

### Phiên và token

- Access token ngắn hạn (15 phút) và refresh token (30 ngày), gắn với mã máy, lưu bằng `safeStorage` (Windows DPAPI) như khóa API hiện nay.
- Refresh token **đổi mới mỗi lần dùng**. Nếu một refresh token cũ bị dùng lại (dấu hiệu chép phiên sang máy khác), máy chủ huỷ toàn bộ phiên của tài khoản và bắt đăng nhập lại.

## 5. Máy chủ PatternPilot Cloud

**Nền tảng: Hostinger của chủ sản phẩm.** Gói hiện tại chạy được web Node.js và có MySQL.

- Một web Node.js (ví dụ Express hoặc Next.js) gồm cả **trang web** (đăng ký, đăng nhập, tài khoản, gia hạn, quản trị) và **API** cho app.
- **MySQL** trên Hostinger, kết nối `127.0.0.1:3306` từ app Node.js.
- Khóa AI, khóa ký token, khóa PayOS để trong **biến môi trường** của web Node.js trên Hostinger, không ghi vào code.
- Tên miền: một tên miền hoặc tên miền phụ mới, ví dụ `patternpilot.<tên miền của anh>`, có HTTPS.
- Lưu ý: mỗi yêu cầu AI có thể chạy 10–60 giây (gọi tool nhiều vòng). Cần kiểm tra giới hạn thời gian và số tiến trình của gói Hostinger khi có nhiều khách dùng cùng lúc.

### API

| Endpoint | Việc |
|---|---|
| `POST /api/auth/login` | Email + mật khẩu + mã máy: kiểm tra quy tắc 1 tài khoản = 1 máy và 1 máy = 1 tài khoản, trả token |
| `POST /api/auth/refresh` | Đổi refresh token lấy token mới (kèm mã máy) |
| `POST /api/auth/logout` | Đăng xuất, giải phóng máy cho tài khoản khác |
| `GET /api/me` | Tài khoản, gói, hạn dùng, hạn mức đã dùng, máy đang gắn |
| Web: `/dang-ky`, `/dang-nhap`, `/tai-khoan` | Đăng ký, xác nhận email, quên mật khẩu, xem hạn dùng, gỡ gắn máy, gia hạn |
| `POST /api/ai/chat` | Proxy AI: kiểm tra gói và hạn mức, gọi Gemini/Claude bằng khóa của mình, trả kết quả, ghi số token |
| `POST /api/billing/checkout` | Tạo link/mã QR thanh toán PayOS cho số tháng đã chọn |
| `POST /api/billing/payos-webhook` | PayOS báo đã trả: cộng hạn dùng |
| `/admin/*` | Trang quản trị: khách, gói, gia hạn tay, mức dùng, khoá/mở |

### Dữ liệu

`users` (email, mật khẩu đã băm, đã xác nhận email), `devices` (tài khoản, mã máy đã băm, ngày gắn, lần gỡ gần nhất), `sessions` (refresh token đã băm, mã máy, hết hạn), `subscriptions` (gói, `paid_until`), `payments`, `usage` (theo ngày: token vào/ra, số lượt), `admin_log`.

**Không lưu nội dung chat** trên máy chủ, chỉ lưu số liệu đo mức dùng. Ghi rõ trong điều khoản sử dụng.

### An toàn

- Khóa AI chỉ nằm trong biến môi trường (secret) của máy chủ.
- Giới hạn tần suất theo máy và theo tài khoản; giới hạn độ dài một yêu cầu.
- Chỉ cho gọi các model và tham số mình cho phép (khách không chọn model tuỳ ý).
- Ghi log quản trị: ai gia hạn, gỡ máy, khoá tài khoản.

## 6. Thay đổi trong app

- **Màn hình đăng nhập** khi chưa đăng nhập: email + mật khẩu, link “Đăng ký” và “Quên mật khẩu” mở trang web. Báo rõ khi tài khoản đang gắn máy khác hoặc máy đang có tài khoản khác. Hướng dẫn lần đầu (đã có) thêm bước này.
- **Nhà cung cấp AI mới "PatternPilot Cloud"**, mặc định và duy nhất trong bản bán cho khách. Phần chọn nhà cung cấp và nhập khóa API **ẩn đi** trong bản thương mại, chỉ giữ cho bản nội bộ (cờ lúc build).
- Gọi AI qua `POST /ai/chat`. Vòng lặp tool hiện tại (gọi MCP, thẻ duyệt) giữ nguyên, chỉ đổi điểm gửi yêu cầu.
- **Thanh tài khoản** trên cùng: gói, hạn dùng, hạn mức còn lại; nút **Gia hạn** mở trang thanh toán trong trình duyệt.
- Thông báo rõ khi hết hạn hoặc hết hạn mức (không phải lỗi kỹ thuật như 503).
- Màn **Tài khoản** trong Cài đặt: email, gói, hạn dùng, máy đang gắn, Đăng xuất.
- Các chức năng local khác (task, file PDS, Optitex) không đổi.

## 7. Giới hạn cần chấp nhận

- App vẫn có thể bị sửa, nhưng **không dùng được AI nếu không có thuê bao**, nên bản crack gần như vô dụng.
- App **cần Internet** để dùng AI (vốn đã cần). Mất mạng thì vẫn xem lại được task cũ.
- Chi phí AI do mình chịu: phải giới hạn hạn mức và theo dõi mức dùng hằng ngày.
- Nội dung chat đi qua máy chủ của mình: cần điều khoản sử dụng và chính sách bảo mật.

## 8. Các giai đoạn

| Giai đoạn | Nội dung | Ước lượng |
|---|---|---|
| A | Web + API Node.js trên Hostinger: đăng ký/đăng nhập, quy tắc 1 tài khoản = 1 máy, gói và hạn dùng, `/api/me`, proxy AI (Gemini), đo mức dùng, trang quản trị gia hạn tay | 5–6 ngày |
| B | App: màn đăng nhập, nhà cung cấp "PatternPilot Cloud", thanh tài khoản, thông báo hết hạn/hết hạn mức, ẩn cài đặt khóa API | 3–4 ngày |
| C | Thanh toán PayOS (QR), webhook, nhắc gia hạn qua email | 2–3 ngày |
| D | Hoá đơn điện tử, báo cáo mức dùng cho khách, thêm Claude vào proxy | sau |

Sau giai đoạn A + B có thể bán được ngay với gia hạn thủ công.

## 9. Cần chủ sản phẩm quyết định

1. Tên và giá các gói, hạn mức AI mỗi gói (mỗi gói = 1 tài khoản = 1 máy).
2. Model AI dùng cho khách (Gemini Flash rẻ, Claude chính xác hơn nhưng đắt hơn), hoặc mỗi gói một model.
3. Tên miền hoặc tên miền phụ cho web trên Hostinger.
4. Pháp nhân nhận tiền (doanh nghiệp hoặc hộ kinh doanh) để đăng ký PayOS và xuất hoá đơn.
5. Hộp thư gửi email xác nhận và đặt lại mật khẩu (ví dụ `no-reply@` trên tên miền của anh).
