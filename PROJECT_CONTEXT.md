# PROJECT CONTEXT — Optitex Fashion AI Agent

## 1. Chỉ thị dành cho Claude Code

Bạn đóng vai trò Senior Software Architect, AI Agent Engineer và CAD Automation Engineer. Hãy đọc tài liệu này và khảo sát repository hiện tại trước khi sửa ứng dụng.

- Kiểm tra README, cấu trúc source, dependencies, database, UI, API, agent, MCP server và cơ chế tích hợp Optitex hiện có.
- Xác định chức năng đã hoạt động, chức năng còn thiếu và những điểm không phù hợp với mục tiêu mới.
- Kế thừa kiến trúc và công nghệ hiện tại nếu phù hợp; không mặc định viết lại ứng dụng hoặc thay đổi framework.
- Không xóa chức năng, ghi đè dữ liệu, thay đổi schema phá vỡ tương thích hoặc thực hiện migration nguy hiểm khi chưa được phê duyệt.
- Trước khi sửa code, trình bày hiện trạng, gap analysis, danh sách file dự kiến sửa, kế hoạch triển khai và tiêu chí nghiệm thu. Chờ xác nhận kế hoạch.
- Không giả định Optitex O/25 có API/SDK hoặc hỗ trợ một thao tác cụ thể nếu chưa có bằng chứng từ tài liệu, môi trường thực tế hoặc code hiện tại.

## 2. Bối cảnh và mục tiêu nghiệp vụ

Khách hàng muốn xây dựng ứng dụng AI Agent kết nối với Optitex O/25 để chỉnh sửa rập may mặc có sẵn và tạo mẫu thiết kế mới. Giai đoạn đầu tập trung vào quần bò (Jeans).

Đây là AI-powered CAD Automation, không phải AI Image Generator. AI không cần tự thiết kế rập hoàn chỉnh từ ảnh trong MVP. Mục tiêu là hiểu yêu cầu của người thiết kế, sử dụng kiến thức chuyên ngành đã được định nghĩa và điều khiển Optitex thực hiện chính xác các thao tác chỉnh sửa.

Khách hàng dự kiến bổ sung dần kiến thức thiết kế theo từng dòng sản phẩm. Người dùng có thể chọn quy tắc có sẵn, nhập thông số tăng giảm theo cm và bổ sung chỉ dẫn bằng ngôn ngữ tự nhiên. Kỳ vọng dài hạn là độ chính xác gần 100% so với người thiết kế mẫu thông thường; đây là kỳ vọng, không phải kết quả đã được xác nhận.

## 3. Phạm vi MVP — Jeans

Ưu tiên kiểm chứng và triển khai theo thứ tự:

1. Kết nối ứng dụng với Optitex O/25 và xác định trạng thái kết nối.
2. Mở hoặc xác định mẫu rập quần bò gốc.
3. Đọc được thông tin hình học và đối tượng cần chỉnh sửa, trong phạm vi integration thực sự hỗ trợ.
4. Tăng/giảm chiều dài quần.
5. Tăng/giảm chiều rộng quần, bao gồm các trường hợp gấu và sườn khi đã có quy tắc được xác nhận.
6. Kiểm tra kết quả và lưu thành mẫu mới, không ghi đè mẫu gốc.
7. Cho phép người thiết kế bổ sung và quản lý quy tắc chỉnh sửa.

Các hạng mục như cạp, đùi, đũng, túi, thay đổi form dáng là ứng viên mở rộng, chưa phải yêu cầu MVP đã chốt. Không triển khai tự động tạo rập từ ảnh, thiết kế hoàn toàn tự động hoặc các dòng sản phẩm khác trước khi luồng Jeans cơ bản hoạt động ổn định.

## 4. Kiến trúc mục tiêu (đề xuất, điều chỉnh theo repository)

```text
Designer / Web UI
       |
       v
AI Agent — Intent Parser / Planner
       |
       +---- Product Knowledge Base / Rule Registry
       |
       v
Structured Modification Plan
       |
       v
Validation + User Approval
       |
       v
Optitex Adapter / MCP Server
       |
       v
Optitex O/25 — Pattern Operations
       |
       v
Result Verification / Save As / Audit Log
```

