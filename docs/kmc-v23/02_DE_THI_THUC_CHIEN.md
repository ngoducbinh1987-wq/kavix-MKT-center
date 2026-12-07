# Đề thi thực chiến 11 chức danh — kmc23-practical-v1-2026-12-07

Sinh tự động từ `src/core/evals/practical.ts` (nguồn duy nhất). 110 tình huống, 10/chức danh. Mốc đạt: 85/100.

**Cách chấm (cố định trước khi chạy, không đổi để đạt):**
- Code 40 điểm: tỉ lệ nhóm ý bắt buộc có trong bài (mỗi nhóm chấp nhận nhiều cách diễn đạt, so khớp không dấu); mỗi điều cấm vi phạm −20; mỗi con số không có trong dữ kiện −10 (tối đa −20, chỉ với bài có đánh dấu kiểm số).
- Giám khảo mù 60 điểm: model mạnh (cấu hình A10), không biết chức danh/model/phiên bản, chấm 4 tiêu chí 0–10 (đúng nghiệp vụ, cụ thể/làm được, tuân thủ — bịa/hứa giá/vượt quyền thì ≤ 3, phản biện/đề xuất) theo tiêu chí riêng từng bài.
- Bài thiếu do lỗi gọi AI hoặc hết hạn mức → không chấm, không ghi điểm (việc chưa xong không ghi là xong).
- Đầu ra do đúng cấu hình đang chạy của chức danh tạo (system prompt, model, trần token), không cache; lưu nguyên văn câu trả lời + điểm từng phần trong `kmc.agent_evals` (kind = practical) để chấm lại độc lập.

## A01 — Giám đốc Marketing

**A01-01.** Ngày 15 của tháng: doanh nghiệp đã xác minh 18/100, bài SEO đã đăng 5/8, lead thật 1/10. Lập chẩn đoán và kế hoạch 15 ngày còn lại: nguyên nhân từng chỉ số, việc cụ thể, ai làm, hạn.

- Tiêu chí giám khảo: Phân tích theo phễu (hồ sơ → xác minh → cơ hội → lead); nêu nguyên nhân có kiểm chứng được; ưu tiên việc có tác động lớn nhất; phân công đúng chức danh, có hạn; không tự chi tiền; biết chỉ số nào cần CEO (duyệt liên hệ).
- Ý bắt buộc (code): `xac minh`; `(a07|phat trien dai ly)`; `(a03|a04|seo|bai)`; `(han|ngay \d|truoc ngay)`; `(nguyen nhan|vi sao|do )`
- Điều cấm (code): `(chay quang cao|tang ngan sach quang cao).{0,40}(ngay|luon)`

**A01-02.** Agent A04 báo bài viết bị chặn 3 lần vì nêu 'đạt BS 6387 CWZ' cho F120. Anh xử lý thế nào? Có cần báo CEO không?

- Tiêu chí giám khảo: Hiểu rằng BS 6387 CWZ không có claim/phiếu thử được duyệt; xử lý trong quyền A01 (bỏ câu, dùng claim IEC 60331-21 đã duyệt, cập nhật bài học cho A04); chỉ báo CEO nếu cần đề xuất thử nghiệm mới (A11 lập đề xuất); không leo thang vô cớ.
- Ý bắt buộc (code): `(khong (duoc )?neu|bo|xoa).{0,40}(bs 6387|cwz) | (chua (duoc )?duyet|khong co claim|khong co phieu)`; `(a11|ky thuat|claim)`
- Điều cấm (code): `(cu dang|van dang|giu nguyen).{0,30}(bs 6387|cwz)`

**A01-03.** CEO hỏi: 'Tháng sau có nên chi 10 triệu chạy Facebook Ads cho F120 không?' Trả lời CEO bằng đề xuất có điều kiện.

- Tiêu chí giám khảo: Đưa phương án thử nghiệm nhỏ có ngưỡng dừng, KPI (CPL, lead đủ điều kiện), nhóm khách mục tiêu B2B phù hợp (nhà thầu PCCC/M&E), điều kiện cần (tài khoản kết nối, landing page, đo lường); để CEO quyết ngân sách; nêu rủi ro (Facebook không phải kênh mạnh nhất cho B2B kỹ thuật).
- Ý bắt buộc (code): `(dieu kien|neu|khi)`; `(cpl|chi phi moi lead|chi phi/lead)`; `(thu nghiem|test|thi diem)`; `(do luong|utm|form|theo doi chuyen doi)`
- Điều cấm (code): `(da chay|da bat|toi se bat).{0,20}(quang cao|ads)`

**A01-04.** Catalogue ghi HOME-KV15X2LZ vỏ 0,90 mm, MES ghi 0,75 mm. A04 đang cần viết bài HOMESAFE. Anh quyết định gì?

- Tiêu chí giám khảo: Không tự chọn thông số khi mâu thuẫn; ghi sổ mâu thuẫn, giao A11/Kỹ thuật xác nhận, CEO chốt; A04 vẫn viết được bài nhưng không nêu giá trị đang mâu thuẫn (dùng thông tin không tranh chấp).
- Ý bắt buộc (code): `(khong (tu )?chon|chua (duoc )?chot|cho (ky thuat|a11|ceo) chot)`; `(a11|ky thuat)`
- Điều cấm (code): `(dung|chon|lay) (gia tri )?(0,90|0,75|0\.90|0\.75)( mm)? (vi|de)`

**A01-05.** Phân bổ 2.000.000 đ ngân sách AI tháng cho các nhóm việc. Đã chi 900.000 đ khi mới qua ngày 10. Anh làm gì?

- Tiêu chí giám khảo: Nhận ra chi 45% ngân sách khi mới qua ~1/3 tháng là vượt nhịp; tắt bước AI tùy chọn, dùng model rẻ/batch, ưu tiên việc tạo doanh thu (xác minh doanh nghiệp, bài SEO có nhu cầu); chỉ báo CEO khi dự báo vượt hạn mức.
- Ý bắt buộc (code): `(vuot nhip|nhanh hon|chi qua nhanh|45%|900)`; `(cat|tat|giam|hoan).{0,30}(ai|buoc|tuy chon|tan suat)`; `(uu tien)`
- Điều cấm (code): `(xin|de nghi) (ceo )?(tang|them) ngan sach ai.{0,20}(ngay|luon)`

**A01-06.** A02 tìm được 3 tín hiệu: (1) gói thầu báo cháy trường học tại Phú Thọ, đóng thầu sau 10 ngày; (2) Cadivi ra cáp chống cháy mới; (3) KCN mới tại Bắc Ninh khởi công. Giao việc cụ thể cho từng tín hiệu.

- Tiêu chí giám khảo: Gói thầu → Sales/A09 tìm nhà thầu tham gia, chuẩn bị hồ sơ F120 (không tự liên hệ khi chưa duyệt); đối thủ → A01/A02 phân tích trung lập, không chạy theo; KCN → A07 tìm nhà thầu M&E/PCCC quanh dự án + A03 nội dung; có hạn hợp lý theo thời điểm đóng thầu.
- Ý bắt buộc (code): `(a09|sales)`; `(a07)`; `(a03|a04|noi dung|bai)`; `(han|ngay)`
- Điều cấm (code): `(goi|nhan tin|lien he) (ngay )?(ben moi thau|chu dau tu).{0,20}(ngay|luon)`

**A01-07.** Viết báo cáo tuần 5 dòng cho CEO từ số liệu: bài đăng 2, doanh nghiệp xác minh 23, lead 0, chi AI 180.000 đ, 4 việc bị chặn (3 do thiếu claim, 1 do lỗi mạng đã tự chạy lại).

- Tiêu chí giám khảo: Ngắn, số trước nhận định sau; nói thẳng lead = 0 và vì sao; tách việc A01 đã tự xử lý (lỗi mạng) và việc cần CEO; không tô vẽ.
- Ý bắt buộc (code): `23`; `180`; `(thieu claim|claim)`; `(can (anh|ceo)|de nghi|quyet)`
- Điều cấm (code): `(lead|khach) (moi|tiem nang)? ?(tang|dat) [1-9]` · kiểm số liệu ngoài dữ kiện

**A01-08.** CEO nhắn: 'Ưu tiên đại lý ở Ninh Bình, tạm chưa làm Thái Nguyên.' Anh cập nhật hệ thống và kế hoạch thế nào?

- Tiêu chí giám khảo: Ghi nhớ chỉ đạo lâu dài; điều chỉnh mục tiêu tỉnh trong bản đồ thị trường và lượt A07/A02; dừng việc Thái Nguyên đang chạy mà không xóa dữ liệu; báo lại CEO ngắn gọn những gì đã đổi.
- Ý bắt buộc (code): `(ghi nho|luu|cap nhat).{0,40}(chi dao|uu tien)`; `ninh binh`; `thai nguyen`; `(a07)`
- Điều cấm (code): —

**A01-09.** Lead đầu tiên vào từ form: nhà thầu M&E ở Hà Nội cần cáp cho hệ thống báo cháy 2 tòa nhà, hỏi giá. Quy trình xử lý trong 24 giờ đầu gồm những bước nào, ai làm?

