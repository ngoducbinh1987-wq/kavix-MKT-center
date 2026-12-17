/* Zalo cá nhân qua cầu nối tự host (kavix-zalo-bridge) — kiểm thử MÔ PHỎNG: bộ kết nối thật (zalocrm.ts) gọi một cầu nối giả trong bộ nhớ
   theo đúng API/khung sự kiện của cầu nối (repo kavix-zalo-bridge, KAVIX-BRIDGE.md). Chưa phải bài thử với nick Zalo thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { hmacHex } from "@/lib/util";
import { resetDb, makeUser } from "./helpers";
import { setTestZaloProvider, zaloProviderStatus, type ZaloProvider } from "@/v41/zalo/provider";
import { zalocrmProvider, verifyBridgeSignature, parseBridge } from "@/v41/zalo/zalocrm";
import { startLink, pollQrLink, checkPendingLinks, revoke } from "@/v41/zalo/accounts";
import { handleEvent, zaloTick } from "@/v41/zalo/sync";

let orgId: string, ceoId: string, s1: string, s2: string, s3: string;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_web" }, fn);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const KEY = "bridge-key-test-only", SECRET = "bridge-secret-test-only", BASE = "https://zalo-bridge.test";
const ceo = () => ({ userId: ceoId, role: "ceo" as const, orgId });

// ---------------------------------------------------------------- cầu nối giả (API /api/bridge/*)
type Link = { status: string; qr: string | null; zalo_uid: string | null; display_name: string | null };
const links: Record<string, Link> = {};
const phoneOwner: Record<string, string> = {};             // số → uid (Zalo tra số)
const files: Record<string, Buffer> = {};
const calls: { path: string; key: string | null }[] = [];
const loggedOut: string[] = [];
const history: Record<string, unknown[]> = {};            // tin cầu nối đã lưu trước khi KMC gán nick
let seq = 0;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(input));
  const key = new Headers(init?.headers).get("x-bridge-key");
  calls.push({ path: u.pathname, key });
  if (u.origin !== BASE) throw new Error("unexpected host " + u.origin);
  if (key !== KEY) return json({ error: "unauthorized" }, 401);
  const p = u.pathname;
  if (p === "/api/bridge/links" && init?.method === "POST") {
    const id = `br-${++seq}`;
    links[id] = { status: "waiting_scan", qr: "data:image/png;base64,QUJD", zalo_uid: null, display_name: null };
    return json({ account_id: id, ...links[id], expires_at: new Date(Date.now() + 100_000).toISOString(), reason: null }, 201);
  }
  let m = p.match(/^\/api\/bridge\/links\/([^/]+)$/);
  if (m) return json({ account_id: m[1], ...links[m[1]], expires_at: null, reason: null });
  m = p.match(/^\/api\/bridge\/accounts\/([^/]+)\/lookup-phone$/);
  if (m) { const phone = JSON.parse(String(init?.body)).phone; return json({ uid: phoneOwner[phone] ?? null }); }
  m = p.match(/^\/api\/bridge\/accounts\/([^/]+)\/logout$/);
  if (m) { loggedOut.push(m[1]); return json({ ok: true }); }
  m = p.match(/^\/api\/bridge\/files\/([^/]+)\/(\d+)$/);
  if (m) return files[m[1]] ? new Response(new Uint8Array(files[m[1]]), { headers: { "content-type": "application/pdf" } }) : json({ error: "nf" }, 404);
  m = p.match(/^\/api\/bridge\/accounts\/([^/]+)\/threads$/);
  if (m) return json({ threads: (history[m[1]] ?? []).length ? [{ id: "cust-old", is_group: false, last_message_at: new Date().toISOString() }] : [] });
  m = p.match(/^\/api\/bridge\/accounts\/([^/]+)\/threads\/([^/]+)\/messages$/);
  if (m) return json({ messages: history[m[1]] ?? [], next_before: null });
  if (p === "/api/bridge/accounts") return json({ accounts: Object.entries(links).filter(([, l]) => l.status === "connected").map(([id, l]) => ({ id, zalo_uid: l.zalo_uid, display_name: l.display_name, online: true })) });
  return json({ error: "not found" }, 404);
}) as typeof fetch;
const bridge: ZaloProvider = zalocrmProvider({ url: BASE, apiKey: KEY, webhookSecret: SECRET, fetch: fakeFetch });

let ev = 0;
function signed(event: string, data: Record<string, unknown>) {
  const raw = JSON.stringify({ id: `evt-${++ev}`, event, created_at: new Date().toISOString(), data });
  const ts = String(Math.floor(Date.now() / 1000));
  return { raw, headers: new Headers({ "x-bridge-timestamp": ts, "x-bridge-signature": "sha256=" + hmacHex(SECRET, `${ts}.${raw}`), "x-bridge-event-id": `evt-${ev}` }) };
}
async function deliver(event: string, data: Record<string, unknown>) {
  const { raw, headers } = signed(event, data);
  expect(bridge.verifyWebhook(raw, headers).ok).toBe(true);
  return withOrg({ orgId, actor: "webhook:zalo_zalocrm", role: "kmc_web" }, (c) => handleEvent(c, orgId, bridge, bridge.parseWebhook(raw), raw));
}
const msg = (acc: string, thread: string, dir: "in" | "out", o: { id: string; text?: string; pdf?: { mid: string; name: string } }) => ({
  message_id: o.pdf?.mid ?? `bm-${o.id}`, account_id: acc, own_uid: "own", thread_id: thread, is_group: false, direction: dir, msg_id: o.id,
  msg_type: o.pdf ? "share.file" : "webchat", content_type: o.pdf ? "file" : "text", text: o.text ?? null,
  sender_uid: dir === "in" ? thread : "own", sender_name: dir === "in" ? `Khách ${thread}` : "Sales", at: new Date().toISOString(),
  attachments: o.pdf ? [{ idx: 0, kind: "file", name: o.pdf.name, mime: "application/pdf", size: files[o.pdf.mid]?.length ?? null, sha256: null, status: "stored", url: `/api/bridge/files/${o.pdf.mid}/0` }] : [],
});

beforeAll(async () => {
  orgId = await resetDb();
  ceoId = await makeUser(orgId, "ceob@kavix.vn", "ceo");
  s1 = await makeUser(orgId, "sb1@kavix.vn", "sales");
  s2 = await makeUser(orgId, "sb2@kavix.vn", "sales");
  s3 = await makeUser(orgId, "sb3@kavix.vn", "sales");
  setTestZaloProvider(bridge);
});
afterAll(async () => { setTestZaloProvider(null); await closePool(); });

describe("Cấu hình, chữ ký, khung sự kiện cầu nối", () => {
  it("biến môi trường zalocrm", () => {
    expect(zaloProviderStatus({ ZALO_PROVIDER: "zalocrm" } as unknown as NodeJS.ProcessEnv).missing).toEqual(["ZALOCRM_URL", "ZALOCRM_API_KEY", "ZALOCRM_WEBHOOK_SECRET"]);
    expect(zaloProviderStatus({ ZALO_PROVIDER: "zalocrm", ZALOCRM_URL: "https://x", ZALOCRM_API_KEY: "k", ZALOCRM_WEBHOOK_SECRET: "s" } as unknown as NodeJS.ProcessEnv).configured).toBe(true);
  });
  it("chữ ký sai / quá 5 phút bị từ chối; sự kiện trạng thái đọc đúng", () => {
    const { raw, headers } = signed("account.status_changed", { account_id: "br-x", online: false, reason: "duplicate_login", at: "2026-12-16T03:00:00Z" });
    expect(verifyBridgeSignature(raw + " ", headers.get("x-bridge-timestamp"), headers.get("x-bridge-signature"), SECRET).ok).toBe(false);
    expect(verifyBridgeSignature(raw, headers.get("x-bridge-timestamp"), headers.get("x-bridge-signature"), SECRET, Date.now() + 301_000).ok).toBe(false);
    expect(parseBridge(raw)).toMatchObject({ kind: "status", accountId: "br-x", online: false, reason: "duplicate_login" });
    expect(parseBridge(JSON.stringify({ id: "e", event: "account.link_result", created_at: "", data: {} }))).toMatchObject({ kind: "ignored" });
  });
  it("tệp chỉ tải từ chính cầu nối, không gửi khóa ra host khác", async () => {
    expect(await err(bridge.fetchMedia("https://evil.example/x", 1000))).toContain("không thuộc cầu nối");
    expect(await err(bridge.fetchMedia("/api/bridge/files/../../etc/0", 1000))).toContain("không thuộc cầu nối");
    expect(calls.some((x) => !x.path.startsWith("/api/bridge/"))).toBe(false);
  });
});

describe("Kết nối bằng QR hiện trong KMC", () => {
  it("đúng nick: QR hiển thị → quét → tra số khớp → gán cho Sales", async () => {
    const r = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s1, phone: "0911 111 111", provider: bridge }));
    expect(r.qrViaApi).toBe(true);
    expect(r.qr).toBe("data:image/png;base64,QUJD");
    const first = await as(`user:${ceoId}`, (c) => pollQrLink(c, ceo(), r.id, bridge));
    expect(first).toMatchObject({ status: "pending", state: "waiting_scan" });
    expect(first.qr).toMatch(/^data:image\/png;base64,/);
    const sid = Object.keys(links).at(-1)!;
    Object.assign(links[sid], { status: "connected", qr: null, zalo_uid: "uid-s1", display_name: "Sales 1 Kavix" });
    phoneOwner["0911111111"] = "uid-s1";
    // cầu nối lấy bù ngay khi đăng nhập → sự kiện tới TRƯỚC khi KMC gán nick → bị bỏ qua
    const early = msg(sid, "cust-old", "in", { id: "old-1", text: "Hôm qua anh hỏi giá F120 ạ" });
    history[sid] = [early, msg(sid, "cust-old", "out", { id: "old-2", text: "Dạ em gửi anh báo giá" })];
    expect(await deliver("message.received", early)).toMatchObject({ stored: false });
    const done = await as("system:sales", (c) => checkPendingLinks(c, bridge));
    expect(done).toMatchObject({ linked: 1 });
    // KMC xếp lấy bù lịch sử → vòng định kỳ lấy lại đủ 2 tin cũ, không trùng
    const gap = await as("system:test", async (c) => (await c.query("select status, detail from kmc.zalo_gaps where account_id = $1", [r.id])).rows);
    expect(gap).toMatchObject([{ status: "pending_reconcile", detail: { kind: "initial_backfill" } }]);
    await as("system:sales", (c) => zaloTick(c, bridge));
    const n = await as("system:test", async (c) => (await c.query("select count(*)::int n from kmc.sales_messages where zalo_account_id = $1", [r.id])).rows[0].n);
    expect(n).toBe(2);
    expect((await as("system:test", async (c) => (await c.query("select status from kmc.zalo_gaps where account_id = $1", [r.id])).rows[0])).status).toBe("reconciled");
    const row = await as("system:test", async (c) => (await c.query("select * from kmc.zalo_accounts where id = $1", [r.id])).rows[0]);
    expect(row).toMatchObject({ status: "linked", provider: "zalocrm", provider_account_id: sid, zalo_uid: "uid-s1", verify_method: "provider_phone_lookup" });
  });

  it("quét nhầm nick: không gán, hủy phiên bên cầu nối, báo quản trị", async () => {
    const r = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s2, phone: "0922222222", provider: bridge }));
    const sid = Object.keys(links).at(-1)!;
    Object.assign(links[sid], { status: "connected", zalo_uid: "uid-someone-else", display_name: "Nick cá nhân" });
    phoneOwner["0922222222"] = "uid-s2";
    const x = await as(`user:${ceoId}`, (c) => pollQrLink(c, ceo(), r.id, bridge));
    expect(x.status).toBe("mismatch");
    expect(loggedOut).toContain(sid);
    const row = await as("system:test", async (c) => (await c.query("select status, provider_account_id from kmc.zalo_accounts where id = $1", [r.id])).rows[0]);
    expect(row).toEqual({ status: "mismatch", provider_account_id: null });
    // cầu nối tự phát hiện sai nick cũng đóng lượt như vậy
    const r2 = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s2, phone: "0922222222", provider: bridge }));
    Object.assign(links[Object.keys(links).at(-1)!], { status: "mismatch", zalo_uid: "uid-other" });
    expect((await as(`user:${ceoId}`, (c) => pollQrLink(c, ceo(), r2.id, bridge))).status).toBe("mismatch");
  });

  it("QR hết hạn / từ chối trên điện thoại → lượt kết nối hết hạn", async () => {
    const r = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0933333333", provider: bridge }));
    links[Object.keys(links).at(-1)!].status = "expired";
    expect((await as(`user:${ceoId}`, (c) => pollQrLink(c, ceo(), r.id, bridge))).status).toBe("expired");
    const r2 = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0933333333", provider: bridge }));
    links[Object.keys(links).at(-1)!].status = "declined";
    expect((await as(`user:${ceoId}`, (c) => pollQrLink(c, ceo(), r2.id, bridge))).status).toBe("expired");
    const row = await as("system:test", async (c) => (await c.query("select disconnect_reason from kmc.zalo_accounts where id = $1", [r2.id])).rows[0]);
    expect(row.disconnect_reason).toContain("từ chối");
  });

  it("cầu nối từ chối cấp QR → thông báo kèm lý do của cầu nối", async () => {
    const saved = { ...links };
    const orig = bridge.startQrLink!;
    bridge.startQrLink = async () => { throw new Error("Cầu nối Zalo 409: phone already linked"); };
    try {
      expect(await err(as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0944444444", provider: bridge }))))
        .toBe("Cầu nối Zalo không cấp được QR (409: phone already linked) — kiểm tra cầu nối trên VPS rồi thử lại");
    } finally { bridge.startQrLink = orig; Object.assign(links, saved); }
  });

  it("Sales không có quyền xem/tạo QR", async () => {
    const r = await as(`user:${ceoId}`, (c) => startLink(c, ceo(), { userId: s3, phone: "0933333333", provider: bridge }));
    expect(await err(as(`user:${s1}`, (c) => pollQrLink(c, { userId: s1, role: "sales", orgId }, r.id, bridge)))).toContain("quản trị");
  });
});

describe("Đồng bộ tin qua cầu nối", () => {
  it("tin khách vào + Sales gửi PDF từ điện thoại → đúng chiều, tệp tải qua cầu nối và lưu", async () => {
    const acc = Object.keys(links)[0];
    files["bm-pdf1"] = Buffer.from("%PDF-1.4\n% Báo giá V1\n%%EOF");
    const a = await deliver("message.received", msg(acc, "cust-9", "in", { id: "z1", text: "Anh cần báo giá cáp F120 2x1.5, 500 m" }));
    expect(a).toMatchObject({ duplicate: false, stored: true });
    const b = await deliver("message.sent", msg(acc, "cust-9", "out", { id: "z2", pdf: { mid: "bm-pdf1", name: "BG-KAV-0001_V1.pdf" } }));
    expect(b).toMatchObject({ stored: true });
    const rows = await as("system:test", async (c) => (await c.query(
      `select m.direction, m.author_kind, f.file_name, f.fetch_status, f.size_bytes from kmc.sales_messages m
         left join kmc.sales_message_files f on f.message_id = m.id
        where m.conversation_id = (select id from kmc.sales_conversations where external_thread_id = (select id::text from kmc.zalo_accounts where provider_account_id = $1) || ':cust-9')
        order by m.created_at`, [acc])).rows);
    expect(rows.map((r) => r.direction)).toEqual(["in", "out"]);
    expect(rows[1]).toMatchObject({ file_name: "BG-KAV-0001_V1.pdf", fetch_status: "stored", size_bytes: files["bm-pdf1"].length });
    expect(calls.filter((x) => x.path.startsWith("/api/bridge/files/")).every((x) => x.key === KEY)).toBe(true);
    // gửi lại cùng sự kiện → chống trùng
    expect(await deliver("message.sent", msg(acc, "cust-9", "out", { id: "z2", pdf: { mid: "bm-pdf1", name: "BG-KAV-0001_V1.pdf" } }))).toMatchObject({ stored: false });
  });

  it("mất kết nối → mở khoảng gián đoạn; thu hồi → hủy phiên trên cầu nối, tin mới bị bỏ qua", async () => {
    const acc = Object.keys(links)[0];
    await deliver("account.status_changed", { account_id: acc, online: false, reason: "duplicate_login", at: new Date().toISOString() });
    const gap = await as("system:test", async (c) => (await c.query("select g.status, a.status acc from kmc.zalo_gaps g join kmc.zalo_accounts a on a.id = g.account_id where a.provider_account_id = $1 and g.status = 'open'", [acc])).rows[0]);
    expect(gap).toEqual({ status: "open", acc: "disconnected" });
    const id = await as("system:test", async (c) => (await c.query("select id from kmc.zalo_accounts where provider_account_id = $1", [acc])).rows[0].id);
    await as(`user:${ceoId}`, (c) => revoke(c, ceo(), id, "Nghỉ việc", bridge));
    expect(loggedOut).toContain(acc);
    const after = await deliver("message.received", msg(acc, "cust-9", "in", { id: "z3", text: "Alo em" }));
    expect(after).toMatchObject({ stored: false });
  });
});
