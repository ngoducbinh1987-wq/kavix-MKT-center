/* Real model benchmark (costs money; counted against the CEO-approved AI budget).
   Usage: npm run bench -- [--configs '<json BenchConfig[]>'] [--label "..."]
   Default configs come from kmc.model_routes: cheap-only, cheap+escalate, strong-only.
   Needs: provider API keys in env, verified prices in kmc.model_prices, approved ai:* budgets. */
import { Client } from "pg";
import { runBenchmark, type BenchConfig } from "../src/core/ai/benchmark";
import { closePool } from "../src/lib/db";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (process.env.AI_MODE === "mock") throw new Error("AI_MODE=mock — benchmark thật cần AI_MODE=real");
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("begin");
  await c.query("set local role kmc_definer");
  const org = (await c.query("select id from kmc.organizations where slug = $1", [arg("org") ?? process.env.DEFAULT_ORG_SLUG ?? "kavix"])).rows[0];
  const routes = (await c.query("select tier, provider, model from kmc.model_routes where org_id = $1 and enabled", [org.id])).rows as { tier: "cheap" | "strong"; provider: string; model: string }[];
  await c.query("commit");
  await c.end();
  let configs: BenchConfig[];
  if (arg("configs")) configs = JSON.parse(arg("configs")!);
  else {
    const cheap = routes.find((r) => r.tier === "cheap");
    const strong = routes.find((r) => r.tier === "strong");
    if (!cheap || !strong) throw new Error("Cần đặt tuyến model tầng cheap và strong (Cài đặt → Agent, model & lịch) hoặc truyền --configs");
    const m = (r: typeof cheap) => ({ provider: r.provider, model: r.model });
    configs = [
      { name: `cheap-only (${cheap.model})`, routes: { cheap: m(cheap) }, escalate: false },
      { name: `cheap+escalate (${cheap.model}→${strong.model})`, routes: { cheap: m(cheap), strong: m(strong) }, escalate: true },
      { name: `strong-only (${strong.model})`, routes: { cheap: m(strong) }, escalate: false },
    ];
  }
  const r = await runBenchmark({ orgId: org.id, configs, label: arg("label") ?? `benchmark ${new Date().toISOString().slice(0, 10)}`, simulated: false, createdBy: "script:benchmark" });
  console.table(r.summary.map((s) => ({ config: s.config, pass: `${s.passed}/${s.cases}`, score: s.avg_score.toFixed(0), tokens_in: s.input_tokens, tokens_out: s.output_tokens, cost_vnd: Math.round(s.cost_vnd), vnd_per_pass: s.cost_per_passed === null ? "N/A" : Math.round(s.cost_per_passed), p50_ms: s.p50_latency_ms, escalations: s.escalations })));
  console.log(r.recommendation);
  console.log(`run_id ${r.runId}`);
  await closePool();
}
main().catch(async (e) => { console.error(e.message); await closePool(); process.exit(1); });