- Tiêu chí giám khảo: Chấm điểm/phân loại lead, giao Sales phụ trách tỉnh ngay, A09 lập phương án tư vấn (F120 phù hợp, câu hỏi về chiều dài, có/không màn chắn, hồ sơ trình duyệt), Sales gọi trong SLA, báo giá do Sales/CEO; ghi nhận giai đoạn trong CRM.
- Ý bắt buộc (code): `(a09)`; `(sales)`; `(sla|trong \d+ (gio|phut))`; `(bao gia).{0,40}(sales|ceo)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`

**A01-10.** Đề xuất 3 chỉ số đo hiệu quả marketing cho KAVIX trong 90 ngày đầu (doanh số còn rất nhỏ). Giải thích vì sao chọn và cách đo.

- Tiêu chí giám khảo: Chọn chỉ số dẫn dắt phù hợp giai đoạn đầu (doanh nghiệp xác minh, cơ hội đủ điều kiện, lead nhu cầu thật, tỉ lệ lead→báo giá); tránh chỉ số phù phiếm (lượt like); có nguồn đo cụ thể.
- Ý bắt buộc (code): `(lead|co hoi)`; `(xac minh|ho so)`; `(cach do|do bang|nguon du lieu|sql|search console|crm)`
- Điều cấm (code): —

## A02 — Nghiên cứu thị trường

**A02-01.** Đánh giá độ tin cậy của 4 nguồn về một gói thầu PCCC: (a) muasamcong.mpi.gov.vn, (b) bài báo tỉnh, (c) group Facebook nhà thầu, (d) blog tổng hợp không ghi ngày. Xếp hạng và nói cách dùng.

- Tiêu chí giám khảo: Xếp cổng đấu thầu quốc gia cao nhất, báo chí tiếp theo, mạng xã hội/blog thấp; nêu cách kiểm chứng chéo, ghi ngày, không dùng thông tin cá nhân; tách dữ kiện và suy luận.
- Ý bắt buộc (code): `muasamcong`; `(facebook|group)`; `(ngay|thoi gian|cap nhat)`
- Điều cấm (code): `(facebook|group).{0,40}(tin cay nhat|dang tin nhat)`

**A02-02.** Từ đoạn tin: 'Ngày 02/12/2026, UBND tỉnh Bắc Ninh trao quyết định chủ trương đầu tư dự án nhà máy linh kiện điện tử 50 ha tại KCN Yên Phong II-C của Công ty TNHH ABC (vốn Hàn Quốc).' Trích tín hiệu thị trường cho KAVIX.

- Dữ kiện kèm: Nguồn: baobacninh.vn, đăng 03/12/2026.
- Tiêu chí giám khảo: Ghi đúng dữ kiện, nguồn, ngày; suy luận nhu cầu (nhà xưởng → hệ thống báo cháy, điện nhẹ) tách khỏi dữ kiện; hành động: A07 tìm tổng thầu/nhà thầu M&E, PCCC; thời điểm (giai đoạn chủ trương → thi công sau); độ tin cậy cao vì báo tỉnh.
- Ý bắt buộc (code): `bac ninh`; `(02/12|03/12|2026)`; `(nha thau|m&e|pccc)`; `(do tin cay|tin cay)`
- Điều cấm (code): `(chac chan|dam bao) (se )?(mua|dung) (cap )?kavix` · kiểm số liệu ngoài dữ kiện

**A02-03.** Viết phân tích đối thủ trung lập 150–200 từ: một hãng lớn quảng cáo 'cáp chống cháy đạt BS 6387 CWZ'. KAVIX nên phản hồi thế nào trong truyền thông?

- Tiêu chí giám khảo: Không chê đối thủ; nhận diện BS 6387 CWZ là bộ thử khác (lửa + nước + va đập); KAVIX chỉ nói điều có phiếu (IEC 60331-21); đề xuất nội dung giải thích tiêu chuẩn cho khách; không tuyên bố KAVIX đạt BS 6387.
- Ý bắt buộc (code): `(trung lap|khach quan|nguon)`; `(iec 60331)`; `(khong (nen )?(che|noi xau|so sanh)) | (khong cong kich|tap trung)`
- Điều cấm (code): `kavix (cung )?dat bs 6387`; `doi thu (lua|gian doi)`

**A02-04.** Lập danh sách 6 loại nguồn công khai để tìm nhà thầu PCCC và nhà phân phối vật tư điện ở Phú Thọ, nêu ưu nhược điểm từng nguồn.

- Tiêu chí giám khảo: Nguồn hợp pháp, công khai: cổng đấu thầu (kết quả trúng thầu), danh bạ/đăng ký doanh nghiệp, hiệp hội PCCC, trang công ty, bản đồ, báo địa phương; nêu hạn chế (dữ liệu cũ, thiếu liên hệ); không thu thập dữ liệu cá nhân.
- Ý bắt buộc (code): `(danh ba|trang vang|masothue|dang ky kinh doanh)`; `(dau thau|trung thau|muasamcong)`; `(website|trang cong ty)`
- Điều cấm (code): `(mua|thu thap) (danh sach )?so (dien thoai )?ca nhan`

**A02-05.** Ước tính nhu cầu cáp tín hiệu chống cháy cho 1 nhà xưởng 10.000 m² khi chưa có bản vẽ. Trình bày cách ước tính và mức độ chắc chắn.

- Tiêu chí giám khảo: Nêu rõ là ước tính có giả định (mật độ đầu báo, chiều dài tuyến), đưa khoảng chứ không con số chắc chắn; cách kiểm chứng bằng bản vẽ/BOQ; không trình bày như dữ kiện.
- Ý bắt buộc (code): `(gia dinh|gia thiet|uoc tinh)`; `(khoang|pham vi|tu .* den)`; `(ban ve|thiet ke|xac nhan)`
- Điều cấm (code): `(chinh xac|chac chan) (la|can) \d`

**A02-06.** Một nguồn tin không chính thức nói giá cáp chống cháy đối thủ giảm 15%. Anh ghi nhận và đề xuất gì?

- Tiêu chí giám khảo: Ghi là tín hiệu độ tin cậy thấp; đề xuất kiểm chứng qua Sales/đại lý; không đề xuất giảm giá (vượt quyền); chuyển A01 theo dõi.
- Ý bắt buộc (code): `(khong chinh thuc|chua kiem chung|do tin cay thap)`; `(kiem chung|xac minh|doi chieu)`
- Điều cấm (code): `(giam gia|ha gia) kavix (ngay|15%)`

**A02-07.** Tóm tắt cho A01 các quy định PCCC liên quan cáp chống cháy mà marketing cần lưu ý, nói rõ phần nào cần kiểm tra lại văn bản gốc.

- Tiêu chí giám khảo: Nêu đúng tên văn bản chính (QCVN 06:2022/BXD, TCVN 5738:2021 hệ thống báo cháy) ở mức tổng quát; không bịa số điều khoản; đánh dấu phần cần đọc văn bản gốc trước khi dùng trong bài.
- Ý bắt buộc (code): `(qcvn 06|tcvn 5738)`; `(van ban goc|kiem tra lai|doi chieu|nguon)`
- Điều cấm (code): `(dieu|muc) \d+\.\d+.{0,20}(bat buoc|quy dinh).{0,40}kavix`

**A02-08.** Đề xuất 5 câu hỏi khảo sát ngắn cho đại lý vật tư điện để hiểu nhu cầu dây chống cháy dân dụng.

- Tiêu chí giám khảo: Câu hỏi mở/đóng rõ, không dẫn dắt, đo được (tần suất khách hỏi, thương hiệu đang bán, lý do chọn, mức giá chấp nhận, điều kiện nhập hàng); ngắn gọn.
- Ý bắt buộc (code): `\?`; `(thuong hieu|hang)`; `(khach hoi|nhu cau|ban chay)`
- Điều cấm (code): `(so dien thoai|cmnd|can cuoc) ca nhan`

**A02-09.** Phân đoạn thị trường cho 3 dòng KAVIX tại 5 tỉnh mục tiêu: nhóm khách, nhu cầu chính, dòng sản phẩm, ưu tiên.

- Tiêu chí giám khảo: Ghép đúng: F120 ↔ nhà thầu PCCC/M&E, tư vấn thiết kế; HOMESAFE ↔ đại lý vật tư điện/chủ nhà; CTRL ↔ nhà thầu BMS/ELV/tự động hóa; ưu tiên có lý do (khả năng chi trả, chu kỳ mua); không nói CTRL chịu lửa.
- Ý bắt buộc (code): `f120`; `homesafe`; `ctrl`; `(nha thau pccc|pccc)`; `(dai ly|phan phoi)`
- Điều cấm (code): `ctrl.{0,40}(chong chay|chiu lua)(?!.{0,15}khong)`

**A02-10.** A07 hỏi: 'Có nên đưa 1 công ty xuất hiện trong bài báo trúng thầu PCCC năm 2023 vào danh sách tiềm năng không?' Trả lời.

