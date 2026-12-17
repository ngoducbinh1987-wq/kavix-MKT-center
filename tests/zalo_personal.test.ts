/* Zalo cá nhân cho Sales — kiểm thử bằng DỮ LIỆU MÔ PHỎNG (Postgres thật, nhà cung cấp giả theo đúng khung tài liệu ZaChat).
   Chưa phải bài thử thật: bài thử gửi từ điện thoại cần tài khoản ZaChat + 2 nick công việc. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { hmacHex, sha256 } from "@/lib/util";
import { resetDb, makeUser } from "./helpers";
import { setTestZaloProvider, zaloProviderStatus, type ZaloProvider, type ZaloMessage } from "@/v41/zalo/provider";
import { parseZachat, verifyZachatSignature, zachatProvider } from "@/v41/zalo/zachat";
import { startLink, checkPendingLinks, revoke, handoverAccount, manualVerify } from "@/v41/zalo/accounts";
import { handleEvent, zaloTick } from "@/v41/zalo/sync";
import { assertConvAccess, setConversationLead, registerQuotePdf, setWorkScope, createLeadFromConv } from "@/v41/zalo/access";
import { zaloManagerBoard, quoteLabel, convsForLead } from "@/v41/zalo/view";
import { ceoChatScreen } from "@/v41/zalo/ceo_chat";
import { extractFromText } from "@/v41/zalo/analysis";
import { checkPricingRoute } from "@/v41/inbox";
import { createManualQuote, approveQuote } from "@/v41/quotes";

let orgId: string, ceoId: string, s1: string, s2: string, s3: string, s4: string;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_web" }, fn);
const sys = <T,>(fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor: "webhook:zalo_zachat", role: "kmc_web" }, fn);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const SECRET = "whsec_test_only";
const ceo = () => ({ userId: ceoId, role: "ceo" as const, orgId });

// ---------------------------------------------------------------- nhà cung cấp giả (khung dữ liệu theo tài liệu ZaChat)
const accounts: { id: string; zalo_id: string; name: string; is_online: boolean }[] = [];
const phoneBook: Record<string, string> = {};            // số → uid Zalo
const history: Record<string, ZaloMessage[]> = {};       // "<acc>:<thread>" → tin (cho lấy bù)
const media: Record<string, Buffer> = {};
const real = zachatProvider({ apiKey: "k", webhookSecret: SECRET });
const mock: ZaloProvider = {
  name: "zachat", qrLinkViaApi: false,
  verifyWebhook: real.verifyWebhook, parseWebhook: real.parseWebhook,
  listAccounts: async () => accounts.map((a) => ({ id: a.id, zaloUid: a.zalo_id, name: a.name, online: a.is_online })),
  lookupPhone: async (_acc, phone) => phoneBook[phone] ?? null,
  listThreads: async (acc) => ({ threads: Object.keys(history).filter((k) => k.startsWith(`${acc}:`)).map((k) => ({ id: k.split(":")[1], isGroup: false, lastMessageAt: history[k].at(-1)?.at ?? null })), nextCursor: null, syncCursor: "sc1" }),
  listMessages: async (acc, th) => ({ messages: history[`${acc}:${th}`] ?? [], nextBefore: null }),
  fetchMedia: async (url) => (media[url] ? { bytes: media[url], mimeType: "application/pdf" } : Promise.reject(new Error("404"))),
};

let ev = 0, mid = 0;
const T0 = Date.now();
function msgPayload(acc: string, thread: string, dir: "in" | "out", o: { text?: string; pdf?: { url: string; name: string }; photo?: string; group?: boolean; at?: number; id?: string } = {}) {
  const data = {
    id: o.id ?? `m${++mid}`, account_id: acc, channel: "zalo_personal", thread_id: thread, is_group: !!o.group, direction: dir,
    sender: dir === "in" ? { zalo_id: thread, name: `Khách ${thread}` } : { zalo_id: "me", name: "Bạn" }, user_id: null, source: null,
    type: o.pdf ? "file" : o.photo ? "photo" : "text", text: o.text ?? null,
    media: o.pdf ? { url: o.pdf.url, file_name: o.pdf.name, mime_type: "application/pdf", file_size: null } : o.photo ? { url: o.photo, file_name: null, mime_type: "image/jpeg" } : null,
    is_recalled: false, timestamp: o.at ?? T0 + mid * 1000,
  };
  return { id: `ev${++ev}`, event: dir === "in" ? "message.received" : "message.sent", created_at: data.timestamp, account_id: acc, channel: "zalo_personal", data };
}
async function deliver(payload: unknown) {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const h = new Headers({ "x-zachat-timestamp": ts, "x-zachat-signature": "sha256=" + hmacHex(SECRET, `${ts}.${raw}`) });
  expect(mock.verifyWebhook(raw, h).ok).toBe(true);
  return sys((c) => handleEvent(c, orgId, mock, mock.parseWebhook(raw), raw));
}
const pdf = (tag: string) => Buffer.from(`%PDF-1.4\n% Báo giá ${tag}\n%%EOF`);

async function link(userId: string, phone: string, acc: string, uid: string) {
  await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId, phone, provider: mock }));
  accounts.push({ id: acc, zalo_id: uid, name: `Nick ${phone}`, is_online: true });
  phoneBook[phone.replace(/\s/g, "")] = uid;
  return as("system:sales", (c) => checkPendingLinks(c, mock));
}
const zaloAcc = (acc: string) => as("system:test", async (c) => (await c.query("select * from kmc.zalo_accounts where provider_account_id = $1 order by created_at desc limit 1", [acc])).rows[0]);

beforeAll(async () => {
  orgId = await resetDb();
  ceoId = await makeUser(orgId, "ceoz@kavix.vn", "ceo");
  s1 = await makeUser(orgId, "sales1@kavix.vn", "sales");
  s2 = await makeUser(orgId, "sales2@kavix.vn", "sales");
  s3 = await makeUser(orgId, "sales3@kavix.vn", "sales");
  s4 = await makeUser(orgId, "sales4@kavix.vn", "sales");
  setTestZaloProvider(mock);
});
afterAll(async () => { setTestZaloProvider(null); await closePool(); });

describe("Cấu hình & chữ ký webhook ZaChat", () => {
  it("thiếu cấu hình → 'Chưa cấu hình nhà cung cấp' (liệt kê biến thiếu)", () => {
    expect(zaloProviderStatus({} as NodeJS.ProcessEnv)).toMatchObject({ configured: false });
    expect(zaloProviderStatus({ ZALO_PROVIDER: "zachat", ZACHAT_API_KEY: "x" } as unknown as NodeJS.ProcessEnv).missing).toEqual(["ZACHAT_WEBHOOK_SECRET"]);
  });
  it("chữ ký sai / quá 5 phút → từ chối; đúng → nhận; kênh OA bị bỏ qua", () => {
    const raw = '{"id":"e","event":"message.received","created_at":1,"account_id":"a","channel":"zalo_personal","data":{}}';
    const ts = String(Math.floor(Date.now() / 1000));
    expect(verifyZachatSignature(raw, ts, "sha256=" + hmacHex(SECRET, `${ts}.${raw}`), SECRET).ok).toBe(true);
    expect(verifyZachatSignature(raw, ts, "sha256=" + hmacHex("khac", `${ts}.${raw}`), SECRET).ok).toBe(false);
    expect(verifyZachatSignature(raw, String(Number(ts) - 600), "sha256=" + hmacHex(SECRET, `${Number(ts) - 600}.${raw}`), SECRET).ok).toBe(false);
    expect(parseZachat(raw.replace("zalo_personal", "zalo_oa")).kind).toBe("ignored");
  });
});

describe("Kết nối, xác minh, quét nhầm, hết hạn", () => {
  it("xác minh bằng tra số trên chính nick vừa liên kết → gán cho Sales", async () => {
    expect(await link(s1, "0901 000 001", "accA", "uidA")).toMatchObject({ linked: 1 });
    const a = await zaloAcc("accA");
    expect(a).toMatchObject({ status: "linked", user_id: s1, zalo_uid: "uidA", verify_method: "provider_phone_lookup", phone: "0901000001" });
    expect(await err(as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s1, phone: "0901000009", provider: mock })))).toMatch(/đã có nick/);
    expect(await err(as(`user:${s1}`, (c) => startLink(c, { userId: s1, role: "sales", orgId }, { userId: s1, phone: "0901000009", provider: mock })))).toMatch(/quản trị/);
    expect(await err(as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0901000009", provider: null })))).toMatch(/Chưa cấu hình nhà cung cấp/);
  });
  it("quét nhầm nick → mismatch, không gán, không lưu tin của nick đó", async () => {
    await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0901000003", provider: mock }));
    phoneBook["0901000003"] = "uidDung";
    accounts.push({ id: "accSai", zalo_id: "uidSai", name: "Nick cá nhân", is_online: true });
    expect(await as("system:sales", (c) => checkPendingLinks(c, mock))).toMatchObject({ mismatch: 1, linked: 0 });
    expect((await zaloAcc("accSai")).status).toBe("mismatch");
    const r = await deliver(msgPayload("accSai", "kx", "in", { text: "tin riêng tư" }));
    expect(r).toMatchObject({ stored: false });
    expect(await as("system:test", async (c) => (await c.query("select count(*)::int n from kmc.sales_messages where body = 'tin riêng tư'")).rows[0].n)).toBe(0);
    accounts.splice(accounts.findIndex((a) => a.id === "accSai"), 1);
  });
  it("QR không quét trong hạn → expired; quản trị viên xác minh thủ công được ghi rõ", async () => {
    const l = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0901000004", provider: mock }));
    await as("system:test", (c) => c.query("update kmc.zalo_accounts set link_expires_at = now() - interval '1 minute' where id = $1", [l.id]));
    await as("system:sales", (c) => zaloTick(c, mock));
    expect((await as("system:test", (c) => c.query("select status from kmc.zalo_accounts where id = $1", [l.id]))).rows[0].status).toBe("expired");
    const l2 = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0901000004", provider: mock }));
    accounts.push({ id: "accC", zalo_id: "uidC", name: "Nick C", is_online: true });   // nhà cung cấp không tra được số này
    expect(await err(as("system:sales", (c) => c.query("update kmc.zalo_accounts set status = 'linked', provider_account_id = 'accC', zalo_uid = 'uidC', verify_method = 'manual_admin', linked_at = now() where id = $1", [l2.id])))).toMatch(/ADMIN_ONLY/);
    await as(`user:${ceoId}`, (c) => manualVerify(c, ceo(), l2.id, "accC", mock));
    expect(await zaloAcc("accC")).toMatchObject({ status: "linked", verify_method: "manual_admin", verified_by: `user:${ceoId}` });
  });
});

describe("Bài thử chính (mô phỏng): Sales gửi tin + PDF V1 từ điện thoại → khách trả lời → mở KMC", () => {
  let convId: string, leadId: string, q1: string, q2: string;
  it("KMC hiện đúng hai chiều, đúng sales, đúng khách, đúng tệp; PDF V1 khớp bản đã duyệt → báo giá 'Đã gửi' → 'Khách đã phản hồi'", async () => {
    // Chuẩn bị: cuộc chat có sẵn, Sales tạo cơ hội + báo giá V1 được CEO duyệt, lưu PDF bản duyệt.
    const first = await deliver(msgPayload("accA", "kh1", "in", { text: "Chào em, anh cần cáp chống cháy F120 2x1.5 khoảng 500m, sđt 0912 345 678, giao 20/12" }));
    convId = (first as { conversationId: string }).conversationId;
    leadId = await as(`user:${s1}`, (c) => createLeadFromConv(c, { userId: s1, role: "sales", orgId }, convId, "Cáp F120 công trình A"));
    expect(await as(`user:${s1}`, (c) => checkPricingRoute(c, convId))).toBe("policy");
    const mq = await as(`user:${s1}`, (c) => createManualQuote(c, { userId: s1, role: "sales", orgId }, convId, [{ sku: "F120-2x1.5", qty: 500, unit: "m", unit_price: 20000 }], "2099-12-31", ""));
    q1 = mq.quoteId;
    const ap = await as(`user:${ceoId}`, (c) => approveQuote(c, ceo(), q1));
    expect(ap).toMatchObject({ messageId: null, queued: false });   // Zalo: KMC không gửi
    const ref1 = (await as("system:test", (c) => c.query("select quote_ref from kmc.quotes where id = $1", [q1]))).rows[0].quote_ref;
    expect(await err(as("system:sales", (c) => registerQuotePdf(c, { userId: s1, role: "sales", orgId }, q1, `${ref1}.pdf`, pdf("V1"))))).toMatch(/HUMAN_ONLY/);
    await as(`user:${s1}`, (c) => registerQuotePdf(c, { userId: s1, role: "sales", orgId }, q1, `${ref1}.pdf`, pdf("V1")));

    // Sales đóng KMC, gửi từ điện thoại: 1 tin + PDF V1; khách trả lời.
    media["https://cdn.test/v1"] = pdf("V1");
    await deliver(msgPayload("accA", "kh1", "out", { text: "Em gửi anh báo giá ạ" }));
    await deliver(msgPayload("accA", "kh1", "out", { pdf: { url: "https://cdn.test/v1", name: `${ref1}.pdf` } }));
    await deliver(msgPayload("accA", "kh1", "in", { text: "Ok em, để anh xem, giá hơi cao" }));

    const msgs = (await as("system:test", (c) => c.query("select direction, author_kind, author_ref, body, zalo_account_id, lead_id from kmc.sales_messages where conversation_id = $1 order by platform_at", [convId]))).rows;
    expect(msgs.map((m) => m.direction)).toEqual(["in", "out", "out", "in"]);
    expect(msgs.filter((m) => m.direction === "out").every((m) => m.author_ref === `user:${s1}`)).toBe(true);
    const cv = (await as("system:test", (c) => c.query("select * from kmc.sales_conversations where id = $1", [convId]))).rows[0];
    expect(cv).toMatchObject({ channel: "zalo", mode: "human", owner_user_id: s1, customer_ext_id: "kh1", display_name: "Khách kh1", lead_id: leadId });
    const f = (await as("system:test", (c) => c.query("select * from kmc.sales_message_files where quote_id = $1", [q1]))).rows[0];
    expect(f).toMatchObject({ kind: "pdf", fetch_status: "stored", version_check: "verified", sha256: sha256(pdf("V1")), source_url: null });
    const q = (await as("system:test", (c) => c.query("select status, customer_responded_at from kmc.quotes where id = $1", [q1]))).rows[0];
    expect(q.status).toBe("sent");
    expect(quoteLabel(q)).toBe("Khách đã phản hồi");
    // Phân tích phần mới, dẫn về tin gốc; thiếu → không bịa.
    expect(cv.profile.so_luong).toMatchObject({ v: "500m", s: "confirmed" });
    expect(cv.profile.so_luong.src).toBeTruthy();
    expect(cv.profile.thoi_diem_lay_hang.v).toBe("20/12");
    expect(cv.insights.vuong_mac[0]).toMatchObject({ text: "giá hơi cao" });
  });
  it("gửi V2: tệp khớp V2 (không nhầm V1); chỉ trùng tên → 'Chưa xác minh phiên bản'; trùng mã nhưng khác nội dung → KHÁC bản duyệt", async () => {
    const mq = await as(`user:${s1}`, (c) => createManualQuote(c, { userId: s1, role: "sales", orgId }, convId, [{ sku: "F120-2x1.5", qty: 500, unit: "m", unit_price: 19500 }], "2099-12-31", "V2"));
    q2 = mq.quoteId;
    await as(`user:${ceoId}`, (c) => approveQuote(c, ceo(), q2));
    const ref2 = (await as("system:test", (c) => c.query("select quote_ref from kmc.quotes where id = $1", [q2]))).rows[0].quote_ref;
    await as(`user:${s1}`, (c) => registerQuotePdf(c, { userId: s1, role: "sales", orgId }, q2, `${ref2}.pdf`, pdf("V2")));
    media["https://cdn.test/v2"] = pdf("V2");
    media["https://cdn.test/v2sua"] = pdf("V2 sales tự sửa");
    await deliver(msgPayload("accA", "kh1", "out", { pdf: { url: "https://cdn.test/v2", name: "bao-gia-moi.pdf" } }));
    await deliver(msgPayload("accA", "kh1", "out", { pdf: { url: "https://cdn.test/v2sua", name: `${ref2}.pdf` } }));
    await deliver(msgPayload("accA", "kh1", "out", { pdf: { url: "https://cdn.test/het-han", name: `${ref2} (1).pdf` } }));
    const files = (await as("system:test", (c) => c.query(
      "select f.version_check, f.quote_id, f.fetch_status from kmc.sales_message_files f join kmc.sales_messages m on m.id = f.message_id where m.conversation_id = $1 order by m.platform_at", [convId]))).rows;
    expect(files.slice(1).map((x) => [x.version_check, x.quote_id])).toEqual([["verified", q2], ["mismatch", q2], ["name_only", q2]]);
    expect(files[3].fetch_status).toBe("pending");   // link lỗi → thử lại ở vòng sau, chưa xác minh
    expect((await as("system:test", (c) => c.query("select status from kmc.quotes where id = $1", [q2]))).rows[0].status).toBe("sent");
  });
  it("gửi lại sự kiện (giao trùng) → không ghi hai lần", async () => {
    const p = msgPayload("accA", "kh1", "in", { text: "tin trùng" });
    await deliver(p);
    expect(await deliver(p)).toMatchObject({ duplicate: true });
    expect(await deliver({ ...p, id: "ev-khac" })).toMatchObject({ stored: false, reason: "trùng" });   // cùng mã tin, khác mã sự kiện
    expect((await as("system:test", (c) => c.query("select count(*)::int n from kmc.sales_messages where body = 'tin trùng'"))).rows[0].n).toBe(1);
  });
  it("KMC không gửi tin Zalo (DB chặn); Sales tự gõ giá không khớp báo giá → cảnh báo sau khi nhận tin", async () => {
    expect(await err(as(`user:${ceoId}`, (c) => c.query(
      "insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, body, status) values ($1,$2,'out','human','x','queued')", [orgId, convId])))).toMatch(/ZALO_SYNC_ONLY/);
    await deliver(msgPayload("accA", "kh1", "out", { text: "Bên em để anh 18.000 đ/m nhé" }));
    const ins = (await as("system:test", (c) => c.query("select insights from kmc.sales_conversations where id = $1", [convId]))).rows[0].insights;
    expect(ins.canh_bao_gia).toHaveLength(1);
  });
});

describe("Hai sales cùng một khách, nhiều công trình, phạm vi, phân quyền", () => {
  it("giữ riêng từng cuộc chat, liên kết về cùng cơ hội; Sales khác không xem được", async () => {
    await link(s2, "0901000002", "accB", "uidB");
    const a = (await deliver(msgPayload("accA", "khX", "in", { text: "Em ơi anh hỏi cáp báo cháy" }))) as { conversationId: string };
    const b = (await deliver(msgPayload("accB", "khX", "in", { text: "Chào em, anh hỏi cáp báo cháy" }))) as { conversationId: string };
    expect(a.conversationId).not.toBe(b.conversationId);
    const lead = await as(`user:${s1}`, (c) => createLeadFromConv(c, { userId: s1, role: "sales", orgId }, a.conversationId, "Công trình B"));
    await as(`user:${s2}`, (c) => setConversationLead(c, { userId: s2, role: "sales", orgId }, b.conversationId, lead));
    const rows = (await as("system:test", (c) => c.query("select owner_user_id from kmc.sales_conversations where lead_id = $1 order by owner_user_id", [lead]))).rows;
    expect(rows).toHaveLength(2);
    expect(await err(as(`user:${s2}`, (c) => assertConvAccess(c, { userId: s2, role: "sales", orgId }, a.conversationId)))).toMatch(/Không có quyền/);
    await as(`user:${ceoId}`, (c) => assertConvAccess(c, ceo(), a.conversationId));
    const board = await as(`user:${s2}`, (c) => zaloManagerBoard(c, { userId: s2, role: "sales", orgId }));
    expect(board.waiting.every((w: { owner_user_id: string }) => w.owner_user_id === s2)).toBe(true);
  });
  it("CEO và Quản trị xem chat Zalo của mọi nhân viên; trưởng phòng chỉ xem nick của mình (CEO 17/12)", async () => {
    const lead = await makeUser(orgId, "truongphong@kavix.vn", "sales", { salesLead: true });
    const adm = await makeUser(orgId, "quantri@kavix.vn", "admin");
    const conv = (await as("system:test", (c) => c.query("select id, lead_id from kmc.sales_conversations where channel = 'zalo' and owner_user_id = $1 and lead_id is not null limit 1", [s1]))).rows[0];
    for (const [id, role] of [[lead, "sales"]] as const) {
      const v = { userId: id, role, orgId };
      expect(await err(as(`user:${id}`, (c) => assertConvAccess(c, v, conv.id)))).toMatch(/Không có quyền/);
      expect(await err(as(`user:${id}`, (c) => ceoChatScreen(c, v, {})))).toMatch(/Chỉ CEO hoặc Quản trị/);
      expect(await as(`user:${id}`, (c) => convsForLead(c, v, conv.lead_id))).toHaveLength(0);
      const b = await as(`user:${id}`, (c) => zaloManagerBoard(c, v));
      expect(b.mgr).toBe(false);
      expect(b.waiting).toHaveLength(0);
    }
    // Quản trị (CEO duyệt 17/12): xem được như CEO.
    const av = { userId: adm, role: "admin" as const, orgId };
    await as(`user:${adm}`, (c) => assertConvAccess(c, av, conv.id));
    expect((await as(`user:${adm}`, (c) => ceoChatScreen(c, av, { convId: conv.id }))).msgs.length).toBeGreaterThan(0);
    expect(await as(`user:${adm}`, (c) => convsForLead(c, av, conv.lead_id))).not.toHaveLength(0);
    // CEO: thấy nick → cuộc chat → tin nhắn; mở cuộc chat ghi nhật ký một lần trong 10 phút.
    const acc = (await as("system:test", (c) => c.query("select zalo_account_id from kmc.sales_conversations where id = $1", [conv.id]))).rows[0].zalo_account_id;
    const scr = await as(`user:${ceoId}`, (c) => ceoChatScreen(c, ceo(), { accountId: acc, convId: conv.id }));
    expect(scr.accounts.some((a: { id: string }) => a.id === acc)).toBe(true);
    expect(scr.convs.some((x: { id: string }) => x.id === conv.id)).toBe(true);
    expect(scr.msgs.length).toBeGreaterThan(0);
    await as(`user:${ceoId}`, (c) => ceoChatScreen(c, ceo(), { accountId: acc, convId: conv.id }));
    const logs = (await as("system:test", (c) => c.query("select count(*)::int n from kmc.audit_logs where action = 'zalo.ceo_view' and target_id = $1", [conv.id]))).rows[0].n;
    expect(logs).toBe(2); // 1 lượt Quản trị + 1 lượt CEO (lượt CEO thứ hai trong 10 phút không ghi thêm)
    // Mã lạ trong đường dẫn bị bỏ qua, không lỗi.
    expect((await as(`user:${ceoId}`, (c) => ceoChatScreen(c, ceo(), { accountId: "x'; drop", convId: "nope" }))).conv).toBeNull();
  });
  it("nhóm chat ngoài phạm vi; Sales loại cuộc chat không phải công việc → ngừng lưu tin mới", async () => {
    expect(await deliver(msgPayload("accA", "grp1", "in", { text: "nhóm", group: true }))).toMatchObject({ stored: false, reason: "nhóm chat ngoài phạm vi" });
    const r = (await deliver(msgPayload("accA", "canhan", "in", { text: "tối nay ăn gì" }))) as { conversationId: string };
    await as(`user:${s1}`, (c) => setWorkScope(c, { userId: s1, role: "sales", orgId }, r.conversationId, "excluded"));
    expect(await deliver(msgPayload("accA", "canhan", "in", { text: "riêng tư 2" }))).toMatchObject({ stored: false });
  });
});

describe("Gián đoạn, lấy bù, thu hồi, bàn giao", () => {
  it("mất kết nối khi có tin mới → không kết luận Sales chậm; nối lại → chỉ 'đã lấy bù' sau khi đối soát thành công", async () => {
    const t = T0 + 500_000;
    await deliver({ id: `ev${++ev}`, event: "account.status_changed", created_at: t, account_id: "accB", channel: "zalo_personal", data: { account_id: "accB", is_online: false, reason: "kicked" } });
    expect((await zaloAcc("accB")).status).toBe("disconnected");
    // Tin khách gửi trong lúc mất kết nối: nhà cung cấp chưa đẩy về, chỉ có khi lấy bù.
    const lost: ZaloMessage = { id: "lost1", accountId: "accB", threadId: "khY", isGroup: false, direction: "in", senderUid: "khY", senderName: "Khách Y", type: "text", text: "Anh cần 300 mét cáp tín hiệu chống cháy", media: null, at: new Date(t + 60_000), recalled: false };
    history["accB:khY"] = [lost];
    await deliver(msgPayload("accB", "khZ", "in", { text: "alo em", at: t + 30_000 }));   // tin đến trong lúc gián đoạn (giao muộn)
    const w = (await as(`user:${ceoId}`, (c) => zaloManagerBoard(c, ceo()))).waiting.find((x: { display_name: string }) => x.display_name === "Khách khZ");
    expect(w?.data_gap).toBe(true);
    await deliver({ id: `ev${++ev}`, event: "account.status_changed", created_at: t + 120_000, account_id: "accB", channel: "zalo_personal", data: { account_id: "accB", is_online: true, reason: null } });
    let g = (await as("system:test", (c) => c.query("select status from kmc.zalo_gaps where account_id = (select id from kmc.zalo_accounts where provider_account_id = 'accB')"))).rows[0];
    expect(g.status).toBe("pending_reconcile");
    const failing = { ...mock, listThreads: async () => { throw new Error("ZaChat 503"); } };
    await as("system:sales", (c) => zaloTick(c, failing));
    g = (await as("system:test", (c) => c.query("select status, detail from kmc.zalo_gaps where account_id = (select id from kmc.zalo_accounts where provider_account_id = 'accB')"))).rows[0];
    expect(g.status).toBe("pending_reconcile");   // lỗi → KHÔNG đánh dấu đã lấy bù
    await as("system:sales", (c) => zaloTick(c, mock));
    g = (await as("system:test", (c) => c.query("select status, detail from kmc.zalo_gaps where account_id = (select id from kmc.zalo_accounts where provider_account_id = 'accB')"))).rows[0];
    expect(g).toMatchObject({ status: "reconciled" });
    expect(g.detail.stored).toBe(1);
    expect((await as("system:test", (c) => c.query("select count(*)::int n from kmc.sales_messages where external_msg_id = 'lost1'"))).rows[0].n).toBe(1);
  });
  it("bàn giao nick: ghi nhật ký, hội thoại đang mở chuyển người phụ trách", async () => {
    const id = (await zaloAcc("accB")).id;
    expect(await err(as(`user:${s1}`, (c) => c.query("update kmc.zalo_accounts set user_id = $2 where id = $1", [id, s1])))).toMatch(/HANDOVER_ADMIN_ONLY/);
    expect(await err(as(`user:${ceoId}`, (c) => handoverAccount(c, ceo(), id, s3, "đổi tuyến")))).toMatch(/đã có nick/);
    await as(`user:${ceoId}`, (c) => handoverAccount(c, ceo(), id, s4, "đổi tuyến"));
    const log = (await as("system:test", (c) => c.query("select action from kmc.audit_logs where target_id = $1 order by id", [id]))).rows.map((r) => r.action);
    expect(log).toEqual(expect.arrayContaining(["zalo_account.link_start", "zalo_account.linked", "zalo_account.disconnected", "zalo_account.handover"]));
    expect((await as("system:test", (c) => c.query("select distinct owner_user_id from kmc.sales_conversations where zalo_account_id = $1", [id]))).rows.map((r) => r.owner_user_id)).toEqual([s4]);
  });
  it("thu hồi → KMC dừng nhận dữ liệu mới, lịch sử giữ nguyên, không mở lại được", async () => {
    const id = (await zaloAcc("accB")).id;
    const before = (await as("system:test", (c) => c.query("select count(*)::int n from kmc.sales_messages where zalo_account_id = $1", [id]))).rows[0].n;
    await as(`user:${ceoId}`, (c) => revoke(c, ceo(), id, "nghỉ việc"));
    expect(await deliver(msgPayload("accB", "khY", "in", { text: "sau thu hồi" }))).toMatchObject({ stored: false, reason: "nick revoked" });
    expect((await as("system:test", (c) => c.query("select count(*)::int n from kmc.sales_messages where zalo_account_id = $1", [id]))).rows[0].n).toBe(before);
    expect(await err(as(`user:${ceoId}`, (c) => c.query("update kmc.zalo_accounts set status = 'linked' where id = $1", [id])))).toMatch(/REVOKED_FINAL/);
    expect(await err(as(`user:${ceoId}`, (c) => c.query("delete from kmc.zalo_accounts where id = $1", [id])))).toMatch(/NO_DELETE|permission denied/);
  });
});

describe("Phân tích thuần", () => {
  it("chỉ ghi điều có chữ trong tin; mốc tương đối là suy luận", () => {
    const r = extractFromText("Bên anh cần 2 cuộn cáp báo cháy 2x1.0, giao tuần sau, đang chờ chủ đầu tư duyệt", "m1", "in");
    expect(r.slots.map((s) => [s.slot, s.value, s.status])).toEqual([["san_pham", "cáp báo cháy", "confirmed"], ["quy_cach", "2x1.0", "confirmed"], ["so_luong", "2 cuộn", "confirmed"], ["thoi_diem_lay_hang", "tuần sau", "inferred"]]);
    expect(r.obstacles).toEqual(["chờ chủ đầu tư"]);
    expect(extractFromText("Dạ vâng", "m2", "in")).toEqual({ slots: [], obstacles: [] });
  });
});
