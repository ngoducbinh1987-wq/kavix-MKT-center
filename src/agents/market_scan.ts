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
import { ingestDiscovered } from "./prospecting";

export const SCAN_RULE_VERSION = "scan-v2-2026-12-07";
const TOPICS = [
  (p: string) => ({ key: `du_an:${p}`, q: `Dự án nhà xưởng, khu công nghiệp, tòa nhà, bệnh viện, trường học mới khởi công hoặc mời thầu tại ${p} (cần hệ thống điện, PCCC, ELV/BMS) trong 3 tháng gần đây; ghi tên chủ đầu tư/nhà thầu nếu nguồn có` }),
  (p: string) => ({ key: `dau_thau:${p}`, q: `Gói thầu hệ thống báo cháy, PCCC, điện nhẹ, BMS, cơ điện tại ${p} mới đăng (muasamcong.mpi.gov.vn, báo địa phương); ghi bên mời thầu, thời điểm` }),
  (p: string) => ({ key: `nha_thau:${p}`, q: `Công ty thi công PCCC, nhà thầu cơ điện M&E, nhà thầu điện nhẹ ELV/BMS có hoạt động tại ${p} (trang công ty, danh bạ doanh nghiệp, thông tin trúng thầu)` }),
  (p: string) => ({ key: `phan_phoi:${p}`, q: `Nhà phân phối, đại lý dây cáp điện và vật tư điện, thiết bị PCCC tại ${p} (trang công ty, danh bạ doanh nghiệp)` }),
  (_p: string) => ({ key: "doi_thu", q: "Tin mới về hãng cáp điện, cáp chống cháy tại Việt Nam (Cadivi, Trần Phú, LS Vina, Cadisun, Goldcup…): sản phẩm mới, chính sách đại lý, giá niêm yết nếu có nguồn chính thức" }),
  (_p: string) => ({ key: "quy_chuan", q: "Quy chuẩn, tiêu chuẩn PCCC và cáp chống cháy ở Việt Nam (QCVN 06, QCVN 10:2025/BCA, TCVN 7568-14:2025, nghị định PCCC) mới có hiệu lực hoặc sắp có hiệu lực" }),
  (_p: string) => ({ key: "nhu_cau", q: "Xu hướng đầu tư nhà xưởng, khu công nghiệp, nhà ở tại miền Bắc Việt Nam quý gần nhất ảnh hưởng nhu cầu dây cáp điện, hệ thống PCCC" }),
];

export const KINDS = ["project", "tender", "contractor", "distributor", "competitor", "price", "regulation", "demand"] as const;
const Item = z.object({
  type: z.enum([...KINDS, "market"]),
  title: z.string().max(200), province: z.string().max(60).nullable().optional(),
  company_name: z.string().max(200).nullable().optional().describe("contractor/distributor: tên doanh nghiệp đúng như nguồn ghi"),
  summary: z.string().max(500).describe("Dữ kiện chính, viết bằng lời của bạn, có số/ngày nếu nguồn có"),
  source_url: z.string().max(500), date: z.string().max(20).nullable().optional().describe("Ngày đăng/ngày sự kiện theo nguồn, dạng YYYY-MM-DD; không rõ thì null"),
  product_line: z.enum(["F120", "HOMESAFE", "CTRL"]).nullable().optional().describe("Dòng KAVIX liên quan nhất"),
  for_agent: z.enum(["A07", "A03", "A01", "A09"]).optional(),
  action: z.string().max(240).describe("Việc cụ thể đề xuất cho KAVIX"),
  customer_category: z.enum(Object.keys(CATEGORIES) as [string, ...string[]]).nullable().optional(),
});
const Out = z.object({ items: z.array(Item).max(10), search_results: z.array(z.object({ url: z.string(), title: z.string() })).optional().describe("Hệ thống tự điền, để trống") });
type ScanOut = z.infer<typeof Out>;
type ScanItem = ScanOut["items"][number];
export type SignalKind = (typeof KINDS)[number];

