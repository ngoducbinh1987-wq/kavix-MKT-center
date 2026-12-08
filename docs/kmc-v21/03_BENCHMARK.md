# Benchmark KMC so với Claude dùng trực tiếp (cập nhật 09/12/2026 06:45)

## Cách đo (cố định từ 07/12, không đổi sau khi có kết quả)
- Cùng nhiệm vụ, cùng dữ liệu nguồn (brief, claim đã duyệt, dữ liệu MES, kết quả tìm web), cùng tiêu chuẩn đầu ra.
- KMC: toàn bộ lần gọi AI của chuỗi việc thật (kể cả lần lỗi, tìm web, sửa, QA). Claude trực tiếp: 1 lần gọi model mạnh với cùng dữ liệu (workflow W16, agent A10).
- Chất lượng đo 2 cách: (1) rule bằng code của KMC (claim, từ tuyệt đối, chữ nội bộ lọt ra bài, số liệu không có trong MES); (2) giám khảo mù (model mạnh, không biết bản nào của bên nào, thứ tự A/B ngẫu nhiên), 4 tiêu chí 0–10.
- Điều kiện nghiệm thu của CEO: chi phí bình quân thấp hơn ≥ 30% **và** chất lượng không thấp hơn.
- Nguồn số liệu: `kmc.artifacts` kind `benchmark_pair`, `kmc.tasks` workflow `W16`.

## Kết quả 17 cặp hợp lệ

| # | Loại | KMC (đ) | Trực tiếp (đ) | Token KMC / TT | Lượt gọi | Rule KMC / TT | Giám khảo KMC / TT |
|---|---|---:|---:|---|---|---|---|
| 1 | Bài viết | 1.405 | 1.997 | 21.382 / 13.234 | 2 / 1 | 50 / 0 | 4,75 / 8,25 |
| 3 | Kỹ thuật | 1.912 | 642 | 21.588 / 4.763 | 3 / 1 | 100 / 60 | 5,00 / 8,75 |
| 4 | Bài viết | 1.880 | 1.704 | 40.715 / 12.140 | 4 / 1 | 0 / 0 | 6,13 / 8,50 |
| 5 | Tìm doanh nghiệp | 660 | 3.536 | 34.534 / 36.419 | 1 / 1 | 78 / 67 | 3,25 / 8,00 |
| 6 | Bài viết | 2.267 | 1.776 | 31.106 / 11.894 | 3 / 1 | 75 / 0 | 7,38 / 8,38 |
| 8 | Bài viết | 1.394 | 1.962 | 21.568 / 13.192 | 2 / 1 | 100 / 0 | 5,50 / 8,75 |
| 9 | Kỹ thuật | 29 | 765 | 6.634 / 5.271 | 1 / 1 | 100 / 40 | 6,25 / 8,25 |
| 10 | Bài viết | 1.626 | 1.429 | 26.989 / 9.494 | 3 / 1 | 75 / 0 | 5,50 / 8,75 |
| 12 | Bài viết | 2.939 | 2.498 | 33.309 / 24.239 | 3 / 1 | 0 / 0 | 5,13 / 8,13 |
| 13 | Kỹ thuật | 39 | 768 | 8.803 / 7.520 | 1 / 1 | 100 / 100 | 5,50 / 8,75 |
| 14 | Bài viết | 1.984 | 1.917 | 33.114 / 12.920 | 3 / 1 | 0 / 0 | 5,75 / 8,75 |
| 16 | Bài viết | 1.653 | 1.797 | 26.672 / 12.112 | 3 / 1 | 25 / 0 | 4,75 / 8,75 |
| 19 | Kỹ thuật | 962 | 861 | 19.782 / 7.874 | 2 / 1 | 100 / 80 | 4,00 / 8,75 |
| 20 | Kỹ thuật | 889 | 665 | 17.869 / 6.831 | 2 / 1 | 100 / 100 | 4,50 / 8,75 |
| 21 | Kỹ thuật | 48 | 853 | 9.155 / 7.556 | 1 / 1 | 100 / 60 | 8,00 / 9,13 |
| 22 | Kỹ thuật | 904 | 573 | 14.886 / 4.890 | 2 / 1 | 100 / 100 | 4,00 / 8,75 |
| 24 | Kỹ thuật | 48 | 865 | 9.701 / 8.089 | 1 / 1 | 100 / 100 | 6,00 / 8,88 |

