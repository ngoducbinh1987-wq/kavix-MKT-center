/** A01 trả lời CEO như một giám đốc marketing chuyên ngành cáp (CEO 07/12/2026).
 *  W14: khi việc CEO giao đã xong → A01 viết câu trả lời: kết luận thẳng vào câu hỏi, nhận định chuyên môn, việc đã làm, chưa đạt,
 *  kế hoạch tiếp theo (việc — ai — hạn — chỉ số), việc cần CEO quyết. Số liệu chỉ lấy từ hệ thống. Bản số liệu đầy đủ lưu kèm trên trang việc.
 *  Receipt: khi nhận việc, A01 nêu cách hiểu yêu cầu + nhận định + phương án chuyên môn (expertReceipt). */
import type { PoolClient } from "pg";
import { z } from "zod";
import { out, type Handler, type HandlerCtx } from "./ctx";
import { MARKETING_EXPERT } from "./knowledge/marketing_expert";
import { activity, assignmentFacts, channelNumbers, finishAssignment, weekPlan, type Outcome } from "@/core/ceo-assignments";
import { ensureGoals, goalStatus, METRICS } from "@/core/engine/goals";
import { siteSnapshot } from "@/core/adapters/wordpress";
import { appUrl } from "@/core/mailer";
import { ictDate } from "@/lib/util";

/** What A01 can make happen by itself vs. what needs the CEO — so proposals stay realistic. */
export const CAPABILITIES = `Năng lực tự động của đội AI: viết + đăng bài SEO lên kavix.vn (A03 chọn từ khóa, A02 nghiên cứu, A04 viết, A10 kiểm tra; ~2.500 đ/bài);
tìm và chấm điểm doanh nghiệp/đại lý có nguồn ở 5 tỉnh mục tiêu (A07) rồi giao Sales; nghiên cứu thị trường từ nguồn công khai (A02);
trả lời kỹ thuật từ dữ liệu MES (A11); báo cáo KPI (A10); theo dõi lead/CRM và nhắc Sales; đọc Search Console, GA4, Google Ads, Meta Ads;
quản trị SEO kavix.vn (A01, tài khoản Biên tập viên): chấm điểm toàn site, sửa tiêu đề/mô tả/từ khóa/đoạn nội dung/liên kết nội bộ, hoàn tác; chuyển hướng 301 cần CEO duyệt.
Cần CEO/bộ phận: chi ngân sách quảng cáo, giá/chiết khấu, liên hệ khách, duyệt thông số kỹ thuật (claim) mới, cài plugin, sửa giao diện/menu, cài đặt website (cần người có quyền quản trị — KMC không có người giữ vai trò này), quay video/chụp ảnh nhà máy.
Đội AI CHƯA tự làm được: dàn trang catalog, tờ gấp, hồ sơ năng lực, slide, banner, video, file thiết kế. Không hứa làm; chỉ nhận phần soạn nội dung chữ và nói rõ cần người thiết kế.`;

const Proposal = z.object({
  viec: z.string().min(5).max(220), ai_lam: z.string().min(2).max(80), han: z.string().min(2).max(40),
  do_bang: z.string().min(2).max(140), chi_phi: z.string().max(80).optional(), a01_tu_lam: z.boolean(),
});
export const Answer = z.object({
  ket_qua: z.enum(["du", "mot_phan", "chua_co"]).optional().describe("Thứ CEO yêu cầu đã có thật chưa"),
  tra_loi: z.string().min(20).max(1200),
  nhan_dinh: z.array(z.string().max(320)).max(5),
  da_lam: z.array(z.string().max(260)).max(6),
  chua_dat: z.array(z.string().max(260)).max(4),
  ke_hoach: z.array(Proposal).max(5),
  can_anh_quyet: z.array(z.string().max(220)).max(3),
});
export type AnswerT = z.infer<typeof Answer>;

export const Receipt = z.object({
  hieu_yeu_cau: z.string().min(10).max(400),
  nhan_dinh: z.array(z.string().max(300)).max(3),
  phuong_an: z.array(Proposal).max(5),
  can_anh_quyet: z.array(z.string().max(220)).max(3),
});
export type ReceiptT = z.infer<typeof Receipt>;

