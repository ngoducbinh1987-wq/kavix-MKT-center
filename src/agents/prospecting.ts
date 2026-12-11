/* KMC V2.1 — W15:discover (A07): tự tìm 5–10 doanh nghiệp tiềm năng mới mỗi ngày bằng tìm kiếm web, không cần CEO đưa URL.
   Code chọn mục tiêu (tỉnh × nhóm khách đang ít hồ sơ nhất), AI tìm và trích hồ sơ CÔNG TY (không lấy thông tin cá nhân),
   code giữ lại chỉ doanh nghiệp có URL nguồn nằm trong kết quả tìm kiếm thật của lượt gọi đó, rồi nhập bằng đúng bộ
   chuẩn hóa – gộp trùng – chấm điểm của A07, gắn sản phẩm KAVIX phù hợp + phương án tiếp cận, giao Sales phụ trách tỉnh.
   KHÔNG liên hệ khách: cho phép liên hệ vẫn do CEO duyệt. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, type Handler } from "./ctx";
import { CATEGORIES, normalizeCompany, type RawCompany } from "@/core/dealer/normalize";
import { importCompanies, getScoreTargets } from "@/core/dealer/import";
import { productFit, companyNextAction } from "@/core/crm/score";
import { pickSalesOwner } from "@/core/leads";
import { hostOf, normUrl } from "@/core/expert";
import { findSharedCustomer, sharedCustomerSummary } from "@/core/customers";

export const DISCOVER_RULE_VERSION = "discover-v1-2026-12-07";
/** Nhóm khách mục tiêu V2.1: nhà phân phối, đại lý điện, nhà thầu PCCC, M&E, ELV/BMS. */
export const DISCOVER_CATEGORIES = ["npp_tinh", "dai_ly_vat_tu_dien", "nha_thau_pccc", "nha_thau_me", "nha_thau_bms", "dai_ly_pccc"] as const;
const QUERY_HINT: Record<string, string> = {
  npp_tinh: "nhà phân phối dây cáp điện, thiết bị điện cấp tỉnh",
  dai_ly_vat_tu_dien: "cửa hàng / đại lý vật tư thiết bị điện",
  nha_thau_pccc: "công ty thi công lắp đặt phòng cháy chữa cháy (PCCC)",
  nha_thau_me: "nhà thầu cơ điện M&E",
  nha_thau_bms: "nhà thầu hệ thống điện nhẹ ELV / BMS / camera / âm thanh thông báo",
  dai_ly_pccc: "đại lý thiết bị báo cháy, chữa cháy",
};
/** Trang không dùng làm nguồn hồ sơ: đối thủ, sàn, mạng xã hội, trang việc làm cá nhân. */
const BAD_HOST = /(cadivi|cadisun|lioa|goldcup|tranphu|thinhphat|taya|kavix|heizka|shopee|lazada|tiki|facebook|youtube|tiktok|zalo\.me|linkedin)/i;

const Company = z.object({
  legal_name: z.string().min(3).max(200),
  province: z.string().max(60),
  category: z.enum(Object.keys(CATEGORIES) as [string, ...string[]]),
  website: z.string().max(200).nullable().optional(),
  business_phone: z.string().max(30).nullable().optional().describe("SĐT công ty / tổng đài đăng công khai; KHÔNG lấy số di động cá nhân"),
  tax_code: z.string().max(20).nullable().optional(),
  address: z.string().max(300).nullable().optional(),
  evidence: z.string().max(400).describe("Điều doanh nghiệp làm/bán, chép ý từ nguồn (để chấm điểm)"),
  source_url: z.string().max(500),
  approach: z.string().max(300).describe("Phương án tiếp cận cụ thể: nói gì, sản phẩm nào, qua kênh công ty"),
});
const Out = z.object({
  companies: z.array(Company).max(15),
  search_results: z.array(z.object({ url: z.string(), title: z.string() })).optional().describe("Hệ thống tự điền, để trống"),
});
export type DiscoverOutput = z.infer<typeof Out>;

