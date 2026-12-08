/* KMC V2.3 — W21:verify (A07): xác minh doanh nghiệp bằng đối chiếu trang tra cứu đăng ký doanh nghiệp.
   CEO V2.3: "Không tính hồ sơ có mã số thuế đúng định dạng là doanh nghiệp đã được xác minh nếu chưa đối chiếu nguồn đáng tin cậy."
   AI chỉ làm một việc: tìm trang tra cứu của từng doanh nghiệp. CODE quyết định xác minh:
     - URL nằm trong kết quả tìm kiếm thật của lượt gọi đó, thuộc danh sách trang tra cứu đăng ký (REGISTRY_HOSTS);
     - tiêu đề trang (do công cụ tìm kiếm trả, không phải do AI viết) chứa MST 10 số;
     - tên trong tiêu đề khớp tên hồ sơ (độ giống ≥ 0,6 sau khi bỏ "công ty, TNHH, cổ phần…");
     - nếu hồ sơ đã có MST thì phải trùng; tiêu đề có "ngừng hoạt động / giải thể" → không xác minh, gắn cờ.
   Không đạt → ghi lần thử, tối đa 3 lần, sau đó để người xác minh. Không liên hệ ai. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, type Handler } from "./ctx";
import { normalizeName, nameSimilarity } from "@/core/dealer/normalize";
import { hostOf, normUrl } from "@/core/expert";

export const VERIFY_RULE_VERSION = "verify-v1-2026-12-07";
/** Trang tra cứu thông tin đăng ký doanh nghiệp (dữ liệu từ Cổng thông tin quốc gia về đăng ký doanh nghiệp / Tổng cục Thuế). */
export const REGISTRY_HOSTS = ["dangkykinhdoanh.gov.vn", "tracuunnt.gdt.gov.vn", "masothue.com", "hosocongty.vn", "thongtindoanhnghiep.co", "infodoanhnghiep.com", "doanhnghiep.biz", "trangthongtin.vn", "hsctvn.com", "thuvienphapluat.vn"];
export const MAX_ATTEMPTS = 3;
export const BATCH = 5;

const Found = z.object({
  company_id: z.string().max(40),
  registry_url: z.string().max(500).nullable().describe("Link trang tra cứu đăng ký của ĐÚNG doanh nghiệp này, chép đúng link trong kết quả tìm kiếm; không thấy thì null"),
  note: z.string().max(200).nullable().optional(),
});
const Out = z.object({ results: z.array(Found).max(BATCH), search_results: z.array(z.object({ url: z.string(), title: z.string() })).optional().describe("Hệ thống tự điền, để trống") });
export type VerifyOutput = z.infer<typeof Out>;

export interface Candidate { id: string; legal_name: string; province: string | null; tax_code: string | null; address: string | null }
export interface Decision { company_id: string; verified: boolean; tax_code: string | null; registry_url: string | null; title: string | null; reason: string; flag?: string }

const isRegistry = (u: string) => { const h = hostOf(u); return REGISTRY_HOSTS.some((r) => h === r || h.endsWith("." + r)); };

/** Quyết định xác minh — thuần code, kiểm thử được. */
export function decide(cands: Candidate[], o: VerifyOutput): Decision[] {
  const titles = new Map((o.search_results ?? []).map((s) => [normUrl(s.url), s.title]));
  return cands.map((co) => {
    const r = o.results.find((x) => x.company_id === co.id);
    const base = { company_id: co.id, verified: false, tax_code: null, registry_url: r?.registry_url ?? null, title: null };
    if (!r?.registry_url) return { ...base, reason: "Không tìm thấy trang tra cứu đăng ký" };
    const u = normUrl(r.registry_url);
    const title = titles.get(u);
    if (title === undefined) return { ...base, reason: "Link không có trong kết quả tìm kiếm thật" };
    if (!isRegistry(r.registry_url)) return { ...base, title, reason: `Không phải trang tra cứu đăng ký (${hostOf(r.registry_url)})` };
    const mst = /(?<!\d)(\d{10}(?:-\d{3})?)(?!\d)/.exec(title)?.[1] ?? null;
    if (!mst) return { ...base, title, reason: "Tiêu đề trang không có mã số thuế" };
    if (co.tax_code && co.tax_code.replace(/\s/g, "") !== mst) return { ...base, title, reason: `MST trên trang (${mst}) khác hồ sơ (${co.tax_code})`, flag: "MST không khớp trang đăng ký" };
    const regName = title.replace(mst, " ").replace(/[-|–:·]/g, " ");
    const sim = nameSimilarity(normalizeName(co.legal_name), normalizeName(regName));
    const inTitle = normalizeName(regName).includes(normalizeName(co.legal_name)) && normalizeName(co.legal_name).length >= 4;
    if (sim < 0.6 && !inTitle) return { ...base, title, reason: `Tên trên trang không khớp (độ giống ${sim.toFixed(2)})` };
    if (/(ngừng hoạt động|ngung hoat dong|giải thể|giai the|đã đóng mã số thuế|dong ma so thue)/i.test(title))
      return { ...base, title, tax_code: mst, reason: "Doanh nghiệp ngừng hoạt động/giải thể", flag: "Ngừng hoạt động theo trang đăng ký" };
    return { company_id: co.id, verified: true, tax_code: mst, registry_url: r.registry_url, title, reason: `Khớp MST ${mst} và tên (độ giống ${sim.toFixed(2)}) trên ${hostOf(r.registry_url)}` };
  });
}

