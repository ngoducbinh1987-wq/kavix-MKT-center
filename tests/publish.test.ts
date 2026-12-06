import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, fakeServer, type FakeServer } from "./helpers";
import { addVersion, createContentItem, latestVersion, runContentQa } from "@/core/content";
import { a01Publish, liveGate } from "@/core/publish";
import { createWorkflowRun } from "@/core/workflows";
import { decideApproval, requestApproval } from "@/core/approvals";
import { dispatchOutbox } from "@/core/outbox";
import { setKillSwitch } from "@/core/control";

/** CEO 07/12/2026: "A01 được quyền duyệt và đăng bài". */
let org: string, ceo: string, wp: FakeServer;
interface P { id: number; slug: string; status: string; author: number; title: string; content: string }
let posts: P[] = [];
let nextId = 100;
const ENV = ["WP_ALLOW_PRODUCTION", "WP_PRODUCTION_URL", "WP_PRODUCTION_USER", "WP_PRODUCTION_APP_PASSWORD", "WP_DRAFTS_ON_PRODUCTION"];

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  wp = await fakeServer((req, body, res) => {
    const u = new URL(req.url!, "http://x");
    const json = (s: number, o: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const link = (p: P) => `https://kavix.vn/${p.slug}/`;
    if (u.pathname === "/wp-json/wp/v2/users/me") return json(200, { id: 8 });
    if (req.method === "GET") return json(200, posts.filter((p) => p.slug === u.searchParams.get("slug")).map((p) => ({ id: p.id, link: link(p), status: p.status, author: p.author })));
    const b = JSON.parse(body);
    const id = Number(u.pathname.split("/").pop());
    if (id) { const p = posts.find((x) => x.id === id)!; Object.assign(p, b); return json(200, { id, link: link(p), status: p.status }); }
    const p: P = { id: nextId++, author: 8, ...b };
    posts.push(p);
    return json(201, { id: p.id, link: link(p), status: p.status });
  });
  delete process.env.WP_STAGING_URL;
});
beforeEach(() => {
  posts = [];
  Object.assign(process.env, { WP_ALLOW_PRODUCTION: "yes", WP_PRODUCTION_URL: wp.url, WP_PRODUCTION_USER: "kmc-ai", WP_PRODUCTION_APP_PASSWORD: "x", WP_DRAFTS_ON_PRODUCTION: "yes" });
});
afterAll(async () => { for (const k of ENV) delete process.env[k]; await wp.close(); await closePool(); });

async function article(k: string, o: { mode?: "rules" | "rules+ai"; by?: string } = {}) {
  return withOrg(ctxOf(org), async (c) => {
    const run = await createWorkflowRun(c, { orgId: org, workflowId: "W03", params: { keyword: k }, createdBy: "test", runKey: k });
    const item = await createContentItem(c, org, { channel: "website", keyword: k, title: `Bài ${k} cho nhà thầu`, task_id: run.taskIds.draft, created_by: "agent:A04" });
    const v = await addVersion(c, org, item.id, { title: `Bài ${k} cho nhà thầu`, body: Array.from({ length: 12 }, (_x, n) => `Cáp ${k}${n} cho phòng ${k}${n * 3} cần chọn đúng.`).join(" ") + " Nhận báo giá KAVIX.", meta: { slug: k, cta: "x", generated_by: o.by ?? "real" }, claim_ids: [] }, "agent:A04");
    await runContentQa(c, org, v.id, "agent:A10", [], o.mode ?? "rules+ai");
    return { item, v, run };
  });
}
const gate = (a: { v: never }) => withOrg(ctxOf(org), (c) => liveGate(c, a.v));
const publish = async (a: Awaited<ReturnType<typeof article>>, live: boolean) => {
  await withOrg(ctxOf(org), (c) => a01Publish(c, org, a.item.id, a.v, live, { taskId: null, rootId: null }));
  await dispatchOutbox(org);
};
const status = async (id: string) => (await q<{ status: string }>(org, "select status from kmc.content_items where id = $1", [id]))[0].status;

