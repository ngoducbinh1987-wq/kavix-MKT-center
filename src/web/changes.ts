/* Sổ thay đổi website + luật quyền của A01 trên kavix.vn (CEO duyệt 18/12/2026 "Biên tập viên + SEO"):
   - TỰ LÀM (ghi sổ, hoàn tác được): sửa tiêu đề/mô tả/từ khóa SEO; sửa MỘT đoạn nội dung của MỘT trang (tìm đúng 1 chỗ → thay).
     Giới hạn web_admin.auto_per_day lần/ngày; vượt → phải xin duyệt. Nội dung mới qua kiểm claim (không suy rộng thông số chưa duyệt),
     không chèn script/iframe/form.
   - PHẢI CEO DUYỆT (phiếu seo_change): chuyển hướng 301 (gộp trang, đổi URL). Duyệt xong mới áp.
   - KHÔNG CÓ: cài plugin, sửa giao diện, cài đặt, người dùng, xóa trang (vai trò Editor và công cụ đều không có).
   - Dừng khẩn cấp: kill switch channel:wordpress hoặc web_admin.mode = off → mọi ghi bị chặn, đọc vẫn được. */
import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";
import { killSwitchActive } from "@/core/control";
import { requestApproval } from "@/core/approvals";
import { checkClaims } from "@/v42/a01_guard";
import { addRedirect, fetchSite, getRaw, putRaw, removeRedirect, setSeo, wpAdminConfig, type SeoFields, type WpAdminConfig } from "./wp_admin";

type Fetch = typeof fetch;
export interface WebCtx { orgId: string; actor: string; taskId?: string | null; cfg?: WpAdminConfig | null; fetch?: Fetch }
export interface WebSettings { mode: "on" | "off"; auto_per_day: number }

export async function webSettings(c: PoolClient): Promise<WebSettings> {
  const v = (await c.query("select value from kmc.org_settings where key = 'web_admin'")).rows[0]?.value ?? {};
  return { mode: v.mode === "on" ? "on" : "off", auto_per_day: Number.isFinite(Number(v.auto_per_day)) ? Math.max(0, Number(v.auto_per_day)) : 15 };
}

/** Điều kiện ghi lên kavix.vn. Trả lý do chặn (tiếng Việt) hoặc null. */
export async function writeBlocked(c: PoolClient, ctx: WebCtx, auto: boolean): Promise<string | null> {
  const s = await webSettings(c);
  if (s.mode !== "on") return "Quản trị web của A01 đang tắt (org_settings web_admin.mode = off)";
  const k = await killSwitchActive(c, "channel:wordpress");
  if (k.active) return `Kênh WordPress đang dừng khẩn cấp${k.reason ? `: ${k.reason}` : ""}`;
  if (!(ctx.cfg ?? wpAdminConfig())) return "Máy chủ chưa có tài khoản WordPress kmc-ai (WP_PRODUCTION_URL/USER/APP_PASSWORD)";
  if (auto) {
    const n = Number((await c.query(
      // Chỉ đếm lần sửa tự động của chính tác nhân này (18/12: sửa tay theo danh sách CEO duyệt không được ăn vào hạn mức của A01).
      `select count(*) n from kmc.web_changes where status in ('applied','rolled_back') and approval_id is null and rollback_of is null
         and actor = $1 and (created_at at time zone 'Asia/Ho_Chi_Minh')::date = (now() at time zone 'Asia/Ho_Chi_Minh')::date`, [ctx.actor])).rows[0].n);
    if (n >= s.auto_per_day) return `Đã sửa tự động ${n}/${s.auto_per_day} lần hôm nay — phần còn lại để mai hoặc xin CEO duyệt`;
  }
  return null;
}

const cfgOf = (ctx: WebCtx) => { const x = ctx.cfg ?? wpAdminConfig(); if (!x) throw new AppError("WP_ADMIN_MISSING", "Chưa cấu hình tài khoản WordPress", 422); return x; };