- AI Agent: hiểu yêu cầu, tìm quy tắc phù hợp, lập kế hoạch có cấu trúc, hỏi lại khi thiếu dữ liệu.
- Knowledge Base: lưu thuật ngữ, ánh xạ đối tượng rập, quy tắc chỉnh sửa và ví dụ theo dòng sản phẩm.
- Execution layer: thực thi các thao tác đã được định nghĩa và kiểm tra. Không để LLM tự sinh rồi chạy code hoặc lệnh tùy ý trên máy người dùng.
- Optitex Adapter: cô lập chi tiết tích hợp với CAD; cung cấp capability discovery và kết quả thực thi có cấu trúc.
- MCP: ưu tiên khảo sát như giao diện tool giữa agent và adapter. MCP không tự tạo ra khả năng điều khiển CAD; vẫn cần cơ chế tích hợp Optitex thực tế.

## 5. Knowledge Base theo dòng sản phẩm

Khách hàng muốn mỗi dòng sản phẩm có bộ kiến thức riêng và có thể bổ sung liên tục. Ví dụ cấu trúc logic (không bắt buộc dùng filesystem nếu ứng dụng đã có database):

```text
knowledge/
  jeans/
    terminology.json
    rules/
    templates/
    examples/
  trousers/
  shirts/
  jackets/
```

Chỉ cần hiện thực Jeans trong MVP. Mỗi quy tắc nên có ID, tên hiển thị tiếng Việt, từ đồng nghĩa, dòng sản phẩm, phiên bản, trạng thái draft/approved, đối tượng rập đích, tham số và đơn vị, điều kiện áp dụng, phương pháp chỉnh sửa, ràng buộc, tiêu chí kiểm tra và ví dụ.

Ví dụ bản ghi minh họa, chưa phải quy tắc kỹ thuật đã được khách hàng duyệt:

```json
{
  "rule_id": "JEANS_LENGTH_ADJUST",
  "product_type": "jeans",
  "name": "Điều chỉnh chiều dài quần",
  "aliases": ["tăng chiều dài quần", "giảm chiều dài quần"],
  "version": 1,
  "status": "draft",
  "parameters": [{"name": "delta_cm", "type": "number", "unit": "cm"}],
  "target_mapping": null,
  "execution_method": null,
  "validation_rules": [],
  "requires_expert_approval": true
}
```

Không tự suy diễn phương pháp chỉnh sửa rập từ tên quy tắc. Chuyên gia thiết kế phải xác định đối tượng, điểm, đường, hướng dịch chuyển, quan hệ giữa các chi tiết và cách đo. Chỉ quy tắc approved, có mapping hợp lệ và phương pháp thực thi được hỗ trợ mới được phép chạy thật.

## 6. Quản lý kiến thức và dạy AI

Đề xuất bổ sung chức năng để chuyên gia thiết kế:

- Tạo và quản lý dòng sản phẩm, thuật ngữ, quy tắc, mẫu gốc và ví dụ.
- Chỉnh sửa quy tắc, nhập thông số, mô tả thao tác và điều kiện áp dụng.
- Gắn quy tắc với đối tượng thực tế trong rập khi integration hỗ trợ.
- Kiểm thử trên mẫu thử, so sánh trước/sau và phê duyệt quy tắc.
- Quản lý phiên bản và lịch sử thay đổi.

“Dạy AI” trong MVP được hiểu là bổ sung kiến thức và quy tắc có thể truy xuất, không mặc định fine-tune mô hình. Có thể dùng tìm kiếm theo metadata, keyword hoặc RAG nếu cần; không bắt buộc vector database ngay từ đầu.

## 7. Luồng người dùng

1. Chọn dòng sản phẩm Jeans.
2. Chọn mẫu thiết kế gốc hoặc mẫu đang mở trong Optitex.
3. Chọn quy tắc chỉnh sửa và nhập thông số, hoặc nhập yêu cầu tự nhiên.
4. AI phân tích yêu cầu, tìm quy tắc và kiểm tra dữ liệu còn thiếu.
5. Hiển thị kế hoạch: đối tượng, thông số trước/sau dự kiến, đơn vị, thao tác và cảnh báo.
6. Người dùng xác nhận.
7. Adapter thực hiện trên bản sao mẫu gốc hoặc working copy an toàn.
8. Kiểm tra kết quả thực tế, hiển thị lỗi nếu có và lưu mẫu mới khi thành công.

