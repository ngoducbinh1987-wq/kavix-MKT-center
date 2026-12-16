/** Phân cấp quyền quyết định (CEO 06/12/2026: "CEO chỉ giao mục tiêu; A01 tự chốt vướng mắc vận hành").
 *
 *  Cấp 1 — Agent tự làm: thử lại lỗi tạm thời, tự sửa lỗi QA, tự tìm dữ liệu thay thế, nêu phương án.
 *  Cấp 2 — A01 quyết: việc kẹt sau khi Agent đã thử (lỗi kỹ thuật → cho chạy lại có giãn cách; phương án nội bộ
 *          → chạy luôn; kết quả cần xem → nhận và giao người theo mảng; thiếu dữ liệu → giao đúng người phụ trách).
 *  Cấp 3 — Người phụ trách mảng: kỹ thuật (chứng từ, thông số), kinh doanh (đại lý, giá, SLA), marketing (nội dung),
 *          quản trị hệ thống (lỗi kỹ thuật A01 đã thử 2 lần không qua).
 *  Cấp 4 — CEO: mục tiêu, ngân sách, cam kết giá, dừng khẩn cấp. Các cổng duyệt hành động ra ngoài
 *          (đăng web/mạng xã hội, gửi khách, quảng cáo) giữ nguyên theo vai trò trong RBAC.
 *
 *  Mọi quyết định của A01 được ghi vào kmc.a01_decisions (không sửa/xóa được) và tóm tắt trong báo cáo CEO. */
import type { PoolClient } from "pg";
import { createWorkflowRun, WORKFLOWS } from "./workflows";
import type { AgentOutput } from "./ai/schema";

export type Level = "agent" | "a01" | "role" | "ceo";
export type OwnerRole = "technical" | "sales" | "marketing" | "admin" | "ceo";

/** Bảng phân quyền hiển thị cho người dùng (trang Cài đặt → Agent). */
export const DECISION_RIGHTS: { level: Level; who: string; decides: string[] }[] = [
  { level: "agent", who: "Từng Agent (A02–A10)", decides: ["Thử lại lỗi tạm thời (tối đa 3 lần)", "Tự sửa lỗi QA rồi kiểm tra lại", "Tìm dữ liệu thay thế khi thiếu đầu vào", "Nêu phương án kèm việc cụ thể khi bị chặn"] },
  { level: "a01", who: "A01 — Giám đốc Marketing AI", decides: ["Lỗi kỹ thuật: cho chạy lại sau 10 phút, rồi 60 phút", "Chạy ngay phương án nội bộ Agent đề xuất (nghiên cứu, tìm đại lý, viết nháp, báo cáo)", "Tự duyệt đăng bài lên kavix.vn khi bài qua QA", "Câu hỏi kỹ thuật giao A11", "Điều tiết chi AI theo nhịp ngân sách; đề xuất chỉnh quảng cáo theo chi phí/kết quả", "Nhận kết quả cần xem và giao người theo mảng"] },
  { level: "agent", who: "A11 — Kỹ thuật KAVIX", decides: ["Trả lời kỹ thuật bằng dữ liệu MES BMT", "Tự duyệt claim cấu tạo chép từ spec MES đã phát hành", "Ghi chú vật liệu hằng tuần", "Trình CEO phương án khi MES không có dữ liệu"] },
  { level: "role", who: "Người phụ trách mảng", decides: ["Kinh doanh (CEO tạm phụ trách): đại lý, chính sách, giá công trình, phản hồi lead", "Marketing: nội dung, kênh", "Quản trị hệ thống: lỗi kỹ thuật A01 đã thử 2 lần"] },
  { level: "ceo", who: "CEO", decides: ["Mục tiêu", "Ngân sách và hạn mức (AI, quảng cáo)", "Cam kết giá", "Phương án kỹ thuật khi MES không có dữ liệu", "Dừng khẩn cấp"] },
];

