# Bằng chứng chạy thử thật 12 SOP — 13/12/2026

Môi trường: production (Vercel dev = 5140bc6, Supabase efjtciauswcucbteyxaa), Paperclip VPS, A01 = "A01 CMO Max 2" (Claude Max qua Claude Code, chi phí biên 0 đ).
Cách chạy: "Run now" từng routine Paperclip (routine vẫn **paused**, chưa kích hoạt lịch chính thức). Mỗi lượt A01 tạo nhiệm vụ V4, làm việc bằng công cụ, tự chấm `cham_diem_sop`, cập nhật issue Paperclip.
Nhật ký gốc: `kmc.work_items`, `kmc.work_item_log`, `kmc.audit_logs` (action `v4.a01.tool`, hệ thống ghi), comment issue Paperclip.

## 1. Kết quả từng lượt (giờ Việt Nam)

| SOP | Issue Paperclip | Nhiệm vụ KMC | Trạng thái | Việc A01 đã làm (theo nhật ký công cụ) |
|---|---|---|---|---|
| SOP-03/04 | KAV-76 (11:08), KAV-80 (11:26) | #5 | COMPLETED | Đọc số quảng cáo 7 ngày; Facebook 144.889 đ, 17 hội thoại (8.523 đ/hội thoại); hôm nay 24.502/100.000 đ. Không có lãng phí đủ căn cứ để dừng. Google 0 hiển thị từ 12/12, chưa đồng bộ. **Sai**: báo "số dư Meta 22.531 đ sắp hết" — đó là khoản chi chưa thanh toán (balance), còn lại trước giới hạn chi ~674.000 đ (CEO đối chiếu Ads Manager). Đã sửa công cụ xem_quang_cao. Lượt KAV-76 chưa tạo nhiệm vụ (đã sửa mô tả routine). |
| SOP-05 | KAV-77 (11:11) | #2 | COMPLETED | Kết luận toàn bộ tín hiệu mới: 2 cơ hội thành lead (giao Sales tự động), ~28 theo dõi, ~14 bỏ qua. Tín hiệu mới quá 48 giờ: 35 → 0. Không liên hệ khách. |
| SOP-06 | KAV-78 (11:20) | #3 | COMPLETED | Ghi bước tiếp theo + hạn cho 18/18 lead đang mở, giao Sales xử lý trước 15:00. Lead thiếu bước tiếp theo: 18 → 0. |
| SOP-07 | KAV-79 (11:26) | #4 | COMPLETED | Đối soát tuần 07–13/12: Facebook 144.889 đ (6,2% trần tháng), Google 0 đ, AI tháng 744.102 đ (37,2% trần), phát sinh V4 0 đ. Ghi 12/12 vượt trần ngày 2.434 đ. |
| SOP-12 | KAV-81 (11:30) | #7 | COMPLETED | Báo cáo ngày. **Lỗi**: chép "CRM 0 lead/30 ngày" từ nhiệm vụ PoC cũ (CRM thực có 18 lead mở). Đã sửa hướng dẫn A01 (9a3b872 + mô tả routine). |
| SOP-02 | KAV-82 (11:31) | #8 | COMPLETED | Rà nhiệm vụ mở; chạy lại việc QA W03 đang chặn theo ghi chú CEO (gỡ mã HOME-KV075X2LZ). |
| SOP-01 | KAV-83 (11:31) | #9 | PENDING_APPROVAL (đúng cổng) | Lập kế hoạch tháng 12 từ số thật, xin CEO duyệt (requires_ceo). A02 UNAVAILABLE vì hết trần ngày → chuyển CEO quyết (fail closed). **Lỗi**: Paperclip từ chối `in_review` (422) → issue kẹt; đã sửa `cap_nhat_issue` (ghi blocked "Chờ duyệt"). |
| SOP-09 | KAV-84 (11:36) | #10 | COMPLETED | Đọc GSC 30 ngày, chọn từ khóa ưu tiên "cáp không chứa halogen". Bài liên quan đang blocked; chưa soạn nháp mới (A01 tự ghi chưa đủ yêu cầu). |
| SOP-10 | KAV-85 (11:37) | #11 | COMPLETED | Đọc 50 tín hiệu 7 ngày (0 thiếu nguồn); nêu 3 dự án cần theo dõi có nguồn. |
| SOP-11 | KAV-86 (11:38) | #12 | COMPLETED | Chọn 6 đại lý đã xác minh MST, giao Sales (hạn 20/12). Chưa đại lý nào được duyệt liên hệ. |
| SOP-08 | chưa chạy | — | — | Lượt SOP-08 là lượt xin A02 nghiệm thu; trần A02 13/12 đã dùng 1.757/2.500 đ. |