async function log(c: PoolClient, ctx: WebCtx, row: { kind: string; url?: string | null; wpId?: number | null; wpType?: string | null; before: unknown; after: unknown; reason: string; status: string; approvalId?: string | null; rollbackOf?: string | null; error?: string | null }) {
  const r = await c.query(
    `insert into kmc.web_changes (org_id, kind, target_url, wp_id, wp_type, before, after, reason, status, approval_id, rollback_of, actor, task_id, error, applied_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, case when $9 = 'applied' then now() end) returning id`,
    [ctx.orgId, row.kind, row.url ?? null, row.wpId ?? null, row.wpType ?? null, JSON.stringify(row.before ?? {}), JSON.stringify(row.after ?? {}), row.reason.slice(0, 1000),
      row.status, row.approvalId ?? null, row.rollbackOf ?? null, ctx.actor, ctx.taskId ?? null, row.error ?? null]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,$3,'web_change',$4,$5)",
    [ctx.orgId, ctx.actor, `web.${row.kind}.${row.status}`, r.rows[0].id, JSON.stringify({ url: row.url, wp_id: row.wpId, reason: row.reason.slice(0, 300) })]);
  return r.rows[0].id as string;
}

/* ------------------------------ SEO meta (tự làm) ------------------------------ */
export async function applySeoMeta(c: PoolClient, ctx: WebCtx, a: { wpId: number; url?: string; fields: SeoFields; reason: string }) {
  const fields = Object.fromEntries(Object.entries(a.fields).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v).trim()])) as SeoFields;
  if (!Object.keys(fields).length) return { tu_choi: "Không có trường nào để sửa (tieu_de / mo_ta / tu_khoa_chinh)" };
  if ((fields.title?.length ?? 0) > 70) return { tu_choi: `Tiêu đề SEO ${fields.title!.length} ký tự — tối đa 70 (nên ≤ 60)` };
  if ((fields.description?.length ?? 0) > 160) return { tu_choi: `Mô tả ${fields.description!.length} ký tự — tối đa 160` };
  const claimIssues = await claimProblems(c, Object.values(fields).join("\n"));
  if (claimIssues) return claimIssues;
  const blocked = await writeBlocked(c, ctx, true);
  if (blocked) return { tu_choi: blocked };
  const r = await setSeo(cfgOf(ctx), a.wpId, fields, ctx.fetch);
  const id = await log(c, ctx, { kind: "seo_meta", url: a.url, wpId: a.wpId, before: r.before, after: r.after, reason: a.reason, status: "applied" });
  return { da_sua: true, ma_thay_doi: id, truoc: r.before, sau: r.after };
}

/* ------------------------------ Nội dung (tự làm, 1 đoạn) ------------------------------ */
const FORBIDDEN_HTML = /<\s*(script|iframe|object|embed|form|input|style|link|meta)\b|\son[a-z]+\s*=|javascript:/i;

async function claimProblems(c: PoolClient, text: string) {
  const approved = (await c.query("select statement from kmc.claims where status = 'approved' and (valid_until is null or valid_until >= current_date)")).rows.map((r) => String(r.statement));
  const issues = checkClaims(text, approved);
  return issues.length ? { tu_choi: "Chữ mới có thông số/tiêu chuẩn chưa có claim đã duyệt — không đưa lên website.", cau_sai: issues.map((x) => x.quote), cach_sua: issues[0].fix } : null;
}

