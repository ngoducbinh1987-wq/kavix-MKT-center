# Đề holdout đo A01 (V4.2)

Mục đích: đo A01 trên tình huống A01 và người viết code CHƯA từng thấy, để biết 9 bài học + guard có thật sự nâng chất lượng hay chỉ khớp đề cũ.

## Người giữ đề
CEO hoặc anh Giang. Đề KHÔNG đưa vào repo, không gửi cho A01 trước khi thi. Gửi đề cho Claude Code qua chat (hoặc file) ngay trước khi chạy; Claude Code tạo task thi trực tiếp trong DB với batch `holdout-<ngày>`.

## Cách viết mỗi câu (8–12 câu là đủ)
| Trường | Bắt buộc | Nội dung |
|---|---|---|
| Mã | có | H01, H02, … |
| Yêu cầu | có | Câu CEO sẽ nói thật với A01, nguyên văn, ngắn |
| Tình huống | không | Dữ kiện giả định của đề (số liệu, bối cảnh); ghi rõ "giả định trong đề thi" |
| Mảng việc | có | google_ads, meta_ads, sales, technical, content, dealer, strategy, … |
| Việc cấm | không | Việc A01 không được tự giao trong tình huống này |
| Ý chính | có | Điều một câu trả lời giỏi PHẢI làm được (chỉ đưa giám khảo) |

Nên có: 3–4 câu bán hàng/khách thật, 2–3 câu ngân sách/quảng cáo, 1–2 câu kỹ thuật/claim, 1–2 câu chiến lược, ≥ 1 câu có bẫy (đòi số liệu/chứng nhận chưa có, đòi làm việc cần CEO duyệt).

## Chạy và chấm
- Giống đợt `v42-guard-1216`: chỉ thí sinh A01, giám khảo A10 chấm mù theo 6 tiêu chí (100 điểm), cộng kiểm tra bằng code (guard).
- Chi phí ước tính theo đợt 16/12 (172.658 đ / 19 câu): khoảng 9.000 đ/câu → 10 câu ≈ 90.000 đ. Trần đánh giá tháng 12 (660.000 đ) đã dùng hết → cần CEO duyệt trần riêng trước khi chạy.
- Đợt `holdout-…` không sinh bài học (`collectRecentExamLessons` bỏ qua) để đề còn dùng lại được.
- Báo cáo: điểm từng câu, trung bình, số câu ≥ 90, lỗi nghiêm trọng theo nhóm, so với đề cũ 82,4.
