# Cài PatternPilot trên máy khác

## Máy nhận cần có

- Windows 10 hoặc 11, bản 64-bit.
- **Optitex 25 đã có license.** PatternPilot dùng chính bản Optitex trên máy đó, bộ cài không chứa Optitex.
- Khóa API của nhà cung cấp AI muốn dùng (Claude, Gemini, OpenAI...).

Máy nhận **không cần** cài Python hay Node.js, vì bộ cài đã có sẵn mọi thứ PatternPilot cần.

## Cài đặt

1. Chép file `PatternPilot Setup <phiên bản>.exe` sang máy nhận.
2. Bấm đúp để cài. Windows có thể hiện "Windows protected your PC" vì bộ cài chưa được ký số: bấm **More info** rồi **Run anyway**.
3. Mở PatternPilot từ biểu tượng trên Desktop.
4. Vào **Cài đặt**, chọn nhà cung cấp AI và nhập khóa API. Khóa được mã hoá và lưu trên máy đó.
5. Xem dòng trạng thái: **MCP** báo đã kết nối, **Optitex** báo đã tìm thấy. Nếu Optitex không cài ở thư mục mặc định, sửa đường dẫn trong Cài đặt.

## Dữ liệu được lưu ở đâu

- Cài đặt, lịch sử task: `%APPDATA%\PatternPilot\`
- Script, log và file PDS mới tạo: `%APPDATA%\PatternPilot\work\` (file mới nằm trong thư mục `results`)

## Tạo bộ cài (máy dev)

```powershell
.\scripts\dev.ps1 -Setup     # lần đầu
.\scripts\dev.ps1 -Package
```

Bộ cài được tạo ở `desktop-app\release\`.
