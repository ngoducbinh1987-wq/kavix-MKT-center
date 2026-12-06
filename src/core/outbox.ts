import { withOrg } from "@/lib/db";
import { killSwitchActive, wpLiveAllowed } from "./control";
import { renderMarkdownToHtml } from "./content";
import { upsertPost, wpCategoryFor, wpConfigFromEnv, wpDraftConfig, UnknownOutcomeError } from "./adapters/wordpress";

/** Outbox dispatcher. Re-validates kill switch + approval + hash right before the side effect.
 *  'unknown' rows are reconciled (lookup) before any retry. */
export async function dispatchOutbox(orgId: string, limit = 5): Promise<number> {
  const ctx = { orgId, actor: "system:outbox", role: "kmc_worker" as const };
  const rows = await withOrg(ctx, async (c) =>
    (await c.query(
      `update kmc.outbox set status = 'sending', attempts = attempts + 1
        where id in (select id from kmc.outbox where status in ('pending','unknown') and next_retry_at <= now() order by created_at for update skip locked limit $1)
        returning *`, [limit])).rows,
  );
  for (const o of rows) {
    try {
      const prep = await withOrg(ctx, async (c) => {
        const ks = await killSwitchActive(c, `channel:${o.scope?.channel ?? "wordpress"}`);
        if (ks.active) return { blocked: `kill switch ${ks.scope}` };
        if (o.approval_id) {
          const ap = (await c.query("select status, artifact_hash, scope from kmc.approvals where id = $1", [o.approval_id])).rows[0];
          if (!ap || !["approved", "used"].includes(ap.status) || ap.artifact_hash !== o.artifact_hash) return { blocked: "approval không còn hợp lệ" };
        }
        const v = o.payload?.version_id
          ? (await c.query("select v.*, i.id as item_id, i.content_type from kmc.content_versions v join kmc.content_items i on i.id = v.content_item_id where v.id = $1", [o.payload.version_id])).rows[0]
          : null;
        return { v, live: await wpLiveAllowed(c) };
      });
      if ("blocked" in prep) {
        await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = $2 where id = $1", [o.id, prep.blocked]));
        continue;
      }
      const v = prep.v;
      if (o.action_type === "publish_website") {
        const env = (o.scope?.env ?? "staging") as "staging" | "production";
        // "staging" scope = draft target (staging site, or kavix.vn in draft-only mode). Real production publishing stays locked.
        const cfg = env === "staging" ? wpDraftConfig() : wpConfigFromEnv(env, prep.live);
        if (!cfg) {
          await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = $2 where id = $1", [o.id, env === "staging" ? "Chưa cấu hình nơi tạo bản nháp WordPress (staging hoặc WP_DRAFTS_ON_PRODUCTION)" : "Production bị khóa"]));
          continue;
        }
        const slug = (v.meta?.slug as string) || `kmc-${String(v.item_id).slice(0, 8)}`;
        const ids = (await withOrg(ctx, (c) => c.query("select distinct external_id, content_item_id from kmc.publications where channel = 'wordpress' and external_id is not null"))).rows as { external_id: string; content_item_id: string }[];
        const takenIds = ids.filter((x) => x.content_item_id !== v.item_id).map((x) => x.external_id);
        const ownIds = ids.filter((x) => x.content_item_id === v.item_id).map((x) => x.external_id);
        const res = await upsertPost(cfg, { takenIds, ownIds, slug, title: v.title, html: renderMarkdownToHtml(v.body), status: !cfg.draftOnly && o.scope?.wp_status === "publish" ? "publish" : "draft", excerpt: v.meta?.meta_description, categories: [wpCategoryFor(v.content_type)] });
        await withOrg(ctx, async (c) => {
          await c.query("update kmc.outbox set status = 'sent', external_id = $2, last_error = null where id = $1", [o.id, String(res.id)]);
          await c.query(
            `update kmc.publications set status = $1, external_id = $2, url = $3, published_at = case when $1 = 'published' then now() else published_at end
              where idempotency_key = $4 and channel = 'wordpress'`,
            [res.status === "publish" ? "published" : "approved", String(res.id), res.link, o.idempotency_key],
          );
          if (res.status === "publish") {
            await c.query("update kmc.content_items set status = 'published' where id = $1", [v.item_id]);
            await c.query(
              `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
               select $1, u.id, 'content_published', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','marketing') on conflict do nothing`,
              [orgId, `Đã đăng: ${v.title}`.slice(0, 200), res.link, `/content/${v.item_id}`, `published:${o.idempotency_key}`]);
          }
          await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:outbox','wordpress.upsert','outbox',$2,$3)",
            [orgId, o.id, JSON.stringify({ wp_id: res.id, link: res.link, reconciled: res.reconciled, env, site: cfg.baseUrl, draft_only: !!cfg.draftOnly })]);
        });
      } else {
        await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = 'adapter chưa bật cho hành động này' where id = $1", [o.id]));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const unknown = e instanceof UnknownOutcomeError;
      await withOrg(ctx, async (c) => {
        if (o.attempts >= 3 && !unknown) {
          await c.query("update kmc.outbox set status = 'dead_letter', last_error = $2 where id = $1", [o.id, msg]);
          await c.query("insert into kmc.dead_letters (org_id, source_type, source_id, reason) values ($1,'outbox',$2,$3)", [orgId, o.id, msg]);
          await c.query(
            `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
             select $1, u.id, 'a01_assigned', 'Không đưa được bài lên kavix.vn sau 3 lần', $2, $3, $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin') on conflict do nothing`,
            [orgId, msg.slice(0, 500), `/content/${o.target_id}`, `outbox:${o.id}`]);
        } else {
          await c.query(
            "update kmc.outbox set status = $2, last_error = $3, next_retry_at = now() + make_interval(secs => $4) where id = $1",
            [o.id, unknown ? "unknown" : "failed", msg, Math.min(600, 2 ** o.attempts * 10)],
          );
          if (!unknown) await c.query("update kmc.outbox set status = 'pending' where id = $1", [o.id]);
        }
      });
    }
  }
  return rows.length;
}