| Nhóm | Số cặp | KMC (đ) | Trực tiếp (đ) | Giảm chi phí | Token | Rule TB KMC / TT | Giám khảo TB KMC / TT | Trực tiếp thắng |
|---|---:|---:|---:|---:|---|---|---|---:|
| **Tất cả** | 17 | 20.639 | 24.608 | **16,1%** | KMC gấp 1,9 lần | 70,8 / 41,6 | **5,38 / 8,60** | **17/17** |
| Bài viết | 8 | 15.148 | 15.080 | −0,5% | KMC gấp 2,2 lần | 40,6 / 0,0 | 5,61 / 8,53 | 8/8 |
| Kỹ thuật | 8 | 4.831 | 5.992 | 19,4% | KMC gấp 2,1 lần | 100 / 80 | 5,41 / 8,75 | 8/8 |
| Tìm doanh nghiệp | 1 | 660 | 3.536 | 81,3% | ngang | 78 / 67 | 3,25 / 8,00 | 1/1 |

Bị loại (ghi rõ, không tính): #2 không dựng được mẫu; #7, #11, #17 báo cáo W09 là dữ liệu có cấu trúc, không so cùng định dạng. Chưa xong: #15 (giám khảo trả quá 6 mục — đã sửa `f9cad84`), #18 và #23 (hết trần A10 ngày) → chạy lại đêm 10/12 00:10–00:30.

## Kết luận trung thực
**Chưa đạt cả hai điều kiện.** KMC rẻ hơn 16,1% (mục tiêu ≥ 30%), và giám khảo mù đánh giá Claude trực tiếp tốt hơn ở **17/17 cặp** (5,38 so với 8,60). Ba cặp còn lại không thể đảo ngược kết luận.

KMC chỉ hơn ở rule bằng code: không dùng tiêu chuẩn/thông số chưa duyệt, không để chữ nội bộ lọt ra bài, không bịa số MES. Bản trực tiếp hay vi phạm các luật này (ví dụ nêu IEC 60331-21 không kèm mã claim, để lọt chữ "claim", "thiếu dữ liệu" vào bài). Điểm này có giá trị an toàn thật, nhưng **không thay được** điều kiện "chất lượng không thấp hơn" — em không đổi tiêu chí.

## Nguyên nhân theo nhận xét của giám khảo
1. **Bài viết (W03):** lệch dàn ý và ý định từ khóa; bước tự sửa làm vỡ bảng (đã sửa `1d1dbb6`, áp dụng cho bài mới từ 08/12 — 8 cặp bài trong bảng đều làm trước bản sửa); KMC tốn gấp đôi token vì nhiều bước (brief → nghiên cứu → viết → QA → sửa).
2. **Kỹ thuật (W11):** câu trả lời theo mẫu code rẻ (29–48 đ) nhưng chỉ chép dữ liệu MES, **không trả lời đúng câu hỏi** của nhà thầu, không có bước tiếp theo. Bản trực tiếp tách dữ kiện/suy luận/thiếu dữ liệu và đề xuất việc cụ thể.
3. **Tìm doanh nghiệp (W15):** rẻ hơn 5 lần nhưng hồ sơ kém (nhiều tên không thấy trên trang nguồn).

## Hạn chế của phép đo
- Mẫu nhỏ (17 cặp); giám khảo cũng là model Claude, chưa có người chấm.
- Bản trực tiếp được 1 lượt gọi model mạnh với toàn bộ dữ liệu đã chuẩn bị sẵn — phần chuẩn bị dữ liệu do KMC làm (không tính vào chi phí bản trực tiếp).

## Việc tiếp theo (không đổi cách đo)
1. W11: thay câu trả lời chép MES bằng 1 lượt model rẻ có cấu trúc "trả lời – dữ kiện – thiếu gì – việc tiếp theo"; đo lại.
2. W03: bám dàn ý (kiểm bằng code từng mục H2 của brief), giảm bước; đo lại trên bài mới sau bản sửa bảng.
3. Chạy lại benchmark sau khi sửa, cùng cách đo, so với 17 cặp này.
