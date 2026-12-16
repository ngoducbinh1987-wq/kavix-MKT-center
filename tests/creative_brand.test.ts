/* V4.3 P9: màu nhấn theo dòng sản phẩm (CEO duyệt 16/12/2026: F120 RAL 2004, HOMESAFE RAL 6037, CTRL RAL 7001). */
import { describe, it, expect } from "vitest";
import { brandColors, productLineOf, type BrandKit } from "@/creative/brand";

const LINES = [
  { line: "Cáp chống cháy", sku_prefix: "F120-", ral: "RAL 2004", hex: "#de5306", hex_source: "test" },
  { line: "KAVIX HOMESAFE", sku_prefix: "HOME-", ral: "RAL 6037", hex: "#008c27", hex_source: "test" },
  { line: "Cáp điều khiển", sku_prefix: "CTRL-", ral: "RAL 7001", hex: "#8e969d", hex_source: "test" },
];
const kit = (status: "active" | "draft", lines = LINES): BrandKit => ({
  version: 2, status, label: "brand-v2",
  spec: { logo: { note: "", file_in_repo: "", min_width_px: 140, clear_space_ratio: 0.25 },
    colors: { brand_official: null, logo_sampled: { dark: "#222224", green: "#3dba57", note: "" }, product_reference: [], product_lines: lines },
    typography: { family: "Be Vietnam Pro", license: "OFL", weights: [], note: "" }, tone: "", cta: [], safe_area_ratio: 0.06, forbidden: [] },
});

describe("Màu theo dòng sản phẩm", () => {
  it("chọn màu nhấn theo tiền tố SKU khi bộ nhận diện đang dùng", () => {
    expect(brandColors(kit("active"), "F120-KV15S2LZ")).toMatchObject({ accent: "#de5306", official: true, dark: "#222224" });
    expect(brandColors(kit("active"), "home-x").accent).toBe("#008c27");
    expect(brandColors(kit("active"), "CTRL-2C14S").accent).toBe("#8e969d");
  });
  it("không SKU / SKU lạ / bản nháp → màu logo tạm, không coi là chính thức", () => {
    expect(brandColors(kit("active"), null)).toMatchObject({ accent: "#3dba57", official: false });
    expect(brandColors(kit("active"), "XYZ-1")).toMatchObject({ accent: "#3dba57", official: false });
    expect(brandColors(kit("draft"), "F120-KV15S2LZ")).toMatchObject({ accent: "#3dba57", official: false });
  });
  it("HEX sai định dạng bị bỏ qua", () => {
    expect(productLineOf(kit("active", [{ ...LINES[0], hex: "cam" }]), "F120-A")).toBeNull();
  });
});