const clean = (s: string) => s.replace(/\b(W\d{2}|DAG|task_id|step_key)\b/g, "").replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "").replace(/\s{2,}/g, " ").trim();
const planLine = (p: z.infer<typeof Proposal>, i: number) =>
  `${i + 1}. ${clean(p.viec)} — ${clean(p.ai_lam)} — ${clean(p.han)} — đo bằng: ${clean(p.do_bang)}${p.chi_phi ? ` — chi phí: ${clean(p.chi_phi)}` : ""} (${p.a01_tu_lam ? "A01 tự làm" : "cần anh duyệt"})`;

/** Kết luận cuối: luật (đội AI không làm ra được thứ đó) thắng lời tự nhận của AI; AI không nêu thì coi như chưa rõ. */
export const outcomeOf = (a: Pick<AnswerT, "ket_qua">, lack: string | null): Outcome | undefined =>
  lack ? "none" : a.ket_qua === "chua_co" ? "none" : a.ket_qua === "mot_phan" ? "partial" : a.ket_qua === "du" ? "full" : undefined;
const OUTCOME_LINE: Record<Outcome, string> = { full: "TÌNH TRẠNG: Đã có kết quả anh yêu cầu", partial: "TÌNH TRẠNG: Mới có một phần", none: "TÌNH TRẠNG: CHƯA CÓ kết quả anh yêu cầu" };

export function renderAnswer(a: AnswerT, link: string, outcome?: Outcome): string {
  const L = [...(outcome ? [OUTCOME_LINE[outcome], ""] : []), "TRẢ LỜI ANH", clean(a.tra_loi)];
  if (a.nhan_dinh.length) L.push("", "NHẬN ĐỊNH CHUYÊN MÔN", ...a.nhan_dinh.map((x) => `- ${clean(x)}`));
  if (a.da_lam.length) L.push("", "ĐÃ LÀM", ...a.da_lam.map((x) => `- ${clean(x)}`));
  if (a.chua_dat.length) L.push("", "CHƯA ĐẠT / CÒN THIẾU", ...a.chua_dat.map((x) => `- ${clean(x)}`));
  if (a.ke_hoach.length) L.push("", "KẾ HOẠCH TIẾP THEO", ...a.ke_hoach.map(planLine));
  if (a.can_anh_quyet.length) L.push("", "CẦN ANH QUYẾT", ...a.can_anh_quyet.map((x) => `- ${clean(x)}`));
  L.push("", `Số liệu chi tiết: ${link}`);
  return L.join("\n");
}
export function renderReceipt(r: ReceiptT): string[] {
  const L = ["EM HIỂU YÊU CẦU", clean(r.hieu_yeu_cau)];
  if (r.nhan_dinh.length) L.push("", "NHẬN ĐỊNH NHANH", ...r.nhan_dinh.map((x) => `- ${clean(x)}`));
  if (r.phuong_an.length) L.push("", "PHƯƠNG ÁN", ...r.phuong_an.map(planLine));
  if (r.can_anh_quyet.length) L.push("", "CẦN ANH QUYẾT", ...r.can_anh_quyet.map((x) => `- ${clean(x)}`));
  return L;
}

const WEB = /(web|trang|seo|google|tin tức|truy cập|kavix\.vn|bài viết|nội dung)/i;

/** Shared business context for both receipt and answer (all from the system's own data). */
export async function businessContext(c: PoolClient, orgId: string, request: string, since: Date) {
  const goals = await Promise.all((await ensureGoals(c, orgId)).map((g) => goalStatus(c, g)));
  const gsc = (await c.query("select value from kmc.org_settings where key = 'gsc_top_queries'")).rows[0]?.value as { rows?: { query: string; clicks: number; impressions: number; position: number }[]; to?: string } | undefined;
  const guidance = (await c.query("select value from kmc.org_settings where key = 'ceo_guidance'")).rows[0]?.value as { items?: { at: string; text: string }[] } | undefined;
  return {
    hom_nay: ictDate(),
    chi_dao_lau_dai_cua_ceo: guidance?.items?.slice(-15).map((x) => x.text) ?? [],
    muc_tieu: goals.filter((g) => g.target !== null).map((g) => ({ ky: g.period, chi_tieu: METRICS[g.metric as keyof typeof METRICS] ?? g.metric, muc_tieu: Number(g.target), thuc_te: Math.round(g.actual), cham_nhip: g.behind })),
    muc_tieu_chua_dat_so: goals.filter((g) => g.target === null && g.period === "month").map((g) => METRICS[g.metric as keyof typeof METRICS] ?? g.metric),
    so_lieu_kenh_7_ngay: await channelNumbers(c, new Date()),
    viec_doi_ai_da_lam: await activity(c, since),
    ke_hoach_tuan: await weekPlan(c),
    tu_khoa_search_console: gsc?.rows?.slice(0, 15) ?? [],
    so_lieu_search_console_den: gsc?.to ?? null,
    hoi_ve_website: WEB.test(request),
  };
}

