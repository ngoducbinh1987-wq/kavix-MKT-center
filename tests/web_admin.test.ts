/* A01 quản trị web kavix.vn (CEO duyệt 18/12/2026 "Biên tập viên + SEO", migration 0120). Kiểm: chấm điểm bằng code (trang trùng,
   trang trống, trang đích noindex), sửa SEO/nội dung tự áp có sổ + hoàn tác, chặn script/claim/đoạn mơ hồ, 301 phải qua phiếu CEO,
   kill switch + giới hạn/ngày, không còn giao "quản trị web" cho người không tồn tại, W03 không viết trùng từ khóa, báo cáo không nói sai "chờ duyệt". */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, asDefiner, fakeServer, type FakeServer } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { a01Tools, type Evidence } from "@/v32/tools";
import { auditSite } from "@/web/audit";
import { decideApproval } from "@/core/approvals";
import type { Site, SiteItem } from "@/web/wp_admin";

const item = (x: Partial<SiteItem> & { id: number; slug: string }): SiteItem => ({
  type: "page", link: `https://kavix.vn/${x.slug}/`, title: x.slug, modified: "2026-12-01T00:00:00",
  seo: { title: "", description: "Mô tả đủ dài cho trang này.", focus_keyword: x.slug.replace(/-/g, " "), robots: [], canonical: "" },
  words: 900, h1_in_content: 0, images: 2, images_no_alt: 0, internal_links: [], is_front: false, ...x,
});

describe("chấm điểm SEO bằng code", () => {
  it("bắt trang trùng chủ đề, trang trống, trang đích noindex; điểm có ghi chú thang KMC", () => {
    const site: Site = { site: "https://kavix.vn", generated_at: "", plugin: "0.6.0", redirects: [], items: [
      item({ id: 1, slug: "cap-chong-chay-la-gi", type: "post", title: "Cáp chống cháy là gì? Vì sao công trình nào cũng cần biết?", seo: { title: "", description: "x", focus_keyword: "cáp chống cháy", robots: [], canonical: "" } }),
      item({ id: 2, slug: "cap-chong-chay-la-gi-phan-biet-iec-60331-60332", type: "post", title: "Cáp chống cháy là gì? Phân biệt IEC 60331 và IEC 60332", seo: { title: "", description: "x", focus_keyword: "", robots: [], canonical: "" } }),
      item({ id: 3, slug: "he-thong-cap-dong", words: 0, title: "Hệ thống Cáp Đồng" }),
      item({ id: 4, slug: "he-thong-cap-dong-2", title: "Hệ thống Cáp Đồng" }),
      item({ id: 5, slug: "bao-gia-cap-tin-hieu-chong-chay", seo: { title: "", description: "x", focus_keyword: "", robots: ["noindex", "nofollow"], canonical: "" } }),
      item({ id: 6, slug: "gio-hang", words: 3 }),
    ] };
    const a = auditSite(site, { targets: [{ keyword: "báo giá cáp tín hiệu chống cháy", volume: 10, intent: "mua", url: "https://kavix.vn/bao-gia-cap-tin-hieu-chong-chay/" },
      { keyword: "dây tín hiệu báo cháy", volume: 90, intent: "san_pham", url: "chưa có" }], gsc: null });
    const codes = a.issues.map((i) => i.code);
    expect(a.issues.filter((i) => i.code === "cannibal").map((i) => i.text).join(" ")).toMatch(/cap chong chay la gi/);
    expect(a.issues.find((i) => i.code === "cannibal" && i.text.includes("he thong cap dong"))).toBeTruthy();
    expect(codes).toContain("empty");
    expect(codes).toContain("target_noindex");
    expect(a.issues.some((i) => i.url.includes("gio-hang") && i.code === "empty")).toBe(false); // trang tiện ích không chấm
    expect(a.keywords.find((k) => k.keyword === "dây tín hiệu báo cháy")?.url).toMatch(/chưa có trang/);
    expect(a.search_console).toBe("chưa xác định");
    expect(a.score).toBeLessThan(100);
    expect(a.scale_note).toMatch(/không phải điểm của Google/);
  });

  it("điểm là trung bình từng URL: nhiều lỗi vẫn > 0, sửa bớt lỗi thì điểm tăng; trang danh sách tin không bị chấm trống", () => {
    const bad = (id: number) => item({ id, slug: `trang-${id}`, words: 5, seo: { title: "", description: "", focus_keyword: "", robots: [], canonical: "" } });
    const many: Site = { site: "https://kavix.vn", generated_at: "", plugin: "0.6.2", redirects: [], items: [
      ...[1, 2, 3, 4, 5, 6].map(bad), ...[7, 8, 9, 10].map((id) => item({ id, slug: `tot-${id}` })), item({ id: 11, slug: "tin-tuc", words: 2 }),
    ] };
    const a = auditSite(many);
    expect(a.counts.cao).toBeGreaterThanOrEqual(6); // tổng trừ kiểu cũ = 0 điểm
    expect(typeof a.score === "number" && a.score > 0).toBe(true);
    expect(a.issues.some((i) => i.url.includes("tin-tuc") && i.code === "empty")).toBe(false);
    const fixed = auditSite({ ...many, items: many.items.map((x) => (x.id <= 3 ? { ...x, words: 900, seo: { ...x.seo, description: "Mô tả", focus_keyword: `trang ${x.id}` } } : x)) });
    expect(fixed.score as number).toBeGreaterThan(a.score as number);
  });
});

