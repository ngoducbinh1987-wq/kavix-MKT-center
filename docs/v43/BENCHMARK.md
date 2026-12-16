# V4.3 Benchmark (OFFLINE — quy tắc + ảnh tổng hợp, 0 đ)

> **Nhãn:** offline / rules / synthetic. KHÔNG gọi Claude hay GPT thật. Không phải điểm thẩm mỹ. Không dùng để tuyên bố KPI chất lượng AI.
> Chạy: `BENCH_OUT=docs/v43/evidence/benchmark.json npx vitest run tests/creative_benchmark.test.ts`. Kết quả: `evidence/benchmark.json` (16/12/2026).

## A. Designer — 30 tình huống, 6 nhóm (quảng cáo SP, infographic, nhà máy & thương hiệu, theo bài viết, đại lý, Product Studio 800×600)
| Chỉ số | Kết quả |
|---|---|
| Không có lỗi chặn của kiểm tra code | 30/30 |
| Product Lock FAIL | 0 |
| Product Lock cần người xem | 1 (education-tip 1200×628: SP hiển thị cao 50 px < 60 px tối thiểu — cổng đúng, ảnh SP tổng hợp rất dẹt 8,3:1) |
| Không có lớp sản phẩm (infographic mặt cắt SVG từ MES) | 5 |
| 3 concept khác template | 25/30 (5 ca Product Studio chỉ có 1 template theo thiết kế) |
| Có cảnh báo (không chặn) | 15/30 (cảnh báo dựng 10, tỉ lệ SP 8, tương phản 7) |
| Thời gian dựng TB | ~350 ms/ảnh |

Lần chạy đầu chỉ 21/30 — lỗi thật đã sửa: CTA đè sản phẩm (khung vuông), logo 800×600 dưới tối thiểu 140 px, tiêu đề chép "IEC 60331" không có nguồn, chữ ý/CTA co còn 6–8 px trên điện thoại.

## B. Cổng kiểm duyệt — 15 loại lỗi cố ý, GPT giả định DỄ DÃI (luôn 95/APPROVED)
| Kết quả | Số ca |
|---|---|
| Bị chặn (REJECTED bởi code trước GPT) | 12 |
| Chuyển người xem (HUMAN_REVIEW_REQUIRED) | 3 |
| Lọt thành APPROVED | **0** |

Loại lỗi: số liệu bịa, chứng nhận bịa, cam kết tuyệt đối, tràn chữ, tương phản thấp, logo nhỏ, mất logo, sửa điểm ảnh SP, chữ đè SP, ảnh SP chưa duyệt, sai tỉ lệ khung, SP phóng to quá mức, chữ quá nhỏ trên điện thoại, GPT báo không kiểm chứng được, GPT yêu cầu sửa chung chung.
Lần chạy đầu lọt 1 (chữ quá nhỏ) → đã đổi kiểm tra "đọc trên điện thoại" thành lỗi chặn.

## Chưa đo (cần chạy live, có chi phí, chờ CEO duyệt ngân sách)
- Chất lượng brief/concept của Claude (A13) và khả năng GPT (A14) tự phát hiện lỗi thẩm mỹ/kỹ thuật.
- Ảnh sản phẩm thật (hiện dùng ảnh tổng hợp) và ảnh nền AI.
