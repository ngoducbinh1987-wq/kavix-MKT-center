/* Long-running worker: claims tasks from the Postgres queue, fires schedules, reaps expired leases, dispatches the outbox,
   submits/polls Batch API jobs. Event-driven: LISTEN kmc_tasks wakes the loop as soon as a task becomes ready
   (no busy polling, no model calls while idle).  Run as its own process/container:  npm run worker */
import { escalateStaleApprovals, a01SweepEscalations } from "@/core/escalation";
import { Client } from "pg";
import { closePool } from "@/lib/db";
import { runOnce, fireSchedules, maintenance, dispatchAllOutboxes, batchWork, defaultOrgIds, WORKER_ID } from "./runner";
import { syncGoogle, syncMeta } from "@/core/sync";
import { assignmentSweep } from "@/core/ceo-assignments";
import { emailNotifications } from "@/core/mailer";
import { currentPlanner } from "@/v3/orchestrator";

let stopping = false;
const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 30000); // fallback poll when no event arrives
let wake: (() => void) | null = null;
const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });

async function listen() {
  try {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query("listen kmc_tasks");
    c.on("notification", () => wake?.());
    c.on("error", () => setTimeout(listen, 5000));
    console.log("[worker] listening for task events");
  } catch (e) {
    console.error("[worker] LISTEN unavailable, falling back to polling:", e instanceof Error ? e.message : e);
  }
}

async function loop() {
  console.log(`[worker] ${WORKER_ID} started (AI_MODE=${process.env.AI_MODE ?? "real"}, APP_ENV=${process.env.APP_ENV ?? "?"})`);
  await listen();
  let lastMaint = 0;
  while (!stopping) {
    try {
      if (Date.now() - lastMaint > 15_000) {
        const reaped = await maintenance();
        let kmcPlans = true; // chỉ một bộ điều phối: Paperclip giữ nhịp thì KMC không lập lịch
        for (const id of await defaultOrgIds()) if ((await currentPlanner(id)) === "paperclip") kmcPlans = false;
        const fired = kmcPlans ? await fireSchedules() : 0;
        const sent = await dispatchAllOutboxes();
        const b = await batchWork();
        for (const id of await defaultOrgIds()) {
          await syncGoogle(id);
          await syncMeta(id);
          await a01SweepEscalations(id);
          await escalateStaleApprovals(id);
          await assignmentSweep(id);
          await emailNotifications(id);
        }
        if (reaped || fired || sent || b.submitted || b.completed) console.log(`[worker] reaped=${reaped} schedules=${fired} outbox=${sent} batch_submitted=${b.submitted} batch_done=${b.completed}`);
        lastMaint = Date.now();
      }
      const did = await runOnce();
      if (!did) await sleep(Math.min(IDLE_MS, 15_000));
    } catch (e) {
      console.error("[worker] loop error:", e instanceof Error ? e.message : e);
      await sleep(3000);
    }
  }
  await closePool();
  console.log("[worker] stopped");
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopping = true; wake?.(); });
loop();
