/* Sales Workspace (17/12/2026) — P0: guard duyệt nháp khi Sales đã tiếp quản (lỗi SALES_HUMAN_OWNS vẫn hiện nút duyệt), luật hiển thị gửi/duyệt,
   hàng đợi thống nhất không lặp, phạm vi xem Zalo, định nghĩa KPI. Postgres thật, dữ liệu giả lập, không gọi AI, không gửi tin thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser } from "./helpers";
import { upsertConversation, ingestInbound, ingestPageOutbound, approveMessage, rejectMessage, humanReply, submitDraft, setMode, type Who } from "@/v41/inbox";
import { draftBlockers, composerBlockers, inWindow, type RuleCtx } from "@/v41/workspace_rules";
import { salesQueue, salesKpis, conversationDetail, leadSearch, parseFilters, filterQuery } from "@/v41/workspace";
import { setConversationLead } from "@/v41/zalo/access";

let orgId: string, ceoId: string, salesId: string, sales2Id: string;
let ceo: Who;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_worker" }, fn);
const web = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_web" }, fn);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const A = "agent:A01S";
let n = 0;

async function newConv(o: { channel?: "messenger" | "zalo"; owner?: string | null; text?: string; at?: Date; name?: string } = {}) {
  const ext = `ws_${++n}`;
  const lead = await as("webhook:meta_messenger", async (c) => (await c.query(
    "insert into kmc.leads (org_id, contact_name, source, lead_type) values ($1,$2,'meta_messenger','contact') returning id", [orgId, o.name ?? `Khách thử ${n}`])).rows[0].id as string);
  const conv = await as("system:ads", (c) => upsertConversation(c, orgId, { channel: o.channel ?? "messenger", externalThreadId: ext, customerExtId: `psid_${n}`, displayName: o.name ?? `Khách thử ${n}`, leadId: lead }));
  if (o.owner !== undefined) await as("system:test", (c) => c.query("update kmc.sales_conversations set owner_user_id = $2 where id = $1", [conv.id, o.owner]));
  const m = o.channel === "zalo" ? null : await as("system:ads", (c) => ingestInbound(c, orgId, conv.id, { externalMsgId: `${ext}_m1`, body: o.text ?? "Cho em hỏi cáp chống cháy 2x1.5", platformAt: o.at ?? new Date() }));
  return { convId: conv.id, msgId: m?.id ?? null, leadId: lead, ext };
}
const msg = (id: string) => as("system:test", async (c) => (await c.query("select * from kmc.sales_messages where id = $1", [id])).rows[0]);
const viewer = (userId: string, mgr: boolean) => ({ userId, allZalo: mgr, salesOnly: !mgr });
const queue = (userId: string, mgr: boolean, sp: Record<string, string> = {}) => web(`user:${userId}`, (c) => salesQueue(c, viewer(userId, mgr), parseFilters(sp)));

beforeAll(async () => {
  orgId = await resetDb();
  ceoId = await makeUser(orgId, "ceo-ws@kavix.vn", "ceo");
  salesId = await makeUser(orgId, "sales-ws@kavix.vn", "sales");
  sales2Id = await makeUser(orgId, "sales2-ws@kavix.vn", "sales");
  ceo = { userId: ceoId, role: "ceo", orgId };
});
afterAll(async () => { await closePool(); });

describe("P0 — guard duyệt nháp AI khi Sales đã tiếp quản (SALES_HUMAN_OWNS)", () => {
  it("tái hiện: AI chuyển Sales nhưng giữ nháp → hội thoại human + nháp chờ duyệt; server từ chối duyệt, không tạo phê duyệt, không vào hàng gửi", async () => {
    const t = await newConv();
    const r = await as(A, (c) => submitDraft(c, orgId, t.convId, { body: "Dạ em chuyển anh sang bạn Sales phụ trách để tư vấn chi tiết ạ.", basedOnMsgId: t.msgId, author: "sales_ai", allowedFacts: [], handover: "Khách cần báo giá" }));
    expect(r.status).toBe("pending_approval");
    const cv = (await as("system:test", (c) => c.query("select mode from kmc.sales_conversations where id = $1", [t.convId]))).rows[0];
    expect(cv.mode).toBe("human");   // đây là trạng thái màn hình cũ vẫn hiện nút "Duyệt"
    const before = await msg(r.id!);
    expect(before.status).toBe("pending_approval");
    expect(await err(web(`user:${ceoId}`, (c) => approveMessage(c, ceo, r.id!)))).toMatch(/Sales đã tiếp quản/);
    const after = await msg(r.id!);
    expect(after.status).toBe("pending_approval");
    expect(after.outbox_id).toBeNull();
    const ap = (await as("system:test", (c) => c.query("select status from kmc.approvals where id = $1", [before.approval_id]))).rows[0];
    expect(ap.status).toBe("pending");
    // Giao diện tính cùng kết luận → không có nút duyệt hoạt động
    const b = draftBlockers({ channel: "messenger", mode: "human", opted_out: false, last_inbound_at: new Date() }, after, ctx({ isApprover: true, isCeo: true }));
    expect(b.hard.join(" ")).toMatch(/Sales đã tiếp quản/);
    // Thao tác hợp lệ còn lại: bỏ nháp (lưu lý do để AI học) và Sales tự soạn tin
    await web(`user:${ceoId}`, (c) => rejectMessage(c, ceo, r.id!, "Sales đã tiếp quản, tự trả lời"));
    expect((await msg(r.id!)).status).toBe("rejected");
    const h = await web(`user:${ceoId}`, (c) => humanReply(c, ceo, t.convId, "Dạ em là Sales phụ trách, em gọi anh trong ít phút ạ."));
    expect(h.id).toBeTruthy();
  });

  it("hội thoại tạm dừng / khách xin ngừng: server từ chối duyệt tin chờ", async () => {
    const t = await newConv();
    const r = await as(A, (c) => submitDraft(c, orgId, t.convId, { body: "Dạ anh cần cáp mấy lõi ạ?", basedOnMsgId: t.msgId, author: "sales_ai", allowedFacts: [] }));
    await as("system:test", (c) => c.query("update kmc.sales_messages set status = 'blocked' where id = $1", [r.id]));   // nháp bị chặn vẫn có thể còn trong hàng
    await web(`user:${ceoId}`, (c) => setMode(c, ceo, t.convId, "paused"));
    expect(await err(web(`user:${ceoId}`, (c) => approveMessage(c, ceo, r.id!)))).toMatch(/tạm dừng/);
    const t2 = await newConv();
    const r2 = await as(A, (c) => submitDraft(c, orgId, t2.convId, { body: "Dạ anh cần cáp mấy lõi ạ?", basedOnMsgId: t2.msgId, author: "sales_ai", allowedFacts: [] }));
    await as("system:test", (c) => c.query("update kmc.sales_conversations set opted_out = true where id = $1", [t2.convId]));
    expect(await err(web(`user:${ceoId}`, (c) => approveMessage(c, ceo, r2.id!)))).toMatch(/ngừng liên hệ/);
    expect((await msg(r2.id!)).status).toBe("pending_approval");
  });

  it("hội thoại AI còn giữ (supervised): CEO duyệt bình thường (không đổi quy trình cũ)", async () => {
    const t = await newConv();
    const r = await as(A, (c) => submitDraft(c, orgId, t.convId, { body: "Dạ anh cần cáp cho hệ báo cháy địa chỉ hay thường ạ?", basedOnMsgId: t.msgId, author: "sales_ai", allowedFacts: [] }));
    const q = await web(`user:${ceoId}`, (c) => approveMessage(c, ceo, r.id!));
    expect(q.queued).toBe(true);
  });
});

const ctx = (o: Partial<RuleCtx> = {}): RuleCtx => ({ now: Date.now(), isApprover: true, isCeo: true, channelSendOn: false, killSwitch: false, ...o });
describe("P0 — luật hiển thị gửi/duyệt (dùng chung /sales và trang lead)", () => {
  const live = { channel: "messenger", mode: "supervised", opted_out: false, last_inbound_at: new Date() };
  const ai = { author_kind: "sales_ai", status: "pending_approval" };
  it("CEO + hội thoại hợp lệ: cho duyệt, không cảnh báo", () => {
    expect(draftBlockers(live, ai, ctx())).toEqual({ hard: [], soft: [] });
  });
  it("mỗi điều kiện chặn đều có lời giải thích tiếng Việt", () => {
    expect(draftBlockers(live, ai, ctx({ isApprover: false })).hard[0]).toMatch(/chỉ CEO/);
    expect(draftBlockers({ ...live, opted_out: true }, ai, ctx()).hard[0]).toMatch(/ngừng liên hệ/);
    expect(draftBlockers({ ...live, mode: "paused" }, ai, ctx()).hard[0]).toMatch(/tạm dừng/);
    expect(draftBlockers({ ...live, channel: "zalo" }, ai, ctx()).hard[0]).toMatch(/Zalo/);
    expect(draftBlockers({ ...live, last_inbound_at: new Date(Date.now() - 25 * 3600_000) }, ai, ctx()).hard[0]).toMatch(/24 giờ/);
    expect(draftBlockers(live, { ...ai, status: "superseded" }, ctx()).hard[0]).toMatch(/không còn/);
  });
  it("tin Sales tự soạn trong hội thoại human vẫn duyệt được; nháp AI thì không", () => {
    expect(draftBlockers({ ...live, mode: "human" }, { author_kind: "human", status: "pending_approval" }, ctx()).hard).toEqual([]);
    expect(draftBlockers({ ...live, mode: "human" }, ai, ctx()).hard.length).toBe(1);
  });
  it("cảnh báo mềm: kill switch, kênh chưa bật gửi với người duyệt không phải CEO", () => {
    expect(draftBlockers(live, ai, ctx({ killSwitch: true })).soft[0]).toMatch(/Kill switch/);
    expect(draftBlockers(live, ai, ctx({ isCeo: false })).soft[0]).toMatch(/chưa bật gửi/);
    expect(draftBlockers({ ...live, pilot_send: true }, ai, ctx({ isCeo: false })).soft).toEqual([]);
  });
  it("khung soạn: Sales soạn → chờ CEO duyệt; quá 24 giờ / Zalo / tạm dừng / không quyền → khóa", () => {
    expect(composerBlockers(live, { ...ctx({ isApprover: false, isCeo: false }), canWrite: true }).soft[0]).toMatch(/chờ CEO/);
    expect(composerBlockers(live, { ...ctx(), canWrite: false }).hard[0]).toMatch(/không được nhắn/);
    expect(composerBlockers({ ...live, channel: "zalo" }, { ...ctx(), canWrite: true }).hard[0]).toMatch(/Zalo/);
    expect(composerBlockers({ ...live, mode: "paused" }, { ...ctx(), canWrite: true }).hard[0]).toMatch(/tạm dừng/);
    expect(inWindow({ channel: "messenger", last_inbound_at: null }, Date.now())).toBe(false);
    expect(inWindow({ channel: "zalo", last_inbound_at: null }, Date.now())).toBe(true);
  });
});

describe("P0/P1 — hàng đợi thống nhất, phạm vi xem, KPI", () => {
  let multi: Awaited<ReturnType<typeof newConv>>, zaloMine: string, zaloOther: string;
  it("chuẩn bị dữ liệu giả lập (DB sạch để đếm chính xác)", async () => {
    orgId = await resetDb();
    ceoId = await makeUser(orgId, "ceo-ws@kavix.vn", "ceo");
    salesId = await makeUser(orgId, "sales-ws@kavix.vn", "sales");
    sales2Id = await makeUser(orgId, "sales2-ws@kavix.vn", "sales");
    ceo = { userId: ceoId, role: "ceo", orgId };
    // 1 khách nhiều việc: nháp chờ duyệt + việc chăm sóc CRM + việc hội thoại quá hạn + chờ trả lời → vẫn MỘT hàng
    multi = await newConv({ name: "Công ty Thử Nghiệm Nhiều Việc", text: "Báo giá cáp 2x1.5 giúp em, sđt 0912 000 111" });
    await as(A, (c) => submitDraft(c, orgId, multi.convId, { body: "Dạ anh cần bao nhiêu mét ạ?", basedOnMsgId: multi.msgId, author: "sales_ai", allowedFacts: [] }));
    await as("system:test", async (c) => {
      for (const k of ["a"]) await c.query(
        `insert into kmc.care_tasks (org_id, lead_id, conversation_id, kind, channel, care_mode, due_at, due_key, title) values ($1,$2,$3,'call','phone','remind', now(), $4, 'Gọi lại khách')`,
        [orgId, multi.leadId, multi.convId, `ws-${k}`]);
      await c.query("update kmc.sales_conversations set next_action = 'Gọi lại', next_action_at = now() - interval '2 hours' where id = $1", [multi.convId]);
    });
    // khách đã được trả lời (tin Sales gửi sau tin khách) → không "chờ trả lời"; tin Meta tự động KHÔNG tính là đã trả lời
    const answered = await newConv({ at: new Date(Date.now() - 3600_000) });
    await as("system:ads", (c) => ingestPageOutbound(c, orgId, answered.convId, { externalMsgId: "pg_1", body: "Dạ em chào anh, em gửi anh catalogue ạ", platformAt: new Date() }));
    const metaOnly = await newConv({ at: new Date(Date.now() - 3600_000) });
    await as("system:ads", (c) => ingestPageOutbound(c, orgId, metaOnly.convId, { externalMsgId: "pg_2", body: "Chào Khách! Chúng tôi có thể giúp gì cho bạn?", platformAt: new Date() }));
    // Zalo: của Sales 1 và của Sales 2
    zaloMine = (await newConv({ channel: "zalo", owner: salesId, name: "Zalo của Sales 1" })).convId;
    zaloOther = (await newConv({ channel: "zalo", owner: sales2Id, name: "Zalo của Sales 2" })).convId;
    expect(answered.convId && metaOnly.convId).toBeTruthy();
  });

  it("một hàng một hội thoại dù nhiều việc; cờ và bộ đếm đúng", async () => {
    const q = await queue(ceoId, true);
    expect(q.rows.length).toBe(new Set(q.rows.map((r) => r.id)).size);
    const row = q.rows.find((r) => r.id === multi.convId)!;
    expect(row.care_open).toBe(1);
    expect(row.drafts_pending).toBe(1);
    expect(row.late && row.waiting && row.approval).toBe(true);
    expect(q.rows.filter((r) => r.id === multi.convId).length).toBe(1);
    // xếp ưu tiên: khách đang chờ trả lời lên đầu
    expect(q.rows[0].waiting).toBe(true);
    // 3 hội thoại Messenger chờ trả lời: multi + metaOnly (Meta tự động không tính) — answered thì không
    expect(q.counts.waiting).toBe(2);
    expect(q.counts.approval).toBe(1);
    expect(q.counts.late).toBe(1);
    expect(q.counts.all).toBe(5);
  });

  it("tab, tìm kiếm theo tên/SĐT/nhu cầu, lọc kênh và người phụ trách dùng dữ liệu thật", async () => {
    expect((await queue(ceoId, true, { tab: "approval" })).rows.map((r) => r.id)).toEqual([multi.convId]);
    expect((await queue(ceoId, true, { q: "nhiều việc" })).rows.map((r) => r.id)).toEqual([multi.convId]);
    expect((await queue(ceoId, true, { q: "0912000111" })).rows.map((r) => r.id)).toEqual([multi.convId]);
    expect((await queue(ceoId, true, { q: "100%_" })).rows.length).toBe(0);   // ký tự đặc biệt không thành wildcard
    expect((await queue(ceoId, true, { ch: "zalo" })).rows.length).toBe(2);
    expect((await queue(salesId, false, { owner: "me" })).rows.map((r) => r.id)).toEqual([zaloMine]);
    expect(parseFilters({ tab: "x'; drop", ch: "fax", owner: "abc", sort: "zzz" })).toMatchObject({ tab: "all", channel: "", owner: "", sort: "priority" });
    expect(filterQuery(parseFilters({ tab: "late", q: "cáp" }), { c: "1" })).toBe("?tab=late&q=c%C3%A1p&c=1");
  });

  it("phạm vi xem Zalo: Sales không thấy (kể cả qua deep link) hội thoại Zalo của người khác", async () => {
    const mine = await queue(salesId, false);
    expect(mine.rows.some((r) => r.id === zaloMine)).toBe(true);
    expect(mine.rows.some((r) => r.id === zaloOther)).toBe(false);
    expect(await web(`user:${salesId}`, (c) => conversationDetail(c, viewer(salesId, false), zaloOther))).toBeNull();
    expect((await web(`user:${salesId}`, (c) => conversationDetail(c, viewer(salesId, false), zaloMine)))?.conv.id).toBe(zaloMine);
    expect(await web(`user:${ceoId}`, (c) => conversationDetail(c, viewer(ceoId, true), "not-a-uuid"))).toBeNull();
  });

  it("KPI: 'Cần Sales nhận' = đã chuyển người nhưng chưa ai nhận (khác 'Sales đang giữ'); doanh số chưa có đơn = chưa xác định", async () => {
    const t = await newConv();
    await as("system:ads", (c) => ingestPageOutbound(c, orgId, t.convId, { externalMsgId: "pg_9", body: "Dạ em Lan bên Kavix", platformAt: new Date() }));   // human, chưa có owner
    await web(`user:${ceoId}`, (c) => setMode(c, ceo, multi.convId, "human", salesId));   // human, có owner
    const k = await web(`user:${ceoId}`, (c) => salesKpis(c, viewer(ceoId, true), true));
    expect(k.need_sales).toBe(2);           // answered (trang trả lời) + t — đều chưa có owner
    expect(k.held_by_sales).toBe(3);
    expect(k.revenue_month).toBeNull();
    expect(k.ai_cost_30d).not.toBeNull();
    expect((await web(`user:${salesId}`, (c) => salesKpis(c, viewer(salesId, false), false))).ai_cost_30d).toBeNull();
    const q = await queue(ceoId, true, { tab: "need_sales" });
    expect(q.rows.length).toBe(k.need_sales);
    expect(q.rows.every((r) => r.mode === "human" && !r.owner_user_id)).toBe(true);
  });
});

describe("Khách đa kênh Messenger + Zalo (CEO hỏi 17/12): gợi ý gắn theo SĐT, không tự gộp, giữ quyền Zalo D41-18", () => {
  it("Zalo chưa gắn trùng SĐT khách Messenger → gợi ý; chỉ CEO/người giữ nick mở được; gắn xong hàng đợi hiện 'Messenger + Zalo'", async () => {
    const phone = "0907000111";
    const m = await newConv({ name: "Anh Đa Kênh" });
    await as("system:test", (c) => c.query("update kmc.leads set contact_phone = $2 where id = $1", [m.leadId, phone]));
    const z = await newConv({ channel: "zalo", owner: salesId, name: "Đa Kênh Zalo" });
    await as("system:test", (c) => c.query(
      `update kmc.sales_conversations set lead_id = null, profile = jsonb_build_object('so_dien_thoai', jsonb_build_object('v', $2::text, 's', 'confirmed')) where id = $1`, [z.convId, phone]));
    const dCeo = await web(`user:${ceoId}`, (c) => conversationDetail(c, viewer(ceoId, true), m.convId));
    expect(dCeo!.zaloSame.map((x) => [x.id, x.can_open])).toEqual([[z.convId, true]]);
    const dS2 = await web(`user:${sales2Id}`, (c) => conversationDetail(c, viewer(sales2Id, false), m.convId));
    // Sales khác / trưởng phòng: chỉ biết "khách có Zalo với nick của X", không mở được nội dung (D41-18)
    expect(dS2!.zaloSame.map((x) => [x.can_open, x.owner_name])).toEqual([[false, expect.any(String)]]);
    expect(await err(web(`user:${sales2Id}`, (c) => setConversationLead(c, { userId: sales2Id, role: "sales", orgId }, z.convId, m.leadId)))).toMatch(/Chỉ Sales phụ trách hoặc CEO/);
    // Chưa gắn: không tự gộp
    expect((await queue(ceoId, true, { q: "Anh Đa Kênh" })).rows[0].other_channels).toBeNull();
    await web(`user:${salesId}`, (c) => setConversationLead(c, { userId: salesId, role: "sales", orgId }, z.convId, m.leadId));
    const row = (await queue(ceoId, true, { q: "Anh Đa Kênh" })).rows.find((r) => r.id === m.convId)!;
    expect(row.other_channels).toEqual(["zalo"]);
    const after = await web(`user:${ceoId}`, (c) => conversationDetail(c, viewer(ceoId, true), m.convId));
    expect(after!.zaloSame).toHaveLength(0);
    expect(after!.others.map((o) => o.channel)).toEqual(["zalo"]);
    // Sales 2 xem hàng đợi: không thấy cuộc chat Zalo của Sales 1
    expect((await queue(sales2Id, false)).rows.some((r) => r.id === z.convId)).toBe(false);
  });

  it("tìm khách CRM để gắn Zalo: theo tên/SĐT, Sales chỉ thấy khách mình, ký tự đặc biệt không lọc sai", async () => {
    const a = await newConv({ name: "Chị Tìm Gắn" });
    await as("system:test", (c) => c.query("update kmc.leads set contact_phone = '0908123456', sales_owner = $2 where id = $1", [a.leadId, salesId]));
    const ceoV = viewer(ceoId, true);
    expect((await web(`user:${ceoId}`, (c) => leadSearch(c, ceoV, "Tìm Gắn"))).map((x) => x.id)).toEqual([a.leadId]);
    expect((await web(`user:${ceoId}`, (c) => leadSearch(c, ceoV, "8123456"))).map((x) => x.id)).toEqual([a.leadId]);
    expect(await web(`user:${ceoId}`, (c) => leadSearch(c, ceoV, "%"))).toHaveLength(0);
    expect(await web(`user:${ceoId}`, (c) => leadSearch(c, ceoV, "x"))).toHaveLength(0);
    expect((await web(`user:${salesId}`, (c) => leadSearch(c, viewer(salesId, false), "Tìm Gắn"))).map((x) => x.id)).toEqual([a.leadId]);
    expect(await web(`user:${sales2Id}`, (c) => leadSearch(c, viewer(sales2Id, false), "Tìm Gắn"))).toHaveLength(0);
  });
});
