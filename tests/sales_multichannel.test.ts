/* Khách nhiều kênh (CEO 17/12/2026): cùng một khách CRM nhắn Messenger + Zalo → một dòng hàng đợi, khung chat xem gộp/chuyển kênh,
   Sales AI đọc tin kênh khác khi soạn nháp. Quyền Zalo D41-18: người không giữ nick không thấy nội dung. Postgres thật, AI mock, không gửi tin. */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const captured: Record<string, unknown>[] = [];
vi.mock("@/core/ai/gateway", async (orig) => {
  const m = await orig<typeof import("@/core/ai/gateway")>();
  return { ...m, generateStructured: (args: Parameters<typeof m.generateStructured>[0]) => { captured.push(args as never); return m.generateStructured(args); } };
});

import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser } from "./helpers";
import { upsertConversation, ingestInbound } from "@/v41/inbox";
import { draftReply, type SalesReply } from "@/v41/sales_ai";
import { salesQueue, salesKpis, conversationDetail, parseFilters } from "@/v41/workspace";

let orgId: string, ceoId: string, salesId: string, sales2Id: string;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_worker" }, fn);
const web = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_web" }, fn);
const H = 3600_000;
let n = 0;

async function conv(leadId: string, channel: "messenger" | "zalo", owner: string | null, msgs: [string, number][]) {
  const ext = `mc_${++n}`;
  const cv = await as("system:ads", (c) => upsertConversation(c, orgId, { channel, externalThreadId: ext, customerExtId: `u_${ext}`, displayName: "Anh Đa Kênh", leadId }));
  if (owner) await as("system:test", (c) => c.query("update kmc.sales_conversations set owner_user_id = $2 where id = $1", [cv.id, owner]));
  let k = 0;
  for (const [body, hAgo] of msgs) await as("system:ads", (c) => ingestInbound(c, orgId, cv.id, { externalMsgId: `${ext}_${++k}`, body, platformAt: new Date(Date.now() - hAgo * H) }));
  return cv.id as string;
}
const viewer = (userId: string, allZalo: boolean, salesOnly = !allZalo) => ({ userId, allZalo, salesOnly });
const mockReply = (): (() => SalesReply) => () => ({
  reply: "Dạ em gửi anh báo giá cáp 2x1.5 1.500 m ngay trong hôm nay ạ.", slots: [], stage: "consulting",
  handover: { needed: false, reason: "" }, next_action: { text: "Gửi báo giá", in_hours: 4 }, summary: "Khách cần cáp 2x1.5", facts_used: [],
});

let lead: string, mId: string, zId: string;
beforeAll(async () => {
  orgId = await resetDb();
  ceoId = await makeUser(orgId, "ceo-mc@kavix.vn", "ceo");
  salesId = await makeUser(orgId, "sales-mc@kavix.vn", "sales");
  sales2Id = await makeUser(orgId, "sales2-mc@kavix.vn", "sales");
  process.env.AI_MODE = "mock";
  lead = await as("system:test", async (c) => (await c.query(
    "insert into kmc.leads (org_id, contact_name, contact_phone, source, lead_type, sales_owner) values ($1,'Anh Đa Kênh','0907000222','meta_messenger','contact',$2) returning id", [orgId, salesId])).rows[0].id as string);
  zId = await conv(lead, "zalo", salesId, [["Anh gửi số lượng qua Zalo: cáp 2x1.5 1500m", 5]]);
  mId = await conv(lead, "messenger", null, [["Chào shop, báo giá giúp anh", 6], ["Anh đã gửi số lượng bên Zalo rồi nhé", 1]]);
});
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("Khách nhiều kênh: một dòng, xem gộp, chuyển kênh", () => {
  it("hàng đợi: 1 dòng cho khách có 2 kênh (dòng ưu tiên nhất), nhãn kênh khác; số đếm theo khách", async () => {
    const q = await web(`user:${ceoId}`, (c) => salesQueue(c, viewer(ceoId, true), parseFilters({})));
    const mine = q.rows.filter((r) => r.lead_id === lead);
    expect(mine).toHaveLength(1);
    expect(mine[0].other_channels?.length).toBe(1);
    expect(q.counts.all).toBe(1);
    expect(q.counts.waiting).toBe(1);
    const k = await web(`user:${ceoId}`, (c) => salesKpis(c, viewer(ceoId, true), false));
    expect(k.waiting).toBe(1);
    // Lọc kênh Zalo: vẫn 1 dòng (chỉ hội thoại Zalo)
    const qz = await web(`user:${ceoId}`, (c) => salesQueue(c, viewer(ceoId, true), parseFilters({ ch: "zalo" })));
    expect(qz.rows.map((r) => r.id)).toEqual([zId]);
  });

  it("khung chat gộp: tin Messenger + Zalo nối tiếp theo thời gian, mỗi tin mang kênh; chế độ 1 kênh chỉ có kênh đang chọn", async () => {
    const d = await web(`user:${ceoId}`, (c) => conversationDetail(c, viewer(ceoId, true), mId, { merged: true }));
    expect(d!.merged).toBe(true);
    expect(d!.others.map((o) => o.id)).toEqual([zId]);
    expect(d!.msgs.map((m) => m.channel)).toEqual(["messenger", "zalo", "messenger"]);
    const one = await web(`user:${ceoId}`, (c) => conversationDetail(c, viewer(ceoId, true), mId, { merged: false }));
    expect(one!.merged).toBe(false);
    expect(one!.msgs).toHaveLength(2);
  });

  it("D41-18: Sales không giữ nick Zalo chỉ biết 'có Zalo', không có tin Zalo trong khung gộp", async () => {
    const d = await web(`user:${sales2Id}`, (c) => conversationDetail(c, viewer(sales2Id, false, false), mId, { merged: true }));
    expect(d!.others).toHaveLength(0);
    expect(d!.hiddenOthers).toEqual([{ channel: "zalo", owner_name: expect.any(String) }]);
    expect(d!.merged).toBe(false);
    expect(d!.msgs.every((m) => !m.channel || m.channel === "messenger")).toBe(true);
    expect(d!.msgs.some((m) => String(m.body).includes("qua Zalo"))).toBe(false);
    // Người giữ nick (Sales 1) xem gộp được
    const own = await web(`user:${salesId}`, (c) => conversationDetail(c, viewer(salesId, false), mId, { merged: true }));
    expect(own!.msgs.some((m) => String(m.body).includes("qua Zalo"))).toBe(true);
  });

  it("Sales AI soạn nháp Messenger: đọc thêm tin Zalo của cùng khách (đánh dấu kênh, là dữ liệu không tin cậy)", async () => {
    captured.length = 0;
    const r = await draftReply(orgId, mId, { mock: mockReply() });
    expect(r.status).toBe("pending_approval");
    const args = captured.at(-1) as { untrusted: { source: string; text: string }[]; data: Record<string, unknown> };
    const khac = args.untrusted.find((u) => u.source === "hoi_thoai_kenh_khac");
    expect(khac?.text).toMatch(/\[Zalo\] KHÁCH: Anh gửi số lượng qua Zalo/);
    expect(String(args.data.kenh_khac)).toMatch(/MỘT khách/);
    expect(args.untrusted.find((u) => u.source === "hoi_thoai_khach")?.text).not.toMatch(/qua Zalo: cáp/);
  });
});