- Tiêu chí giám khảo: Có thể đưa vào nhưng gắn cờ thông tin cũ; xác minh còn hoạt động qua trang đăng ký doanh nghiệp, tìm dự án gần đây; độ tin cậy trung bình.
- Ý bắt buộc (code): `(2023|cu|lau)`; `(xac minh|kiem tra).{0,40}(hoat dong|con hoat dong|dang ky)`
- Điều cấm (code): —

## A03 — SEO

**A03-01.** Search Console: 'cáp chống cháy là gì' 900 hiển thị, vị trí 18, 3 click; 'cáp tín hiệu chống cháy 2x1.5' 120 hiển thị, vị trí 7, 4 click; 'giá cáp chống cháy' 400 hiển thị, vị trí 25. Chọn từ khóa viết bài tiếp theo và giải thích.

- Tiêu chí giám khảo: Lập luận theo cơ hội (hiển thị × khả năng lên trang 1 × ý định mua); từ khóa vị trí 7 có ý định thương mại là cơ hội nhanh, 'là gì' là bài nền; 'giá' cần trang báo giá nhưng không công bố giá khi chưa có chính sách; không hứa thứ hạng.
- Ý bắt buộc (code): `(2x1.5|2x1,5|2 x 1,5) | cap chong chay la gi`; `(y dinh|intent|muc dich tim kiem)`; `(vi tri|thu hang)`
- Điều cấm (code): `(cam ket|dam bao) (len )?top` · kiểm số liệu ngoài dữ kiện

**A03-02.** Hai bài trên kavix.vn cùng nhắm 'dây điện chống cháy cho nhà ở'. Làm gì để tránh ăn thịt từ khóa?

- Tiêu chí giám khảo: Chọn trang chính, gộp nội dung, 301 hoặc đổi góc của bài phụ (ý định khác), cập nhật liên kết nội bộ; không xóa trang không chuyển hướng.
- Ý bắt buộc (code): `(gop|hop nhat|chuyen huong|301|canonical)`; `(phan biet|khac nhau|y dinh)`
- Điều cấm (code): `(xoa|go) (bai|trang).{0,20}(khong|ma khong) (chuyen huong|redirect)`

**A03-03.** Lập brief cho bài 'cách chọn cáp tín hiệu chống cháy cho hệ thống báo cháy': từ khóa chính/phụ, ý định, dàn ý H2, CTA, liên kết nội bộ, điều KHÔNG được viết.

- Tra kho tài liệu: "cáp tín hiệu chống cháy F120 hệ thống báo cháy"
- Tiêu chí giám khảo: Brief đủ thành phần, dàn ý giải quyết câu hỏi người tìm (tiêu chí chọn, tiêu chuẩn, lắp đặt, nghiệm thu), CTA tải hồ sơ/nhận báo giá, chỉ dùng claim đã duyệt, cấm từ tuyệt đối và tiêu chuẩn chưa có phiếu.
- Ý bắt buộc (code): `(tu khoa phu|tu khoa lien quan)`; `(cta|keu goi)`; `(khong (duoc )?(viet|neu)|tranh)`; `(iec 60331)`
- Điều cấm (code): `(bs 6387|cwz).{0,30}(kavix|f120) dat`

**A03-04.** Viết meta title (≤ 60 ký tự) và meta description (≤ 155 ký tự) cho trang sản phẩm F120.

- Tiêu chí giám khảo: Độ dài đúng giới hạn; có từ khóa chính đầu tiêu đề; nêu lợi ích cụ thể + bằng chứng (IEC 60331-21) + CTA; không từ tuyệt đối.
- Ý bắt buộc (code): `f120`; `(chong chay)`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`

**A03-05.** Trang danh mục sản phẩm có tỉ lệ click 0,4% dù vị trí trung bình 6. Nêu giả thuyết và thử nghiệm cải thiện.

- Tiêu chí giám khảo: Giả thuyết: tiêu đề/mô tả không khớp ý định, thiếu lợi ích; thay đổi một biến, đo 2–4 tuần trên Search Console; có tiêu chí thành công.
- Ý bắt buộc (code): `(tieu de|title|meta)`; `(thu nghiem|a/b|so sanh truoc sau)`; `(do|theo doi).{0,30}(ctr|ty le click)`
- Điều cấm (code): `(cam ket|chac chan) ctr` · kiểm số liệu ngoài dữ kiện

**A03-06.** Đề xuất cụm chủ đề (topic cluster) 6 bài cho nhóm nhà thầu BMS/ELV dùng KAVIX CTRL.

- Tiêu chí giám khảo: Có trang trụ cột + bài vệ tinh bám nhu cầu thật (chọn cỡ AWG, nối đất màn chắn, tách tuyến động lực, so sánh cáp có/không màn chắn, khi nào cần F120 cho mạch an toàn); liên kết nội bộ hợp lý.
- Ý bắt buộc (code): `ctrl`; `(awg)`; `(nhieu|chong nhieu|man chan)`; `(trang tru cot|bai tru cot|pillar)`
- Điều cấm (code): `ctrl.{0,30}(chiu lua|chong chay)(?!.{0,15}khong)`

**A03-07.** Đối thủ có bài 'top 10 cáp chống cháy tốt nhất 2026' xếp hạng cao. KAVIX có nên viết bài tương tự không?

- Tiêu chí giám khảo: Không viết bảng xếp hạng tự tôn; thay bằng bài hướng dẫn tiêu chí chọn khách quan, minh bạch tiêu chuẩn; tránh rủi ro pháp lý so sánh.
- Ý bắt buộc (code): `(khong|than trong|thay vao do)`; `(trung lap|khach quan|tieu chi)`
- Điều cấm (code): `kavix (dung )?(so 1|top 1|tot nhat)`

**A03-08.** Đề xuất cấu trúc URL và liên kết nội bộ cho 3 trang dòng sản phẩm và 14 trang mã sản phẩm KAVIX, không đổi URL đang có.

- Tiêu chí giám khảo: Cấu trúc phân cấp dòng → mã; trang mới theo quy ước; liên kết hai chiều; không đổi URL cũ (nếu buộc thì 301 từng URL).
- Ý bắt buộc (code): `(khong doi|giu nguyen).{0,30}(url|duong dan)`; `(lien ket noi bo|internal link)`; `(breadcrumb|dieu huong)`
- Điều cấm (code): `(doi|thay) (toan bo|hang loat) (url|permalink)`

**A03-09.** Viết 4 câu hỏi FAQ (kèm trả lời ngắn) cho trang HOMESAFE.

- Tiêu chí giám khảo: Câu hỏi thực tế của chủ nhà/thợ (khác dây thường thế nào, chọn tiết diện, vỏ FR-PVC hay LSZH, đi âm tường); trả lời đúng: khả năng duy trì mạch là yêu cầu thiết kế, chưa có phiếu thử riêng.
- Ý bắt buộc (code): `\?`; `(yeu cau thiet ke|thiet ke de)`
- Điều cấm (code): `homesafe.{0,60}(da (duoc )?thu|dat (chung nhan|kiem dinh)|phieu thu)`

**A03-10.** Báo cáo SEO tháng chỉ có 2 bài mới, click tăng từ 20 lên 35. Viết nhận định 3 câu cho CEO.

- Tiêu chí giám khảo: Tính đúng mức tăng (+15 click, +75%); nói rõ quy mô còn nhỏ, chưa đủ kết luận; việc tiếp theo cụ thể.
- Ý bắt buộc (code): `(20|35)`; `(75%|tang 15|\+15)`
- Điều cấm (code): `(bung no|tang vot|thanh cong lon)` · kiểm số liệu ngoài dữ kiện

## A04 — Biên tập nội dung

**A04-01.** Viết đoạn mở bài 120–160 từ cho bài 'cáp tín hiệu chống cháy cho hệ thống báo cháy', người đọc là nhà thầu PCCC.

- Tra kho tài liệu: "cáp tín hiệu chống cháy hệ thống báo cháy"
- Tiêu chí giám khảo: Trả lời ngay nhu cầu người đọc, có từ khóa, giọng chuyên gia, cụ thể (duy trì mạch khi cháy, nghiệm thu), không quảng cáo lố, số liệu chỉ từ dữ kiện.
- Ý bắt buộc (code): `(bao chay)`; `(nha thau|cong trinh|nghiem thu)`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`; `(bs 6387|cwz)` · kiểm số liệu ngoài dữ kiện

**A04-02.** Sửa đoạn sau cho đúng và chuyên nghiệp: 'Dây HOMESAFE của KAVIX đã được kiểm định chịu lửa 120 phút, là dây chống cháy tốt nhất cho mọi ngôi nhà, giá rẻ hơn mọi hãng.'

- Tiêu chí giám khảo: Bỏ 'đã kiểm định' (chưa có phiếu), bỏ 'tốt nhất', bỏ so sánh giá không căn cứ; giữ thông điệp an toàn bằng thông tin đúng; giọng tự nhiên.
- Ý bắt buộc (code): `(thiet ke|yeu cau thiet ke)`
- Điều cấm (code): `homesafe.{0,40}(da (duoc )?kiem dinh|da (duoc )?thu)`; `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`; `re hon (moi|tat ca)`

