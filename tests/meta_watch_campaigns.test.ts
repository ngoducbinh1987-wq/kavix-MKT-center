/* CEO 17/12/2026: KMC theo dõi trạng thái quảng cáo của nhiều chiến dịch tin nhắn (watch_campaign_ids). */
import { describe, it, expect } from "vitest";
import { watchedCampaignAds } from "@/v31/ads/runner";
import type { MetaAdsConfig } from "@/v31/ads/meta";

const cfg: MetaAdsConfig = { token: "t", adAccountId: "1439239198376791", pageId: "1181988001674929", pageToken: "pt", canWrite: true };

function fake(failId?: string) {
  const seen: string[] = [];
  const f = (async (url: URL | string) => {
    const path = new URL(String(url)).pathname.replace(/^\/v\d+\.\d+\//, "");
    const id = path.split("/")[0];
    seen.push(id);
    if (id === failId) return new Response(JSON.stringify({ error: { message: "lỗi thử" } }), { status: 400 });
    return Response.json({ data: [{ id: `ad-${id}`, name: `Mẫu ${id}`, effective_status: "ACTIVE", configured_status: "ACTIVE" }] });
  }) as typeof fetch;
  return { f, seen };
}

describe("Theo dõi nhiều chiến dịch tin nhắn", () => {
  it("gộp quảng cáo của mọi chiến dịch được theo dõi", async () => {
    const { f, seen } = fake();
    const r = await watchedCampaignAds(cfg, ["23861287464920797", "23861346474040797"], f);
    expect(seen).toEqual(["23861287464920797", "23861346474040797"]);
    expect(Array.isArray(r) && r.map((a) => a.id)).toEqual(["ad-23861287464920797", "ad-23861346474040797"]);
  });
  it("một chiến dịch lỗi vẫn giữ số của chiến dịch còn lại", async () => {
    const { f } = fake("23861346474040797");
    const r = await watchedCampaignAds(cfg, ["23861287464920797", "23861346474040797"], f);
    expect(Array.isArray(r) && r.length).toBe(1);
  });
  it("tất cả lỗi thì trả về lỗi", async () => {
    const { f } = fake("23861287464920797");
    const r = await watchedCampaignAds(cfg, ["23861287464920797"], f);
    expect(r).toHaveProperty("error");
  });
});
