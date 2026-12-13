/* KMC V3.1 — chiến dịch tin nhắn Meta (nhà thầu & NCC PCCC). Không cần Postgres; Meta là máy chủ giả (không gọi ra ngoài, không chi tiền). */
import { describe, it, expect } from "vitest";
import type { PoolClient } from "pg";
import { normalizeVnPhone, hashPhone, validateMessagesPlan, metaCreateMessagesCampaign, metaAddMessagesAds, metaReplaceAudienceHashes, ensureMetaAudiences, messagesDailyTotal, type MetaMessagesPlan } from "@/v31/ads/meta_messages";
import { pcccMessagesPlan, messagesSummary } from "@/v31/ads/meta_messages_library";
import { findMessagingWaste } from "@/v31/ads/waste";
import type { MetaAdsConfig } from "@/v31/ads/meta";

const cfg: MetaAdsConfig = { token: "t", adAccountId: "1439239198376791", pageId: "1181988001674929", pageToken: "pt", canWrite: true };

function fakeMeta(fail?: (path: string, body: URLSearchParams | null) => string | null) {
  const calls: { method: string; path: string; body: Record<string, string> }[] = [];
  let n = 100000;
  const f = (async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url)); const path = u.pathname.replace(/^\/v\d+\.\d+\//, "");
    const body = init?.body instanceof FormData ? null : init?.body ? new URLSearchParams(String(init.body)) : null;
    calls.push({ method: init?.method ?? "GET", path, body: body ? Object.fromEntries(body) : Object.fromEntries(u.searchParams) });
    const err = fail?.(path, body);
    if (err) return new Response(JSON.stringify({ error: { message: err } }), { status: 400 });
    if (path.endsWith("/adimages")) return Response.json({ images: { x: { hash: "imghash" } } });
    if (path.endsWith("/users")) return Response.json({ num_received: JSON.parse(body!.get("payload")!).data.length });
    if ((init?.method ?? "GET") === "GET" && u.searchParams.get("fields") === "status") return Response.json({ status: { video_status: "ready" } });
    if ((init?.method ?? "GET") === "GET") return Response.json({ id: "1181988001674929", access_token: "pt" });
    return Response.json({ id: String(++n) });
  }) as typeof fetch;
  return { f, calls };
}

const withAud = (p: MetaMessagesPlan): MetaMessagesPlan => ({ ...p, audiences: { seed: "201", exclude: "202", lookalike: "203" } });