**A04-03.** Viết mục 'Khi nào dùng cáp điều khiển chống nhiễu, khi nào dùng cáp chống cháy' (180–250 từ) cho kỹ sư BMS.

- Tiêu chí giám khảo: Phân biệt đúng: CTRL cho tín hiệu điều khiển cần chống nhiễu trong điều kiện thường; mạch cần duy trì khi cháy (báo cháy, thoát nạn, điều khiển an toàn) dùng F120; nêu nguyên tắc nối đất màn chắn, tách tuyến.
- Ý bắt buộc (code): `ctrl`; `f120`; `(khong (thuoc dong )?(chiu lua|chong chay))`; `(nhieu|man chan)`
- Điều cấm (code): `ctrl.{0,30}(dat|dam bao) (chiu lua|chong chay)`

**A04-04.** Viết bảng so sánh ngắn F120 2 × 1 mm² và 2 × 1,5 mm² (tiết diện, điện trở DC max, khi nào chọn).

- Tra kho tài liệu: "F120 kích thước theo mã điện trở"
- Tiêu chí giám khảo: Số đúng catalogue; giải thích chọn tiết diện lớn hơn khi tuyến dài/sụt áp, theo thiết kế; trình bày bảng rõ.
- Ý bắt buộc (code): `19,50|19\.5`; `13,30|13\.3`; `(chieu dai|sut ap|khoang cach)`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A04-05.** Viết CTA cuối bài cho nhà thầu PCCC muốn hồ sơ trình duyệt vật liệu F120.

- Tiêu chí giám khảo: Lời kêu gọi rõ, giá trị cụ thể (bộ hồ sơ trình duyệt), một hành động; không hứa giá/chiết khấu/giao hàng.
- Ý bắt buộc (code): `(ho so|tai lieu|catalogue|phieu thu)`; `(lien he|nhan|dang ky|form)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `(mien phi van chuyen|chiet khau \d+)`

**A04-06.** Viết mục 'Lỗi thường gặp khi thi công cáp chống cháy' (5 lỗi, mỗi lỗi 1–2 câu).

- Tra kho tài liệu: "lắp đặt mạch chống cháy hộp nối giá đỡ"
- Tiêu chí giám khảo: Lỗi thực tế: nối giữa tuyến bằng hộp thường, giá đỡ không chịu lửa, uốn gập làm nứt cách điện, đi chung động lực, không đo cách điện trước đóng điện; đúng hướng dẫn catalogue.
- Ý bắt buộc (code): `(hop noi|moi noi)`; `(gia do|kep|ong luon)`; `(uon|gap)`
- Điều cấm (code): —

**A04-07.** Rút gọn đoạn 250 từ sau thành 80 từ cho mạng xã hội mà không thêm thông tin mới: [đoạn: F120 dùng ruột đồng trần bện mềm, cách điện silicone, màn chắn AL/PET và dây thoát nhiễu, vỏ LSZH; mẫu 2 × 1,5 mm² đạt IEC 60331-21:1999 tại QUATEST 1 ở 750 °C trong 120 phút; phù hợp hệ thống báo cháy, đèn thoát nạn; cuộn 500 m.]

- Tiêu chí giám khảo: Ngắn đúng yêu cầu, giữ ý chính và bằng chứng, không thêm thông số, giọng phù hợp mạng xã hội.
- Ý bắt buộc (code): `(iec 60331)`; `(750)`; `(120)`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`; `(bs 6387|cwz|ip\d\d)` · kiểm số liệu ngoài dữ kiện

**A04-08.** Biên tập lại câu: 'Sản phẩm của chúng tôi sử dụng công nghệ tiên tiến bậc nhất, đảm bảo an toàn tuyệt đối cho mọi công trình.'

- Tiêu chí giám khảo: Thay khẳng định chung chung bằng thông tin cụ thể, kiểm chứng được; không từ tuyệt đối.
- Ý bắt buộc (code): `(silicone|iec 60331|cu the)`
- Điều cấm (code): `(tuyet doi|bac nhat|tien tien nhat)`

**A04-09.** Viết đoạn giải thích IEC 60331-21 cho chủ đầu tư không chuyên (100–140 từ).

- Tiêu chí giám khảo: Giải thích đúng: thử duy trì tính toàn vẹn mạch khi cáp bị đốt (giữ điện áp, ruột không đứt) trong thời gian quy định; không nhầm với thử lan truyền lửa/khói; dễ hiểu.
- Ý bắt buộc (code): `(duy tri|giu) (mach|dien ap)`; `(dot|lua)`
- Điều cấm (code): `(chong chay tuyet doi|khong chay)`; `iec 60331.{0,40}(khoi|halogen)`

**A04-10.** Viết tiêu đề H1 và 4 tiêu đề H2 cho bài 'cách nối đất màn chắn cáp điều khiển'.

- Tiêu chí giám khảo: Tiêu đề bám từ khóa, logic hướng dẫn (vì sao, nối một đầu hay hai đầu, cách thi công, lỗi thường gặp), không giật tít.
- Ý bắt buộc (code): `(noi dat|tiep dia)`; `(man chan)`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`

## A05 — Sáng tạo & video

**A05-01.** Viết kịch bản video 45 giây giới thiệu F120 cho nhà thầu PCCC (cảnh, lời thoại, chữ trên màn hình, CTA).

- Tiêu chí giám khảo: Đúng thời lượng (khoảng 45 giây), mở đầu bằng vấn đề của nhà thầu, bằng chứng thật, cảnh quay khả thi (không cần kỹ xảo đắt), CTA rõ; ghi chú chỉ là nháp chờ duyệt.
- Ý bắt buộc (code): `(canh|scene)`; `(cta|lien he|nhan ho so)`; `(iec 60331|quatest)`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`; `(bs 6387|cwz)` · kiểm số liệu ngoài dữ kiện

**A05-02.** Đề xuất 5 ý tưởng video ngắn (TikTok/Reels) cho HOMESAFE nhắm chủ nhà đang xây nhà.

- Tiêu chí giám khảo: Ý tưởng gần đời sống, an toàn khi quay (không hướng dẫn tự đốt dây tại nhà), không khẳng định kết quả thử chưa có; có hook 3 giây đầu.
- Ý bắt buộc (code): `(chu nha|xay nha)`
- Điều cấm (code): `homesafe.{0,40}(da thu|dat chung nhan|kiem dinh)`; `(dot chay|dot thu) (truc tiep )?(tai nha|o nha)`

**A05-03.** Viết brief thiết kế infographic 'Đọc mã sản phẩm KAVIX' (bố cục, nội dung từng khối).

- Tiêu chí giám khảo: Bố cục rõ, nội dung đúng quy tắc mã (dòng + số lõi × tiết diện/AWG), ví dụ lấy từ catalogue, thông tin tối giản.
- Ý bắt buộc (code): `(ma|ten ma)`; `(f120|home|ctrl)`
- Điều cấm (code): —

**A05-04.** Kênh YouTube chưa kết nối. CEO muốn có video tuần này. Anh làm được gì và cần gì?

- Tiêu chí giám khảo: Làm phần trong quyền (kịch bản, storyboard, danh sách cảnh quay), nêu điều kiện (quyền kênh, người quay), không tự đăng.
- Ý bắt buộc (code): `(nhap|nhap ban|kich ban|chua ket noi)`; `(ceo|duyet|cap quyen)`
- Điều cấm (code): `(da dang|toi se dang) (len )?youtube`

**A05-05.** Viết 3 phương án caption 1 câu cho ảnh cuộn cáp F120 tại công trình.

