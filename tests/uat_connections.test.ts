import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import net from "node:net";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, fakeServer } from "./helpers";
import { buildAssertion, serviceAccountFromEnv } from "@/core/adapters/google";
import { syncGoogle, syncMeta } from "@/core/sync";
import { metaConfigFromEnv } from "@/core/adapters/meta";
import { emailNotifications, renderEmail } from "@/core/mailer";
import { smtpConfigFromEnv } from "@/core/adapters/email";
import { upsertPost, wpDraftConfig } from "@/core/adapters/wordpress";
import { InboundLeadSchema } from "@/core/leads";

/** Data sources added 06/12/2026: GA4 + Search Console sync (service account), Zoho SMTP email, WordPress drafts on kavix.vn. */

let org: string;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = { client_email: "kmc-reader@test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };

beforeAll(async () => {
  org = await resetDb();
  await makeUser(org, "ceo@test.vn", "ceo");
});
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(async () => {
  for (const k of ["GOOGLE_SA_JSON", "SMTP_USER", "SMTP_PASS", "SMTP_HOST", "SMTP_PORT", "SMTP_REQUIRE_TLS", "WP_DRAFTS_ON_PRODUCTION", "WP_PRODUCTION_URL", "WP_PRODUCTION_USER", "WP_PRODUCTION_APP_PASSWORD", "META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID"]) delete process.env[k];
  await closePool();
});

describe("Google service account", () => {
  it("reads the key from env (JSON or base64) and signs a valid RS256 assertion", () => {
    expect(serviceAccountFromEnv(undefined)).toBeNull();
    expect(serviceAccountFromEnv("{bad")).toBeNull();
    const fromJson = serviceAccountFromEnv(JSON.stringify(SA));
    const fromB64 = serviceAccountFromEnv(Buffer.from(JSON.stringify(SA)).toString("base64"));
    expect(fromJson?.client_email).toBe(SA.client_email);
    expect(fromB64?.client_email).toBe(SA.client_email);
    const jwt = buildAssertion(fromJson!, 1_800_000_000);
    const [h, c, sig] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toMatchObject({ iss: SA.client_email, aud: "https://oauth2.googleapis.com/token", exp: 1_800_003_600 });
    expect(claims.scope).toContain("webmasters.readonly");
    expect(claims.scope).toContain("analytics.readonly");
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${c}`);
    expect(v.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
  });

  it("daily sync writes GSC + GA4 metrics, is idempotent, and records errors without throwing", async () => {
    await q(org, `update kmc.integrations set mode = 'read', config = '{"site_url":"https://kavix.vn/"}' where provider = 'gsc'`);
    await q(org, `update kmc.integrations set mode = 'read', config = '{"property_id":"567496961"}' where provider = 'ga4'`);
    delete process.env.GOOGLE_SA_JSON;
    const none = await syncGoogle(org);
    expect(none.every((r) => !r.ok)).toBe(true);
    expect(await q(org, "select health, config ? 'last_attempt_at' backoff from kmc.integrations where provider = 'gsc'")).toEqual([{ health: "not_configured", backoff: false }]);
    process.env.GOOGLE_SA_JSON = JSON.stringify(SA);
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(String(url));
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (String(url).includes("oauth2")) return json({ access_token: "t", expires_in: 3600 });
      if (String(url).includes("googleAdsLinks")) return json({ googleAdsLinks: [{ customerId: "7874830498" }] });
      if (String(url).includes("searchAnalytics")) {
        expect(String(url)).toContain(encodeURIComponent("https://kavix.vn/"));
        return json({ rows: [{ keys: ["2026-12-01"], clicks: 3, impressions: 120 }, { keys: ["2026-12-02"], clicks: 5, impressions: 140 }] });
      }
      const body = JSON.parse(String(init.body));
      if (body.metrics[0].name === "advertiserAdCost") return json({ rows: [{ dimensionValues: [{ value: "20261202" }], metricValues: ["150000", "12", "300"].map((value) => ({ value })) }, { dimensionValues: [{ value: "20261203" }], metricValues: ["0", "0", "0"].map((value) => ({ value })) }] });
      if (body.dimensions.length === 2) return json({ rows: [{ dimensionValues: [{ value: "20261201" }, { value: "Organic Search" }], metricValues: [{ value: "7" }] }] });
      return json({ rows: [{ dimensionValues: [{ value: "20261201" }], metricValues: ["10", "4", "25", "6", "1"].map((value) => ({ value })) }] });
    });
    const r1 = await syncGoogle(org, { force: true });
    expect(r1.map((r) => [r.provider, r.ok]).sort()).toEqual([["ga4", true], ["gsc", true]]);
    const r2 = await syncGoogle(org, { force: true });
    expect(r2.every((r) => r.ok)).toBe(true);
    const rows = await q(org, "select channel, metric_name, dimension, sum(value)::int v, count(*)::int n from kmc.metrics_daily group by 1,2,3 order by 1,2,3");
    expect(rows).toContainEqual({ channel: "gsc", metric_name: "clicks", dimension: "", v: 8, n: 2 });
    expect(rows).toContainEqual({ channel: "ga4", metric_name: "sessions", dimension: "", v: 10, n: 1 });
    expect(rows).toContainEqual({ channel: "ga4", metric_name: "sessions_by_channel", dimension: "Organic Search", v: 7, n: 1 });
    expect(rows).toContainEqual({ channel: "google_ads", metric_name: "ad_spend_vnd", dimension: "", v: 150000, n: 1 });
    expect(rows).toContainEqual({ channel: "google_ads", metric_name: "clicks", dimension: "", v: 12, n: 1 });
    const gads = await q(org, "select health, last_error from kmc.integrations where provider = 'google_ads'");
    expect(gads[0].health).toBe("ok");
    expect(gads[0].last_error).toContain("787-483-0498");
    expect(gads[0].last_error).toContain("150.000 đ");
    const integ = await q(org, "select provider, health, last_sync_at is not null synced from kmc.integrations where provider in ('gsc','ga4') order by 1");
    expect(integ).toEqual([{ provider: "ga4", health: "ok", synced: true }, { provider: "gsc", health: "ok", synced: true }]);
    // not due again within 20 h
    expect(await syncGoogle(org)).toEqual([]);
    // permission error → health error, no throw, real last sync time kept
    vi.stubGlobal("fetch", async (url: string) =>
      String(url).includes("oauth2") ? new Response(JSON.stringify({ access_token: "t2", expires_in: 3600 })) : new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "no access" } }), { status: 403 }));
    const r3 = await syncGoogle(org, { force: true });
    expect(r3.every((r) => !r.ok && /PERMISSION_DENIED/.test(r.detail))).toBe(true);
    const after = await q(org, "select health, last_sync_at is not null synced from kmc.integrations where provider = 'gsc'");
    expect(after[0]).toEqual({ health: "error", synced: true });
  });
});

describe("Meta Ads (read-only)", () => {
  it("config needs token + numeric ad account id", () => {
    expect(metaConfigFromEnv({})).toBeNull();
    expect(metaConfigFromEnv({ META_ACCESS_TOKEN: "x", META_AD_ACCOUNT_ID: "abc" })).toBeNull();
    expect(metaConfigFromEnv({ META_ACCESS_TOKEN: "x", META_AD_ACCOUNT_ID: "act_1439239198376791" })).toEqual({ token: "x", adAccountId: "1439239198376791" });
  });

  it("imports 365 days first, then 30; writes meta_ads metrics; token only in header; errors recorded", async () => {
    delete process.env.META_ACCESS_TOKEN;
    const none = await syncMeta(org, { force: true });
    expect(none[0]).toMatchObject({ ok: false });
    process.env.META_ACCESS_TOKEN = "tok";
    process.env.META_AD_ACCOUNT_ID = "1439239198376791";
    const ranges: string[] = [];
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      const u = new URL(String(url));
      expect(u.searchParams.has("access_token")).toBe(false);
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (!u.pathname.endsWith("/insights")) return json({ name: "Công Ty Cổ Phần Cáp Chuyên Dụng BMT", currency: "VND", account_status: 1 });
      ranges.push(JSON.parse(u.searchParams.get("time_range")!).since);
      return json({ data: [
        { date_start: "2026-12-01", spend: "250000", impressions: "9000", clicks: "120", actions: [{ action_type: "lead", value: "2" }, { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "5" }] },
        { date_start: "2026-12-02", spend: "0", impressions: "0", clicks: "0" },
      ] });
    });
    const now = new Date("2026-12-07T08:00:00Z");
    expect((await syncMeta(org, { force: true, now }))[0].ok).toBe(true);
    expect((await syncMeta(org, { force: true, now }))[0].ok).toBe(true);
    expect(ranges).toEqual(["2025-12-07", "2026-11-07"]);
    const rows = await q(org, "select metric_name, sum(value)::int v, count(*)::int n from kmc.metrics_daily where channel = 'meta_ads' group by 1 order by 1");
    expect(rows).toEqual([
      { metric_name: "ad_spend_vnd", v: 250000, n: 1 }, { metric_name: "clicks", v: 120, n: 1 },
      { metric_name: "impressions", v: 9000, n: 1 }, { metric_name: "leads", v: 2, n: 1 }, { metric_name: "messages", v: 5, n: 1 },
    ]);
    const integ = await q(org, "select mode, health, last_error from kmc.integrations where provider = 'meta_ads'");
    expect(integ[0]).toMatchObject({ mode: "read", health: "ok" });
    expect(integ[0].last_error).toContain("250.000 đ");
    expect(await syncMeta(org, { now })).toEqual([]);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "Invalid OAuth access token", code: 190 } }), { status: 400 }));
    const bad = await syncMeta(org, { force: true });
    expect(bad[0].ok).toBe(false);
    expect(bad[0].detail).toContain("Invalid OAuth");
    expect((await q(org, "select health from kmc.integrations where provider = 'meta_ads'"))[0].health).toBe("error");
  });
});

/** Minimal SMTP server (no TLS) that records messages. */
function fakeSmtp(): Promise<{ port: number; messages: string[]; close: () => void }> {
  const messages: string[] = [];
  const server = net.createServer((s) => {
    let data = false; let buf = "";
    s.write("220 fake ESMTP\r\n");
    s.on("data", (chunk) => {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) {
          if (line === ".") { data = false; s.write("250 OK queued\r\n"); } else messages[messages.length - 1] += line + "\n";
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO") s.write("250-fake\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (cmd === "AUTH") s.write("235 ok\r\n");
        else if (cmd === "DATA") { messages.push(""); data = true; s.write("354 go\r\n"); }
        else if (cmd === "QUIT") { s.write("221 bye\r\n"); s.end(); }
        else s.write("250 OK\r\n");
      }
    });
  });
  return new Promise((res) => server.listen(0, "127.0.0.1", () => res({ port: (server.address() as net.AddressInfo).port, messages, close: () => server.close() })));
}

describe("Internal email (SMTP)", () => {
  it("not configured → nothing sent; configured → selected kinds emailed once, CEO report with KPIs, kill switch respected", async () => {
    expect(smtpConfigFromEnv({})).toBeNull();
    expect(smtpConfigFromEnv({ SMTP_USER: "a@ihn.vn", SMTP_PASS: "p" })).toMatchObject({ host: "smtppro.zoho.com", port: 465, from: "a@ihn.vn", requireTls: true });
    const ceo = (await q(org, "select id from kmc.users where email = 'ceo@test.vn'"))[0].id;
    await withOrg(ctxOf(org), async (c) => {
      await c.query(`insert into kmc.reports (org_id, report_type, report_date, data_as_of, body) values ($1,'ceo_daily','2026-12-06', now(), $2)`,
        [org, JSON.stringify({ data_as_of: "06/12 07:00", kpis: [{ key: "rfq", label: "Yêu cầu báo giá (tháng)", value: 3, unit: "count", source: "CRM" }, { key: "rev", label: "Doanh thu", value: null, unit: "vnd", source: "Đơn hàng" }], risks: [{ text: "Nguồn chưa đồng bộ: GA4", owner: "x", due: "x", link: "/" }] })]);
      await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) values
        ($1,$2::uuid,'ceo_report','Báo cáo CEO 06/12/2026','Báo cáo ngày đã sẵn sàng','/', 'report:2026-12-06:' || $2::text),
        ($1,$2::uuid,'market_brief','Không gửi email loại này','x','/', null)`, [org, ceo]);
    });
    expect(await emailNotifications(org)).toBe(0); // no SMTP env
    const m = await withOrg(ctxOf(org), (c) => renderEmail(c, { kind: "ceo_report", title: "Báo cáo CEO 06/12/2026", body: "x", link: "/", dedupe_key: `report:2026-12-06:${ceo}` }));
    expect(m.subject).toBe("[KAVIX] Báo cáo CEO 06/12/2026");
    expect(m.text).toContain("- Yêu cầu báo giá (tháng): 3 (CRM)");
    expect(m.text).toContain("- Doanh thu: N/A (Đơn hàng)");
    expect(m.text).toContain("Nguồn chưa đồng bộ: GA4");
    expect(m.text).toContain("https://kavix-mkt-center.vercel.app/");
    const xss = await withOrg(ctxOf(org), (c) => renderEmail(c, { kind: "lead_assigned", title: "<b>x</b>", body: "<script>", link: "/crm/leads/1", dedupe_key: null }));
    expect(xss.html).not.toContain("<script>");

    const smtp = await fakeSmtp();
    Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port), SMTP_USER: "noreply@ihn.vn", SMTP_PASS: "app-pass", SMTP_REQUIRE_TLS: "no" });
    try {
      await q(org, "update kmc.control_flags set active = true where scope = 'channel:email'");
      expect(await emailNotifications(org)).toBe(0); // kill switch
      await q(org, "update kmc.control_flags set active = false where scope = 'channel:email'");
      expect(await emailNotifications(org)).toBe(1);
      expect(await emailNotifications(org)).toBe(0); // at most once
      expect(smtp.messages).toHaveLength(1);
      const msg = smtp.messages[0];
      expect(msg).toContain("ceo@test.vn");
      expect(msg).toMatch(/Subject: =\?UTF-8\?|Subject: \[KAVIX\]/);
      const n = await q(org, "select kind, email_status from kmc.notifications order by kind");
      expect(n).toEqual([{ kind: "ceo_report", email_status: "sent" }, { kind: "market_brief", email_status: null }]);
      const integ = await q(org, "select mode, health from kmc.integrations where provider = 'email_internal'");
      expect(integ[0]).toEqual({ mode: "read", health: "ok" });

      // email_opt_out: người trong danh sách không nhận email, thông báo trong ứng dụng vẫn còn; người khác vẫn nhận
      await q(org, "insert into kmc.users (org_id, email, full_name, role, password_hash) values ($1,'tat.email@test.vn','Tắt email','admin','x')", [org]);
      await q(org, "insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'email_opt_out','[\"Tat.Email@test.vn\"]','approved','test')", [org]);
      await q(org, `insert into kmc.notifications (org_id, user_id, kind, title, body, link)
        select $1, id, 'lead_unassigned', 'Lead chờ nhận', 'x', '/crm/leads' from kmc.users where email in ('ceo@test.vn','tat.email@test.vn')`, [org]);
      expect(await emailNotifications(org)).toBe(1);
      expect(smtp.messages).toHaveLength(2);
      expect(smtp.messages[1]).toContain("ceo@test.vn");
      expect(smtp.messages[1]).not.toContain("tat.email@test.vn");
      const off = await q(org, "select n.email_status from kmc.notifications n join kmc.users u on u.id = n.user_id where u.email = 'tat.email@test.vn'");
      expect(off).toEqual([{ email_status: null }]);
    } finally {
      smtp.close();
    }
  });
});

