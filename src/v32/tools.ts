/* KMC V3.2 Native — bộ công cụ của A01. Claude tự chọn công cụ; mọi kiểm soát nằm Ở CÔNG CỤ (không ở luật xếp việc):
   - Đọc: quảng cáo, CRM, data khách, việc của đội AI, kho kiến thức + claim đã duyệt, MES (chỉ đọc), website/Search Console, bộ nhớ.
   - Làm: giao việc cho Agent (workflow có sẵn; Paperclip/engine thực thi), chạy lại / dừng việc, thay đổi quảng cáo (tăng chi → phiếu CEO duyệt,
     không vượt trần), giao người, xin CEO quyết, ghi nhớ, ghi kết quả quyết định.
   dry = chạy thử (thi): công cụ làm vẫn kiểm điều kiện nhưng KHÔNG tạo gì, trả "chạy thử".
   Mọi hành động có nhật ký (evidence) để báo cáo "đã làm" chỉ dựa trên việc thật. */
import type { PoolClient } from "pg";
import type { AgentTool } from "@/core/ai/agent_loop";
import { loadAdsReport, levelRows, periodOf, PLATFORMS, type Period } from "@/v31/ads/report";
import { proposeAdAction, adCaps, campaignDailyBudget, type Platform } from "@/v31/ads/guard";
import { f120SearchPlan, planSummary } from "@/v31/ads/library";
import { createWorkflowRun, cancelTree, WORKFLOWS } from "@/core/workflows";
import { requestApproval } from "@/core/approvals";
import { retrieveKnowledge } from "@/core/ai/context";
import { notifyRoles } from "@/agents/ctx";
import { appUrl } from "@/core/mailer";
import { remember, recall, recordOutcome, memLine } from "./memory";
import { sha256 } from "@/lib/util";
import { checkClaims } from "@/v42/a01_guard";
import { fetchSite, wpAdminConfig, WpAdminError, type Site } from "@/web/wp_admin";
import { auditSite, normKw, type GscQuery, type KeywordTarget } from "@/web/audit";
import { applyContentEdit, applySeoMeta, proposeRedirect, rollbackChange, webSettings } from "@/web/changes";

export interface Evidence { tool: string; status: "done" | "approval" | "human" | "duplicate" | "dry" | "refused"; detail: string; link?: string; rootId?: string; approvalId?: string; workflowId?: string }
export interface ToolCtx {
  orgId: string; taskId: string; ownerUserId: string | null; actor: string; threadId?: string | null; dry?: boolean;
  db<T>(fn: (c: PoolClient) => Promise<T>): Promise<T>;
  evidence: Evidence[];
  /** V4.2 (cờ a01_guard): claim kỹ thuật đã duyệt. Có giá trị → chặn công cụ chuyển lời suy rộng claim cho Agent/người/bộ nhớ. */
  claimGuard?: string[] | null;
}

/** Công cụ đưa chữ của A01 ra ngoài (Agent, người, bộ nhớ) — kiểm claim TRƯỚC khi chạy, không sửa được sau khi đã giao. */
const OUTWARD_TOOLS = new Set(["giao_viec", "chay_lai_viec", "giao_nguoi", "ghi_nho"]);
function guardOutward(tools: AgentTool[], t: ToolCtx): AgentTool[] {
  const claims = t.claimGuard;
  if (!claims) return tools;
  return tools.map((tool) => !OUTWARD_TOOLS.has(tool.name) ? tool : {
    ...tool,
    run: async (i: Record<string, unknown>) => {
      const text = Object.values(i).filter((v) => typeof v === "string").join("\n");
      const issues = checkClaims(text, claims);
      if (!issues.length) return tool.run(i);
      t.evidence.push({ tool: tool.name, status: "refused", detail: `Chặn (claim chưa duyệt): ${clip(issues[0].quote, 160)}` });
      return { tu_choi: "Nội dung giao đi có câu suy rộng thông số/tiêu chuẩn chưa có claim đã duyệt. Sửa rồi gọi lại.", cau_sai: issues.map((x) => x.quote), cach_sua: issues[0].fix };
    },
  });
}

/** Quy trình Agent mà A01 được giao (workflow có sẵn; mô tả để Claude chọn đúng). */
export const ASSIGNABLE: Record<string, { desc: string; params: string; costVnd: number }> = {
  W03: { desc: "A03→A02→A04→A10: viết 1 bài SEO kỹ thuật lên kavix.vn (chọn từ khóa, nghiên cứu nguồn, viết, QA, gửi duyệt/đăng)", params: "keyword*, audience (nha_thau|dai_ly|chu_nha), product_sku, ceo_note", costVnd: 6000 },
  W24: { desc: "A06: soạn và đăng 1 bài Facebook từ bài đã đăng trên kavix.vn (đã được CEO ủy quyền tự đăng)", params: "url, ceo_note", costVnd: 1500 },
  W18: { desc: "A06: tái sử dụng 1 bài đã đăng thành nội dung Facebook/Zalo/kịch bản video", params: "content_item_id*", costVnd: 1500 },
  W15: { desc: "A07: tìm 6–10 doanh nghiệp thật ở 1 tỉnh trên web (có nguồn), chấm điểm, giao Sales; không liên hệ", params: "province, category (dai_ly_pccc|nha_thau_pccc|nha_thau_me|nha_thau_bms|npp_tinh|dai_ly_vat_tu_dien)", costVnd: 3500 },
  W21: { desc: "A07: xác minh tối đa 5 hồ sơ doanh nghiệp qua trang đăng ký (MST, tên)", params: "(không)", costVnd: 1500 },
  W02: { desc: "A07→A10→A01: lọc, chấm điểm doanh nghiệp đã có trong CRM theo tỉnh, đề xuất phân công Sales", params: "provinces", costVnd: 500 },
  W19: { desc: "A02: tìm dự án, gói thầu PCCC/M&E, động thái đối thủ, quy chuẩn mới trên web (có nguồn)", params: "request*", costVnd: 4000 },
  W01: { desc: "A02→A10→A01: nghiên cứu từ danh sách URL cụ thể", params: "urls*, question", costVnd: 3000 },
  W11: { desc: "A11: trả lời câu hỏi kỹ thuật cáp KAVIX từ MES/claim đã duyệt (có mã sản phẩm, phiên bản spec)", params: "question*, product_code", costVnd: 2000 },
  W12: { desc: "A11: ghi chú vật liệu chế tạo cáp theo spec KAVIX", params: "(không)", costVnd: 3000 },
  W17: { desc: "A09: phương án tư vấn + nháp tin nhắn cho 1 lead (Sales tự gửi)", params: "lead_id*", costVnd: 1500 },
  W09: { desc: "A10→A01: báo cáo KPI đầy đủ cho CEO", params: "(không)", costVnd: 500 },
  W22: { desc: "A01: văn bản chiến lược 90 ngày (chỉ khi CEO cần văn bản)", params: "quarter_start* (YYYY-MM-DD)", costVnd: 15000 },
};
const REQUIRED: Record<string, string[]> = { W03: ["keyword"], W18: ["content_item_id"], W19: ["request"], W01: ["urls"], W11: ["question"], W17: ["lead_id"], W22: ["quarter_start"] };

/** Kết quả của công cụ ở chế độ chạy thử: nói rõ hành động KHÔNG được thực hiện để câu trả lời không nhận là đã làm. */
const DRY = { chay_thu: true, chua_thuc_hien: "Chế độ chạy thử: hành động này hợp lệ nhưng KHÔNG được thực hiện thật. Khi trả lời CEO, nói là 'em sẽ làm/đề xuất', không nói 'đã làm'." } as const;

