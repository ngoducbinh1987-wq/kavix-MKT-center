/* Dựng DB KIỂM THỬ cho ảnh chụp giao diện /ai-resources: XÓA SẠCH DB trong DATABASE_URL, tạo ceo@test.vn, bật RM SHADOW,
   chạy vài lượt gọi AI qua provider GIẢ (fake server cục bộ, 0 đ thật), nhập số đo Max tay + qua kênh statusLine có chữ ký.
   CHỈ chạy với DB kiểm thử (APP_ENV=test). Usage: DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/rm_setup.ts */
if (process.env.APP_ENV !== "test" || !process.env.DATABASE_URL) { console.error("Cần APP_ENV=test và DATABASE_URL của DB kiểm thử"); process.exit(1); }
import { z } from "zod";
import { resetDb, makeUser, fakeServer, approveBudget, anthropicReply, q, ctxOf } from "../helpers";
import { withOrg, closePool } from "@/lib/db";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import { manualQuota } from "@/rm/admin";
import { ingestQuota } from "@/rm/ingest";
import { anonRef } from "@/rm/quota";

(async () => {
  const org = await resetDb();
  const ceo = await makeUser(org, "ceo@test.vn", "ceo");
  const llm = await fakeServer((_r, _b, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(anthropicReply({ answer: "ok" })); });
  process.env.ANTHROPIC_API_BASE = llm.url;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-0000000000000000";
  await approveBudget(org, 100000);
  await withOrg(ctxOf(org), async (c) => {
    await c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'anthropic','fake-cheap',1,5,26000,'test','test')`, [org]);
    await c.query(`insert into kmc.model_routes (org_id, tier, provider, model, updated_by) values ($1,'cheap','anthropic','fake-cheap','test'), ($1,'strong','anthropic','fake-cheap','test')`, [org]);
    await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'resource_manager',$2,'approved','test')`,
      [org, JSON.stringify({ mode: "shadow", operator: "auto", enforce: [], config: {}, expected_account: anonRef("max-ceo") })]);
  });
  const S = z.object({ answer: z.string() });
  for (const [agent, purpose] of [["A04", "content_draft"], ["A10", "exam_judge"], ["A01", "a01_native_chat"], ["A04", "content_revision"]]) {
    const cfg = (await q(org, "select * from kmc.agent_configs where agent_id = $1 and is_current", [agent]))[0] as unknown as AgentConfigRow;
    await generateStructured({ orgId: org, taskId: null, maxCostVnd: 5000, config: cfg, instructions: `ui-${purpose}`, schema: S, toolName: purpose });
  }
  const sec = Math.floor(Date.now() / 1000);
  await withOrg({ ...ctxOf(org), role: "kmc_worker" }, (c) => ingestQuota(c, org, "b".repeat(32),
    JSON.stringify({ account_ref: anonRef("max-ceo"), measured_at: sec, rate_limits: { five_hour: { used_percentage: 34, resets_at: sec + 2 * 3600 }, seven_day: { used_percentage: 47.5, resets_at: sec + 3 * 86400 } } })));
  await withOrg(ctxOf(org), (c) => manualQuota(c, org, { actor: `user:${ceo}`, role: "ceo" }, { window: "five_hour", usedPct: 35, resetsAt: new Date((sec + 2 * 3600) * 1000), validHours: 2 }));
  await llm.close();
  await closePool();
  console.log("OK", org);
})();
