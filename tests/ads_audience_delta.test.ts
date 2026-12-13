/* 0050 — Đồng bộ tệp quảng cáo Meta theo phần thay đổi (CEO 13/12/2026 22:57). Meta là máy chủ giả, không gọi ra ngoài. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { closePool } from "@/lib/db";
import { resetDb, asOwner } from "./helpers";
import { syncAudiencesDelta, type AudienceSyncState } from "@/v31/ads/meta_messages";
import type { MetaAdsConfig } from "@/v31/ads/meta";
import type { PoolClient } from "pg";

const cfg: MetaAdsConfig = { token: "t", adAccountId: "1439239198376791", pageId: "1181988001674929", pageToken: "pt", canWrite: true };
const au = { seed: "20001", exclude: "20002" };
let orgId: string;

function fakeMeta(failPath?: string) {
  const calls: { method: string; path: string; n: number }[] = [];
  const f = (async (url: URL | string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname.replace(/^\/v\d+\.\d+\//, "");
    const body = new URLSearchParams(String(init?.body ?? ""));
    const n = JSON.parse(body.get("payload") ?? '{"data":[]}').data.length;
    calls.push({ method: init?.method ?? "GET", path, n });
    if (failPath && path.endsWith(failPath)) return new Response(JSON.stringify({ error: { message: "lỗi giả" } }), { status: 400 });
    return Response.json({ num_received: n });
  }) as typeof fetch;
  return { f, calls };
}
const add = (phone: string) => asOwner(orgId, (c) => c.query(
  `insert into kmc.customer_master (org_id, ma_kh, phone, phone_type, customer_group, fb_use, update_source)
   values ($1, kmc.next_ma_kh(), $2, 'Di động', 'Nhà thầu / thương mại PCCC', 'Có', 'Nhập data gốc')`, [orgId, phone]));
const run = (prev: AudienceSyncState, now: Date, f: typeof fetch) => asOwner(orgId, (c) => syncAudiencesDelta(c as unknown as PoolClient, orgId, cfg, au, prev, now, f));
const synced = (key: string) => asOwner(orgId, async (c) => Number((await c.query("select count(*) from kmc.ad_audience_synced where audience_key = $1", [key])).rows[0].count));
const want = (key: string) => asOwner(orgId, async (c) => Number((await c.query("select count(*) from kmc.ad_audience_hashes($1)", [key])).rows[0].count));

beforeAll(async () => {
  orgId = await resetDb();
  for (const p of ["0911000001", "0911000002", "0911000003"]) await add(p);
  await asOwner(orgId, (c) => c.query("insert into kmc.customer_exclusions (phone, reason) values ('0911000009', 'Đã mua Heizka')"));
});
afterAll(async () => { await closePool(); });

describe("Đồng bộ tệp Meta theo phần thay đổi", () => {
  const t0 = new Date("2026-12-14T00:00:00Z");
  let st: AudienceSyncState = {};
  it("lần đầu (chưa có danh sách đã gửi) → gửi toàn bộ một lần", async () => {
    const { f, calls } = fakeMeta();
    st = await run({}, t0, f);
    expect(calls.map((c) => c.path)).toEqual(["20001/usersreplace", "20002/usersreplace"]);
    expect(st).toMatchObject({ full_at: t0.toISOString(), last: { mode: "full" }, exclude: 1 });
    expect(await synced("seed")).toBe(await want("seed"));
  });
  it("không có gì đổi → không gọi Meta, trạng thái giữ nguyên", async () => {
    const { f, calls } = fakeMeta();
    const next = await run(st, new Date(t0.getTime() + 3600_000), f);
    expect(calls).toHaveLength(0);
    expect(next).toEqual(st);
  });
  it("thêm 1 khách → chỉ gửi 1 số mới (POST users), không gửi lại cả tệp", async () => {
    await add("0911000004");
    const { f, calls } = fakeMeta();
    st = await run(st, new Date(t0.getTime() + 2 * 3600_000), f);
    expect(calls).toEqual([{ method: "POST", path: "20001/users", n: 1 }]);
    expect(st.last).toEqual({ mode: "delta", added: 1, removed: 0 });
    expect(st.full_at).toBe(t0.toISOString());
  });
  it("khách chuyển sang đã mua Heizka → gỡ khỏi tệp khách (DELETE users) và thêm vào tệp loại trừ", async () => {
    await asOwner(orgId, (c) => c.query("insert into kmc.customer_exclusions (phone, reason) values ('0911000002', 'Đã mua Heizka')"));
    const { f, calls } = fakeMeta();
    st = await run(st, new Date(t0.getTime() + 3 * 3600_000), f);
    expect(calls).toEqual([{ method: "DELETE", path: "20001/users", n: 1 }, { method: "POST", path: "20002/users", n: 1 }]);
    expect(st.last).toEqual({ mode: "delta", added: 1, removed: 1 });
    expect(await synced("seed")).toBe(await want("seed"));
  });
  it("Meta lỗi → báo lỗi, danh sách đã gửi không đổi để nhịp sau làm lại", async () => {
    await add("0911000005");
    const before = await synced("seed");
    const { f } = fakeMeta("/users");
    await expect(run(st, new Date(t0.getTime() + 4 * 3600_000), f)).rejects.toThrow(/lỗi giả/);
    expect(await synced("seed")).toBe(before);
    const ok = fakeMeta();
    st = await run(st, new Date(t0.getTime() + 5 * 3600_000), ok.f);
    expect(ok.calls).toEqual([{ method: "POST", path: "20001/users", n: 1 }]);
  });
  it("quá 7 ngày → gửi toàn bộ một lần để đối chiếu", async () => {
    const { f, calls } = fakeMeta();
    const later = new Date(t0.getTime() + 8 * 86400_000);
    st = await run(st, later, f);
    expect(calls.map((c) => c.path)).toEqual(["20001/usersreplace", "20002/usersreplace"]);
    expect(st.full_at).toBe(later.toISOString());
  });
});
