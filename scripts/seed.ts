/* Base seed (idempotent): tenant KAVIX, 10 agent configs, schedules, integrations, kill switch, site inventory.
   No demo numbers are inserted: KPIs stay N/A until real data arrives.  Usage: npm run db:seed */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { AGENT_SEEDS, limitsFor } from "../src/agents/configs";

export async function seed(url: string, opts: { quiet?: boolean } = {}) {
  const c = new Client({ connectionString: url });
  await c.connect();
  const log = (s: string) => opts.quiet || console.log(s);
  try {
    await c.query("begin");
    await c.query("set local role kmc_definer"); // definer can write across tenants (bootstrap only)
    const org = (await c.query(
      `insert into kmc.organizations (slug, name) values ('kavix', 'KAVIX') on conflict (slug) do update set name = excluded.name returning id`,
    )).rows[0].id as string;

    // Add agents the org does not have yet (e.g. A11 added 06/12/2026); existing agents keep their versions.
    const have = new Set((await c.query("select distinct agent_id from kmc.agent_configs where org_id = $1", [org])).rows.map((r) => r.agent_id as string));
    for (const a of AGENT_SEEDS.filter((x) => !have.has(x.agent_id))) {
      const l = limitsFor(a.agent_id);
      await c.query(
        `insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools, max_tokens, daily_cap_vnd, enabled, created_by,
           start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
         values ($1,$2,1,$3,$4,$5,$6,'v1-2026-12-06',$7,null,null,$8,$9,$10,$11,'system:seed',$12,$13,$14,$15,$16,$17,$18) on conflict (org_id, agent_id, version) do nothing`,
        [org, a.agent_id, a.name, a.priority, a.mission, a.system_prompt, a.model_tier, a.tools, l.max_tokens, a.daily_cap_vnd, a.enabled,
          l.start_tier, l.max_tier, l.max_input_tokens, l.max_llm_calls, l.max_escalations, l.cache_ttl_hours, l.batch_allowed],
      );
    }

    const schedules = [
      { name: "Báo cáo CEO 07:00", cron: "0 7 * * *", wf: "W09", enabled: true, params: {} },
      { name: "Báo cáo CEO thứ Sáu 17:00", cron: "0 17 * * 5", wf: "W09", enabled: true, params: {} },
      // Disabled until Sales/Marketing provide inputs (source list, keyword queue, research URLs)
      { name: "Tìm đại lý 08:00 ngày làm việc", cron: "0 8 * * 1-5", wf: "W02", enabled: false, params: { provinces: [] } },
      { name: "SEO brief thứ Hai/Năm 09:00", cron: "0 9 * * 1,4", wf: "W03", enabled: false, params: {} },
      { name: "Nghiên cứu thị trường thứ Hai 06:00", cron: "0 6 * * 1", wf: "W01", enabled: false, params: {} },
      { name: "A11 ghi chú vật liệu thứ Hai 08:30", cron: "30 8 * * 1", wf: "W12", enabled: true, params: {} },
    ];
    for (const s of schedules) {
      await c.query(
        `insert into kmc.schedules (org_id, name, cron, workflow_id, params, enabled) values ($1,$2,$3,$4,$5,$6) on conflict (org_id, name) do nothing`,
        [org, s.name, s.cron, s.wf, JSON.stringify(s.params), s.enabled],
      );
    }

    const integrations: [string, string, string, string | null, string | null][] = [
      ["crm_internal", "read", "ok", null, "CRM tối thiểu trong hệ thống (bảng companies/leads)"],
      ["website_form", "disabled", "not_configured", "WEBHOOK_SECRET_WEBSITE_FORM", "Cần cài plugin webhook trên kavix.vn (chờ duyệt)"],
      ["wordpress", "manual_export", "unknown", "WP_STAGING_APP_PASSWORD", "Chưa có site staging; đang xuất bản HTML/Markdown thủ công"],
      ["gsc", "disabled", "not_configured", null, "Chưa cấp quyền Search Console"],
      ["ga4", "disabled", "not_configured", null, "Chưa cấp Property ID/quyền GA4"],
      ["anthropic", "disabled", "not_configured", "ANTHROPIC_API_KEY", "Chưa cấp API key + chưa duyệt ngân sách AI"],
      ["openai", "disabled", "not_configured", "OPENAI_API_KEY", null],
      ["email_internal", "disabled", "not_configured", null, "Chưa chọn nhà cung cấp gửi email"],
      ["orders", "disabled", "not_configured", null, "Chưa có nguồn đơn hàng/doanh thu xác nhận"],
      ["facebook", "disabled", "not_configured", null, "P1"],
      ["zalo", "disabled", "not_configured", null, "P1"],
      ["tiktok", "disabled", "not_configured", null, "P1"],
      ["youtube", "disabled", "not_configured", null, "P1"],
      ["google_ads", "disabled", "not_configured", null, "P2 — chỉ đọc khi được cấp"],
      ["meta_ads", "disabled", "not_configured", null, "P2 — chỉ đọc khi được cấp"],
    ];
    for (const [p, mode, health, secret, note] of integrations) {
      await c.query(
        `insert into kmc.integrations (org_id, provider, mode, health, secret_ref, last_error) values ($1,$2,$3,$4,$5,$6) on conflict (org_id, provider) do nothing`,
        [org, p, mode, health, secret, note],
      );
    }
    await c.query(
      `insert into kmc.org_settings (org_id, key, value, status, updated_by) values
         ($1,'ai_features','{"brief_outline":false,"ceo_narrative":false,"qa_ai_review":true}','approved','system:seed'),
         ($1,'ai_batch','{"enabled":true}','approved','system:seed')
       on conflict (org_id, key) do nothing`, [org]);
    for (const scope of ["all", "channel:wordpress", "channel:social", "channel:email", "ads"]) {
      await c.query(`insert into kmc.control_flags (org_id, scope, active, set_by) values ($1,$2,false,'system:seed') on conflict do nothing`, [org, scope]);
    }

    // V4.3 Creative Studio: A13/A14, 6 skill, cài đặt (cờ tắt), bộ nhận diện nháp — cùng nguồn với migration 0100 (chạy lại an toàn).
    if ((await c.query("select to_regprocedure('kmc.creative_seed(uuid)') is not null ok")).rows[0].ok) await c.query("select kmc.creative_seed($1)", [org]);

    const invPath = join(process.cwd(), "db", "seed", "kavix_site_inventory.json");
    if (existsSync(invPath)) {
      const inv = JSON.parse(readFileSync(invPath, "utf8"));
      await c.query(
        `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'site_inventory',$2,'approved','system:seed')
         on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`,
        [org, JSON.stringify(inv)],
      );
    }
    await c.query(
      `insert into kmc.org_settings (org_id, key, value, status, updated_by) values
         ($1,'dealer_targets','{"primary":[],"secondary":[],"note":"Chờ CEO/Sales chốt tỉnh mục tiêu"}','draft','system:seed'),
         ($1,'lead_sla','{"first_contact_hours":24,"note":"Giả định — chờ Sales chốt"}','draft','system:seed')
       on conflict (org_id, key) do nothing`,
      [org],
    );
    // Product LINES from kavix.vn page titles (not SKUs). Specs/claims must come from Technical/QC (input I01).
    for (const [code, line, name, src] of [
      ["LINE-KAVIX-F120", "KAVIX F120", "Cáp tín hiệu chống cháy KAVIX F120", "https://kavix.vn/cap-tin-hieu-kavix-f120/"],
      ["LINE-KAVIX-HOMESAFE", "KAVIX HOMESAFE", "Dây điện chống cháy KAVIX HOMESAFE", "https://kavix.vn/day-dien-chong-chay-kavix-homesafe/"],
      ["LINE-KAVIX-CTRL", "KAVIX CTRL", "Cáp điều khiển KAVIX CTRL", "https://kavix.vn/cap-dieu-khien-kavix-ctrl/"],
    ]) {
      await c.query(
        `insert into kmc.products (org_id, sku, product_line, name, specs, status, source_ref) values ($1,$2,$3,$4,'{}','draft',$5) on conflict (org_id, sku) do nothing`,
        [org, code, line, name, src],
      );
    }
    // V3: 7 vị trí + ánh xạ 11 mã nhân sự cũ (hàm có từ migration 0030; bỏ qua khi DB chưa lên 0030).
    if ((await c.query("select to_regprocedure('kmc.v3_seed_positions(uuid)') f")).rows[0].f) await c.query("select kmc.v3_seed_positions($1)", [org]);
    await c.query("commit");
    log(`seed ok: org kavix (${org})`);
    return org;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    await c.end();
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is required"); process.exit(1); }
  seed(url).catch((e) => { console.error(e.message); process.exit(1); });
}
