/* KMC V2 — Hồ sơ năng lực 11 chức danh: nhiệm vụ, công cụ thực thi, quyền hạn, KPI (đo bằng SQL), ngân sách AI, tiêu chí nghiệm thu.
   Cấu hình chạy (bật/tắt, model, trần chi/ngày, số lần gọi tối đa) nằm ở kmc.agent_configs; file này là phần "hợp đồng công việc".
   Nhiều chức danh chạy bằng code/SQL (0 đồng AI); AI chỉ dùng khi phải viết hoặc đọc văn bản. */
import type { PoolClient } from "pg";

export interface Charter {
  id: string; role: string; capability: string; mission: string;
  tools: string[];            // quy trình / hàm thật đang chạy
  authority: string[];        // được tự làm
  needs_approval: string[];   // phải xin duyệt
  kpi: { key: string; label: string }[];
  acceptance: string[];
  ai: "none" | "cheap" | "strong";
  status_note?: string;       // vì sao đang tắt / chỉ chạy bằng code
}

export const CHARTERS: Charter[] = [
  { id: "A01", role: "Giám đốc Marketing AI", capability: "Điều hành, kế hoạch, ngân sách", mission: "Chuyển mục tiêu kinh doanh thành kế hoạch tháng/tuần, giao việc, theo dõi KPI, tự xử lý vướng mắc trong quyền, báo CEO theo ngoại lệ.",
    tools: ["engine 15 phút (src/core/engine)", "kế hoạch tuần (plan.ts)", "W10 lập kế hoạch theo yêu cầu", "W13 tối ưu chiến dịch", "W09 báo cáo CEO", "giám sát sức khỏe"],
    authority: ["Tạo/giao việc cho chức danh", "Mở W03 khi bài viết chậm nhịp (trong trần ngày)", "Tạm tắt bước AI tùy chọn khi chi vượt nhịp", "Đăng bài kavix.vn đã qua QA (CEO cho phép 06–07/12)", "Chạy lại việc lỗi tạm thời (≤ 2 lần)"],
    needs_approval: ["Ngân sách / bật–dừng quảng cáo", "Liên hệ khách", "Giá, chiết khấu", "Gửi ra ngoài"],
    kpi: [{ key: "self_handled", label: "Tỉ lệ tự xử lý" }, { key: "plans", label: "Kế hoạch tuần đã lập" }],
    acceptance: ["Ngày không có việc: 0 lần gọi AI", "Mỗi tuần đúng 1 kế hoạch", "Việc vượt quyền luôn thành approval"], ai: "cheap" },
  { id: "A02", role: "Nghiên cứu thị trường", capability: "Market Intelligence", mission: "Thu thập dữ kiện có nguồn về nhu cầu theo tỉnh/ngành.",
    tools: ["W01 nghiên cứu"], authority: ["Đọc trang công khai có URL"], needs_approval: [], kpi: [{ key: "tasks_ok", label: "Bản nghiên cứu đạt QA" }],
    acceptance: ["Mọi nhận định có URL + ngày", "Tách dữ kiện và suy luận"], ai: "cheap" },
  { id: "A03", role: "SEO", capability: "SEO & Content (từ khóa, brief)", mission: "Chọn từ khóa từ Search Console, lập brief không trùng.",
    tools: ["W03 brief", "Search Console"], authority: ["Chọn từ khóa, lập brief"], needs_approval: ["Thay đổi SEO kỹ thuật trên website"],
    kpi: [{ key: "gsc_clicks", label: "Click Search Console 30 ngày" }, { key: "articles", label: "Bài đăng 30 ngày" }], acceptance: ["Brief có từ khóa, ý định, CTA, URL đích"], ai: "cheap" },
  { id: "A04", role: "Biên tập nội dung", capability: "SEO & Content (viết)", mission: "Viết bài chỉ dùng claim đã duyệt; sửa theo QA tại chỗ.",
    tools: ["W03 draft/revise"], authority: ["Viết, sửa nháp"], needs_approval: [], kpi: [{ key: "qa_first_pass", label: "Đạt QA ngay lần đầu" }, { key: "tokens_per_article", label: "Token/bài" }],
    acceptance: ["100% thông số KAVIX lấy từ claim đã duyệt", "Token/bài ≤ 50% số gốc 42.559"], ai: "strong" },
  { id: "A05", role: "Sáng tạo & video", capability: "Creative & Video", mission: "Soạn kịch bản video, ý tưởng hình ảnh cho kênh đã cấp quyền.",
    tools: [], authority: ["Soạn nháp"], needs_approval: ["Mọi nội dung đăng ngoài kavix.vn"], kpi: [], acceptance: ["Chỉ nháp, người duyệt"], ai: "cheap",
    status_note: "Tắt: chưa có kênh video/mạng xã hội được cấp quyền. Bật khi có token kênh." },
  { id: "A06", role: "Mạng xã hội", capability: "Social Media", mission: "Lịch đăng và nháp bài Facebook/Zalo/TikTok.",
    tools: [], authority: ["Soạn nháp"], needs_approval: ["Đăng bài mạng xã hội"], kpi: [], acceptance: ["Không tự đăng"], ai: "cheap",
    status_note: "Tắt: chưa có token Facebook/Zalo/TikTok (integrations = not_configured)." },
  { id: "A07", role: "Phát triển đại lý", capability: "Dealer Development", mission: "Tìm, xác minh, chấm điểm đại lý/nhà thầu ở 5 tỉnh mục tiêu.",
    tools: ["W02 hồ sơ doanh nghiệp", "nhập CSV có nguồn", "chấm điểm fit-v1.1"], authority: ["Lập hồ sơ từ nguồn công khai"], needs_approval: ["Cho phép liên hệ doanh nghiệp"],
    kpi: [{ key: "companies_new", label: "Doanh nghiệp có nguồn mới 30 ngày" }, { key: "companies_a", label: "Hạng A chờ duyệt liên hệ" }], acceptance: ["≥ 95% có URL nguồn", "Trùng < 2%"], ai: "cheap" },
  { id: "A08", role: "Quảng cáo trả phí", capability: "Performance Marketing", mission: "Đo chi tiêu, CPL, ROAS theo chiến dịch; đề xuất tối ưu.",
    tools: ["Nhập chi tiêu chiến dịch (CSV/nhập tay)", "v_campaign_funnel", "W13 chẩn đoán"], authority: ["Đọc số liệu quảng cáo"], needs_approval: ["Mọi thay đổi ngân sách, đối tượng, bật/dừng QC"],
    kpi: [{ key: "campaigns_active", label: "Chiến dịch đang chạy" }, { key: "spend_30d", label: "Chi tiêu có nguồn 30 ngày" }], acceptance: ["CPL/CAC/ROAS N/A khi chưa có số"], ai: "none",
    status_note: "Phần AI tắt; đo lường chạy bằng code. Meta Ads do đơn vị ngoài chạy — chờ chia sẻ tài khoản." },
  { id: "A09", role: "CRM & chăm sóc lead", capability: "Lead Generation & CRM", mission: "Phân loại, chống trùng, chấm điểm, chuyển Sales, nhắc SLA.",
    tools: ["webhook form → CRM", "chấm điểm lead-v1", "phân Sales theo tỉnh", "nhắc SLA/báo giá/mẫu (engine)"], authority: ["Phân loại, giao Sales, nhắc nội bộ"], needs_approval: ["Liên hệ/gửi tin cho khách"],
    kpi: [{ key: "leads_overdue", label: "Lead quá hạn SLA" }, { key: "leads_30d", label: "Lead mới 30 ngày" }], acceptance: ["Lead trùng không tạo bản ghi mới", "Lead mới có Sales trong 1 phút"], ai: "none",
    status_note: "Chạy bằng code. Phần AI (soạn nháp trả lời khách) tắt cho tới khi Sales cần." },
  { id: "A10", role: "Kiểm soát chất lượng", capability: "Quality Assurance + Analytics", mission: "Kiểm tra nội dung (rule trước, AI sau), danh sách đại lý, KPI có nguồn.",
    tools: ["W03 QA (rule + AI delta)", "W02 QA", "W09 KPI"], authority: ["Chặn nội dung sai rule"], needs_approval: [],
    kpi: [{ key: "qa_checks", label: "Lượt QA 30 ngày" }, { key: "qa_fail_rate", label: "Tỉ lệ trượt" }], acceptance: ["Rule trượt thì AI không được ghi đè"], ai: "cheap" },
  { id: "A11", role: "Kỹ thuật sản phẩm", capability: "Competitor/Product technical", mission: "Trả lời kỹ thuật bằng dữ liệu MES, ghi chú vật liệu.",
    tools: ["W11 hỏi kỹ thuật", "W12 vật liệu", "MES (chỉ đọc, chờ PR #4)"], authority: ["Đọc MES"], needs_approval: ["Claim mới", "Đề xuất thử nghiệm"],
    kpi: [{ key: "tasks_ok", label: "Câu trả lời kỹ thuật" }], acceptance: ["Không số liệu ngoài MES"], ai: "strong" },
];

