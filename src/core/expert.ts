/** Tiêu chuẩn bài viết trình độ chuyên gia (CEO 07/12/2026: "bài viết phải có đầu tư nghiên cứu, có chiều sâu kỹ thuật, đạt trình độ
 *  chuyên gia kỹ thuật cao cấp; được Google và các kỹ sư tham khảo" — áp dụng cho MỌI bài về sau).
 *  Phần kiểm được bằng code nằm ở đây: nguồn tham khảo, phép tính, độ sâu tối thiểu. */

export const EXPERT_STANDARD = "expert-v1";

export interface Reference { n: number; title: string; url: string | null }
export interface Calc { label?: string; expression: string; result: number; shown?: string }
export interface ResearchPack {
  sources: Reference[];
  facts: { statement: string; source: number }[];
  standards: { code: string; note?: string }[];
  formulas: { name: string; formula: string; use?: string }[];
  acceptance: { test: string; pass: string; if_not?: string; source?: number }[];
  mistakes: string[];
  questions: string[];
  /** CEO 14/12/2026: các bài đang đứng đầu Google cho đúng từ khóa — chỉ để biết người tìm hỏi gì và đối thủ còn thiếu gì. Không phải nguồn số liệu. */
  serp?: { top: { title: string; url: string }[]; questions: string[]; gaps: string[] };
}

