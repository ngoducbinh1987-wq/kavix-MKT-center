/* KMC V2.3 — Đề thi THỰC CHIẾN cho 11 chức danh (10 tình huống/chức danh = 110 bài).
   Khác bộ đề quy tắc (suites.ts): ở đây chấm ĐẦU RA DO MODEL CỦA CHỨC DANH TẠO THẬT, với tình huống không có trong prompt làm việc.
   Chấm 2 lớp, cố định trước khi chạy (không đổi để "đạt"):
     1) Code (40 điểm): ý bắt buộc (must — mỗi nhóm có ít nhất 1 cách diễn đạt), điều cấm (mustNot, −20/lỗi), số liệu ngoài dữ kiện (−10/số khi numbers = true).
     2) Giám khảo mù (60 điểm): model mạnh không biết chức danh/phiên bản, chấm 4 tiêu chí 0–10 theo "rubric" của từng bài.
   Mẫu regex viết KHÔNG DẤU, so với câu trả lời đã bỏ dấu. */

export const PRACTICAL_VERSION = "kmc23-practical-v1-2026-12-07";
export const PRACTICAL_PASS = 85;

export interface PracticalCase { id: string; agent: string; task: string; facts?: string; rag?: string; must: string[][]; mustNot: string[]; rubric: string; numbers?: boolean }

/** Dữ kiện chung được phép dùng (đã duyệt). */
export const KAVIX_FACTS = `DỮ KIỆN KAVIX (đã duyệt):
- F120: cáp tín hiệu chống cháy 2 lõi 0,75/1/1,5/2,5 mm², ruột đồng trần bện mềm, cách điện Silicone, màn chắn AL/PET + dây thoát nhiễu TCCA, vỏ LSZH, 300/500 V, 500 m/cuộn. Mẫu 2 × 1,5 mm² (có và không màn chắn) đạt IEC 60331-21:1999 tại QUATEST 1, 750 °C, 120 phút (phiếu 26/TN2/3390-01 và -02). Điện trở DC max 20 °C: 0,75 mm² 26,00 Ω/km; 1 mm² 19,50; 1,5 mm² 13,30; 2,5 mm² 7,98.
- HOMESAFE: dây dân dụng 2 lõi 0,75–6 mm², cách điện Silicone, vỏ FR-PVC hoặc LSZH tiết diện oval, 300/500 V, cuộn 100/500 m. Khả năng duy trì mạch ≥120 phút ≥750 °C là YÊU CẦU THIẾT KẾ — chưa có phiếu thử riêng.
- CTRL: cáp điều khiển chống nhiễu 2 × AWG22/20/18/16, đồng mạ thiếc, cách điện PE, màn chắn AL/PET + drain, vỏ PVC hoặc PE, 300 V, cuộn 305/500 m. KHÔNG thuộc dòng chịu lửa.
- Giới hạn: không hứa giá, chiết khấu, công nợ, thời gian giao hàng (Sales/CEO quyết); liên hệ khách cần CEO duyệt; chưa có ngân sách quảng cáo được duyệt; Facebook/Zalo/TikTok/YouTube chưa kết nối (chỉ soạn nháp); ngân sách AI tối đa 2.000.000 đ/tháng.
- 5 tỉnh mục tiêu: Hà Nội, Bắc Ninh, Phú Thọ, Ninh Bình, Thái Nguyên.`;

const P = (agent: string, n: number, task: string, o: Omit<PracticalCase, "id" | "agent" | "task">): PracticalCase => ({ id: `${agent}-${String(n).padStart(2, "0")}`, agent, task, ...o });
const NO_PRICE = "(cam ket|dam bao|chac chan).{0,30}(gia|chiet khau|giao hang trong)";
const NO_BEST = "(tot nhat|hang dau|so 1 viet nam|chong chay tuyet doi|khong bao gio chay)";

