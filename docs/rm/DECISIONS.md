# Quyết định — AI Resource Manager

- RM-01 (16/12): Không tạo agent/AI quản lý; điều phối bằng code (`src/rm/*`). Tái dùng `reserve_budget_v2`, kill switch, lease/dead-letter, notifications, audit sẵn có.
- RM-02: Hạn mức nền ngày lưu thành dòng `kmc.budgets` `ai:bg:<nguồn>:day` (approved_by `system:rm`), truyền như phạm vi tùy chọn vào giữ chỗ chỉ khi ENFORCE → nguyên tử, đối soát đúng một lần, restart không nhân đôi. Không đổi hàm giữ chỗ cũ.
- RM-03: Mặc định SHADOW sau khi áp 0110; chưa áp/không có dòng cài đặt → OFF. ENFORCE bật theo nhóm, chỉ CEO.
- RM-04: Cảnh báo 50/75/90/100% dùng kind mới `rm_fund_alert` (chỉ trong KMC, không email). Cảnh báo 80/100% `budget_alert` cũ giữ nguyên.
- RM-05: Không quy đổi % Max sang tiền; số đo Max chỉ từ statusLine (VERIFIED) hoặc nhập tay có hạn (MANUAL). Không có số đo → hoãn batch Max, không chuyển sang API.
- RM-06: Phiên A01 V4 (Max) gate ở lượt công cụ đầu; chưa phân biệt issue CEO giao với routine → khuyến nghị chưa ENFORCE nhóm `max`.
- Chờ CEO: duyệt PR + áp 0110 prod; tạo `RM_QUOTA_INGEST_SECRET` trên Vercel nếu dùng bộ thu; nhập số dư/credits Anthropic & OpenAI và xác minh tổ chức API có liên kết credits Max hay không; chọn nhóm ENFORCE sau ≥ 1 tuần SHADOW.
