import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withOrg } from "@/lib/db";
import { resetDb, makeUser } from "./helpers";
import { closePool } from "@/lib/db";
import { saveFacebookDraft, nextSocialSlot } from "@/core/social";
import { decideApproval, executeAction } from "@/core/approvals";
import { dispatchOutbox } from "@/core/outbox";
import { setKillSwitch } from "@/core/control";
import { pickArticle, type Article } from "@/agents/facebook";
import { KAVIX_PAGE_ID, fbConfigFromEnv, pagePostsWithStats } from "@/core/adapters/facebook";

let org: string, ceo: string, mkt: string;
const ctx = (role: "kmc_web" | "kmc_worker" = "kmc_web") => ({ orgId: org, actor: "test", role });
const q = <T = Record<string, string>>(sql: string, p: unknown[] = []) => withOrg(ctx(), async (c) => (await c.query(sql, p)).rows as T[]);
const WORDS = "thợ kéo dây tủ đo nhãn máng nguồn loa còi trần sàn hộp nối đầu cuộn mét lõi vỏ ống thang trục tầng hầm mái xưởng kho cửa quạt bơm van cảm biến nút nhấn đèn báo khu vực sơ đồ bản vẽ giám sát nghiệm thu bàn giao chủ nhà tổ đội ca sáng chiều kiểm tra ghi chép lưu ảnh".split(" ");
/** Mỗi n một bài khác hẳn (luật chống trùng nội dung). */
const BODY = (n: number) => `Chuyện ở công trường ${"abcdefghijkl"[n]}. ${Array.from({ length: 80 }, (_, i) => WORDS[(i * (2 * n + 3) + n * 7 + ((i * i) % 11)) % WORDS.length]).join(" ")}. Mời đọc bài đầy đủ và liên hệ KAVIX để được tư vấn kỹ thuật.`;
const draft = (n: number, over: Record<string, unknown> = {}) => withOrg(ctx("kmc_worker"), (c) => saveFacebookDraft(c, org, { articleTitle: `Bài gốc ${n}`, link: `https://kavix.vn/bai-${n}/`, message: BODY(n), generatedBy: "real", taskId: null, ...over }));
const hashOf = async (ap: string) => (await q<{ artifact_hash: string }>("select artifact_hash from kmc.approvals where id = $1", [ap]))[0].artifact_hash;
const decide = async (ap: string, d: "approved" | "rejected", note = "", role: "ceo" | "marketing" = "ceo") => { const h = await hashOf(ap); return withOrg(ctx(), (c) => decideApproval(c, { userId: role === "ceo" ? ceo : mkt, role, orgId: org }, ap, d, note, h)); };
const due = () => q("update kmc.outbox set next_retry_at = now() - interval '1 minute' where status in ('pending','unknown')");

/** Facebook giả: nhớ bài đã đăng; có thể giả treo mạng SAU khi đã nhận bài. */
function fakeFb(o: { hangAfterPost?: boolean; posts?: { id: string; message: string }[]; reject?: boolean } = {}) {
  const posts = o.posts ?? []; const calls: string[] = []; let hang = !!o.hangAfterPost;
  vi.stubGlobal("fetch", vi.fn(async (u: URL | string, init?: RequestInit) => {
    const url = String(u); calls.push(`${init?.method ?? "GET"} ${url}`);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (init?.method === "POST") {
      if (o.reject) return json({ error: { message: "Không có quyền", code: 200 } }, 403);
      const p = init.body as URLSearchParams;
      posts.push({ id: `${KAVIX_PAGE_ID}_${posts.length + 1}`, message: p.get("message")! });
      if (hang) { hang = false; throw new DOMException("timeout", "TimeoutError"); }
      return json({ id: posts.at(-1)!.id });
    }
    if (url.includes("published_posts")) return json({ data: posts });
    return json({ id: KAVIX_PAGE_ID, name: "Kavix Việt Nam", access_token: "ma-trang" });
  }));
  return { posts, calls };
}

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo-fb@test.vn", "ceo"); mkt = await makeUser(org, "mkt-fb@test.vn", "marketing");
  process.env.FB_ACCESS_TOKEN = "EAAbi-mat-thu";
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => { delete process.env.FB_ACCESS_TOKEN; await closePool(); });

