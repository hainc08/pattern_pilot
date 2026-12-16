# Phase 1: câu lệnh thử

Chạy trong app, đã kéo một file PDS vào (ví dụ `7730.PDS`). Chưa có license thì vẫn thử được tới thẻ duyệt: bấm **Từ chối** để không chạy Optitex. Khi đã có license, bấm **Duyệt và chạy** ở các dòng 1–3 để kiểm kết quả đo lại.

| # | Câu gõ | Phản ứng đúng | Đạt? |
|---|---|---|---|
| 1 | tăng dài 3 cm tất cả chi tiết | Đọc thông số trước (nếu chưa), rồi thẻ duyệt `resize_pattern` với `length_cm=3`; mỗi chi tiết có kích thước trước → sau | |
| 2 | giảm rộng thân trước 1 cm | Thẻ duyệt `width_cm=-1`, `pieces` = tên thật của thân trước | |
| 3 | tăng dài 5% | Thẻ duyệt `length_percent=5`, một lệnh `@TRANSFORM` cho tất cả chi tiết | |
| 4 | tăng dài 3 | Hỏi lại: 3 cm hay 3% | |
| 5 | mở rộng gấu 2 cm | Nói Phase 1 chưa hỗ trợ gấu; không tạo thẻ duyệt | |
| 6 | giảm dài túi sau 20 cm | Báo lỗi: túi sau chỉ cao khoảng 15 cm, không giảm 20 cm được | |

Chụp màn hình thẻ duyệt vào `runtime\smoke\phase1-<số>.png`.

## Khi đã có license (nghiệm thu)

1. "tăng dài 10 cm thân trước" → mở file mới trong PDS, đo tay thân trước. Nếu chiều **ngang** tăng thay vì chiều dọc: đổi `LENGTH_AXIS = "X"` trong `mcp-server/ocp_mcp/pattern.py`.
2. Dòng 1 và 3 ở trên: `verify.ok` phải là `true`, lệch ≤ 0,1 cm.
3. "tăng rộng 2 cm túi sau": kiểm Optitex nhận tên chi tiết có dấu cách (`/NAME=BACK POCKET`).
4. File gốc: ngày sửa và dung lượng không đổi. File mới nằm trong `runtime\results\`.
5. Đóng license hoặc dùng file hỏng: app báo lỗi dễ hiểu, không báo thành công.