/** Độ tin cậy do CODE tính: loại nguồn + độ mới. Không để AI tự chấm. */
export function confidenceOf(url: string, date: string | null | undefined, kind: SignalKind, now = new Date()): { value: number; basis: string } {
  const h = hostOf(url);
  let v: number, src: string;
  if (/\.gov\.vn$|muasamcong|dauthau\.mpi/.test(h)) { v = 0.9; src = "cơ quan nhà nước"; }
  else if (/(vnexpress|tuoitre|thanhnien|baodautu|vneconomy|cafef|baoxaydung|nhandan|vietnamplus|vtv|^bao[a-z]+\.(vn|com\.vn)|dantri|tienphong|laodong|congthuong|kinhtedothi|vietnambiz|baochinhphu|thanhtra|giaoducthoidai|znews|zingnews|vov|vtc|^vietnam\\.vn|vneconomy|tapchixaydung)/.test(h)) { v = 0.75; src = "báo chí"; }
  else if (/(masothue|hosocongty|thongtindoanhnghiep|infodoanhnghiep|trangvang|yellowpages)/.test(h)) { v = 0.65; src = "danh bạ doanh nghiệp"; }
  else if (/(blog|forum|diendan|webtretho|reddit)/.test(h)) { v = 0.35; src = "diễn đàn/blog"; }
  else { v = 0.55; src = "trang doanh nghiệp/khác"; }
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + "T00:00:00Z") : NaN;
  let age: string;
  if (isNaN(d)) { v -= 0.1; age = "không rõ ngày"; }
  else { const days = Math.round((now.getTime() - d) / 86_400_000); if (days > 180) { v -= 0.2; age = `${days} ngày trước`; } else if (days > 90) { v -= 0.1; age = `${days} ngày trước`; } else age = days >= 0 ? `${days} ngày trước` : "ngày tương lai"; }
  if (kind === "price" && v > 0.5 && !/\.gov\.vn$/.test(h)) { v = 0.5; src += ", giá không chính thức"; }
  v = Math.max(0.1, Math.min(0.95, Math.round(v * 100) / 100));
  return { value: v, basis: `${src} (${h}); ${age}` };
}

/** Ai làm, hạn bao lâu — CODE quyết định theo loại tín hiệu. */
export function routeOf(kind: SignalKind): { agent: "A01" | "A03" | "A07" | "A09"; days: number } {
  switch (kind) {
    case "contractor": case "distributor": return { agent: "A07", days: 3 };
    case "tender": return { agent: "A09", days: 2 };
    case "project": return { agent: "A09", days: 5 };
    case "regulation": case "demand": return { agent: "A03", days: 7 };
    default: return { agent: "A01", days: 7 };
  }
}
export const kindOf = (x: ScanItem): SignalKind => (x.type === "market" ? "demand" : x.type);

export async function pickTopic(c: PoolClient, day: string): Promise<{ key: string; q: string }> {
  const prov = (await getScoreTargets(c)).primary;
  const all = [...prov.flatMap((p) => [TOPICS[0](p), TOPICS[1](p), TOPICS[2](p), TOPICS[3](p)]), TOPICS[4](""), TOPICS[5](""), TOPICS[6]("")];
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
type: project (dự án), tender (gói thầu), contractor (nhà thầu cụ thể), distributor (nhà phân phối/đại lý cụ thể), competitor, price (giá), regulation (quy chuẩn), demand (xu hướng nhu cầu).
Với contractor/distributor: company_name là tên doanh nghiệp đúng như nguồn; customer_category theo nhóm khách.
action: việc cụ thể KAVIX nên làm (ví dụ: "lập hồ sơ nhà thầu X, giới thiệu F120 cho hệ thống báo cháy dự án Y").
Không ghi thông tin cá nhân (tên, số di động của cá nhân). Giữa các lượt tìm không viết bình luận.`,
    data: { topic: t.key, target_provinces: (await h.db((c) => getScoreTargets(c))).primary },
    schema: Out, toolName: "market_scan", mock: () => ({ items: [], search_results: [] }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa tìm được (${gen.reason})` });
  if (gen.mode === "mock") return out({ status: "blocked", summary: "Chế độ mô phỏng — không ghi dữ liệu thị trường" });
  const { kept, dropped } = keepSourced(gen.output);
  const saved = await h.db((c) => saveSignals(c, h.orgId, h.task.id, kept, day));
  const aid = await h.db((c) => saveArtifact(c, h, "market_scan", `Thị trường: ${t.key}`, { rule_version: SCAN_RULE_VERSION, topic: t, items: kept, dropped_unsourced: dropped, saved }));
  return out({ status: "succeeded",
    summary: `Chủ đề ${t.key}: ${kept.length} mục có nguồn kiểm chứng (bỏ ${dropped} mục không có trong kết quả tìm kiếm); ${saved.signals} tín hiệu mới đã giao việc (${Object.entries(saved.routed).map(([a, n]) => `${a}: ${n}`).join(", ") || "0"}); ${saved.companies} hồ sơ doanh nghiệp mới chờ xác minh; ${saved.notes} ghi chú kiến thức chờ duyệt.`,
    artifacts: [{ kind: "market_scan", title: t.key, ref: aid }] });
};

