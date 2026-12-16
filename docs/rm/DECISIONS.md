# Quyết định — AI Resource Manager

- RM-01 (16/12): Không tạo agent/AI quản lý; điều phối bằng code (`src/rm/*`). Tái dùng `reserve_budget_v2`, kill switch, lease/dead-letter, notifications, audit sẵn có.
- RM-02: Hạn mức nền ngày lưu thành dòng `kmc.budgets` `ai:bg:<nguồn>:day` (approved_by `system:rm`), truyền như phạm vi tùy chọn vào giữ chỗ chỉ khi ENFORCE → nguyên tử, đối soát đúng một lần, restart không nhân đôi. Không đổi hàm giữ chỗ cũ.
- RM-03: Mặc định SHADOW sau khi áp 0110; chưa áp/không có dòng cài đặt → OFF. ENFORCE bật theo nhóm, chỉ CEO.
- RM-04: Cảnh báo 50/75/90/100% dùng kind mới `rm_fund_alert` (chỉ trong KMC, không email). Cảnh báo 80/100% `budget_alert` cũ giữ nguyên.
- RM-05: Không quy đổi % Max sang tiền; số đo Max chỉ từ statusLine (VERIFIED) hoặc nhập tay có hạn (MANUAL). Không có số đo → hoãn batch Max, không chuyển sang API.
- RM-06: Phiên A01 V4 (Max) gate ở lượt công cụ đầu; chưa phân biệt issue CEO giao với routine → khuyến nghị chưa ENFORCE nhóm `max`.
- RM-07 (16/12 11:32–11:33): CEO duyệt PR #40 + áp 0110 prod (backup `kmc_bak_20261216.org_settings_pre0110`, ghi `kmc_meta.migrations`); chế độ SHADOW. CEO xác nhận tổ chức API Anthropic của KMC liên kết 100 USD credits/tháng của gói Max → ghi `credits.anthropic_api.linked_max_credits=true` (MANUAL). Chưa đặt `credits_only_verified` (chưa xác nhận không có auto-reload/credits mua thêm) nên báo cáo vẫn tính tiền thật ngoài credits là "chưa xác định".
- Chờ CEO: tạo `RM_QUOTA_INGEST_SECRET` trên Vercel nếu dùng bộ thu; nhập số dư credits Anthropic còn lại + ngày hết chu kỳ, số dư OpenAI; xác nhận đã tắt auto-reload/không có credits mua thêm; chọn nhóm ENFORCE sau ≥ 1 tuần SHADOW.