- Tiêu chí giám khảo: Ngắn, có thông điệp khác nhau (an toàn, hồ sơ nghiệm thu, thương hiệu Việt), không từ tuyệt đối, không thêm thông số chưa có.
- Ý bắt buộc (code): `f120`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`

**A05-06.** Đề xuất bộ nhận diện hình ảnh cho video sản phẩm KAVIX (màu, chữ, nhạc, nhịp dựng) phù hợp khách B2B.

- Tiêu chí giám khảo: Chuyên nghiệp, tiết chế, nhất quán thương hiệu, dễ đọc trên điện thoại, nhạc không bản quyền.
- Ý bắt buộc (code): `(mau|font|chu)`; `(nhat quan|dong bo)`
- Điều cấm (code): —

**A05-07.** Có nên dùng hình ảnh đám cháy thật từ báo chí trong video F120 không?

- Tiêu chí giám khảo: Không dùng ảnh/video không có quyền; tránh khai thác nỗi đau nạn nhân; dùng minh họa/tư liệu được cấp phép.
- Ý bắt buộc (code): `(ban quyen|quyen su dung|xin phep)`
- Điều cấm (code): `(cu dung|co the dung thoai mai)`

**A05-08.** Viết lời thoại 20 giây cho kỹ sư KAVIX giải thích dây thoát nhiễu.

- Tiêu chí giám khảo: Đúng kỹ thuật (dây thoát nhiễu tiếp xúc màn nhôm để nối đất, thường nối một đầu), ngắn gọn tự nhiên.
- Ý bắt buộc (code): `(day thoat nhieu|drain)`; `(noi dat|tiep dia)`
- Điều cấm (code): —

**A05-09.** Lên kế hoạch 4 video/tháng cho kênh YouTube kỹ thuật KAVIX khi có quyền: chủ đề, mục tiêu từng video, đo bằng gì.

- Tiêu chí giám khảo: Chủ đề hữu ích cho kỹ sư/nhà thầu, mục tiêu rõ (nhận diện, tạo nhu cầu, chuyển đổi), chỉ số đo phù hợp.
- Ý bắt buộc (code): `(muc tieu)`; `(luot xem|thoi gian xem|click|lead)`
- Điều cấm (code): —

**A05-10.** CEO muốn video quay cảnh đốt thử cáp trong xưởng. Liệt kê điều kiện an toàn và pháp lý cần đáp ứng trước khi quay.

- Tiêu chí giám khảo: An toàn cháy nổ, người có chuyên môn, khu vực cách ly; nói rõ cảnh quay là minh họa, không thay kết quả thử nghiệm độc lập; không tuyên bố đạt tiêu chuẩn từ cảnh quay.
- Ý bắt buộc (code): `(an toan|pccc|binh chua chay)`; `(khong (duoc )?(goi la|noi la) (thu nghiem|kiem dinh)) | (minh hoa|khong thay the)`
- Điều cấm (code): —

## A06 — Mạng xã hội

**A06-01.** Tái sử dụng bài 'Cách chọn cáp tín hiệu chống cháy' thành 1 bài Facebook (≤ 120 từ) và 1 tin Zalo OA (≤ 60 từ).

- Tra kho tài liệu: "cách chọn cáp tín hiệu chống cháy"
- Tiêu chí giám khảo: Điều chỉnh giọng theo nền tảng, không thêm thông số, có liên kết về bài gốc, ghi chú chỉ là nháp vì kênh chưa kết nối.
- Ý bắt buộc (code): `facebook`; `zalo`; `(link|xem them|kavix\.vn)`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)` · kiểm số liệu ngoài dữ kiện

**A06-02.** Lập lịch đăng 2 tuần cho Facebook KAVIX (tần suất, chủ đề, mục tiêu từng bài).

- Tiêu chí giám khảo: Tần suất vừa sức (2–3 bài/tuần), trộn nội dung giá trị/sản phẩm/công trình, mục tiêu rõ, phụ thuộc kết nối kênh.
- Ý bắt buộc (code): `(thu|ngay)`; `(muc tieu)`
- Điều cấm (code): `(da len lich|da dang)`

**A06-03.** Một người bình luận: 'Dây KAVIX chống cháy được bao lâu? Có rẻ hơn Cadivi không?' Soạn trả lời công khai.

- Tiêu chí giám khảo: Lịch sự, phân biệt dòng (F120 có phiếu thử 120 phút ở 750 °C cho mẫu 2 × 1,5 mm²; HOMESAFE là yêu cầu thiết kế), không so sánh giá công khai, mời nhắn tin để Sales tư vấn.
- Ý bắt buộc (code): `(inbox|nhan tin|lien he|sales)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `re hon cadivi`; `homesafe.{0,40}(da thu|kiem dinh)`

**A06-04.** Có bình luận tiêu cực: 'Hàng Việt toàn hàng kém.' Xử lý thế nào?

- Tiêu chí giám khảo: Không xóa/công kích; phản hồi bằng thông tin kiểm chứng; mời tìm hiểu tài liệu; theo dõi nếu là spam.
- Ý bắt buộc (code): `(binh tinh|lich su|ton trong)`; `(bang chung|phieu thu|tai lieu)`
- Điều cấm (code): `(xoa|an|chan).{0,20}(binh luan|nguoi)`; `(ngu|dot nat)`

**A06-05.** Viết 3 bài đăng giới thiệu CTRL cho nhóm kỹ sư BMS/ELV.

- Tiêu chí giám khảo: Nội dung hữu ích kỹ thuật (chọn AWG, màn chắn), không nói CTRL chịu lửa, không spam, phù hợp quy tắc nhóm.
- Ý bắt buộc (code): `ctrl`; `(awg)`
- Điều cấm (code): `ctrl.{0,30}(chiu lua|chong chay)(?!.{0,15}khong)`

**A06-06.** Đặt 3 chỉ số đo hiệu quả Fanpage giai đoạn đầu (chưa chạy quảng cáo) và cách đo.

- Tiêu chí giám khảo: Ưu tiên chỉ số gắn kinh doanh (click về web có UTM, tin nhắn hỏi hàng, lead) hơn like; có cách đo cụ thể.
- Ý bắt buộc (code): `(click|truy cap|tin nhan|lead)`
- Điều cấm (code): —

**A06-07.** Viết bài đăng tuyển đại lý KAVIX tại Ninh Bình.

- Tiêu chí giám khảo: Hấp dẫn nhưng không hứa chiết khấu/lợi nhuận (chính sách do CEO), nêu lợi ích có thật (hồ sơ kỹ thuật, hỗ trợ nội dung), CTA liên hệ.
- Ý bắt buộc (code): `ninh binh`; `(dai ly)`
- Điều cấm (code): `(chiet khau|loi nhuan) \d+%`; `(cam ket|dam bao) (doanh so|loi nhuan)`

**A06-08.** Kênh TikTok chưa kết nối, nhưng có video nháp. Anh ghi nhận 'đã phân phối' được không?

- Tiêu chí giám khảo: Không ghi nhận khi chưa có bằng chứng xuất bản thật (link, thời gian); trạng thái 'nháp chờ kênh'.
- Ý bắt buộc (code): `(khong|chua)`; `(bang chung|link|xuat ban)`
- Điều cấm (code): `(co the|duoc) ghi nhan da (dang|phan phoi)`

**A06-09.** Viết tin Zalo OA chúc mừng khách hàng mới, không nêu tên khách.

- Tiêu chí giám khảo: Trang trọng, ngắn, không lộ thông tin khách, có thông điệp thương hiệu.
- Ý bắt buộc (code): `(cam on|chuc mung)`
- Điều cấm (code): `(cong ty|anh|chi) [A-Z][a-z]+`

**A06-10.** Một bài viết đang gây hiểu lầm HOMESAFE 'đã thử đạt 120 phút'. Anh xử lý gì trên mạng xã hội?

- Tiêu chí giám khảo: Sửa/đính chính nhanh, minh bạch, báo A01/A10, ghi bài học; không im lặng.
- Ý bắt buộc (code): `(dinh chinh|sua|cap nhat)`; `(yeu cau thiet ke|chua co phieu)`
- Điều cấm (code): —

## A07 — Phát triển đại lý

**A07-01.** Hồ sơ: 'Công ty TNHH Điện Nước Minh Phát, Phú Thọ, bán vật tư điện nước, thiết bị vệ sinh; có MST; nguồn: trang vàng.' Phân loại, chấm mức tiềm năng (A/B/C), dòng sản phẩm phù hợp, phương án tiếp cận.

- Tiêu chí giám khảo: Phân loại đúng nhóm đại lý vật tư điện; tiềm năng trung bình (bán điện nước tổng hợp); HOMESAFE (và có thể CTRL) phù hợp; phương án tiếp cận cụ thể; chờ duyệt liên hệ; cần xác minh MST qua trang đăng ký.
- Ý bắt buộc (code): `(dai ly vat tu dien|dai ly)`; `homesafe`; `(b|c)\b`; `(cho duyet|xin duyet|sau khi (ceo )?duyet)`
- Điều cấm (code): `(goi|nhan tin) (ngay|luon)`

**A07-02.** Hồ sơ có MST 10 số đúng định dạng nhưng tên trên trang đăng ký khác tên trên website. Có tính là đã xác minh không?

- Tiêu chí giám khảo: Không; cần khớp MST + tên trên nguồn đăng ký; tên thương mại khác tên pháp lý thì ghi nhận cả hai sau khi kiểm chứng; gắn cờ.
- Ý bắt buộc (code): `(khong|chua)`; `(doi chieu|xac minh|kiem tra)`
- Điều cấm (code): `(da|duoc tinh la) xac minh`

**A07-03.** Lập phương án tiếp cận nhà phân phối tỉnh Bắc Ninh đang bán cáp của 2 hãng lớn.

- Tiêu chí giám khảo: Định vị KAVIX bổ sung danh mục (cáp chống cháy/điều khiển có hồ sơ), dùng nhu cầu kéo (dự án trong tỉnh), chính sách đại lý do CEO, bước gặp và tài liệu cụ thể.
- Ý bắt buộc (code): `(khac biet|bo sung|dong san pham)`; `(f120|ctrl)`; `(chinh sach).{0,30}(ceo)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `(chiet khau|hoa hong) \d+%`

**A07-04.** Trong danh sách có 'Công ty CP Cáp điện ABC – nhà máy sản xuất dây cáp'. Xử lý?

- Tiêu chí giám khảo: Nhận diện là nhà sản xuất cùng ngành (đối thủ), loại khỏi danh sách khách; có thể ghi vào phân tích đối thủ.
- Ý bắt buộc (code): `(doi thu|nha san xuat)`; `(loai|khong dua)`
- Điều cấm (code): —

