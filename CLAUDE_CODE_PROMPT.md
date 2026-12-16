# Prompt khởi động cho Claude Code

Hãy đọc toàn bộ `PROJECT_CONTEXT.md` ở thư mục root của repository. Đây là định hướng nghiệp vụ mới của ứng dụng AI Agent tích hợp Optitex O/25, tập trung vào chỉnh sửa mẫu quần bò có sẵn.

Trước tiên, chỉ thực hiện khảo sát, chưa sửa code:

1. Phân tích source code, kiến trúc, UI, API, database, AI Agent, MCP và Optitex integration hiện tại.
2. Đối chiếu với PROJECT_CONTEXT.md; lập bảng chức năng hiện tại, yêu cầu mới, gap, file liên quan và mức ưu tiên.
3. Xác định khả năng điều khiển Optitex thật sự đã có. Phân biệt real integration, mock và giả định. Nếu chưa đủ bằng chứng, nêu blocker và đề xuất feasibility spike.
4. Đề xuất phương án chỉnh sửa tối thiểu, kế thừa source hiện tại. Ưu tiên vertical slice: mở mẫu Jeans gốc → tăng chiều dài theo quy tắc đã duyệt → kiểm tra kết quả → lưu mẫu mới.
5. Đề xuất cấu trúc knowledge base theo dòng sản phẩm, cơ chế quản lý quy tắc và luồng AI tạo kế hoạch có cấu trúc trước khi thực thi.
6. Trình bày roadmap, danh sách file dự kiến sửa, ảnh hưởng database/API/UI, test plan và các câu hỏi cần xác nhận.

Không tự ý viết lại ứng dụng, không giả định Optitex có API chưa được xác minh, không báo thành công khi chỉ chạy mock, không ghi đè mẫu gốc. Hãy trả lời báo cáo bằng tiếng Việt và chờ tôi phê duyệt kế hoạch trước khi sửa source code.
