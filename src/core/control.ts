import type { PoolClient } from "pg";

/** Kill switch: 'all' stops new jobs and every external write; a channel scope stops that channel. */
export async function killSwitchActive(c: PoolClient, scope?: string): Promise<{ active: boolean; scope?: string; reason?: string }> {
  const r = await c.query(
    "select scope, reason from kmc.control_flags where active and (scope = 'all' or scope = $1) order by scope = 'all' desc limit 1",
    [scope ?? "all"],
  );
  return r.rowCount ? { active: true, scope: r.rows[0].scope, reason: r.rows[0].reason } : { active: false };
}

export async function setKillSwitch(c: PoolClient, orgId: string, scope: string, active: boolean, reason: string, actor: string) {
  await c.query(
    `insert into kmc.control_flags (org_id, scope, active, reason, set_by, set_at) values ($1,$2,$3,$4,$5, now())
     on conflict (org_id, scope) do update set active = excluded.active, reason = excluded.reason, set_by = excluded.set_by, set_at = now()`,
    [orgId, scope, active, reason, actor],
  );
  if (active) {
    // Stop queued outbound side effects for that scope; in-flight ones go to 'unknown' reconcile by the dispatcher.
    await c.query(
      `update kmc.outbox set status = 'blocked', last_error = 'kill switch: ' || $2
        where org_id = $1 and status = 'pending' and ($3 = 'all' or scope->>'channel' = replace($3, 'channel:', ''))`,
      [orgId, reason, scope],
    );
  }
  await c.query(
    "insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,$3,'control_flag',$4,$5)",
    [orgId, actor, active ? "killswitch.on" : "killswitch.off", scope, JSON.stringify({ reason })],
  );
}