describe("A01 duyệt và đăng bài", () => {
  it("bài qua đủ luật + AI kiểm duyệt → đăng thật, ghi nhận đã đăng, CEO thấy trong ứng dụng", async () => {
    const a = await article("bai-tot");
    expect(await gate(a as never)).toEqual({ live: true, reason: "" });
    await publish(a, true);
    expect(posts.map((p) => [p.slug, p.status])).toEqual([["bai-tot", "publish"]]);
    expect(await status(a.item.id)).toBe("published");
    expect((await q(org, "select status, environment, url from kmc.publications where content_item_id = $1", [a.item.id]))).toEqual([{ status: "published", environment: "production", url: "https://kavix.vn/bai-tot/" }]);
    expect((await q<{ body: string }>(org, "select body from kmc.notifications where kind = 'content_published' and user_id = $1", [ceo]))[0].body).toBe("https://kavix.vn/bai-tot/");
  });
  it("không đủ điều kiện thì chỉ nháp: thiếu AI kiểm duyệt, bài khung, dừng khẩn cấp, chưa bật công tắc", async () => {
    expect((await gate((await article("chi-luat", { mode: "rules" })) as never)).live).toBe(false);
    expect((await gate((await article("bai-khung", { by: "rules" })) as never)).live).toBe(false);
    const ok = await article("kiem-tra-cong-tac");
    await withOrg(ctxOf(org), (c) => setKillSwitch(c, org, "channel:wordpress", true, "thử", "test"));
    expect((await gate(ok as never)).live).toBe(false);
    await withOrg(ctxOf(org), (c) => setKillSwitch(c, org, "channel:wordpress", false, "thử", "test"));
    process.env.WP_ALLOW_PRODUCTION = "no";
    expect((await gate(ok as never)).live).toBe(false);
  });
  it("bản nháp có sẵn của hệ thống được đăng tại chỗ, không tạo bài trùng", async () => {
    const a = await article("nhap-truoc");
    await publish(a, false);
    expect(posts.map((p) => p.status)).toEqual(["draft"]);
    await publish(a, true);
    expect(posts.map((p) => [p.slug, p.status])).toEqual([["nhap-truoc", "publish"]]);
  });
  it("bài người duyệt ở dạng nháp thì vẫn là nháp", async () => {
    const a = await article("nguoi-duyet-nhap");
    await withOrg(ctxOf(org), async (c) => {
      const ap = await requestApproval(c, { orgId: org, actionType: "publish_website", targetType: "content_item", targetId: a.item.id, hash: a.v.hash, scope: { channel: "wordpress", env: "staging", wp_status: "draft" }, summary: "x", requestedByAgent: "A01" });
      await decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "", a.v.hash);
    });
    await dispatchOutbox(org);
    expect(posts.map((p) => p.status)).toEqual(["draft"]);
  });
  it("người duyệt yêu cầu 'đăng thật' → đăng thật (không rơi mất)", async () => {
    const a = await article("nguoi-duyet-dang");
    await withOrg(ctxOf(org), async (c) => {
      const ap = await requestApproval(c, { orgId: org, actionType: "publish_website", targetType: "content_item", targetId: a.item.id, hash: a.v.hash, scope: { channel: "wordpress", env: "production", wp_status: "publish" }, summary: "x", requestedByAgent: "A01" });
      await decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "", a.v.hash);
    });
    await dispatchOutbox(org);
    expect(posts.map((p) => p.status)).toEqual(["publish"]);
  });
  it("không bao giờ ghi đè bài do người khác viết hoặc bài khác của hệ thống", async () => {
    const a = await article("trung-duong-dan");
    posts = [{ id: 7, slug: "trung-duong-dan", status: "publish", author: 6, title: "Bài của admin", content: "gốc" }];
    await publish(a, true);
    expect(posts).toEqual([{ id: 7, slug: "trung-duong-dan", status: "publish", author: 6, title: "Bài của admin", content: "gốc" }]);
    expect(await status(a.item.id)).not.toBe("published");
    expect((await q<{ last_error: string }>(org, "select last_error from kmc.outbox where target_id = $1", [a.item.id]))[0].last_error).toContain("không ghi đè");
    expect((await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id))).hash).toBe(a.v.hash);
  });
});