/** Chọn (tỉnh, nhóm) đang có ít hồ sơ nhất trong 5 tỉnh mục tiêu; hòa thì luân phiên theo ngày. */
export async function pickTarget(c: PoolClient, day: string, only: readonly string[] = DISCOVER_CATEGORIES): Promise<{ province: string; category: string; existing: string[]; reason?: string }> {
  const t = await getScoreTargets(c);
  const provinces = t.primary.length ? t.primary : ["Hà Nội"];
  const existingIn = async (p: string) => (await c.query(`select legal_name from kmc.companies where province = $1 and status not in ('merged','rejected') order by created_at desc limit 40`, [p])).rows.map((r) => r.legal_name as string);
  // V2.2: 1) gợi ý thị trường của A02 (dự án/gói thầu có nguồn) được ưu tiên trước.
  const hints = ((await c.query("select value from kmc.org_settings where key = 'discover_hints' for update")).rows[0]?.value ?? []) as { province: string; category: string; why: string }[];
  const hi = hints.findIndex((x) => provinces.includes(x.province) && only.includes(x.category));
  if (hi >= 0) {
    const h = hints[hi];
    await c.query("update kmc.org_settings set value = $1, updated_at = now() where key = 'discover_hints'", [JSON.stringify(hints.filter((_, i) => i !== hi))]);
    return { province: h.province, category: h.category, existing: await existingIn(h.province), reason: `Theo gợi ý thị trường của A02: ${h.why}` };
  }
  // 2) A01 điều chỉnh theo KPI: nhóm có tỉ lệ hồ sơ đạt (giữ/tìm) < 30% trong 30 ngày (≥ 2 lượt) bị giảm ưu tiên.
  const yieldRows = (await c.query(`select t.input_json->>'category' k, count(*)::int runs, sum((a.body->>'kept')::int)::int kept, sum((a.body->>'found')::int)::int found
                                      from kmc.tasks t join kmc.artifacts a on a.task_id = t.id and a.kind = 'prospect_discovery'
                                     where t.workflow_id = 'W15' and t.created_at > now() - interval '30 days' group by 1`)).rows as { k: string; runs: number; kept: number; found: number }[];
  const weak = new Set(yieldRows.filter((y) => y.runs >= 2 && y.found > 0 && y.kept / y.found < 0.3).map((y) => y.k));
  const counts = (await c.query(`select province, category, count(*)::int n from kmc.companies where status not in ('merged','rejected') group by 1,2`)).rows as { province: string; category: string; n: number }[];
  const used = (await c.query(`select input_json->>'province' p, input_json->>'category' k from kmc.tasks where workflow_id = 'W15' and created_at > now() - interval '7 days'`)).rows as { p: string; k: string }[];
  const seed = Number(day.replace(/-/g, "")) % 97;
  let best: { province: string; category: string; score: number } | null = null;
  provinces.forEach((p, i) => only.forEach((k, j) => {
    const have = counts.find((x) => x.province === p && x.category === k)?.n ?? 0;
    const recent = used.filter((u) => u.p === p && u.k === k).length;
    const score = have + recent * 5 + (weak.has(k) ? 15 : 0) + ((i * 7 + j * 3 + seed) % 11) / 100;   // ít hồ sơ + chưa tìm gần đây; nhóm tỉ lệ đạt thấp xếp sau
    if (!best || score < best.score) best = { province: p, category: k, score };
  }));
  const b = best as unknown as { province: string; category: string };
  return { province: b.province, category: b.category, existing: await existingIn(b.province), reason: weak.size ? `Giảm ưu tiên nhóm tỉ lệ đạt thấp: ${[...weak].join(", ")}` : undefined };
}