let org: string, ceo: string, wp: FakeServer;
const content: Record<number, string> = { 1571: '<p>Cáp tín hiệu F120.</p><h1>Tiêu đề trùng</h1><p>Đoạn A lặp</p><p>Đoạn A lặp</p>' };
const seo: Record<number, Record<string, string>> = { 1571: { title: "Cũ", description: "Mô tả cũ", focus_keyword: "cáp tín hiệu chống cháy" } };
const redirects: Record<string, { id: string; from: string; to: string }> = {};
const W10 = async (key: string) => withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "rà soát website" }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: key }));
const call = async (taskId: string, ev: Evidence[], name: string, input: Record<string, unknown>) =>
  a01Tools({ orgId: org, taskId, ownerUserId: ceo, actor: "agent:A01", evidence: ev, db: (fn) => withOrg(ctxOf(org, "agent:A01"), fn) }).find((t) => t.name === name)!.run(input) as Promise<Record<string, unknown>>;

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@web.vn", "ceo");
  await asDefiner((c) => c.query(`insert into kmc.org_settings (org_id, key, value, updated_by) values ($1, 'web_admin', '{"mode":"on","auto_per_day":15}', 'test') on conflict (org_id, key) do update set value = excluded.value`, [org]));
  wp = await fakeServer((req, body, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const send = (code: number, j: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
    if (u.pathname === "/wp-json/kmc/v1/site") return send(200, { site: "https://kavix.vn", generated_at: "", plugin: "0.6.0", redirects: Object.values(redirects), items: [
      item({ id: 1571, slug: "cap-tin-hieu-kavix-f120", seo: { title: seo[1571].title, description: seo[1571].description, focus_keyword: seo[1571].focus_keyword, robots: [], canonical: "" } }),
      item({ id: 605, slug: "cap-chong-chay-la-gi", type: "post", title: "Cáp chống cháy là gì? A" }),
      item({ id: 2000, slug: "cap-chong-chay-la-gi-2", type: "post", title: "Cáp chống cháy là gì? B" }),
    ] });
    let m = u.pathname.match(/^\/wp-json\/kmc\/v1\/seo\/(\d+)$/);
    if (m && req.method === "POST") { const id = Number(m[1]); const inp = JSON.parse(body); const before: Record<string, string> = {}; for (const k of Object.keys(inp)) { before[k] = seo[id][k] ?? ""; seo[id][k] = inp[k]; } return send(200, { id, before, after: inp }); }
    m = u.pathname.match(/^\/wp-json\/wp\/v2\/pages\/(\d+)$/);
    if (m && req.method === "GET") return send(200, { id: Number(m[1]), link: "https://kavix.vn/cap-tin-hieu-kavix-f120/", modified_gmt: "", content: { raw: content[Number(m[1])] } });
    if (m && req.method === "POST") { content[Number(m[1])] = JSON.parse(body).content; return send(200, { id: Number(m[1]), link: "https://kavix.vn/cap-tin-hieu-kavix-f120/", modified_gmt: "" }); }
    if (u.pathname === "/wp-json/kmc/v1/redirects" && req.method === "POST") { const b = JSON.parse(body); const r = { id: "abcdef123456", from: b.from, to: `https://kavix.vn${b.to}`, code: 301, created: "", by: "kmc-ai" }; redirects[r.id] = r; return send(200, { redirect: r, before: null }); }
    m = u.pathname.match(/^\/wp-json\/kmc\/v1\/redirects\/([a-f0-9]{12})$/);
    if (m && req.method === "DELETE") { const r = redirects[m[1]]; delete redirects[m[1]]; return send(200, { deleted: r }); }
    send(404, { code: "rest_no_route", message: "no route" });
  });
  Object.assign(process.env, { WP_PRODUCTION_URL: wp.url, WP_PRODUCTION_USER: "kmc-ai", WP_PRODUCTION_APP_PASSWORD: "test-app-password" });
});
afterAll(async () => { await wp?.close(); for (const k of ["WP_PRODUCTION_URL", "WP_PRODUCTION_USER", "WP_PRODUCTION_APP_PASSWORD"]) delete process.env[k]; await closePool(); });