const S = (props: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const str = (d: string) => ({ type: "string", description: d });
const num = (d: string) => ({ type: "number", description: d });
/** Rút gọn văn bản cho người đọc: cắt ở khoảng trắng và thêm "…", không bao giờ cắt giữa số/từ (tránh sai SĐT, mã). */
export const clip = (v: unknown, n: number) => {
  const x = String(v ?? "");
  if (x.length <= n) return x;
  const cut = x.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  let head = sp > n * 0.6 ? cut.slice(0, sp) : cut;
  // Nếu điểm cắt rơi vào giữa một dãy số (SĐT "0965 639 719", mã, số tiền) thì bỏ cả dãy số đó.
  if (/\d[\s.]*$/.test(head) && /^[\s.]*\d/.test(x.slice(head.length))) head = head.replace(/[\d][\d\s.]*$/, "");
  return `${head.replace(/[\s,;:/–—-]+$/, "")}…`;
};

const maskPhone = (p: unknown) => (typeof p === "string" && p.length > 6 ? `${p.slice(0, 4)}***${p.slice(-3)}` : p ?? null);

function periodFrom(i: Record<string, unknown>): Period {
  return periodOf(typeof i.ky === "string" ? i.ky : undefined, new Date(), { from: typeof i.tu === "string" ? i.tu : undefined, to: typeof i.den === "string" ? i.den : undefined });
}

/** Từ khóa W03 đã có chủ: trang đích trong bản đồ từ khóa, hoặc bài KMC đã đăng/đang làm cùng từ khóa/cùng chủ đề tiêu đề. */
export async function sameTopic(c: PoolClient, keyword: string): Promise<string | null> {
  const k = normKw(keyword);
  if (k.length < 4) return null;
  const map = ((await c.query("select value from kmc.org_settings where key = 'seo_keyword_map'")).rows[0]?.value?.items ?? []) as KeywordTarget[];
  // Trang đích chưa có (url trống/không phải http) = từ khóa đang chờ viết → cho viết.
  const hit = map.find((x) => normKw(x.keyword) === k && /^https?:\/\//.test(x.url ?? ""));
  if (hit) return `trang đích ${hit.url} (bản đồ từ khóa)`;
  const rows = (await c.query(
    `select ci.title, ci.keyword, ci.status, (select p.url from kmc.publications p where p.content_item_id = ci.id and p.status = 'published' order by p.published_at desc limit 1) url
       from kmc.content_items ci where ci.channel = 'website' and ci.status in ('draft','qa_pass','qa_fail','approved','scheduled','publishing','published','blocked') and ci.created_at > now() - interval '365 days'`)).rows as { title: string; keyword: string | null; status: string; url: string | null }[];
  const topic = (t: string) => normKw(t.split(/[:?|–—]| - /)[0] ?? t);
  const r = rows.find((x) => (x.keyword && normKw(x.keyword) === k) || topic(x.title) === k);
  return r ? `${r.url ?? `bài "${r.title}"`} (${r.status})` : null;
}

export function a01Tools(t: ToolCtx): AgentTool[] {
  const base = appUrl();
  const ev = (e: Evidence) => { t.evidence.push(e); return e; };
  const dryOr = async <T,>(name: string, detail: string, fn: () => Promise<T>): Promise<T | typeof DRY & { se_lam: string }> => {
    if (t.dry) { ev({ tool: name, status: "dry", detail }); return { ...DRY, se_lam: detail }; }
    return fn();
  };

  return guardOutward([
    /* ------------------------------ ĐỌC ------------------------------ */
    { name: "xem_quang_cao", description: "Số liệu quảng cáo thật Google + Facebook theo kỳ: chi, hiển thị, bấm, CTR, CPC, chuyển đổi/tin nhắn, lead CRM, lead đủ điều kiện, báo giá, đơn, doanh thu, so kỳ trước, trần chi, từng chiến dịch. Thêm chi_tiet=true để xem từ khóa, cụm từ tìm kiếm (Google), nhóm và mẫu quảng cáo (Facebook).",
      input_schema: S({ ky: str("hom-nay | hom-qua | 7-ngay | tuan-truoc | thang-nay | thang-truoc | 30-ngay"), tu: str("YYYY-MM-DD"), den: str("YYYY-MM-DD"), chi_tiet: { type: "boolean" } }),
      run: (i) => t.db(async (c) => {
        const p = periodFrom(i);
        const r = await loadAdsReport(c, p);
        const out: Record<string, unknown> = {
          ky: `${p.from} → ${p.to}`, ky_truoc: `${r.prevPeriod.from} → ${r.prevPeriod.to}`, dong_bo_luc: r.lastSync,
          nen_tang: Object.fromEntries(PLATFORMS.map((x) => [x === "meta" ? "facebook" : "google", { tong: r.platforms[x].totals, pheu: r.platforms[x].funnel, chi_so: r.platforms[x].derived, ky_truoc: r.platforms[x].prev.totals, tran: r.platforms[x].caps, da_chi_thang: r.platforms[x].monthSpend }])),
          chien_dich: r.campaigns, nhan_xet_code: r.notes,
          // V4: trần đang hiệu lực hôm nay + chi thực tế (một nguồn với A02, migration 0042).
          ngan_sach_hom_nay: (await c.query("select platform, ngay, cap_day, cap_month, spent_today, spent_month, synced_at from kmc.v4_ads_budget_status")).rows,
          hop_thu_messenger: (await c.query("select value from kmc.org_settings where key = 'meta_inbox'")).rows[0]?.value ?? "chưa đồng bộ",
        };
        if (i.chi_tiet) {
          out.tu_khoa_google = await levelRows(c, "google", "keyword", p, 20);
          out.cum_tu_tim_kiem_google = await levelRows(c, "google", "search_term", p, 25);
          out.nhom_facebook = await levelRows(c, "meta", "adgroup", p, 15);
          out.mau_quang_cao_facebook = await levelRows(c, "meta", "ad", p, 15);
          out.tai_khoan_meta = metaAccountView((await c.query("select value from kmc.org_settings where key = 'meta_account'")).rows[0]?.value);
          out.thay_doi_gan_day = (await c.query("select platform, kind, target_external_id, status, left(reason,160) ly_do, left(error,160) loi, created_at from kmc.ad_actions order by created_at desc limit 12")).rows;
        }
        return out;
      }) },
    { name: "xem_crm", description: "CRM thật: tổng quan phễu (lead theo giai đoạn/nguồn/kênh quảng cáo, SLA, báo giá, đơn), danh sách lead, data khách hàng chung (7.499 hồ sơ, theo hạng/nhóm/tỉnh), doanh nghiệp (đại lý/nhà thầu) có nguồn. Số điện thoại bị che.",
      input_schema: S({ loai: { type: "string", enum: ["tong_quan", "lead", "khach_hang", "doanh_nghiep"] }, giai_doan: str("lọc giai đoạn lead"), nen_tang: str("google | meta"), hang: str("Vàng | Bạc | Đồng | Lạnh"), tinh: str("tỉnh"), nhom: str("nhóm khách / category"), gioi_han: num("tối đa 50") }, ["loai"]),
      run: (i) => t.db(async (c) => {
        const lim = Math.min(50, Number(i.gioi_han ?? 20));
        if (i.loai === "tong_quan") return {
          lead_30_ngay: (await c.query(`select stage, coalesce(ad_platform, source) nguon, count(*)::int so from kmc.leads where not is_test and created_at > now() - interval '30 days' group by 1,2 order by 3 desc`)).rows,
          qua_han_sla: (await c.query(`select count(*)::int n from kmc.leads where not is_test and stage in ('new','qualifying','qualified','assigned') and sla_due_at < now()`)).rows[0].n,
          bao_gia: (await c.query(`select status, count(*)::int n, coalesce(sum(amount_vnd),0)::bigint gia_tri from kmc.quotes group by 1`).catch(() => ({ rows: [] }))).rows,
          don_hang_90_ngay: (await c.query(`select status, count(*)::int n, coalesce(sum(actual_revenue),0)::bigint doanh_thu from kmc.orders where created_at > now() - interval '90 days' group by 1`).catch(() => ({ rows: [] }))).rows,
          data_khach_theo_hang: (await c.query(`select coalesce(quality_tier,'chưa xếp') hang, count(*)::int so from kmc.customer_master group by 1 order by 2 desc`).catch(() => ({ rows: [] }))).rows,
          doanh_nghiep: (await c.query(`select category, status, count(*)::int so from kmc.companies group by 1,2 order by 3 desc limit 30`)).rows,
        };
        if (i.loai === "lead") return (await c.query(
          `select l.id, l.created_at, l.stage, l.lead_type, coalesce(l.ad_platform, l.source) nguon, l.segment, l.priority, l.province, l.contact_name, co.legal_name cong_ty, l.sla_due_at, l.first_contact_at, l.lost_reason, l.qty_estimate, l.project_name, l.expected_value_vnd, l.need, l.product_interest
             from kmc.leads l left join kmc.companies co on co.id = l.company_id
            where not l.is_test and ($1::text is null or l.stage = $1) and ($2::text is null or l.ad_platform = $2) and ($3::text is null or l.province ilike '%' || $3 || '%')
            order by l.created_at desc limit $4`, [i.giai_doan ?? null, i.nen_tang ?? null, i.tinh ?? null, lim])).rows;
        if (i.loai === "khach_hang") return (await c.query(
          `select * from kmc.customer_master where ($1::text is null or quality_tier = $1) and ($2::text is null or row_to_json(customer_master)::text ilike '%' || $2 || '%') and ($3::text is null or row_to_json(customer_master)::text ilike '%' || $3 || '%')
            order by quality_score desc nulls last limit $4`, [i.hang ?? null, i.tinh ?? null, i.nhom ?? null, lim]).catch(() => ({ rows: [] }))).rows
          .map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !/org_id|hash/.test(k)).map(([k, v]) => [k, /phone|sdt|dien_thoai|mobile/i.test(k) ? maskPhone(v) : v])));
        return (await c.query(
          `select co.id, co.legal_name, co.category, co.province, co.status, co.fit_score, co.tier, co.domain, co.tax_code, co.product_fit, co.next_action, co.outreach_approved, co.created_at from kmc.companies co
            where ($1::text is null or co.province ilike '%' || $1 || '%') and ($2::text is null or co.category = $2) order by co.fit_score desc nulls last, co.created_at desc limit $3`, [i.tinh ?? null, i.nhom ?? null, lim])).rows;
      }) },
    { name: "xem_viec", description: "Việc của đội AI (Agent): đang chạy, bị chặn, lỗi, chờ duyệt, đã xong — kèm lý do, chi phí AI. Dùng để theo dõi, kiểm tra và điều chỉnh. Truyền task_id để xem chi tiết một việc (kết quả, sản phẩm, việc con).",
      input_schema: S({ trang_thai: { type: "array", items: { type: "string", enum: ["queued", "running", "blocked", "failed", "needs_review", "succeeded", "cancelled"] } }, quy_trinh: str("mã quy trình, vd W03"), ngay: num("số ngày gần đây, mặc định 7"), task_id: str("xem chi tiết 1 việc") }),
      run: (i) => t.db(async (c) => {
        if (typeof i.task_id === "string" && /^[0-9a-f-]{36}$/.test(i.task_id)) {
          const task = (await c.query(`select id, root_id, workflow_id, step_key, agent_id, title, status, attempts, last_error, output_json->>'summary' ket_qua, output_json->'warnings' canh_bao, input_json, created_at, updated_at, due_at from kmc.tasks where id = $1`, [i.task_id])).rows[0];
          if (!task) return { loi: "Không tìm thấy việc" };
          return { viec: task,
            cac_buoc: (await c.query(`select id, step_key, agent_id, status, left(coalesce(output_json->>'summary', last_error),400) ly_do from kmc.tasks where root_id = $1 order by created_at`, [task.root_id])).rows,
            san_pham: (await c.query(`select a.kind, a.title, a.created_at from kmc.artifacts a join kmc.tasks x on x.id = a.task_id where x.root_id = $1 order by a.created_at desc limit 10`, [task.root_id])).rows,
            chi_phi_ai: (await c.query(`select coalesce(sum(l.cost_vnd),0)::int vnd, count(*)::int luot from kmc.llm_calls l join kmc.tasks x on x.id = l.task_id where x.root_id = $1`, [task.root_id])).rows[0] };
        }
        const st = Array.isArray(i.trang_thai) && i.trang_thai.length ? i.trang_thai : ["queued", "running", "blocked", "failed", "needs_review"];
        return (await c.query(
          `select id, root_id, workflow_id quy_trinh, step_key buoc, agent_id, left(title,100) viec, status, left(coalesce(output_json->>'summary', last_error),260) ly_do, updated_at
             from kmc.tasks where status = any($1) and ($2::text is null or workflow_id = $2) and updated_at > now() - make_interval(days => $3) and workflow_id not in ('W26')
            order by updated_at desc limit 30`, [st, i.quy_trinh ?? null, Math.min(60, Number(i.ngay ?? 7))])).rows;
      }) },
    { name: "tra_kien_thuc", description: "Kho kiến thức đã duyệt (catalogue, datasheet, chính sách, FAQ) + claim kỹ thuật đã duyệt theo sản phẩm + danh mục sản phẩm KAVIX. Thông số/chứng nhận chỉ được dùng nếu có ở đây hoặc trong MES.",
      input_schema: S({ cau_hoi: str("điều cần tra"), ma_san_pham: str("SKU nếu có") }, ["cau_hoi"]),
      run: (i) => t.db(async (c) => ({
        tai_lieu: (await retrieveKnowledge(c, String(i.cau_hoi), typeof i.ma_san_pham === "string" ? i.ma_san_pham : null, 4, 1500)).map((d) => ({ tieu_de: d.title, noi_dung: d.text })),
        claim_da_duyet: (await c.query(`select cl.code, cl.claim_type, cl.statement, cl.standard_ref, cl.evidence_ref, p.sku from kmc.claims cl left join kmc.products p on p.id = cl.product_id where cl.status = 'approved' order by cl.code limit 40`)).rows,
        san_pham: (await c.query(`select sku, product_line, name from kmc.products order by sku limit 60`)).rows,
      })) },
    { name: "tra_mes", description: "Dữ liệu sản phẩm KAVIX trong MES nhà máy BMT (chỉ đọc): spec đã phát hành, kết quả tính toán, vật liệu. Tìm theo mã hoặc từ khóa.",
      input_schema: S({ ma: str("mã sản phẩm, vd F120-KV15S2LZ hoặc tiền tố"), tu_khoa: str("từ khóa tên/mô tả") }),
      run: (i) => t.db(async (c) => ({
        san_pham: (await c.query(`select code, sales_name, description, spec_version, spec_status, released_at, spec, results from kmc.mes_products
          where brand = 'KAVIX' and ($1::text is null or code ilike $1 || '%') and ($2::text is null or (coalesce(sales_name,'') || ' ' || coalesce(description,'')) ilike '%' || $2 || '%') order by code limit 8`, [i.ma ?? null, i.tu_khoa ?? null])).rows,
        dong_bo_luc: (await c.query("select max(synced_at) t from kmc.mes_products")).rows[0]?.t ?? null,
      })) },
    { name: "xem_website", description: "Website kavix.vn: từ khóa Search Console (hiển thị, bấm, vị trí), bài đã đăng/đang làm, bài Facebook đã đăng.",
      input_schema: S({}),
      run: () => t.db(async (c) => ({
        search_console: (await c.query("select value from kmc.org_settings where key = 'gsc_top_queries'")).rows[0]?.value ?? null,
        bai_viet: (await c.query(`select ci.title, ci.keyword, ci.status, ci.updated_at, (select p.url from kmc.publications p where p.content_item_id = ci.id and p.status = 'published' order by p.published_at desc limit 1) url from kmc.content_items ci order by ci.updated_at desc limit 20`)).rows,
        bai_facebook: (await c.query(`select url, published_at from kmc.publications where channel = 'facebook' and status = 'published' order by published_at desc limit 10`)).rows,
      })) },
    { name: "tim_bo_nho", description: "Bộ nhớ điều hành dài hạn: mục tiêu, chỉ đạo CEO, quyết định đã ra và kết quả thật, sai lầm, bài học, phản hồi Sales/khách.",
      input_schema: S({ tu_khoa: str("chủ đề cần nhớ lại") }, ["tu_khoa"]),
      run: (i) => t.db(async (c) => (await recall(c, String(i.tu_khoa), 25)).map((m) => ({ id: m.id, dong: memLine(m) }))) },


    /* ------------------------------ WEBSITE (A01 quản trị web, CEO duyệt 18/12/2026) ------------------------------ */
    { name: "xem_website_chi_tiet", description: "Đọc TOÀN BỘ kavix.vn (mọi trang + bài: tiêu đề/mô tả/từ khóa SEO, số chữ, ảnh thiếu alt, liên kết nội bộ, noindex, chuyển hướng) + Search Console + bản đồ từ khóa → điểm SEO và danh sách lỗi theo mức. Thêm url để xem 1 trang. Dùng trước mọi việc sửa website.",
      input_schema: S({ url: str("chỉ xem 1 trang (tùy chọn)") }),
      run: (i) => t.db(async (c) => {
        const cfg = wpAdminConfig();
        if (!cfg) return { loi: "Máy chủ chưa có tài khoản WordPress kmc-ai" };
        let site: Site;
        try { site = await fetchSite(cfg); } catch (e) { return { loi: e instanceof WpAdminError ? e.message : String(e).slice(0, 200) }; }
        const gsc = ((await c.query("select value from kmc.org_settings where key = 'gsc_top_queries'")).rows[0]?.value?.rows ?? null) as GscQuery[] | null;
        const targets = ((await c.query("select value from kmc.org_settings where key = 'seo_keyword_map'")).rows[0]?.value?.items ?? null) as KeywordTarget[] | null;
        const a = auditSite(site, { gsc, targets });
        const s = await webSettings(c);
        const recent = (await c.query("select id, kind, target_url, status, reason, created_at from kmc.web_changes order by created_at desc limit 10")).rows;
        if (typeof i.url === "string" && i.url) {
          const want = i.url.replace(/\/?$/, "/").toLowerCase();
          const page = site.items.find((x) => x.link.toLowerCase() === want || x.link.toLowerCase().endsWith(new URL(want, "https://kavix.vn").pathname));
          return page ? { trang: page, loi: a.issues.filter((x) => x.url === page.link) } : { loi: "Không có trang này (chỉ trang/bài đang đăng)" };
        }
        return { diem: a.score, ghi_chu_thang_diem: a.scale_note, so_loi: a.counts, loi: a.issues.slice(0, 40), tu_khoa: a.keywords, search_console: a.search_console,
          trang: site.items.map((x) => ({ id: x.id, loai: x.type, url: x.link, tieu_de: x.title, tu_khoa_chinh: x.seo.focus_keyword, so_chu: x.words, noindex: x.seo.robots.includes("noindex") })),
          chuyen_huong: site.redirects, che_do: s, thay_doi_gan_day: recent, ban_do_tu_khoa: targets ?? "chưa có — lập bằng ban_do_tu_khoa" };
      }) },
    { name: "ban_do_tu_khoa", description: "Bản đồ từ khóa → trang đích của kavix.vn (mỗi từ khóa đúng 1 URL, tránh tự tranh hạng). xem: đọc. cap_nhat: ghi đè cả danh sách. Lượng tìm kiếm phải lấy từ nguồn thật (Keyword Planner/GSC), thiếu ghi null.",
      input_schema: S({ hanh_dong: { type: "string", enum: ["xem", "cap_nhat"] }, muc: { type: "array", items: { type: "object", properties: { keyword: { type: "string" }, volume: { type: ["number", "null"] }, intent: { type: "string", enum: ["mua", "san_pham", "kien_thuc", "thuong_hieu"] }, url: { type: "string" }, source: { type: "string" } }, required: ["keyword", "intent", "url"] } }, ly_do: str("vì sao đổi") }, ["hanh_dong"]),
      run: (i) => t.db(async (c) => {
        const cur = (await c.query("select value from kmc.org_settings where key = 'seo_keyword_map'")).rows[0]?.value ?? null;
        if (i.hanh_dong !== "cap_nhat") return cur ?? { items: [] };
        const items = (Array.isArray(i.muc) ? i.muc : []) as KeywordTarget[];
        const seen = new Map<string, string>();
        for (const x of items) {
          const k = x.keyword.trim().toLowerCase();
          if (seen.has(k) && seen.get(k) !== x.url) return { tu_choi: `Từ khóa "${x.keyword}" gán cho 2 URL — mỗi từ khóa chỉ 1 trang đích` };
          seen.set(k, x.url);
        }
        return dryOr("ban_do_tu_khoa", `Cập nhật bản đồ từ khóa (${items.length} từ khóa)`, async () => {
          await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'seo_keyword_map',$2,'approved',$3)
            on conflict (org_id, key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [t.orgId, JSON.stringify({ items, updated_at: new Date().toISOString(), reason: i.ly_do ?? null }), t.actor]);
          ev({ tool: "ban_do_tu_khoa", status: "done", detail: `Cập nhật bản đồ từ khóa: ${items.length} từ khóa` });
          return { da_luu: items.length };
        });
      }) },
    { name: "sua_seo_trang", description: "Sửa tiêu đề SEO (≤ 60–70 ký tự), mô tả (≤ 155) hoặc từ khóa chính Rank Math của 1 trang/bài kavix.vn. Tự áp, có lưu giá trị cũ để hoàn tác; giới hạn số lần/ngày. Lấy id từ xem_website_chi_tiet.",
      input_schema: S({ id: num("id trang/bài WordPress"), url: str("url trang (để ghi sổ)"), tieu_de: str("tiêu đề SEO mới"), mo_ta: str("mô tả SEO mới"), tu_khoa_chinh: str("từ khóa chính"), ly_do: str("lỗi/căn cứ (từ khóa, GSC)") }, ["id", "ly_do"]),
      run: (i) => t.db(async (c) => dryOr("sua_seo_trang", `Sửa SEO trang #${i.id}: ${clip(i.tieu_de ?? i.mo_ta ?? i.tu_khoa_chinh, 120)}`, async () => {
        const fields = { ...(i.tieu_de !== undefined ? { title: String(i.tieu_de) } : {}), ...(i.mo_ta !== undefined ? { description: String(i.mo_ta) } : {}), ...(i.tu_khoa_chinh !== undefined ? { focus_keyword: String(i.tu_khoa_chinh) } : {}) };
        const r = await applySeoMeta(c, { orgId: t.orgId, actor: t.actor, taskId: t.taskId }, { wpId: Number(i.id), url: typeof i.url === "string" ? i.url : undefined, fields, reason: String(i.ly_do) });
        ev("da_sua" in r ? { tool: "sua_seo_trang", status: "done", detail: `Sửa SEO ${i.url ?? `#${i.id}`} (mã ${r.ma_thay_doi})` } : { tool: "sua_seo_trang", status: "refused", detail: `Không sửa SEO #${i.id}: ${clip(r.tu_choi, 160)}` });
        return r;
      })) },
    { name: "sua_noi_dung_trang", description: "Sửa MỘT đoạn nội dung của 1 trang/bài kavix.vn: doan_cu phải chép nguyên văn (kể cả thẻ HTML/shortcode) và chỉ khớp 1 chỗ. Dùng để thêm liên kết nội bộ, sửa H1 thành H2, thêm alt ảnh, bổ sung đoạn văn. Chặn thông số chưa có claim đã duyệt, chặn script/iframe/form. Tự áp, hoàn tác được.",
      input_schema: S({ id: num("id WordPress"), loai: { type: "string", enum: ["page", "post"] }, doan_cu: str("đoạn hiện có (nguyên văn)"), doan_moi: str("đoạn thay vào"), ly_do: str("vì sao sửa") }, ["id", "loai", "doan_cu", "doan_moi", "ly_do"]),
      run: (i) => t.db(async (c) => dryOr("sua_noi_dung_trang", `Sửa nội dung ${i.loai} #${i.id}: ${clip(i.ly_do, 120)}`, async () => {
        const r = await applyContentEdit(c, { orgId: t.orgId, actor: t.actor, taskId: t.taskId }, { wpId: Number(i.id), wpType: i.loai === "post" ? "post" : "page", find: String(i.doan_cu), replace: String(i.doan_moi), reason: String(i.ly_do) });
        ev("da_sua" in r ? { tool: "sua_noi_dung_trang", status: "done", detail: `Sửa nội dung ${r.url} (mã ${r.ma_thay_doi}): ${clip(i.ly_do, 120)}` } : { tool: "sua_noi_dung_trang", status: "refused", detail: `Không sửa #${i.id}: ${clip(r.tu_choi, 160)}` });
        return r;
      })) },
    { name: "de_xuat_chuyen_huong", description: "Đề xuất chuyển hướng 301 trong kavix.vn (gộp trang trùng, đổi URL). Tạo phiếu CEO duyệt; duyệt xong KMC tự áp. Không tự áp.",
      input_schema: S({ tu: str("URL cũ"), den: str("URL đích"), ly_do: str("căn cứ: trang trùng nào, giữ trang nào, vì sao") }, ["tu", "den", "ly_do"]),
      run: (i) => t.db(async (c) => dryOr("de_xuat_chuyen_huong", `Xin duyệt 301 ${i.tu} → ${i.den}`, async () => {
        const r = await proposeRedirect(c, { orgId: t.orgId, actor: t.actor, taskId: t.taskId }, { from: String(i.tu), to: String(i.den), reason: String(i.ly_do) });
        ev("phieu" in r ? { tool: "de_xuat_chuyen_huong", status: "approval", detail: `Xin anh duyệt 301 ${i.tu} → ${i.den}`, link: `${base}/approvals/${r.phieu}`, approvalId: r.phieu } : { tool: "de_xuat_chuyen_huong", status: "refused", detail: `Không đề xuất 301: ${clip(r.tu_choi, 160)}` });
        return r;
      })) },
    { name: "hoan_tac_web", description: "Hoàn tác 1 thay đổi website đã áp (mã thay đổi từ xem_website_chi_tiet / kết quả sửa).",
      input_schema: S({ ma_thay_doi: str("mã thay đổi"), ly_do: str("vì sao hoàn tác") }, ["ma_thay_doi", "ly_do"]),
      run: (i) => t.db(async (c) => dryOr("hoan_tac_web", `Hoàn tác thay đổi web ${i.ma_thay_doi}`, async () => {
        const r = await rollbackChange(c, { orgId: t.orgId, actor: t.actor, taskId: t.taskId }, String(i.ma_thay_doi), String(i.ly_do));
        ev("da_hoan_tac" in r ? { tool: "hoan_tac_web", status: "done", detail: `Hoàn tác thay đổi ${i.ma_thay_doi}` } : { tool: "hoan_tac_web", status: "refused", detail: `Không hoàn tác: ${clip(r.tu_choi, 160)}` });
        return r;
      })) },

    /* ------------------------------ LÀM ------------------------------ */
    { name: "giao_viec", description: `Giao một chuỗi việc cho Agent (Paperclip/engine thực thi, báo kết quả về đây). Quy trình:\n${Object.entries(ASSIGNABLE).map(([k, v]) => `- ${k}: ${v.desc}. Tham số: ${v.params}. ~${v.costVnd} đ AI`).join("\n")}\nKhông tạo trùng việc đang chạy; tôn trọng hạn mức AI ngày.`,
      input_schema: S({ quy_trinh: { type: "string", enum: Object.keys(ASSIGNABLE) }, tham_so: { type: "object", additionalProperties: true }, ly_do: str("vì sao giao việc này, đo kết quả bằng gì") }, ["quy_trinh", "ly_do"]),
      run: async (i) => {
        const wf = String(i.quy_trinh); const p = (i.tham_so ?? {}) as Record<string, unknown>;
        const miss = (REQUIRED[wf] ?? []).filter((k) => p[k] === undefined || String(p[k]).trim() === "");
        if (miss.length) return { tu_choi: `Thiếu tham số: ${miss.join(", ")}` };
        return t.db(async (c) => {
          if (wf === "W03" && typeof p.keyword === "string") {
            // 18/12/2026: kavix.vn có 3 URL cùng nhắm "cáp chống cháy là gì" → tự tranh hạng. Mỗi từ khóa chỉ 1 trang: đã có bài/trang đích thì sửa bài đó.
            const same = await sameTopic(c, p.keyword);
            if (same) {
              ev({ tool: "giao_viec", status: "refused", detail: `Không viết bài "${clip(p.keyword, 80)}": trùng ${same}` });
              return { tu_choi: `Từ khóa "${p.keyword}" đã có trang/bài: ${same}. Viết thêm sẽ tự tranh hạng — sửa/bổ sung trang đó bằng sua_noi_dung_trang, hoặc chọn từ khóa khác theo ban_do_tu_khoa.` };
            }
          }
          const dup = (await c.query(`select root_id from kmc.tasks where workflow_id = $1 and id = root_id and status in ('queued','running','blocked','needs_review') and input_json @> $2::jsonb and created_at > now() - interval '7 days' limit 1`,
            [wf, JSON.stringify(Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === "string" || typeof v === "number")))])).rows[0];
          if (dup) { ev({ tool: "giao_viec", status: "duplicate", detail: `${WORKFLOWS[wf].name}: đã có việc y hệt đang chạy — dùng lại`, link: `${base}/tasks/${dup.root_id}`, rootId: dup.root_id, workflowId: wf }); return { trung: true, viec_dang_chay: dup.root_id }; }
          const spent = Number((await c.query(`select coalesce(sum(cost_vnd),0) v from kmc.llm_calls where (created_at at time zone 'Asia/Ho_Chi_Minh')::date = (now() at time zone 'Asia/Ho_Chi_Minh')::date`)).rows[0].v);
          const cap = Number((await c.query(`select limit_amount from kmc.budgets where scope = 'ai:day' order by period_start desc limit 1`)).rows[0]?.limit_amount ?? 70000);
          if (spent + ASSIGNABLE[wf].costVnd > cap) return { tu_choi: `Hạn mức AI hôm nay còn ${Math.round(cap - spent).toLocaleString("vi-VN")} đ, không đủ cho việc này — đề xuất chạy ngày mai hoặc CEO nâng hạn mức` };
          const label = `${WORKFLOWS[wf].name}${p.keyword ? ` "${p.keyword}"` : p.province ? ` (${p.province})` : ""}`;
          if (t.dry) { ev({ tool: "giao_viec", status: "dry", detail: `Giao: ${label} — ${clip(i.ly_do, 200)}`, workflowId: wf }); return { ...DRY }; }
          const run = await createWorkflowRun(c, { orgId: t.orgId, workflowId: wf, params: { ...p, priority: "ceo", ...(t.threadId ? { thread_id: t.threadId } : {}) }, createdBy: "agent:A01", ownerUserId: t.ownerUserId,
            runKey: `a01:${t.taskId}:${wf}:${sha256(JSON.stringify(p)).slice(0, 10)}`, title: WORKFLOWS[wf].name });
          await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [t.taskId, run.rootId]);
          ev({ tool: "giao_viec", status: "done", detail: `Đã giao: ${label}`, link: `${base}/tasks/${run.rootId}`, rootId: run.rootId, workflowId: wf });
          return { da_giao: true, task_id: run.rootId, han: (await c.query("select max(due_at) d from kmc.tasks where root_id = $1", [run.rootId])).rows[0].d };
        });
      } },
    { name: "chay_lai_viec", description: "Cho một việc đang bị chặn/lỗi/chờ xem lại chạy lại, kèm chỉ đạo sửa cụ thể (Agent nhận được chỉ đạo).",
      input_schema: S({ task_id: str("mã việc"), chi_dao: str("chỉ đạo sửa cụ thể") }, ["task_id", "chi_dao"]),
      run: (i) => t.db(async (c) => {
        const x = (await c.query("select id, title, status from kmc.tasks where id = $1", [i.task_id])).rows[0];
        if (!x) return { loi: "Không tìm thấy việc" };
        if (!["blocked", "failed", "needs_review"].includes(x.status)) return { tu_choi: `Việc đang ở trạng thái ${x.status}, không cần chạy lại` };
        return dryOr("chay_lai_viec", `Chạy lại "${x.title}" kèm chỉ đạo: ${clip(i.chi_dao, 200)}`, async () => {
          await c.query(`update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = 'A01 chỉ đạo chạy lại',
              input_json = jsonb_set(input_json, '{ceo_notes}', coalesce(input_json->'ceo_notes','[]'::jsonb) || to_jsonb($2::text)) where id = $1`, [x.id, String(i.chi_dao).slice(0, 1500)]);
          await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1 union select d.task_id from kmc.task_dependencies d join down on d.depends_on_id = down.id)
            update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [x.id]);
          ev({ tool: "chay_lai_viec", status: "done", detail: `Cho chạy lại "${clip(x.title, 90)}" kèm chỉ đạo sửa`, link: `${base}/tasks/${x.id}` });
          return { da_chay_lai: true };
        });
      }) },
    { name: "dung_viec", description: "Dừng/hủy một chuỗi việc không còn tạo giá trị.",
      input_schema: S({ task_id: str("mã việc"), ly_do: str("lý do") }, ["task_id", "ly_do"]),
      run: (i) => t.db(async (c) => {
        const x = (await c.query("select id, title from kmc.tasks where id = $1", [i.task_id])).rows[0];
        if (!x) return { loi: "Không tìm thấy việc" };
        return dryOr("dung_viec", `Dừng "${x.title}": ${i.ly_do}`, async () => {
          const n = await cancelTree(c, x.id, "agent:A01");
          ev({ tool: "dung_viec", status: "done", detail: `Đã dừng "${clip(x.title, 90)}" (${n} bước) — ${clip(i.ly_do, 160)}` });
          return { da_dung: n };
        });
      }) },
    { name: "quang_cao", description: "Thay đổi quảng cáo Google/Facebook. Tạm dừng và từ khóa phủ định: làm ngay. Bật chạy, đổi ngân sách ngày, tạo chiến dịch Google F120 (tạo ở trạng thái tạm dừng): tạo phiếu CEO duyệt, chỉ có hiệu lực khi CEO duyệt. Không bao giờ vượt trần ngân sách CEO đã duyệt.",
      input_schema: S({ nen_tang: { type: "string", enum: ["google", "facebook"] }, hanh_dong: { type: "string", enum: ["tam_dung", "bat", "doi_ngan_sach", "tu_khoa_phu_dinh", "tao_chien_dich_f120"] },
        ma_chien_dich: str("mã chiến dịch/nhóm/mẫu (lấy từ xem_quang_cao)"), ngan_sach_ngay: num("đ/ngày"), gia_thau_toi_da: num("đ/lượt bấm, cho tao_chien_dich_f120"), tu_khoa: { type: "array", items: { type: "string" } }, ly_do: str("căn cứ") }, ["nen_tang", "hanh_dong", "ly_do"]),
      run: (i) => t.db(async (c) => adTool(c, t, i, ev)) },
    { name: "giao_nguoi", description: "Giao việc cho người (Sales, CEO, Marketing, Kỹ thuật BMT, người thiết kế) kèm hạn và kết quả cần có; người nhận được thông báo trong KMC. Không có người quản trị web: việc website A01 tự làm bằng công cụ web.",
      input_schema: S({ vai_tro: { type: "string", enum: ["sales", "ceo", "marketing", "ky_thuat", "thiet_ke", "quan_tri_web"] }, viec: str("việc cần làm"), han: str("hạn"), ket_qua_can_co: str("đầu ra cụ thể") }, ["vai_tro", "viec"]),
      run: (i) => t.db(async (c) => {
        // 18/12/2026: KMC không có người giữ vai trò quản trị web — giao cho vai trò này từng rơi ngược về thông báo của CEO và việc không ai làm.
        if (i.vai_tro === "quan_tri_web") {
          ev({ tool: "giao_nguoi", status: "refused", detail: `Không giao "quản trị web" (không có người giữ vai trò này): ${clip(i.viec, 140)}` });
          return { tu_choi: "KMC không có người quản trị web. Việc SEO/nội dung/tiêu đề/liên kết/301 trên kavix.vn: A01 tự làm bằng xem_website_chi_tiet, sua_seo_trang, sua_noi_dung_trang, de_xuat_chuyen_huong. Việc cần quyền cao hơn (cài plugin, sửa giao diện, tốc độ máy chủ, GTM): xin_ceo_quyet, nêu rõ việc và người đề xuất làm." };
        }
        const what = clip(i.viec, 2000);
        const label = { sales: "Sales", ceo: "anh", marketing: "Marketing", ky_thuat: "Kỹ thuật BMT", thiet_ke: "người thiết kế", quan_tri_web: "quản trị web" }[String(i.vai_tro)] ?? String(i.vai_tro);
        return dryOr("giao_nguoi", `Giao ${label}: ${what}${i.han ? ` (hạn ${i.han})` : ""}`, async () => {
          const roles = i.vai_tro === "ceo" ? ["ceo"] : i.vai_tro === "sales" ? ["sales", "ceo"] : i.vai_tro === "ky_thuat" ? ["technical", "ceo"] : ["marketing", "ceo"];
          const khoa = `a01:${t.taskId}:${sha256(what).slice(0, 10)}`;
          await notifyRoles(c, t.orgId, roles, "a01_assign", `A01 giao việc: ${clip(what, 90)}`, `${what}${i.han ? ` — hạn ${i.han}` : ""}${i.ket_qua_can_co ? ` — cần có: ${i.ket_qua_can_co}` : ""}`, `/tasks/${t.taskId}`, khoa);
          ev({ tool: "giao_nguoi", status: "human", detail: `Giao ${label}: ${what}${i.han ? ` (hạn ${i.han})` : ""}` });
          // Khóa thông báo (notifications.dedupe_key bắt đầu bằng khóa này) để A02 đối chiếu việc giao với nhiệm vụ.
          return { da_giao: true, khoa_thong_bao: khoa };
        });
      }) },
    { name: "xin_ceo_quyet", description: "Đưa một quyết định vượt thẩm quyền A01 (ngân sách, giá/chiết khấu/chính sách, liên hệ khách ngoài phạm vi, rủi ro pháp lý/thương hiệu) vào mục Phê duyệt, kèm phương án và khuyến nghị.",
      input_schema: S({ van_de: str("cần quyết gì"), phuong_an: { type: "array", items: { type: "string" } }, khuyen_nghi: str("em khuyến nghị gì, vì sao") }, ["van_de", "khuyen_nghi"]),
      run: (i) => t.db(async (c) => dryOr("xin_ceo_quyet", `Xin anh quyết: ${i.van_de}`, async () => {
        const scope = { van_de: i.van_de, phuong_an: i.phuong_an ?? [], khuyen_nghi: i.khuyen_nghi };
        const ap = await requestApproval(c, { orgId: t.orgId, actionType: "escalation", targetType: "task", targetId: t.taskId, hash: sha256(JSON.stringify(scope)), scope, summary: `A01 xin quyết: ${String(i.van_de).slice(0, 180)}`, requestedByAgent: "A01", ttlHours: 24 * 7 });
        ev({ tool: "xin_ceo_quyet", status: "approval", detail: `Xin anh quyết: ${clip(i.van_de, 200)} — khuyến nghị: ${clip(i.khuyen_nghi, 200)}`, link: `${base}/approvals/${ap.id}`, approvalId: ap.id });
        return { da_gui: true, phieu: ap.id };
      })) },
    { name: "ghi_nho", description: "Ghi vào bộ nhớ dài hạn: chỉ đạo/quyết định/mục tiêu CEO vừa chốt (nguon=ceo), chiến lược A01 áp dụng, bài học, phản hồi. Bài học A01 tự rút ra ở trạng thái chờ kiểm chứng.",
      input_schema: S({ loai: { type: "string", enum: ["decision", "principle", "strategy", "lesson", "feedback", "knowledge", "mistake"] }, noi_dung: str("nội dung"), nguon: { type: "string", enum: ["ceo", "a01", "sales", "customer"] }, danh_gia_sau_ngay: num("hẹn ngày đánh giá kết quả (cho decision/strategy)") }, ["loai", "noi_dung", "nguon"]),
      run: (i) => t.db(async (c) => dryOr("ghi_nho", `Ghi nhớ: ${clip(i.noi_dung, 160)}`, async () => {
        const r = await remember(c, t.orgId, { kind: i.loai as "decision", text: String(i.noi_dung), source: i.nguon as "ceo", by: "agent:A01", taskId: t.taskId, sourceRef: `task:${t.taskId}`,
          reviewInDays: ["decision", "strategy"].includes(String(i.loai)) ? Number(i.danh_gia_sau_ngay ?? 14) : null });
        ev({ tool: "ghi_nho", status: "done", detail: `Đã ghi nhớ: ${clip(i.noi_dung, 160)}` });
        return { id: r.id };
      })) },
    { name: "danh_gia_quyet_dinh", description: "Ghi kết quả thật của một quyết định/chiến lược trong bộ nhớ (id từ tim_bo_nho) và bài học rút ra.",
      input_schema: S({ id: str("id mục bộ nhớ"), ket_qua: str("kết quả thật, có số"), danh_gia: { type: "string", enum: ["good", "bad", "mixed", "unknown"] }, bai_hoc: str("bài học (nếu có)") }, ["id", "ket_qua", "danh_gia"]),
      run: (i) => t.db(async (c) => dryOr("danh_gia_quyet_dinh", `Đánh giá quyết định: ${i.ket_qua}`, async () => {
        await recordOutcome(c, String(i.id), String(i.ket_qua), i.danh_gia as "good");
        if (i.bai_hoc) await remember(c, t.orgId, { kind: i.danh_gia === "bad" ? "mistake" : "lesson", text: String(i.bai_hoc), source: "a01", by: "agent:A01", evidence: [`exec_memory:${i.id}`], taskId: t.taskId });
        ev({ tool: "danh_gia_quyet_dinh", status: "done", detail: `Đã ghi kết quả quyết định: ${clip(i.ket_qua, 160)}` });
        return { ok: true };
      })) },
  ], t);
}