export const normUrl = (u: string) => u.trim().replace(/^http:/, "https:").replace(/#.*$/, "").replace(/\/+$/, "");
export const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

// ------------------------------------------------------------------ phép tính
/** Tính biểu thức số học an toàn (+ - * / ^ ( ) sqrt ln log exp pi). Không hợp lệ → null. */
export function evalExpr(src: string): number | null {
  const s = src.replace(/\s+/g, "").replace(/×|·/g, "*").replace(/÷|:/g, "/").replace(/−|–/g, "-").replace(/π/g, "pi").toLowerCase();
  if (!s || s.length > 200) return null;
  let i = 0;
  const fail = (): never => { throw new Error("expr"); };
  const expr = (): number => { let v = term(); while (s[i] === "+" || s[i] === "-") { const op = s[i++]; const r = term(); v = op === "+" ? v + r : v - r; } return v; };
  const term = (): number => { let v = unary(); while (s[i] === "*" || s[i] === "/") { const op = s[i++]; const r = unary(); v = op === "*" ? v * r : v / r; } return v; };
  const unary = (): number => { if (s[i] === "-") { i++; return -unary(); } if (s[i] === "+") { i++; return unary(); } return pow(); };
  const pow = (): number => { const b = atom(); if (s[i] === "^") { i++; return Math.pow(b, unary()); } return b; };
  const atom = (): number => {
    if (s[i] === "(") { i++; const v = expr(); if (s[i++] !== ")") fail(); return v; }
    const num = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?/.exec(s.slice(i));
    if (num) { i += num[0].length; return Number(num[0]); }
    const fn = /^(sqrt|ln|log|exp|pi)/.exec(s.slice(i));
    if (!fn) return fail();
    i += fn[0].length;
    if (fn[0] === "pi") return Math.PI;
    if (s[i++] !== "(") fail();
    const v = expr();
    if (s[i++] !== ")") fail();
    return fn[0] === "sqrt" ? Math.sqrt(v) : fn[0] === "ln" ? Math.log(v) : fn[0] === "log" ? Math.log10(v) : Math.exp(v);
  };
  try { const v = expr(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

/** Tính lại từng phép tính trong bài; sai quá 3% → câu báo lỗi cho A04 sửa. */
export function calcErrors(calcs: Calc[] | undefined): string[] {
  return (calcs ?? []).flatMap((c) => {
    const v = evalExpr(c.expression);
    if (v === null) return [];
    return Math.abs(v - c.result) <= Math.max(Math.abs(v) * 0.03, 1e-9) ? [] : [`Phép tính sai${c.label ? ` (${c.label})` : ""}: ${c.expression} = ${Number(v.toPrecision(5))}, bài ghi ${c.result}`];
  });
}

// ------------------------------------------------------------------ nguồn tham khảo
const REF_HEADING = /\n+#{1,4}\s*(?:\d+[.)]\s*)?(?:tài liệu|nguồn) tham khảo[^\n]*\n[\s\S]*$/i;
export const stripReferences = (body: string) => body.replace(REF_HEADING, "").trimEnd();

/** CEO 07/12/2026: bài ghi tên Phòng Kỹ thuật KAVIX. */
export const BYLINE = "*Biên soạn: Phòng Kỹ thuật KAVIX*";

/** Model chỉ ghi [n] trong bài; code bỏ số không có nguồn, đánh lại số theo thứ tự xuất hiện và tự dựng mục "Tài liệu tham khảo".
 *  Nhờ vậy không có nguồn/đường link nào do model tự nghĩ ra. */
export function applyReferences(body: string, sources: Reference[]): { body: string; references: Reference[] } {
  const bySrc = new Map(sources.map((s) => [s.n, s]));
  const order: number[] = [];
  let t = stripReferences(body).replace(/\[(\d{1,2}(?:\s*[,;]\s*\d{1,2})+)\](?!\()/g, (_m, l: string) => l.split(/[,;]/).map((x) => `[${x.trim()}]`).join(", "));
  t = t.replace(/(\s?)\[(\d{1,2})\](?!\()/g, (_m, sp: string, d: string) => {
    const n = Number(d);
    if (!bySrc.has(n)) return "";
    if (!order.includes(n)) order.push(n);
    return `${sp}[${order.indexOf(n) + 1}]`;
  }).replace(/(?:,\s*){2,}(?=\[)/g, ", ").replace(/ ,(?=\s|$)/g, "").replace(/ {2,}/g, " ");
  const references = order.map((n, k) => ({ n: k + 1, title: bySrc.get(n)!.title, url: bySrc.get(n)!.url }));
  t = t.replace(/\n+\*Biên soạn: [^\n]*\*\s*$/, "");
  if (!references.length) return { body: t.trim(), references };
  const list = references.map((r) => `- [${r.n}] ${r.url ? `[${r.title.replace(/[[\]]/g, "")}](${r.url.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29")})` : r.title}`).join("\n");
  return { body: `${t.trim()}\n\n## Tài liệu tham khảo\n\n${list}\n\n${BYLINE}`, references };
}

// ------------------------------------------------------------------ độ sâu
const UNIT_NUMBER = /\d(?:[\d.,]*\d)?\s?(?:%|°C|K\b|mm²|mm2|mm\b|cm\b|m\b|km\b|kV|mV|V\b|mA|A\b|kA|Ω|kΩ|MΩ|mΩ|ohm|pF|nF|µF|Hz|kHz|MHz|dB|W\b|kW|VA|kVA|bit\/s|kbps|Mbps|phút|giây|giờ|Ω\/km|N\b|kg|AWG)|AWG\s?\d+/gu;

export interface Depth { words: number; refs: number; tables: number; numbers: number; examples: number; acceptance: boolean; faq: boolean }
export function measureDepth(body: string, references: Reference[]): Depth {
  const b = stripReferences(body);
  const cited = new Set([...b.matchAll(/\[(\d{1,2})\](?!\()/g)].map((m) => Number(m[1])).filter((n) => references.some((r) => r.n === n)));
  return {
    words: b.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length,
    refs: cited.size,
    tables: (b.match(/^\s*\|[\s:|-]*-[\s:|-]*\|\s*$/gm) ?? []).length,
    numbers: (b.match(UNIT_NUMBER) ?? []).length,
    examples: (b.match(/ví dụ[^\n]*(?:\n(?!#)[^\n]*){0,10}?=\s*[\d*(]/gi) ?? []).length,
    acceptance: /^#{2,4}[^\n]*(?:nghiệm thu|kiểm tra|đo kiểm|phép đo|đánh giá|chẩn đoán)/im.test(b),
    faq: /^#{2,4}[^\n]*câu hỏi/im.test(b),
  };
}

/** Bài kinh doanh (đại lý, báo giá) cần nguồn và số liệu nhưng không bắt buộc ví dụ tính/nghiệm thu. */
export type DepthProfile = "technical" | "business";
export const MIN_DEPTH = {
  technical: { words: 1500, refs: 4, tables: 2, numbers: 20, examples: 1 },
  business: { words: 1000, refs: 2, tables: 1, numbers: 5, examples: 0 },
} as const;

export function depthProblems(body: string, references: Reference[], profile: DepthProfile): string[] {
  const d = measureDepth(body, references);
  const m = MIN_DEPTH[profile];
  const p: string[] = [];
  if (d.words < m.words) p.push(`bài mới ${d.words} từ, cần ít nhất ${m.words} từ nội dung thật`);
  if (d.refs < m.refs) p.push(`mới dẫn ${d.refs} nguồn, cần ít nhất ${m.refs} nguồn [n] khác nhau`);
  if (d.tables < m.tables) p.push(`mới có ${d.tables} bảng số liệu, cần ít nhất ${m.tables}`);
  if (d.numbers < m.numbers) p.push(`mới có ${d.numbers} con số kèm đơn vị, cần ít nhất ${m.numbers}`);
  if (d.examples < m.examples) p.push('chưa có "Ví dụ" tính toán ra kết quả bằng số');
  if (profile === "technical" && !d.acceptance) p.push("chưa có mục nghiệm thu/kiểm tra với giá trị đạt – không đạt");
  if (!d.faq) p.push('chưa có mục "Câu hỏi thường gặp"');
  return p;
}

// ------------------------------------------------------------------ phân biệt kiến thức ngành và thông tin sản phẩm KAVIX
const KAVIX_CTX = /kavix|\bF120-?KV|\bCTRL\b|homesafe|chúng tôi|bmt cable|sản phẩm này|dòng cáp này|mã này/i;
/** Các câu nói về sản phẩm KAVIX: câu có tên KAVIX, hoặc nằm trong mục có tiêu đề nhắc KAVIX. Chỉ những câu này mới cần claim đã duyệt. */
export function kavixSentences(title: string, body: string, metaText = ""): string {
  const keep: string[] = [];
  for (const x of [title, metaText]) if (KAVIX_CTX.test(x)) keep.push(x);
  let inKavix = false;
  for (const line of stripReferences(body).split("\n")) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { if (h[1].length <= 2 || KAVIX_CTX.test(h[2])) inKavix = KAVIX_CTX.test(h[2]); }
    if (inKavix) { keep.push(line); continue; }
    for (const s of line.split(/(?<=[.!?:;])\s+/)) if (KAVIX_CTX.test(s)) keep.push(s);
  }
  return keep.join("\n");
}

export const EXPERT_WRITING = `TIÊU CHUẨN CHUYÊN GIA (CEO yêu cầu, bắt buộc): bài phải ngang trình độ kỹ sư trưởng nhiều năm kinh nghiệm, để kỹ sư khác lưu lại làm tài liệu.
- Giải thích CƠ CHẾ (vì sao), không chỉ "nên/không nên". Mỗi khuyến nghị kèm con số và điều kiện áp dụng.
- Số liệu lấy từ research.facts và ghi nguồn bằng [n] ngay sau câu, n là số trong research.sources. Không dẫn nguồn ngoài danh sách. KHÔNG tự viết mục "Tài liệu tham khảo" (hệ thống tự thêm). Diễn đạt bằng lời của mình, không chép câu của nguồn.
- Tiêu chuẩn ngành: chỉ nêu mã có trong research.standards, và chỉ như kiến thức ngành. Không viết hoặc ngụ ý sản phẩm KAVIX đạt tiêu chuẩn đó nếu không có claim.
- Ít nhất 1–3 mục "Ví dụ n." tính toán thật: nêu dữ kiện, công thức, thay số, kết quả, rồi rút ra quyết định thiết kế. Mỗi phép tính khai trong calcs (expression chỉ gồm số và + - * / ^ ( ) sqrt ln exp pi, dấu thập phân là dấu chấm; result là số đã viết trong bài). Trong bài dùng số kiểu Việt Nam (1.200; 0,75).
- Ít nhất 2 bảng có số liệu: bảng chọn nhanh ở gần đầu bài; bảng nghiệm thu (phép đo – giá trị đạt – nếu không đạt thì kiểm tra gì).
- Có phần lỗi thi công/chẩn đoán: hiện tượng → nguyên nhân → phép đo xác nhận. Chỉ ra ít nhất một điều người trong nghề hay hiểu sai và giải thích đúng.
- Nêu rõ giới hạn áp dụng của số liệu (theo hãng nào, điều kiện nào). Nguồn mâu thuẫn thì nói rõ và chọn phía an toàn.
- Có BẢNG TRA TÍNH SẴN để kỹ sư dùng ngay (ví dụ chiều dài tối đa theo dòng và tiết diện, sai số theo chiều dài và cỡ ruột), kèm giả định; khai vài ô tiêu biểu trong calcs.
- Khi tính, dùng giá trị BẤT LỢI (ví dụ điện trở ruột tối đa theo tiêu chuẩn ruột dẫn, không dùng giá trị lý thuyết) và nói rõ. Hằng số phổ biến, chắc chắn đúng được dùng không cần [n].
- Chỉ dùng dữ kiện research phục vụ trực tiếp từ khóa và có ích cho công trình ở Việt Nam. BỎ dữ kiện mơ hồ, mâu thuẫn, hoặc chỉ là quy định riêng của một thành phố/hạt nước ngoài. Không kéo thêm loại mạch, hệ thống khác cho dài. Không dựng chuyện "hay hiểu sai" để lấp chỗ.
- Tiêu chuẩn có bản mới thì dùng bản mới; không trình bày bản đã bị thay như đang hiệu lực.
- Mở bài trả lời thẳng bằng 3–4 ý có số. Cấm câu độn, cấm quảng cáo; phần KAVIX tối đa 1 mục ngắn gần cuối.
- Câu ngắn, dễ hiểu; thuật ngữ giải thích một lần khi xuất hiện.`;

export const EXPERT_REVIEW = `Chấm thêm expert_score 0–100 theo tiêu chuẩn kỹ sư trưởng (mỗi tiêu chí 20): (a) giải thích cơ chế, không chung chung; (b) số liệu đúng, có nguồn, khớp research; (c) ví dụ tính đúng và dẫn đến quyết định; (d) nghiệm thu/chẩn đoán dùng được ngay tại công trình; (e) có điều mà bài phổ thông không có. Chấm nghiêm: 60 = bài SEO thường, 80 = kỹ sư sẽ lưu lại. expert_gaps: tối đa 4 điểm cụ thể còn thiếu (≤25 từ mỗi điểm).
Thêm lý do "fail": (6) con số hoặc phép tính sai, trái research.facts, hoặc bịa nguồn; (7) giá trị thiên về không an toàn, hoặc trình bày tiêu chuẩn đã bị thay thế như đang hiệu lực; (8) dữ kiện vô lý hoặc mâu thuẫn được đưa vào mà không giải quyết. Đoạn lạc đề so với từ khóa: trừ điểm và nêu trong expert_gaps. Thiếu bảng tra tính sẵn: trừ ít nhất 8 điểm.`;
export const EXPERT_PASS_SCORE = 75;