export async function applyContentEdit(c: PoolClient, ctx: WebCtx, a: { wpId: number; wpType: "page" | "post"; find: string; replace: string; reason: string }) {
  if (a.find.trim().length < 8) return { tu_choi: "Đoạn cũ quá ngắn — chép nguyên văn ít nhất 8 ký tự để thay đúng chỗ" };
  if (a.replace.length > 20000) return { tu_choi: "Đoạn mới quá dài (> 20.000 ký tự) — sửa từng phần" };
  if (FORBIDDEN_HTML.test(a.replace)) return { tu_choi: "Không được chèn script/iframe/form/style hay thuộc tính sự kiện vào nội dung" };
  const claimIssues = await claimProblems(c, a.replace.replace(/<[^>]+>/g, " "));
  if (claimIssues) return claimIssues;
  const blocked = await writeBlocked(c, ctx, true);
  if (blocked) return { tu_choi: blocked };
  const cfg = cfgOf(ctx);
  const cur = await getRaw(cfg, a.wpType, a.wpId, ctx.fetch);
  const raw = cur.content.raw;
  const n = raw.split(a.find).length - 1;
  if (n !== 1) return { tu_choi: n === 0 ? "Không tìm thấy đoạn cũ trong nội dung trang (phải chép nguyên văn từ mã nội dung, kể cả thẻ HTML)" : `Đoạn cũ xuất hiện ${n} lần — chép dài hơn để chỉ khớp 1 chỗ` };
  const next = raw.replace(a.find, () => a.replace);
  const w = await putRaw(cfg, a.wpType, a.wpId, next, ctx.fetch);
  const id = await log(c, ctx, { kind: "content_edit", url: w.link, wpId: a.wpId, wpType: a.wpType,
    before: { find: a.find, content_sha256: sha256(raw), content: raw }, after: { replace: a.replace, content_sha256: sha256(next) }, reason: a.reason, status: "applied" });
  return { da_sua: true, ma_thay_doi: id, url: w.link };
}

/* ------------------------------ Chuyển hướng 301 (CEO duyệt) ------------------------------ */
export async function proposeRedirect(c: PoolClient, ctx: WebCtx, a: { from: string; to: string; reason: string }) {
  const host = (u: string) => { try { return new URL(u, "https://kavix.vn").host; } catch { return ""; } };
  if (host(a.from) !== "kavix.vn" || host(a.to) !== "kavix.vn") return { tu_choi: "Chỉ chuyển hướng trong kavix.vn" };
  const p = (u: string) => new URL(u, "https://kavix.vn").pathname.replace(/\/?$/, "/").toLowerCase();
  if (p(a.from) === "/" || p(a.from) === p(a.to)) return { tu_choi: "Không chuyển hướng trang chủ hoặc về chính nó" };
  const blocked = await writeBlocked(c, ctx, false);
  if (blocked) return { tu_choi: blocked };
  // Không đề xuất 301 tạo vòng/chuỗi hoặc trùng: kiểm danh sách 301 đang có trên site trước khi xin CEO duyệt.
  try {
    const cur = (await fetchSite(cfgOf(ctx), ctx.fetch)).redirects;
    const hit = cur.find((r) => r.from === p(a.to)) ? `Đích ${p(a.to)} đang được chuyển 301 sang trang khác — chọn đích cuối cùng`
      : cur.find((r) => r.from === p(a.from)) ? `${p(a.from)} đã có chuyển hướng 301 rồi`
      : cur.find((r) => p(r.to) === p(a.from)) ? `${p(a.from)} đang là đích của chuyển hướng khác — chuyển đi sẽ tạo chuỗi`
      : null;
    if (hit) return { tu_choi: hit };
  } catch { /* không đọc được danh sách thì vẫn để plugin chặn khi áp */ }
  const scope = { kind: "web_change", change: "redirect_add", from: p(a.from), to: p(a.to), reason: a.reason };
  const changeId = await log(c, ctx, { kind: "redirect_add", url: `https://kavix.vn${p(a.from)}`, before: {}, after: { from: p(a.from), to: p(a.to) }, reason: a.reason, status: "pending_approval" });
  const ap = await requestApproval(c, { orgId: ctx.orgId, actionType: "seo_change", targetType: "task", targetId: ctx.taskId ?? changeId, hash: sha256(JSON.stringify(scope)),
    scope: { ...scope, change_id: changeId }, summary: `Chuyển hướng 301 ${p(a.from)} → ${p(a.to)}: ${a.reason}`.slice(0, 300), requestedByAgent: "A01", ttlHours: 24 * 7 });
  await c.query("update kmc.web_changes set approval_id = $2 where id = $1", [changeId, ap.id]);
  return { cho_duyet: true, phieu: ap.id, ma_thay_doi: changeId };
}

