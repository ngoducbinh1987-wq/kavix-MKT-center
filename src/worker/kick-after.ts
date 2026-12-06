import { after } from "next/server";
import { kick } from "./tick";

/** On serverless hosting (WORKER_MODE=serverless) process ready tasks right after the response is sent. */
export function kickAfterResponse() {
  if (process.env.WORKER_MODE !== "serverless") return; // a long-running worker (npm run worker) handles it
  try { after(() => kick().then(() => undefined)); } catch { /* outside a request scope (tests/scripts) */ }
}
