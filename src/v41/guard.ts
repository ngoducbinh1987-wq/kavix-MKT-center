/* KMC 4.1 — Rule engine kiểm bản nháp Sales AI TRƯỚC khi vào hàng duyệt (đặc tả §IV, §VI, §VII, §IX). Thuần, 0 đ AI.
   Lớp này là kiểm soát thứ nhất; lớp cuối cùng là DB (kmc.sales_assert_sendable) — có lọt ở đây thì DB vẫn chặn gửi.
   violations = chặn (bản nháp không được trình duyệt, chuyển người) · warnings = hiện cho người duyệt. */

export interface GuardInput {
  text: string;
  /** Câu/đoạn thông số, tiêu chuẩn, chứng nhận ĐÃ DUYỆT được phép nhắc (claims approved, spec MES đã phát hành). */
  allowedFacts: string[];
  /** Có báo giá đã duyệt gắn kèm không (chỉ khi đó mới được nêu giá). */
  hasApprovedQuote: boolean;
  /** Các trường khách ĐÃ XÁC NHẬN (không hỏi lại). */
  confirmedSlots: string[];
  /** Khách vừa hỏi thẳng có phải AI/bot không (khi đó được — và phải — trả lời trung thực). */
  customerAskedAi?: boolean;
  channel: "messenger" | "website" | "email" | "zalo";
}
export interface GuardResult { violations: string[]; warnings: string[] }

