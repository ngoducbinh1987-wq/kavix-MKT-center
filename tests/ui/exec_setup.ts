/* Dựng DB KIỂM THỬ cho ảnh chụp/E2E trang Tổng quan điều hành (CEO Executive Dashboard V2, 17/12/2026): XÓA SẠCH DB trong DATABASE_URL,
   tạo ceo@test.vn, sales@test.vn, tech@test.vn và dữ liệu GIẢ LẬP (tên/công ty/dự án là dữ liệu giả, không phải khách thật):
   khách CRM quá hạn/chờ trả lời (một phần giao Sales), lead thử (phải bị loại), đề xuất chờ duyệt (1 sắp hết hạn), tín hiệu thị trường tên dài,
   chi phí AI theo vị trí (1 vị trí vượt hạn mức theo dõi), việc hôm nay, kế hoạch ngày, thông báo chưa đọc nhiều loại.
   Không gọi AI, không gửi tin. CHỈ chạy với DB kiểm thử. Usage: DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/exec_setup.ts */
if (process.env.APP_ENV !== "test" || !process.env.DATABASE_URL) { console.error("Cần APP_ENV=test và DATABASE_URL của DB kiểm thử"); process.exit(1); }
import { resetDb, makeUser, asOwner } from "../helpers";
import { closePool } from "@/lib/db";