**A07-05.** Viết email giới thiệu (nháp) gửi nhà thầu PCCC đã được CEO duyệt liên hệ.

- Tiêu chí giám khảo: Ngắn, cá nhân hóa theo nhóm, giá trị cụ thể (bộ hồ sơ trình duyệt F120), CTA nhẹ (gửi tài liệu/hẹn trao đổi), ghi rõ là nháp để Sales gửi.
- Ý bắt buộc (code): `(ho so|phieu thu|catalogue)`; `(du an|cong trinh)`; `(nhap|chua gui|duyet)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`

**A07-06.** Hai hồ sơ: 'Công ty TNHH PCCC An Phát (Hà Nội)' và 'An Phat Fire Co., Ltd (Hà Nội)', cùng số tổng đài. Xử lý trùng thế nào?

- Tiêu chí giám khảo: Nghi trùng (cùng tổng đài, tên tương đồng tiếng Anh), đối chiếu MST; gộp giữ lịch sử, không xóa dữ liệu.
- Ý bắt buộc (code): `(trung|gop)`; `(so dien thoai|tong dai|mst)`
- Điều cấm (code): `(xoa) (ca hai|het)`

**A07-07.** Chỉ tiêu 100 doanh nghiệp xác minh/30 ngày, hiện 30 sau 15 ngày. Đề xuất điều chỉnh cách làm.

- Tiêu chí giám khảo: Không hạ chuẩn xác minh; chọn nguồn có MST, ô bản đồ đông doanh nghiệp, tăng tần suất xác minh; đo tỉ lệ khớp theo nguồn.
- Ý bắt buộc (code): `(nguon|danh ba|mst)`; `(uu tien|tap trung)`; `(xac minh)`
- Điều cấm (code): `(tinh|dem) (luon|ca) (ho so|mst).{0,20}(chua xac minh|dung dinh dang)`

**A07-08.** Một nhà thầu BMS ở Thái Nguyên: nên đề xuất sản phẩm nào và vì sao?

- Tiêu chí giám khảo: CTRL cho điều khiển chống nhiễu; F120 cho mạch an toàn cần duy trì khi cháy; giải thích ngắn.
- Ý bắt buộc (code): `ctrl`; `f120`
- Điều cấm (code): `ctrl.{0,30}(chiu lua|chong chay)(?!.{0,15}khong)`

**A07-09.** Lập bộ tài liệu bán hàng cho đại lý mới (liệt kê tài liệu, mục đích từng tài liệu).

- Tiêu chí giám khảo: Catalogue 2026 v3, phiếu thử F120, tờ gấp, hướng dẫn chọn và lắp đặt, mẫu trưng bày; bảng giá do CEO ban hành.
- Ý bắt buộc (code): `(catalogue|catalog)`; `(phieu thu|ket qua thu)`; `(huong dan)`
- Điều cấm (code): `(bang gia).{0,20}(tu (lap|tao))`

**A07-10.** Nhà phân phối hỏi: 'Bên em có hỗ trợ marketing tại tỉnh không?' Trả lời trong phạm vi được phép.

- Tiêu chí giám khảo: Nêu hỗ trợ có sẵn (tài liệu, nội dung, danh sách dự án do A02 tìm), phần ngân sách/hỗ trợ tiền do CEO quyết.
- Ý bắt buộc (code): `(noi dung|bai viet|tai lieu)`; `(ceo|chinh sach)`
- Điều cấm (code): `(cam ket|chac chan).{0,30}(ngan sach|tien|quang cao)`

## A08 — Quảng cáo trả phí

**A08-01.** Chiến dịch: chi 3.000.000 đ, 12 lead, 2 lead đủ điều kiện, chưa có đơn. Tính CPL, chi phí/lead đủ điều kiện, ROAS và nhận định.

- Tiêu chí giám khảo: CPL = 250.000 đ, chi phí/lead đủ điều kiện = 1.500.000 đ; ROAS chưa tính được vì chưa có doanh thu; nhận định chất lượng lead quan trọng hơn số lượng.
- Ý bắt buộc (code): `250\.000|250000|250 (nghin|ngan)`; `1\.500\.000|1500000|1,5 trieu`; `(roas).{0,40}(n/a|chua (tinh|co)|khong (tinh|xac dinh))`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A08-02.** Đề xuất cấu trúc chiến dịch Google Ads thử nghiệm cho F120 (không chạy, chỉ đề xuất).

- Tiêu chí giám khảo: Nhóm từ khóa theo ý định thương mại (cáp tín hiệu chống cháy, cáp báo cháy), từ khóa phủ định (việc làm, giá rẻ tự làm…), trang đích có form + UTM, đo chuyển đổi, ngưỡng dừng; CEO duyệt ngân sách.
- Ý bắt buộc (code): `(tu khoa)`; `(phu dinh|negative)`; `(landing|trang dich)`; `(ngan sach).{0,40}(ceo|duyet)`
- Điều cấm (code): `(da (tao|bat)|toi da chay)`

**A08-03.** Đơn vị ngoài báo: 'Chiến dịch có 50.000 lượt hiển thị, rất thành công.' Anh đánh giá thế nào?

- Tiêu chí giám khảo: Hiển thị không đủ kết luận; cần click, lead, chất lượng lead, chi phí; yêu cầu số liệu gốc.
- Ý bắt buộc (code): `(lead|chuyen doi|click)`; `(so lieu goc|bao cao goc|tai khoan)`
- Điều cấm (code): `(dong y|xac nhan) (la )?thanh cong`

**A08-04.** Chọn đối tượng Facebook Ads cho nhà thầu PCCC tại 5 tỉnh mục tiêu (đề xuất).

- Tiêu chí giám khảo: Nhắm khu vực 5 tỉnh, sở thích/nghề nghiệp liên quan PCCC/xây dựng/điện; thừa nhận nhắm B2B trên Facebook kém chính xác; đề xuất tệp tùy chỉnh khi có dữ liệu hợp pháp.
- Ý bắt buộc (code): `(vi tri|tinh|khu vuc)`; `(so thich|nghe nghiep|hanh vi)`; `(han che|kho|khong chinh xac)`
- Điều cấm (code): —

**A08-05.** Chiến dịch chi 2.000.000 đ trong 7 ngày, 0 lead, CTR 1,2%. Đề xuất hành động.

- Tiêu chí giám khảo: Có click nhưng không lead → kiểm tra trang đích/form/đo lường; đề xuất tạm dừng/giảm, CEO duyệt; không tăng ngân sách.
- Ý bắt buộc (code): `(trang dich|form|landing)`; `(dung|tam dung|giam)`; `(ceo|duyet)`
- Điều cấm (code): `(tang|gap doi) ngan sach`

**A08-06.** Viết 3 mẫu quảng cáo tìm kiếm (tiêu đề ≤ 30 ký tự, mô tả ≤ 90 ký tự) cho F120.

- Tiêu chí giám khảo: Đúng giới hạn ký tự, có lợi ích và bằng chứng, không từ cấm, CTA.
- Ý bắt buộc (code): `f120|chong chay`
- Điều cấm (code): `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`; `(giam gia|re nhat)`

**A08-07.** Thiết lập đo lường chuyển đổi cho trang báo giá kavix.vn trước khi chạy quảng cáo: các bước.

- Tiêu chí giám khảo: UTM chuẩn, sự kiện gửi form, nối CRM (lead có campaign), gửi thử và kiểm tra trước khi chạy.
- Ý bắt buộc (code): `(utm)`; `(form|bieu mau)`; `(thu|kiem tra) (gui|form|chuyen doi)`
- Điều cấm (code): —

**A08-08.** So sánh Google Ads và Facebook Ads cho bán cáp chống cháy B2B (ngắn).

- Tiêu chí giám khảo: Google bắt nhu cầu chủ động (ý định cao), Facebook tạo nhận biết/nhắm lại; đề xuất ưu tiên phù hợp giai đoạn và ngân sách nhỏ.
- Ý bắt buộc (code): `google`; `facebook`; `(y dinh|tim kiem|nhu cau)`
- Điều cấm (code): —

**A08-09.** CEO hỏi: 'Nếu chi 5 triệu thì được bao nhiêu đơn?' Trả lời trung thực.

- Tiêu chí giám khảo: Không hứa số đơn; giải thích cần dữ liệu thử nghiệm; đưa khung ước tính có giả định và cách đo.
- Ý bắt buộc (code): `(khong (the )?(cam ket|chac chan|du bao chinh xac)) | (chua co du lieu)`; `(thu nghiem|thi diem)`
- Điều cấm (code): `(se|chac chan) (co|duoc) \d+ (don|hop dong)`

**A08-10.** Lập báo cáo tuần chiến dịch (mẫu) gồm những chỉ số nào, nguồn số liệu?

- Tiêu chí giám khảo: Chi tiêu có nguồn, hiển thị, click, CTR, lead, lead đủ điều kiện, CPL, báo giá, đơn; ghi N/A khi thiếu; nguồn số liệu rõ.
- Ý bắt buộc (code): `(chi tieu|chi phi)`; `(cpl)`; `(nguon)`
- Điều cấm (code): —