## 2. Chuỗi sự kiện n8n → Paperclip
- 11:15: KMC phát hiện `E-LEAD-QUA-SLA` (SOP-06), N08 lấy và gửi tới webhook routine R-SU-KIEN. Paperclip trả 409 "Routine trigger is not active" vì routine đang paused (đúng thiết kế). KMC ghi `attempts = 1`, lỗi "Paperclip trả lỗi". Chuỗi chạy thông; chỉ chờ kích hoạt.

## 3. Điều kiện nghiệm thu đo trên số thật (sau các lượt chạy)
| Điều kiện | Trước | Sau |
|---|---|---|
| SOP-05: tín hiệu mới quá 48 giờ | 35 | 0 |
| SOP-05: cơ hội thiếu nguồn/Sales/bước tiếp theo | 2 | 0 |
| SOP-06: lead mở thiếu Sales/bước tiếp theo/hạn | 18 | 0 |
| SOP-06: lead quá SLA mà Sales **chưa liên hệ** | 6 | 6 (A01 không được liên hệ khách; chờ Sales) |
| SOP-01: kế hoạch tháng có CEO duyệt | 0 | 0 (chờ CEO) |

Việc kinh doanh cần người: 18 lead đang mở, **0 lead Sales đã ghi liên hệ** (`first_contact_at`), 6 lead quá SLA.

## 4. Sửa sau khi chạy
- 5140bc6 (production 11:23): điều kiện nghiệm thu đo bằng SQL + rollback/thử lại cho 12 SOP; A02 đọc nhật ký công cụ do hệ thống ghi, đầu ra thật, luật cổng duyệt.
- 9a3b872 (chờ cài trên VPS): `cap_nhat_issue` ghi "chờ duyệt" thành blocked; A01 phải đọc số trong lượt.
- Mô tả 11 routine: bằng chứng bắt buộc, SOP-03/04 tách 2 nhiệm vụ, số liệu đọc trong lượt.
- SOP-06 đo SLA bằng `first_contact_at` (Sales liên hệ thật), không bằng `last_activity_at`.

## 5. Nghiệm thu độc lập A02 ngày 14/12/2026 (trần A12 hôm nay 10.000 đ do CEO duyệt)
Nguồn: `kmc.audit_findings` (subject `sop:SOP-xx`, created_by `agent:A12`). Điểm = 70 điểm code (tiêu chí 1–7) + A02 chấm tiêu chí 8–10.