/** Mã số thuế VN: 10 số hoặc 10 số + "-" + 3 số; không được là đuôi số điện thoại (lần chạy thật 07/12: AI lấy SĐT 024 3995 5256 làm MST). */
export function validTaxCode(t: string | null | undefined, phone: string | null | undefined): string | null {
  const v = (t ?? "").replace(/\s/g, "");
  if (!/^\d{10}(-\d{3})?$/.test(v)) return null;
  const pd = (phone ?? "").replace(/\D/g, "");
  if (pd && (pd.endsWith(v.slice(0, 10)) || pd.endsWith(v.slice(1, 10)))) return null;
  return v;
}
/** Nhà sản xuất dây cáp = đối thủ, không phải khách/đại lý (lần chạy thật 07/12: Lucky Sun, Chung Anh Phát lọt vào). */
export function looksLikeCableMaker(name: string, evidence: string): boolean {
  return /(sản xuất|nhà máy|manufactur)/i.test(evidence) && /(dây|cáp|cable|wire)/i.test(`${name} ${evidence}`)
    && !/(phân phối|đại lý|thương mại|thi công|lắp đặt|nhà thầu)/i.test(evidence.split(/[.;]/)[0] ?? "");
}
const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
/** Tên doanh nghiệp có xuất hiện ở trang nguồn (tiêu đề hoặc đường link) không — không khớp thì phải xác minh tay. */
export function nameMatchesSource(name: string, title: string, url: string): boolean {
  const n = normalizeCompany({ legal_name: name, source_url: url }).normalized_name.split(" ").filter((w) => w.length >= 3);
  if (!n.length) return false;
  const hay = fold(`${title} ${decodeURIComponent(url)}`).replace(/[^a-z0-9]+/g, " ");
  const hit = n.filter((w) => hay.includes(w)).length;
  return hit / n.length >= 0.5;
}

/** Chỉ giữ doanh nghiệp có URL nguồn nằm trong kết quả tìm kiếm thật, không phải trang bị loại, có đủ tên + tỉnh; bỏ trùng trong lô. */
export type DiscoveredRow = RawCompany & { approach: string; flags: string[] };
export function keepVerifiable(o: DiscoverOutput, province: string): { rows: DiscoveredRow[]; dropped: { name: string; why: string }[] } {
  const real = new Set((o.search_results ?? []).map((s) => normUrl(s.url)));
  const titles = new Map((o.search_results ?? []).map((s) => [normUrl(s.url), s.title]));
  const rows: DiscoveredRow[] = [];
  const dropped: { name: string; why: string }[] = [];
  const seen = new Set<string>();
  for (const x of o.companies) {
    const u = normUrl(x.source_url);
    if (!real.has(u)) { dropped.push({ name: x.legal_name, why: "URL nguồn không có trong kết quả tìm kiếm" }); continue; }
    if (BAD_HOST.test(hostOf(x.source_url))) { dropped.push({ name: x.legal_name, why: "Nguồn không dùng được (đối thủ/sàn/mạng xã hội)" }); continue; }
    const key = normalizeCompany({ legal_name: x.legal_name, source_url: x.source_url }).normalized_name;
    if (seen.has(key)) { dropped.push({ name: x.legal_name, why: "Trùng trong lô" }); continue; }
    seen.add(key);
    if (looksLikeCableMaker(x.legal_name, x.evidence)) { dropped.push({ name: x.legal_name, why: "Nhà sản xuất dây cáp (đối thủ), không phải khách" }); continue; }
    if (/^0?(3|5|7|8|9)\d{8}$/.test((x.business_phone ?? "").replace(/\D/g, "").replace(/^84/, "0"))) x.business_phone = null; // số di động: có thể là số cá nhân → không lưu
    const flags: string[] = [];
    const tax = validTaxCode(x.tax_code, x.business_phone);
    if (x.tax_code && !tax) flags.push("Mã số thuế không hợp lệ (bỏ)");
    if (!nameMatchesSource(x.legal_name, titles.get(u) ?? "", x.source_url)) flags.push("Tên không thấy trên trang nguồn");
    if (/(blog|bai-viet|top-|danh-sach)/i.test(x.source_url)) flags.push("Nguồn là bài tổng hợp");
    rows.push({ legal_name: x.legal_name, province: x.province || province, category: x.category, website: x.website ?? null, business_phone: x.business_phone ?? null,
      tax_code: tax, address: x.address ?? null, description: x.evidence, source_url: x.source_url, source_name: hostOf(x.source_url), approach: x.approach, flags });
  }
  return { rows, dropped };
}

