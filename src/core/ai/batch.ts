import { withOrg, withSystem } from "@/lib/db";
import { redactSecretsInText } from "@/lib/audit";
import { costVnd, parseProviderResponse, usageOf, providerHeaders, providerUrl, keyEnvFor } from "./gateway";
import { checkBudgetAlerts, extraMonthScopes } from "./budget";

/** Batch API processor (Anthropic Message Batches / OpenAI Batch). Non-urgent requests are collected, submitted together,
 *  polled, then written into the result cache so the waiting task finishes with a cache hit on its next run. */

const minWaitSec = () => Number(process.env.BATCH_MIN_WAIT_SEC ?? 120); // gather requests before submitting
const MAX_PER_BATCH = 100;

async function http(method: string, url: string, headers: Record<string, string>, body?: BodyInit, contentType = "application/json") {
  const res = await fetch(url, { method, headers: { ...headers, ...(body && contentType ? { "content-type": contentType } : {}) }, body, signal: AbortSignal.timeout(60_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${redactSecretsInText(text.slice(0, 300))}`);
  return text;
}

export async function processBatches(): Promise<{ submitted: number; completed: number }> {
  const orgs: string[] = await withSystem("kmc_worker", async (c) => (await c.query("select kmc.orgs_with_batch_work() id")).rows.map((r) => r.id));
  let submitted = 0, completed = 0;
  for (const orgId of orgs) {
    submitted += await submitPending(orgId);
    completed += await pollSubmitted(orgId);
  }
  return { submitted, completed };
}

async function submitPending(orgId: string): Promise<number> {
  const ctx = { orgId, actor: "system:batch", role: "kmc_worker" as const };
  const groups = await withOrg(ctx, async (c) => (await c.query(
    `select provider, model, count(*)::int n, min(created_at) oldest from kmc.llm_batch_items where status = 'pending' and batch_id is null group by 1,2`)).rows);
  let n = 0;
  for (const g of groups) {
    if (!process.env[keyEnvFor(g.provider) ?? "_"]) continue;
    if (g.n < MAX_PER_BATCH && Date.now() - new Date(g.oldest).getTime() < minWaitSec() * 1000) continue;
    // claim up to 100 items + reserve budget for their estimated cost (all-or-nothing)
    const claimed = await withOrg(ctx, async (c) => {
      const items = (await c.query(
        `select * from kmc.llm_batch_items where status = 'pending' and batch_id is null and provider = $1 and model = $2 order by created_at limit $3 for update skip locked`,
        [g.provider, g.model, MAX_PER_BATCH])).rows;
      if (!items.length) return null;
      const est = items.reduce((s, x) => s + Number(x.est_cost_vnd), 0);
      const agents = [...new Set(items.map((x) => `ai:agent:${x.agent_id}:day`))];
      let reservationId: string;
      try {
        await c.query("savepoint reserve");
        reservationId = (await c.query("select kmc.reserve_budget_v2($1, $2, $3, null) id", [["ai:day", "ai:month", ...agents], extraMonthScopes(g.provider), Math.ceil(est)])).rows[0].id;
        await c.query("release savepoint reserve");
      } catch (e) {
        await c.query("rollback to savepoint reserve");
        await c.query("update kmc.llm_batch_items set status = 'failed', error = $2, done_at = now() where id = any($1)", [items.map((x) => x.id), String((e as Error).message).slice(0, 200)]);
        await c.query("update kmc.tasks set next_run_at = now() where id = any($1) and status = 'queued'", [items.map((x) => x.task_id).filter(Boolean)]);
        return null;
      }
      const b = (await c.query("insert into kmc.llm_batches (org_id, provider, model, request_count, reservation_id) values ($1,$2,$3,$4,$5) returning id", [orgId, g.provider, g.model, items.length, reservationId])).rows[0];
      await c.query("update kmc.llm_batch_items set batch_id = $2, status = 'submitted' where id = any($1)", [items.map((x) => x.id), b.id]);
      return { batchId: b.id as string, items };
    });
    if (!claimed) continue;
    try {
      let externalId: string;
      if (g.provider === "anthropic") {
        const body = JSON.stringify({ requests: claimed.items.map((x) => ({ custom_id: x.id, params: x.params })) });
        externalId = JSON.parse(await http("POST", providerUrl("anthropic", "/v1/messages/batches"), providerHeaders("anthropic"), body)).id;
      } else {
        const jsonl = claimed.items.map((x) => JSON.stringify({ custom_id: x.id, method: "POST", url: "/v1/chat/completions", body: x.params })).join("\n") + "\n";
        const fd = new FormData();
        fd.append("purpose", "batch");
        fd.append("file", new Blob([jsonl], { type: "application/jsonl" }), "kmc-batch.jsonl");
        const file = JSON.parse(await http("POST", providerUrl("openai", "/v1/files"), providerHeaders("openai"), fd, ""));
        externalId = JSON.parse(await http("POST", providerUrl("openai", "/v1/batches"), providerHeaders("openai"),
          JSON.stringify({ input_file_id: file.id, endpoint: "/v1/chat/completions", completion_window: "24h" }))).id;
      }
      await withOrg(ctx, (c) => c.query("update kmc.llm_batches set external_id = $2, status = 'submitted' where id = $1", [claimed.batchId, externalId]));
      n += claimed.items.length;
    } catch (e) {
      await withOrg(ctx, async (c) => {
        const b = (await c.query("update kmc.llm_batches set status = 'failed', error = $2, ended_at = now() where id = $1 returning reservation_id", [claimed.batchId, String((e as Error).message).slice(0, 300)])).rows[0];
        await c.query("select kmc.release_budget($1)", [b.reservation_id]);
        await c.query("update kmc.llm_batch_items set status = 'failed', error = 'batch submit failed', done_at = now() where batch_id = $1", [claimed.batchId]);
        await c.query("update kmc.tasks set next_run_at = now() where id = any($1) and status = 'queued'", [claimed.items.map((x) => x.task_id).filter(Boolean)]);
      });
    }
  }
  return n;
}

interface ResultLine { id: string; ok: boolean; body?: unknown; error?: string }

async function fetchResults(provider: string, externalId: string): Promise<{ done: boolean; failed?: string; lines: ResultLine[] }> {
  const h = providerHeaders(provider);
  if (provider === "anthropic") {
    const st = JSON.parse(await http("GET", providerUrl("anthropic", `/v1/messages/batches/${externalId}`), h));
    if (st.processing_status !== "ended") return { done: false, lines: [] };
    const text = await http("GET", st.results_url, h);
    return {
      done: true,
      lines: text.split("\n").filter(Boolean).map((l) => {
        const j = JSON.parse(l);
        return j.result?.type === "succeeded" ? { id: j.custom_id, ok: true, body: j.result.message } : { id: j.custom_id, ok: false, error: j.result?.type ?? "error" };
      }),
    };
  }
  const st = JSON.parse(await http("GET", providerUrl("openai", `/v1/batches/${externalId}`), h));
  if (["failed", "expired", "cancelled"].includes(st.status)) return { done: true, failed: st.status, lines: [] };
  if (st.status !== "completed") return { done: false, lines: [] };
  const text = st.output_file_id ? await http("GET", providerUrl("openai", `/v1/files/${st.output_file_id}/content`), h) : "";
  return {
    done: true,
    lines: text.split("\n").filter(Boolean).map((l) => {
      const j = JSON.parse(l);
      return j.response?.status_code === 200 ? { id: j.custom_id, ok: true, body: j.response.body } : { id: j.custom_id, ok: false, error: j.error?.message ?? `status ${j.response?.status_code}` };
    }),
  };
}

async function pollSubmitted(orgId: string): Promise<number> {
  const ctx = { orgId, actor: "system:batch", role: "kmc_worker" as const };
  const batches = await withOrg(ctx, async (c) => (await c.query("select * from kmc.llm_batches where status = 'submitted' and external_id is not null")).rows);
  let n = 0;
  for (const b of batches) {
    let res: Awaited<ReturnType<typeof fetchResults>>;
    try { res = await fetchResults(b.provider, b.external_id); } catch { continue; }
    if (!res.done) continue;
    await withOrg(ctx, async (c) => {
      const price = (await c.query("select * from kmc.model_prices where provider = $1 and model = $2", [b.provider, b.model])).rows[0];
      const items = (await c.query("select * from kmc.llm_batch_items where batch_id = $1", [b.id])).rows;
      let actual = 0;
      for (const it of items) {
        const line = res.lines.find((l) => l.id === it.id);
        if (!line || !line.ok) {
          await c.query("update kmc.llm_batch_items set status = 'failed', error = $2, done_at = now() where id = $1", [it.id, line?.error ?? res.failed ?? "missing result"]);
          continue;
        }
        try {
          // Bill first: a truncated/malformed answer is still charged.
          const usage = usageOf(b.provider, line.body) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
          const cost = price ? costVnd(price, usage, true) : 0;
          const full = price ? costVnd(price, usage, false) : 0;
          actual += cost;
          let p: ReturnType<typeof parseProviderResponse>;
          try { p = parseProviderResponse(b.provider, line.body, null); } catch (e) {
            await c.query(
              `insert into kmc.llm_calls (org_id, task_id, campaign_id, agent_id, purpose, provider, model, tier, mode, request_hash, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_vnd, quality_ok, error_code, web_searches)
               values ($1,$2,$3,$4,$5,$6,$7,$8,'batch',$9,$10,$11,$12,$13,$14,false,$15,$16)`,
              [orgId, it.task_id, it.campaign_id, it.agent_id, it.purpose, b.provider, b.model, it.tier, it.request_hash, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, Math.round(cost * 100) / 100, (e as { code?: string }).code ?? "ERROR", usage.webSearches ?? 0],
            );
            throw e;
          }
          await c.query(
            `insert into kmc.llm_cache (org_id, request_hash, provider, model, output, input_tokens, output_tokens, cost_vnd, expires_at)
             values ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(hours => $9)) on conflict (org_id, request_hash) do update set output = excluded.output, expires_at = excluded.expires_at`,
            [orgId, it.request_hash, b.provider, b.model, JSON.stringify(p.json), p.inputTokens, p.outputTokens, cost, Math.max(24, it.cache_ttl_hours)],
          );
          await c.query(
            `insert into kmc.llm_calls (org_id, task_id, campaign_id, agent_id, purpose, provider, model, tier, mode, request_hash, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_vnd, saved_vnd, web_searches)
             values ($1,$2,$3,$4,$5,$6,$7,$8,'batch',$9,$10,$11,$12,$13,$14,$15,$16)`,
            [orgId, it.task_id, it.campaign_id, it.agent_id, it.purpose, b.provider, b.model, it.tier, it.request_hash, p.inputTokens, p.outputTokens, p.cacheReadTokens, p.cacheWriteTokens, Math.round(cost * 100) / 100, Math.round((full - cost) * 100) / 100, usage.webSearches ?? 0],
          );
          await c.query("update kmc.llm_batch_items set status = 'succeeded', done_at = now() where id = $1", [it.id]);
          n++;
        } catch (e) {
          // Giữ mã lỗi ở đầu (OUTPUT_TRUNCATED: …): gateway dựa vào đó để xếp lại batch với trần lớn hơn thay vì gọi đồng bộ.
          const code = (e as { code?: string }).code;
          await c.query("update kmc.llm_batch_items set status = 'failed', error = $2, done_at = now() where id = $1", [it.id, `${code ? `${code}: ` : ""}${String((e as Error).message)}`.slice(0, 200)]);
        }
      }
      // Only a still-open reservation can be settled; one already flagged 'unknown' is left for reconciliation (must not wedge the poller).
      const open = b.reservation_id && (await c.query("select 1 from kmc.cost_reservations where id = $1 and status = 'reserved'", [b.reservation_id])).rowCount;
      if (open) await c.query("select kmc.settle_budget($1, $2)", [b.reservation_id, Math.round(actual * 100) / 100]);
      await c.query("update kmc.llm_batches set status = $2, ended_at = now() where id = $1", [b.id, res.failed ? "failed" : "ended"]);
      // event-driven: wake the waiting tasks now
      await c.query("update kmc.tasks set next_run_at = now() where id = any($1) and status = 'queued'", [items.map((x) => x.task_id).filter(Boolean)]);
      await checkBudgetAlerts(c, orgId);
    });
  }
  return n;
}
