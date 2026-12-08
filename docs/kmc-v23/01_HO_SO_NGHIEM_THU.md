# KMC V2.3 — Hồ sơ nghiệm thu (07/12/2026, 20:30)

Trạng thái: **đã triển khai kỹ thuật lên production; chưa đủ bằng chứng để tuyên bố 90/100.** Phần cần thời gian (đề thi thực chiến 110 bài, benchmark 20 nhiệm vụ, KPI kinh doanh 30 ngày) đã lên lịch chạy trên production 08–10/12 và trong kỳ thí điểm đến 05/01/2027.

## 1. Thay đổi và commit (nhánh `dev`, Vercel tự triển khai)

| Commit | Nội dung |
|---|---|
| `cbbf8b6` | Lõi V2.3: A01 kế hoạch 4 cấp + chẩn đoán KPI; W21 xác minh đăng ký; A02 tín hiệu thị trường → giao việc; bản đồ thị trường; phương án tiếp cận 7 nhóm khách; sổ mâu thuẫn Catalogue ↔ MES + QA R9; lead thử `is_test`; đề thi 110 bài (W23); trang Điều hành A01; migration 0028 |
| `fe8d3d2` | Sửa lỗi thật production: W22 bị từ chối vì model trả mảng dạng chuỗi/chữ quá dài; gateway gửi schema phía input |
| `4bd94a8` | Sửa lỗi thật production: W21 hỏng cả lượt vì ghi chú > 200 ký tự (gateway tự cắt theo schema); W23 không ghi điểm khi thiếu bài/giám khảo lỗi (trước đó ghi 0 điểm như đã xong) |
| `0f5c87e` | Sửa lỗi thật production: A02 giao Sales tin dự án 344 ngày trước → tin dự án/gói thầu > 180 ngày chỉ lưu, không giao việc |
| `949983d` | Hồ sơ năng lực chuyên sâu 11 chức danh + migration 0029 (trần ngữ cảnh A03/A05/A07/A08 lên 6.000) |

Migration: `0028_v23_director_market.sql` (sha 779da902…417f), `0029_v23_expertise_context.sql` (sha 7c2d5b1a…adfb). Cả hai chạy staging up → down → up trước khi áp production; rollback ở `db/rollback/0028_down.sql`, `0029_down.sql`.

### Thành phần mới