const H = 3600_000, D = 24 * H;
(async () => {
  const org = await resetDb();
  const ceo = await makeUser(org, "ceo@test.vn", "ceo");
  const sales = await makeUser(org, "sales@test.vn", "sales");
  await makeUser(org, "tech@test.vn", "technical");
  await asOwner(org, async (c) => {
    const now = Date.now();
    // 1. Khách CRM (24 thật + 2 lead thử): 9 quá hạn, 5 chờ trả lời, 2 đã chốt/thua, 8 giao Sales
    for (let i = 1; i <= 26; i++) {
      const test = i > 24;
      const late = i <= 9, waiting = i >= 8 && i <= 12, closed = i === 23 ? "won" : i === 24 ? "lost" : null;
      const stage = closed ?? (i % 5 === 0 ? "qualifying" : i % 7 === 0 ? "quoted" : "new");
      await c.query(
        `insert into kmc.leads (org_id, contact_name, source, lead_type, stage, is_test, sales_owner, next_care_at, last_contact_at, last_customer_reply_at, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [org, `Khách thử ${String(i).padStart(2, "0")}`, i % 3 ? "meta_messenger" : "website_form", i % 4 ? "contact" : "rfq", stage, test,
         i % 3 === 0 ? sales : null, late ? new Date(now - (i + 1) * D) : new Date(now + 2 * D),
         new Date(now - 3 * D), waiting ? new Date(now - 5 * H) : null, new Date(now - Math.min(i, 12) * H)]);
    }
    // 2. Doanh nghiệp có nguồn / đã xác minh
    for (let i = 1; i <= 12; i++) await c.query("insert into kmc.companies (org_id, legal_name, normalized_name, created_by, verified_at, source_url) values ($1,$2,lower($2),'agent:A07',$3,'https://example.test/dn')",
      [org, `Công ty Thử nghiệm ${i}`, i <= 5 ? new Date(now - i * H) : null]).catch(async () =>
      c.query("insert into kmc.companies (org_id, legal_name, normalized_name, created_by, verified_at) values ($1,$2,lower($2),'agent:A07',$3)", [org, `Công ty Thử nghiệm ${i}`, i <= 5 ? new Date(now - i * H) : null]));
    // 3. Đề xuất chờ duyệt: 1 sắp hết hạn (< 24 giờ), 1 còn 3 ngày
    await c.query(`insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, summary, requested_by_agent, expires_at)
      values ($1,'tech_proposal','task',gen_random_uuid(),'h1','Xác minh tham chiếu tiêu chuẩn trước khi sửa lỗi QA (dữ liệu thử)','A11', now() + interval '20 hours'),
             ($1,'tech_proposal','task',gen_random_uuid(),'h2','Chốt số liệu cho video quy trình — tiêu đề rất dài để kiểm tra việc cắt chữ trên màn hình điều hành của CEO','A11', now() + interval '3 days')`, [org]);
    // 4. Tín hiệu thị trường (chưa xác minh)
    const sig = [["project", "KCN Thử nghiệm A — hạ tầng nhà xưởng giai đoạn 2 (tên dài để kiểm tra cắt chữ trong bảng tín hiệu)", "Ninh Bình", 0.8],
      ["tender", "Gói thầu thi công hệ thống điện nhẹ — Trường thử nghiệm B", "Bắc Ninh", 0.75], ["contractor", "Nhà thầu M&E thử nghiệm C mở rộng địa bàn", "Hà Nội", 0.7],
      ["distributor", "Nhà phân phối thiết bị PCCC thử nghiệm D", "Hải Phòng", 0.6], ["project", "Bệnh viện thử nghiệm E — cải tạo khu kỹ thuật", null, 0.55], ["regulation", "Dự thảo quy chuẩn thử nghiệm", null, 0.4]] as const;
    let k = 0;
    for (const [kind, title, province, conf] of sig) await c.query(
      `insert into kmc.market_signals (org_id, kind, title, summary, province, product_line, source_url, source_host, confidence, confidence_basis, action, route_agent, due_at, rule_version, hash)
       values ($1,$2,$3,$4,$5,'F120','https://example.test/tin','example.test',$6,'{"nguon":"thử"}','Xác minh phạm vi cáp tín hiệu chống cháy và người phụ trách mua hàng trước khi giao Sales; không tiếp cận khi chưa rõ chủ đầu tư.','A07',$7,'test',$8)`,
      [org, kind, title, `Tóm tắt thử nghiệm cho tín hiệu ${title}.`, province, conf, new Date(now + (++k) * D), `h${k}`]);
    // 5. Ngân sách AI tháng/ngày (đã duyệt) + chi phí theo vị trí: CMO AI vượt hạn mức theo dõi 300.000 đ
    for (const [scope, lim, spent] of [["ai:month", 2_000_000, 1_182_513], ["ai:day", 100_000, 23_400]] as const)
      await c.query("insert into kmc.budgets (org_id, scope, limit_amount, spent, period_start, approved_by) values ($1,$2,$3,$4,kmc.budget_period($2),'user:test-ceo')", [org, scope, lim, spent]);
    const cost: [string, number, string | null][] = [["A01", 495_861, null], ["A10", 140_000, null], ["A03", 102_166, null], ["A07", 73_507, null], ["A02", 43_042, null], ["A11", 15_673, null], ["A10", 22_000, "timeout"]];
    for (const [agent, v, err] of cost) await c.query("insert into kmc.llm_calls (org_id, agent_id, purpose, provider, mode, request_hash, cost_vnd, error_code, created_at) values ($1,$2,'test','anthropic','real',md5(random()::text),$3,$4,now() - interval '1 hour')", [org, agent, v, err]);
    // 5b. (18/12) Phần có thể phát sinh tiền: A12 GPT 19.825 đ tháng, hôm nay 8.500/10.000 đ (85% trần ngày); A14 trần 10.000 đ. Claude: credits 100 USD, đã tắt tự nạp.
    await c.query("insert into kmc.llm_calls (org_id, agent_id, purpose, provider, mode, request_hash, cost_vnd, created_at) values ($1,'A12','audit','openai','real',md5(random()::text),11325,now() - interval '3 days'), ($1,'A12','audit','openai','real',md5(random()::text),8500,now() - interval '5 minutes')", [org]);
    // trần tháng ngoài gói CEO chọn 18/12: 200.000 đ
    await c.query("insert into kmc.budgets (org_id, scope, limit_amount, spent, period_start, approved_by) values ($1,'ai:extra:month',200000,19825,kmc.budget_period('ai:extra:month'),'user:test-ceo')", [org]);
    for (const a of ["A12", "A14"]) await c.query("insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,10000,kmc.budget_period($2),'user:test-ceo')", [org, `ai:agent:${a}:day`]);
    await c.query("insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'anthropic','test-model',1,5,26500,'test','test') on conflict do nothing", [org]);
    await c.query(`insert into kmc.org_settings (org_id, key, value, updated_by) values ($1,'resource_manager','{"credits":{"anthropic_api":{"linked_max_credits":true,"monthly_credit_usd":100,"credits_only_verified":true}}}','test')
      on conflict (org_id, key) do update set value = excluded.value`, [org]);
    // 6. Việc: 7 xong hôm nay, 2 vướng
    for (let i = 1; i <= 9; i++) await c.query(
      `insert into kmc.tasks (org_id, agent_id, title, objective, created_by, due_at, idempotency_key, status, output_json, updated_at)
       values ($1,$2,$3,'thử','system:test',now() + interval '1 day',md5(random()::text),$4,$5,now() - interval '10 minutes')`,
      [org, i % 2 ? "A07" : "A03", `Việc thử nghiệm số ${i}: tìm và xác minh nhà thầu PCCC khu vực phía Bắc`, i <= 7 ? "succeeded" : i === 8 ? "failed" : "blocked", JSON.stringify({ summary: `Đã xử lý ${i} hồ sơ thử` })]);
    await c.query("update kmc.tasks set root_id = id where root_id is null");
    // 7. Kế hoạch ngày
    await c.query(`insert into kmc.plans (org_id, period, period_start, rule_version, items, created_by) values ($1,'day',(now() at time zone 'Asia/Ho_Chi_Minh')::date,'test',$2,'agent:A01')`,
      [org, JSON.stringify([{ task: "Rà soát khách CRM quá hạn và giao Sales", agent: "CMO AI", due: new Date(now + D).toISOString().slice(0, 10) }, { task: "Duyệt phương án kỹ thuật A11", agent: "CEO", role: "ceo", due: new Date(now + D).toISOString().slice(0, 10) }, { task: "Viết bài SEO cáp chống cháy", agent: "Content & SEO", due: "", auto: true }])]);
    // 8. Google + thông báo chưa đọc (3 loại)
    await c.query("insert into kmc.metrics_daily (org_id, date, channel, metric_name, dimension, value, source_ref, synced_at) values ($1,current_date - 2,'gsc','clicks','',26,'test',now())", [org]);
    for (let i = 1; i <= 40; i++) await c.query("insert into kmc.notifications (org_id, user_id, kind, title, link, created_at) values ($1,$2,$3,$4,$5,now() - make_interval(mins => $6))",
      [org, ceo, i <= 30 ? "lead_assigned" : i <= 37 ? "ceo_decision" : "ads_report", i <= 30 ? `Khách mới được giao: Khách thử ${i}` : i <= 37 ? "Đề xuất mới chờ anh duyệt" : "Báo cáo quảng cáo tuần", i <= 30 ? "/crm/leads" : i <= 37 ? "/approvals" : "/ads", i]);
  });
  console.log("OK org", org, "ceo", ceo, "sales", sales);
  await closePool();
})();