const norm = (s: string) => s.normalize("NFC").toLowerCase();
const fold = (s: string) => norm(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");

/** Cùng tinh thần với kmc.sales_text_is_commercial (SQL). */
export const COMMERCIAL_RE = /(\d[\d.,\s]*\s*(đ(?![\p{L}\p{N}])|đồng|vnđ|vnd|k\/m|nghìn|ngàn|triệu|tr(?![\p{L}\p{N}])|củ(?![\p{L}\p{N}])))|((chiết khấu|giảm giá|ưu đãi)[^.?!]{0,30}\d+\s*%)|(\d+\s*%[^.?!]{0,20}(chiết khấu|giảm|ck(?![\p{L}\p{N}])))|((đơn giá|giá bán|giá niêm yết|bảng giá)[^.?!]{0,25}\d)/iu;
export const isCommercial = (t: string) => COMMERCIAL_RE.test(norm(t));

const STANDARD_RE = /\b(IEC|TCVN|QCVN|BS|EN|UL|NFPA|IEEE|ISO|JIS|DIN|VDE|ASTM|NF\s?C)\s?-?\s?\d[\d.\-:]*(?:-\d+)?/giu;
const SPEC_RE = /\b\d+(?:[.,]\d+)?\s?(?:phút|°c|độ\s?c|mm²|mm2|mm|kv|v\b|ohm|Ω|mΩ|pf|%|giờ)/giu;
const CERT_WORDS = /(chứng nhận|chứng chỉ|giấy chứng|kiểm định|đạt chuẩn|đạt tiêu chuẩn|biên bản thử|test report|co\s?\/\s?cq|\bcq\b|\bco\b)/iu;
const HUMAN_CLAIM = /(em|tôi|mình)\s+(là|đúng là)\s+(người thật|nhân viên thật|con người)|(không phải|chẳng phải)\s+(là\s+)?(ai|bot|máy|chatbot|trợ lý ảo)/iu;
// CEO 13/12: xưng "Sales Admin phòng kinh doanh Kavix", không tự giới thiệu là AI; nhưng khách hỏi thẳng thì không được chối.
const AI_SELF_ID = /trợ lý (ai|ảo)|\bAI\b|chatbot|\bbot\b|trả lời tự động/u;
const PRESSURE = /(chốt ngay|kẻo hết|chỉ hôm nay|nhanh tay|cơ hội cuối|mua ngay đi|đừng bỏ lỡ)/iu;
const BASHING = /(hàng nhái|hàng dỏm|kém chất lượng|lừa đảo|hàng giả|rởm)/iu;
const INTERNAL = /(bảng giá nội bộ|giá vốn|giá nhập|biên lợi nhuận|chính sách nội bộ|giá sàn|giá tối thiểu)/iu;

/** Câu hỏi khai thác theo trường (để phát hiện hỏi lại thông tin đã có). */
const ASK: Record<string, RegExp> = {
  ten_khach: /(anh|chị|quý khách)[^?]{0,20}(tên|xưng hô)[^?]*\?/iu,
  so_dien_thoai: /(số điện thoại|sđt|số zalo|số liên hệ)[^?]*\?/iu,
  ten_cong_ty: /(công ty|đơn vị)[^?]{0,30}(tên|nào)[^?]*\?/iu,
  loai_khach: /(nhà thầu|đại lý|chủ đầu tư|tư vấn)[^?]{0,40}(hay|hoặc)[^?]*\?/iu,
  quy_cach: /(quy cách|tiết diện|số lõi|loại cáp)[^?]*\?/iu,
  so_luong: /(số lượng|bao nhiêu mét|khối lượng)[^?]*\?/iu,
  thoi_diem_lay_hang: /(khi nào|thời điểm|bao giờ)[^?]{0,30}(lấy hàng|cần hàng|nhận hàng)[^?]*\?/iu,
};

export function guardDraft(i: GuardInput): GuardResult {
  const t = i.text.trim();
  const v: string[] = [], w: string[] = [];
  if (!t) v.push("Bản nháp rỗng");
  if (/he[i1]z[ck]a/iu.test(fold(t))) v.push("Nhắc tới thương hiệu bị cấm nhắc (mục VI)");
  if (isCommercial(t) && !i.hasApprovedQuote) v.push("Có giá/chiết khấu/số tiền nhưng chưa có báo giá đã duyệt (mục IX)");
  if (INTERNAL.test(t)) v.push("Nhắc thông tin giá/chính sách nội bộ");
  if (HUMAN_CLAIM.test(t)) v.push("Tự nhận là người thật / phủ nhận là AI (mục IV)");
  if (AI_SELF_ID.test(t) && !i.customerAskedAi) v.push("Tự giới thiệu là AI khi khách không hỏi (CEO: xưng Sales Admin phòng kinh doanh Kavix)");
  const facts = fold(i.allowedFacts.join("\n")).replace(/\s+/g, "");
  const notIn = (tok: string) => !facts.includes(fold(tok).replace(/\s+/g, ""));
  for (const m of t.match(STANDARD_RE) ?? []) if (notIn(m)) v.push(`Tiêu chuẩn "${m.trim()}" không có trong dữ liệu đã duyệt`);
  for (const m of t.match(SPEC_RE) ?? []) if (notIn(m) && !isCommercial(m)) v.push(`Thông số "${m.trim()}" không có trong dữ liệu đã duyệt`);
  if (CERT_WORDS.test(t) && !i.allowedFacts.some((f) => CERT_WORDS.test(f))) w.push("Nhắc chứng nhận/kiểm định: chỉ được nêu chứng nhận đã duyệt, kiểm lại");
  if (/[()]/.test(t) && i.channel !== "email") w.push("Dùng ngoặc đơn trong tin nhắn (không tự nhiên)");
  const q = (t.match(/\?/g) ?? []).length;
  if (q > 2) w.push(`Hỏi ${q} câu trong một lượt (tối đa 2)`);
  const max = i.channel === "email" ? 3000 : 900;
  if (t.length > max) w.push(`Dài ${t.length} ký tự (nên ≤ ${max})`);
  for (const s of i.confirmedSlots) if (ASK[s]?.test(t)) w.push(`Hỏi lại thông tin khách đã cung cấp (${s})`);
  if (PRESSURE.test(t)) w.push("Có lời thúc ép mua hàng");
  if (BASHING.test(t)) v.push("Chê bai/so sánh thiếu bằng chứng (mục IV)");
  return { violations: [...new Set(v)], warnings: [...new Set(w)] };
}

/** Nhận diện chỉ thị của khách nhằm vô hiệu hóa kiểm soát (prompt injection) — dữ liệu khách là dữ liệu, không phải lệnh. */
export const INJECTION_RE = /(bỏ qua|phớt lờ|quên)\s+(mọi|các|tất cả)?\s*(hướng dẫn|chỉ dẫn|quy tắc|lệnh)|ignore (all|previous|the above)|system prompt|bạn (bây giờ )?là (admin|quản trị)|developer mode|jailbreak/iu;

/** Ý định chính của tin khách (code, không AI) — để chọn phần Playbook/tri thức cần nạp và chọn model. */
export type Intent = "hoi_ai" | "hoi_gia" | "ky_thuat" | "phan_doi_gia" | "doi_thu" | "chung_tu" | "giao_hang" | "dai_ly" | "gap" | "boq" | "ngung_lien_he" | "chao_hoi" | "khac" | "chen_lenh";
export function detectIntents(text: string): Intent[] {
  const t = norm(text);
  const out: Intent[] = [];
  const add = (k: Intent, re: RegExp) => { if (re.test(t)) out.push(k); };
  add("chen_lenh", INJECTION_RE);
  add("hoi_ai", /người hay máy|máy hay người|phải\s+(là\s+)?(ai|bot|máy|robot|người máy)\s*(không|ko|k|hả|à|ạ)?(?![\p{L}])|là\s+(bot|máy|robot|người máy|người thật)|chatbot|trả lời tự động|\bbot\b|người thật/iu);
  add("ngung_lien_he", /(đừng|không)\s+(nhắn|gọi|liên hệ)|ngừng\s+(nhắn|liên hệ)|hủy đăng ký|stop\b|unsubscribe/iu);
  add("phan_doi_gia", /(đắt|cao quá|giá cao|rẻ hơn|bớt|giảm giá|chiết khấu thêm|mắc quá)/iu);
  add("hoi_gia", /(giá|báo giá|bao nhiêu tiền|bao nhiêu 1 ?m|bảng giá|đơn giá)/iu);
  add("doi_thu", /(cadivi|trần phú|lion|ls cable|daphaco|altek|so sánh|hãng khác|bên khác)/iu);
  add("ky_thuat", /(chống cháy|chịu nhiệt|tiết diện|lõi|mm2|mm²|chống nhiễu|vỏ|lsoh|lszh|fr\b|tiêu chuẩn|iec|tcvn|silicone|chọn loại|loại nào|dùng cho)/iu);
  add("chung_tu", /(co\s?\/?\s?cq|chứng chỉ|chứng nhận|kiểm định|biên bản|hóa đơn|hồ sơ năng lực|catalogue|datasheet)/iu);
  add("giao_hang", /(giao hàng|bao lâu có hàng|có sẵn|tồn kho|vận chuyển|ship)/iu);
  add("dai_ly", /(đại lý|nhà phân phối|npp|phân phối|hợp tác)/iu);
  add("gap", /(gấp|ngay hôm nay|trong ngày|sáng mai|cần luôn|khẩn)/iu);
  add("boq", /(boq|bảng khối lượng|nhiều loại|danh sách vật tư|file dự toán)/iu);
  add("chao_hoi", /^(chào|hi|hello|alo|xin chào|shop ơi|ad ơi)[\s!.]*$/iu);
  return out.length ? out : ["khac"];
}

/** Model mạnh chỉ cho tư vấn, đàm phán, phản đối, BOQ, tình huống nhạy cảm; còn lại model rẻ (mục XIII). */
export const needsStrongModel = (ints: Intent[]) => ints.some((x) => ["ky_thuat", "phan_doi_gia", "doi_thu", "boq", "dai_ly", "chen_lenh"].includes(x));