/** Ghi tín hiệu thị trường + giao việc (code). contractor/distributor có tên → lập hồ sơ doanh nghiệp (chờ A07 xác minh W21). */
export async function saveSignals(c: PoolClient, orgId: string, taskId: string | null, kept: ScanItem[], day: string, now = new Date()) {
  let notes = 0, signals = 0, companies = 0;
  const routed: Record<string, number> = {};
  for (const x of kept) {
    const kind = kindOf(x);
    const conf = confidenceOf(x.source_url, x.date, kind, now);
    const r = routeOf(kind);
    const date = x.date && /^\d{4}-\d{2}-\d{2}$/.test(x.date) ? x.date : null;
    // Dự án/gói thầu cũ hơn 180 ngày: vẫn ghi để tra cứu nhưng không giao việc (lần chạy thật 07/12: tin khởi công KCN 344 ngày trước thành việc của Sales).
    const stale = (kind === "project" || kind === "tender") && date !== null && now.getTime() - Date.parse(date + "T00:00:00Z") > 180 * 86_400_000;
    let linked: string | null = null;
    if ((kind === "contractor" || kind === "distributor") && x.company_name && x.province && conf.value >= 0.5) {
      const res = await ingestDiscovered(c, orgId, [{ legal_name: x.company_name, province: x.province, category: x.customer_category ?? (kind === "distributor" ? "dai_ly_vat_tu_dien" : "nha_thau_pccc"),
        description: x.summary, source_url: x.source_url, source_name: hostOf(x.source_url), approach: x.action, flags: ["Từ tín hiệu thị trường A02 — chờ xác minh đăng ký"] }]);
      linked = res.stats.company_ids[0] ?? null;
      companies += res.stats.created;
    }
    const ins = await c.query(
      `insert into kmc.market_signals (org_id, kind, title, summary, province, segment, product_line, source_url, source_host, published_on, confidence, confidence_basis,
          action, route_agent, due_at, status, linked_type, linked_id, scan_task_id, rule_version, hash)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, $22::timestamptz + make_interval(days => $15), $16, $17, $18, $19, $20, $21)
       on conflict (org_id, hash) do nothing returning id`,
      [orgId, kind, x.title.slice(0, 240), x.summary.length >= 10 ? x.summary : `${x.summary} (${x.title})`, x.province ?? null, x.customer_category ?? null, x.product_line ?? null,
        x.source_url, hostOf(x.source_url), date, conf.value, conf.basis, x.action, r.agent, r.days, stale ? "expired" : linked ? "in_progress" : "new", linked ? "company" : null, linked, taskId,
        SCAN_RULE_VERSION, sha256(normUrl(x.source_url) + "|" + x.title), now.toISOString()]);
    if (ins.rowCount && !stale) { signals++; routed[r.agent] = (routed[r.agent] ?? 0) + 1; }
    if (kind === "competitor" || kind === "regulation") {
      const body = `${x.summary}\n\nNguồn: ${x.source_url}${x.date ? ` (${x.date})` : ""}\nĐộ tin cậy: ${conf.value} — ${conf.basis}\nĐề xuất: ${x.action}\n(A02 tự tìm ${day}, CHƯA XÁC MINH — cần người duyệt trước khi dùng làm căn cứ công bố)`;
      const n = await c.query(
        `insert into kmc.knowledge_docs (org_id, doc_type, title, body_text, source_ref, status, hash, uploaded_by)
         select $1,$2,$3,$4,$5,'pending',$6,'agent:A02' where not exists (select 1 from kmc.knowledge_docs where hash = $6 or source_ref = $5)
         on conflict do nothing`,
        [orgId, kind === "competitor" ? "competitor_note" : "market_note", `[A02] ${x.title}`.slice(0, 200), body, x.source_url, sha256(normUrl(x.source_url) + x.title)]);
      notes += n.rowCount ?? 0;
    }
  }
  // Gợi ý cho A07 (tỉnh × nhóm khách) từ dự án/gói thầu: A07 tìm nhà thầu/đại lý quanh dự án ở lượt tới.
  const fresh = (x: ScanItem) => !x.date || !/^\d{4}-\d{2}-\d{2}$/.test(x.date) || now.getTime() - Date.parse(x.date + "T00:00:00Z") <= 180 * 86_400_000;
  const hints = kept.filter((x) => ["project", "tender"].includes(kindOf(x)) && x.province && x.customer_category && fresh(x)).map((x) => ({ province: x.province, category: x.customer_category, why: x.title.slice(0, 120), url: x.source_url }));
  if (hints.length) await c.query(
    `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'discover_hints',$2,'approved','agent:A02')
     on conflict (org_id, key) do update set value = (coalesce(kmc.org_settings.value,'[]'::jsonb) || excluded.value), updated_by = 'agent:A02', updated_at = now()`,
    [orgId, JSON.stringify(hints)]);
  return { notes, signals, companies, routed, hints: hints.length };
}
