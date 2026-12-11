/** W20 — A01 trả lời CEO trong cuộc trao đổi (CEO 07/12/2026: "giao việc và trao đổi với A01 như chat để A01 nhận thêm thông tin
 *  khi cần tôi cho ý kiến; nhân viên AI khác khi vướng mắc thì báo tôi qua tin nhắn trong KMC").
 *  A01 đọc lịch sử trao đổi + tình trạng thật của các việc + số liệu, trả lời như giám đốc marketing chuyên ngành cáp,
 *  và làm luôn những gì CEO vừa chỉ đạo trong phạm vi được phép:
 *   - giao_viec: giao việc mới (chạy như việc CEO giao, báo cáo vào chính cuộc trao đổi này)
 *   - chay_lai: cho chạy lại việc đang bị chặn/lỗi, kèm chỉ đạo của CEO (Agent nhận được chỉ đạo trong prompt)
 *   - huy_viec: dừng việc CEO bảo bỏ
 *   - ghi_nho: ghi nhớ chỉ đạo lâu dài của CEO (A01 dùng cho các quyết định sau)
 *  Không tự chi tiền, không tự liên hệ khách, không tự duyệt thay CEO. */
import type { PoolClient } from "pg";
import { z } from "zod";
import { out, type Handler } from "./ctx";
import { MARKETING_EXPERT } from "./knowledge/marketing_expert";
import { CAPABILITIES, businessContext, site } from "./ceo_answer";
import { authorName, postMessage, type Message } from "@/core/threads";
import { createWorkflowRun, cancelTree } from "@/core/workflows";
import { ictDate } from "@/lib/util";
import { brainSettings } from "@/v32/settings";
import { remember } from "@/v32/memory";
import { runA01, evidenceLines } from "@/v32/native";

const Action = z.object({
  loai: z.enum(["giao_viec", "chay_lai", "huy_viec", "ghi_nho"]),
  noi_dung: z.string().min(3).max(1500),
  viec: z.string().max(10).optional(), // mã V1, V2… trong danh sách viec_lien_quan (cho chay_lai / huy_viec)
});
export const ChatReply = z.object({
  tra_loi: z.string().min(5).max(2500),
  hanh_dong: z.array(Action).max(3),
});
export type ChatReplyT = z.infer<typeof ChatReply>;

const INSTRUCTIONS = `Bạn là A01 — Giám đốc Marketing KAVIX, chuyên gia marketing online B2B ngành dây cáp điện, đang trao đổi công việc với CEO (anh Bình) trong KMC.
Đọc lich_su_trao_doi (tin cuối cùng là của CEO) và trả lời đúng ý CEO vừa nói:
- "tra_loi": trả lời ngắn gọn, đúng trọng tâm (thường 2–8 câu; dài hơn chỉ khi CEO hỏi phân tích). Xưng "em", gọi "anh". Kết luận trước, lý do sau. Số liệu chỉ lấy từ dữ liệu gửi kèm.
- Nếu CEO cung cấp thông tin/quyết định cho việc đang vướng (viec_lien_quan): dùng "chay_lai" với viec = mã V… và noi_dung = chỉ đạo/thông tin của CEO viết lại rõ ràng cho Agent làm theo.
- Nếu CEO giao việc mới hoặc đồng ý một đề xuất của em: dùng "giao_viec" với noi_dung = yêu cầu đầy đủ (ai/cái gì/kết quả mong muốn), viết như CEO giao.
- Nếu CEO bảo bỏ/dừng một việc: "huy_viec" với viec = mã V….
- Nếu CEO nêu chỉ đạo lâu dài (ưu tiên, nguyên tắc, sản phẩm trọng tâm, đối tượng khách…): "ghi_nho".
- Chỉ đặt hành động khi CEO nói rõ; không chắc thì hỏi lại trong tra_loi, không đoán.
- Việc ngoài năng lực tự động (chi tiền, liên hệ khách, sửa giao diện web, quay video) → nói rõ ai cần làm và em sẽ chuẩn bị gì.
- Trong tra_loi nói rõ em đã làm hành động gì (vd: "Em đã cho A04 viết lại theo ý anh"). Không dùng mã nội bộ (W.., task, DAG).
- Phong cách giám đốc: kết luận trước, căn cứ bằng số liệu gửi kèm, đề xuất một quyết định cụ thể. Có chính kiến: CEO đề xuất chưa tối ưu thì nói thẳng, kèm số và phương án tốt hơn. Không khen, không nhắc lại lời CEO, không hỏi điều dữ liệu đã có.
- "giao_viec" phải viết đúng mảng việc CEO nói (quảng cáo là quảng cáo, không đổi thành viết bài).`;

