/* KMC V2.1 — A09 phương án tư vấn cho lead mới (W17) và A06 tái sử dụng bài đã đăng cho nhiều kênh (W18).
   Cả hai CHỈ soạn nháp: không gửi khách, không đăng mạng xã hội. Thông số trong nháp phải có trong claim/bài gốc (kiểm bằng code).
   Kênh chưa kết nối: nháp vẫn được chuẩn bị, ghi rõ điều kiện còn thiếu; không giả lập kết quả đăng. */
import { z } from "zod";
import { out, saveArtifact, type Handler } from "./ctx";
import { numbersNotInFacts } from "./technical";

const Plan = z.object({
  need: z.string().max(400).describe("Nhu cầu khách theo dữ kiện lead, không suy đoán"),
  products: z.array(z.object({ name: z.string().max(80), why: z.string().max(240), claim_codes: z.array(z.string()).max(4) })).max(3),
  questions: z.array(z.string().max(160)).min(2).max(6).describe("Câu Sales cần hỏi để báo giá đúng"),
  documents: z.array(z.string().max(120)).max(5).describe("Tài liệu nên gửi (chỉ tài liệu có trong danh sách)"),
  reply_draft: z.string().max(1200).describe("Tin nhắn/email nháp cho Sales gửi (Sales tự gửi)"),
  next_step: z.string().max(200),
});

export const a09ConsultPlan: Handler = async (h) => {
  const leadId = String(h.task.input_json?.lead_id ?? "");
  const prep = await h.db(async (c) => ({
    lead: (await c.query(`select l.id, l.need, l.product_interest, l.province, l.lead_type, l.stage, l.product_fit, co.legal_name company, co.category
                            from kmc.leads l left join kmc.companies co on co.id = l.company_id where l.id = $1`, [leadId])).rows[0],
    claims: (await c.query("select code, statement from kmc.claims where status = 'approved' and (valid_until is null or valid_until >= current_date)")).rows as { code: string; statement: string }[],
    docs: (await c.query(`select title from kmc.knowledge_docs where status = 'approved' and doc_type in ('catalogue','datasheet','brand_guideline','sales_policy','dealer_policy','faq') order by created_at desc limit 12`)).rows.map((r) => r.title as string),
  }));
  if (!prep.lead) return out({ status: "blocked", summary: "Không tìm thấy lead", missing_inputs: ["lead_id"] });
  const l = prep.lead;
  const gen = await h.llm<z.infer<typeof Plan>>({
    tier: "cheap", maxTokens: 1800,
    instructions: `Bạn là kỹ sư bán hàng KAVIX (dây cáp điện, cáp tín hiệu chống cháy F120, cáp điều khiển chống nhiễu). Lập phương án tư vấn cho lead dưới đây để Sales gọi/nhắn.
- Chỉ nêu thông số, kết quả thử nghiệm có trong approved_claims (ghi claim_codes). Không hứa giá, giao hàng, bảo hành.
- documents: chỉ chọn trong available_documents.
- reply_draft: ngắn, lịch sự, xưng "KAVIX", hỏi thêm thông tin cần để báo giá. Đây là NHÁP cho Sales, không tự gửi.`,
    data: { lead: { need: l.need, product_interest: l.product_interest, province: l.province, type: l.lead_type, company: l.company, category: l.category, product_fit: l.product_fit },
      approved_claims: prep.claims, available_documents: prep.docs },
    schema: Plan, toolName: "consult_plan", mock: () => ({ need: "(mô phỏng)", products: [], questions: ["Khối lượng?", "Thời gian cần hàng?"], documents: [], reply_draft: "(mô phỏng)", next_step: "Gọi khách" }),
  });
  if (gen.mode === "unavailable") return out({ status: "succeeded", summary: `Chưa lập được phương án (${gen.reason})`, warnings: [gen.reason] });
  const p = gen.output;
  const codes = new Set(prep.claims.map((c) => c.code));
  const facts = prep.claims.map((c) => c.statement).join("\n") + " " + (l.need ?? "");
  const badNums = numbersNotInFacts(`${p.reply_draft} ${p.products.map((x) => x.why).join(" ")}`, facts);
  const cleaned = { ...p, products: p.products.map((x) => ({ ...x, claim_codes: x.claim_codes.filter((k) => codes.has(k)) })), documents: p.documents.filter((d) => prep.docs.includes(d)) };
  const warnings = badNums.length ? [`Nháp có số không nằm trong claim đã duyệt: ${badNums.join(", ")} — Sales sửa trước khi gửi`] : [];
  const aid = await h.db(async (c) => {
    const id = await saveArtifact(c, h, "consult_plan", `Phương án tư vấn lead ${leadId.slice(0, 8)}`, { ...cleaned, warnings, lead_id: leadId });
    await c.query(`update kmc.leads set next_action = $2, next_action_at = coalesce(next_action_at, now() + interval '4 hours') where id = $1`,
      [leadId, `Gọi theo phương án tư vấn A09: ${cleaned.next_step}`.slice(0, 300)]);
    return id;
  });
  return out({ status: "succeeded", summary: `Phương án tư vấn: ${cleaned.products.map((x) => x.name).join(", ") || "chưa xác định sản phẩm"}; ${cleaned.questions.length} câu hỏi; nháp tin nhắn cho Sales (chưa gửi).`,
    warnings, artifacts: [{ kind: "consult_plan", title: leadId.slice(0, 8), ref: aid }] });
};

