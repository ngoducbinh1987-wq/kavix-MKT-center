/* Long-running worker: claims tasks from the Postgres queue, fires schedules, reaps expired leases, dispatches the outbox.
   Run as its own process/container (never inside a web request):  npm run worker */
import { closePool } from "@/lib/db";
import { runOnce, fireSchedules, maintenance, dispatchAllOutboxes, WORKER_ID } from "./runner";

let stopping = false;
const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 3000);

async function loop() {
  console.log(`[worker] ${WORKER_ID} started (AI_MODE=${process.env.AI_MODE ?? "real"}, APP_ENV=${process.env.APP_ENV ?? "?"})`);
  let lastMaint = 0;
  while (!stopping) {
    try {
      if (Date.now() - lastMaint > 15_000) {
        const reaped = await maintenance();
        const fired = await fireSchedules();
        const sent = await dispatchAllOutboxes();
        if (reaped || fired || sent) console.log(`[worker] reaped=${reaped} schedules_fired=${fired} outbox=${sent}`);
        lastMaint = Date.now();
      }
      const did = await runOnce();
      if (!did) await new Promise((r) => setTimeout(r, IDLE_MS));
    } catch (e) {
      console.error("[worker] loop error:", e instanceof Error ? e.message : e);
      await new Promise((r) => setTimeout(r, IDLE_MS));
    }
  }
  await closePool();
  console.log("[worker] stopped");
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopping = true; });
loop();