Ví dụ: “Dùng mẫu JEANS-001, tăng chiều dài 3 cm và mở rộng gấu 2 cm, giữ nguyên các thông số khác.”

AI phải hỏi lại nếu chưa rõ 2 cm là tổng chu vi gấu, bề rộng đo phẳng hay mức dịch chuyển từng đường rập; không tự chia đều 2 cm cho các chi tiết. Tương tự, cần làm rõ size, chi tiết trước/sau và cách đo khi có ảnh hưởng tới kết quả.

## 8. Hợp đồng dữ liệu Agent → Execution

Ví dụ kế hoạch minh họa, không phải API Optitex có thật:

```json
{
  "product_type": "jeans",
  "source_pattern_id": "JEANS-001",
  "output_pattern_name": "JEANS-001-V2",
  "operations": [
    {"rule_id": "JEANS_LENGTH_ADJUST", "delta_cm": 3},
    {"rule_id": "JEANS_HEM_ADJUST", "delta_cm": 2, "measurement_basis": null}
  ],
  "preserve_unaffected_dimensions": true,
  "status": "needs_clarification"
}
```

Schema thực tế phải có validation, phiên bản quy tắc, đối tượng đích đã resolve, đơn vị, điều kiện thực thi, approval và trạng thái. Không cho phép chạy kế hoạch khi còn tham số bắt buộc chưa xác định.

## 9. Optitex Integration / MCP

Khảo sát tài liệu và môi trường O/25 hiện có để xác định cơ chế được hỗ trợ: API/SDK chính thức, automation interface, plugin hoặc phương án tích hợp khác. Nếu chỉ có UI automation, đánh giá độ ổn định, giới hạn và khả năng xác minh kết quả trước khi chọn. Không tự khẳng định có SDK hay endpoint.

Các tool sau chỉ là hợp đồng nội bộ đề xuất, không phải API có sẵn của Optitex:

| Tool | Trách nhiệm |
| --- | --- |
| get_capabilities | Trả về khả năng thực sự được adapter hỗ trợ |
| get_connection_status | Kiểm tra kết nối |
| inspect_pattern | Đọc mẫu, chi tiết, đối tượng và kích thước khả dụng |
| validate_plan | Kiểm tra kế hoạch và quy tắc |
| apply_modification | Thực thi thao tác đã duyệt trên working copy |
| verify_result | Đo/đọc lại kết quả thực tế |
| save_as | Lưu mẫu mới |

Nếu thao tác chưa hỗ trợ, trả về UNSUPPORTED_CAPABILITY; không báo thành công giả. Có thể tạo mock adapter để test UI/agent, nhưng phải phân biệt rõ MOCK và REAL trên giao diện, log và test report.

## 10. Yêu cầu UI (đề xuất)

Tận dụng UI hiện tại, bổ sung các khu vực còn thiếu:

- Workspace: trạng thái Optitex, dòng sản phẩm, mẫu gốc, thông tin mẫu.
- AI Chat / Command: nhập yêu cầu tự nhiên và hỏi đáp làm rõ.
- Quick Modification: chọn quy tắc, nhập số cm, xem kế hoạch.
- Knowledge Management: quản lý thuật ngữ, quy tắc, ví dụ, trạng thái phê duyệt.
- Execution Result: trạng thái, thông số trước/sau thực tế, lỗi, đường dẫn mẫu mới nếu có.

## 11. An toàn và kiểm tra kết quả

- Bảo toàn mẫu gốc; không overwrite mặc định.
- Chuẩn hóa đơn vị cm/mm theo quy ước đã xác nhận của adapter.
- Kiểm tra mapping, giới hạn thông số, phiên bản mẫu và quy tắc trước khi chạy.
- Kiểm tra lại kích thước thực tế sau thao tác; các kiểm tra hình học, đường may liên quan và tính nhất quán giữa chi tiết phải do chuyên gia xác định và phụ thuộc khả năng đọc dữ liệu của adapter.
- Khi lỗi giữa chừng, không đánh dấu thành công; giữ mẫu gốc và báo trạng thái working copy. Chỉ cam kết rollback nếu cơ chế đó đã được kiểm chứng.
- Ghi audit log: yêu cầu, plan, rule version, thao tác, kết quả và lỗi. Không ghi API key hoặc dữ liệu nhạy cảm không cần thiết.
- Giới hạn quyền tool và đường dẫn file; không cho phép thực thi shell tùy ý từ nội dung chat.