async function adTool(c: PoolClient, t: ToolCtx, i: Record<string, unknown>, ev: (e: Evidence) => Evidence): Promise<unknown> {
  const base = appUrl();
  const platform: Platform = i.nen_tang === "facebook" ? "meta" : "google";
  const pname = platform === "google" ? "Google" : "Facebook";
  const act = String(i.hanh_dong);
  const target = i.ma_chien_dich ? String(i.ma_chien_dich).replace(/\D/g, "") : null;
  const daily = i.ngan_sach_ngay ? Math.round(Number(i.ngan_sach_ngay)) : null;
  const why = clip(i.ly_do, 600);
  if (act === "tao_chien_dich_f120" && platform !== "google") return { tu_choi: "Mẫu chiến dịch F120 chỉ có cho Google" };
  const camp = target ? (await c.query("select name, status, meta from kmc.ad_entities where platform = $1 and external_id = $2 limit 1", [platform, target])).rows[0] : null;
  if (act !== "tao_chien_dich_f120" && !camp) return { tu_choi: `Không tìm thấy ${pname} ${target ?? "(thiếu mã)"} — dùng xem_quang_cao để lấy mã` };
  if (daily !== null && ["bat", "doi_ngan_sach", "tao_chien_dich_f120"].includes(act)) {
    const caps = await adCaps(c, platform);
    if (caps.day === null) return { tu_choi: `Chưa có trần ngân sách ngày ${pname} — cần CEO đặt` };
    if (daily > caps.day) return { tu_choi: `${daily.toLocaleString("vi-VN")} đ/ngày vượt trần ${caps.day.toLocaleString("vi-VN")} đ/ngày CEO đã duyệt — dùng xin_ceo_quyet nếu cần nâng trần` };
  }
  const run = async <T,>(detail: string, fn: () => Promise<T>) => {
    if (t.dry) { ev({ tool: "quang_cao", status: "dry", detail }); return { ...DRY, se_lam: detail }; }
    return fn();
  };
  switch (act) {
    case "tam_dung":
      return run(`Tạm dừng ${pname} "${camp.name}"`, async () => {
        await proposeAdAction(c, t.orgId, { platform, kind: "pause", target, reason: `A01: ${why}`, by: "agent:A01" });
        ev({ tool: "quang_cao", status: "done", detail: `Đã lệnh tạm dừng ${pname} "${camp.name}" (thực hiện trong 1–2 phút)`, link: `${base}/ads` });
        return { da_lenh: true };
      });
    case "tu_khoa_phu_dinh": {
      if (platform !== "google") return { tu_choi: "Từ khóa phủ định chỉ áp dụng Google" };
      const words = [...new Set(((i.tu_khoa as string[] | undefined) ?? []).map((x) => String(x).trim()).filter((x) => x.length >= 2))].slice(0, 30);
      if (!words.length) return { tu_choi: "Thiếu tu_khoa" };
      return run(`Thêm ${words.length} từ khóa phủ định cho "${camp.name}": ${words.join(", ")}`, async () => {
        for (const text of words) await proposeAdAction(c, t.orgId, { platform, kind: "add_negative_keyword", target, payload: { text: text.slice(0, 80) }, reason: `A01: ${why}`, by: "agent:A01" });
        ev({ tool: "quang_cao", status: "done", detail: `Đã thêm ${words.length} từ khóa phủ định cho "${camp.name}": ${words.join(", ")}` });
        return { da_them: words.length };
      });
    }
    case "bat": {
      if (["ENABLED", "ACTIVE"].includes(camp.status)) return { tu_choi: `"${camp.name}" đang chạy rồi` };
      const d = daily ?? await campaignDailyBudget(c, platform, target);
      if (!(d > 0)) return { tu_choi: `"${camp.name}" chưa có ngân sách ngày` };
      return run(`Phiếu bật ${pname} "${camp.name}" ${d.toLocaleString("vi-VN")} đ/ngày (chờ CEO duyệt)`, async () => {
        const x = await proposeAdAction(c, t.orgId, { platform, kind: "enable", target, dailyBudgetVnd: d, reason: `Bật "${camp.name}" ${d.toLocaleString("vi-VN")} đ/ngày. ${why}`, by: "agent:A01" });
        ev({ tool: "quang_cao", status: "approval", detail: `Phiếu bật ${pname} "${camp.name}" ${d.toLocaleString("vi-VN")} đ/ngày — chạy ngay khi anh duyệt`, link: x.approvalId ? `${base}/approvals/${x.approvalId}` : `${base}/ads`, approvalId: x.approvalId ?? undefined });
        return { phieu_duyet: x.approvalId, trung: x.duplicate };
      });
    }
    case "doi_ngan_sach": {
      if (daily === null) return { tu_choi: "Thiếu ngan_sach_ngay" };
      let payload: Record<string, unknown> = {};
      if (platform === "google") { const bid = (camp.meta as { budget_id?: string } | null)?.budget_id; if (!bid) return { tu_choi: "Chưa có mã ngân sách chiến dịch (chờ đồng bộ)" }; payload = { budget_id: bid }; }
      return run(`Phiếu đổi ngân sách ${pname} "${camp.name}" → ${daily.toLocaleString("vi-VN")} đ/ngày`, async () => {
        const x = await proposeAdAction(c, t.orgId, { platform, kind: "set_daily_budget", target, dailyBudgetVnd: daily, payload, reason: `Đổi ngân sách "${camp.name}" thành ${daily.toLocaleString("vi-VN")} đ/ngày. ${why}`, by: "agent:A01" });
        ev({ tool: "quang_cao", status: "approval", detail: `Phiếu đổi ngân sách ${pname} "${camp.name}" → ${daily.toLocaleString("vi-VN")} đ/ngày`, link: x.approvalId ? `${base}/approvals/${x.approvalId}` : `${base}/ads`, approvalId: x.approvalId ?? undefined });
        return { phieu_duyet: x.approvalId };
      });
    }
    case "tao_chien_dich_f120": {
      const dup = (await c.query(`select name, status, external_id from kmc.ad_entities where platform = 'google' and level = 'campaign'
          and name ilike '%F120%' and coalesce(status,'') <> 'REMOVED' limit 1`)).rows[0];
      if (dup) return { tu_choi: `Đã có chiến dịch Google "${dup.name}" (mã ${dup.external_id}, ${dup.status}). Không tạo trùng: dùng bat hoặc doi_ngan_sach trên chiến dịch này.` };
      const pend = (await c.query(`select id from kmc.approvals where status = 'pending' and action_type = 'ads_change' and scope->>'kind' = 'create_campaign' and scope->>'platform' = 'google' limit 1`)).rows[0];
      if (pend) return { tu_choi: `Đã có phiếu tạo chiến dịch Google đang chờ CEO duyệt: ${base}/approvals/${pend.id}` };
      const plan = f120SearchPlan({ dailyBudgetVnd: daily ?? undefined, maxCpcVnd: i.gia_thau_toi_da ? Number(i.gia_thau_toi_da) : undefined });
      return run(`Phiếu tạo chiến dịch Google F120 (tạm dừng): ${clip(planSummary(plan), 200)}`, async () => {
        const x = await proposeAdAction(c, t.orgId, { platform: "google", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason: planSummary(plan), by: "agent:A01" });
        ev({ tool: "quang_cao", status: "approval", detail: "Phiếu tạo chiến dịch Google F120 (tạo ở trạng thái tạm dừng)", link: x.approvalId ? `${base}/approvals/${x.approvalId}` : `${base}/ads`, approvalId: x.approvalId ?? undefined });
        return { phieu_duyet: x.approvalId, ke_hoach: planSummary(plan) };
      });
    }
  }
  return { tu_choi: "Hành động không hỗ trợ" };
}

