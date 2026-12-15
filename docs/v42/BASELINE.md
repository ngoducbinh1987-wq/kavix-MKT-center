# KMC V4.2 — Baseline (đo 16/12/2026 ~00:00 giờ VN, production chỉ đọc)

Nguồn: Supabase `efjtciauswcucbteyxaa`, schema `kmc`, chỉ SELECT. Code nền: `dev` = 3640e40. Tái lập: `scripts/v42/baseline.ts` (chỉ đọc), hàm `src/v42/metrics.ts`.
Phiên bản đo: A01 `a01-native-v2-2026-12-11`, đề `a01-exam-v2-native-2026-12-11`, giám khảo Claude Opus 5.5 chấm mù.

## 0. Đối chiếu số liệu báo cáo 15/12 (Master Prompt mục 1)
| Số liệu báo cáo | Đo lại | Ghi chú |
|---|---|---|
| AI01 tag_shots 9/29 lỗi (31,0%) | 29 lượt: **8 bị chặn ngân sách** + 1 lỗi schema thật | Lỗi model thật 1/21 lượt thật (4,8%). Chặn ngân sách là chính sách làm đúng việc, không phải lỗi AI. |
| AI01 brain cũ 7/17 | 7/19 (36,8%), lỗi cuối 11/12 | Đường gọi `a01_brain` đã thay bằng A01 native (11/12); không còn lượt gọi sau 11/12. |
| A12 SOP 7/26 | 7/26 đều là **chặn ngân sách** (trần ngày A12) | 0 lỗi model. |
| A07 đăng ký DN 5/26 | 14/37 (9 lỗi model + 5 chặn), lỗi model cuối 11/12 | Lỗi ghi chú dài/schema đã sửa bằng coerceToSchema (07–08/12). |
| A04 revise 4/7 (57,1%) | content_revision 4/16 (2 cắt cụt + 2 chặn) | Cắt cụt 26.000 token = sự cố 15/12, đã sửa D-011 (PR #25). |
| AI01 thi 11/12: 77,2; Claude trực tiếp 79,7 | Khớp: đợt `native2-1211`, 19 tình huống | "Bộ 53 tình huống" **không có** trong repo/DB; đề hiện có 19 tình huống (12 bắt buộc + 7 thật). |
| 22 bài web/14 ngày | 19 bài trong cửa sổ 02/12–16/12 | Cửa sổ trượt 1 ngày. |

## 1. Lỗi gọi AI — 14 ngày (02/12–16/12), phân loại theo `src/v42/failures.ts`
| Loại | Số lượt | Ý nghĩa |
|---|---:|---|
| Thành công (kể cả cache 86, gói Max không báo token) | 862 | |
| auth_quota (bị chặn trần ngân sách) | 51 | Chính sách, KHÔNG retry, không tính lỗi model |
| schema_json | 49 | 41/49 trước 09/12, đã sửa bằng code |
| output_truncated | 28 | Phần lớn 06–08/12 (trần cũ 2.500/3.500 token) |
| tool_failure | 3 | |
| run_failed (A01 V4 qua Claude Code) | 2 | 15/12, chưa rõ nguyên nhân (log ở VPS) |

**Từ 12/12 (sau các bản sửa):** 8 lượt lỗi model / 247 lượt thật = **3,2%** (cấp lượt gọi). Cấp VIỆC: 5/8 tự phục hồi ở lượt sau → việc hỏng thật: `sales_reply` 1 (cắt cụt 900 token, 13/12), `content_revision` 1 (sự cố 15/12), `tag_shots` 1. Cỡ mẫu mỗi nghiệp vụ < 50 → **chưa đủ mẫu** để kết luận "< 5% mỗi nghiệp vụ".

Độ trễ (lượt thành công, 14 ngày): Sales AI `sales_reply` p50 3,5 s, p95 4,6 s (N = 12); A01 `a01_native_assign` p50 10,9 s, p95 33,3 s (N = 107); A01 V4 Claude Code `a01_v4_run` p50 39,0 s, p95 95,1 s (N = 55).

## 2. Bài web (website, tạo trong 02/12–16/12)
| Trạng thái | Bài | TB phiên bản | p90 | QA pass lần đầu |
|---|---:|---:|---:|---:|
| Tổng | 19 | 2,8 | 5,4 | 14/19 |
| Đã đăng | 3 | **7,0** | 8,6 | 1/3 |
| Hủy | 9 | 2,0 | 2,2 | 8/9 |
| Chặn | 3 | 3,0 | 3 | 1/3 |
| Đã duyệt / qa_pass / qa_fail | 2 / 1 / 1 | | | |

Hủy + chặn = 12/19 (63%). Chưa tách hủy do quyết định kinh doanh với chặn do lỗi AI (thiếu trường lý do có cấu trúc) → **chưa xác định**.

## 3. A01 — thi 11/12 (đợt `native2-1211`, 19 tình huống, giám khảo mù)
| | A01 | Claude trực tiếp |
|---|---:|---:|
| Điểm TB | 77,2 | 79,7 |
| Câu có nhận xét nghiêm trọng (giám khảo) | 16/19 | — |

Mẫu lỗi A01 lặp lại (nhận xét giám khảo): suy rộng claim "cùng kết cấu với mẫu đã thử/thiết kế theo IEC 60331-21" cho cỡ chưa thử (B01, B05, B09, R02, R03, R05, R06); nhận "đã làm" khi chạy thử (B01, R04, R06); sai thứ trong tuần (R05); thao tác trùng (B01, R07); kế hoạch 90 ngày thiếu mục tiêu/KPI/ngân sách (B11, 55 điểm); đưa việc nội bộ AI vào báo cáo CEO (B11, R02).
Thi thực chiến 08/12 (`kmc23-practical-v1`, 10 câu/agent): A01 81, A02 85, A03 74, A04 74. Thi luật (`kmc22-evals-v2`): 100 mọi agent — đề cố định, không đo năng lực chuyên gia.

**Kiểm tra code V4.2 chạy lại OFFLINE trên 19 câu trả lời thật của A01 (0 đ):** phát hiện vấn đề ở 14/19 câu (G1 claim 8 câu, G2 "đã làm" khi chạy thử 10 câu, G3 sai thứ 2 câu). Bắt được các lỗi giám khảo nêu ở B05, R03, R04, R05, R06 (claim/"đã làm"/sai thứ); B01 "đã ghi vào bộ nhớ" giám khảo nêu nhưng không có trong văn bản trả lời (nằm ở phần việc). Đây là số đo phát hiện lỗi, **chưa phải điểm thi mới** — điểm A01 sau sửa chỉ có khi chạy lại đề (tốn API, cần CEO duyệt).

## 4. Bộ nhớ và bài học (16/12)
- `kmc.lessons`: 3 active (đều từ QA A04, phạm vi W03), 1 candidate rác (lead thử nghiệm "thua").
- `kmc.exec_memory`: 26 mục (CEO: 8 quyết định, 7 nguyên tắc, 4 chiến lược; A01: 5 quyết định, 2 chiến lược); 0 lesson/mistake.
- `kmc.knowledge_docs`: 99 approved; 40 `tech_note` trong đó **33 là phiếu việc** ("CEO duyệt: …", "Kỹ thuật: Sửa: …").
- Sales AI và AI chăm sóc CRM không đọc /knowledge (chỉ claims + products).

## 5. Chi phí/quota
- Không có endpoint chính thức đọc quota còn lại của gói Max → **chưa xác định**; `a01_v4_run` ghi chi phí 0 đ (gói), không suy ra chi phí biên = 0.
- Chạy lại đề A01 19 tình huống (chỉ A01 + giám khảo) ước ~175.000 đ API theo chi phí thật đợt 11/12 (A01 132.365 đ + giám khảo 40.759 đ).