## 12. Tiêu chí nghiệm thu MVP (đề xuất)

| ID | Kịch bản | Kết quả mong muốn |
| --- | --- | --- |
| AC-01 | Kiểm tra kết nối O/25 | Hiển thị trạng thái thật, không giả lập thành công |
| AC-02 | Tăng chiều dài 3 cm bằng quy tắc đã duyệt | Kích thước đo lại đạt mục tiêu trong dung sai do khách hàng xác nhận |
| AC-03 | Giảm chiều dài theo tham số | Thực thi và xác minh đúng chiều thay đổi |
| AC-04 | Yêu cầu mở rộng gấu không rõ cách đo | Hỏi lại, không thực thi |
| AC-05 | Quy tắc chưa phê duyệt hoặc thiếu mapping | Chặn thực thi và giải thích |
| AC-06 | Lưu mẫu mới | Mẫu mới tồn tại, mẫu gốc không thay đổi |
| AC-07 | Adapter lỗi hoặc không hỗ trợ | Hiển thị lỗi thật, không báo thành công |
| AC-08 | Thêm quy tắc Jeans mới | Có thể lưu, kiểm thử và phê duyệt mà không cần sửa prompt lõi |

Đo độ chính xác bằng bộ mẫu và yêu cầu được chuyên gia thiết kế xác nhận. Phân biệt độ chính xác hiểu lệnh, chọn quy tắc, thực thi hình học và xác minh đầu ra. Chưa đặt ngưỡng dung sai hay cam kết 100% khi chưa có dữ liệu thực nghiệm.

## 13. Roadmap

- P0 — Audit repository và feasibility spike: chứng minh ít nhất một thao tác chỉnh sửa thật trên Optitex O/25, hoặc báo rõ blocker.
- P1 — Jeans vertical slice: mẫu gốc → một quy tắc chiều dài → xác nhận → thực thi → đo lại → lưu mẫu mới.
- P2 — Mở rộng chiều rộng, gấu, sườn theo quy tắc đã được chuyên gia duyệt; quản lý knowledge base.
- P3 — Tăng số lượng mẫu, quy tắc, trường hợp ngoại lệ và kiểm thử hồi quy.
- P4 — Mở rộng dòng sản phẩm khác sau khi Jeans đạt tiêu chí nghiệm thu.

## 14. Deliverables yêu cầu Claude Code

Sau khi khảo sát, cung cấp báo cáo AS-IS / TO-BE, gap analysis, phương án tích hợp có bằng chứng, blocker, kế hoạch theo phase, file cần sửa và test plan. Phân biệt rõ những gì đã xác minh với giả định. Sau khi được duyệt, triển khai từng phase nhỏ, chạy test hiện có và test mới, cập nhật README, hướng dẫn cấu hình và báo cáo kết quả thực tế. Không đánh dấu hoàn thành integration nếu chỉ chạy mock.

## 15. Các điểm cần xác nhận với khách hàng

- File rập mẫu Jeans, định dạng file, size và cách định danh chi tiết rập.
- Quy tắc kỹ thuật thực tế cho chiều dài, chiều rộng, gấu, sườn; cách đo và dung sai.
- Cơ chế tích hợp được cấp phép trong Optitex O/25 và môi trường test.
- Quy tắc đặt tên mẫu mới, thư mục lưu và yêu cầu phê duyệt.
- Phạm vi chỉnh sửa đồng thời nhiều chi tiết hoặc nhiều size.

Tài liệu này tổng hợp hai đoạn trao đổi khách hàng. Kiến trúc, schema, MCP tools, UI, tiêu chí nghiệm thu và roadmap là đề xuất triển khai, cần kiểm chứng với source code và khách hàng. Chưa có repository hoặc tài liệu SDK để xác nhận khả năng tích hợp thực tế.