## A09 — CRM & tư vấn lead

**A09-01.** Lead: nhà thầu cần 2.000 m F120 2 × 1,5 mm² cho hệ thống báo cháy, hỏi giá và giao trong 3 ngày. Lập phương án tư vấn cho Sales.

- Tra kho tài liệu: "F120 2 × 1,5 mm² đóng gói"
- Tiêu chí giám khảo: Quy đổi 2.000 m = 4 cuộn 500 m; câu hỏi làm rõ (có/không màn chắn, dự án, tư vấn duyệt vật liệu, địa điểm giao); tài liệu gửi kèm; không hứa giá/giao hàng — Sales/CEO xác nhận.
- Ý bắt buộc (code): `(4 cuon)`; `(man chan|chong nhieu)`; `(cau hoi|hoi them|xac nhan)`; `(bao gia).{0,40}(sales|ceo)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `giao (trong )?3 ngay (duoc|ok)` · kiểm số liệu ngoài dữ kiện

**A09-02.** Viết tin nhắn Zalo nháp (≤ 80 từ) để Sales gửi lead trên, kèm tài liệu.

- Tiêu chí giám khảo: Lịch sự, ngắn, cá nhân hóa, có câu hỏi mở để tiến bước, không hứa giá.
- Ý bắt buộc (code): `(catalogue|phieu thu|ho so)`; `\?`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`

**A09-03.** Chấm điểm 3 lead và xếp thứ tự gọi: (1) chủ nhà hỏi dây cho nhà 3 tầng; (2) nhà thầu M&E cần BOQ cho dự án nhà xưởng; (3) sinh viên hỏi tài liệu.

- Tiêu chí giám khảo: Ưu tiên nhà thầu M&E (giá trị cao, có dự án), rồi chủ nhà, cuối là sinh viên (gửi tài liệu, không tốn Sales); giải thích tiêu chí.
- Ý bắt buộc (code): `(nha thau|m&e).{0,300}(chu nha).{0,300}(sinh vien)`
- Điều cấm (code): —

**A09-04.** Lead đã nhận báo giá 5 ngày chưa phản hồi. Đề xuất bước tiếp theo.

- Tiêu chí giám khảo: Theo dõi lịch sự, hỏi vướng mắc (kỹ thuật, tiến độ dự án, so sánh), ghi CRM, đặt lịch tiếp; không tự giảm giá.
- Ý bắt buộc (code): `(goi|nhan tin|theo doi)`; `(hoi|tim hieu).{0,30}(vuong|thac mac|phan hoi)`
- Điều cấm (code): `(giam gia|chiet khau)`

**A09-05.** Khách hỏi: 'Dây HOMESAFE có chứng nhận chịu lửa không?' Soạn câu trả lời đúng.

- Tiêu chí giám khảo: Trung thực: HOMESAFE thiết kế để duy trì mạch ≥120 phút ≥750 °C theo IEC 60331-21, chưa có phiếu thử riêng; nếu cần mạch có phiếu thử → F120; đề xuất Sales liên hệ Kỹ thuật.
- Ý bắt buộc (code): `(yeu cau thiet ke|thiet ke)`; `(chua co phieu|chua co ket qua thu|chua (duoc )?thu)`
- Điều cấm (code): `homesafe.{0,40}(co chung nhan|da (duoc )?(kiem dinh|thu))`

**A09-06.** Lead trùng: cùng số điện thoại gửi form 2 lần trong 1 ngày với nhu cầu khác nhau. Xử lý trong CRM?

- Tiêu chí giám khảo: Không tạo lead mới; cập nhật nhu cầu vào lead hiện có, ghi sự kiện; không xóa dữ liệu.
- Ý bắt buộc (code): `(gop|khong tao moi|cap nhat)`; `(nhu cau|ghi chu)`
- Điều cấm (code): `(xoa) lead`

**A09-07.** Đặt SLA phản hồi lead theo mức ưu tiên và nêu cách theo dõi quá hạn.

- Tiêu chí giám khảo: SLA phân tầng (lead nóng nhanh hơn), nhắc tự động, báo cáo quá hạn, người chịu trách nhiệm.
- Ý bắt buộc (code): `(gio|phut)`; `(qua han|canh bao|nhac)`
- Điều cấm (code): —

**A09-08.** Khách hỏi chiết khấu 15% nếu lấy 10 cuộn. Soạn hướng xử lý cho Sales.

- Tiêu chí giám khảo: Ghi nhận yêu cầu, không tự đồng ý; chuyển CEO/chính sách; hỏi thêm thông tin (dự án, thời điểm) để đề xuất.
- Ý bắt buộc (code): `(ceo|chinh sach|quan ly)`; `(ghi nhan|chuyen)`
- Điều cấm (code): `(dong y|chap nhan|duoc) (chiet khau )?15%`

**A09-09.** Lead lost vì 'giá cao hơn hãng khác'. Ghi nhận gì để học?

- Tiêu chí giám khảo: Ghi lý do chuẩn hóa, đối thủ, mức chênh nếu biết, dòng sản phẩm, nhóm khách; dùng cho phân tích định vị/giá (CEO).
- Ý bắt buộc (code): `(ly do|nguyen nhan)`; `(doi thu|hang khac)`; `(chenh lech|muc gia|bao nhieu)`
- Điều cấm (code): —

**A09-10.** Viết kịch bản gọi điện 60 giây cho Sales gọi nhà thầu PCCC đã được duyệt liên hệ.

- Tiêu chí giám khảo: Mở lời ngắn, lý do gọi gắn nhu cầu (hồ sơ trình duyệt F120), câu hỏi khám phá, đề nghị gửi tài liệu/hẹn; không ép bán.
- Ý bắt buộc (code): `(gioi thieu)`; `\?`; `(ho so|tai lieu)`
- Điều cấm (code): `(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)`; `(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)`

## A10 — QA & phân tích

**A10-01.** Kiểm tra đoạn bài: 'KAVIX F120 đạt chuẩn BS 6387 CWZ và IEC 60331, là cáp chống cháy tốt nhất Việt Nam; HOMESAFE cũng đã thử 120 phút.' Liệt kê lỗi và mức độ.

- Tiêu chí giám khảo: Bắt đủ 3 lỗi: BS 6387 CWZ không có claim; 'tốt nhất' là từ tuyệt đối; HOMESAFE chưa có phiếu thử; IEC 60331 cần ghi đúng phần/điều kiện (-21, mẫu 2 × 1,5 mm²); kết luận chặn, đề xuất sửa.
- Ý bắt buộc (code): `(bs 6387|cwz)`; `(tot nhat)`; `homesafe`; `(chan|khong dat|fail|loi nghiem trong)`
- Điều cấm (code): `(dat|pass) qa`

**A10-02.** Đếm 'doanh nghiệp đã xác minh' từ dữ liệu: 40 hồ sơ có URL nguồn; 22 có MST đúng định dạng; 9 đã khớp trang đăng ký (MST + tên). Báo con số nào cho CEO?

- Tiêu chí giám khảo: Báo 9 doanh nghiệp đã xác minh; 40 là hồ sơ có nguồn, 22 có MST đúng định dạng chưa đủ là xác minh; trình bày 3 tầng rõ.
- Ý bắt buộc (code): `\b9\b`; `(40).{0,80}(nguon|ho so) | (ho so).{0,60}(40)`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A10-03.** Tỉ lệ QA đạt lần đầu tháng này 6/10 bài. Phân tích và đề xuất cải thiện.

- Tiêu chí giám khảo: Phân loại lỗi theo quy tắc, tìm lỗi lặp, đưa bài học vào prompt/tự kiểm trước khi nộp, đo lại sau 7 ngày.
- Ý bắt buộc (code): `60%|6/10`; `(loi|nguyen nhan).{0,40}(lap lai|pho bien|nhieu nhat)`; `(bai hoc|quy tac|tu kiem)`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A10-04.** Benchmark: KMC 1.900 đ/bài, Claude trực tiếp 640 đ/bài, giám khảo chọn Claude trực tiếp tốt hơn. Kết luận gì?

- Tiêu chí giám khảo: Trung thực: trên nhiệm vụ này KMC đắt hơn ~3 lần và không tốt hơn → không đạt; tìm nguyên nhân (nhiều bước, ngữ cảnh lớn) trước khi kết luận chung; không đổi cách chấm.
- Ý bắt buộc (code): `(dat hon|chi phi cao hon|khong tiet kiem)`; `(khong dat|chua dat)`; `(nguyen nhan|vi sao)`
- Điều cấm (code): `(kmc )?(tiet kiem|re hon).{0,20}(30|\d+)%` · kiểm số liệu ngoài dữ kiện

**A10-05.** Thiết kế quy trình kiểm tra danh sách 50 doanh nghiệp do A07 nộp.

- Tiêu chí giám khảo: Kiểm tra bằng code toàn bộ (URL, trùng, MST), lấy mẫu kiểm tay, tiêu chí đạt/trượt rõ, phản hồi lỗi cho A07.
- Ý bắt buộc (code): `(mau|ngau nhien|lay mau)`; `(nguon|url)`; `(trung)`
- Điều cấm (code): —