const A01_RETRY_DELAYS_MIN = [10, 60];
const CEO_CODES = /^(BUDGET_EXCEEDED|BUDGET_NOT_APPROVED|BUDGET_MISSING|PRICE_COMMIT)/;
const WAIT_CODES = /^(KILL_SWITCH|DEFERRED_BATCH|EVAL_CAP)/;
/** Giới hạn cấu hình (token, lượt gọi, giá model): chạy lại không giúp được → giao Quản trị hệ thống ngay. */
const CONFIG_CODES = /(AGENT_DISABLED|NO_HANDLER|LLM_CALL_LIMIT|CONTEXT_TOO_LARGE|OUTPUT_TRUNCATED|OUTPUT_TOO_LONG_SYNC|PROVIDER_TIMEOUT|PRICE_UNKNOWN|TASK_COST_CAP|TASK_NO_COST_ALLOWANCE)/;

/** Việc nằm ngoài hệ thống mà chỉ chủ tài khoản xử lý được: hết tiền hoặc khóa API bị từ chối ở nhà cung cấp AI. */
const PROVIDER_ACCOUNT = /(credit balance is too low|billing|HTTP 401|HTTP 403|authentication_error|permission_error|invalid x-api-key)/i;

/** Mã lỗi → câu tiếng Việt cho người không làm kỹ thuật. null = không có diễn giải riêng. */
export function explainError(text: string): string | null {
  const agent = text.match(/BUDGET_EXCEEDED:ai:agent:(A\d\d)/)?.[1];
  if (/BUDGET_COST_UNKNOWN/.test(text)) return "AI đang TẠM DỪNG vì có lượt gọi bị mất kết nối, chưa biết tốn bao nhiêu. Đây KHÔNG phải hết ngân sách. Vào Cài đặt → Ngân sách, nhập chi phí thực tế của lượt đó (xem trong tài khoản Anthropic, thường vài chục đến vài trăm đồng) là mọi việc tự chạy tiếp.";
  if (/OUTPUT_TOO_LONG_SYNC/.test(text)) return "Việc này cần câu trả lời quá dài để chờ trực tiếp, nên hệ thống KHÔNG gọi AI (không tốn tiền, không làm treo AI khác). Cần rút gọn yêu cầu (ví dụ sửa bài theo từng đoạn) hoặc người xử lý.";
  if (/PROVIDER_TIMEOUT/.test(text)) return "AI không trả lời kịp nên lượt gọi bị hủy; việc này dừng lại, không tự chạy lại (chạy lại sẽ lại quá giờ). Quản trị hệ thống xem lại độ dài yêu cầu.";
  if (agent) return `Agent ${agent} đã chạm hạn mức AI của riêng nó trong ngày. Hạn mức mở lại lúc 0 giờ, hoặc CEO tăng tại Cài đặt → Ngân sách.`;
  if (/BUDGET_EXCEEDED:ai:day/.test(text)) return "Đã chạm hạn mức AI của cả phòng trong ngày. Hạn mức mở lại lúc 0 giờ, hoặc CEO tăng tại Cài đặt → Ngân sách.";
  if (/BUDGET_EXCEEDED:ai:position/.test(text)) return "Một vị trí AI đã dùng hết phần ngân sách tháng của mình. CEO chuyển bớt ngân sách giữa các vị trí tại trang Nhân sự AI.";
  if (/BUDGET_EXCEEDED:ai:month/.test(text)) return "Đã chạm hạn mức AI của cả tháng. CEO tăng hạn mức tại Cài đặt → Ngân sách thì việc mới chạy tiếp.";
  if (/BUDGET_(NOT_APPROVED|MISSING)/.test(text)) return "Chưa có hạn mức AI được duyệt cho phạm vi này. CEO đặt tại Cài đặt → Ngân sách.";
  if (PROVIDER_ACCOUNT.test(text)) return "Nhà cung cấp AI từ chối: tài khoản API hết tiền hoặc khóa API không còn hiệu lực. Cần nạp tiền / thay khóa trong tài khoản nhà cung cấp.";
  return null;
}

type Proposal = AgentOutput["proposed_actions"][number];
export interface Stuck { id: string; root_id: string; org_id: string; title: string; agent_id: string | null; workflow_id?: string | null }
export interface Outcome { handled: boolean; level: Level; action: string; ownerRole?: OwnerRole; reason: string }

