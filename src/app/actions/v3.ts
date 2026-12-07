"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAction, db } from "@/lib/session";
import { audit } from "@/lib/audit";
import type { PoolClient } from "pg";

const v3Audit = (c: PoolClient, u: { orgId: string; userId: string }, action: string, type: string, id: string | null, detail: Record<string, unknown>) => audit({ orgId: u.orgId, actor: `user:${u.userId}` }, action, type, id, "ok", detail, c);
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, ok: string | null, err?: string): never => redirect(`${path}?${ok ? `ok=${encodeURIComponent(ok)}` : `err=${encodeURIComponent(err ?? "Không lưu được")}`}`);

/** CEO đổi hạn mức tháng của một vị trí. Trần cứng ai:day / ai:month không đổi. */
export async function setPositionCapAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ position: z.string().regex(/^P[1-7]$/), cap: z.coerce.number().int().min(0).max(2_000_000) }).safeParse({ position: s(f, "position"), cap: s(f, "cap") });
  if (!p.success) return back("/team", null, "Hạn mức phải từ 0 đến 2.000.000 đ");
  const err = await db(u, async (c) => {
    const other = Number((await c.query("select coalesce(sum(month_cap_vnd),0)::float v from kmc.positions where id <> $1", [p.data.position])).rows[0].v);
    const lim = Number((await c.query("select limit_amount::float v from kmc.budgets where scope = 'ai:month' and approved_by is not null order by period_start desc limit 1")).rows[0]?.v ?? 2_000_000);
    if (other + p.data.cap > lim) return `Tổng hạn mức 7 vị trí sẽ vượt ${lim.toLocaleString("vi-VN")} đ/tháng. Giảm vị trí khác trước.`;
    await c.query("update kmc.positions set month_cap_vnd = $2, updated_at = now() where id = $1", [p.data.position, p.data.cap]);
    await v3Audit(c, u, "v3.position_cap", "position", p.data.position, { cap: p.data.cap });
    return null;
  });
  if (err) return back("/team", null, err);
  revalidatePath("/team");
  return back("/team", "Đã đổi hạn mức");
}

export async function setGoalAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ id: z.string().uuid(), target: z.coerce.number().int().min(0).max(1_000_000_000) }).safeParse({ id: s(f, "id"), target: s(f, "target") });
  if (!p.success) return back("/goals", null, "Mục tiêu không hợp lệ");
  await db(u, async (c) => {
    await c.query("update kmc.goals set target = $2, source = 'ceo', note = 'CEO đặt', updated_at = now() where id = $1 and metric <> 'ai_cost_vnd'", [p.data.id, p.data.target]);
    await v3Audit(c, u, "v3.goal", "goal", p.data.id, { target: p.data.target });
  });
  revalidatePath("/goals");
  return back("/goals", "Đã lưu mục tiêu");
}

export async function addWatchAction(f: FormData) {
  const u = await requireAction("integration.manage");
  const p = z.object({ url: z.string().url().regex(/^https:\/\//).max(500), label: z.string().min(2).max(80), kind: z.enum(["competitor", "regulation", "feed"]) }).safeParse({ url: s(f, "url"), label: s(f, "label"), kind: s(f, "kind") });
  if (!p.success) return back("/automation", null, "Cần địa chỉ https:// và tên gọi");
  await db(u, async (c) => {
    await c.query("insert into kmc.watched_pages (org_id, url, label, kind, created_by) values ($1,$2,$3,$4,$5) on conflict (org_id, url) do update set enabled = true, label = excluded.label, kind = excluded.kind, fail_count = 0, updated_at = now()", [u.orgId, p.data.url, p.data.label, p.data.kind, `user:${u.userId}`]);
    await v3Audit(c, u, "v3.watch_add", "watched_page", null, { url: p.data.url });
  });
  return back("/automation", "Đã thêm trang theo dõi");
}

export async function toggleWatchAction(f: FormData) {
  const u = await requireAction("integration.manage");
  const id = z.string().uuid().safeParse(s(f, "id"));
  if (!id.success) return back("/automation", null, "Không tìm thấy trang");
  await db(u, async (c) => { await c.query("update kmc.watched_pages set enabled = not enabled, fail_count = 0, updated_at = now() where id = $1", [id.data]); await v3Audit(c, u, "v3.watch_toggle", "watched_page", id.data, {}); });
  return back("/automation", "Đã đổi trạng thái");
}