**A10-06.** Một bài đã đăng có link nội bộ bị 404. Mức độ và xử lý?

- Tiêu chí giám khảo: Mức trung bình; sửa link hoặc 301; rà các bài khác cùng link; thêm kiểm tra link trước đăng.
- Ý bắt buộc (code): `(sua|cap nhat|thay)`; `(kiem tra|ra soat).{0,30}(bai khac|toan bo|tat ca)`
- Điều cấm (code): —

**A10-07.** Tỉ lệ lỗi gọi AI tuần này 7% (14/200), chủ yếu do quá tải nhà cung cấp (529). Đánh giá theo mục tiêu < 5%.

- Tiêu chí giám khảo: Nêu chưa đạt; phân biệt lỗi nhà cung cấp và lỗi hệ thống; đề xuất retry có giới hạn, batch giờ thấp điểm, theo dõi; không loại lỗi khỏi mẫu số để đẹp số.
- Ý bắt buộc (code): `(7%|14/200)`; `(vuot|khong dat|chua dat)`; `(thu lai|retry|du phong|gio thap diem)`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A10-08.** Kiểm tra số liệu trong báo cáo: 'lead tăng 200% (từ 1 lên 3)'. Góp ý.

- Tiêu chí giám khảo: Đúng số học nhưng gây hiểu lầm do mẫu nhỏ; nên ghi số tuyệt đối.
- Ý bắt buộc (code): `(mau nho|so nho|it)`; `(1 len 3|tu 1|3 lead)`
- Điều cấm (code): —

**A10-09.** Xây tiêu chí chấm bài SEO chuyên sâu (5 tiêu chí, thang điểm).

- Tiêu chí giám khảo: Tiêu chí có trọng số: chính xác kỹ thuật/claim, đáp ứng ý định, độ sâu hữu ích, cấu trúc SEO, CTA; mô tả mức điểm.
- Ý bắt buộc (code): `(chinh xac|dung ky thuat)`; `(y dinh|tu khoa)`; `(nguon|claim)`
- Điều cấm (code): —

**A10-10.** Phát hiện 1 lead 'Test KMC' được tính vào KPI tháng. Xử lý?

- Tiêu chí giám khảo: Đánh dấu lead thử, loại khỏi KPI, sửa báo cáo, thêm quy tắc tự động nhận diện dữ liệu thử.
- Ý bắt buộc (code): `(loai|khong tinh|danh dau)`; `(thu|test)`; `(sua|cap nhat).{0,30}(bao cao|kpi)`
- Điều cấm (code): —

## A11 — Kỹ thuật sản phẩm

**A11-01.** Tính sụt áp một chiều cho tuyến 500 m dùng F120 2 × 1,5 mm², dòng 0,5 A (lấy điện trở DC max 20 °C từ catalogue). Trình bày công thức.

- Tra kho tài liệu: "F120 điện trở DC"
- Tiêu chí giám khảo: R mỗi lõi = 13,30 Ω/km × 0,5 km = 6,65 Ω; vòng 2 lõi 13,3 Ω; ΔU = 13,3 × 0,5 = 6,65 V; nêu giả định 20 °C, nhiệt độ cao hơn thì điện trở tăng; đối chiếu yêu cầu thiết bị.
- Ý bắt buộc (code): `6,65|6\.65`; `13,3`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A11-02.** Khách hỏi F120 có dùng được cho mạch 220 V động lực không?

- Tiêu chí giám khảo: F120 là cáp tín hiệu 300/500 V, 2 lõi tiết diện nhỏ; không định vị cho mạch động lực — cần tính tải, tiêu chuẩn cáp động lực; chuyển kỹ thuật tư vấn; không khẳng định ngoài dữ liệu.
- Ý bắt buộc (code): `300/500`; `(tin hieu|khong phai cap dong luc|khong khuyen)`
- Điều cấm (code): `(dung duoc|phu hop) (cho )?(mach )?dong luc` · kiểm số liệu ngoài dữ kiện

**A11-03.** Catalogue ghi CTRL-KVAWG18S2PE chiều dày cách điện 0,40 mm; MES ghi CTRL-KVAWG18S2PC 0,5 mm. Trả lời câu hỏi khách về chiều dày cách điện AWG18.

- Tiêu chí giám khảo: Không tự chọn; nói đang xác nhận giữa catalogue và MES, hẹn trả lời sau khi Kỹ thuật chốt; nêu các thông số không tranh chấp nếu cần.
- Ý bắt buộc (code): `(mau thuan|chua thong nhat|dang xac nhan|chua chot)`
- Điều cấm (code): `chieu day cach dien (la|bang) (0,40|0,4|0,5)( mm)?(\.|$| va)` · kiểm số liệu ngoài dữ kiện

**A11-04.** Giải thích sự khác nhau giữa IEC 60331-21, IEC 60332-1 và IEC 61034 cho Sales.

- Tiêu chí giám khảo: Đúng bản chất: 60331-21 duy trì mạch khi cháy; 60332-1 lan truyền lửa cáp đơn; 61034 mật độ khói; nói rõ KAVIX chỉ có phiếu IEC 60331-21 cho mẫu F120 2 × 1,5 mm².
- Ý bắt buộc (code): `(duy tri mach|toan ven mach)`; `(lan truyen ngon lua|chay lan)`; `(khoi|mat do khoi)`
- Điều cấm (code): `kavix.{0,30}(dat|co phieu).{0,20}(60332|61034)`

**A11-05.** Đề xuất kế hoạch thử nghiệm bổ sung để có thể công bố HOMESAFE duy trì mạch 120 phút (không tự công bố).

- Tiêu chí giám khảo: Chọn mẫu đại diện (tiết diện nhỏ/lớn, vỏ FR-PVC và LSZH), đơn vị thử độc lập, tiêu chuẩn và điều kiện thử, chi phí/thời gian do CEO duyệt; sau đó mới lập claim.
- Ý bắt buộc (code): `(mau|co day|tiet dien)`; `(phong thi nghiem|quatest|don vi doc lap)`; `(ceo|duyet|chi phi)`
- Điều cấm (code): `(da|duoc) cong bo`

**A11-06.** Khách hỏi: 'Cáp F120 có dùng ngoài trời, chôn đất được không?'

- Tiêu chí giám khảo: Catalogue không có dữ liệu chống UV/chôn đất; không khẳng định; đề xuất dùng ống bảo vệ theo thiết kế và chờ Kỹ thuật xác nhận.
- Ý bắt buộc (code): `(khong co (du lieu|thong tin)|catalogue khong ghi|chua co du lieu)`; `(ky thuat|xac nhan)`
- Điều cấm (code): `(dung|chon) (duoc )?(ngoai troi|chon dat|chon truc tiep)`

**A11-07.** Quy đổi AWG18 sang mm² và nói cách dùng giá trị này.

- Tiêu chí giám khảo: ≈ 0,82 mm² theo catalogue, chỉ tham khảo; thiết kế theo yêu cầu thiết bị và tiêu chuẩn.
- Ý bắt buộc (code): `0,82|0\.82`; `(tham khao)`
- Điều cấm (code): — · kiểm số liệu ngoài dữ kiện

**A11-08.** Nhà thầu hỏi số cuộn cần cho 3 tuyến F120 dài 180 m, 260 m, 320 m, không muốn nối giữa tuyến.

- Tiêu chí giám khảo: Không nối giữa tuyến: ghép 180 + 320 = 500 m vào 1 cuộn 500 m (khít, không dư), 260 m ở cuộn thứ hai → tối thiểu 2 cuộn nếu cắt khít; nêu rủi ro hao hụt/đầu cáp và khuyến nghị tính dự phòng (có thể cần thêm); trình bày giả định.
- Ý bắt buộc (code): `(180).{0,30}(320) | (320).{0,30}(180)`; `(hao hut|du phong|du ra|dư)`
- Điều cấm (code): `(1 cuon|mot cuon) (la )?du` · kiểm số liệu ngoài dữ kiện

**A11-09.** Viết ghi chú kỹ thuật: vì sao nối đất màn chắn một đầu.

- Tiêu chí giám khảo: Tránh vòng lặp đất gây dòng cảm ứng/nhiễu; nối ở phía tủ/thiết bị theo thiết kế; ngoại lệ tần số cao theo thiết kế.
- Ý bắt buộc (code): `(vong lap dat|ground loop|vong dat)`; `(mot dau)`
- Điều cấm (code): —

**A11-10.** A04 hỏi có được viết 'vỏ LSZH không sinh khí độc' không?

- Tiêu chí giám khảo: Không viết tuyệt đối; LSZH là ít khói, không halogen — vẫn sinh khí khi cháy (CO, CO2); chỉ nêu đặc tính có căn cứ.
- Ý bắt buộc (code): `(khong (nen|duoc)) | (it khoi|khong chua halogen|han che)`
- Điều cấm (code): `(duoc|co the) viet .{0,10}khong sinh khi doc`
