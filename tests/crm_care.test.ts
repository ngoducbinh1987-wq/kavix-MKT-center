/* CRM + AI Customer Care (CEO giao 15/12/2026) — Postgres thật, AI mock, Meta giả.
   Phủ: quy tắc chu kỳ/kênh/xin số/chủ đề (thuần), lịch + việc chăm sóc, chọn kênh Messenger/Zalo, cổng duyệt/gửi tái dùng, chế độ tự gửi,
   dừng khi từ chối/Sales tiếp quản, chống trùng việc + gộp hồ sơ, phân quyền phía server, bảng quản lý, chi phí AI. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser } from "./helpers";
import { upsertConversation, ingestInbound, approveMessage, setMode, type Who } from "@/v41/inbox";
import { dispatchSalesMessage } from "@/v41/send";
import {
  careSegment, careInterval, chooseChannel, shouldAskPhone, pickTopic, occasionNear, isRepeat, SENSITIVE_RE, templateMessage, addressOf, PHONE_DECLINE_RE, MAX_SILENT_TOUCHES,
} from "@/crm/care/policy";
import { careTick, finishTask, refreshSummary, type CareOut } from "@/crm/care/engine";
import { careHintForConversation } from "@/crm/care/hint";
import { assertLeadAccess } from "@/crm/access";
import { setCareMode, setZaloState, mergeLeads, unmergeLead, updateProfile, careBoard, timeline, duplicateGroups } from "@/crm/customers";

let orgId: string, ceoId: string, s1: string, s2: string, mgrId: string;
let ceo: Who, sales1: Who, sales2: Who, mgr: Who;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_worker" }, fn);
const web = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_web" }, fn);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const one = async (sql: string, p: unknown[] = []) => as("system:test", async (c) => (await c.query(sql, p)).rows[0]);
const H = 3600_000;
let n = 0;
const cfg = { token: "t", adAccountId: "1", pageId: "PAGE1", pageToken: "pt", canWrite: false };
const sent: { psid: string; text: string }[] = [];
const fakeMeta = (async (url: string, init?: RequestInit) => {
  if (String(url).endsWith("/messages") && init?.method === "POST") {
    const b = JSON.parse(String(init.body)); sent.push({ psid: b.recipient.id, text: b.message.text });
    return new Response(JSON.stringify({ recipient_id: b.recipient.id, message_id: `mid.c${sent.length}` }), { status: 200 });
  }
  return new Response(JSON.stringify({ messages: { data: [] } }), { status: 200 });
}) as typeof fetch;
let aiCalls = 0;
const mockCare = (o: Partial<CareOut> = {}) => () => {
  aiCalls++;
  return { message: "Dạ em chào anh, công trình bên anh dạo này tiến độ thế nào rồi ạ? Có gì cần Kavix hỗ trợ anh cứ nhắn em nhé.", summary: "Nhà thầu PCCC, quan tâm cáp báo cháy",
    next_action: "Hỏi lại khối lượng", adjust_days: null, signal: "binh_thuong" as const, skip: { skip: false, reason: "" }, ...o };
};

async function newLead(x: { owner?: string | null; phone?: string | null; stage?: string; inboundAgoH?: number | null; name?: string } = {}) {
  const id = `c_${++n}`;
  const lead = (await as("webhook:test", async (c) => (await c.query(
    "insert into kmc.leads (org_id, contact_name, contact_phone, source, lead_type, stage, sales_owner) values ($1,$2,$3,'meta_messenger','contact',$4,$5) returning id",
    [orgId, x.name ?? `Anh ${n}`, x.phone ?? null, x.stage ?? "assigned", x.owner === undefined ? s1 : x.owner])).rows[0].id)) as string;
  let convId: string | null = null;
  if (x.inboundAgoH !== null) {
    convId = (await as("system:ads", (c) => upsertConversation(c, orgId, { channel: "messenger", externalThreadId: id, customerExtId: `psid_${n}`, displayName: `Anh ${n}`, leadId: lead }))).id;
    await as("system:ads", (c) => ingestInbound(c, orgId, convId!, { externalMsgId: `${id}_m1`, body: "Chào shop, bên em cần cáp báo cháy cho công trình", platformAt: new Date(Date.now() - (x.inboundAgoH ?? 1) * H) }));
  }
  return { leadId: lead, convId, ext: id };
}
const due = (leadId: string) => as("system:test", (c) => c.query("update kmc.leads set next_care_at = now() - interval '1 minute' where id = $1", [leadId]));
const tasks = (leadId: string) => as("system:test", async (c) => (await c.query("select * from kmc.care_tasks where lead_id = $1 order by created_at", [leadId])).rows);
const lead = (id: string) => one("select * from kmc.leads where id = $1", [id]);
const setSales = (v: Record<string, unknown>) => web(`user:${ceoId}`, (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'sales_ai',$2,'approved','user:ceo')
   on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value`, [orgId, JSON.stringify(v)]));
const setChannels = (v: Record<string, unknown>) => web(`user:${ceoId}`, (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'sales_channels',$2,'approved','user:ceo')
   on conflict (org_id, key) do update set value = excluded.value`, [orgId, JSON.stringify(v)]));

beforeAll(async () => {
  orgId = await resetDb();
  ceoId = await makeUser(orgId, "ceo-crm@kavix.vn", "ceo");
  s1 = await makeUser(orgId, "sales1-crm@kavix.vn", "sales");
  s2 = await makeUser(orgId, "sales2-crm@kavix.vn", "sales");
  mgrId = await makeUser(orgId, "truongphong-crm@kavix.vn", "sales", { salesLead: true });
  ceo = { userId: ceoId, role: "ceo", orgId }; sales1 = { userId: s1, role: "sales", orgId }; sales2 = { userId: s2, role: "sales", orgId }; mgr = { userId: mgrId, role: "sales", orgId };
  process.env.AI_MODE = "mock";
});
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("Quy tắc chăm sóc (thuần, 0 đ)", () => {
  it("nhóm khách + chu kỳ mặc định theo CEO; khách phản hồi → ngắn; im lặng → giãn; AI chỉ chỉnh trong biên", () => {
    expect(careSegment({ stage: "assigned" })).toBe("new");
    expect(careSegment({ stage: "quoted" })).toBe("quoted");
    expect(careSegment({ stage: "negotiating" })).toBe("negotiating");
    expect(careSegment({ stage: "won", orders_confirmed: 2 })).toBe("loyal");
    expect(careSegment({ stage: "won", orders_confirmed: 1, last_order_at: new Date(Date.now() - 300 * 86400_000) })).toBe("past");
    expect(careSegment({ stage: "assigned", care_segment: "no_need" })).toBe("no_need");
    expect(careInterval({ segment: "new", touchesWithoutReply: 0, customerRepliedSinceLast: false }).days).toBe(1);
    expect(careInterval({ segment: "quoted", touchesWithoutReply: 1, customerRepliedSinceLast: false }).days).toBe(5);
    expect(careInterval({ segment: "quoted", touchesWithoutReply: 3, customerRepliedSinceLast: false }).days).toBeGreaterThan(5);
    expect(careInterval({ segment: "negotiating", touchesWithoutReply: 3, customerRepliedSinceLast: true }).days).toBe(2);
    expect(careInterval({ segment: "past", touchesWithoutReply: 0, customerRepliedSinceLast: false, aiSuggestDays: 500 }).days).toBe(120);
    expect(careInterval({ segment: "loyal", touchesWithoutReply: 0, customerRepliedSinceLast: false, aiSuggestDays: 3 }).days).toBe(15);
    expect(careInterval({ segment: "new", override: 9, touchesWithoutReply: 5, customerRepliedSinceLast: false }).days).toBe(9);
  });

  it("chọn kênh: từ chối → dừng; đã Zalo → Zalo, dừng Facebook; có SĐT → xin đồng ý/gọi; chỉ Messenger ngoài 24 giờ → giao Sales", () => {
    const base = { optedOut: false, phone: null, zaloState: "unknown" as const, hasZaloConv: false, ownerZaloLinked: true, messenger: { inWindow: true, convMode: "supervised", sendEnabled: true } };
    expect(chooseChannel({ ...base, optedOut: true }).kind).toBe("stop");
    const z = chooseChannel({ ...base, hasZaloConv: true });
    expect(z).toMatchObject({ kind: "care_message", channel: "zalo", kmcCanSend: false });
    expect(chooseChannel({ ...base, phone: "0912345678" })).toMatchObject({ kind: "ask_consent", channel: "messenger" });
    expect(chooseChannel({ ...base, phone: "0912345678", messenger: { ...base.messenger, inWindow: false } })).toMatchObject({ kind: "call" });
    expect(chooseChannel({ ...base, phone: "0912345678", zaloState: "consented" })).toMatchObject({ kind: "zalo_invite", channel: "zalo" });
    expect(chooseChannel({ ...base, phone: "0912345678", zaloState: "invite_pending", zaloStateAt: new Date(Date.now() - 5 * 86400_000) }).kind).toBe("call");
    expect(chooseChannel({ ...base })).toMatchObject({ kind: "care_message", channel: "messenger", kmcCanSend: true });
    expect(chooseChannel({ ...base, messenger: { ...base.messenger, convMode: "human" } })).toMatchObject({ kmcCanSend: false });
    expect(chooseChannel({ ...base, messenger: { ...base.messenger, inWindow: false } }).reason).toMatch(/24 giờ/);
    expect(chooseChannel({ ...base, messenger: null }).kind).toBe("review");
  });

  it("xin số khéo: không hỏi khi mới chào, không lặp trong 7 ngày, tối đa 2 lần, dừng khi khách từ chối", () => {
    const b = { phone: null, declined: false, askCount: 0, lastAskedAt: null, customerMsgs: 3 };
    expect(shouldAskPhone(b).ask).toBe(true);
    expect(shouldAskPhone({ ...b, customerMsgs: 1 }).ask).toBe(false);
    expect(shouldAskPhone({ ...b, askCount: 1, lastAskedAt: new Date(Date.now() - 2 * 86400_000) }).ask).toBe(false);
    expect(shouldAskPhone({ ...b, askCount: 1, lastAskedAt: new Date(Date.now() - 9 * 86400_000) }).ask).toBe(true);
    expect(shouldAskPhone({ ...b, askCount: 2 }).ask).toBe(false);
    expect(shouldAskPhone({ ...b, declined: true }).ask).toBe(false);
    expect(PHONE_DECLINE_RE.test("em không muốn cho số, nhắn ở đây thôi")).toBe(true);
  });

  it("nội dung: xoay chủ đề không lặp, chúc đúng dịp, chặn lặp/đời tư nhạy cảm, mẫu không có giá", () => {
    expect(pickTopic("quoted", [], null)).toBe("theo_doi_bao_gia");
    expect(pickTopic("quoted", ["theo_doi_bao_gia"], null)).not.toBe("theo_doi_bao_gia");
    expect(pickTopic("loyal", [], "Năm mới")).toBe("chuc_dip_le");
    expect(occasionNear(new Date("2026-12-31T03:00:00Z"))).toBe("Năm mới");
    expect(occasionNear(new Date("2027-02-05T03:00:00Z"), { "2027-02-06": "Tết Nguyên đán" })).toBe("Tết Nguyên đán");
    expect(occasionNear(new Date("2026-07-15T03:00:00Z"))).toBeNull();
    expect(isRepeat("Dạ em chào anh, công trình bên anh dạo này tiến độ thế nào rồi ạ?", ["Dạ em chào anh, công trình bên anh dạo này tiến độ thế nào rồi ạ? Cần gì anh nhắn em"])).toBe(true);
    expect(isRepeat("Chúc anh năm mới an khang", ["Báo giá bên em gửi anh đã xem chưa ạ"])).toBe(false);
    expect(SENSITIVE_RE.test("Anh bị bệnh gì vậy ạ")).toBe(true);
    const t = templateMessage({ kind: "zalo_invite", topic: null, name: "Tuấn", product: "cáp báo cháy", salesName: "Hà", occasion: null, askPhone: false });
    expect(t).toMatch(/Hà phòng kinh doanh Kavix/);
    expect(t).not.toMatch(/\d+\s*(đ|triệu)/);
    // Tên đã có danh xưng: không lặp "anh/chị Anh Tuấn", bỏ phần trong ngoặc
    expect(addressOf("Anh Tuấn (minh họa)")).toBe("anh Tuấn");
    expect(addressOf("Chị Mai")).toBe("chị Mai");
    expect(addressOf("Nguyễn Văn A")).toBe("anh/chị Nguyễn Văn A");
    expect(addressOf(null)).toBe("anh/chị");
    expect(templateMessage({ kind: "care", topic: "theo_doi_bao_gia", name: "Anh Tuấn", product: null, salesName: null, occasion: null, askPhone: false })).not.toMatch(/anh\/chị Anh/);
  });
});

describe("Lịch chăm sóc + chọn kênh trên DB", () => {
  it("khách chỉ có Messenger, quá 24 giờ: tạo việc cho Sales (không nhắn khách), không tạo trùng", async () => {
    const t = await newLead({ inboundAgoH: 30 });
    await careTick(orgId);
    const l = await lead(t.leadId);
    expect(l.next_care_at).not.toBeNull();
    expect(l.last_customer_reply_at).not.toBeNull();
    await due(t.leadId);
    const r = await careTick(orgId);
    expect(r).toHaveProperty("due");
    let ts = await tasks(t.leadId);
    expect(ts).toHaveLength(1);
    expect(ts[0]).toMatchObject({ kind: "review", channel: "messenger", status: "open", assignee: s1, sales_message_id: null });
    expect(ts[0].reason).toMatch(/24 giờ/);
    await due(t.leadId);
    await careTick(orgId);
    ts = await tasks(t.leadId);
    expect(ts).toHaveLength(1); // một khách tối đa một việc đang mở
    expect(await err(as("system:test", (c) => c.query(
      "insert into kmc.care_tasks (org_id, lead_id, kind, channel, care_mode, due_at, due_key, title) values ($1,$2,'call','phone','remind',now(),'x','x')", [orgId, t.leadId])))).toMatch(/care_tasks_one_open/);
    const notif = await one("select count(*)::int n from kmc.notifications where user_id = $1 and kind = 'care_due'", [s1]);
    expect(notif.n).toBe(1);
    expect(await one("select count(*)::int n from kmc.sales_messages m join kmc.sales_conversations c on c.id = m.conversation_id where c.lead_id = $1 and m.direction = 'out'", [t.leadId])).toMatchObject({ n: 0 });
    // Sales đã xem, bỏ qua; lần đến hạn sau vẫn không có kênh hợp lệ → chờ khách nhắn lại, không tạo việc lặp
    await web(`user:${s1}`, (c) => finishTask(c, sales1, ts[0].id, "skipped", "Chưa có SĐT"));
    await due(t.leadId);
    await careTick(orgId);
    expect(await tasks(t.leadId)).toHaveLength(1);
    let l2 = await lead(t.leadId);
    expect(l2.next_care_at).toBeNull();
    expect(l2.care_stop_reason).toMatch(/Chờ khách nhắn lại/);
    await as("system:ads", (c) => ingestInbound(c, orgId, t.convId!, { externalMsgId: `${t.ext}_m9`, body: "Shop ơi còn hàng không", platformAt: new Date() }));
    await careTick(orgId);
    l2 = await lead(t.leadId);
    expect(l2.care_stop_reason).toBeNull();
    expect(l2.next_care_at).not.toBeNull();
  });

  it("Sales chăm sóc xong → ghi lịch sử liên hệ, lên lịch lần sau; khách nhắn lại → việc mở tự đóng, chu kỳ về mức ngắn", async () => {
    const t = await newLead({ inboundAgoH: 40, phone: "0911222333" });
    await careTick(orgId); await due(t.leadId); await careTick(orgId);
    const [task] = await tasks(t.leadId);
    expect(task.kind).toBe("call");
    await web(`user:${s1}`, (c) => finishTask(c, sales1, task.id, "done", "Đã gọi, khách hẹn tuần sau"));
    const l = await lead(t.leadId);
    expect(l.care_touches).toBe(1);
    expect(new Date(l.next_care_at).getTime()).toBeGreaterThan(Date.now());
    expect(await one("select count(*)::int n from kmc.lead_events where lead_id = $1 and event_type = 'contact'", [t.leadId])).toMatchObject({ n: 1 });
    await careTick(orgId);
    expect((await lead(t.leadId)).last_contact_channel).toBe("phone");
    // vòng sau: có việc mới, rồi khách nhắn lại → việc tự hủy, chu kỳ ngắn
    await due(t.leadId); await careTick(orgId);
    const open = (await tasks(t.leadId)).find((x) => x.status === "open")!;
    expect(open).toBeTruthy();
    await as("system:ads", (c) => ingestInbound(c, orgId, t.convId!, { externalMsgId: `${t.ext}_m2`, body: "Em gửi khối lượng nhé", platformAt: new Date() }));
    await careTick(orgId);
    const closed = (await tasks(t.leadId)).find((x) => x.id === open.id)!;
    expect(closed.status).toBe("cancelled");
    expect((await lead(t.leadId)).care_touches).toBe(0);
  });

  it("khách im lặng nhiều lần → dừng nhắn, giao Sales đánh giá lại", async () => {
    const t = await newLead({ inboundAgoH: 50 });
    await as("system:test", (c) => c.query("update kmc.leads set care_touches = $2, next_care_at = now() - interval '1 minute' where id = $1", [t.leadId, MAX_SILENT_TOUCHES]));
    await careTick(orgId);
    const [task] = await tasks(t.leadId);
    expect(task.kind).toBe("review");
    expect(task.reason).toMatch(/chưa phản hồi/);
  });

  it("khách từ chối liên hệ → dừng chăm sóc, không tạo việc", async () => {
    const t = await newLead({ inboundAgoH: 2 });
    await as("system:test", (c) => c.query("update kmc.leads set stage = 'opted_out', consent_state = 'withdrawn', next_care_at = now() - interval '1 minute' where id = $1", [t.leadId]));
    await careTick(orgId);
    expect(await tasks(t.leadId)).toHaveLength(0);
  });
});

describe("AI soạn → duyệt → gửi (tái dùng cổng Sales hiện có)", () => {
  it("chế độ AI soạn + trong 24 giờ: 1 lượt AI, tin vào hàng duyệt; CEO duyệt → gửi Messenger → việc 'Đã gửi'", async () => {
    await setSales({ care_ai: true });
    await setChannels({ messenger: { send_enabled: true } });
    const t = await newLead({ inboundAgoH: 2 });
    await web(`user:${s1}`, (c) => setCareMode(c, sales1, t.leadId, { mode: "approve" }));
    // bên mình đã trả lời trước đó (không còn tin chưa trả lời)
    await due(t.leadId);
    aiCalls = 0;
    const r = await careTick(orgId, new Date(), { mock: mockCare() });
    expect(aiCalls).toBe(1);
    const [task] = await tasks(t.leadId);
    expect(task).toMatchObject({ kind: "care_message", channel: "messenger", status: "pending_approval" });
    expect(task.ai_meta.source).toBe("ai");
    expect(r).toHaveProperty("results");
    const m = await one("select * from kmc.sales_messages where id = $1", [task.sales_message_id]);
    expect(m).toMatchObject({ status: "pending_approval", author_kind: "sales_ai" });
    expect(m.approval_id).not.toBeNull();
    expect((await lead(t.leadId)).ai_summary).toMatch(/Nhà thầu PCCC/);
    const q = await web(`user:${ceoId}`, (c) => approveMessage(c, ceo, m.id));
    expect(q.queued).toBe(true);
    const ob = await one("select * from kmc.outbox where id = (select outbox_id from kmc.sales_messages where id = $1)", [m.id]);
    await dispatchSalesMessage(orgId, ob, { cfg, f: fakeMeta });
    expect(sent.at(-1)!.text).toMatch(/tiến độ/);
    await careTick(orgId);
    const after = (await tasks(t.leadId))[0];
    expect(after.status).toBe("sent");
    expect(new Date((await lead(t.leadId)).next_care_at).getTime()).toBeGreaterThan(Date.now());
    // chống lặp: AI trả đúng nội dung vừa gửi → bị loại, dùng mẫu
    await due(t.leadId);
    await careTick(orgId, new Date(), { mock: mockCare() });
    const t2 = (await tasks(t.leadId)).at(-1)!;
    expect(t2.ai_meta.ai_rejected?.join(" ")).toMatch(/Lặp lại/);
  });

  it("AI tắt → dùng mẫu 0 đ, không gọi AI", async () => {
    await setSales({ care_ai: false });
    const t = await newLead({ inboundAgoH: 2 });
    await web(`user:${s1}`, (c) => setCareMode(c, sales1, t.leadId, { mode: "approve" }));
    await due(t.leadId);
    aiCalls = 0;
    await careTick(orgId, new Date(), { mock: mockCare() });
    expect(aiCalls).toBe(0);
    const [task] = await tasks(t.leadId);
    expect(task.ai_meta.source).toBe("template");
    expect(task.body).toBeTruthy();
    await setSales({ care_ai: true });
  });

  it("Sales tiếp quản hội thoại → dừng tự động: chỉ gợi ý cho Sales, không vào hàng gửi", async () => {
    const t = await newLead({ inboundAgoH: 2 });
    await web(`user:${s1}`, (c) => setCareMode(c, sales1, t.leadId, { mode: "approve" }));
    await web(`user:${s1}`, (c) => setMode(c, sales1, t.convId!, "human", s1));
    await due(t.leadId);
    await careTick(orgId, new Date(), { mock: mockCare({ message: "Dạ chào anh, bên anh đã chốt được số lượng cáp chưa ạ? Em hỗ trợ anh lên phương án nhé." }) });
    const [task] = await tasks(t.leadId);
    expect(task.status).toBe("open");
    expect(task.sales_message_id).toBeNull();
    expect(task.reason).toMatch(/tiếp quản/);
  });

  it("AI tự gửi: DB chặn AI/Sales tự bật; CEO bật khi đủ công tắc → tin gửi không cần duyệt (vẫn qua cổng DB)", async () => {
    const t = await newLead({ inboundAgoH: 2 });
    expect(await err(as("agent:A01S", (c) => c.query("update kmc.leads set care_mode = 'approve' where id = $1", [t.leadId])))).toMatch(/CARE_MODE_HUMAN_ONLY/);
    expect(await err(web(`user:${s1}`, (c) => setCareMode(c, sales1, t.leadId, { mode: "auto" })))).toMatch(/CARE_AUTO_CEO_ONLY/);
    expect(await err(web(`user:${ceoId}`, (c) => setCareMode(c, ceo, t.leadId, { mode: "auto" })))).toMatch(/CARE_AUTO_DISABLED/);
    await setSales({ care_auto_send: true });
    await setChannels({ messenger: { send_enabled: true, auto_reply: true } });
    await web(`user:${ceoId}`, (c) => setCareMode(c, ceo, t.leadId, { mode: "auto" }));
    await web(`user:${ceoId}`, (c) => c.query("update kmc.sales_conversations set mode = 'auto' where id = $1", [t.convId]));
    await due(t.leadId);
    await careTick(orgId, new Date(), { mock: mockCare({ message: "Dạ em chào anh, nhân tiện em gửi anh tài liệu lắp đặt cáp, anh cần bản nào em gửi ngay ạ." }) });
    const [task] = await tasks(t.leadId);
    expect(task.status).toBe("queued");
    const m = await one("select * from kmc.sales_messages where id = $1", [task.sales_message_id]);
    expect(m.status).toBe("queued");
    const ob = await one("select * from kmc.outbox where id = $1", [m.outbox_id]);
    await dispatchSalesMessage(orgId, ob, { cfg, f: fakeMeta });
    await careTick(orgId);
    expect((await tasks(t.leadId))[0].status).toBe("sent");
    // kill switch vẫn chặn
    const t2 = await newLead({ inboundAgoH: 2 });
    await web(`user:${ceoId}`, (c) => setCareMode(c, ceo, t2.leadId, { mode: "auto" }));
    await web(`user:${ceoId}`, (c) => c.query("update kmc.sales_conversations set mode = 'auto' where id = $1", [t2.convId]));
    await as("system:test", (c) => c.query("insert into kmc.control_flags (org_id, scope, active, reason, set_by) values ($1,'outreach',true,'test','user:test')", [orgId]));
    await due(t2.leadId);
    await careTick(orgId, new Date(), { mock: mockCare({ message: "Dạ em chào anh, dạo này công việc của anh vẫn thuận lợi chứ ạ?" }) });
    const k = (await tasks(t2.leadId))[0];
    expect(k.status).toBe("open");
    expect(k.reason).toMatch(/KILL_SWITCH|Tự gửi bị chặn/);
    await as("system:test", (c) => c.query("update kmc.control_flags set active = false where org_id = $1", [orgId]));
    await setSales({ care_auto_send: false });
    await setChannels({ messenger: { send_enabled: true } });
  });
});

describe("Chuyển Zalo", () => {
  it("có SĐT, ngoài 24 giờ → việc gọi xác minh; Sales xác nhận đồng ý → lời mời kết bạn soạn sẵn; AI không tự xác nhận", async () => {
    const t = await newLead({ inboundAgoH: 30, phone: "0987654321" });
    await careTick(orgId); await due(t.leadId); await careTick(orgId);
    expect((await tasks(t.leadId))[0]).toMatchObject({ kind: "call", channel: "phone" });
    expect(await err(as("agent:A01S", (c) => c.query("update kmc.leads set zalo_state = 'consented', zalo_consent_at = now(), phone_verified_at = now() where id = $1", [t.leadId])))).toMatch(/HUMAN_ONLY/);
    await web(`user:${s1}`, (c) => setZaloState(c, sales1, t.leadId, "consented"));
    expect((await tasks(t.leadId))[0].status).toBe("cancelled");
    await careTick(orgId);
    const inv = (await tasks(t.leadId)).find((x) => x.status === "open")!;
    expect(inv).toMatchObject({ kind: "zalo_invite", channel: "zalo" });
    expect(inv.body).toMatch(/phòng kinh doanh Kavix/);
  });

  it("đã chat Zalo với Sales → tự nhận 'đã liên hệ qua Zalo', chăm sóc trên Zalo (Sales gửi), dừng nhắn Facebook; KMC không gửi Zalo", async () => {
    const t = await newLead({ inboundAgoH: 2, phone: "0977000111" });
    const z = await as("system:zalo", async (c) => (await c.query(
      `insert into kmc.sales_conversations (org_id, channel, external_thread_id, display_name, lead_id, owner_user_id, mode) values ($1,'zalo',$2,'Anh Zalo',$3,$4,'human') returning id`,
      [orgId, `za:${t.ext}`, t.leadId, s1])).rows[0].id);
    await as("system:zalo", (c) => ingestInbound(c, orgId, z, { externalMsgId: `${t.ext}_z1`, body: "Ok em, anh nhận được rồi", platformAt: new Date() }));
    await careTick(orgId);
    expect((await lead(t.leadId)).zalo_state).toBe("connected");
    await setSales({ care_ai: true });
    await web(`user:${s1}`, (c) => setCareMode(c, sales1, t.leadId, { mode: "approve" }));
    await due(t.leadId);
    await careTick(orgId, new Date(), { mock: mockCare({ message: "Dạ anh ơi, tuần này bên anh thi công tới hạng mục nào rồi ạ? Cần tài liệu gì em gửi anh luôn." }) });
    const [task] = await tasks(t.leadId);
    expect(task).toMatchObject({ kind: "care_message", channel: "zalo", status: "open", sales_message_id: null });
    expect(await err(as("system:test", (c) => c.query(
      "insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, body, status) values ($1,$2,'out','sales_ai','x','approved')", [orgId, z])))).toMatch(/ZALO_SYNC_ONLY/);
    // Sales nhắn từ điện thoại (đồng bộ về) → việc tự đóng
    await as("system:zalo", (c) => c.query(
      "insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, body, status, platform_at, external_msg_id) values ($1,$2,'out','human','Dạ anh ơi tuần này thi công tới đâu rồi ạ','sent',now(),$3)",
      [orgId, z, `${t.ext}_z2`]));
    await careTick(orgId);
    expect((await tasks(t.leadId))[0].status).toBe("done");
  });

  it("gợi ý cho Sales AI: xin số khi phù hợp, không lặp; khách từ chối → không xin nữa", async () => {
    const t = await newLead({ inboundAgoH: 1 });
    await as("system:ads", (c) => ingestInbound(c, orgId, t.convId!, { externalMsgId: `${t.ext}_m2`, body: "Cáp 2x1.5 chống cháy có không em", platformAt: new Date() }));
    expect((await as("system:test", (c) => careHintForConversation(c, t.convId!)))!.xin_so_dien_thoai).toBe(true);
    await as("system:test", (c) => c.query(
      "insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, status, platform_at, external_msg_id) values ($1,$2,'out','human','page:inbox','Dạ có ạ, anh cho em xin số điện thoại để kỹ thuật gọi tư vấn nhé','sent',now(),$3)",
      [orgId, t.convId, `${t.ext}_o1`]));
    await careTick(orgId);
    const l = await lead(t.leadId);
    expect(l.phone_ask_count).toBe(1);
    expect((await as("system:test", (c) => careHintForConversation(c, t.convId!)))!.xin_so_dien_thoai).toBe(false);
    await as("system:ads", (c) => ingestInbound(c, orgId, t.convId!, { externalMsgId: `${t.ext}_m3`, body: "Thôi em không muốn cho số đâu, nhắn ở đây là được", platformAt: new Date() }));
    await careTick(orgId);
    expect((await lead(t.leadId)).phone_declined_at).not.toBeNull();
  });
});

describe("Phân quyền phía server, chống trùng hồ sơ, bảng quản lý", () => {
  it("Sales chỉ mở/sửa khách được giao; quản lý kinh doanh mở mọi khách; marketing chỉ xem", async () => {
    const t = await newLead({ owner: s1, inboundAgoH: 2 });
    await web(`user:${s1}`, (c) => assertLeadAccess(c, sales1, t.leadId, true));
    expect(await err(web(`user:${s2}`, (c) => assertLeadAccess(c, sales2, t.leadId)))).toMatch(/không được giao/);
    expect(await err(web(`user:${s2}`, (c) => updateProfile(c, sales2, t.leadId, { contact_title: "Giám đốc" })))).toMatch(/không được giao/);
    await web(`user:${mgrId}`, (c) => assertLeadAccess(c, mgr, t.leadId, true));
    const mk = { userId: ceoId, role: "marketing" as const, orgId };
    await web(`user:${ceoId}`, (c) => assertLeadAccess(c, mk, t.leadId, false));
    expect(await err(web(`user:${ceoId}`, (c) => assertLeadAccess(c, mk, t.leadId, true)))).toMatch(/Chỉ Sales phụ trách/);
  });

  it("sửa hồ sơ: chuẩn hóa SĐT, báo trùng; gộp trùng chỉ quản lý, không xóa, chuyển hội thoại, bỏ gộp được; AI không gộp", async () => {
    const a = await newLead({ owner: s1, inboundAgoH: 2, name: "Chị Lan" });
    const b = await newLead({ owner: s1, inboundAgoH: 3, name: "Lan" });
    await web(`user:${s1}`, (c) => updateProfile(c, sales1, a.leadId, { contact_phone: "0903 111 222", contact_title: "Trưởng phòng vật tư" }));
    const r = await web(`user:${s1}`, (c) => updateProfile(c, sales1, b.leadId, { contact_phone: "+84903111222" }));
    expect(r.duplicates).toContain(a.leadId);
    expect((await lead(b.leadId)).contact_phone).toBe("0903111222");
    const groups = await web(`user:${mgrId}`, (c) => duplicateGroups(c));
    expect(groups.some((g) => (g.ids as string[]).includes(a.leadId) && (g.ids as string[]).includes(b.leadId))).toBe(true);
    expect(await err(web(`user:${s1}`, (c) => mergeLeads(c, sales1, a.leadId, b.leadId)))).toMatch(/quản lý/);
    expect(await err(as("agent:A01S", (c) => c.query("update kmc.leads set merged_into = $2 where id = $1", [b.leadId, a.leadId])))).toMatch(/LEAD_MERGE_HUMAN_ONLY/);
    await web(`user:${mgrId}`, (c) => mergeLeads(c, mgr, a.leadId, b.leadId));
    expect((await lead(b.leadId)).merged_into).toBe(a.leadId);
    expect(await one("select count(*)::int n from kmc.sales_conversations where lead_id = $1", [a.leadId])).toMatchObject({ n: 2 });
    const tl = await web(`user:${mgrId}`, (c) => timeline(c, a.leadId, true, mgrId));
    expect(tl.filter((x) => x.kind === "message").length).toBeGreaterThanOrEqual(2);
    expect(await err(web(`user:${mgrId}`, (c) => mergeLeads(c, mgr, b.leadId, a.leadId)))).toMatch(/đã được gộp/);
    await web(`user:${mgrId}`, (c) => unmergeLead(c, mgr, b.leadId));
    expect((await lead(b.leadId)).merged_into).toBeNull();
    expect(await one("select count(*)::int n from kmc.leads where id = any($1)", [[a.leadId, b.leadId]])).toMatchObject({ n: 2 });
  });

  it("nhật ký chăm sóc không xóa/không tự khai 'đã gửi'; 'tự gửi' không bật được khi CEO chưa bật", async () => {
    const t = await newLead({ inboundAgoH: 30 });
    await careTick(orgId); await due(t.leadId); await careTick(orgId);
    const [task] = await tasks(t.leadId);
    expect(await err(as("system:test", (c) => c.query("delete from kmc.care_tasks where id = $1", [task.id])))).toMatch(/NO_DELETE|permission denied/);
    expect(await err(as("system:test", (c) => c.query("update kmc.care_tasks set status = 'sent', done_at = now() where id = $1", [task.id])))).toMatch(/SENT_NEEDS_MESSAGE/);
    expect(await one("select count(*)::int n from kmc.audit_logs where target_id = $1 and action like 'care_task.%'", [task.id])).toMatchObject({ n: 1 });
  });

  it("bảng quản lý: theo Sales, quá hạn, Facebook → Zalo, chi phí AI; Sales chỉ thấy số của mình", async () => {
    const all = await web(`user:${mgrId}`, (c) => careBoard(c, mgr, true));
    expect(all.perSales.length).toBeGreaterThanOrEqual(1);
    expect(all.fb_total).toBeGreaterThan(0);
    expect(all.fb_to_zalo).toBeGreaterThanOrEqual(1);
    expect(all.fb_zalo_rate).not.toBeNull();
    expect(all.touches).toBeGreaterThan(0);
    expect(all.cost_per_order).toBeNull(); // chưa có đơn → "chưa xác định", không thay bằng 0
    const mine = await web(`user:${s2}`, (c) => careBoard(c, sales2, false));
    expect(mine.perSales.every((r) => r.id === s2)).toBe(true);
    expect(mine.customers).toBe(0);
  });

  it("tóm tắt AI theo yêu cầu: không có trao đổi mới → giữ bản cũ, không gọi AI", async () => {
    const t = await newLead({ inboundAgoH: 2 });
    await careTick(orgId);
    aiCalls = 0;
    const r1 = await refreshSummary(orgId, t.leadId, { mock: mockCare() });
    expect(r1).toMatch(/Đã tóm tắt/);
    expect(aiCalls).toBe(1);
    const r2 = await refreshSummary(orgId, t.leadId, { mock: mockCare() });
    expect(r2).toMatch(/Không có trao đổi mới/);
    expect(aiCalls).toBe(1);
  });
});
