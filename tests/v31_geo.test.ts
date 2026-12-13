import { describe, it, expect } from "vitest";
import { normProvince, metaFindRegions, metaSetAdsetRegions } from "@/v31/ads/meta_messages";

const cfg = { token: "t", canWrite: true } as never;
const json = (b: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b }) as unknown as Response;

describe("khu vực quảng cáo Meta", () => {
  it("chuẩn hóa tên tỉnh", () => {
    expect(normProvince("Hà Nội")).toBe(normProvince("Hanoi"));
    expect(normProvince("Bắc Ninh")).toBe(normProvince("Bac Ninh Province"));
    expect(normProvince("Ninh Bình")).not.toBe(normProvince("Ninh Thuận"));
  });
  it("chỉ nhận vùng khớp đúng tên", async () => {
    const f = (async (u: URL) => {
      const q = u.searchParams.get("q");
      if (q === "Ninh Bình") return json({ data: [{ key: "1", name: "Ninh Thuan", type: "region", country_code: "VN" }, { key: "2", name: "Ninh Binh", type: "region", country_code: "VN" }] });
      return json({ data: [{ key: "9", name: "Somewhere", type: "region", country_code: "VN" }] });
    }) as unknown as typeof fetch;
    const r = await metaFindRegions(cfg, ["Ninh Bình", "Xyz"], f);
    expect(r.found).toEqual([{ name: "Ninh Bình", key: "2", meta_name: "Ninh Binh" }]);
    expect(r.missing).toEqual(["Xyz"]);
  });
  it("đổi khu vực, giữ nguyên phần đối tượng khác", async () => {
    let posted: Record<string, unknown> | null = null;
    const f = (async (u: URL, init: RequestInit) => {
      if (init.method === "GET") return json({ targeting: { geo_locations: { countries: ["VN"] }, age_min: 23, custom_audiences: [{ id: "a" }], excluded_custom_audiences: [{ id: "x" }] } });
      posted = JSON.parse(new URLSearchParams(String(init.body)).get("targeting")!);
      return json({ success: true });
    }) as unknown as typeof fetch;
    const r = await metaSetAdsetRegions(cfg, "123456", ["2", "3"], f);
    expect(posted).toEqual({ geo_locations: { regions: [{ key: "2" }, { key: "3" }], location_types: ["home", "recent"] }, age_min: 23, custom_audiences: [{ id: "a" }], excluded_custom_audiences: [{ id: "x" }] });
    expect(r.before).toEqual({ countries: ["VN"] });
  });
});