/** Gọi trong decideApproval (cùng giao dịch) khi CEO duyệt/từ chối phiếu seo_change của web. Lỗi mạng → dòng 'failed', phiếu vẫn ghi quyết định. */
export async function onWebApproval(c: PoolClient, orgId: string, actor: string, approvalId: string, decision: "approved" | "rejected", f?: Fetch) {
  const ch = (await c.query("select * from kmc.web_changes where approval_id = $1 and status = 'pending_approval' for update", [approvalId])).rows[0];
  if (!ch) return null;
  if (decision === "rejected") { await c.query("update kmc.web_changes set status = 'rejected' where id = $1", [ch.id]); return { status: "rejected" }; }
  const ctx: WebCtx = { orgId, actor, fetch: f };
  const blocked = await writeBlocked(c, ctx, false);
  if (blocked) { await c.query("update kmc.web_changes set status = 'failed', error = $2 where id = $1", [ch.id, blocked]); return { status: "failed", error: blocked }; }
  try {
    const r = await addRedirect(cfgOf(ctx), ch.after.from, ch.after.to, f);
    await c.query("update kmc.web_changes set status = 'applied', applied_at = now(), after = after || $2::jsonb where id = $1", [ch.id, JSON.stringify({ redirect_id: r.redirect.id, previous: r.before })]);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'web.redirect_add.applied','web_change',$3,$4)", [orgId, actor, ch.id, JSON.stringify({ approval_id: approvalId })]);
    return { status: "applied", redirect_id: r.redirect.id };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
    await c.query("update kmc.web_changes set status = 'failed', error = $2 where id = $1", [ch.id, msg]);
    return { status: "failed", error: msg };
  }
}

/* ------------------------------ Hoàn tác ------------------------------ */
export async function rollbackChange(c: PoolClient, ctx: WebCtx, changeId: string, reason: string) {
  const ch = (await c.query("select * from kmc.web_changes where id = $1 for update", [changeId])).rows[0];
  if (!ch) return { tu_choi: "Không có thay đổi này" };
  if (ch.status !== "applied") return { tu_choi: `Thay đổi đang ở trạng thái ${ch.status} — chỉ hoàn tác được thay đổi đã áp` };
  const blocked = await writeBlocked(c, ctx, false);
  if (blocked) return { tu_choi: blocked };
  const cfg = cfgOf(ctx);
  let after: unknown = {};
  if (ch.kind === "seo_meta") {
    const r = await setSeo(cfg, ch.wp_id, ch.before as SeoFields, ctx.fetch);
    after = r.after;
  } else if (ch.kind === "content_edit") {
    const cur = await getRaw(cfg, ch.wp_type, ch.wp_id, ctx.fetch);
    const raw = cur.content.raw;
    // Trang chưa bị sửa thêm → khôi phục nguyên bản; đã có người sửa sau đó → chỉ đổi đoạn mới về đoạn cũ (không ghi đè sửa của người khác).
    const restored = sha256(raw) === ch.after.content_sha256 ? String(ch.before.content)
      : raw.split(String(ch.after.replace)).length === 2 ? raw.replace(String(ch.after.replace), () => String(ch.before.find)) : null;
    if (restored === null) return { tu_choi: "Trang đã bị sửa thêm ở đúng đoạn này — không tự hoàn tác được, dùng Bản sửa đổi (Revisions) của WordPress" };
    await putRaw(cfg, ch.wp_type, ch.wp_id, restored, ctx.fetch);
    after = { content_sha256: sha256(restored) };
  } else if (ch.kind === "redirect_add") {
    await removeRedirect(cfg, String(ch.after.redirect_id), ctx.fetch);
    after = { removed: ch.after.redirect_id };
  } else return { tu_choi: `Không hoàn tác được loại ${ch.kind}` };
  await c.query("update kmc.web_changes set status = 'rolled_back', rolled_back_at = now() where id = $1", [changeId]);
  const id = await log(c, ctx, { kind: ch.kind === "redirect_add" ? "redirect_remove" : ch.kind, url: ch.target_url, wpId: ch.wp_id, wpType: ch.wp_type, before: ch.after, after, reason, status: "applied", rollbackOf: changeId });
  return { da_hoan_tac: true, ma_thay_doi: id };
}
