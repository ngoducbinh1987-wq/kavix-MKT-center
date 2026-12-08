# KMC V3.0 — Kiến trúc và bảng đối chiếu

## Phân vai (mỗi việc chỉ một nơi quyết định)
| Lớp | Nền tảng | Việc | Không làm |
|---|---|---|---|
| Quản trị | Paperclip 2026.1202.0 (MIT), máy chủ riêng | Sơ đồ 7 vị trí, mục tiêu, phiếu việc, lịch, ngân sách, tạm dừng | Không giữ dữ liệu khách hàng, không gọi AI |
| Bộ não + dữ liệu | KMC (Vercel + Supabase) | Hàng đợi việc, luật, AI, CRM, kho kiến thức, cổng duyệt, sổ chi phí | Không lập lịch khi Paperclip đang giữ nhịp |
| Thực thi | n8n 2.50.8 (Sustainable Use: dùng nội bộ), máy chủ riêng | Thu thập, gọi API, thử lại, cảnh báo — 0 đồng AI | Không chứa luật nghiệp vụ, không gửi khách |
| Năng lực | Marketing Skills (MIT) | 53 kỹ năng gốc → 11 kỹ năng ngắn tiếng Việt, nạp theo bước việc | Không nạp cả thư viện |

Paperclip và n8n cần tiến trình chạy liên tục nên không đặt trên Vercel được. Cả hai gọi KMC qua API có mã bí mật.

## Một bộ điều phối
`org_settings.v3.orchestrator` = `kmc` hoặc `paperclip`. Khi là `paperclip`, tick của KMC không lập lịch, không chạy engine; chỉ thực thi hàng đợi. Paperclip lỡ nhịp cố định (06:05–22:05, 2 giờ/lần) quá 90 phút → KMC tự lập lịch lại, và không bắn lại lịch có giờ trước nhịp Paperclip gần nhất. Mọi việc chạy qua `kmc.tasks` (khóa SKIP LOCKED + lease) nên không chạy trùng.

## 11 mã cũ → 7 vị trí (giữ nguyên mã, lịch sử, cấu hình)
| Vị trí | Mã cũ | Trần AI/tháng |
|---|---|---:|
| P1 CMO AI | A01 | 300.000 đ |
| P2 Market Intelligence | A02 | 250.000 đ |
| P3 Lead & Channel Development | A07, A09 | 400.000 đ |
| P4 Content & SEO | A03, A04 | 600.000 đ |
| P5 Brand & Growth | A05, A06, A08 | 150.000 đ |
| P6 Technical Expert | A11 | 150.000 đ |
| P7 Performance & QA | A10 | 150.000 đ |

## Đối chiếu chức năng
| Chức năng V2.3 | V3 | Cách làm |
|---|---|---|
| Hàng đợi, lease, RLS, audit, kill switch, cổng duyệt | Giữ nguyên | — |
| Supabase, Vercel, WordPress, MES, email, GSC, GA4, form web | Giữ nguyên | — |
| 11 nhân sự | Hợp nhất | 7 vị trí ở lớp trên |
| Kiến thức nạp sẵn mọi lượt gọi | Thay thế | Kỹ năng theo bước (`src/v3/skills.ts`) |
| Lịch trong KMC | Giữ + chuyển được | Routine Paperclip khi bật |
| Xác minh doanh nghiệp bằng AI + tìm web | Nâng cấp | Có MST → n8n tra API (0 đ); không có → cách cũ |
| Theo dõi đối thủ bằng AI | Nâng cấp | n8n so nội dung trang, chỉ báo khi đổi |
| CEO giao "tìm nhà thầu" → chỉ lọc CRM | Thay thế | Đi tìm web đúng tỉnh + nhóm |
| Hết hạn mức ngày → chặn, báo CEO lặp | Sửa lỗi | Tự chạy lại sau 0 giờ |
| JSON AI sai định dạng → gọi lại từ đầu | Nâng cấp | Model rẻ sửa định dạng |
| Benchmark, đề thi không giới hạn | Nâng cấp | Trần 60.000 đ/tháng |
| Nghiên cứu mỗi bài tìm lại từ đầu | Nâng cấp | Bộ nhớ dùng chung có nguồn, hạn dùng |
| Trang tổng quan | Thay thế | 7 câu trả lời cho CEO; trang cũ ở `/system` |

## Workflow n8n
N00 bắt lỗi · N01 canh lead/sức khỏe (15 phút) · N02 đối thủ + quy chuẩn (2 lần/ngày) · N03 xác minh MST (ngày) · N04 tin dự án/gói thầu (6 giờ) · N05 kiểm tra SEO (tuần) · N06 báo cáo thị trường (thứ Sáu) · N07 nhập danh sách.