describe("V3 — bài Facebook: CEO duyệt rồi mới đăng", () => {
  it("khung giờ: 09:00 thứ Ba/Năm/Bảy giờ Việt Nam, mỗi khung một bài", () => {
    const now = new Date("2026-12-08T13:00:00Z"); // 20:00 thứ Ba
    const a = nextSocialSlot(now, []);
    expect(a.toISOString()).toBe("2026-12-10T02:00:00.000Z");
    expect(nextSocialSlot(now, [a]).toISOString()).toBe("2026-12-12T02:00:00.000Z");
    expect(nextSocialSlot(new Date("2026-12-10T01:55:00Z"), []).toISOString()).toBe("2026-12-12T02:00:00.000Z"); // còn 5 phút → khung sau
  });

  it("chọn bài: bỏ bài đã dùng và tin giá theo ngày đã cũ", () => {
    const t = "x".repeat(900), all: Article[] = [{ link: "a", title: "Giá đồng hôm nay 6/11/2026", date: "2026-11-06", text: t }, { link: "b", title: "Cách chọn cáp", date: "2026-11-01", text: t }, { link: "c", title: "Cách nối đất", date: "2026-10-01", text: t }];
    expect(pickArticle(all, new Set(), new Date("2026-12-08"))?.link).toBe("b");
    expect(pickArticle(all, new Set(["b", "c"]), new Date("2026-12-08"))).toBeNull();
  });

  it("chưa duyệt → không đăng; Marketing không duyệt được; CEO duyệt → chờ đúng giờ → đăng một lần", async () => {
    const fb = fakeFb();
    const d = await draft(0);
    expect(d.problems).toEqual([]);
    await due(); await dispatchOutbox(org);
    expect(fb.posts).toHaveLength(0);
    await expect(decide(d.approvalId!, "approved", "", "marketing")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await decide(d.approvalId!, "approved");
    await dispatchOutbox(org);
    expect(fb.posts).toHaveLength(0); // chưa tới giờ
    await due(); await dispatchOutbox(org); await due(); await dispatchOutbox(org);
    expect(fb.posts).toHaveLength(1);
    expect(fb.posts[0].message).toBe(BODY(0));
    expect((await q("select status, external_id from kmc.publications where channel = 'facebook'"))[0]).toMatchObject({ status: "published", external_id: fb.posts[0].id });
    expect(fb.calls.filter((x) => x.startsWith("POST")).every((x) => x.includes(`/${KAVIX_PAGE_ID}/feed`))).toBe(true);
    expect(fb.calls.join(" ")).not.toContain("EAAbi-mat-thu"); // mã không nằm trong URL
  });

  it("mạng treo sau khi Facebook đã nhận bài → lần sau nhận lại bài đó, không đăng trùng", async () => {
    const fb = fakeFb({ hangAfterPost: true });
    const d = await draft(1); await decide(d.approvalId!, "approved");
    await due(); await dispatchOutbox(org);
    expect((await q("select status from kmc.outbox where target_id = $1", [d.itemId]))[0].status).toBe("unknown");
    await due(); await dispatchOutbox(org);
    expect(fb.posts).toHaveLength(1);
    expect((await q("select status from kmc.content_items where id = $1", [d.itemId]))[0].status).toBe("published");
  });

  it("duyệt xong bị sửa nội dung → không đăng bản nào, báo CEO", async () => {
    const fb = fakeFb();
    const d = await draft(2); await decide(d.approvalId!, "approved");
    await withOrg(ctx("kmc_worker"), (c) => saveFacebookDraft(c, org, { articleTitle: "x", link: "https://kavix.vn/bai-2/", message: BODY(3), generatedBy: "real", taskId: null, itemId: d.itemId }));
    await due(); await dispatchOutbox(org);
    expect(fb.posts).toHaveLength(0);
    expect((await q("select status from kmc.publications where content_item_id = $1", [d.itemId]))[0].status).toBe("cancelled");
    expect((await q("select 1 from kmc.notifications where title = 'Bài Facebook không đăng'")).length).toBeGreaterThan(0);
    await q("update kmc.approvals set status = 'expired' where status = 'pending'");
  });

  it("luật kiểm: nêu chứng nhận/tiêu chuẩn/từ tuyệt đối → không gửi duyệt; bài mô phỏng cũng không", async () => {
    const bad = await draft(4, { message: BODY(4) + " Cáp tốt nhất, đã có chứng nhận TCVN 5738." });
    expect(bad.approvalId).toBeNull(); expect(bad.problems.length).toBeGreaterThanOrEqual(2);
    expect((await draft(5, { generatedBy: "mock" })).approvalId).toBeNull();
  });

  it("chưa có mã Facebook → không duyệt được (báo rõ), yêu cầu vẫn chờ", async () => {
    fakeFb(); const d = await draft(6);
    const t = process.env.FB_ACCESS_TOKEN; delete process.env.FB_ACCESS_TOKEN;
    await expect(decide(d.approvalId!, "approved")).rejects.toMatchObject({ code: "FB_NOT_CONFIGURED" });
    process.env.FB_ACCESS_TOKEN = t;
    expect((await q("select status from kmc.approvals where id = $1", [d.approvalId]))[0].status).toBe("pending");
  });

  it("dừng khẩn cấp: hủy bài đang xếp lịch, trả khung giờ, chặn duyệt mới", async () => {
    const fb = fakeFb(); const d = await draft(7); await decide(d.approvalId!, "approved");
    await withOrg(ctx(), (c) => setKillSwitch(c, org, "channel:social", true, "thử dừng", "test"));
    expect((await q("select status from kmc.publications where content_item_id = $1", [d.itemId]))[0].status).toBe("cancelled");
    const e = await draft(8);
    await expect(decide(e.approvalId!, "approved")).rejects.toMatchObject({ code: "KILL_SWITCH" });
    await due(); await dispatchOutbox(org);
    expect(fb.posts).toHaveLength(0);
    await withOrg(ctx(), (c) => setKillSwitch(c, org, "channel:social", false, "xong", "test"));
  });

  it("CEO từ chối kèm ý sửa → viết lại từ đúng bài gốc; 'bỏ bài' → thôi", async () => {
    const d = await draft(9); await decide(d.approvalId!, "rejected", "Viết ngắn hơn, thêm ví dụ nhà xưởng");
    const t = await q<{ input_json: { url: string; ceo_note: string } }>("select input_json from kmc.tasks where workflow_id = 'W24'");
    expect(t).toHaveLength(1); expect(t[0].input_json).toMatchObject({ url: "https://kavix.vn/bai-9/", ceo_note: "Viết ngắn hơn, thêm ví dụ nhà xưởng" });
    const pend = (await q("select id from kmc.approvals where status = 'pending' and action_type = 'publish_social' limit 1"))[0];
    await decide(pend.id, "rejected", "Bỏ bài này");
    expect(await q("select 1 from kmc.tasks where workflow_id = 'W24'")).toHaveLength(1);
  });

  it("Facebook từ chối 3 lần → dừng, ghi lỗi, báo CEO; không thử mãi", async () => {
    const fb = fakeFb({ reject: true });
    const ap = (await draft(10)).approvalId!;
    await decide(ap, "approved");
    for (let i = 0; i < 5; i++) { await due(); await dispatchOutbox(org); }
    expect(fb.calls.filter((x) => x.startsWith("POST"))).toHaveLength(3);
    expect((await q("select status from kmc.publications order by created_at desc limit 1"))[0].status).toBe("failed");
  });

  it("bài website không lọt sang Facebook qua đường duyệt mạng xã hội", async () => {
    fakeFb();
    const d = await draft(11, { link: "https://kavix.vn/web/" });
    const h = (await q<{ hash: string }>("select hash from kmc.content_versions where content_item_id = $1", [d.itemId]))[0].hash;
    await q("update kmc.content_items set channel = 'website' where id = $1", [d.itemId]);
    const ap = d.approvalId!;
    await expect(decide(ap, "approved")).rejects.toMatchObject({ code: "CHANNEL" });
    await expect(withOrg(ctx(), (c) => executeAction(c, org, "agent:A06", { action_type: "publish_social", target_id: d.itemId, artifact_hash: h, scope: { channel: "social" }, idempotency_key: "lach" }))).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
  });

  it("W24: bản đầu trượt luật → sửa một lần → gửi duyệt; không mã hoặc đã đủ 3 bài chờ → không gọi AI", async () => {
    const { a06Facebook } = await import("@/agents/facebook");
    await q("update kmc.approvals set status = 'expired' where status = 'pending'");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ link: "https://kavix.vn/goc/", title: { rendered: "Cách đi dây &#8211; báo cháy" }, date: "2026-11-01T08:00:00", featured_media: 12, content: { rendered: `<p>${"Hướng dẫn đi dây ngoài công trường. ".repeat(40)}</p>` } }]))));
    const task = (await q<{ id: string }>("select id from kmc.tasks where workflow_id = 'W24' limit 1"))[0];
    const seen: { loi_lan_truoc_phai_sua?: string[] }[] = [];
    const texts = [BODY(0).split("").reverse().join("") + " Cáp tốt nhất.", "Tối qua đội mình mất hai tiếng dò một điểm hở mạch. " + "Dò theo từng nhánh, tách đôi tuyến rồi đo lại, hở ở nhánh nào thì khoanh đúng nhánh đó, đỡ phải mở hết hộp đấu. ".repeat(1) + "Kinh nghiệm rút ra: ghi nhãn lúc kéo, chụp ảnh lúc đấu, cất hồ sơ lúc bàn giao. Lần sau có sự cố, người trực mở hồ sơ ra là biết tìm ở đâu, không phải gọi lại cả tổ. Đọc bài đầy đủ ở đường dẫn kèm theo, cần hỏi thêm thì liên hệ KAVIX để được tư vấn kỹ thuật."];
    const h = { orgId: org, task: { id: task.id, input_json: {} }, db: <T,>(fn: (c: never) => Promise<T>) => withOrg(ctx("kmc_worker"), fn as never), llm: async (a: { data: never }) => { seen.push(a.data); return { mode: "real", output: { message: texts[seen.length - 1] } }; } } as never;
    const r = await a06Facebook(h);
    expect(r.status).toBe("succeeded"); expect(seen).toHaveLength(2);
    expect(seen[1].loi_lan_truoc_phai_sua?.join()).toContain("tốt nhất");
    expect(await q("select 1 from kmc.approvals where action_type = 'publish_social' and status = 'pending'")).toHaveLength(1);
    expect((await a06Facebook(h)).summary).toMatch(/không còn bài/); // bài gốc đã dùng
    const t = process.env.FB_ACCESS_TOKEN; delete process.env.FB_ACCESS_TOKEN;
    expect((await a06Facebook(h)).summary).toMatch(/chưa có mã/); process.env.FB_ACCESS_TOKEN = t;
    expect(seen).toHaveLength(2);
  });
  it("ảnh đã chỉnh: AI chê ảnh → không tự duyệt; CEO duyệt → đăng dạng ảnh + lời + link + hotline; ảnh gốc đổi → chặn", async () => {
    const { a06Facebook } = await import("@/agents/facebook");
    const fs = await import("node:fs"); const sharp = (await import("sharp")).default;
    let img = fs.readFileSync("public/img/kavix-site/nha-may-bmt-day-chuyen-boc-cap-1.jpg");
    const set = (k: string, v: unknown) => q("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','test') on conflict (org_id, key) do update set value = excluded.value", [org, k, JSON.stringify(v)]);
    await set("social_photo", { enabled: true }); await set("fb_autopublish", { enabled: true }); await set("video_studio", { hotline: "0965 639 719" });
    await q("update kmc.approvals set status = 'expired' where status = 'pending'");
    const posts: { id: string; message: string }[] = []; const photoPosts: string[] = [];
    const SRC = "https://kavix.vn/wp-content/uploads/2026/11/day-chuyen.jpg";
    vi.stubGlobal("fetch", vi.fn(async (u: URL | string, init?: RequestInit) => {
      const url = String(u); const json = (b: unknown) => new Response(JSON.stringify(b));
      if (url.includes("/wp/v2/posts")) return json([{ link: "https://kavix.vn/anh-goc/", title: { rendered: "Ghi nhãn cáp khi thi công" }, date: "2026-11-02T08:00:00", featured_media: 77, content: { rendered: `<p>${"Ghi nhãn từng đầu cáp ngay khi kéo dây giúp nghiệm thu nhanh. ".repeat(40)}</p>` } }]);
      if (url.includes("/wp/v2/media/77")) return json({ source_url: SRC });
      if (url === SRC) return new Response(new Uint8Array(img));
      if (init?.method === "POST") { const f = init.body as FormData; expect(url).toMatch(/\/photos$/); expect(f.get("source")).toBeInstanceOf(Blob); photoPosts.push(String(f.get("message"))); posts.push({ id: `${KAVIX_PAGE_ID}_p${posts.length + 1}`, message: String(f.get("message")) }); return json({ id: "anh1", post_id: posts.at(-1)!.id }); }
      if (url.includes("published_posts")) return json({ data: posts });
      return json({ id: KAVIX_PAGE_ID, name: "Kavix Việt Nam", access_token: "ma-trang" });
    }));
    const task = (await q<{ id: string }>("select id from kmc.tasks where workflow_id = 'W24' limit 1"))[0];
    const calls: string[] = [];
    const msg = "Sáng nay tổ thi công ở xưởng mới kéo xong tuyến tín hiệu tầng hầm. Mỗi đầu cáp đều được dán nhãn ngay lúc kéo, ghi số tuyến và vị trí tủ. Đến lúc nghiệm thu, giám sát chỉ cần đối chiếu sơ đồ là xong, không phải mở lại hộp nối nào. Thói quen nhỏ này tiết kiệm cả buổi chiều. Đọc bài đầy đủ ở đường dẫn kèm theo, cần hỏi thêm thì liên hệ KAVIX để được tư vấn kỹ thuật.";
    const h = { orgId: org, task: { id: task?.id ?? null, input_json: {} }, db: <T,>(fn: (c: never) => Promise<T>) => withOrg(ctx("kmc_worker"), fn as never),
      llm: async (a: { toolName: string; images?: unknown[] }) => { calls.push(a.toolName); return a.toolName === "photo_check" ? { mode: "real", output: { ok: false, issues: ["Ảnh hơi tối"], description: "Dây chuyền bọc cáp" } } : { mode: "real", output: { message: msg } }; } } as never;
    const r = await a06Facebook(h);
    expect(r.status).toBe("succeeded"); expect(calls).toEqual(["photo_check", "facebook_post"]);
    const ap = (await q<{ id: string; status: string; scope: { photo_sha256: string } }>("select id, status, scope from kmc.approvals where action_type = 'publish_social' and status = 'pending'"));
    expect(ap).toHaveLength(1); // AI chê ảnh → chờ CEO, không tự duyệt
    const v = (await q<{ meta: { photo: { sha256: string; src_url: string; ai: { ok: boolean } } } }>("select meta from kmc.content_versions order by created_at desc limit 1"))[0];
    expect(v.meta.photo).toMatchObject({ src_url: SRC, sha256: ap[0].scope.photo_sha256, ai: { ok: false } });
    await decide(ap[0].id, "approved"); await due(); await dispatchOutbox(org);
    expect(photoPosts).toHaveLength(1);
    expect(photoPosts[0]).toBe(`${msg}\n\n👉 Đọc chi tiết: https://kavix.vn/anh-goc/\n📞 Hotline/Zalo: 0965 639 719`);
    expect((await q("select status from kmc.publications where channel = 'facebook' order by created_at desc limit 1"))[0].status).toBe("published");
    // Lần 2: ảnh gốc bị thay sau khi duyệt → không đăng ảnh khác.
    await q("update kmc.org_settings set value = '{\"enabled\":false}' where key = 'fb_autopublish'");
    const d = await draft(0, { message: msg.replace("Sáng nay", "Chiều qua").replace("tầng hầm", "khu kho").split(" ").reverse().join(" "), link: "https://kavix.vn/anh-2/", photo: { src_url: SRC, sha256: ap[0].scope.photo_sha256 } });
    img = await sharp(img).flop().jpeg().toBuffer();
    await decide(d.approvalId!, "approved"); await due(); await dispatchOutbox(org);
    expect(photoPosts).toHaveLength(1);
    expect((await q("select status from kmc.publications where content_item_id = $1", [d.itemId]))[0].status).not.toBe("published");
    await set("social_photo", { enabled: false });
  });
});