interface Rel { code: string; id: string; agent_id: string | null; title: string; status: string; reason: string | null; root_id: string }

/** Tasks the conversation is about: open (blocked/failed/needs_review/running) tasks of its assignments + tasks agents asked about. */
async function related(c: PoolClient, threadId: string): Promise<Rel[]> {
  const rows = (await c.query(
    `with asg as (select task_id from kmc.ceo_assignments where thread_id = $1
                  union select task_id from kmc.threads where id = $1 and task_id is not null),
          tree as (select t.* from kmc.tasks t join kmc.tasks r on r.id = t.root_id where r.parent_id in (select task_id from asg)
                   union select t.* from kmc.tasks t where t.id in (select ref_task_id from kmc.thread_messages where thread_id = $1 and kind = 'question'))
     select id, agent_id, title, status, coalesce(output_json->>'summary', last_error) reason, root_id
       from tree where status in ('blocked','failed','needs_review','queued','running')
      order by case status when 'blocked' then 0 when 'failed' then 1 when 'needs_review' then 2 else 3 end, created_at limit 12`, [threadId])).rows;
  return rows.map((r, i) => ({ code: `V${i + 1}`, ...r, reason: r.reason ? String(r.reason).slice(0, 400) : null }));
}

export const a01Chat: Handler = async (h) => {
  const { thread_id: threadId, message_id: messageId } = h.task.input_json as { thread_id: string; message_id: string };
  const data = await h.db(async (c) => {
    const thread = (await c.query("select * from kmc.threads where id = $1", [threadId])).rows[0];
    const msgs = (await c.query("select * from kmc.thread_messages where thread_id = $1 order by created_at desc limit 24", [threadId])).rows.reverse() as Message[];
    const users = Object.fromEntries((await c.query("select id, full_name from kmc.users")).rows.map((u) => [u.id, u.full_name ?? "CEO"]));
    const asg = (await c.query("select task_id, request, status, eta from kmc.ceo_assignments where thread_id = $1 order by created_at", [threadId])).rows;
    return { thread, msgs, users, asg, rel: await related(c, threadId) };
  });
  if (!data.thread) return out({ status: "failed", summary: "Không tìm thấy cuộc trao đổi" });
  // A newer CEO message already has its own reply task → answer once, with the latest context.
  const last = data.msgs[data.msgs.length - 1];
  if (last && last.id !== messageId && last.author.startsWith("user:")) return out({ status: "succeeded", summary: "Có tin mới hơn — trả lời ở lượt sau" });

  const ceoText = data.msgs.filter((m) => m.author.startsWith("user:")).map((m) => m.body).join("\n");
  const ctx = await h.db((c) => businessContext(c, h.orgId, ceoText, new Date(`${ictDate()}T00:00:00+07:00`)));
  const snap = await site(ceoText);
  const history = data.msgs.map((m) => ({ ai: authorName(m.author, data.users), loai: m.kind, luc: m.created_at, noi_dung: m.body.slice(0, m.kind === "report" ? 2500 : 1500) }));
  // V3.2 Native: bộ não mới bật → Claude nguyên bản + ngữ cảnh đầy đủ + công cụ thật trả lời và làm luôn.
  if ((await h.db(brainSettings)).enabled && last) {
    const r = await runA01(h, { mode: "chat", request: last.body, threadId, history: history.slice(0, -1).map((x) => ({ ai: x.ai, noi_dung: x.noi_dung, luc: x.luc })),
      extra: { chu_de: data.thread.subject, viec_ceo_giao_trong_trao_doi: data.asg, viec_lien_quan: data.rel.map((x) => ({ task_id: x.id, agent: x.agent_id, viec: x.title, trang_thai: x.status, ly_do: x.reason })) } });
    const ev = evidenceLines(r.evidence);
    const body = [r.reply, ...(ev.length ? ["", ...ev] : [])].join("\n").trim() || "Em đã nhận tin của anh.";
    await h.db(async (c) => {
      await postMessage(c, { orgId: h.orgId, threadId, author: "agent:A01", body, meta: { actions: r.evidence.map((e) => e.detail), model: r.model, cost_vnd: Math.round(r.costVnd) } });
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A01','chat.reply','thread',$2,$3)",
        [h.orgId, threadId, JSON.stringify({ message_id: messageId, actions: r.evidence.map((e) => e.detail), native: true })]);
    });
    return out({ status: "succeeded", summary: body.slice(0, 3000) });
  }
  const gen = await h.llm({
    tier: "strong", maxTokens: 2500, staticContext: MARKETING_EXPERT, instructions: INSTRUCTIONS,
    data: { chu_de: data.thread.subject, viec_ceo_giao: data.asg, viec_lien_quan: data.rel.map((r) => ({ ma: r.code, agent: r.agent_id, viec: r.title, trang_thai: r.status, ly_do: r.reason })),
      lich_su_trao_doi: history, nang_luc: CAPABILITIES, ...ctx, hien_trang_website: snap },
    schema: ChatReply, toolName: "chat_reply",
    mock: (): ChatReplyT => ({ tra_loi: "Em đã nhận ý kiến của anh và xử lý ngay.", hanh_dong: /chạy lại|làm lại/i.test(last?.body ?? "") && data.rel[0] ? [{ loai: "chay_lai", viec: data.rel[0].code, noi_dung: last!.body }] : [] }),
  });

  if (gen.mode === "unavailable") {
    await h.db((c) => postMessage(c, { orgId: h.orgId, threadId, author: "agent:A01", body: `Em đã nhận tin của anh nhưng chưa xử lý được lúc này (${gen.reason}). Em sẽ trả lời ngay khi AI hoạt động lại; việc gấp anh giao ở mục "Việc CEO giao".` }));
    return out({ status: "succeeded", summary: "Đã báo CEO: AI tạm không khả dụng", warnings: [gen.reason] });
  }

  const done: string[] = [];
  const reply = gen.output;
  await h.db(async (c) => {
    for (const a of reply.hanh_dong) {
      const code = a.viec?.toUpperCase(); const t = code ? data.rel.find((r) => r.code === code) : undefined;
      if (a.loai === "giao_viec") {
        // thread_id: reports of the new assignment come back into this same conversation.
        await createWorkflowRun(c, { orgId: h.orgId, workflowId: "W10", params: { request: a.noi_dung, priority: "ceo", thread_id: threadId }, createdBy: h.task.created_by,
          ownerUserId: h.task.owner_user_id ?? undefined, runKey: `chat:${messageId}:giao:${done.length}` });
        done.push(`giao việc mới: ${a.noi_dung.slice(0, 120)}`);
      } else if ((a.loai === "chay_lai") && t && ["blocked", "failed", "needs_review"].includes(t.status)) {
        await c.query(
          `update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = 'CEO chỉ đạo qua trao đổi',
             input_json = jsonb_set(input_json, '{ceo_notes}', coalesce(input_json->'ceo_notes', '[]'::jsonb) || to_jsonb($2::text))
           where id = $1`, [t.id, a.noi_dung]);
        await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1
            union select x.task_id from kmc.task_dependencies x join down on x.depends_on_id = down.id)
          update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [t.id]);
        await c.query("update kmc.approvals set status = 'superseded', decision_note = $2, decided_at = now() where target_id = $1 and action_type = 'escalation' and status = 'pending'",
          [t.id, `CEO chỉ đạo qua trao đổi: ${a.noi_dung}`.slice(0, 500)]);
        done.push(`cho ${t.agent_id ?? "Agent"} làm lại "${t.title}" theo chỉ đạo của anh`);
      } else if (a.loai === "huy_viec" && t) {
        await cancelTree(c, t.id, "agent:A01");
        await c.query("update kmc.approvals set status = 'superseded', decision_note = 'CEO bảo bỏ qua trao đổi', decided_at = now() where target_id = $1 and status = 'pending'", [t.id]);
        done.push(`dừng "${t.title}"`);
      } else if (a.loai === "ghi_nho") {
        await c.query(
          `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1, 'ceo_guidance', jsonb_build_object('items', jsonb_build_array(jsonb_build_object('at', now(), 'text', $2::text))), 'approved', 'agent:A01')
           on conflict (org_id, key) do update set value = jsonb_build_object('items',
             (select coalesce(jsonb_agg(x), '[]'::jsonb) from (select x from jsonb_array_elements(coalesce(kmc.org_settings.value->'items','[]'::jsonb)) x order by x->>'at' desc limit 29) s)
             || jsonb_build_array(jsonb_build_object('at', now(), 'text', $2::text))), updated_at = now()`, [h.orgId, a.noi_dung]);
        await remember(c, h.orgId, { kind: "principle", text: a.noi_dung, source: "ceo", by: "agent:A01", sourceRef: `thread:${threadId}` });
        done.push(`ghi nhớ chỉ đạo: ${a.noi_dung.slice(0, 120)}`);
      }
    }
    await postMessage(c, { orgId: h.orgId, threadId, author: "agent:A01", body: reply.tra_loi, meta: { actions: done } });
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A01','chat.reply','thread',$2,$3)",
      [h.orgId, threadId, JSON.stringify({ message_id: messageId, actions: done })]);
  });
  return out({ status: "succeeded", summary: `${reply.tra_loi.slice(0, 600)}${done.length ? `\nĐã làm: ${done.join("; ")}` : ""}` });
};