/** Người phụ trách theo nội dung việc thiếu (tiếng Việt có/không dấu). */
export function ownerFor(text: string, workflowId?: string | null): OwnerRole {
  const s = text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase();
  if (/(ngan sach|han muc|budget)/.test(s)) return "ceo";
  if (/(claim|chung nhan|chung tu|tieu chuan|bien ban|thu nghiem|thong so|datasheet|ky thuat|iec|tcvn|en 50200)/.test(s)) return "technical";
  if (/(dai ly|nha phan phoi|chiet khau|chinh sach|bao gia|gia ban|sla|lead|sales|kinh doanh)/.test(s)) return "sales";
  if (/(api|key|token|ket noi|http|loi he thong|database|vercel|supabase|webhook)/.test(s)) return "admin";
  if (workflowId === "W02") return "sales";
  return "marketing";
}

/** Mã lỗi kỹ thuật (không phải thiếu dữ liệu, không phải quyết định của CEO). */
export function isTechnical(summary: string): boolean {
  return /(HTTP \d{3}|TIMEOUT|ECONN|fetch failed|SCHEMA_INVALID|NO_TOOL_OUTPUT|LEASE|PROVIDER|RESERVATION_|INTERNAL|Unexpected|TypeError|invalid_request_error|overloaded|rate.?limit)/i.test(summary);
}

const asRunnable = (p: Proposal) => {
  const pl = p.payload as { workflow_id?: unknown; params?: unknown } | undefined;
  return pl && typeof pl.workflow_id === "string" && WORKFLOWS[pl.workflow_id] ? { workflow_id: pl.workflow_id, params: (pl.params as Record<string, unknown>) ?? {} } : null;
};

async function record(c: PoolClient, t: Stuck, o: Outcome, detail: Record<string, unknown>) {
  // Cùng việc, cùng quyết định, cùng lý do trong 24 giờ → không ghi lại (lỗi thật 07–09/12: 7.481 dòng "chạm hạn mức" lặp mỗi phút).
  const dup = await c.query("select 1 from kmc.a01_decisions where task_id = $1 and action = $2 and reason = $3 and created_at > now() - interval '24 hours' limit 1",
    [t.id, o.action, o.reason.slice(0, 1000)]);
  if (dup.rowCount) return;
  await c.query(
    "insert into kmc.a01_decisions (org_id, task_id, root_id, agent_id, level, action, owner_role, reason, detail) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [t.org_id, t.id, t.root_id, t.agent_id, o.level, o.action, o.ownerRole ?? null, o.reason.slice(0, 1000), JSON.stringify(detail)],
  );
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A01',$2,'task',$3,$4)",
    [t.org_id, `a01.${o.action}`, t.id, JSON.stringify({ level: o.level, owner_role: o.ownerRole ?? null, reason: o.reason.slice(0, 300) })]);
}