export async function site(request: string) {
  if (!WEB.test(request)) return null;
  return siteSnapshot(process.env.WP_PRODUCTION_URL || "https://kavix.vn").catch(() => null);
}

const ANSWER_INSTRUCTIONS = `Bạn là A01 — Giám đốc Marketing của KAVIX, chuyên gia marketing online B2B ngành dây cáp điện. CEO giao việc và chờ câu trả lời.
Viết câu trả lời cho CEO theo đúng mục 6 của KIẾN THỨC CHUYÊN GIA. Yêu cầu:
- "ket_qua": "du" chỉ khi đúng thứ CEO yêu cầu đã tồn tại và dùng được (file, bài, danh sách, câu trả lời); "mot_phan" nếu mới có một phần; "chua_co" nếu chưa có, dù các bước hỗ trợ đã chạy xong. Báo cáo số liệu không thay cho sản phẩm được giao.
- "tra_loi": 2–4 câu trả lời thẳng câu CEO hỏi (kết luận trước). Nếu CEO chê/nêu vấn đề: thừa nhận đúng/sai bằng dữ kiện, nêu nguyên nhân gốc.
- "nhan_dinh": đánh giá chuyên môn dựa trên số liệu và hiện trạng website (nếu có), so với cách làm đúng của ngành cáp B2B.
- "da_lam": việc thật đã xong và kết quả (tên bài, số doanh nghiệp…), lấy từ bao_cao_so_lieu. Không bịa.
- "chua_dat": phần chưa làm được và lý do.
- "ke_hoach": 3–5 việc tiếp theo có tác động lớn nhất tới lead/báo giá/đại lý; mỗi việc có người làm (Agent hoặc bộ phận), hạn (ngày cụ thể), chỉ số đo; a01_tu_lam = true chỉ khi nằm trong năng lực tự động.
- "can_anh_quyet": tối đa 3 quyết định chỉ CEO làm được.
Tổng 150–350 từ. Chỉ dùng số trong dữ liệu; thiếu thì nói thiếu. Không nhắc mã nội bộ.`;

const RECEIPT_INSTRUCTIONS = `Bạn là A01 — Giám đốc Marketing KAVIX, chuyên gia marketing online B2B ngành dây cáp điện. CEO vừa giao việc.
Viết phần mở đầu báo cáo nhận việc:
- "hieu_yeu_cau": 1–2 câu: anh cần gì, kết quả anh sẽ nhận được là gì.
- "nhan_dinh": tối đa 3 nhận định chuyên môn ngắn, dựa trên số liệu/hiện trạng gửi kèm (vd: vấn đề nằm ở đâu, ưu tiên gì trước).
- "phuong_an": 2–5 bước cụ thể. Các việc hệ thống đã giao ngay (viec_da_giao) phải có mặt; thêm việc chuyên môn cần làm tiếp (kể cả việc cần người). Mỗi bước: việc — ai làm — hạn — đo bằng gì.
- "can_anh_quyet": tối đa 3.
Tổng 100–250 từ. Không bịa số. Không nhắc mã nội bộ.`;

/** Receipt section written by A01 (expert view). Returns null when AI is unavailable (budget/off) — the receipt still goes out. */
export async function expertReceipt(h: HandlerCtx, inp: { request: string; runs: { name: string; steps: string; due: string | null }[]; proposals: string[]; notes: string[]; clarifications: string[] }): Promise<ReceiptT | null> {
  const since = new Date(`${ictDate()}T00:00:00+07:00`);
  const ctx = await h.db((c) => businessContext(c, h.orgId, inp.request, since));
  const snap = await site(inp.request);
  const gen = await h.llm({
    tier: "strong", maxTokens: 2500, staticContext: MARKETING_EXPERT, instructions: RECEIPT_INSTRUCTIONS,
    data: { yeu_cau_ceo: inp.request, viec_da_giao: inp.runs, de_xuat_cho_duyet: inp.proposals, ghi_chu_he_thong: inp.notes, can_bo_sung: inp.clarifications, nang_luc: CAPABILITIES, ...ctx, hien_trang_website: snap },
    schema: Receipt, toolName: "ceo_receipt",
    mock: (): ReceiptT => ({ hieu_yeu_cau: `Anh cần: ${inp.request.slice(0, 120)}. Em sẽ báo kết quả kèm số liệu.`, nhan_dinh: ["Dữ liệu kênh còn ít, ưu tiên trang sản phẩm và bài kỹ thuật đúng ý định tìm kiếm."],
      phuong_an: inp.runs.map((r) => ({ viec: r.name, ai_lam: "Đội AI", han: r.due ?? "trong ngày", do_bang: "kết quả bàn giao", a01_tu_lam: true })), can_anh_quyet: [] }),
  }).catch(() => null);
  return gen && gen.mode !== "unavailable" ? gen.output : null;
}