const Social = z.object({
  facebook: z.string().max(1500), zalo: z.string().max(800),
  short_video_script: z.string().max(1500).describe("Kịch bản video ngắn 45–60 giây cho TikTok/YouTube Shorts: cảnh, lời thoại, chữ trên màn hình"),
  infographic: z.object({ title: z.string().max(120), points: z.array(z.string().max(140)).min(3).max(6) }),
});
const CHANNEL_NEED: Record<string, string> = {
  facebook: "Token Fanpage KAVIX (quyền đăng bài)", zalo: "Zalo OA + quyền gửi tin", tiktok: "Tài khoản TikTok doanh nghiệp + quyền đăng", youtube: "Kênh YouTube + quyền tải video",
};

export const a06Repurpose: Handler = async (h) => {
  const itemId = String(h.task.input_json?.content_item_id ?? "");
  const src = await h.db(async (c) => ({
    v: (await c.query(`select ci.title item_title, v.title, v.body, (select url from kmc.publications p where p.content_item_id = ci.id and p.environment = 'production' and p.status = 'published' order by published_at desc limit 1) url
                         from kmc.content_items ci join kmc.content_versions v on v.content_item_id = ci.id where ci.id = $1 order by v.version desc limit 1`, [itemId])).rows[0],
    integ: (await c.query("select provider, mode, health from kmc.integrations where provider in ('facebook','zalo','tiktok','youtube')")).rows as { provider: string; mode: string; health: string }[],
  }));
  if (!src.v) return out({ status: "blocked", summary: "Không tìm thấy bài gốc", missing_inputs: ["content_item_id"] });
  const gen = await h.llm<z.infer<typeof Social>>({
    tier: "cheap", maxTokens: 2500,
    instructions: `Chuyển bài kỹ thuật KAVIX đã đăng thành nội dung cho mạng xã hội, giữ đúng nội dung bài gốc (không thêm thông số, tiêu chuẩn, lời hứa nào không có trong bài).
Giọng chuyên nghiệp, dễ hiểu cho nhà thầu/đại lý. Mỗi bản kết thúc bằng lời mời xem bài đầy đủ tại link bài gốc. Không dùng từ tuyệt đối (tốt nhất, số 1).`,
    data: { title: src.v.title, url: src.v.url, article: String(src.v.body).slice(0, 9000) },
    schema: Social, toolName: "social_repurpose", mock: () => ({ facebook: "(mô phỏng)", zalo: "(mô phỏng)", short_video_script: "(mô phỏng)", infographic: { title: "(mô phỏng)", points: ["a", "b", "c"] } }),
  });
  if (gen.mode === "unavailable") return out({ status: "succeeded", summary: `Chưa soạn được (${gen.reason})`, warnings: [gen.reason] });
  const s = gen.output;
  const bad = numbersNotInFacts(`${s.facebook} ${s.zalo} ${s.short_video_script} ${s.infographic.points.join(" ")}`, `${src.v.title} ${src.v.body} ${src.v.url ?? ""}`);
  const drafts: [string, string, string][] = [["facebook", "Bài Facebook", s.facebook], ["zalo", "Tin Zalo OA", s.zalo],
    ["tiktok", "Kịch bản video ngắn (TikTok)", s.short_video_script], ["youtube", "Kịch bản YouTube Shorts", s.short_video_script]];
  const ready = (p: string) => src.integ.some((i) => i.provider === p && i.mode !== "disabled" && i.health === "ok");
  await h.db(async (c) => {
    for (const [channel, label, body] of drafts) {
      await c.query(`insert into kmc.content_items (org_id, title, content_type, keyword, channel, status, created_by, task_id) values ($1,$2,'social_post',(select keyword from kmc.content_items where id = $3::uuid),$4,$5,$6,$7)`,
        [h.orgId, `${label}: ${src.v.title}`.slice(0, 200), String(itemId), channel, bad.length ? "blocked" : "draft", "agent:A06", h.task.id]);
      const ci = (await c.query("select id from kmc.content_items where task_id = $1 and channel = $2 order by created_at desc limit 1", [h.task.id, channel])).rows[0].id;
      await c.query("insert into kmc.content_versions (org_id, content_item_id, version, title, body, created_by) values ($1,$2,1,$3,$4,'agent:A06')", [h.orgId, ci, label, body]);
    }
  });
  const aid = await h.db((c) => saveArtifact(c, h, "social_pack", `Nội dung đa kênh: ${src.v.title}`, { ...s, source_url: src.v.url, numbers_not_in_article: bad,
    channels: Object.fromEntries(Object.keys(CHANNEL_NEED).map((p) => [p, ready(p) ? "đã kết nối — chờ duyệt đăng" : `chưa kết nối — cần: ${CHANNEL_NEED[p]}`])) }));
  const missing = Object.keys(CHANNEL_NEED).filter((p) => !ready(p));
  return out({ status: "succeeded",
    summary: `Đã soạn 4 nháp (Facebook, Zalo, video ngắn, infographic) từ bài "${src.v.title}". ${missing.length ? `Chưa đăng được: ${missing.map((p) => `${p} (cần ${CHANNEL_NEED[p]})`).join("; ")}.` : "Kênh đã kết nối — chờ duyệt đăng."}`,
    warnings: bad.length ? [`Nháp có số không có trong bài gốc: ${bad.join(", ")} — đã khóa, cần sửa`] : [], artifacts: [{ kind: "social_pack", title: src.v.title, ref: aid }] });
};