/** KPI thật của từng chức danh (30 ngày). Không có dữ liệu → null (N/A). */
export async function agentPerformance(c: PoolClient): Promise<Record<string, { tasks_ok: number; tasks_failed: number; ai_vnd: number; eval: number | null; enabled: boolean; daily_cap_vnd: number | null; kpi: Record<string, number | null> }>> {
  const base = (await c.query(`
    with cfg as (select distinct on (agent_id) agent_id, enabled, daily_cap_vnd from kmc.agent_configs order by agent_id, version desc),
         t as (select agent_id, count(*) filter (where status = 'succeeded')::int ok, count(*) filter (where status = 'failed')::int bad
                 from kmc.tasks where created_at > now() - interval '30 days' group by agent_id),
         l as (select agent_id, sum(cost_vnd)::float vnd from kmc.llm_calls where created_at > now() - interval '30 days' group by agent_id),
         e as (select distinct on (agent_id) agent_id, score from kmc.agent_evals where kind = 'rule' order by agent_id, run_at desc)
    select cfg.agent_id, cfg.enabled, cfg.daily_cap_vnd::float cap, coalesce(t.ok,0) ok, coalesce(t.bad,0) bad, coalesce(l.vnd,0) vnd, e.score
      from cfg left join t using (agent_id) left join l using (agent_id) left join e using (agent_id)`)).rows;
  const one = async (sql: string) => { const v = (await c.query(sql)).rows[0]?.v; return v === null || v === undefined ? null : Number(v); };
  const kpi: Record<string, Record<string, number | null>> = {
    A01: {
      self_handled: await one(`select case when count(*) > 0 then round(count(*) filter (where not needs_ceo)::numeric / count(*), 3) end v from kmc.events where detected_at > now() - interval '30 days'`),
      plans: await one("select count(*) v from kmc.plans where period = 'week'"),
    },
    A03: {
      gsc_clicks: await one("select sum(value) v from kmc.metrics_daily where channel = 'gsc' and metric_name = 'clicks' and date >= current_date - 30"),
      articles: await one("select count(*) v from kmc.publications where published_at > now() - interval '30 days'"),
    },
    A04: {
      qa_first_pass: await one(`select case when count(*) > 0 then round(count(*) filter (where output_json->>'summary' like 'QA PASS%')::numeric / count(*), 3) end v
                                  from kmc.tasks where workflow_id = 'W03' and step_key = 'qa' and qa_rounds = 0 and status = 'succeeded' and created_at > now() - interval '30 days'`),
      tokens_per_article: await one(`select round(avg(tok)) v from (select t.root_id, sum(l.input_tokens + l.output_tokens) tok from kmc.llm_calls l join kmc.tasks t on t.id = l.task_id
                                        where t.workflow_id = 'W03' and l.created_at > now() - interval '30 days' group by t.root_id) x`),
    },
    A07: {
      companies_new: await one("select count(*) v from kmc.companies where created_at > now() - interval '30 days'"),
      companies_a: await one(`select count(*) v from kmc.companies co where tier = 'A' and not outreach_approved and status not in ('rejected','merged') and not exists (select 1 from kmc.leads l where l.company_id = co.id)`),
    },
    A08: {
      campaigns_active: await one("select count(*) v from kmc.campaigns where status = 'active'"),
      spend_30d: await one("select sum(value) v from kmc.metrics_daily where metric_name in ('ad_spend_vnd','spend') and date >= current_date - 30 and value is not null"),
    },
    A09: {
      leads_overdue: await one("select count(*) v from kmc.leads where stage in ('new','qualifying') and sla_due_at < now()"),
      leads_30d: await one("select count(*) v from kmc.leads where created_at > now() - interval '30 days'"),
    },
    A10: {
      qa_checks: await one("select count(*) v from kmc.qa_checks where reviewed_at > now() - interval '30 days'"),
      qa_fail_rate: await one("select case when count(*) > 0 then round(count(*) filter (where verdict = 'fail')::numeric / count(*), 3) end v from kmc.qa_checks where reviewed_at > now() - interval '30 days'"),
    },
  };
  const out: Awaited<ReturnType<typeof agentPerformance>> = {};
  for (const r of base) out[r.agent_id] = { tasks_ok: r.ok, tasks_failed: r.bad, ai_vnd: Number(r.vnd), eval: r.score === null ? null : Number(r.score), enabled: r.enabled, daily_cap_vnd: r.cap, kpi: kpi[r.agent_id] ?? {} };
  return out;
}