/** Nhập doanh nghiệp đã kiểm chứng nguồn: gộp trùng + chấm điểm (A07), gắn sản phẩm phù hợp, phương án tiếp cận, Sales phụ trách tỉnh.
 *  "Cơ hội đủ điều kiện chuyển Sales" = hạng A/B, đủ thông tin, đã có Sales phụ trách. Không liên hệ khách. */
export async function ingestDiscovered(c: PoolClient, orgId: string, rows: (RawCompany & { approach: string; flags?: string[] })[]) {
  const stats = await importCompanies(c, orgId, rows, "agent:A07");
  let toSales = 0;
  let known = 0;
  for (const id of stats.company_ids) {
    const co = (await c.query("select * from kmc.companies where id = $1", [id])).rows[0];
    if (!co) continue;
    const row = rows.find((r) => normalizeCompany(r).normalized_name === co.normalized_name);
    // Cờ kiểm chứng (tên không khớp nguồn, MST sai, nguồn tổng hợp) → bắt buộc xác minh tay trước khi chuyển Sales.
    if (row?.flags?.length && !co.verified_at) {
      await c.query(`update kmc.companies set needs_verification = true,
                       score_breakdown = jsonb_set(score_breakdown, '{flags}', (select to_jsonb(array(select distinct x from unnest(coalesce(array(select jsonb_array_elements_text(score_breakdown->'flags')), '{}') || $2::text[]) x)))) where id = $1`, [id, row.flags]);
      co.needs_verification = true;
    }
    const fit = productFit(co.category, `${co.legal_name} ${co.description ?? ""}`);
    const na = companyNextAction({ tier: co.tier, needs_verification: co.needs_verification, outreach_approved: co.outreach_approved, has_lead: false }, fit);
    const owner = co.owner_user_id ? { userId: co.owner_user_id as string, reason: co.owner_reason as string } : await pickSalesOwner(c, co.province, co.category);
    // Một bộ data (0035): doanh nghiệp đã có trong data chung (data Heizka, lead cũ) hoặc đã mua Heizka → ghi rõ để Sales không tiếp cận như khách mới.
    const shared = await findSharedCustomer(c, { phone: co.business_phone, taxCode: co.tax_code });
    const approach = [shared ? sharedCustomerSummary(shared) : null, row?.flags?.length ? `Cần xác minh: ${row.flags.join("; ")}` : null, row?.approach ? `Đề xuất tiếp cận (A07): ${row.approach}` : null].filter(Boolean).join(" — ") || null;
    if (shared) known++;
    await c.query(`update kmc.companies set product_fit = $2, next_action = $3, next_action_at = now() + make_interval(hours => $4),
                          owner_user_id = coalesce(owner_user_id, $5), owner_reason = coalesce(owner_reason, $6) where id = $1`,
      [id, fit, [na?.action, approach].filter(Boolean).join(" — ") || null, na?.dueHours ?? 72, owner.userId, owner.reason]);
    if (["A", "B"].includes(co.tier) && !co.needs_verification && owner.userId) toSales++;
  }
  return { stats, toSales, known };
}