/** W14:answer — câu trả lời chuyên gia khi việc CEO giao đã xong. */
export const a01Answer: Handler = async (h) => {
  const id = String(h.task.input_json.assignment_task_id ?? "");
  const f = await h.db((c) => assignmentFacts(c, id));
  if (!f) return out({ status: "failed", summary: "Không tìm thấy việc CEO giao" });
  if (f.done) return out({ status: "succeeded", summary: "Việc đã được báo cáo trước đó" });
  const since = new Date(`${ictDate(new Date(f.created_at))}T00:00:00+07:00`);
  const ctx = await h.db((c) => businessContext(c, h.orgId, f.request, since));
  const snap = await site(f.request);
  const link = `${appUrl()}/tasks/${id}`;
  const gen = await h.llm({
    tier: "strong", maxTokens: 3500, staticContext: MARKETING_EXPERT, instructions: ANSWER_INSTRUCTIONS,
    data: { cau_hoi_ceo: f.request, giao_luc: f.created_at, tinh_trang: f.state, bao_cao_so_lieu: f.text.slice(0, 9000), nang_luc: CAPABILITIES, ...ctx, hien_trang_website: snap },
    schema: Answer, toolName: "ceo_answer",
    quality: (o) => (o.ke_hoach.length < 2 ? ["Cần ít nhất 2 việc trong kế hoạch tiếp theo"] : []),
    mock: (): AnswerT => ({ tra_loi: `${f.state}. Em tóm tắt kết quả và việc tiếp theo bên dưới.`, nhan_dinh: ["Số liệu kênh còn ít; cần thêm thời gian để Google ghi nhận."], da_lam: ["Hoàn thành các bước đã giao."], chua_dat: [],
      ke_hoach: [{ viec: "Viết thêm bài kỹ thuật theo từ khóa Search Console", ai_lam: "A03/A04", han: "trong tuần", do_bang: "lượt hiển thị Google", a01_tu_lam: true }, { viec: "Hoàn thiện trang sản phẩm có datasheet", ai_lam: "Marketing", han: "trong tuần", do_bang: "số trang sản phẩm đủ thông tin", a01_tu_lam: false }], can_anh_quyet: [] }),
  });
  const tail = f.request.length > 60 ? f.request.slice(0, 59) + "…" : f.request;
  const title = `${f.lack ? "Chưa có kết quả" : "Kết quả"} việc anh giao: ${tail}`;
  if (gen.mode === "unavailable") {
    // AI not available → send the data report itself; CEO is never left without an answer.
    await h.db((c) => finishAssignment(c, h.orgId, id, title, `${f.text}\n\n(Ghi chú: A01 chưa viết được phần nhận định — ${gen.reason})`, true, f.lack ? "none" : undefined));
    return out({ status: "succeeded", summary: "Đã gửi báo cáo số liệu (AI không khả dụng)", warnings: [gen.reason] });
  }
  const outcome = outcomeOf(gen.output, f.lack);
  const text = renderAnswer(gen.output, link, outcome);
  await h.db(async (c) => {
    // Full data report kept on the task page (no extra email), then the expert answer goes to the CEO.
    await c.query("update kmc.ceo_assignments set reports = reports || $2::jsonb where task_id = $1",
      [id, JSON.stringify([{ kind: "data", at: new Date().toISOString(), title: "Số liệu chi tiết", text: f.text }])]);
    await finishAssignment(c, h.orgId, id, outcome === "none" ? `Chưa có kết quả việc anh giao: ${tail}` : outcome === "partial" ? `Mới xong một phần: ${tail}` : title, text, true, outcome);
  });
  return out({ status: "succeeded", summary: text.slice(0, 1500) });
};
