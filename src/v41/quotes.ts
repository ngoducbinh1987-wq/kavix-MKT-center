/* KMC 4.1 — Quy trình báo giá (đặc tả §IX): yêu cầu giá → đủ nhu cầu → đối chiếu nội bộ → phân loại → chính sách → dự thảo (code tính)
   → rule engine → người có thẩm quyền duyệt (đúng khách, nội dung, phiên bản, hạn) → gửi qua Sales Inbox → CRM → chăm sóc.
   DB (quote_guard) chặn gửi khi: chưa duyệt, đổi nội dung sau duyệt, hết hạn, chính sách đổi, sai đường giá. AI không có hàm nào để duyệt. */
import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";
import { decideApproval } from "@/core/approvals";
import { computeQuote, loadPolicies, todayVN, PricingError, type QuoteLineReq, type Segment } from "./pricing";
import { checkPricingRoute, queueSend, type Who } from "./inbox";
import { LOAI_TO_SEGMENT, type Profile } from "./profile";

const RANK: Record<string, number> = { sales: 1, admin: 1, ceo: 9 };
const fmt = (n: number) => n.toLocaleString("vi-VN");

async function quoteHash(c: PoolClient, id: string): Promise<string> {
  return (await c.query("select kmc.quote_hash(lead_id, items, amount_vnd, valid_until) h from kmc.quotes where id = $1", [id])).rows[0].h;
}

async function newRef(c: PoolClient) {
  const n = (await c.query("select count(*)::int n from kmc.quotes where created_at::date = current_date")).rows[0].n + 1;
  return `BG-${todayVN().replace(/-/g, "")}-${String(n).padStart(3, "0")}`;
}

async function openApproval(c: PoolClient, orgId: string, quoteId: string, requestedBy: { user?: string; agent?: string }, summary: string, scope: Record<string, unknown>) {
  const h = await quoteHash(c, quoteId);
  const ap = (await c.query(
    `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_user, requested_by_agent, expires_at)
     values ($1,'price_commit','quote',$2,$3,$4,$5,$6,$7, now() + interval '48 hours') returning id`,
    [orgId, quoteId, h, JSON.stringify(scope), summary.slice(0, 200), requestedBy.user ?? null, requestedBy.agent ?? null])).rows[0].id as string;
  await c.query("update kmc.quotes set status = 'pending_approval', approval_id = $2 where id = $1", [quoteId, ap]);
  return ap;
}

/** Dự thảo báo giá bằng CHÍNH SÁCH (code tính). Đường giá không phải "policy" → từ chối, chuyển Sales (không nói lý do). */
export async function createPolicyQuote(c: PoolClient, orgId: string, convId: string, lines: QuoteLineReq[], by: { user?: string; agent?: string }) {
  const cv = (await c.query("select * from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (!cv?.lead_id) throw new AppError("NO_LEAD", "Hội thoại chưa gắn lead CRM", 422);
  const route = await checkPricingRoute(c, convId);
  if (route !== "policy") {
    await c.query("update kmc.sales_conversations set stage = 'quote_requested', next_action = 'Sales phụ trách lập báo giá', next_action_at = now() where id = $1", [convId]);
    throw new AppError("PRICE_ROUTE_SALES", route === "verify_first" ? "Cần xác minh nội bộ trước khi báo giá — đã chuyển Sales" : "Báo giá do Sales phụ trách quyết định — đã chuyển Sales", 409);
  }
  const p = cv.profile as Profile;
  const segment: Segment | null = p.loai_khach?.s === "confirmed" ? LOAI_TO_SEGMENT[p.loai_khach.v] ?? null : null;
  let calc;
  try {
    calc = computeQuote(await loadPolicies(c), { segment, customerRef: cv.lead_id, lines, on: todayVN() });
  } catch (e) {
    if (e instanceof PricingError) {
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, result, detail) values ($1, kmc.current_actor(), 'quote.refused', 'sales_conversation', $2, 'denied', $3)",
        [orgId, convId, JSON.stringify({ code: e.code, message: e.message })]);
      throw new AppError(`PRICING_${e.code}`, `Không báo giá: ${e.message}`, 422);
    }
    throw e;
  }
  const q = (await c.query(
    `insert into kmc.quotes (org_id, lead_id, quote_ref, amount_vnd, items, status, valid_until, created_by, conversation_id, computed_by, pricing_snapshot, required_role, price_route)
     values ($1,$2,$3,$4,$5,'draft',$6,$7,$8,'policy_engine',$9,$10,'policy') returning id`,
    [orgId, cv.lead_id, await newRef(c), calc.total, JSON.stringify(calc.lines), calc.valid_until, by.user ? `user:${by.user}` : `agent:${by.agent}`, convId,
      JSON.stringify({ policy_ids: calc.policy_ids, segment, terms: calc.terms, notes: calc.notes, max_discount_pct: calc.max_discount_pct, on: todayVN() }), calc.required_role])).rows[0].id as string;
  const ap = await openApproval(c, orgId, q, by, `Báo giá ${fmt(calc.total)} đ — cần ${calc.required_role} duyệt`, { conversation_id: convId, required_role: calc.required_role });
  await c.query("update kmc.sales_conversations set stage = 'quote_requested' where id = $1 and stage not in ('won','lost','negotiating')", [convId]);
  return { quoteId: q, approvalId: ap, calc };
}