| SOP | Điểm | Kết luận A02 | Bị trừ |
|---|---|---|---|
| SOP-01 | chưa chấm | — | Kế hoạch tháng (WI-9) chờ CEO duyệt |
| SOP-02 | 90 | REVISE | 9: FAILED → READY chưa có người/hạn; 10: chạy lại QA khi việc còn BACKLOG, thiếu kết quả xem_nhiem_vu |
| SOP-03 | 95 | REVISE | 10: kết quả xem_quang_cao 7 ngày của #5, #13 (trước khi có ảnh chụp kết quả) |
| SOP-04 | 95 | REVISE | 10: tương tự SOP-03 |
| SOP-05 | 100 | PASS | — |
| SOP-06 | chưa chấm | — | 25 lead quá SLA, Sales chưa liên hệ (#25 BLOCKED chờ Sales) |
| SOP-07 | 95 | REVISE | 10: thiếu kết quả công cụ gắn nhiệm vụ |
| SOP-08 | 90 | REVISE | 9: nhánh hết trần chưa tách; 10: KPI chi A12 lệch nguồn (252% vì lấy trần ngày 15/12) |
| SOP-09 | 90 | REVISE | 9: QA thiếu khoảng thử lại; 10: thiếu log xem_website, id đề cương nháp |
| SOP-10 | 90 | REVISE | 9: n8n thiếu khoảng thử lại, tín hiệu sai chưa có người/hạn; 10: thiếu kết quả đọc gắn nhiệm vụ |
| SOP-11 | 95 | REVISE | 10: thiếu log giao_nguoi của #24 |
| SOP-12 | chưa chấm | UNAVAILABLE | Hết trần A12 ngày (8.831/10.000 đ, lượt tiếp cần giữ chỗ lớn hơn phần còn lại): chặn đúng thiết kế |

## 6. Sửa sau nghiệm thu 14/12 (chờ CEO duyệt production)
- Mọi công cụ A01 lưu kết quả rút gọn (trừ tao_nhiem_vu/chuyen_trang_thai đã có nhật ký DB); `giao_nguoi` trả `khoa_thong_bao`.
- A02 gắn từng lượt gọi công cụ với nhiệm vụ theo issue Paperclip (không lẫn SOP khác chạy cùng giờ); mỗi nhiệm vụ tối đa 3 kết quả gốc.
- SOP-02/08/09/10: bổ sung người làm, hạn, khoảng thử lại; SOP-08 tách nhánh hết trần, KPI và điều kiện cùng nguồn `llm_calls` + trần đang hiệu lực; SOP-09 chỉ đếm nhiệm vụ chọn nội dung đã đóng có bằng chứng.
- A01: công cụ hành động chỉ gọi khi nhiệm vụ EXECUTING; mỗi số trong bằng chứng kèm `ma_bang_chung` và ID bản ghi.

## 7. Nghiệm thu A02 ngày 15–16/12/2026 (sau bản sửa bd26bd1 đã lên production)
Chạy lại 10 lượt SOP 15/12 16:26. A02 chấm 15/12 (16:49–16:51) và 16/12 (21:19–21:20, KAV-172).

| SOP | Điểm | A02 | Tiêu chí còn trừ |
|---|---|---|---|
| SOP-01 | chưa chấm | — | Kế hoạch tháng 12 (WI-9) chờ CEO duyệt |
| SOP-02 | 95 | BLOCK | 10: lượt cũ #8 chạy lại QA khi còn BACKLOG |
| SOP-03 | 95 | REVISE | 10: thiếu kết quả đọc gốc của #5, #13 (trước khi lưu kết quả) |
| SOP-04 | 95 | BLOCK | 10: Meta 14/12 chi 84.153 đ > trần 75.000 đ |
| SOP-05 | 95 | REVISE | 10: mã bằng chứng A01 trích không khớp mã hệ thống (#39) |
| SOP-06 | chưa chấm | — | 51 lead quá SLA, Sales chưa liên hệ |
| SOP-07 | 95 | BLOCK | 10: 2 lượt nền tảng-ngày vượt trần (Meta 12/12, 14/12) |
| SOP-08 | 95 | BLOCK | 10: lượt cũ #16 xin nghiệm thu khi còn BACKLOG |
| SOP-09 | 95 | REVISE | 10 |
| SOP-10 | 95 | REVISE | 10 |
| SOP-11 | 95 | REVISE | 10 |
| SOP-12 | 90 | REVISE | 9: kênh báo "thiếu số" trái nhau (đã sửa 355eeaf); 10: #18 ghi khi còn READY |

Tiêu chí 8 đạt 10/10 ở cả 10 SOP đã chấm; tiêu chí 9 đạt 10/10 ở 9/10. Lỗi còn lại tập trung ở thứ tự thao tác và mã bằng chứng của các lượt cũ → bản 661836d/355eeaf chặn công cụ hành động khi nhiệm vụ chưa EXECUTING (chờ CEO duyệt production).