| Nhiệm vụ CEO | Đã làm | Tệp |
|---|---|---|
| 1. A01 là Giám đốc thực thụ | Khung chiến lược 90 ngày (code) + văn bản chiến lược (W22, model mạnh, 1 lần/kỳ, kiểm số liệu bằng code); kế hoạch tháng, tuần, ngày tự lập; mỗi việc có chức danh + hạn + nguồn; chẩn đoán nguyên nhân KPI chậm từ phễu (code, 0 đ) → giao đúng người, chỉ báo CEO khi cần quyền CEO; ghi nhớ chỉ đạo CEO (`ceo_guidance`) đưa vào chiến lược | `src/core/engine/director.ts`, `src/agents/strategy.ts` |
| 2. Nâng chuyên môn 11 chức danh | Hồ sơ năng lực chuyên sâu (kiến thức ngành cáp/PCCC/M&E/ELV/BMS/phân phối; phương pháp; chuẩn đầu ra; phản biện) vào system prompt; đề thi thực chiến 110 bài chấm đầu ra AI thật bằng code + giám khảo mù | `src/agents/configs.ts`, `src/core/evals/practical.ts`, `src/agents/exam.ts`, `02_DE_THI_THUC_CHIEN.md` |
| 3. Tình báo thị trường | A02 quét mỗi ngày làm việc 7 chủ đề (dự án, gói thầu, nhà thầu, nhà phân phối theo 5 tỉnh; đối thủ; quy chuẩn; nhu cầu). Mỗi tín hiệu: nguồn, ngày, độ tin cậy do code tính, hành động, chức danh nhận (A01/A03/A07/A09), hạn. Nhà thầu/NPP có tên → hồ sơ doanh nghiệp chờ xác minh ngay | `src/agents/market_scan.ts`, bảng `kmc.market_signals` |
| 4. Tăng trưởng doanh thu | Bản đồ thị trường tỉnh × nhóm khách (hồ sơ → xác minh → cơ hội → lead → báo giá → đơn + tín hiệu) xếp ưu tiên; phương án tiếp cận riêng 7 nhóm khách; **"đã xác minh" = khớp MST + tên trên trang đăng ký doanh nghiệp** (W21, code quyết định) — MST đúng định dạng không còn được tính | `src/core/growth/segments.ts`, `src/agents/verify.ts`, `src/core/engine/pilot.ts` |
| 5. Đa kênh | Giữ nguyên chuỗi W03 → W18 (bài gốc → nháp Facebook/Zalo/video); chỉ ghi "đã phân phối" khi có bản ghi xuất bản thật. Facebook/Zalo/TikTok/YouTube **chưa kết nối** → chỉ nháp | — |
| 6. Tối ưu token | Kế hoạch, bản đồ, chẩn đoán, định tuyến tín hiệu, xác minh: code/SQL (0 đ). Xác minh 5 doanh nghiệp/1 lần gọi rẻ; chiến lược 1 lần/90 ngày; giám khảo chấm 5 bài/lần gọi; kiến thức ngành chỉ nạp cho 6 chức danh cần; RAG theo truy vấn; trần chi theo bước (`maxCostVnd`), theo chức danh/ngày, toàn hệ thống/ngày | `src/core/workflows.ts` |
| 7. QA & bảo mật | Sổ mâu thuẫn Catalogue 2026 v3 ↔ MES (36 điểm thật); QA R9 chặn bài nêu giá trị đang mâu thuẫn; Kỹ thuật/CEO chốt trên trang Điều hành; tách lead thử (`is_test`, trigger); RLS ép buộc 63/63 bảng; Supabase advisor 0 cảnh báo | `src/core/catalog/v3.ts`, migration 0028 |

## 2. Bảng đối chiếu tiêu chí (tự đánh giá — để ChatGPT chấm lại)

| Tiêu chí | V2.2 | V2.3 mục tiêu | Bằng chứng hiện có | Còn chờ | Tự đánh giá hôm nay |
|---|---|---|---|---|---|
| Kiến trúc | 19 | 19 | Thêm 2 bảng có RLS, 2 migration có rollback, mọi phần mới là code/SQL kiểm thử được | — | 19 |
| Tự vận hành | 16 | 18 | Production 07/12: engine tự lập 4 cấp kế hoạch, 36 mâu thuẫn, tự giao W22, W21, W19; tự phát hiện 3 lỗi thật và được sửa trong ngày | W22 chạy lại 08/12 07:40; chưa có 7 ngày vận hành liên tục | 17 |
| Chuyên môn marketing | 16 | 18 | Hồ sơ năng lực, phương án 7 nhóm khách, đề 110 bài; điểm thi 4/11 chức danh: 81, 85, 74, 74 | 7 chức danh thi 09–10/12; mới 1/4 đạt ≥ 85 | 15 |
| Phủ thị trường & bán hàng | 14 | 17 | Bản đồ 5 tỉnh × 7 nhóm, tín hiệu → việc, xác minh thật | Doanh nghiệp đã xác minh: **0**; lead thật: **0** | 15 |
| Tối ưu token & chi phí | 6 | 9 | Thiết kế code-trước; 17/20 cặp benchmark: rẻ hơn 16,1% | Giám khảo chọn Claude trực tiếp 17/17 cặp | 5 |
| Ổn định & bảo mật | 8 | 9 | RLS 63/63, advisor 0, tách dữ liệu thử, việc lỗi không ghi là xong | Tỉ lệ lỗi AI tháng cao (W03: 30/103 lần gọi lỗi); 4 việc bảo mật chỉ CEO làm được | 8 |