/** Báo giá do Sales/CEO tự định giá (khách phải xử lý riêng, hoặc ngoài chính sách). Vẫn phải được duyệt. */
export async function createManualQuote(c: PoolClient, who: Who, convId: string, lines: { sku: string; qty: number; unit: string; unit_price: number }[], validUntil: string, note: string) {
  if (!["ceo", "sales"].includes(who.role)) throw new AppError("FORBIDDEN", "Chỉ Sales/CEO lập báo giá thủ công", 403);
  const cv = (await c.query("select * from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (!cv?.lead_id) throw new AppError("NO_LEAD", "Hội thoại chưa gắn lead CRM", 422);
  if (!lines.length || lines.some((l) => !(l.qty > 0) || !(l.unit_price > 0))) throw new AppError("BAD_REQUEST", "Dòng hàng thiếu số lượng/đơn giá", 422);
  const items = lines.map((l) => ({ ...l, amount: Math.round(l.unit_price * l.qty) }));
  const total = items.reduce((s, x) => s + x.amount, 0);
  const q = (await c.query(
    `insert into kmc.quotes (org_id, lead_id, quote_ref, amount_vnd, items, status, valid_until, created_by, conversation_id, computed_by, pricing_snapshot, required_role, price_route)
     values ($1,$2,$3,$4,$5,'draft',$6,$7,$8,'sales_manual',$9,'ceo',$10) returning id`,
    [who.orgId, cv.lead_id, await newRef(c), total, JSON.stringify(items), validUntil, `user:${who.userId}`, convId, JSON.stringify({ note }), cv.pricing_route])).rows[0].id as string;
  const ap = await openApproval(c, who.orgId, q, who.role === "ceo" ? { agent: "HUMAN" } : { user: who.userId }, `Báo giá thủ công ${fmt(total)} đ`, { conversation_id: convId, manual: true });
  return { quoteId: q, approvalId: ap };
}

/** Văn bản báo giá gửi khách — dựng từ chính báo giá đã duyệt (không do AI viết số). */
export function quoteText(q: { quote_ref: string; items: { sku: string; qty: number; unit: string; unit_price: number; amount: number }[]; amount_vnd: string | number; valid_until: string | Date; terms?: { payment?: string; shipping?: string } }) {
  const vu = typeof q.valid_until === "string" ? q.valid_until.slice(0, 10) : q.valid_until.toISOString().slice(0, 10);
  const rows = q.items.map((x) => `- ${x.sku}: ${fmt(x.qty)} ${x.unit} × ${fmt(x.unit_price)} đ = ${fmt(x.amount)} đ`);
  return [`Kavix gửi anh/chị báo giá ${q.quote_ref}:`, ...rows, `Tổng: ${fmt(Number(q.amount_vnd))} đ (hiệu lực đến ${vu.split("-").reverse().join("/")}).`,
    q.terms?.payment ? `Thanh toán: ${q.terms.payment}` : null, q.terms?.shipping ? `Vận chuyển: ${q.terms.shipping}` : null,
    "Anh/chị cần điều chỉnh số lượng hay quy cách, em báo Sales cập nhật ạ."].filter(Boolean).join("\n");
}

/** Người có thẩm quyền duyệt báo giá → tạo tin báo giá (đã duyệt cùng lúc, đúng nội dung) → hàng gửi nếu kênh cho phép. */
export async function approveQuote(c: PoolClient, who: Who, quoteId: string) {
  const q = (await c.query("select * from kmc.quotes where id = $1 for update", [quoteId])).rows[0];
  if (!q) throw new AppError("NOT_FOUND", "Không thấy báo giá", 404);
  if (q.status !== "pending_approval" || !q.approval_id) throw new AppError("NOT_PENDING", `Báo giá đang ở trạng thái ${q.status}`, 409);
  if ((RANK[who.role] ?? 0) < (RANK[q.required_role ?? "ceo"] ?? 9)) throw new AppError("FORBIDDEN", `Báo giá này cần ${q.required_role} duyệt`, 403);
  await decideApproval(c, { userId: who.userId, role: who.role, orgId: who.orgId }, q.approval_id, "approved", "Duyệt báo giá", await quoteHash(c, quoteId));
  await c.query("update kmc.quotes set status = 'approved' where id = $1", [quoteId]);
  if (!q.conversation_id) return { quoteId, messageId: null, queued: false };
  const cv = (await c.query("select channel from kmc.sales_conversations where id = $1", [q.conversation_id])).rows[0];
  // Zalo cá nhân giai đoạn 1: KMC không gửi; Sales gửi PDF bản đã duyệt từ điện thoại, KMC đối chiếu dấu vân tay khi nhận được tin.
  if (cv.channel === "zalo") return { quoteId, messageId: null, queued: false, reason: "Zalo: Sales gửi PDF bản đã duyệt từ điện thoại" };
  const text = quoteText({ ...q, terms: q.pricing_snapshot?.terms });
  const mid = (await c.query(
    `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, status, quote_id, commercial)
     values ($1,$2,'out','system','quote:' || $3,$4,'pending_approval',$5,true) returning id`, [who.orgId, q.conversation_id, q.quote_ref, text, quoteId])).rows[0].id as string;
  const ap = (await c.query(
    `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_agent, expires_at)
     values ($1,'send_external','sales_message',$2,$3,$4,$5,'SYSTEM', now() + interval '24 hours') returning id`,
    [who.orgId, mid, sha256(text), JSON.stringify({ channel: cv.channel, quote_id: quoteId }), `Gửi báo giá ${q.quote_ref}`])).rows[0].id as string;
  await decideApproval(c, { userId: who.userId, role: who.role, orgId: who.orgId }, ap, "approved", "Gửi báo giá đã duyệt", sha256(text));
  await c.query("update kmc.sales_messages set approval_id = $2, status = 'approved' where id = $1", [mid, ap]);
  const r = await queueSend(c, who.orgId, mid);
  return { quoteId, messageId: mid, ...r };
}