describe("Meta tin nhắn — dữ liệu khách", () => {
  it("chuẩn hóa số di động VN theo chuẩn Meta, bỏ số bàn", () => {
    expect(normalizeVnPhone("0986 497 465")).toBe("84986497465");
    expect(normalizeVnPhone("+84986497465")).toBe("84986497465");
    expect(normalizeVnPhone("02838102786")).toBeNull();
    expect(hashPhone("84986497465")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("Meta tin nhắn — kế hoạch", () => {
  it("kế hoạch CEO 11/12: 75.000 đ/ngày, 2 nhóm, 3 mẫu, có video và ảnh, có hotline", () => {
    const p = pcccMessagesPlan();
    expect(messagesDailyTotal(p)).toBe(75_000);
    expect(p.ads.filter((a) => a.kind === "video")).toHaveLength(1);
    for (const a of p.ads) expect(a.message).toContain("0965 639 719");
    expect(() => validateMessagesPlan(p, false)).not.toThrow();
    expect(() => validateMessagesPlan(p, true)).toThrow(/loại trừ/);
    expect(messagesSummary(p)).toContain("75.000 đ/ngày");
  });
  it("chặn media ngoài kavix.vn / kavix-mkt-center", () => {
    const p = pcccMessagesPlan(); p.ads[1].mediaUrl = "https://example.com/a.jpg";
    expect(() => validateMessagesPlan(p, false)).toThrow(/phải thuộc/);
  });
});

describe("Meta tin nhắn — tạo chiến dịch (giả lập)", () => {
  it("đưa media lên trước, chiến dịch TẠM DỪNG, nhóm tối ưu tin nhắn, có loại trừ", async () => {
    const { f, calls } = fakeMeta();
    const r = await metaCreateMessagesCampaign(cfg, withAud(pcccMessagesPlan()), f, { fetchImage: async () => Buffer.from("jpg"), fetchVideo: async () => Buffer.from("mp4"), sleep: async () => {} });
    const camp = calls.find((c) => c.path.endsWith("/campaigns"))!;
    expect(camp.body).toMatchObject({ objective: "OUTCOME_ENGAGEMENT", status: "PAUSED" });
    const firstCamp = calls.indexOf(camp);
    expect(calls.findIndex((c) => c.path.endsWith("/advideos"))).toBeLessThan(firstCamp);
    const sets = calls.filter((c) => c.path.endsWith("/adsets"));
    expect(sets.map((s) => s.body.daily_budget)).toEqual(["26000", "49000"]);
    for (const s of sets) {
      expect(s.body).toMatchObject({ optimization_goal: "CONVERSATIONS", destination_type: "MESSENGER" });
      expect(JSON.parse(s.body.targeting).excluded_custom_audiences).toEqual([{ id: "202" }]);
    }
    expect(JSON.parse(sets[1].body.targeting).custom_audiences).toEqual([{ id: "203" }]);
    const cr = calls.filter((c) => c.path.endsWith("/adcreatives")).map((c) => JSON.parse(c.body.object_story_spec));
    expect(cr[0].video_data.call_to_action.type).toBe("MESSAGE_PAGE");
    expect(cr[1].link_data.call_to_action.value.app_destination).toBe("MESSENGER");
    expect(r.adsets.flatMap((s) => s.ads)).toHaveLength(6);
  });
  it("CEO 13/12: nhóm tệp khách luôn chạy thêm tệp Đã nhắn Fanpage – 90 ngày; nhóm tương tự giữ nguyên", async () => {
    const { f, calls } = fakeMeta();
    const p = withAud(pcccMessagesPlan()); p.audiences!.messaged = "204";
    await metaCreateMessagesCampaign(cfg, p, f, { fetchImage: async () => Buffer.from("jpg"), fetchVideo: async () => Buffer.from("mp4"), sleep: async () => {} });
    const sets = calls.filter((c) => c.path.endsWith("/adsets")).map((s) => JSON.parse(s.body.targeting));
    expect(sets[0].custom_audiences).toEqual([{ id: "201" }, { id: "204" }]);
    expect(sets[1].custom_audiences).toEqual([{ id: "203" }]);
    for (const t of sets) expect(t.excluded_custom_audiences).toEqual([{ id: "202" }]);
  });
  it("lỗi media → chưa tạo chiến dịch", async () => {
    const { f, calls } = fakeMeta((p) => (p.endsWith("/advideos") ? "video lỗi" : null));
    await expect(metaCreateMessagesCampaign(cfg, withAud(pcccMessagesPlan()), f, { fetchImage: async () => Buffer.from("x"), fetchVideo: async () => Buffer.from("mp4"), sleep: async () => {} })).rejects.toThrow(/video/);
    expect(calls.some((c) => c.path.endsWith("/campaigns"))).toBe(false);
  });
});

describe("Meta tin nhắn — đối tượng", () => {
  const db = (rows: Record<string, string[]>) => ({ query: async (_q: string, p: string[]) => ({ rows: (rows[p[0]] ?? []).map((h) => ({ member_hash: h })) }) }) as unknown as PoolClient;
  const H = (n: number) => hashPhone(`8498${String(n).padStart(7, "0")}`);
  it("tạo tệp khách + loại trừ, chỉ gửi mã băm, rồi tạo tương tự 1% VN", async () => {
    const { f, calls } = fakeMeta();
    const st = await ensureMetaAudiences(db({ seed: [H(1), H(2)], exclude: [H(3)] }), "org", cfg, {}, f);
    expect(st).toMatchObject({ uploaded: { seed: 2, exclude: 1 }, last_error: null });
    expect(st.seed && st.exclude && st.lookalike).toBeTruthy();
    const up = calls.filter((c) => c.path.endsWith("/users")).map((c) => JSON.parse(c.body.payload));
    expect(up[0]).toEqual({ schema: "PHONE", data: [H(1), H(2)] });
    expect(JSON.stringify(calls)).not.toContain("84980000001");
    const lal = calls.find((c) => c.body.subtype === "LOOKALIKE")!;
    expect(JSON.parse(lal.body.lookalike_spec)).toEqual({ ratio: 0.01 });
  });
  it("tệp nguồn chưa xử lý xong → giữ tiến độ, nhịp sau chỉ thử lại phần thiếu", async () => {
    const a = fakeMeta((p, b) => (b?.get("subtype") === "LOOKALIKE" ? "Nguồn quá nhỏ" : null));
    const st = await ensureMetaAudiences(db({ seed: [H(1)], exclude: [H(3)] }), "org", cfg, {}, a.f);
    expect(st.lookalike).toBeUndefined(); expect(st.last_error).toMatch(/quá nhỏ/);
    const b = fakeMeta();
    const st2 = await ensureMetaAudiences(db({ seed: [H(1)], exclude: [H(3)] }), "org", cfg, st, b.f);
    expect(st2.lookalike).toBeTruthy();
    expect(b.calls.filter((c) => c.path.endsWith("/users"))).toHaveLength(0);
  });
});

describe("Luật msg-v1", () => {
  const r = (id: string, spend: number, conv: number, adset = "s1", paused = false) => ({ id, name: id, adset, spend, conversations: conv, paused });
  it("dừng mẫu tiêu nhiều mà 0 tin nhắn, không dừng mẫu cuối của nhóm", () => {
    expect(findMessagingWaste([r("a", 200_000, 0), r("b", 100_000, 4)]).map((x) => x.row.id)).toEqual(["a"]);
    expect(findMessagingWaste([r("a", 200_000, 0)])).toHaveLength(0);
  });
  it("dừng mẫu đắt gấp > 2 lần mẫu tốt nhất", () => {
    const f = findMessagingWaste([r("tot", 150_000, 10), r("dat", 300_000, 4), r("vua", 160_000, 6)]);
    expect(f.map((x) => x.row.id)).toEqual(["dat"]);
  });
});

describe("Meta tin nhắn — thay video lỗi", () => {
  const ad = { ...pcccMessagesPlan().ads[0], name: "M1b Video", mediaUrl: "https://kavix-mkt-center.vercel.app/ads-media/kavix-cap-chong-chay-4x5-v2.mp4" };
  it("video Meta báo error → dừng, không tạo quảng cáo", async () => {
    const { f, calls } = fakeMeta();
    const bad = (async (u: URL | string, i?: RequestInit) => {
      const fl = new URL(String(u)).searchParams.get("fields");
      if (fl === "status") return Response.json({ status: { video_status: "error", processing_phase: { status: "complete" } } });
      if (fl === "campaign_id") return Response.json({ campaign_id: "30001" });
      return f(u, i);
    }) as typeof fetch;
    await expect(metaAddMessagesAds(cfg, { type: "messages_add_ads", campaign_id: "30001", adset_ids: ["30002"], ads: [ad] }, bad, { fetchImage: async () => Buffer.from("x"), fetchVideo: async () => Buffer.from("v"), sleep: async () => {} })).rejects.toThrow(/không xử lý được video/);
    expect(calls.some((c) => c.path.endsWith("/ads"))).toBe(false);
  });
  it("nhóm khác chiến dịch → chặn", async () => {
    const { f } = fakeMeta();
    const g = (async (u: URL | string, i?: RequestInit) => (new URL(String(u)).searchParams.get("fields") === "campaign_id" ? Response.json({ campaign_id: "99999" }) : f(u, i))) as typeof fetch;
    await expect(metaAddMessagesAds(cfg, { type: "messages_add_ads", campaign_id: "30001", adset_ids: ["30002"], ads: [ad] }, g)).rejects.toThrow(/không thuộc/);
  });
  it("thêm video vào từng nhóm và dừng quảng cáo lỗi", async () => {
    const { f, calls } = fakeMeta();
    const g = (async (u: URL | string, i?: RequestInit) => (new URL(String(u)).searchParams.get("fields") === "campaign_id" ? Response.json({ campaign_id: "30001" }) : f(u, i))) as typeof fetch;
    const r = await metaAddMessagesAds(cfg, { type: "messages_add_ads", campaign_id: "30001", adset_ids: ["30002", "30003"], ads: [ad], pause_ad_ids: ["40001", "40002"] }, g, { fetchImage: async () => Buffer.from("x"), fetchVideo: async () => Buffer.from("v"), sleep: async () => {} });
    expect(r.ads).toHaveLength(2);
    expect(calls.filter((c) => c.body.status === "PAUSED").map((c) => c.path)).toEqual(["40001", "40002"]);
  });
});

describe("Meta tin nhắn — thay toàn bộ tệp", () => {
  it("usersreplace theo lô, cờ lô cuối, chỉ mã băm", async () => {
    const { f, calls } = fakeMeta();
    const hs = Array.from({ length: 12_000 }, (_, i) => hashPhone(`8498${String(i).padStart(7, "0")}`));
    await metaReplaceAudienceHashes(cfg, "20001", hs, f);
    const rs = calls.filter((c) => c.path.endsWith("/usersreplace")).map((c) => JSON.parse(c.body.session));
    expect(rs.map((s) => [s.batch_seq, s.last_batch_flag])).toEqual([[1, false], [2, true]]);
    expect(new Set(rs.map((s) => s.session_id)).size).toBe(1);
    await expect(metaReplaceAudienceHashes(cfg, "20001", ["84986497465"], f)).rejects.toThrow(/mã băm/);
  });
});

describe("Meta hộp thư → lead CRM (SOP-06)", () => {
  it("hội thoại có tin của khách thành lead; lấy số điện thoại trong tin; bỏ hội thoại chỉ có tin của trang", async () => {
    const { conversationToLead, metaPageConversations } = await import("@/v31/ads/meta_inbox");
    const page = cfg.pageId!;
    const cv = { id: "t_1", updated_time: "2026-12-13T02:00:00+0000", participants: { data: [{ id: page, name: "Kavix" }, { id: "u1", name: "Anh Hùng" }] },
      messages: { data: [{ id: "m2", message: "SĐT em 0986.497.465, báo giá cáp 2x1.5", created_time: "2026-12-13T02:01:00+0000", from: { id: "u1" } },
        { id: "m1", message: "Chào anh", created_time: "2026-12-13T01:59:00+0000", from: { id: page } }] } };
    expect(conversationToLead(cv, page)).toMatchObject({ event_id: "meta_msg:t_1", form: "contact", contact_name: "Anh Hùng", phone: "0986497465", utm: { utm_medium: "messenger" } });
    expect(conversationToLead({ ...cv, messages: { data: [cv.messages.data[1]] } }, page)).toBeNull();
    const deny = (async () => new Response(JSON.stringify({ error: { message: "(#200) Requires pages_messaging permission", code: 200 } }), { status: 403 })) as unknown as typeof fetch;
    await expect(metaPageConversations(cfg, new Date(0), deny)).rejects.toThrow(/Thiếu quyền đọc tin nhắn/);
    const ok = (async () => Response.json({ data: [cv, { ...cv, id: "t_old", updated_time: "2026-01-01T00:00:00+0000" }], paging: { next: "https://graph.facebook.com/x" } })) as unknown as typeof fetch;
    expect((await metaPageConversations(cfg, new Date("2026-12-01"), ok)).map((x) => x.id)).toEqual(["t_1"]);
  });
});

describe("Tài khoản Meta cho A01 (13/12/2026: balance không phải số dư)", () => {
  it("diễn giải spend_cap − amount_spent là phần còn lại; balance là chi chưa thanh toán", async () => {
    const { metaAccountView } = await import("@/v32/tools");
    const v = metaAccountView({ at: "2026-12-13T04:27:00Z", balance: "25531", spend_cap: "820033", amount_spent: "145878", currency: "VND", account_status: 1, funding_source_details: { type: 1 } })!;
    expect(v.con_lai_truoc_gioi_han).toBe(674155);
    expect(v.chi_chua_thanh_toan).toBe(25531);
    expect(v.trang_thai).toBe("đang hoạt động");
    expect(metaAccountView({ spend_cap: "0", amount_spent: "1000" })!.con_lai_truoc_gioi_han).toMatch(/chưa xác định/);
    expect(metaAccountView(null)).toBeNull();
  });
});