describe("công cụ web của A01", () => {
  it("xem → sửa SEO (sổ + hoàn tác) → sửa 1 đoạn (chặn script/đoạn mơ hồ) → 301 chỉ áp sau khi CEO duyệt", async () => {
    const t = await W10("web-1");
    const ev: Evidence[] = [];
    const v = await call(t.rootId, ev, "xem_website_chi_tiet", {});
    expect(typeof v.diem).toBe("number");
    expect(JSON.stringify(v.loi)).toMatch(/cannibal/);

    const s = await call(t.rootId, ev, "sua_seo_trang", { id: 1571, url: "https://kavix.vn/cap-tin-hieu-kavix-f120/", tieu_de: "Cáp chống cháy chống nhiễu F120 | KAVIX", ly_do: "Từ khóa 320 lượt/tháng" });
    expect(s, JSON.stringify(s)).toHaveProperty("da_sua", true);
    expect(seo[1571].title).toBe("Cáp chống cháy chống nhiễu F120 | KAVIX");
    expect((await call(t.rootId, ev, "sua_seo_trang", { id: 1571, tieu_de: "x".repeat(80), ly_do: "thử dài" })).tu_choi).toMatch(/tối đa 70/);

    expect((await call(t.rootId, ev, "sua_noi_dung_trang", { id: 1571, loai: "page", doan_cu: "<h1>Tiêu đề trùng</h1>", doan_moi: "<h2>x</h2><script>alert(1)</script>", ly_do: "thử script" })).tu_choi).toMatch(/script/);
    expect((await call(t.rootId, ev, "sua_noi_dung_trang", { id: 1571, loai: "page", doan_cu: "<p>Đoạn A lặp</p>", doan_moi: "<p>B</p>", ly_do: "thử lặp" })).tu_choi).toMatch(/2 lần/);
    expect((await call(t.rootId, ev, "sua_noi_dung_trang", { id: 1571, loai: "page", doan_cu: "<h1>Tiêu đề trùng</h1>", doan_moi: "<h2>Cáp thiết kế theo IEC 60331-21 cho mọi cỡ</h2>", ly_do: "thử claim" })).tu_choi).toMatch(/claim/);
    const e = await call(t.rootId, ev, "sua_noi_dung_trang", { id: 1571, loai: "page", doan_cu: "<h1>Tiêu đề trùng</h1>", doan_moi: "<h2>Tiêu đề trùng</h2>", ly_do: "Trang đã có H1 từ giao diện" });
    expect(e.da_sua).toBe(true);
    expect(content[1571]).toContain("<h2>Tiêu đề trùng</h2>");

    const r1 = await call(t.rootId, ev, "hoan_tac_web", { ma_thay_doi: e.ma_thay_doi, ly_do: "thử hoàn tác" });
    expect(r1.da_hoan_tac).toBe(true);
    expect(content[1571]).toContain("<h1>Tiêu đề trùng</h1>");
    await call(t.rootId, ev, "hoan_tac_web", { ma_thay_doi: s.ma_thay_doi, ly_do: "thử hoàn tác SEO" });
    expect(seo[1571].title).toBe("Cũ");

    const p = await call(t.rootId, ev, "de_xuat_chuyen_huong", { tu: "https://kavix.vn/cap-chong-chay-la-gi-2/", den: "https://kavix.vn/cap-chong-chay-la-gi/", ly_do: "Gộp 2 bài cùng chủ đề" });
    expect(p.cho_duyet).toBe(true);
    expect(Object.keys(redirects)).toHaveLength(0); // chưa duyệt → chưa áp
    const ap = (await q<{ id: string; artifact_hash: string }>(org, "select id, artifact_hash from kmc.approvals where id = $1", [p.phieu]))[0];
    await withOrg(ctxOf(org, `user:${ceo}`), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "", ap.artifact_hash));
    expect(Object.values(redirects)[0]?.from).toBe("/cap-chong-chay-la-gi-2/");
    // 301 ngược (đích đang là nguồn 301) bị chặn ngay ở bước đề xuất, không ra phiếu CEO
    const rev = await call(t.rootId, ev, "de_xuat_chuyen_huong", { tu: "https://kavix.vn/cap-chong-chay-la-gi/", den: "https://kavix.vn/cap-chong-chay-la-gi-2/", ly_do: "thử 301 ngược" });
    expect(rev.tu_choi).toMatch(/đang được chuyển 301/);
    // Trang đã 301 không còn bị chấm trùng
    expect(JSON.stringify((await call(t.rootId, ev, "xem_website_chi_tiet", {})).loi)).not.toMatch(/cap-chong-chay-la-gi-2/);
    const row = (await q<{ status: string }>(org, "select status from kmc.web_changes where id = $1", [p.ma_thay_doi]))[0];
    expect(row.status).toBe("applied");
    expect((await call(t.rootId, ev, "hoan_tac_web", { ma_thay_doi: p.ma_thay_doi, ly_do: "thử gỡ 301" })).da_hoan_tac).toBe(true);
    expect(Object.keys(redirects)).toHaveLength(0);
    expect(ev.find((x) => x.tool === "de_xuat_chuyen_huong")?.status).toBe("approval");
  });

  it("dừng khẩn cấp + giới hạn/ngày chặn ghi; đọc vẫn được", async () => {
    const t = await W10("web-2");
    const ev: Evidence[] = [];
    await asDefiner((c) => c.query("insert into kmc.control_flags (org_id, scope, active, reason, set_by) values ($1,'channel:wordpress',true,'thử','user:test') on conflict (org_id, scope) do update set active = true", [org]));
    expect((await call(t.rootId, ev, "sua_seo_trang", { id: 1571, mo_ta: "Mô tả mới", ly_do: "thử dừng" })).tu_choi).toMatch(/dừng khẩn cấp/);
    expect(typeof (await call(t.rootId, ev, "xem_website_chi_tiet", {})).diem).toBe("number");
    await asDefiner((c) => c.query("update kmc.control_flags set active = false where scope = 'channel:wordpress'"));
    // Sửa tay (người khác) không ăn vào hạn mức của A01
    await asDefiner((c) => c.query(`update kmc.org_settings set value = '{"mode":"on","auto_per_day":3}' where key = 'web_admin'`));
    await asDefiner((c) => c.query(`insert into kmc.web_changes (org_id, kind, reason, status, actor) select $1, 'seo_meta', 'sửa tay theo danh sách', 'applied', 'claude:thread' from generate_series(1,5)`, [org]));
    expect((await call(t.rootId, ev, "sua_seo_trang", { id: 1571, mo_ta: "Mô tả mới", ly_do: "thử hạn mức riêng" })).da_sua).toBe(true);
    await asDefiner((c) => c.query(`update kmc.org_settings set value = '{"mode":"on","auto_per_day":0}' where key = 'web_admin'`));
    expect((await call(t.rootId, ev, "sua_seo_trang", { id: 1571, mo_ta: "Mô tả mới", ly_do: "thử giới hạn" })).tu_choi).toMatch(/\d+\/0 lần/);
    await asDefiner((c) => c.query(`update kmc.org_settings set value = '{"mode":"off","auto_per_day":15}' where key = 'web_admin'`));
    expect((await call(t.rootId, ev, "sua_seo_trang", { id: 1571, mo_ta: "Mô tả mới", ly_do: "thử tắt" })).tu_choi).toMatch(/đang tắt/);
    await asDefiner((c) => c.query(`update kmc.org_settings set value = '{"mode":"on","auto_per_day":15}' where key = 'web_admin'`));
  });

  it("không giao 'quản trị web' cho người không tồn tại; W03 không viết trùng từ khóa đã có bài", async () => {
    const t = await W10("web-3");
    const ev: Evidence[] = [];
    const g = await call(t.rootId, ev, "giao_nguoi", { vai_tro: "quan_tri_web", viec: "Rà soát toàn bộ kavix.vn" });
    expect(g.tu_choi).toMatch(/không có người quản trị web/);
    expect(await q(org, "select 1 from kmc.notifications where kind = 'a01_assign'")).toHaveLength(0);

    await asDefiner((c) => c.query("insert into kmc.content_items (org_id, channel, keyword, title, status, created_by) values ($1,'website','cáp chống cháy','Cáp chống cháy là gì? Phân biệt IEC 60331 và IEC 60332','published','test')", [org]));
    const w = await call(t.rootId, ev, "giao_viec", { quy_trinh: "W03", tham_so: { keyword: "Cáp chống cháy là gì" }, ly_do: "thử trùng" });
    expect(w.tu_choi).toMatch(/tự tranh hạng/);
    const ok = await call(t.rootId, ev, "ban_do_tu_khoa", { hanh_dong: "cap_nhat", muc: [{ keyword: "a", intent: "mua", url: "https://kavix.vn/x/" }, { keyword: "A", intent: "mua", url: "https://kavix.vn/y/" }] });
    expect(ok.tu_choi).toMatch(/2 URL/);
  });
});