describe("Video v2 — số liệu xem video từ Facebook cho A01", () => {
  it("bài video: đọc video_insights theo video id; chỉ số Meta không trả thì bỏ qua (không ghi 0)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: URL | string) => {
      const url = String(u); asked.push(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (url.includes("published_posts")) return json({ data: [
        { id: `${KAVIX_PAGE_ID}_v1`, message: "Video nhà máy", created_time: "2026-12-17T03:59:00+0000", attachments: { data: [{ media_type: "video", target: { id: "2981625905547713" } }] } },
        { id: `${KAVIX_PAGE_ID}_s1`, message: "Bài chữ", created_time: "2026-12-16T03:00:00+0000" }] });
      if (url.includes("/video_insights")) return json({ data: [{ name: "total_video_views", values: [{ value: 80 }] }, { name: "total_video_avg_time_watched", values: [{ value: 4200 }] }] });
      if (url.includes("/insights")) return json({ data: [{ name: "post_media_view", values: [{ value: 100 }] }] });
      return json({ id: KAVIX_PAGE_ID, name: "Kavix Việt Nam", access_token: "ma-trang" });
    }));
    const posts = await pagePostsWithStats(fbConfigFromEnv()!, 7);
    expect(posts[0].metrics).toMatchObject({ fb_post_media_view: 100, fb_total_video_views: 80, fb_total_video_avg_time_watched: 4200 });
    expect(posts[0].metrics.fb_total_video_10s_views).toBeUndefined();
    expect(posts[1].metrics.fb_total_video_views).toBeUndefined();
    expect(asked.filter((x) => x.includes("video_insights"))).toHaveLength(1);
    expect(asked.find((x) => x.includes("video_insights"))).toContain("2981625905547713/video_insights");
  });
});