export async function pickCandidates(c: PoolClient, limit = BATCH): Promise<Candidate[]> {
  return (await c.query(
    `select id, legal_name, province, tax_code, address from kmc.companies
      where verified_at is null and status not in ('rejected','merged') and verify_attempts < $2
        and (verify_last_at is null or verify_last_at < now() - interval '3 days')
      order by (tier = 'A') desc, (tier = 'B') desc, fit_score desc nulls last, created_at limit $1`, [limit, MAX_ATTEMPTS])).rows;
}

export async function applyDecisions(c: PoolClient, orgId: string, ds: Decision[], method: "registry_web" | "registry_api" = "registry_web"): Promise<{ verified: number; flagged: number; failed: number }> {
  let verified = 0, flagged = 0, failed = 0;
  for (const d of ds) {
    if (d.verified) {
      const r = await c.query(
        `update kmc.companies set verified_at = now(), verify_method = $3, status = case when status in ('new','in_review') then 'verified' else status end,
                tax_code = coalesce(tax_code, $2), needs_verification = false, verify_attempts = verify_attempts + 1, verify_last_at = now(),
                score_breakdown = score_breakdown - 'flags'
          where id = $1 and verified_at is null`, [d.company_id, d.tax_code, method]);
      if (r.rowCount) {
        verified++;
        await c.query("update kmc.market_signals set status = 'done', outcome = 'Doanh nghiệp đã xác minh đăng ký', updated_at = now() where linked_type = 'company' and linked_id = $1 and status in ('new','in_progress')", [d.company_id]);
        await c.query(`insert into kmc.company_evidence (org_id, company_id, source_url, source_name, captured_at, fact, created_by) values ($1,$2,$3,$4,now(),$5,'agent:A07')`,
          [orgId, d.company_id, d.registry_url, hostOf(d.registry_url ?? ""), `Xác minh đăng ký: ${d.title} — ${d.reason}`]);
      }
    } else {
      await c.query(
        `update kmc.companies set verify_attempts = verify_attempts + 1, verify_last_at = now(),
                needs_verification = needs_verification or $2::text is not null,
                score_breakdown = case when $2::text is null then score_breakdown
                                       else jsonb_set(score_breakdown, '{flags}', coalesce(score_breakdown->'flags','[]'::jsonb) || to_jsonb($2::text)) end
          where id = $1`, [d.company_id, d.flag ?? null]);
      if (d.flag) flagged++; else failed++;
    }
  }
  return { verified, flagged, failed };
}

export const a07Verify: Handler = async (h) => {
  const cands = await h.db((c) => pickCandidates(c));
  if (!cands.length) return out({ status: "succeeded", summary: "Không còn hồ sơ chờ xác minh (0 lần gọi AI)." });
  const gen = await h.llm<VerifyOutput>({
    webSearch: Math.min(cands.length, BATCH), tier: "cheap", maxTokens: 3000, timeoutMs: 120_000, // đo thật 08/12: 1.176–1.664 token, trần 1.500 sát mép
    instructions: `Với từng doanh nghiệp trong danh sách, tìm trang tra cứu thông tin đăng ký doanh nghiệp của ĐÚNG doanh nghiệp đó (ưu tiên dangkykinhdoanh.gov.vn, masothue.com, hosocongty.vn, thongtindoanhnghiep.co, infodoanhnghiep.com).
Mỗi doanh nghiệp tìm 1 lượt: "<tên doanh nghiệp> <tỉnh> mã số thuế" (có MST thì tìm theo MST).
Chỉ trả registry_url là link có trong kết quả tìm kiếm; không chắc đúng doanh nghiệp thì để null. Không viết bình luận giữa các lượt.`,
    data: { companies: cands.map((x) => ({ company_id: x.id, name: x.legal_name, province: x.province, tax_code: x.tax_code })) },
    schema: Out, toolName: "registry_lookup",
    mock: () => ({ results: [], search_results: [] }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa tra cứu được (${gen.reason})`, warnings: [gen.reason] });
  if (gen.mode === "mock") return out({ status: "blocked", summary: "Chế độ mô phỏng — không xác minh doanh nghiệp nào" });
  const ds = decide(cands, gen.output);
  const res = await h.db((c) => applyDecisions(c, h.orgId, ds));
  const aid = await h.db((c) => saveArtifact(c, h, "company_verification", `Xác minh ${cands.length} doanh nghiệp`, { rule_version: VERIFY_RULE_VERSION, decisions: ds }));
  return out({ status: "succeeded",
    summary: `Xác minh qua trang đăng ký: ${res.verified}/${cands.length} đạt; ${res.flagged} gắn cờ (MST lệch/ngừng hoạt động); ${res.failed} chưa tìm thấy (thử lại sau 3 ngày, tối đa ${MAX_ATTEMPTS} lần).`,
    warnings: ds.filter((d) => !d.verified).slice(0, 5).map((d) => `${cands.find((x) => x.id === d.company_id)?.legal_name}: ${d.reason}`),
    artifacts: [{ kind: "company_verification", title: "Xác minh đăng ký", ref: aid }] });
};