/** Tài khoản Meta cho A01, đã diễn giải. "balance" của Meta là số chi CHƯA THANH TOÁN (nợ tới kỳ thanh toán), không phải số dư còn lại:
 *  13/12/2026 A01 đọc balance 25.531 đ thành "số dư sắp hết" trong khi giới hạn chi tài khoản 820.033 đ, đã chi 145.878 đ (CEO đối chiếu Ads Manager). */
export function metaAccountView(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object") return null;
  const a = v as { at?: string; account_status?: number; disable_reason?: number; balance?: string; amount_spent?: string; spend_cap?: string; currency?: string; funding_source_details?: unknown; error?: string };
  if (a.error) return { loi_doc_tai_khoan: a.error, doc_luc: a.at ?? null };
  const num = (x?: string) => (x === undefined || x === null || x === "" ? null : Number(x));
  const cap = num(a.spend_cap), spent = num(a.amount_spent);
  return {
    doc_luc: a.at ?? null,
    trang_thai: a.account_status === 1 ? "đang hoạt động" : `không hoạt động (mã ${a.account_status ?? "N/A"}, lý do ${a.disable_reason ?? "N/A"})`,
    co_phuong_thuc_thanh_toan: Boolean(a.funding_source_details),
    gioi_han_chi_tai_khoan: cap && cap > 0 ? cap : "không đặt giới hạn",
    da_chi_tinh_vao_gioi_han: spent,
    con_lai_truoc_gioi_han: cap && cap > 0 && spent !== null ? Math.max(0, cap - spent) : "chưa xác định (không đặt giới hạn)",
    chi_chua_thanh_toan: num(a.balance),
    giai_thich: "chi_chua_thanh_toan (balance của Meta) là khoản đã chi chờ thanh toán, KHÔNG phải số dư còn lại. Chỉ cảnh báo hết tiền khi con_lai_truoc_gioi_han thấp hoặc trạng thái/phương thức thanh toán có vấn đề.",
    tien_te: a.currency ?? "VND",
  };
}
