/* KMC V2.2 — W19:scan (A02): tự tìm thông tin thị trường mới bằng tìm web, không cần CEO đưa URL.
   Code chọn chủ đề (dự án/đấu thầu theo tỉnh, khu công nghiệp, đối thủ, quy chuẩn) luân phiên; AI tìm và tóm tắt; code chỉ giữ mục
   có URL nằm trong kết quả tìm kiếm thật. Kết quả: ghi chú thị trường/đối thủ ở trạng thái CHƯA XÁC MINH (chờ duyệt), gợi ý cho A07
   (tỉnh × nhóm khách cần tìm) và cho A03 (từ khóa). Không liên hệ ai, không đăng gì. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, type Handler } from "./ctx";
import { getScoreTargets } from "@/core/dealer/import";
import { CATEGORIES } from "@/core/dealer/normalize";
import { hostOf, normUrl } from "@/core/expert";
import { sha256 } from "@/lib/util";

export const SCAN_RULE_VERSION = "scan-v1-2026-12-07";
const TOPICS = [
  (p: string) => ({ key: `du_an:${p}`, q: `Dự án nhà xưởng, khu công nghiệp, tòa nhà mới đang xây dựng hoặc mời thầu tại ${p} (cần hệ thống điện, PCCC, ELV) trong 3 tháng gần đây` }),
  (p: string) => ({ key: `dau_thau:${p}`, q: `Gói thầu hệ thống báo cháy, PCCC, điện nhẹ, cơ điện tại ${p} mới đăng (muasamcong, báo địa phương)` }),
  (_p: string) => ({ key: "doi_thu", q: "Tin mới về hãng cáp điện, cáp chống cháy tại Việt Nam (Cadivi, Trần Phú, LS Vina, Cadisun…): sản phẩm mới, giá, chính sách đại lý" }),
  (_p: string) => ({ key: "quy_chuan", q: "Quy chuẩn, tiêu chuẩn PCCC và cáp chống cháy mới ở Việt Nam (QCVN 06, TCVN) có hiệu lực hoặc sắp có hiệu lực" }),
];

const Item = z.object({
  type: z.enum(["project", "tender", "competitor", "regulation", "market"]),
  title: z.string().max(200), province: z.string().max(60).nullable().optional(),
  summary: z.string().max(500).describe("Dữ kiện chính, viết bằng lời của bạn, có số/ngày nếu nguồn có"),
  source_url: z.string().max(500), date: z.string().max(20).nullable().optional(),
  for_agent: z.enum(["A07", "A03", "A01"]).describe("A07: có tên chủ đầu tư/nhà thầu/đại lý để tìm khách; A03: chủ đề bài viết; A01: ảnh hưởng chiến lược"),
  action: z.string().max(240).describe("Việc cụ thể đề xuất"),
  customer_category: z.enum(Object.keys(CATEGORIES) as [string, ...string[]]).nullable().optional(),
});
const Out = z.object({ items: z.array(Item).max(10), search_results: z.array(z.object({ url: z.string(), title: z.string() })).optional().describe("Hệ thống tự điền, để trống") });
type ScanOut = z.infer<typeof Out>;

export async function pickTopic(c: PoolClient, day: string): Promise<{ key: string; q: string }> {
  const prov = (await getScoreTargets(c)).primary;
  const all = [...prov.flatMap((p) => [TOPICS[0](p), TOPICS[1](p)]), TOPICS[2](""), TOPICS[3]("")];
  const recent = new Set((await c.query("select input_json->>'topic' t from kmc.tasks where workflow_id = 'W19' and created_at > now() - interval '21 days'")).rows.map((r) => r.t as string));
  const fresh = all.filter((t) => !recent.has(t.key));
  const pool = fresh.length ? fresh : all;
  return pool[Number(day.replace(/-/g, "")) % pool.length];
}

export function keepSourced(o: ScanOut): { kept: ScanOut["items"]; dropped: number } {
  const real = new Set((o.search_results ?? []).map((s) => normUrl(s.url)));
  const kept = o.items.filter((x) => real.has(normUrl(x.source_url)) && !/(facebook|tiktok|youtube|shopee|lazada)/i.test(hostOf(x.source_url)));
  return { kept, dropped: o.items.length - kept.length };
}

export const a02MarketScan: Handler = async (h) => {
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const t = await h.db((c) => pickTopic(c, day));
  await h.db((c) => c.query("update kmc.tasks set input_json = coalesce(input_json,'{}'::jsonb) || $2 where id = $1", [h.task.id, JSON.stringify({ topic: t.key })]));
  const gen = await h.llm<ScanOut>({
    webSearch: 3, tier: "cheap", maxTokens: 3000, timeoutMs: 120_000,
    instructions: `Bạn là chuyên viên nghiên cứu thị trường của KAVIX (dây cáp điện, cáp tín hiệu chống cháy F120, cáp điều khiển chống nhiễu) — khách hàng là đại lý điện, nhà phân phối, nhà thầu PCCC, M&E, ELV/BMS.
Nhiệm vụ: ${t.q}.
Tìm tối đa 3 lượt bằng tiếng Việt. Trả 3–8 mục MỚI, có ích cho bán hàng. Chỉ ghi điều có trong kết quả tìm kiếm; source_url chép đúng link đã thấy; không bịa tên, số, ngày.
Không ghi thông tin cá nhân (tên, số di động của cá nhân). Giữa các lượt tìm không viết bình luận.`,
    data: { topic: t.key, target_provinces: (await h.db((c) => getScoreTargets(c))).primary },
    schema: Out, toolName: "market_scan", mock: () => ({ items: [], search_results: [] }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa tìm được (${gen.reason})` });
  if (gen.mode === "mock") return out({ status: "blocked", summary: "Chế độ mô phỏng — không ghi dữ liệu thị trường" });
  const { kept, dropped } = keepSourced(gen.output);
  const saved = await h.db(async (c) => {
    let notes = 0;
    for (const x of kept) {
      const body = `${x.summary}\n\nNguồn: ${x.source_url}${x.date ? ` (${x.date})` : ""}\nĐề xuất cho ${x.for_agent}: ${x.action}\n(A02 tự tìm ${day}, CHƯA XÁC MINH — cần người duyệt trước khi dùng làm căn cứ công bố)`;
      const r = await c.query(
        `insert into kmc.knowledge_docs (org_id, doc_type, title, body_text, source_ref, status, hash, uploaded_by)
         select $1,$2,$3,$4,$5,'pending',$6,'agent:A02' where not exists (select 1 from kmc.knowledge_docs where hash = $6 or source_ref = $5)
         on conflict do nothing`,   // nhiều mục cùng một trang nguồn → chỉ ghi mục đầu (lỗi thật lần chạy đầu 07/12)
        [h.orgId, x.type === "competitor" ? "competitor_note" : "market_note", `[A02] ${x.title}`.slice(0, 200), body, x.source_url, sha256(normUrl(x.source_url) + x.title)]);
      notes += r.rowCount ?? 0;
    }
    // Gợi ý cho A07: tỉnh × nhóm khách từ dự án/gói thầu → A07 ưu tiên tìm ở lượt tới.
    const hints = kept.filter((x) => x.for_agent === "A07" && x.province && x.customer_category).map((x) => ({ province: x.province, category: x.customer_category, why: x.title.slice(0, 120), url: x.source_url }));
    if (hints.length) await c.query(
      `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'discover_hints',$2,'approved','agent:A02')
       on conflict (org_id, key) do update set value = (coalesce(kmc.org_settings.value,'[]'::jsonb) || excluded.value), updated_by = 'agent:A02', updated_at = now()`,
      [h.orgId, JSON.stringify(hints)]);
    const kw = kept.filter((x) => x.for_agent === "A03").map((x) => x.title.slice(0, 120));
    return { notes, hints: hints.length, keywords: kw };
  });
  const aid = await h.db((c) => saveArtifact(c, h, "market_scan", `Thị trường: ${t.key}`, { rule_version: SCAN_RULE_VERSION, topic: t, items: kept, dropped_unsourced: dropped, saved }));
  return out({ status: "succeeded",
    summary: `Chủ đề ${t.key}: ${kept.length} mục có nguồn kiểm chứng (bỏ ${dropped} mục không có trong kết quả tìm kiếm); ${saved.notes} ghi chú mới chờ duyệt; ${saved.hints} gợi ý cho A07; ${saved.keywords.length} ý tưởng bài cho A03.`,
    artifacts: [{ kind: "market_scan", title: t.key, ref: aid }] });
};