export const a07Discover: Handler = async (h) => {
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const tgt = await h.db(async (c) => {
    const p = h.task.input_json as { province?: string; category?: string } | null;
    if (p?.province && p?.category) return { province: p.province, category: p.category, existing: (await pickTarget(c, day)).existing };
    return pickTarget(c, day);
  });
  await h.db((c) => c.query("update kmc.tasks set input_json = coalesce(input_json,'{}'::jsonb) || $2 where id = $1", [h.task.id, JSON.stringify({ province: tgt.province, category: tgt.category })]));
  const gen = await h.llm<DiscoverOutput>({
    webSearch: 4, tier: "cheap", timeoutMs: 120_000, maxTokens: 7000, // đo 08/12 (AI thật): 10 hồ sơ ra 4.997 token; trần 4.000 bị cắt cụt, phải trả tiền gọi lại. Chỉ trả theo token thật
    instructions: `Bạn là nhân viên phát triển thị trường của KAVIX (dây cáp điện, cáp tín hiệu chống cháy F120, cáp điều khiển chống nhiễu).
Tìm 6–10 DOANH NGHIỆP thật thuộc nhóm "${CATEGORIES[tgt.category as keyof typeof CATEGORIES]}" (${QUERY_HINT[tgt.category] ?? ""}) tại ${tgt.province}.
Tìm bằng tiếng Việt, tối đa 4 lượt, dùng danh bạ doanh nghiệp, trang vàng, trang web công ty, thông tin đấu thầu/dự án công khai.
Quy tắc:
- Chỉ ghi doanh nghiệp xuất hiện trong kết quả tìm kiếm; source_url chép đúng đường link đã thấy. Không bịa tên, mã số thuế, địa chỉ, số điện thoại.
- Chỉ lấy thông tin CÔNG TY (tên, mã số thuế, địa chỉ, tổng đài, website). Không ghi tên hay số di động của cá nhân.
- Bỏ qua doanh nghiệp đã có trong danh sách "đã có" (cùng tên).
- evidence: doanh nghiệp làm/bán gì (để biết có dùng cáp không).
- approach: phương án tiếp cận cụ thể cho doanh nghiệp đó (sản phẩm KAVIX phù hợp, lý do, nội dung giới thiệu) — chỉ là đề xuất, không liên hệ.
Giữa các lượt tìm không viết bình luận.`,
    data: { province: tgt.province, category: tgt.category, existing: tgt.existing },
    schema: Out, toolName: "prospect_discover",
    mock: () => ({ companies: [], search_results: [] }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa tìm được hôm nay (${gen.reason}).`, warnings: [gen.reason] });
  if (gen.mode === "mock") return out({ status: "succeeded", summary: "Chế độ mô phỏng: không nhập doanh nghiệp nào (không dùng làm bằng chứng)." });
  const { rows, dropped } = keepVerifiable(gen.output, tgt.province);
  const res = await h.db((c) => ingestDiscovered(c, h.orgId, rows));
  const s = res.stats;
  const aid = await h.db((c) => saveArtifact(c, h, "prospect_discovery", `Tìm doanh nghiệp: ${CATEGORIES[tgt.category as keyof typeof CATEGORIES]} — ${tgt.province}`,
    { rule_version: DISCOVER_RULE_VERSION, target: { province: tgt.province, category: tgt.category }, found: gen.output.companies.length, kept: rows.length, dropped, import: s, to_sales: res.toSales }));
  const created = s.created;
  return out({
    status: "succeeded",
    summary: `${"reason" in tgt && tgt.reason ? `[${tgt.reason}] ` : ""}${CATEGORIES[tgt.category as keyof typeof CATEGORIES]} tại ${tgt.province}: tìm ${gen.output.companies.length}, có nguồn kiểm chứng ${rows.length}, mới ${created}, gộp trùng ${s.merged_exact}, chờ xét trùng ${s.sent_to_review}, đã có trong data chung ${res.known}; ${res.toSales} cơ hội đủ điều kiện đã giao Sales (chưa liên hệ — chờ CEO duyệt).`,
    warnings: dropped.slice(0, 5).map((d) => `${d.name}: ${d.why}`),
    artifacts: [{ kind: "prospect_discovery", title: tgt.province, ref: aid }],
  });
};