describe("WordPress drafts on kavix.vn (draft-only mode)", () => {
  it("only with WP_DRAFTS_ON_PRODUCTION=yes; never publishes; refuses to reuse a published slug", async () => {
    expect(wpDraftConfig({ WP_PRODUCTION_URL: "https://kavix.vn", WP_PRODUCTION_USER: "kmc-ai", WP_PRODUCTION_APP_PASSWORD: "x" })).toBeNull();
    const posts: { id: number; slug: string; status: string }[] = [{ id: 7, slug: "trang-cu", status: "publish" }];
    const updated: number[] = [];
    const srv = await fakeServer((req, body, res) => {
      const u = new URL(req.url!, "http://x");
      res.setHeader("content-type", "application/json");
      if (req.method === "GET" && u.pathname === "/wp-json/wp/v2/posts") {
        res.end(JSON.stringify(posts.filter((p) => p.slug === u.searchParams.get("slug")).map((p) => ({ id: p.id, status: p.status, link: `https://kavix.vn/?p=${p.id}` }))));
        return;
      }
      const m = u.pathname.match(/^\/wp-json\/wp\/v2\/posts\/(\d+)$/);
      if (req.method === "POST" && m) {
        const p = posts.find((x) => x.id === Number(m[1]));
        if (!p) { res.statusCode = 404; res.end("{}"); return; }
        const b = JSON.parse(body);
        updated.push(p.id);
        if (b.status) p.status = b.status;
        res.end(JSON.stringify({ id: p.id, status: p.status, link: `https://kavix.vn/${p.slug}/` }));
        return;
      }
      if (req.method === "POST" && u.pathname === "/wp-json/wp/v2/posts") {
        const b = JSON.parse(body);
        const p = { id: posts.length + 100, slug: b.slug, status: b.status };
        posts.push(p);
        res.statusCode = 201;
        res.end(JSON.stringify({ id: p.id, status: p.status, link: `https://kavix.vn/?p=${p.id}` }));
        return;
      }
      res.statusCode = 404; res.end("{}");
    });
    try {
      const cfg = wpDraftConfig({ WP_DRAFTS_ON_PRODUCTION: "yes", WP_PRODUCTION_URL: srv.url + "/", WP_PRODUCTION_USER: "kmc-ai", WP_PRODUCTION_APP_PASSWORD: "x" });
      expect(cfg).toMatchObject({ environment: "production", draftOnly: true });
      await expect(upsertPost(cfg!, { slug: "bai-moi", title: "T", html: "<p>x</p>", status: "publish" })).rejects.toThrow(/chỉ-bản-nháp/);
      await expect(upsertPost(cfg!, { slug: "trang-cu", title: "T", html: "<p>x</p>", status: "draft" })).rejects.toThrow(/đã có bài publish/);
      const r = await upsertPost(cfg!, { slug: "bai-moi", title: "T", html: "<p>x</p>", status: "draft" });
      expect(r).toMatchObject({ status: "draft", reconciled: false });
      const again = await upsertPost(cfg!, { slug: "bai-moi", title: "T", html: "<p>x</p>", status: "draft" });
      expect(again).toMatchObject({ id: r.id, reconciled: true });
      expect(updated).toEqual([r.id]); // the existing draft receives the new text, no duplicate post
      expect(posts.filter((p) => p.status === "publish").map((p) => p.slug)).toEqual(["trang-cu"]);
      // Live publishing (Author account, WP_ALLOW_PRODUCTION): the existing draft is published in place, no second post.
      const live = { ...cfg!, draftOnly: false };
      const pub = await upsertPost(live, { slug: "bai-moi", title: "T2", html: "<p>y</p>", status: "publish" });
      expect(pub).toMatchObject({ id: r.id, status: "publish", reconciled: true });
      expect(posts.filter((p) => p.slug === "bai-moi")).toHaveLength(1);
    } finally {
      await srv.close();
    }
  });
});

describe("Website form payload from WordPress", () => {
  it("accepts utm as [] (PHP json_encode of an empty array) and as an object", () => {
    const base = { event_id: "cf7-483-abcdef", form: "rfq", contact_name: "A", phone: "0900000000", email: null, consent: false };
    expect(InboundLeadSchema.parse({ ...base, utm: [] }).utm).toEqual({});
    expect(InboundLeadSchema.parse({ ...base, utm: { utm_source: "google" } }).utm).toEqual({ utm_source: "google" });
    expect(() => InboundLeadSchema.parse({ ...base, utm: ["x"] })).toThrow();
  });
});