**Kết luận trung thực:** khoảng 80–84 điểm theo bằng chứng hôm nay. 90 điểm phụ thuộc 3 kết quả chưa có: điểm đề thực chiến ≥ 85 cho cả 11 chức danh, benchmark tiết kiệm ≥ 30% mà chất lượng không kém, và KPI kinh doanh có số thật (xác minh, lead).

## 3. Kiểm thử

- Hệ thống: **223/223** test (Postgres thật) — trong đó `tests/kmc_v23.test.ts` 12 bài mới: xác minh đăng ký (5 trường hợp đúng/sai), KPI chỉ đếm xác minh thật, tín hiệu A02 (độ tin cậy, định tuyến, hạn, chống trùng, tin cũ không giao việc), engine lập 4 cấp kế hoạch 0 lần gọi AI và không lặp, chẩn đoán KPI, sổ mâu thuẫn + QA R9, lead thử, toàn vẹn 110 bài thi, chuẩn hóa đầu ra model.
- Chuyên môn 11 chức danh (W23 trên production, đầu ra thật):

| Ngày (giờ VN) | Chức danh |
|---|---|
| 08/12 20:30–20:39 | A01, A02, A03, A04 |
| 09/12 20:30–20:39 | A05, A06, A07, A08 |
| 10/12 20:30–20:36 | A09, A10, A11 |

  Lần chạy đầu 07/12 (A01, A02) **không hợp lệ**: hết hạn mức AI ngày 70.000 đ và giám khảo trả sai định dạng → hai bản ghi điểm 26 và 0 trong `kmc.agent_evals` là lỗi đo, không phải năng lực; đã sửa code để từ nay không ghi điểm khi bài chưa đủ. Chia 3 ngày để không vượt hạn mức ngày.
- Benchmark (09/12 06:45, `docs/kmc-v21/03_BENCHMARK.md`): 17/20 cặp hợp lệ — KMC rẻ hơn 16,1% (mục tiêu ≥ 30%), giám khảo mù chọn Claude trực tiếp **17/17** (TB 5,38 so với 8,60) → **chưa đạt**. Nguyên nhân chính: W11 trả lời kỹ thuật chỉ chép MES, không trả lời câu hỏi; W03 lệch dàn ý, nhiều bước, token gấp đôi.
- Đề thực chiến (lần hợp lệ đầu, 08/12 20:30): A01 81, **A02 85 (đạt)**, A03 74, A04 74. Lỗi chấm đã thấy: code trừ điểm cả ngày tháng ("08", "12", "2026") như số lạ, và điều cấm bắt cả khi chức danh trích lại cụm từ để bỏ đi. Không sửa giữa đợt; điểm chính thức giữ nguyên, điểm tham khảo nếu không trừ ngày tháng: A01 83, A02 87, A03 76, A04 77 — chênh nhỏ, phần thiếu chủ yếu là chất lượng nội dung (A03/A04 chưa đủ cụ thể, sai độ dài). A05–A08 thi 09/12, A09–A11 thi 10/12.

## 4. Bằng chứng trên production (07/12/2026)

- Chiến lược 90 ngày (W22) viết xong 08/12 08:41, chi 10.014 đ, mọi con số có trong dữ liệu (code kiểm: 0 số lạ); nêu 4 việc cần CEO quyết.
- Kế hoạch: `kmc.plans` có quarter 07/12 (12 việc, mỗi việc chức danh + hạn), month 12/2026 (4 việc), week 07/12, day 07/12 (gồm việc A11 chốt 36 mâu thuẫn, hạn 10/12).
- Sổ mâu thuẫn: 36 điểm (28 mức cao). Ví dụ: HOME-KV15X2LZ chiều dày vỏ catalogue 0,90 / MES 0,75, bề rộng 7,64 / Ø 6,936; CTRL-KVAWG18 điện trở 24,5 / 23,2 Ω/km, cách điện 0,40 / 0,5; F120 2 × 2,5 mm² mã catalogue F120-KV20S2LZ / MES F120-KV25S2LZ. F120 0,75–1,5 mm² khớp hoàn toàn.
- Tín hiệu thị trường (W19, A02): 8 tín hiệu có nguồn — ví dụ QCVN 10:2026/BCA (hiệu lực 30/12/2026, nguồn doanh nghiệp, tin cậy 0,45 → A03 viết bài sau khi xác minh văn bản gốc), nguồn cung nhà xưởng miền Bắc (Nhân Dân, 0,75 → A03). Hai tin khởi công KCN 344 ngày trước đã được đóng theo quy tắc mới (không giao Sales).
- Lead: lead duy nhất là thử kết nối → `is_test = true`, KPI lead thật = 0.

