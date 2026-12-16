# Baseline tài nguyên AI — 14 ngày (06–16/12/2026, prod, chỉ đọc)

Nguồn: `kmc.llm_calls`, `kmc.budgets`, `kmc.tasks` (Supabase efjtciauswcucbteyxaa), truy vấn 16/12/2026 ~11:00 giờ VN. Chi phí = token × đơn giá đã xác minh (chưa đối soát hóa đơn, chưa tách credits).

## Tổng theo ngày
| Ngày | Lượt gọi | Chi phí (đ) | Bị chặn |
|---|---|---|---|
| 06/12 | 63 | 9.238 | 4 |
| 07/12 | 114 | 70.011 | 14 |
| 08/12 | 125 | 46.756 | 1 |
| 09/12 | 65 | 21.577 | 2 |
| 10/12 | 5 | 6.940 | 0 |
| 11/12 | 331 | 554.889 | 0 |
| 12/12 | 11 | 16.238 | 0 |
| 13/12 | 56 | 22.875 | 1 |
| 14/12 | 77 | 46.297 | 1 |
| 15/12 | 148 | 115.116 | 28 |
| 16/12 (đến ~11h) | 152 | 209.743 | 1 |
| **Cộng** | **1.147** | **1.119.680** | **52** |

## Theo agent / loại việc (top chi phí)
| Agent | Việc | Lượt | Lỗi | Chi phí (đ) | p95 |
|---|---|---|---|---|---|
| A01 | a01_native_assign | 205 | 2 | 288.788 | 40,5 s |
| A10 | exam_direct (thi) | 124 | 0 | 254.599 | 49,9 s |
| A10 | exam_judge (chấm thi) | 55 | 4 | 90.083 | 23,9 s |
| A01 | a01_native_review | 30 | 0 | 53.491 | 47,3 s |
| A07 | registry_lookup | 39 | 9 | 50.495 | 10,6 s |
| A01 | a01_brain | 19 | 7 | 46.401 | 67,3 s |
| A01 | a01_native_chat | 28 | 0 | 41.522 | 27,1 s |
| A04 | content_draft | 60 | 12 | 39.357 | 38,9 s |
| A04 | content_revision | 20 | 2 | 38.541 | 105,2 s |
| A10 | qa_review | 50 | 12 | 32.684 | 55,0 s |
| A01S | sales_reply | 12 | 1 | 1.241 | 5,6 s |
| A12 (GPT) | a12_sop_acceptance + a12_audit | 30 | 0 | 14.560 | 31,5 s |

- Học/thi/benchmark (P5: exam_direct, exam_judge, judge, grade) = **365.302 đ ≈ 33%** chi phí 14 ngày — nhóm RM đẩy ra cửa sổ đêm/chế độ Tiết kiệm.
- Claude Max (A01 V4 trên VPS, `mode = subscription`): 55 phiên, 40 không báo token, 2 lỗi → chỉ đo được **số phiên/thời lượng**, không đo được % quota theo agent.
- Việc đúng hạn (tasks 14 ngày, succeeded): A01 187/189, A10 190/192, A04 56/57, A07 39/42, A09 18/20, còn lại 100%.
- Trần hôm nay: ai:day 640.000 đ (đã dùng 209.743), ai:month 2.000.000 đ (đã dùng 1.128.536 → còn 871.464 cho 16 ngày ≈ 54.466 đ/ngày nếu chia đều). A13 20.000/ngày, A14 10.000/ngày (chưa phát sinh).
- Chưa có: số đầu ra được duyệt theo agent (quality_ok phần lớn null), số dư/credits thực của tổ chức API, số đo % Max. RM bắt đầu đo từ khi áp 0110 (SHADOW).

## Mục tiêu so sánh (chưa nghiệm thu)
Giảm ≥ 20% chi phí API / đầu ra đạt chuẩn, cùng đơn giá, khối lượng và độ khó tương đương, tính cả lỗi và sửa; không giảm tỷ lệ đạt, không làm xấu SLA Sales. Cần ≥ 1 tuần SHADOW + dữ liệu đạt chuẩn để so. Chưa có bằng chứng → **chưa nghiệm thu**.