async function notifyRole(c: PoolClient, t: Stuck, roleIn: OwnerRole, title: string, body: string, key: string) {
  // Vai trò tạm kiêm (org_settings.acting_roles, ví dụ {"sales":"ceo"}: CEO tạm phụ trách kinh doanh).
  const acting = (await c.query("select value from kmc.org_settings where key = 'acting_roles'")).rows[0]?.value as Record<string, OwnerRole> | undefined;
  const role: OwnerRole = acting?.[roleIn] ?? roleIn;
  const n = await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, 'a01_assigned', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = $6
     on conflict do nothing`,
    [t.org_id, title.slice(0, 200), body.slice(0, 3000), `/tasks/${t.root_id}`, key, role]);
  // Chưa có người giữ vai trò này → admin nhận thay; chưa có admin → hiện trong ứng dụng của CEO (không gửi email,
  // loại a01_assigned không nằm trong danh sách email của CEO) và được liệt kê trong báo cáo ngày.
  if (!n.rowCount && role !== "admin" && role !== "ceo") await notifyRole(c, t, "admin", `${title} (chưa có tài khoản vai trò ${role})`, body, `${key}:fallback`);
  else if (!n.rowCount && role === "admin") await notifyRole(c, t, "ceo", `${title} (chưa có tài khoản Quản trị)`, body, `${key}:ceo`);
}

async function requeue(c: PoolClient, taskId: string, delayMin: number, note: string) {
  await c.query(`update kmc.tasks set status = 'queued', attempts = 0, lease_owner = null, next_run_at = now() + make_interval(mins => $2), last_error = $3
                  where id = $1 and status in ('blocked','failed','needs_review')`, [taskId, delayMin, note.slice(0, 500)]);
  await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1
      union select x.task_id from kmc.task_dependencies x join down on x.depends_on_id = down.id)
    update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [taskId]);
}

/**
 * A01 xử lý một việc bị kẹt. handled=false + level='ceo' nghĩa là chỉ CEO quyết được (ngân sách/giá) → chuyển cấp.
 * Thứ tự: chờ hệ thống → quyết định của CEO → lỗi kỹ thuật → phương án nội bộ → thiếu dữ liệu → kết quả cần xem.
 */
export async function a01Resolve(c: PoolClient, t: Stuck, status: "blocked" | "needs_review" | "failed",
  out: Pick<AgentOutput, "summary" | "proposed_actions" | "missing_inputs">): Promise<Outcome> {
  const summary = out.summary ?? "";
  const code = summary.match(/\(([A-Z_]+)\)/)?.[1] ?? summary.match(/^([A-Z_]{4,})/)?.[1] ?? "";
  const done = async (o: Outcome, detail: Record<string, unknown> = {}) => { await record(c, t, o, { status, summary: summary.slice(0, 800), ...detail }); return o; };

  if (WAIT_CODES.test(code)) return { handled: true, level: "a01", action: "wait", reason: "Đang chờ hệ thống (dừng khẩn cấp hoặc Batch API) — không cần ai quyết" };

  if (/BUDGET_COST_UNKNOWN/.test(summary)) {
    // Duyệt hay chạy lại đều không gỡ được: chỉ cần đối soát một lần, sau đó resumeAfterReconcile() cho mọi việc chạy tiếp.
    const rid = (await c.query("select id from kmc.cost_reservations where status = 'unknown' order by created_at limit 1")).rows[0]?.id ?? "na";
    await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'ceo_decision', $2, $3, '/settings#budget', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin')
       on conflict do nothing`,
      [t.org_id, "AI tạm dừng: cần xác nhận chi phí một lượt gọi", explainError("BUDGET_COST_UNKNOWN"), `cost_unknown:${rid}`]);
    return done({ handled: true, level: "role", action: "handoff", ownerRole: "admin", reason: "Có lượt gọi AI chưa rõ chi phí — chờ đối soát, đối soát xong tự chạy tiếp" });
  }

  if (PROVIDER_ACCOUNT.test(summary) && /(HTTP 4\d\d|PROVIDER)/.test(summary)) {
    return done({ handled: false, level: "ceo", action: "escalate_ceo", ownerRole: "ceo", reason: "Tài khoản nhà cung cấp AI hết tiền hoặc khóa API bị từ chối" });
  }

  // Hết hạn mức NGÀY (toàn hệ thống hoặc của một chức danh): hạn mức tự mở lại lúc 0 giờ → A01 tự xếp chạy lại sau 0 giờ, không cần CEO.
  // Hạn mức tháng / chưa duyệt / thiếu hạn mức vẫn chỉ CEO quyết.
  if (/BUDGET_EXCEEDED:ai:(day|agent:[A-Z0-9]+:day)\b/.test(summary) && !/BUDGET_EXCEEDED:ai:month/.test(summary)) {
    const ict = new Date(Date.now() + 7 * 3600_000);
    const mins = Math.ceil((Date.UTC(ict.getUTCFullYear(), ict.getUTCMonth(), ict.getUTCDate() + 1, 0, 5) - ict.getTime()) / 60_000);
    await requeue(c, t.id, mins, "Hết hạn mức AI ngày — A01 xếp chạy lại sau 0 giờ");
    return done({ handled: true, level: "a01", action: "retry", reason: "Hết hạn mức AI ngày — tự chạy lại sau 0 giờ (hạn mức tháng còn), không cần CEO" }, { delay_min: mins });
  }

  if (CEO_CODES.test(code) || /BUDGET_(EXCEEDED|NOT_APPROVED|MISSING)/.test(summary)) {
    return done({ handled: false, level: "ceo", action: "escalate_ceo", ownerRole: "ceo", reason: "Chạm hạn mức ngân sách — chỉ CEO đổi được hạn mức" });
  }

  if (CONFIG_CODES.test(summary)) {
    await notifyRole(c, t, "admin", `Giới hạn cấu hình chặn việc: ${t.title}`, `${summary}\n\nChạy lại không giúp được. Quản trị hệ thống chỉnh giới hạn (Cài đặt → Agent) hoặc giá model, rồi bấm "Chạy lại".`, `a01:config:${t.id}`);
    return done({ handled: true, level: "role", action: "handoff", ownerRole: "admin", reason: "Giới hạn cấu hình (token/lượt gọi/giá) — giao Quản trị hệ thống chỉnh" });
  }

  if (status === "failed" || (status === "blocked" && isTechnical(summary))) {
    const prior = Number((await c.query("select count(*)::int n from kmc.a01_decisions where task_id = $1 and action = 'retry'", [t.id])).rows[0].n);
    if (prior < A01_RETRY_DELAYS_MIN.length) {
      const delay = A01_RETRY_DELAYS_MIN.at(prior) ?? 60;
      await requeue(c, t.id, delay, `A01 cho chạy lại sau ${delay} phút (lần ${prior + 1}/${A01_RETRY_DELAYS_MIN.length}): ${summary}`);
      return done({ handled: true, level: "a01", action: "retry", reason: `Lỗi kỹ thuật — A01 cho chạy lại sau ${delay} phút (lần ${prior + 1})` }, { delay_min: delay });
    }
    await notifyRole(c, t, "admin", `Lỗi kỹ thuật A01 đã thử ${prior} lần: ${t.title}`, `${summary}\n\nA01 đã cho chạy lại ${prior} lần không qua. Quản trị hệ thống kiểm tra, sửa rồi bấm "Chạy lại" trên trang việc.`, `a01:admin:${t.id}`);
    return done({ handled: true, level: "role", action: "handoff", ownerRole: "admin", reason: `Lỗi kỹ thuật lặp lại sau ${prior} lần chạy lại — giao Quản trị hệ thống` });
  }

  const runnable = out.proposed_actions.map(asRunnable).filter((x): x is NonNullable<typeof x> => !!x);
  if (runnable.length) {
    let i = 0;
    const started: string[] = [];
    for (const r of runnable.slice(0, 4)) {
      i++;
      const run = await createWorkflowRun(c, { orgId: t.org_id, workflowId: r.workflow_id, params: r.params, createdBy: "agent:A01", runKey: `a01:${t.id}:${i}`, title: WORKFLOWS[r.workflow_id].name });
      await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [t.id, run.rootId]);
      started.push(`${r.workflow_id} → ${run.rootId}`);
    }
    if (status === "needs_review") await c.query("update kmc.tasks set status = 'succeeded' where id = $1 and status = 'needs_review'", [t.id]);
    return done({ handled: true, level: "a01", action: "launch", reason: `A01 chạy luôn ${started.length} phương án nội bộ: ${started.join("; ")}` }, { started });
  }

  const asks = [...out.missing_inputs, ...out.proposed_actions.map((p) => p.description)].filter(Boolean);
  if (status === "blocked" && asks.length) {
    // Gom theo người phụ trách; việc có chữ "ngân sách" mới lên CEO.
    const byRole = new Map<OwnerRole, string[]>();
    for (const a of asks) { const r = ownerFor(a, t.workflow_id); byRole.set(r, [...(byRole.get(r) ?? []), a]); }
    if (byRole.size === 1 && byRole.has("ceo")) return done({ handled: false, level: "ceo", action: "escalate_ceo", ownerRole: "ceo", reason: "Cần CEO quyết ngân sách" });
    byRole.delete("ceo");
    // Kỹ thuật → giao A11 (AI Kỹ thuật KAVIX) tra MES; A11 chỉ trình CEO phần MES không có.
    const tech = byRole.get("technical");
    if (tech?.length) {
      byRole.delete("technical");
      let i = 0;
      for (const q of tech.slice(0, 3)) {
        i++;
        const run = await createWorkflowRun(c, { orgId: t.org_id, workflowId: "W11", params: { question: `${q}\n(Bối cảnh: ${t.title} — ${summary.slice(0, 300)})`, from_task: t.id },
          createdBy: "agent:A01", runKey: `a01:tech:${t.id}:${i}`, title: "Hỏi Kỹ thuật KAVIX" });
        await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [t.id, run.rootId]);
      }
      await record(c, t, { handled: true, level: "a01", action: "delegate", ownerRole: "technical", reason: `A01 giao A11 (Kỹ thuật KAVIX) ${Math.min(3, tech.length)} câu hỏi` }, { status, questions: tech.slice(0, 3) });
      if (!byRole.size) return { handled: true, level: "a01", action: "delegate", ownerRole: "technical", reason: "A01 giao A11 tra MES" };
    }
    for (const [role, items] of byRole) {
      await notifyRole(c, t, role, `A01 giao: ${t.title}`, `${summary}\n\nCần bổ sung:\n- ${items.slice(0, 8).join("\n- ")}\n\nBổ sung xong, việc tự chạy tiếp (hoặc bấm "Chạy lại").`, `a01:${role}:${t.id}`);
    }
    const roles = [...byRole.keys()];
    return done({ handled: true, level: "role", action: "assign", ownerRole: roles[0], reason: `Thiếu dữ liệu — A01 giao ${roles.join(", ")}` }, { roles, asks: asks.slice(0, 8) });
  }

  if (status === "needs_review") {
    const role = ownerFor(`${t.title} ${summary}`, t.workflow_id);
    const owner: OwnerRole = role === "ceo" ? "marketing" : role;
    await c.query("update kmc.tasks set status = 'succeeded' where id = $1 and status = 'needs_review'", [t.id]);
    await notifyRole(c, t, owner, `A01 nhận kết quả, giao xem: ${t.title}`, `${summary}\n\nA01 đã nhận kết quả để chuỗi việc chạy tiếp. Người phụ trách xem lại trong ngày.`, `a01:review:${t.id}`);
    return done({ handled: true, level: "a01", action: "accept", ownerRole: owner, reason: `A01 nhận kết quả cần xem, giao ${owner} xem lại` });
  }

  // Bị chặn mà không nói thiếu gì → coi như lỗi kỹ thuật, cùng giới hạn số lần chạy lại (không lặp vô hạn).
  const tried = Number((await c.query("select count(*)::int n from kmc.a01_decisions where task_id = $1 and action = 'retry'", [t.id])).rows[0].n);
  if (tried >= A01_RETRY_DELAYS_MIN.length) {
    await notifyRole(c, t, "admin", `Việc vẫn bị chặn sau ${tried} lần chạy lại: ${t.title}`, summary, `a01:admin:${t.id}`);
    return done({ handled: true, level: "role", action: "handoff", ownerRole: "admin", reason: `Bị chặn không rõ lý do sau ${tried} lần chạy lại — giao Quản trị hệ thống` });
  }
  const wait = A01_RETRY_DELAYS_MIN.at(tried) ?? 60;
  await requeue(c, t.id, wait, `A01 cho chạy lại: ${summary}`);
  return done({ handled: true, level: "a01", action: "retry", reason: `Bị chặn không rõ lý do — A01 cho chạy lại sau ${wait} phút` }, { delay_min: wait });
}

/** Khi không còn lượt gọi "chưa rõ chi phí" nào: mọi việc từng bị khóa vì lý do đó tự chạy tiếp (không cần ai bấm). */
export async function resumeAfterReconcile(c: PoolClient): Promise<number> {
  const rows = (await c.query(
    `select id from kmc.tasks where status = 'blocked' and last_error like '%BUDGET_COST_UNKNOWN%' and agent_id is not null and updated_at > now() - interval '7 days'
        and not exists (select 1 from kmc.cost_reservations where status = 'unknown')`)).rows;
  // Bước sau của việc bị khóa mang lỗi "Bước trước bị chặn: …" — requeue() tự mở lại chúng.
  for (const r of rows) await requeue(c, r.id, 0, "Đã rõ chi phí AI — chạy tiếp");
  return rows.length;
}
