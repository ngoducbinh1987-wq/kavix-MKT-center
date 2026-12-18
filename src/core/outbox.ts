import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { killSwitchActive, wpLiveAllowed } from "./control";
import { renderMarkdownToHtml } from "./content";
import { fbConfigFromEnv, publishPhotoPost, publishPost } from "./adapters/facebook";

/** Lời bài ảnh: bài ảnh không có khung xem trước link → đặt đường dẫn bài kavix.vn cuối lời. */
export const photoCaption = (body: string, link: string | null, hotline?: string | null) =>
  [body.trim(), [link ? `👉 Đọc chi tiết: ${link}` : "", hotline ? `📞 Hotline/Zalo: ${hotline}` : ""].filter(Boolean).join("\n")].filter(Boolean).join("\n\n");
import { ensureFeaturedImage, libraryImages, setFeaturedMediaIfEmpty, updatePostContent, upsertPost, wpCategoryFor, wpConfigFromEnv, wpDraftConfig, UnknownOutcomeError } from "./adapters/wordpress";
import { dispatchSalesMessage } from "@/v41/send";
import { insertFigures, pickImages, usableImages, type LibImage } from "@/web/images";

/** Bài Facebook không đăng được: báo rõ, không để lịch hiện "sắp đăng" mãi. */
async function blockSocial(c: PoolClient, orgId: string, o: { id: string; target_id: string; idempotency_key: string }, why: string) {
  await c.query("update kmc.outbox set status = 'blocked', last_error = $2 where id = $1", [o.id, why]);
  await c.query("update kmc.publications set status = 'cancelled', error = $2 where channel = 'facebook' and idempotency_key = $1", [o.idempotency_key, why]);
  await c.query("update kmc.content_items set status = 'blocked' where id = $1 and status = 'scheduled'", [o.target_id]);
  await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, 'a01_assigned', 'Bài Facebook không đăng', $2, $3, $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
    [orgId, why, `/content/${o.target_id}`, `fb-blocked:${o.id}`]);
}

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
      // KMC 4.1: tin Sales có cổng kiểm riêng trong DB (kmc.sales_assert_sendable) — xem src/v41/send.ts.
      if (o.action_type === "send_sales_message") { await dispatchSalesMessage(orgId, o); continue; }
      const prep = await withOrg(ctx, async (c) => {
        const ks = await killSwitchActive(c, `channel:${o.scope?.channel ?? "wordpress"}`);
        if (ks.active) return { blocked: `kill switch ${ks.scope}` };
        if (o.approval_id) {
          const ap = (await c.query("select status, artifact_hash, scope from kmc.approvals where id = $1", [o.approval_id])).rows[0];
          if (!ap || !["approved", "used"].includes(ap.status) || ap.artifact_hash !== o.artifact_hash) return { blocked: "approval không còn hợp lệ" };
        }
        const v = o.payload?.version_id
          ? (await c.query("select v.*, i.id as item_id, i.content_type, i.channel from kmc.content_versions v join kmc.content_items i on i.id = v.content_item_id where v.id = $1", [o.payload.version_id])).rows[0]
          : null;
        return { v, live: await wpLiveAllowed(c) };
      });
      if ("blocked" in prep) {
        await withOrg(ctx, async (c) => {
          if (o.action_type === "publish_social") await blockSocial(c, orgId, o, prep.blocked!);
          else await c.query("update kmc.outbox set status = 'blocked', last_error = $2 where id = $1", [o.id, prep.blocked]);
        });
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
        const html = renderMarkdownToHtml(v.body);
        const res = await upsertPost(cfg, { takenIds, ownIds, slug, title: v.title, html, status: !cfg.draftOnly && o.scope?.wp_status === "publish" ? "publish" : "draft", excerpt: v.meta?.meta_description, categories: [wpCategoryFor(v.content_type)] });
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
        // V4.3 P12: ảnh đại diện từ Creative Studio (A14 đã duyệt). Bài đã đăng/đã lưu ở trên — lỗi ảnh chỉ ghi nhật ký, không chặn bài.
        let feat: Record<string, unknown>;
        try {
          const { websiteFeaturedImage } = await import("@/creative/social");
          const w = await websiteFeaturedImage(orgId, { id: v.item_id, title: v.title, text: v.body });
          if (!w.img) feat = { skipped: w.note ?? "off", cost_vnd: w.cost_vnd };
          else {
            const r = await ensureFeaturedImage(cfg, res.id, w.img);
            feat = { ...r, asset_id: w.img.asset_id, sha256: w.img.sha256, generated: w.img.generated, cost_vnd: w.cost_vnd };
          }
        } catch (e) { feat = { error: (e as Error).message.slice(0, 300) }; }
        // CEO 18/12/2026: bài website phải có ảnh đại diện + ảnh minh họa. Bài chưa có ảnh nào → chèn ≤ 2 ảnh THẬT hợp chủ đề từ thư viện
        // kavix.vn (chú thích = mô tả ảnh có sẵn). Làm SAU khi bài đã lưu: lỗi ở đây chỉ ghi nhật ký, không chặn hay làm đăng trùng bài.
        let libPick: LibImage[] = [];
        try {
          const lib = await libraryImages(cfg);
          libPick = pickImages(usableImages(lib.images, lib.postIds, res.id), { title: v.title, text: v.body }, 2);
          const withFigs = insertFigures(html, libPick);
          if (withFigs !== html && (!cfg.draftOnly || res.status !== "publish")) { await updatePostContent(cfg, res.id, withFigs); feat = { ...feat, figures: libPick.map((m) => m.id) }; }
        } catch (e) { feat = { ...feat, figures_error: (e as Error).message.slice(0, 200) }; }
        // Studio tắt/ảnh bị A14 loại/lỗi → không để bài trống ảnh đại diện: dùng ảnh thật hợp chủ đề nhất trong thư viện (18/12: bài 2000, 2001, 2022 trống ảnh).
        if (!feat.set && !feat.media_id && libPick[0]) {
          try { feat = { ...feat, fallback: await setFeaturedMediaIfEmpty(cfg, res.id, libPick[0].id), fallback_alt: libPick[0].alt.slice(0, 120) }; }
          catch (e) { feat = { ...feat, fallback_error: (e as Error).message.slice(0, 200) }; }
        }
        if (feat.skipped !== "off" || feat.fallback || feat.figures) await withOrg(ctx, (c) => c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:outbox','wordpress.featured_image','outbox',$2,$3)",
          [orgId, o.id, JSON.stringify({ wp_id: res.id, ...feat })]));
      } else if (o.action_type === "publish_social" && o.payload?.kind === "video") {
        // Video Studio (CEO 15/12/2026): đăng video đã duyệt lên Fanpage. Không tự thử lại sau lần gửi không rõ kết quả (tránh đăng trùng).
        const stop = !o.approval_id || !v || v.hash !== o.artifact_hash || v.channel !== "facebook" ? "Thiếu phê duyệt hoặc sai nội dung"
          : o.attempts > 1 ? "Lần đăng trước không rõ kết quả — kiểm tra Fanpage trước khi đăng lại" : null;
        if (stop) { await withOrg(ctx, (c) => blockSocial(c, orgId, o, stop)); continue; }
        const { loadApprovedRender, fetchRender, postVideoToPage } = await import("@/video/publish");
        let res: { id: string; url: string };
        try {
          const src = await withOrg(ctx, (c) => loadApprovedRender(c, o.payload.job_id, o.payload.sha256));
          if (!src.base) throw new Error("Chưa có địa chỉ Video Worker");
          const bytes = await fetchRender(src.base, src.path, o.payload.sha256);
          res = await postVideoToPage(bytes, v.title, String(v.meta?.video?.caption ?? v.title));
        } catch (e) {
          await withOrg(ctx, (c) => blockSocial(c, orgId, o, `Không đăng được video: ${(e as Error).message}`.slice(0, 500)));
          continue;
        }
        await withOrg(ctx, async (c) => {
          await c.query("update kmc.outbox set status = 'sent', external_id = $2, last_error = null where id = $1", [o.id, res.id]);
          await c.query("update kmc.publications set status = 'published', external_id = $1, url = $2, published_at = now() where idempotency_key = $3 and channel = 'facebook'", [res.id, res.url, o.idempotency_key]);
          await c.query("update kmc.content_items set status = 'published' where id = $1", [v.item_id]);
          await c.query(
            `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
             select $1, u.id, 'content_published', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','marketing') on conflict do nothing`,
            [orgId, `Đã đăng video Fanpage: ${v.title}`.slice(0, 200), res.url, `/content/${v.item_id}`, `published:${o.idempotency_key}`]);
          await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:outbox','facebook.publish_video','outbox',$2,$3)",
            [orgId, o.id, JSON.stringify({ video_id: res.id, url: res.url, job_id: o.payload.job_id })]);
        });
      } else if (o.action_type === "publish_social") {
        const cfg = fbConfigFromEnv();
        // Hai khóa độc lập: phải có approval (đã kiểm ở trên) và phải là bài kênh Facebook.
        const stop = !cfg ? "Máy chủ chưa có mã truy cập Facebook" : !o.approval_id || !v || v.hash !== o.artifact_hash || v.channel !== "facebook" ? "Thiếu phê duyệt hoặc sai nội dung" : null;
        if (stop) {
          await withOrg(ctx, (c) => blockSocial(c, orgId, o, stop));
          continue;
        }
        // Bài có ảnh đã chỉnh (CEO 16/12/2026): dựng lại ảnh, đối chiếu mã băm đã duyệt, đăng dạng ảnh + lời + đường dẫn. Ảnh lệch → chặn, không đăng ảnh khác.
        let res: { id: string; link: string; reconciled: boolean };
        if (v.meta?.photo) {
          let jpeg: Buffer, hotline: string | undefined;
          try {
            hotline = (await withOrg(ctx, (c) => c.query("select value->>'hotline' h from kmc.org_settings where key = 'video_studio'"))).rows[0]?.h as string | undefined;
            if (!hotline) throw new Error("Chưa cài hotline");
            // Ảnh Creative Studio (CEO 16/12 23:38): đọc đúng tệp A14 đã duyệt (kiểm sha256); ảnh bài kavix.vn: dựng lại + đối chiếu mã băm.
            jpeg = v.meta.photo.kind === "creative"
              ? await withOrg(ctx, async (c) => (await import("@/creative/social")).creativePhotoJpeg(c, v.meta.photo))
              : await (await import("@/social/photo")).rebuildApproved(v.meta.photo, hotline);
          } catch (e) {
            await withOrg(ctx, (c) => blockSocial(c, orgId, o, `Không đăng: ${(e as Error).message}`.slice(0, 500)));
            continue;
          }
          res = await publishPhotoPost(cfg!, { message: photoCaption(v.body, o.payload?.link ?? v.meta?.link ?? null, hotline), jpeg });
        } else res = await publishPost(cfg!, { message: v.body, link: o.payload?.link ?? null });
        await withOrg(ctx, async (c) => {
          await c.query("update kmc.outbox set status = 'sent', external_id = $2, last_error = null where id = $1", [o.id, res.id]);
          await c.query("update kmc.publications set status = 'published', external_id = $1, url = $2, published_at = now() where idempotency_key = $3 and channel = 'facebook'", [res.id, res.link, o.idempotency_key]);
          await c.query("update kmc.content_items set status = 'published' where id = $1", [v.item_id]);
          await c.query(
            `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
             select $1, u.id, 'content_published', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','marketing') on conflict do nothing`,
            [orgId, `Đã đăng Facebook: ${v.title}`.slice(0, 200), res.link, `/content/${v.item_id}`, `published:${o.idempotency_key}`]);
          await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:outbox','facebook.publish','outbox',$2,$3)",
            [orgId, o.id, JSON.stringify({ post_id: res.id, link: res.link, reconciled: res.reconciled })]);
        });
      } else {
        await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = 'adapter chưa bật cho hành động này' where id = $1", [o.id]));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const unknown = e instanceof UnknownOutcomeError;
      await withOrg(ctx, async (c) => {
        const social = o.action_type === "publish_social";
        if (o.attempts >= 3 && (!unknown || (social && o.attempts >= 6))) {
          if (social) await c.query("update kmc.publications set status = $2, error = $3 where channel = 'facebook' and idempotency_key = $1", [o.idempotency_key, unknown ? "unknown" : "failed", msg.slice(0, 500)]);
          if (social) await c.query("update kmc.content_items set status = $2 where id = $1", [o.target_id, unknown ? "unknown" : "failed"]);
          // KMC 4.1: tin Sales gửi hỏng hẳn → báo rõ trên khung chat (không để "đang gửi" mãi), để người nhắn tay cho khách.
          if (o.action_type === "send_sales_message") await c.query(
            "update kmc.sales_messages set status = 'failed', block_reason = $2 where id = $1 and status in ('queued','approved')",
            [o.target_id, `Chưa gửi được cho khách: ${msg}`.slice(0, 500) + " — hãy nhắn tay trên Messenger/Meta Business Suite."]);
          await c.query("update kmc.outbox set status = 'dead_letter', last_error = $2 where id = $1", [o.id, msg]);
          await c.query("insert into kmc.dead_letters (org_id, source_type, source_id, reason) values ($1,'outbox',$2,$3)", [orgId, o.id, msg]);
          await c.query(
            `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
             select $1, u.id, 'a01_assigned', $5, $2, $3, $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin') on conflict do nothing`,
            [orgId, msg.slice(0, 500), `/content/${o.target_id}`, `outbox:${o.id}`, social ? "Không đăng được bài Facebook" : "Không đưa được bài lên kavix.vn sau 3 lần"]);
        } else {
          await c.query(
            "update kmc.outbox set status = $2, last_error = $3, next_retry_at = now() + make_interval(secs => $4) where id = $1",
            [o.id, unknown ? "unknown" : "failed", msg, Math.max(social ? 120 : 0, Math.min(600, 2 ** o.attempts * 10))],
          );
          if (!unknown) await c.query("update kmc.outbox set status = 'pending' where id = $1", [o.id]);
        }
      });
    }
  }
  return rows.length;
}
