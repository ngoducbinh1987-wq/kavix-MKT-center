/* Mô tả hàng hóa cho Bảng giá Kavix, lấy từ MES (CEO 15/12/2026 00:37). Mẫu:
   "Cáp tín hiệu chống cháy, chống nhiễu KAVIX F120 2×0,75 mm²" · Kết cấu: CU / Silicone Resin Ceramic Composite / AL-PET / LSZH · Đóng gói: 500 m/cuộn.
   Mã vật liệu MES lạ → ghi nguyên mã (không đoán); thiếu dữ liệu → "chưa xác định". */
const CONDUCTOR: Record<string, string> = { BC: "CU", CU: "CU", TC: "CU mạ thiếc" };
const INSULATION: Record<string, string> = { SIL: "Silicone Resin Ceramic Composite" };

export interface MesSpec { cores?: number; shield?: boolean; conductor_mat?: string; insulation?: string; sheath?: string; m_per_pack?: number; [k: string]: unknown }
export interface GoodsDesc { title: string; structure: string; packing: string }

export function describeGoods(sku: string, name: string | null, spec: MesSpec | null): GoodsDesc {
  const s = spec ?? {};
  const sec = /x\s*(\d+(?:[.,]\d+)?)\s*mm/i.exec(name ?? "")?.[1]?.replace(".", ",") ?? null;
  const cores = s.cores ?? (Number(/(\d+)\s*lõi/i.exec(name ?? "")?.[1]) || null);
  const shield = typeof s.shield === "boolean" ? s.shield : /không chống nhiễu/i.test(name ?? "") ? false : /chống nhiễu/i.test(name ?? "") ? true : null;
  const size = cores && sec ? `${cores}×${sec} mm²` : "quy cách chưa xác định";
  const mat = (m: unknown, map: Record<string, string>) => (typeof m === "string" && m ? map[m.toUpperCase()] ?? m : "chưa xác định");
  const packing = s.m_per_pack ? `${s.m_per_pack} m/cuộn` : "chưa xác định";
  if (/^HOME-/.test(sku)) {
    // Dây điện dân dụng KAVIX HOMESAFE (CEO 18/12/2026): "Dây điện dân dụng, cách điện silicone Composite KAVIX HOMESAFE 1×0,75 mm²"
    const ins = typeof s.insulation === "string" ? s.insulation.toUpperCase() : "";
    const insVi = ins === "SIL" ? "cách điện silicone Composite" : ins ? `cách điện ${s.insulation}` : "cách điện chưa xác định";
    const sheath = typeof s.sheath === "string" && s.sheath && s.sheath !== "Không" ? [s.sheath] : [];
    return { title: `Dây điện dân dụng, ${insVi} KAVIX HOMESAFE ${size}`, structure: [mat(s.conductor_mat, CONDUCTOR), mat(s.insulation, INSULATION), ...sheath].join(" / "), packing };
  }
  const fire = /^F(\d+)-/.exec(sku)?.[1];
  const title = `Cáp tín hiệu chống cháy${shield === true ? ", chống nhiễu" : shield === false ? ", không chống nhiễu" : ""} KAVIX${fire ? ` F${fire}` : ""} ${size}`;
  const layers = [mat(s.conductor_mat, CONDUCTOR), mat(s.insulation, INSULATION), ...(shield ? ["AL-PET"] : []), typeof s.sheath === "string" && s.sheath ? s.sheath : "chưa xác định"];
  return { title, structure: layers.join(" / "), packing };
}