## 5. Chi phí AI tháng 12 (đến 07/12, 20:00)

Tổng 79.249 đ / 2.000.000 đ (4,0%). Theo việc: W03 bài SEO 54.879 đ (103 lần gọi, 30 lỗi — gồm bài benchmark); W11 hỏi kỹ thuật 5.713 đ; W22 chiến lược 3.892 đ (4 lần gọi lỗi schema — đã sửa); W14 3.685 đ; W19 thị trường 2.933 đ; W15 tìm doanh nghiệp 2.599 đ; W23 đề thi 2.257 đ (lần không hợp lệ); W21 xác minh 1.482 đ (lỗi schema — đã sửa); còn lại < 1.000 đ/việc.
Hạn mức ngày 70.000 đ đã chạm ngày 07/12 (do benchmark + bài viết + lần chạy đầu V2.3) → các việc AI còn lại tự chặn đến 00:00, không vượt.

Dự kiến chi thường xuyên/tháng sau V2.3: A07 tìm (2 lượt/ngày) ~180.000 đ, A02 (ngày làm việc) ~60.000 đ, A07 xác minh (2 lượt/ngày) ~60.000 đ, bài SEO 8 bài ~20.000–200.000 đ, chiến lược 1 lần ~5.000 đ, đề thi 1 lần ~50.000 đ → khoảng 0,4–0,6 triệu đ/tháng, trong hạn mức 2 triệu.

## 6. Phân biệt rõ

| Đã xong về kỹ thuật (kiểm được ngay) | Cần thời gian chứng minh |
|---|---|
| Kế hoạch 4 cấp, chẩn đoán KPI, định tuyến tín hiệu, bản đồ thị trường, xác minh đăng ký, sổ mâu thuẫn + QA R9, tách dữ liệu thử, đề thi + cách chấm, hồ sơ năng lực | Điểm năng lực 11 chức danh (08–10/12); benchmark (08–09/12); 100 doanh nghiệp xác minh, 20 cơ hội, 10 lead, 8 bài, chiến dịch đo chuyển đổi (đến 05/01/2027); QA lần đầu ≥ 90%, lỗi AI < 5% (cần ≥ 7 ngày dữ liệu) |

## 7. Lỗi production phát hiện và sửa 09/12

- **Vòng lặp A01 "chạm hạn mức — báo CEO"**: từ 07/12, cứ mỗi phút ghi lại quyết định cho 3–6 vướng mắc hết hạn mức ngày (7.481 dòng, 360 dòng/giờ). Không tốn tiền AI, không gửi email hàng loạt, nhưng làm bẩn nhật ký. Sửa `f9cad84`: việc đã xong/đã chạy lại thì đóng vướng mắc; hết hạn mức **ngày** thì A01 tự xếp chạy lại sau 0 giờ, không báo CEO (hạn mức tháng vẫn báo CEO); không ghi trùng cùng việc + lý do trong 24 giờ. Đã kiểm trên production: dòng cuối 06:35, 6 vướng mắc cũ đã đóng đúng.
- Gateway cắt mảng vượt giới hạn schema (giám khảo benchmark #15 trả 7 mục khi giới hạn 6).