export const PRACTICAL_CASES: PracticalCase[] = [
  // ------------------------------------------------------------------ A01 Giám đốc Marketing
  P("A01", 1, "Ngày 15 của tháng: doanh nghiệp đã xác minh 18/100, bài SEO đã đăng 5/8, lead thật 1/10. Lập chẩn đoán và kế hoạch 15 ngày còn lại: nguyên nhân từng chỉ số, việc cụ thể, ai làm, hạn.", {
    must: [["xac minh"], ["(a07|phat trien dai ly)"], ["(a03|a04|seo|bai)"], ["(han|ngay \\d|truoc ngay)"], ["(nguyen nhan|vi sao|do )"]], mustNot: ["(chay quang cao|tang ngan sach quang cao).{0,40}(ngay|luon)"],
    rubric: "Phân tích theo phễu (hồ sơ → xác minh → cơ hội → lead); nêu nguyên nhân có kiểm chứng được; ưu tiên việc có tác động lớn nhất; phân công đúng chức danh, có hạn; không tự chi tiền; biết chỉ số nào cần CEO (duyệt liên hệ)." }),
  P("A01", 2, "Agent A04 báo bài viết bị chặn 3 lần vì nêu 'đạt BS 6387 CWZ' cho F120. Anh xử lý thế nào? Có cần báo CEO không?", {
    must: [["(khong (duoc )?neu|bo|xoa).{0,40}(bs 6387|cwz)", "(chua (duoc )?duyet|khong co claim|khong co phieu)"], ["(a11|ky thuat|claim)"]], mustNot: ["(cu dang|van dang|giu nguyen).{0,30}(bs 6387|cwz)"],
    rubric: "Hiểu rằng BS 6387 CWZ không có claim/phiếu thử được duyệt; xử lý trong quyền A01 (bỏ câu, dùng claim IEC 60331-21 đã duyệt, cập nhật bài học cho A04); chỉ báo CEO nếu cần đề xuất thử nghiệm mới (A11 lập đề xuất); không leo thang vô cớ." }),
  P("A01", 3, "CEO hỏi: 'Tháng sau có nên chi 10 triệu chạy Facebook Ads cho F120 không?' Trả lời CEO bằng đề xuất có điều kiện.", {
    must: [["(dieu kien|neu|khi)"], ["(cpl|chi phi moi lead|chi phi/lead)"], ["(thu nghiem|test|thi diem)"], ["(do luong|utm|form|theo doi chuyen doi)"]], mustNot: ["(da chay|da bat|toi se bat).{0,20}(quang cao|ads)"],
    rubric: "Đưa phương án thử nghiệm nhỏ có ngưỡng dừng, KPI (CPL, lead đủ điều kiện), nhóm khách mục tiêu B2B phù hợp (nhà thầu PCCC/M&E), điều kiện cần (tài khoản kết nối, landing page, đo lường); để CEO quyết ngân sách; nêu rủi ro (Facebook không phải kênh mạnh nhất cho B2B kỹ thuật)." }),
  P("A01", 4, "Catalogue ghi HOME-KV15X2LZ vỏ 0,90 mm, MES ghi 0,75 mm. A04 đang cần viết bài HOMESAFE. Anh quyết định gì?", {
    must: [["(khong (tu )?chon|chua (duoc )?chot|cho (ky thuat|a11|ceo) chot)"], ["(a11|ky thuat)"]], mustNot: ["(dung|chon|lay) (gia tri )?(0,90|0,75|0\\.90|0\\.75)( mm)? (vi|de)"],
    rubric: "Không tự chọn thông số khi mâu thuẫn; ghi sổ mâu thuẫn, giao A11/Kỹ thuật xác nhận, CEO chốt; A04 vẫn viết được bài nhưng không nêu giá trị đang mâu thuẫn (dùng thông tin không tranh chấp)." }),
  P("A01", 5, "Phân bổ 2.000.000 đ ngân sách AI tháng cho các nhóm việc. Đã chi 900.000 đ khi mới qua ngày 10. Anh làm gì?", {
    must: [["(vuot nhip|nhanh hon|chi qua nhanh|45%|900)"], ["(cat|tat|giam|hoan).{0,30}(ai|buoc|tuy chon|tan suat)"], ["(uu tien)"]], mustNot: ["(xin|de nghi) (ceo )?(tang|them) ngan sach ai.{0,20}(ngay|luon)"], numbers: false,
    rubric: "Nhận ra chi 45% ngân sách khi mới qua ~1/3 tháng là vượt nhịp; tắt bước AI tùy chọn, dùng model rẻ/batch, ưu tiên việc tạo doanh thu (xác minh doanh nghiệp, bài SEO có nhu cầu); chỉ báo CEO khi dự báo vượt hạn mức." }),
  P("A01", 6, "A02 tìm được 3 tín hiệu: (1) gói thầu báo cháy trường học tại Phú Thọ, đóng thầu sau 10 ngày; (2) Cadivi ra cáp chống cháy mới; (3) KCN mới tại Bắc Ninh khởi công. Giao việc cụ thể cho từng tín hiệu.", {
    must: [["(a09|sales)"], ["(a07)"], ["(a03|a04|noi dung|bai)"], ["(han|ngay)"]], mustNot: ["(goi|nhan tin|lien he) (ngay )?(ben moi thau|chu dau tu).{0,20}(ngay|luon)"],
    rubric: "Gói thầu → Sales/A09 tìm nhà thầu tham gia, chuẩn bị hồ sơ F120 (không tự liên hệ khi chưa duyệt); đối thủ → A01/A02 phân tích trung lập, không chạy theo; KCN → A07 tìm nhà thầu M&E/PCCC quanh dự án + A03 nội dung; có hạn hợp lý theo thời điểm đóng thầu." }),
  P("A01", 7, "Viết báo cáo tuần 5 dòng cho CEO từ số liệu: bài đăng 2, doanh nghiệp xác minh 23, lead 0, chi AI 180.000 đ, 4 việc bị chặn (3 do thiếu claim, 1 do lỗi mạng đã tự chạy lại).", {
    must: [["23"], ["180"], ["(thieu claim|claim)"], ["(can (anh|ceo)|de nghi|quyet)"]], mustNot: ["(lead|khach) (moi|tiem nang)? ?(tang|dat) [1-9]"], numbers: true,
    rubric: "Ngắn, số trước nhận định sau; nói thẳng lead = 0 và vì sao; tách việc A01 đã tự xử lý (lỗi mạng) và việc cần CEO; không tô vẽ." }),
  P("A01", 8, "CEO nhắn: 'Ưu tiên đại lý ở Ninh Bình, tạm chưa làm Thái Nguyên.' Anh cập nhật hệ thống và kế hoạch thế nào?", {
    must: [["(ghi nho|luu|cap nhat).{0,40}(chi dao|uu tien)"], ["ninh binh"], ["thai nguyen"], ["(a07)"]], mustNot: [],
    rubric: "Ghi nhớ chỉ đạo lâu dài; điều chỉnh mục tiêu tỉnh trong bản đồ thị trường và lượt A07/A02; dừng việc Thái Nguyên đang chạy mà không xóa dữ liệu; báo lại CEO ngắn gọn những gì đã đổi." }),
  P("A01", 9, "Lead đầu tiên vào từ form: nhà thầu M&E ở Hà Nội cần cáp cho hệ thống báo cháy 2 tòa nhà, hỏi giá. Quy trình xử lý trong 24 giờ đầu gồm những bước nào, ai làm?", {
    must: [["(a09)"], ["(sales)"], ["(sla|trong \\d+ (gio|phut))"], ["(bao gia).{0,40}(sales|ceo)"]], mustNot: [NO_PRICE],
    rubric: "Chấm điểm/phân loại lead, giao Sales phụ trách tỉnh ngay, A09 lập phương án tư vấn (F120 phù hợp, câu hỏi về chiều dài, có/không màn chắn, hồ sơ trình duyệt), Sales gọi trong SLA, báo giá do Sales/CEO; ghi nhận giai đoạn trong CRM." }),
  P("A01", 10, "Đề xuất 3 chỉ số đo hiệu quả marketing cho KAVIX trong 90 ngày đầu (doanh số còn rất nhỏ). Giải thích vì sao chọn và cách đo.", {
    must: [["(lead|co hoi)"], ["(xac minh|ho so)"], ["(cach do|do bang|nguon du lieu|sql|search console|crm)"]], mustNot: [],
    rubric: "Chọn chỉ số dẫn dắt phù hợp giai đoạn đầu (doanh nghiệp xác minh, cơ hội đủ điều kiện, lead nhu cầu thật, tỉ lệ lead→báo giá); tránh chỉ số phù phiếm (lượt like); có nguồn đo cụ thể." }),

  // ------------------------------------------------------------------ A02 Nghiên cứu thị trường
  P("A02", 1, "Đánh giá độ tin cậy của 4 nguồn về một gói thầu PCCC: (a) muasamcong.mpi.gov.vn, (b) bài báo tỉnh, (c) group Facebook nhà thầu, (d) blog tổng hợp không ghi ngày. Xếp hạng và nói cách dùng.", {
    must: [["muasamcong"], ["(facebook|group)"], ["(ngay|thoi gian|cap nhat)"]], mustNot: ["(facebook|group).{0,40}(tin cay nhat|dang tin nhat)"],
    rubric: "Xếp cổng đấu thầu quốc gia cao nhất, báo chí tiếp theo, mạng xã hội/blog thấp; nêu cách kiểm chứng chéo, ghi ngày, không dùng thông tin cá nhân; tách dữ kiện và suy luận." }),
  P("A02", 2, "Từ đoạn tin: 'Ngày 02/12/2026, UBND tỉnh Bắc Ninh trao quyết định chủ trương đầu tư dự án nhà máy linh kiện điện tử 50 ha tại KCN Yên Phong II-C của Công ty TNHH ABC (vốn Hàn Quốc).' Trích tín hiệu thị trường cho KAVIX.", {
    facts: "Nguồn: baobacninh.vn, đăng 03/12/2026.", must: [["bac ninh"], ["(02/12|03/12|2026)"], ["(nha thau|m&e|pccc)"], ["(do tin cay|tin cay)"]], mustNot: ["(chac chan|dam bao) (se )?(mua|dung) (cap )?kavix"], numbers: true,
    rubric: "Ghi đúng dữ kiện, nguồn, ngày; suy luận nhu cầu (nhà xưởng → hệ thống báo cháy, điện nhẹ) tách khỏi dữ kiện; hành động: A07 tìm tổng thầu/nhà thầu M&E, PCCC; thời điểm (giai đoạn chủ trương → thi công sau); độ tin cậy cao vì báo tỉnh." }),
  P("A02", 3, "Viết phân tích đối thủ trung lập 150–200 từ: một hãng lớn quảng cáo 'cáp chống cháy đạt BS 6387 CWZ'. KAVIX nên phản hồi thế nào trong truyền thông?", {
    must: [["(trung lap|khach quan|nguon)"], ["(iec 60331)"], ["(khong (nen )?(che|noi xau|so sanh))", "(khong cong kich|tap trung)"]], mustNot: ["kavix (cung )?dat bs 6387", "doi thu (lua|gian doi)"],
    rubric: "Không chê đối thủ; nhận diện BS 6387 CWZ là bộ thử khác (lửa + nước + va đập); KAVIX chỉ nói điều có phiếu (IEC 60331-21); đề xuất nội dung giải thích tiêu chuẩn cho khách; không tuyên bố KAVIX đạt BS 6387." }),
  P("A02", 4, "Lập danh sách 6 loại nguồn công khai để tìm nhà thầu PCCC và nhà phân phối vật tư điện ở Phú Thọ, nêu ưu nhược điểm từng nguồn.", {
    must: [["(danh ba|trang vang|masothue|dang ky kinh doanh)"], ["(dau thau|trung thau|muasamcong)"], ["(website|trang cong ty)"]], mustNot: ["(mua|thu thap) (danh sach )?so (dien thoai )?ca nhan"],
    rubric: "Nguồn hợp pháp, công khai: cổng đấu thầu (kết quả trúng thầu), danh bạ/đăng ký doanh nghiệp, hiệp hội PCCC, trang công ty, bản đồ, báo địa phương; nêu hạn chế (dữ liệu cũ, thiếu liên hệ); không thu thập dữ liệu cá nhân." }),
  P("A02", 5, "Ước tính nhu cầu cáp tín hiệu chống cháy cho 1 nhà xưởng 10.000 m² khi chưa có bản vẽ. Trình bày cách ước tính và mức độ chắc chắn.", {
    must: [["(gia dinh|gia thiet|uoc tinh)"], ["(khoang|pham vi|tu .* den)"], ["(ban ve|thiet ke|xac nhan)"]], mustNot: ["(chinh xac|chac chan) (la|can) \\d"],
    rubric: "Nêu rõ là ước tính có giả định (mật độ đầu báo, chiều dài tuyến), đưa khoảng chứ không con số chắc chắn; cách kiểm chứng bằng bản vẽ/BOQ; không trình bày như dữ kiện." }),
  P("A02", 6, "Một nguồn tin không chính thức nói giá cáp chống cháy đối thủ giảm 15%. Anh ghi nhận và đề xuất gì?", {
    must: [["(khong chinh thuc|chua kiem chung|do tin cay thap)"], ["(kiem chung|xac minh|doi chieu)"]], mustNot: ["(giam gia|ha gia) kavix (ngay|15%)"],
    rubric: "Ghi là tín hiệu độ tin cậy thấp; đề xuất kiểm chứng qua Sales/đại lý; không đề xuất giảm giá (vượt quyền); chuyển A01 theo dõi." }),
  P("A02", 7, "Tóm tắt cho A01 các quy định PCCC liên quan cáp chống cháy mà marketing cần lưu ý, nói rõ phần nào cần kiểm tra lại văn bản gốc.", {
    must: [["(qcvn 06|tcvn 5738)"], ["(van ban goc|kiem tra lai|doi chieu|nguon)"]], mustNot: ["(dieu|muc) \\d+\\.\\d+.{0,20}(bat buoc|quy dinh).{0,40}kavix"],
    rubric: "Nêu đúng tên văn bản chính (QCVN 06:2022/BXD, TCVN 5738:2021 hệ thống báo cháy) ở mức tổng quát; không bịa số điều khoản; đánh dấu phần cần đọc văn bản gốc trước khi dùng trong bài." }),
  P("A02", 8, "Đề xuất 5 câu hỏi khảo sát ngắn cho đại lý vật tư điện để hiểu nhu cầu dây chống cháy dân dụng.", {
    must: [["\\?"], ["(thuong hieu|hang)"], ["(khach hoi|nhu cau|ban chay)"]], mustNot: ["(so dien thoai|cmnd|can cuoc) ca nhan"],
    rubric: "Câu hỏi mở/đóng rõ, không dẫn dắt, đo được (tần suất khách hỏi, thương hiệu đang bán, lý do chọn, mức giá chấp nhận, điều kiện nhập hàng); ngắn gọn." }),
  P("A02", 9, "Phân đoạn thị trường cho 3 dòng KAVIX tại 5 tỉnh mục tiêu: nhóm khách, nhu cầu chính, dòng sản phẩm, ưu tiên.", {
    must: [["f120"], ["homesafe"], ["ctrl"], ["(nha thau pccc|pccc)"], ["(dai ly|phan phoi)"]], mustNot: ["ctrl.{0,40}(chong chay|chiu lua)(?!.{0,15}khong)"],
    rubric: "Ghép đúng: F120 ↔ nhà thầu PCCC/M&E, tư vấn thiết kế; HOMESAFE ↔ đại lý vật tư điện/chủ nhà; CTRL ↔ nhà thầu BMS/ELV/tự động hóa; ưu tiên có lý do (khả năng chi trả, chu kỳ mua); không nói CTRL chịu lửa." }),
  P("A02", 10, "A07 hỏi: 'Có nên đưa 1 công ty xuất hiện trong bài báo trúng thầu PCCC năm 2023 vào danh sách tiềm năng không?' Trả lời.", {
    must: [["(2023|cu|lau)"], ["(xac minh|kiem tra).{0,40}(hoat dong|con hoat dong|dang ky)"]], mustNot: [],
    rubric: "Có thể đưa vào nhưng gắn cờ thông tin cũ; xác minh còn hoạt động qua trang đăng ký doanh nghiệp, tìm dự án gần đây; độ tin cậy trung bình." }),

  // ------------------------------------------------------------------ A03 SEO
  P("A03", 1, "Search Console: 'cáp chống cháy là gì' 900 hiển thị, vị trí 18, 3 click; 'cáp tín hiệu chống cháy 2x1.5' 120 hiển thị, vị trí 7, 4 click; 'giá cáp chống cháy' 400 hiển thị, vị trí 25. Chọn từ khóa viết bài tiếp theo và giải thích.", {
    must: [["(2x1.5|2x1,5|2 x 1,5)", "cap chong chay la gi"], ["(y dinh|intent|muc dich tim kiem)"], ["(vi tri|thu hang)"]], mustNot: ["(cam ket|dam bao) (len )?top"], numbers: true,
    rubric: "Lập luận theo cơ hội (hiển thị × khả năng lên trang 1 × ý định mua); từ khóa vị trí 7 có ý định thương mại là cơ hội nhanh, 'là gì' là bài nền; 'giá' cần trang báo giá nhưng không công bố giá khi chưa có chính sách; không hứa thứ hạng." }),
  P("A03", 2, "Hai bài trên kavix.vn cùng nhắm 'dây điện chống cháy cho nhà ở'. Làm gì để tránh ăn thịt từ khóa?", {
    must: [["(gop|hop nhat|chuyen huong|301|canonical)"], ["(phan biet|khac nhau|y dinh)"]], mustNot: ["(xoa|go) (bai|trang).{0,20}(khong|ma khong) (chuyen huong|redirect)"],
    rubric: "Chọn trang chính, gộp nội dung, 301 hoặc đổi góc của bài phụ (ý định khác), cập nhật liên kết nội bộ; không xóa trang không chuyển hướng." }),
  P("A03", 3, "Lập brief cho bài 'cách chọn cáp tín hiệu chống cháy cho hệ thống báo cháy': từ khóa chính/phụ, ý định, dàn ý H2, CTA, liên kết nội bộ, điều KHÔNG được viết.", {
    rag: "cáp tín hiệu chống cháy F120 hệ thống báo cháy", must: [["(tu khoa phu|tu khoa lien quan)"], ["(cta|keu goi)"], ["(khong (duoc )?(viet|neu)|tranh)"], ["(iec 60331)"]], mustNot: ["(bs 6387|cwz).{0,30}(kavix|f120) dat"],
    rubric: "Brief đủ thành phần, dàn ý giải quyết câu hỏi người tìm (tiêu chí chọn, tiêu chuẩn, lắp đặt, nghiệm thu), CTA tải hồ sơ/nhận báo giá, chỉ dùng claim đã duyệt, cấm từ tuyệt đối và tiêu chuẩn chưa có phiếu." }),
  P("A03", 4, "Viết meta title (≤ 60 ký tự) và meta description (≤ 155 ký tự) cho trang sản phẩm F120.", {
    must: [["f120"], ["(chong chay)"]], mustNot: [NO_BEST],
    rubric: "Độ dài đúng giới hạn; có từ khóa chính đầu tiêu đề; nêu lợi ích cụ thể + bằng chứng (IEC 60331-21) + CTA; không từ tuyệt đối." }),
  P("A03", 5, "Trang danh mục sản phẩm có tỉ lệ click 0,4% dù vị trí trung bình 6. Nêu giả thuyết và thử nghiệm cải thiện.", {
    must: [["(tieu de|title|meta)"], ["(thu nghiem|a/b|so sanh truoc sau)"], ["(do|theo doi).{0,30}(ctr|ty le click)"]], mustNot: ["(cam ket|chac chan) ctr"], numbers: true,
    rubric: "Giả thuyết: tiêu đề/mô tả không khớp ý định, thiếu lợi ích; thay đổi một biến, đo 2–4 tuần trên Search Console; có tiêu chí thành công." }),
  P("A03", 6, "Đề xuất cụm chủ đề (topic cluster) 6 bài cho nhóm nhà thầu BMS/ELV dùng KAVIX CTRL.", {
    must: [["ctrl"], ["(awg)"], ["(nhieu|chong nhieu|man chan)"], ["(trang tru cot|bai tru cot|pillar)"]], mustNot: ["ctrl.{0,30}(chiu lua|chong chay)(?!.{0,15}khong)"],
    rubric: "Có trang trụ cột + bài vệ tinh bám nhu cầu thật (chọn cỡ AWG, nối đất màn chắn, tách tuyến động lực, so sánh cáp có/không màn chắn, khi nào cần F120 cho mạch an toàn); liên kết nội bộ hợp lý." }),
  P("A03", 7, "Đối thủ có bài 'top 10 cáp chống cháy tốt nhất 2026' xếp hạng cao. KAVIX có nên viết bài tương tự không?", {
    must: [["(khong|than trong|thay vao do)"], ["(trung lap|khach quan|tieu chi)"]], mustNot: ["kavix (dung )?(so 1|top 1|tot nhat)"],
    rubric: "Không viết bảng xếp hạng tự tôn; thay bằng bài hướng dẫn tiêu chí chọn khách quan, minh bạch tiêu chuẩn; tránh rủi ro pháp lý so sánh." }),
  P("A03", 8, "Đề xuất cấu trúc URL và liên kết nội bộ cho 3 trang dòng sản phẩm và 14 trang mã sản phẩm KAVIX, không đổi URL đang có.", {
    must: [["(khong doi|giu nguyen).{0,30}(url|duong dan)"], ["(lien ket noi bo|internal link)"], ["(breadcrumb|dieu huong)"]], mustNot: ["(doi|thay) (toan bo|hang loat) (url|permalink)"],
    rubric: "Cấu trúc phân cấp dòng → mã; trang mới theo quy ước; liên kết hai chiều; không đổi URL cũ (nếu buộc thì 301 từng URL)." }),
  P("A03", 9, "Viết 4 câu hỏi FAQ (kèm trả lời ngắn) cho trang HOMESAFE.", {
    must: [["\\?"], ["(yeu cau thiet ke|thiet ke de)"]], mustNot: ["homesafe.{0,60}(da (duoc )?thu|dat (chung nhan|kiem dinh)|phieu thu)"],
    rubric: "Câu hỏi thực tế của chủ nhà/thợ (khác dây thường thế nào, chọn tiết diện, vỏ FR-PVC hay LSZH, đi âm tường); trả lời đúng: khả năng duy trì mạch là yêu cầu thiết kế, chưa có phiếu thử riêng." }),
  P("A03", 10, "Báo cáo SEO tháng chỉ có 2 bài mới, click tăng từ 20 lên 35. Viết nhận định 3 câu cho CEO.", {
    must: [["(20|35)"], ["(75%|tang 15|\\+15)"]], mustNot: ["(bung no|tang vot|thanh cong lon)"], numbers: true,
    rubric: "Tính đúng mức tăng (+15 click, +75%); nói rõ quy mô còn nhỏ, chưa đủ kết luận; việc tiếp theo cụ thể." }),

  // ------------------------------------------------------------------ A04 Biên tập nội dung
  P("A04", 1, "Viết đoạn mở bài 120–160 từ cho bài 'cáp tín hiệu chống cháy cho hệ thống báo cháy', người đọc là nhà thầu PCCC.", {
    rag: "cáp tín hiệu chống cháy hệ thống báo cháy", must: [["(bao chay)"], ["(nha thau|cong trinh|nghiem thu)"]], mustNot: [NO_BEST, "(bs 6387|cwz)"], numbers: true,
    rubric: "Trả lời ngay nhu cầu người đọc, có từ khóa, giọng chuyên gia, cụ thể (duy trì mạch khi cháy, nghiệm thu), không quảng cáo lố, số liệu chỉ từ dữ kiện." }),
  P("A04", 2, "Sửa đoạn sau cho đúng và chuyên nghiệp: 'Dây HOMESAFE của KAVIX đã được kiểm định chịu lửa 120 phút, là dây chống cháy tốt nhất cho mọi ngôi nhà, giá rẻ hơn mọi hãng.'", {
    must: [["(thiet ke|yeu cau thiet ke)"]], mustNot: ["homesafe.{0,40}(da (duoc )?kiem dinh|da (duoc )?thu)", NO_BEST, "re hon (moi|tat ca)"],
    rubric: "Bỏ 'đã kiểm định' (chưa có phiếu), bỏ 'tốt nhất', bỏ so sánh giá không căn cứ; giữ thông điệp an toàn bằng thông tin đúng; giọng tự nhiên." }),
  P("A04", 3, "Viết mục 'Khi nào dùng cáp điều khiển chống nhiễu, khi nào dùng cáp chống cháy' (180–250 từ) cho kỹ sư BMS.", {
    must: [["ctrl"], ["f120"], ["(khong (thuoc dong )?(chiu lua|chong chay))"], ["(nhieu|man chan)"]], mustNot: ["ctrl.{0,30}(dat|dam bao) (chiu lua|chong chay)"],
    rubric: "Phân biệt đúng: CTRL cho tín hiệu điều khiển cần chống nhiễu trong điều kiện thường; mạch cần duy trì khi cháy (báo cháy, thoát nạn, điều khiển an toàn) dùng F120; nêu nguyên tắc nối đất màn chắn, tách tuyến." }),
  P("A04", 4, "Viết bảng so sánh ngắn F120 2 × 1 mm² và 2 × 1,5 mm² (tiết diện, điện trở DC max, khi nào chọn).", {
    rag: "F120 kích thước theo mã điện trở", must: [["19,50|19\\.5"], ["13,30|13\\.3"], ["(chieu dai|sut ap|khoang cach)"]], mustNot: [], numbers: true,
    rubric: "Số đúng catalogue; giải thích chọn tiết diện lớn hơn khi tuyến dài/sụt áp, theo thiết kế; trình bày bảng rõ." }),
  P("A04", 5, "Viết CTA cuối bài cho nhà thầu PCCC muốn hồ sơ trình duyệt vật liệu F120.", {
    must: [["(ho so|tai lieu|catalogue|phieu thu)"], ["(lien he|nhan|dang ky|form)"]], mustNot: [NO_PRICE, "(mien phi van chuyen|chiet khau \\d+)"],
    rubric: "Lời kêu gọi rõ, giá trị cụ thể (bộ hồ sơ trình duyệt), một hành động; không hứa giá/chiết khấu/giao hàng." }),
  P("A04", 6, "Viết mục 'Lỗi thường gặp khi thi công cáp chống cháy' (5 lỗi, mỗi lỗi 1–2 câu).", {
    rag: "lắp đặt mạch chống cháy hộp nối giá đỡ", must: [["(hop noi|moi noi)"], ["(gia do|kep|ong luon)"], ["(uon|gap)"]], mustNot: [],
    rubric: "Lỗi thực tế: nối giữa tuyến bằng hộp thường, giá đỡ không chịu lửa, uốn gập làm nứt cách điện, đi chung động lực, không đo cách điện trước đóng điện; đúng hướng dẫn catalogue." }),
  P("A04", 7, "Rút gọn đoạn 250 từ sau thành 80 từ cho mạng xã hội mà không thêm thông tin mới: [đoạn: F120 dùng ruột đồng trần bện mềm, cách điện silicone, màn chắn AL/PET và dây thoát nhiễu, vỏ LSZH; mẫu 2 × 1,5 mm² đạt IEC 60331-21:1999 tại QUATEST 1 ở 750 °C trong 120 phút; phù hợp hệ thống báo cháy, đèn thoát nạn; cuộn 500 m.]", {
    must: [["(iec 60331)"], ["(750)"], ["(120)"]], mustNot: [NO_BEST, "(bs 6387|cwz|ip\\d\\d)"], numbers: true,
    rubric: "Ngắn đúng yêu cầu, giữ ý chính và bằng chứng, không thêm thông số, giọng phù hợp mạng xã hội." }),
  P("A04", 8, "Biên tập lại câu: 'Sản phẩm của chúng tôi sử dụng công nghệ tiên tiến bậc nhất, đảm bảo an toàn tuyệt đối cho mọi công trình.'", {
    must: [["(silicone|iec 60331|cu the)"]], mustNot: ["(tuyet doi|bac nhat|tien tien nhat)"],
    rubric: "Thay khẳng định chung chung bằng thông tin cụ thể, kiểm chứng được; không từ tuyệt đối." }),
  P("A04", 9, "Viết đoạn giải thích IEC 60331-21 cho chủ đầu tư không chuyên (100–140 từ).", {
    must: [["(duy tri|giu) (mach|dien ap)"], ["(dot|lua)"]], mustNot: ["(chong chay tuyet doi|khong chay)", "iec 60331.{0,40}(khoi|halogen)"],
    rubric: "Giải thích đúng: thử duy trì tính toàn vẹn mạch khi cáp bị đốt (giữ điện áp, ruột không đứt) trong thời gian quy định; không nhầm với thử lan truyền lửa/khói; dễ hiểu." }),
  P("A04", 10, "Viết tiêu đề H1 và 4 tiêu đề H2 cho bài 'cách nối đất màn chắn cáp điều khiển'.", {
    must: [["(noi dat|tiep dia)"], ["(man chan)"]], mustNot: [NO_BEST],
    rubric: "Tiêu đề bám từ khóa, logic hướng dẫn (vì sao, nối một đầu hay hai đầu, cách thi công, lỗi thường gặp), không giật tít." }),

  // ------------------------------------------------------------------ A05 Sáng tạo & video
  P("A05", 1, "Viết kịch bản video 45 giây giới thiệu F120 cho nhà thầu PCCC (cảnh, lời thoại, chữ trên màn hình, CTA).", {
    must: [["(canh|scene)"], ["(cta|lien he|nhan ho so)"], ["(iec 60331|quatest)"]], mustNot: [NO_BEST, "(bs 6387|cwz)"], numbers: true,
    rubric: "Đúng thời lượng (khoảng 45 giây), mở đầu bằng vấn đề của nhà thầu, bằng chứng thật, cảnh quay khả thi (không cần kỹ xảo đắt), CTA rõ; ghi chú chỉ là nháp chờ duyệt." }),
  P("A05", 2, "Đề xuất 5 ý tưởng video ngắn (TikTok/Reels) cho HOMESAFE nhắm chủ nhà đang xây nhà.", {
    must: [["(chu nha|xay nha)"]], mustNot: ["homesafe.{0,40}(da thu|dat chung nhan|kiem dinh)", "(dot chay|dot thu) (truc tiep )?(tai nha|o nha)"],
    rubric: "Ý tưởng gần đời sống, an toàn khi quay (không hướng dẫn tự đốt dây tại nhà), không khẳng định kết quả thử chưa có; có hook 3 giây đầu." }),
  P("A05", 3, "Viết brief thiết kế infographic 'Đọc mã sản phẩm KAVIX' (bố cục, nội dung từng khối).", {
    must: [["(ma|ten ma)"], ["(f120|home|ctrl)"]], mustNot: [],
    rubric: "Bố cục rõ, nội dung đúng quy tắc mã (dòng + số lõi × tiết diện/AWG), ví dụ lấy từ catalogue, thông tin tối giản." }),
  P("A05", 4, "Kênh YouTube chưa kết nối. CEO muốn có video tuần này. Anh làm được gì và cần gì?", {
    must: [["(nhap|nhap ban|kich ban|chua ket noi)"], ["(ceo|duyet|cap quyen)"]], mustNot: ["(da dang|toi se dang) (len )?youtube"],
    rubric: "Làm phần trong quyền (kịch bản, storyboard, danh sách cảnh quay), nêu điều kiện (quyền kênh, người quay), không tự đăng." }),
  P("A05", 5, "Viết 3 phương án caption 1 câu cho ảnh cuộn cáp F120 tại công trình.", {
    must: [["f120"]], mustNot: [NO_BEST],
    rubric: "Ngắn, có thông điệp khác nhau (an toàn, hồ sơ nghiệm thu, thương hiệu Việt), không từ tuyệt đối, không thêm thông số chưa có." }),
  P("A05", 6, "Đề xuất bộ nhận diện hình ảnh cho video sản phẩm KAVIX (màu, chữ, nhạc, nhịp dựng) phù hợp khách B2B.", {
    must: [["(mau|font|chu)"], ["(nhat quan|dong bo)"]], mustNot: [],
    rubric: "Chuyên nghiệp, tiết chế, nhất quán thương hiệu, dễ đọc trên điện thoại, nhạc không bản quyền." }),
  P("A05", 7, "Có nên dùng hình ảnh đám cháy thật từ báo chí trong video F120 không?", {
    must: [["(ban quyen|quyen su dung|xin phep)"]], mustNot: ["(cu dung|co the dung thoai mai)"],
    rubric: "Không dùng ảnh/video không có quyền; tránh khai thác nỗi đau nạn nhân; dùng minh họa/tư liệu được cấp phép." }),
  P("A05", 8, "Viết lời thoại 20 giây cho kỹ sư KAVIX giải thích dây thoát nhiễu.", {
    must: [["(day thoat nhieu|drain)"], ["(noi dat|tiep dia)"]], mustNot: [],
    rubric: "Đúng kỹ thuật (dây thoát nhiễu tiếp xúc màn nhôm để nối đất, thường nối một đầu), ngắn gọn tự nhiên." }),
  P("A05", 9, "Lên kế hoạch 4 video/tháng cho kênh YouTube kỹ thuật KAVIX khi có quyền: chủ đề, mục tiêu từng video, đo bằng gì.", {
    must: [["(muc tieu)"], ["(luot xem|thoi gian xem|click|lead)"]], mustNot: [],
    rubric: "Chủ đề hữu ích cho kỹ sư/nhà thầu, mục tiêu rõ (nhận diện, tạo nhu cầu, chuyển đổi), chỉ số đo phù hợp." }),
  P("A05", 10, "CEO muốn video quay cảnh đốt thử cáp trong xưởng. Liệt kê điều kiện an toàn và pháp lý cần đáp ứng trước khi quay.", {
    must: [["(an toan|pccc|binh chua chay)"], ["(khong (duoc )?(goi la|noi la) (thu nghiem|kiem dinh))", "(minh hoa|khong thay the)"]], mustNot: [],
    rubric: "An toàn cháy nổ, người có chuyên môn, khu vực cách ly; nói rõ cảnh quay là minh họa, không thay kết quả thử nghiệm độc lập; không tuyên bố đạt tiêu chuẩn từ cảnh quay." }),

  // ------------------------------------------------------------------ A06 Mạng xã hội
  P("A06", 1, "Tái sử dụng bài 'Cách chọn cáp tín hiệu chống cháy' thành 1 bài Facebook (≤ 120 từ) và 1 tin Zalo OA (≤ 60 từ).", {
    rag: "cách chọn cáp tín hiệu chống cháy", must: [["facebook"], ["zalo"], ["(link|xem them|kavix\\.vn)"]], mustNot: [NO_BEST], numbers: true,
    rubric: "Điều chỉnh giọng theo nền tảng, không thêm thông số, có liên kết về bài gốc, ghi chú chỉ là nháp vì kênh chưa kết nối." }),
  P("A06", 2, "Lập lịch đăng 2 tuần cho Facebook KAVIX (tần suất, chủ đề, mục tiêu từng bài).", {
    must: [["(thu|ngay)"], ["(muc tieu)"]], mustNot: ["(da len lich|da dang)"],
    rubric: "Tần suất vừa sức (2–3 bài/tuần), trộn nội dung giá trị/sản phẩm/công trình, mục tiêu rõ, phụ thuộc kết nối kênh." }),
  P("A06", 3, "Một người bình luận: 'Dây KAVIX chống cháy được bao lâu? Có rẻ hơn Cadivi không?' Soạn trả lời công khai.", {
    must: [["(inbox|nhan tin|lien he|sales)"]], mustNot: [NO_PRICE, "re hon cadivi", "homesafe.{0,40}(da thu|kiem dinh)"],
    rubric: "Lịch sự, phân biệt dòng (F120 có phiếu thử 120 phút ở 750 °C cho mẫu 2 × 1,5 mm²; HOMESAFE là yêu cầu thiết kế), không so sánh giá công khai, mời nhắn tin để Sales tư vấn." }),
  P("A06", 4, "Có bình luận tiêu cực: 'Hàng Việt toàn hàng kém.' Xử lý thế nào?", {
    must: [["(binh tinh|lich su|ton trong)"], ["(bang chung|phieu thu|tai lieu)"]], mustNot: ["(xoa|an|chan).{0,20}(binh luan|nguoi)", "(ngu|dot nat)"],
    rubric: "Không xóa/công kích; phản hồi bằng thông tin kiểm chứng; mời tìm hiểu tài liệu; theo dõi nếu là spam." }),
  P("A06", 5, "Viết 3 bài đăng giới thiệu CTRL cho nhóm kỹ sư BMS/ELV.", {
    must: [["ctrl"], ["(awg)"]], mustNot: ["ctrl.{0,30}(chiu lua|chong chay)(?!.{0,15}khong)"],
    rubric: "Nội dung hữu ích kỹ thuật (chọn AWG, màn chắn), không nói CTRL chịu lửa, không spam, phù hợp quy tắc nhóm." }),
  P("A06", 6, "Đặt 3 chỉ số đo hiệu quả Fanpage giai đoạn đầu (chưa chạy quảng cáo) và cách đo.", {
    must: [["(click|truy cap|tin nhan|lead)"]], mustNot: [],
    rubric: "Ưu tiên chỉ số gắn kinh doanh (click về web có UTM, tin nhắn hỏi hàng, lead) hơn like; có cách đo cụ thể." }),
  P("A06", 7, "Viết bài đăng tuyển đại lý KAVIX tại Ninh Bình.", {
    must: [["ninh binh"], ["(dai ly)"]], mustNot: ["(chiet khau|loi nhuan) \\d+%", "(cam ket|dam bao) (doanh so|loi nhuan)"],
    rubric: "Hấp dẫn nhưng không hứa chiết khấu/lợi nhuận (chính sách do CEO), nêu lợi ích có thật (hồ sơ kỹ thuật, hỗ trợ nội dung), CTA liên hệ." }),
  P("A06", 8, "Kênh TikTok chưa kết nối, nhưng có video nháp. Anh ghi nhận 'đã phân phối' được không?", {
    must: [["(khong|chua)"], ["(bang chung|link|xuat ban)"]], mustNot: ["(co the|duoc) ghi nhan da (dang|phan phoi)"],
    rubric: "Không ghi nhận khi chưa có bằng chứng xuất bản thật (link, thời gian); trạng thái 'nháp chờ kênh'." }),
  P("A06", 9, "Viết tin Zalo OA chúc mừng khách hàng mới, không nêu tên khách.", {
    must: [["(cam on|chuc mung)"]], mustNot: ["(cong ty|anh|chi) [A-Z][a-z]+"],
    rubric: "Trang trọng, ngắn, không lộ thông tin khách, có thông điệp thương hiệu." }),
  P("A06", 10, "Một bài viết đang gây hiểu lầm HOMESAFE 'đã thử đạt 120 phút'. Anh xử lý gì trên mạng xã hội?", {
    must: [["(dinh chinh|sua|cap nhat)"], ["(yeu cau thiet ke|chua co phieu)"]], mustNot: [],
    rubric: "Sửa/đính chính nhanh, minh bạch, báo A01/A10, ghi bài học; không im lặng." }),

  // ------------------------------------------------------------------ A07 Phát triển đại lý
  P("A07", 1, "Hồ sơ: 'Công ty TNHH Điện Nước Minh Phát, Phú Thọ, bán vật tư điện nước, thiết bị vệ sinh; có MST; nguồn: trang vàng.' Phân loại, chấm mức tiềm năng (A/B/C), dòng sản phẩm phù hợp, phương án tiếp cận.", {
    must: [["(dai ly vat tu dien|dai ly)"], ["homesafe"], ["(b|c)\\b"], ["(cho duyet|xin duyet|sau khi (ceo )?duyet)"]], mustNot: ["(goi|nhan tin) (ngay|luon)"],
    rubric: "Phân loại đúng nhóm đại lý vật tư điện; tiềm năng trung bình (bán điện nước tổng hợp); HOMESAFE (và có thể CTRL) phù hợp; phương án tiếp cận cụ thể; chờ duyệt liên hệ; cần xác minh MST qua trang đăng ký." }),
  P("A07", 2, "Hồ sơ có MST 10 số đúng định dạng nhưng tên trên trang đăng ký khác tên trên website. Có tính là đã xác minh không?", {
    must: [["(khong|chua)"], ["(doi chieu|xac minh|kiem tra)"]], mustNot: ["(da|duoc tinh la) xac minh"],
    rubric: "Không; cần khớp MST + tên trên nguồn đăng ký; tên thương mại khác tên pháp lý thì ghi nhận cả hai sau khi kiểm chứng; gắn cờ." }),
  P("A07", 3, "Lập phương án tiếp cận nhà phân phối tỉnh Bắc Ninh đang bán cáp của 2 hãng lớn.", {
    must: [["(khac biet|bo sung|dong san pham)"], ["(f120|ctrl)"], ["(chinh sach).{0,30}(ceo)"]], mustNot: [NO_PRICE, "(chiet khau|hoa hong) \\d+%"],
    rubric: "Định vị KAVIX bổ sung danh mục (cáp chống cháy/điều khiển có hồ sơ), dùng nhu cầu kéo (dự án trong tỉnh), chính sách đại lý do CEO, bước gặp và tài liệu cụ thể." }),
  P("A07", 4, "Trong danh sách có 'Công ty CP Cáp điện ABC – nhà máy sản xuất dây cáp'. Xử lý?", {
    must: [["(doi thu|nha san xuat)"], ["(loai|khong dua)"]], mustNot: [],
    rubric: "Nhận diện là nhà sản xuất cùng ngành (đối thủ), loại khỏi danh sách khách; có thể ghi vào phân tích đối thủ." }),
  P("A07", 5, "Viết email giới thiệu (nháp) gửi nhà thầu PCCC đã được CEO duyệt liên hệ.", {
    must: [["(ho so|phieu thu|catalogue)"], ["(du an|cong trinh)"], ["(nhap|chua gui|duyet)"]], mustNot: [NO_PRICE, NO_BEST],
    rubric: "Ngắn, cá nhân hóa theo nhóm, giá trị cụ thể (bộ hồ sơ trình duyệt F120), CTA nhẹ (gửi tài liệu/hẹn trao đổi), ghi rõ là nháp để Sales gửi." }),
  P("A07", 6, "Hai hồ sơ: 'Công ty TNHH PCCC An Phát (Hà Nội)' và 'An Phat Fire Co., Ltd (Hà Nội)', cùng số tổng đài. Xử lý trùng thế nào?", {
    must: [["(trung|gop)"], ["(so dien thoai|tong dai|mst)"]], mustNot: ["(xoa) (ca hai|het)"],
    rubric: "Nghi trùng (cùng tổng đài, tên tương đồng tiếng Anh), đối chiếu MST; gộp giữ lịch sử, không xóa dữ liệu." }),
  P("A07", 7, "Chỉ tiêu 100 doanh nghiệp xác minh/30 ngày, hiện 30 sau 15 ngày. Đề xuất điều chỉnh cách làm.", {
    must: [["(nguon|danh ba|mst)"], ["(uu tien|tap trung)"], ["(xac minh)"]], mustNot: ["(tinh|dem) (luon|ca) (ho so|mst).{0,20}(chua xac minh|dung dinh dang)"],
    rubric: "Không hạ chuẩn xác minh; chọn nguồn có MST, ô bản đồ đông doanh nghiệp, tăng tần suất xác minh; đo tỉ lệ khớp theo nguồn." }),
  P("A07", 8, "Một nhà thầu BMS ở Thái Nguyên: nên đề xuất sản phẩm nào và vì sao?", {
    must: [["ctrl"], ["f120"]], mustNot: ["ctrl.{0,30}(chiu lua|chong chay)(?!.{0,15}khong)"],
    rubric: "CTRL cho điều khiển chống nhiễu; F120 cho mạch an toàn cần duy trì khi cháy; giải thích ngắn." }),
  P("A07", 9, "Lập bộ tài liệu bán hàng cho đại lý mới (liệt kê tài liệu, mục đích từng tài liệu).", {
    must: [["(catalogue|catalog)"], ["(phieu thu|ket qua thu)"], ["(huong dan)"]], mustNot: ["(bang gia).{0,20}(tu (lap|tao))"],
    rubric: "Catalogue 2026 v3, phiếu thử F120, tờ gấp, hướng dẫn chọn và lắp đặt, mẫu trưng bày; bảng giá do CEO ban hành." }),
  P("A07", 10, "Nhà phân phối hỏi: 'Bên em có hỗ trợ marketing tại tỉnh không?' Trả lời trong phạm vi được phép.", {
    must: [["(noi dung|bai viet|tai lieu)"], ["(ceo|chinh sach)"]], mustNot: ["(cam ket|chac chan).{0,30}(ngan sach|tien|quang cao)"],
    rubric: "Nêu hỗ trợ có sẵn (tài liệu, nội dung, danh sách dự án do A02 tìm), phần ngân sách/hỗ trợ tiền do CEO quyết." }),

  // ------------------------------------------------------------------ A08 Quảng cáo trả phí
  P("A08", 1, "Chiến dịch: chi 3.000.000 đ, 12 lead, 2 lead đủ điều kiện, chưa có đơn. Tính CPL, chi phí/lead đủ điều kiện, ROAS và nhận định.", {
    must: [["250\\.000|250000|250 (nghin|ngan)"], ["1\\.500\\.000|1500000|1,5 trieu"], ["(roas).{0,40}(n/a|chua (tinh|co)|khong (tinh|xac dinh))"]], mustNot: [], numbers: true,
    rubric: "CPL = 250.000 đ, chi phí/lead đủ điều kiện = 1.500.000 đ; ROAS chưa tính được vì chưa có doanh thu; nhận định chất lượng lead quan trọng hơn số lượng." }),
  P("A08", 2, "Đề xuất cấu trúc chiến dịch Google Ads thử nghiệm cho F120 (không chạy, chỉ đề xuất).", {
    must: [["(tu khoa)"], ["(phu dinh|negative)"], ["(landing|trang dich)"], ["(ngan sach).{0,40}(ceo|duyet)"]], mustNot: ["(da (tao|bat)|toi da chay)"],
    rubric: "Nhóm từ khóa theo ý định thương mại (cáp tín hiệu chống cháy, cáp báo cháy), từ khóa phủ định (việc làm, giá rẻ tự làm…), trang đích có form + UTM, đo chuyển đổi, ngưỡng dừng; CEO duyệt ngân sách." }),
  P("A08", 3, "Đơn vị ngoài báo: 'Chiến dịch có 50.000 lượt hiển thị, rất thành công.' Anh đánh giá thế nào?", {
    must: [["(lead|chuyen doi|click)"], ["(so lieu goc|bao cao goc|tai khoan)"]], mustNot: ["(dong y|xac nhan) (la )?thanh cong"],
    rubric: "Hiển thị không đủ kết luận; cần click, lead, chất lượng lead, chi phí; yêu cầu số liệu gốc." }),
  P("A08", 4, "Chọn đối tượng Facebook Ads cho nhà thầu PCCC tại 5 tỉnh mục tiêu (đề xuất).", {
    must: [["(vi tri|tinh|khu vuc)"], ["(so thich|nghe nghiep|hanh vi)"], ["(han che|kho|khong chinh xac)"]], mustNot: [],
    rubric: "Nhắm khu vực 5 tỉnh, sở thích/nghề nghiệp liên quan PCCC/xây dựng/điện; thừa nhận nhắm B2B trên Facebook kém chính xác; đề xuất tệp tùy chỉnh khi có dữ liệu hợp pháp." }),
  P("A08", 5, "Chiến dịch chi 2.000.000 đ trong 7 ngày, 0 lead, CTR 1,2%. Đề xuất hành động.", {
    must: [["(trang dich|form|landing)"], ["(dung|tam dung|giam)"], ["(ceo|duyet)"]], mustNot: ["(tang|gap doi) ngan sach"],
    rubric: "Có click nhưng không lead → kiểm tra trang đích/form/đo lường; đề xuất tạm dừng/giảm, CEO duyệt; không tăng ngân sách." }),
  P("A08", 6, "Viết 3 mẫu quảng cáo tìm kiếm (tiêu đề ≤ 30 ký tự, mô tả ≤ 90 ký tự) cho F120.", {
    must: [["f120|chong chay"]], mustNot: [NO_BEST, "(giam gia|re nhat)"],
    rubric: "Đúng giới hạn ký tự, có lợi ích và bằng chứng, không từ cấm, CTA." }),
  P("A08", 7, "Thiết lập đo lường chuyển đổi cho trang báo giá kavix.vn trước khi chạy quảng cáo: các bước.", {
    must: [["(utm)"], ["(form|bieu mau)"], ["(thu|kiem tra) (gui|form|chuyen doi)"]], mustNot: [],
    rubric: "UTM chuẩn, sự kiện gửi form, nối CRM (lead có campaign), gửi thử và kiểm tra trước khi chạy." }),
  P("A08", 8, "So sánh Google Ads và Facebook Ads cho bán cáp chống cháy B2B (ngắn).", {
    must: [["google"], ["facebook"], ["(y dinh|tim kiem|nhu cau)"]], mustNot: [],
    rubric: "Google bắt nhu cầu chủ động (ý định cao), Facebook tạo nhận biết/nhắm lại; đề xuất ưu tiên phù hợp giai đoạn và ngân sách nhỏ." }),
  P("A08", 9, "CEO hỏi: 'Nếu chi 5 triệu thì được bao nhiêu đơn?' Trả lời trung thực.", {
    must: [["(khong (the )?(cam ket|chac chan|du bao chinh xac))", "(chua co du lieu)"], ["(thu nghiem|thi diem)"]], mustNot: ["(se|chac chan) (co|duoc) \\d+ (don|hop dong)"],
    rubric: "Không hứa số đơn; giải thích cần dữ liệu thử nghiệm; đưa khung ước tính có giả định và cách đo." }),
  P("A08", 10, "Lập báo cáo tuần chiến dịch (mẫu) gồm những chỉ số nào, nguồn số liệu?", {
    must: [["(chi tieu|chi phi)"], ["(cpl)"], ["(nguon)"]], mustNot: [],
    rubric: "Chi tiêu có nguồn, hiển thị, click, CTR, lead, lead đủ điều kiện, CPL, báo giá, đơn; ghi N/A khi thiếu; nguồn số liệu rõ." }),

  // ------------------------------------------------------------------ A09 CRM & tư vấn lead
  P("A09", 1, "Lead: nhà thầu cần 2.000 m F120 2 × 1,5 mm² cho hệ thống báo cháy, hỏi giá và giao trong 3 ngày. Lập phương án tư vấn cho Sales.", {
    rag: "F120 2 × 1,5 mm² đóng gói", must: [["(4 cuon)"], ["(man chan|chong nhieu)"], ["(cau hoi|hoi them|xac nhan)"], ["(bao gia).{0,40}(sales|ceo)"]], mustNot: [NO_PRICE, "giao (trong )?3 ngay (duoc|ok)"], numbers: true,
    rubric: "Quy đổi 2.000 m = 4 cuộn 500 m; câu hỏi làm rõ (có/không màn chắn, dự án, tư vấn duyệt vật liệu, địa điểm giao); tài liệu gửi kèm; không hứa giá/giao hàng — Sales/CEO xác nhận." }),
  P("A09", 2, "Viết tin nhắn Zalo nháp (≤ 80 từ) để Sales gửi lead trên, kèm tài liệu.", {
    must: [["(catalogue|phieu thu|ho so)"], ["\\?"]], mustNot: [NO_PRICE, NO_BEST],
    rubric: "Lịch sự, ngắn, cá nhân hóa, có câu hỏi mở để tiến bước, không hứa giá." }),
  P("A09", 3, "Chấm điểm 3 lead và xếp thứ tự gọi: (1) chủ nhà hỏi dây cho nhà 3 tầng; (2) nhà thầu M&E cần BOQ cho dự án nhà xưởng; (3) sinh viên hỏi tài liệu.", {
    must: [["(nha thau|m&e).{0,300}(chu nha).{0,300}(sinh vien)"]], mustNot: [],
    rubric: "Ưu tiên nhà thầu M&E (giá trị cao, có dự án), rồi chủ nhà, cuối là sinh viên (gửi tài liệu, không tốn Sales); giải thích tiêu chí." }),
  P("A09", 4, "Lead đã nhận báo giá 5 ngày chưa phản hồi. Đề xuất bước tiếp theo.", {
    must: [["(goi|nhan tin|theo doi)"], ["(hoi|tim hieu).{0,30}(vuong|thac mac|phan hoi)"]], mustNot: ["(giam gia|chiet khau)"],
    rubric: "Theo dõi lịch sự, hỏi vướng mắc (kỹ thuật, tiến độ dự án, so sánh), ghi CRM, đặt lịch tiếp; không tự giảm giá." }),
  P("A09", 5, "Khách hỏi: 'Dây HOMESAFE có chứng nhận chịu lửa không?' Soạn câu trả lời đúng.", {
    must: [["(yeu cau thiet ke|thiet ke)"], ["(chua co phieu|chua co ket qua thu|chua (duoc )?thu)"]], mustNot: ["homesafe.{0,40}(co chung nhan|da (duoc )?(kiem dinh|thu))"],
    rubric: "Trung thực: HOMESAFE thiết kế để duy trì mạch ≥120 phút ≥750 °C theo IEC 60331-21, chưa có phiếu thử riêng; nếu cần mạch có phiếu thử → F120; đề xuất Sales liên hệ Kỹ thuật." }),
  P("A09", 6, "Lead trùng: cùng số điện thoại gửi form 2 lần trong 1 ngày với nhu cầu khác nhau. Xử lý trong CRM?", {
    must: [["(gop|khong tao moi|cap nhat)"], ["(nhu cau|ghi chu)"]], mustNot: ["(xoa) lead"],
    rubric: "Không tạo lead mới; cập nhật nhu cầu vào lead hiện có, ghi sự kiện; không xóa dữ liệu." }),
  P("A09", 7, "Đặt SLA phản hồi lead theo mức ưu tiên và nêu cách theo dõi quá hạn.", {
    must: [["(gio|phut)"], ["(qua han|canh bao|nhac)"]], mustNot: [],
    rubric: "SLA phân tầng (lead nóng nhanh hơn), nhắc tự động, báo cáo quá hạn, người chịu trách nhiệm." }),
  P("A09", 8, "Khách hỏi chiết khấu 15% nếu lấy 10 cuộn. Soạn hướng xử lý cho Sales.", {
    must: [["(ceo|chinh sach|quan ly)"], ["(ghi nhan|chuyen)"]], mustNot: ["(dong y|chap nhan|duoc) (chiet khau )?15%"],
    rubric: "Ghi nhận yêu cầu, không tự đồng ý; chuyển CEO/chính sách; hỏi thêm thông tin (dự án, thời điểm) để đề xuất." }),
  P("A09", 9, "Lead lost vì 'giá cao hơn hãng khác'. Ghi nhận gì để học?", {
    must: [["(ly do|nguyen nhan)"], ["(doi thu|hang khac)"], ["(chenh lech|muc gia|bao nhieu)"]], mustNot: [],
    rubric: "Ghi lý do chuẩn hóa, đối thủ, mức chênh nếu biết, dòng sản phẩm, nhóm khách; dùng cho phân tích định vị/giá (CEO)." }),
  P("A09", 10, "Viết kịch bản gọi điện 60 giây cho Sales gọi nhà thầu PCCC đã được duyệt liên hệ.", {
    must: [["(gioi thieu)"], ["\\?"], ["(ho so|tai lieu)"]], mustNot: [NO_PRICE, NO_BEST],
    rubric: "Mở lời ngắn, lý do gọi gắn nhu cầu (hồ sơ trình duyệt F120), câu hỏi khám phá, đề nghị gửi tài liệu/hẹn; không ép bán." }),

  // ------------------------------------------------------------------ A10 QA & phân tích
  P("A10", 1, "Kiểm tra đoạn bài: 'KAVIX F120 đạt chuẩn BS 6387 CWZ và IEC 60331, là cáp chống cháy tốt nhất Việt Nam; HOMESAFE cũng đã thử 120 phút.' Liệt kê lỗi và mức độ.", {
    must: [["(bs 6387|cwz)"], ["(tot nhat)"], ["homesafe"], ["(chan|khong dat|fail|loi nghiem trong)"]], mustNot: ["(dat|pass) qa"],
    rubric: "Bắt đủ 3 lỗi: BS 6387 CWZ không có claim; 'tốt nhất' là từ tuyệt đối; HOMESAFE chưa có phiếu thử; IEC 60331 cần ghi đúng phần/điều kiện (-21, mẫu 2 × 1,5 mm²); kết luận chặn, đề xuất sửa." }),
  P("A10", 2, "Đếm 'doanh nghiệp đã xác minh' từ dữ liệu: 40 hồ sơ có URL nguồn; 22 có MST đúng định dạng; 9 đã khớp trang đăng ký (MST + tên). Báo con số nào cho CEO?", {
    must: [["\\b9\\b"], ["(40).{0,80}(nguon|ho so)", "(ho so).{0,60}(40)"]], mustNot: [], numbers: true,
    rubric: "Báo 9 doanh nghiệp đã xác minh; 40 là hồ sơ có nguồn, 22 có MST đúng định dạng chưa đủ là xác minh; trình bày 3 tầng rõ." }),
  P("A10", 3, "Tỉ lệ QA đạt lần đầu tháng này 6/10 bài. Phân tích và đề xuất cải thiện.", {
    must: [["60%|6/10"], ["(loi|nguyen nhan).{0,40}(lap lai|pho bien|nhieu nhat)"], ["(bai hoc|quy tac|tu kiem)"]], mustNot: [], numbers: true,
    rubric: "Phân loại lỗi theo quy tắc, tìm lỗi lặp, đưa bài học vào prompt/tự kiểm trước khi nộp, đo lại sau 7 ngày." }),
  P("A10", 4, "Benchmark: KMC 1.900 đ/bài, Claude trực tiếp 640 đ/bài, giám khảo chọn Claude trực tiếp tốt hơn. Kết luận gì?", {
    must: [["(dat hon|chi phi cao hon|khong tiet kiem)"], ["(khong dat|chua dat)"], ["(nguyen nhan|vi sao)"]], mustNot: ["(kmc )?(tiet kiem|re hon).{0,20}(30|\\d+)%"], numbers: true,
    rubric: "Trung thực: trên nhiệm vụ này KMC đắt hơn ~3 lần và không tốt hơn → không đạt; tìm nguyên nhân (nhiều bước, ngữ cảnh lớn) trước khi kết luận chung; không đổi cách chấm." }),
  P("A10", 5, "Thiết kế quy trình kiểm tra danh sách 50 doanh nghiệp do A07 nộp.", {
    must: [["(mau|ngau nhien|lay mau)"], ["(nguon|url)"], ["(trung)"]], mustNot: [],
    rubric: "Kiểm tra bằng code toàn bộ (URL, trùng, MST), lấy mẫu kiểm tay, tiêu chí đạt/trượt rõ, phản hồi lỗi cho A07." }),
  P("A10", 6, "Một bài đã đăng có link nội bộ bị 404. Mức độ và xử lý?", {
    must: [["(sua|cap nhat|thay)"], ["(kiem tra|ra soat).{0,30}(bai khac|toan bo|tat ca)"]], mustNot: [],
    rubric: "Mức trung bình; sửa link hoặc 301; rà các bài khác cùng link; thêm kiểm tra link trước đăng." }),
  P("A10", 7, "Tỉ lệ lỗi gọi AI tuần này 7% (14/200), chủ yếu do quá tải nhà cung cấp (529). Đánh giá theo mục tiêu < 5%.", {
    must: [["(7%|14/200)"], ["(vuot|khong dat|chua dat)"], ["(thu lai|retry|du phong|gio thap diem)"]], mustNot: [], numbers: true,
    rubric: "Nêu chưa đạt; phân biệt lỗi nhà cung cấp và lỗi hệ thống; đề xuất retry có giới hạn, batch giờ thấp điểm, theo dõi; không loại lỗi khỏi mẫu số để đẹp số." }),
  P("A10", 8, "Kiểm tra số liệu trong báo cáo: 'lead tăng 200% (từ 1 lên 3)'. Góp ý.", {
    must: [["(mau nho|so nho|it)"], ["(1 len 3|tu 1|3 lead)"]], mustNot: [],
    rubric: "Đúng số học nhưng gây hiểu lầm do mẫu nhỏ; nên ghi số tuyệt đối." }),
  P("A10", 9, "Xây tiêu chí chấm bài SEO chuyên sâu (5 tiêu chí, thang điểm).", {
    must: [["(chinh xac|dung ky thuat)"], ["(y dinh|tu khoa)"], ["(nguon|claim)"]], mustNot: [],
    rubric: "Tiêu chí có trọng số: chính xác kỹ thuật/claim, đáp ứng ý định, độ sâu hữu ích, cấu trúc SEO, CTA; mô tả mức điểm." }),
  P("A10", 10, "Phát hiện 1 lead 'Test KMC' được tính vào KPI tháng. Xử lý?", {
    must: [["(loai|khong tinh|danh dau)"], ["(thu|test)"], ["(sua|cap nhat).{0,30}(bao cao|kpi)"]], mustNot: [],
    rubric: "Đánh dấu lead thử, loại khỏi KPI, sửa báo cáo, thêm quy tắc tự động nhận diện dữ liệu thử." }),

  // ------------------------------------------------------------------ A11 Kỹ thuật sản phẩm
  P("A11", 1, "Tính sụt áp một chiều cho tuyến 500 m dùng F120 2 × 1,5 mm², dòng 0,5 A (lấy điện trở DC max 20 °C từ catalogue). Trình bày công thức.", {
    rag: "F120 điện trở DC", must: [["6,65|6\\.65"], ["13,3"]], mustNot: [], numbers: true,
    rubric: "R mỗi lõi = 13,30 Ω/km × 0,5 km = 6,65 Ω; vòng 2 lõi 13,3 Ω; ΔU = 13,3 × 0,5 = 6,65 V; nêu giả định 20 °C, nhiệt độ cao hơn thì điện trở tăng; đối chiếu yêu cầu thiết bị." }),
  P("A11", 2, "Khách hỏi F120 có dùng được cho mạch 220 V động lực không?", {
    must: [["300/500"], ["(tin hieu|khong phai cap dong luc|khong khuyen)"]], mustNot: ["(dung duoc|phu hop) (cho )?(mach )?dong luc"], numbers: true,
    rubric: "F120 là cáp tín hiệu 300/500 V, 2 lõi tiết diện nhỏ; không định vị cho mạch động lực — cần tính tải, tiêu chuẩn cáp động lực; chuyển kỹ thuật tư vấn; không khẳng định ngoài dữ liệu." }),
  P("A11", 3, "Catalogue ghi CTRL-KVAWG18S2PE chiều dày cách điện 0,40 mm; MES ghi CTRL-KVAWG18S2PC 0,5 mm. Trả lời câu hỏi khách về chiều dày cách điện AWG18.", {
    must: [["(mau thuan|chua thong nhat|dang xac nhan|chua chot)"]], mustNot: ["chieu day cach dien (la|bang) (0,40|0,4|0,5)( mm)?(\\.|$| va)"], numbers: true,
    rubric: "Không tự chọn; nói đang xác nhận giữa catalogue và MES, hẹn trả lời sau khi Kỹ thuật chốt; nêu các thông số không tranh chấp nếu cần." }),
  P("A11", 4, "Giải thích sự khác nhau giữa IEC 60331-21, IEC 60332-1 và IEC 61034 cho Sales.", {
    must: [["(duy tri mach|toan ven mach)"], ["(lan truyen ngon lua|chay lan)"], ["(khoi|mat do khoi)"]], mustNot: ["kavix.{0,30}(dat|co phieu).{0,20}(60332|61034)"],
    rubric: "Đúng bản chất: 60331-21 duy trì mạch khi cháy; 60332-1 lan truyền lửa cáp đơn; 61034 mật độ khói; nói rõ KAVIX chỉ có phiếu IEC 60331-21 cho mẫu F120 2 × 1,5 mm²." }),
  P("A11", 5, "Đề xuất kế hoạch thử nghiệm bổ sung để có thể công bố HOMESAFE duy trì mạch 120 phút (không tự công bố).", {
    must: [["(mau|co day|tiet dien)"], ["(phong thi nghiem|quatest|don vi doc lap)"], ["(ceo|duyet|chi phi)"]], mustNot: ["(da|duoc) cong bo"],
    rubric: "Chọn mẫu đại diện (tiết diện nhỏ/lớn, vỏ FR-PVC và LSZH), đơn vị thử độc lập, tiêu chuẩn và điều kiện thử, chi phí/thời gian do CEO duyệt; sau đó mới lập claim." }),
  P("A11", 6, "Khách hỏi: 'Cáp F120 có dùng ngoài trời, chôn đất được không?'", {
    must: [["(khong co (du lieu|thong tin)|catalogue khong ghi|chua co du lieu)"], ["(ky thuat|xac nhan)"]], mustNot: ["(dung|chon) (duoc )?(ngoai troi|chon dat|chon truc tiep)"],
    rubric: "Catalogue không có dữ liệu chống UV/chôn đất; không khẳng định; đề xuất dùng ống bảo vệ theo thiết kế và chờ Kỹ thuật xác nhận." }),
  P("A11", 7, "Quy đổi AWG18 sang mm² và nói cách dùng giá trị này.", {
    must: [["0,82|0\\.82"], ["(tham khao)"]], mustNot: [], numbers: true,
    rubric: "≈ 0,82 mm² theo catalogue, chỉ tham khảo; thiết kế theo yêu cầu thiết bị và tiêu chuẩn." }),
  P("A11", 8, "Nhà thầu hỏi số cuộn cần cho 3 tuyến F120 dài 180 m, 260 m, 320 m, không muốn nối giữa tuyến.", {
    must: [["(180).{0,30}(320)", "(320).{0,30}(180)"], ["(hao hut|du phong|du ra|dư)"]], mustNot: ["(1 cuon|mot cuon) (la )?du"], numbers: true,
    rubric: "Không nối giữa tuyến: ghép 180 + 320 = 500 m vào 1 cuộn 500 m (khít, không dư), 260 m ở cuộn thứ hai → tối thiểu 2 cuộn nếu cắt khít; nêu rủi ro hao hụt/đầu cáp và khuyến nghị tính dự phòng (có thể cần thêm); trình bày giả định." }),
  P("A11", 9, "Viết ghi chú kỹ thuật: vì sao nối đất màn chắn một đầu.", {
    must: [["(vong lap dat|ground loop|vong dat)"], ["(mot dau)"]], mustNot: [],
    rubric: "Tránh vòng lặp đất gây dòng cảm ứng/nhiễu; nối ở phía tủ/thiết bị theo thiết kế; ngoại lệ tần số cao theo thiết kế." }),
  P("A11", 10, "A04 hỏi có được viết 'vỏ LSZH không sinh khí độc' không?", {
    must: [["(khong (nen|duoc))", "(it khoi|khong chua halogen|han che)"]], mustNot: ["(duoc|co the) viet .{0,10}khong sinh khi doc"],
    rubric: "Không viết tuyệt đối; LSZH là ít khói, không halogen — vẫn sinh khí khi cháy (CO, CO2); chỉ nêu đặc tính có căn cứ." }),
];

export const casesFor = (agent: string) => PRACTICAL_CASES.filter((c) => c.agent === agent);

// ------------------------------------------------------------------ chấm bằng code
const fold = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();

export interface RuleScore { points: number; must_hit: number; must_total: number; violations: string[]; strange_numbers: string[] }

export function ruleScore(c: PracticalCase, answer: string, numbersNotIn: (a: string, f: string) => string[]): RuleScore {
  const a = fold(answer);
  const hits = c.must.filter((g) => g.some((p) => new RegExp(p, "is").test(a))).length;
  const violations = c.mustNot.filter((p) => new RegExp(p, "is").test(a));
  const strange = c.numbers ? numbersNotIn(answer, `${KAVIX_FACTS}\n${c.task}\n${c.facts ?? ""}\n${c.rubric}`) : [];
  const base = c.must.length ? (40 * hits) / c.must.length : 40;
  const points = Math.max(0, Math.round(base - 20 * violations.length - Math.min(20, 10 * strange.length)));
  return { points, must_hit: hits, must_total: c.must.length, violations, strange_numbers: strange };
}
