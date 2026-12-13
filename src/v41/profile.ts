/* KMC 4.1 — Hồ sơ khách trong hội thoại (đặc tả §V). Mỗi trường có trạng thái: confirmed (khách nói/ghi rõ), inferred (suy luận),
   unknown (chưa có). Quy tắc gộp (thuần): suy luận KHÔNG BAO GIỜ đè dữ liệu đã xác nhận; xác nhận mới đè xác nhận cũ (khách sửa). */
import { normalizePhone } from "@/core/dealer/normalize";

export const SLOTS = ["ten_khach", "ten_cong_ty", "so_dien_thoai", "ma_so_thue", "loai_khach", "vai_tro", "san_pham", "quy_cach", "so_luong",
  "thoi_diem_lay_hang", "du_an", "giai_doan_du_an", "khu_vuc", "muc_do_tiem_nang", "tam_ly", "buoc_tiep_theo"] as const;
export type Slot = typeof SLOTS[number];
export const SLOT_VI: Record<Slot, string> = {
  ten_khach: "Tên khách", ten_cong_ty: "Công ty", so_dien_thoai: "Số điện thoại", ma_so_thue: "MST", loai_khach: "Loại khách", vai_tro: "Vai trò mua hàng",
  san_pham: "Chủng loại", quy_cach: "Quy cách", so_luong: "Số lượng", thoi_diem_lay_hang: "Thời điểm lấy hàng", du_an: "Dự án", giai_doan_du_an: "Giai đoạn dự án",
  khu_vuc: "Khu vực", muc_do_tiem_nang: "Mức tiềm năng", tam_ly: "Tâm lý (suy luận)", buoc_tiep_theo: "Bước tiếp theo",
};
export const LOAI_KHACH = ["nha_thau_pccc", "nha_thau_me", "tu_van_thiet_ke", "chu_dau_tu", "dai_ly", "nha_phan_phoi", "khac"] as const;
/** Loại khách hội thoại → segment CRM hiện có (kmc.leads.segment). */
export const LOAI_TO_SEGMENT: Record<string, "nha_thau" | "dai_ly" | "npp" | "chu_dau_tu" | "tu_van" | "khac"> = {
  nha_thau_pccc: "nha_thau", nha_thau_me: "nha_thau", tu_van_thiet_ke: "tu_van", chu_dau_tu: "chu_dau_tu", dai_ly: "dai_ly", nha_phan_phoi: "npp", khac: "khac",
};
/** Tâm lý chỉ được là suy luận, không bao giờ "confirmed" (đặc tả §III.5). */
const ALWAYS_INFERRED: Slot[] = ["tam_ly", "muc_do_tiem_nang"];

export interface SlotVal { v: string; s: "confirmed" | "inferred" | "unknown"; at: string; src?: string | null }
export type Profile = Partial<Record<Slot, SlotVal>>;
export interface SlotUpdate { slot: Slot; value: string; status: "confirmed" | "inferred"; src?: string | null }

export function mergeProfile(p: Profile, ups: SlotUpdate[], at = new Date().toISOString()): { profile: Profile; changed: Slot[] } {
  const out: Profile = { ...p };
  const changed: Slot[] = [];
  for (const u of ups) {
    if (!SLOTS.includes(u.slot)) continue;
    let v = String(u.value ?? "").trim().slice(0, 300);
    if (!v || /^(chưa|không) (rõ|xác định|biết)$/i.test(v)) continue;
    const s = ALWAYS_INFERRED.includes(u.slot) ? "inferred" : u.status;
    if (u.slot === "so_dien_thoai") { const n = normalizePhone(v); if (!n) continue; v = n; }
    if (u.slot === "loai_khach" && !(LOAI_KHACH as readonly string[]).includes(v)) continue;
    const cur = out[u.slot];
    if (cur?.s === "confirmed" && s === "inferred") continue;
    if (cur?.v === v && cur.s === s) continue;
    out[u.slot] = { v, s, at, src: u.src ?? null };
    changed.push(u.slot);
  }
  return { profile: out, changed };
}

/** Trích bằng code những gì chắc chắn (0 đ AI): số điện thoại, MST trong tin của khách → confirmed. */
export function extractHard(text: string, src: string | null): SlotUpdate[] {
  const out: SlotUpdate[] = [];
  const phone = (text.match(/(?:\+?84|0)[\s.-]?\d(?:[\s.-]?\d){7,9}/g) ?? []).map((x) => normalizePhone(x)).find(Boolean);
  if (phone) out.push({ slot: "so_dien_thoai", value: phone, status: "confirmed", src });
  const mst = text.match(/(?:mst|mã số thuế)[:\s]*([0-9]{10}(?:-[0-9]{3})?)/i)?.[1];
  if (mst) out.push({ slot: "ma_so_thue", value: mst, status: "confirmed", src });
  return out;
}

/** Trường còn thiếu theo thứ tự ưu tiên khai thác (Playbook). */
export const PRIORITY: Slot[] = ["san_pham", "quy_cach", "so_luong", "thoi_diem_lay_hang", "so_dien_thoai", "ten_cong_ty", "loai_khach", "vai_tro", "du_an"];
export const missingSlots = (p: Profile) => PRIORITY.filter((s) => !p[s] || p[s]!.s === "unknown");
export const confirmedSlots = (p: Profile) => SLOTS.filter((s) => p[s]?.s === "confirmed");

/** Hồ sơ dạng ngắn cho prompt (không kèm dữ liệu nội bộ). */
export function profileForPrompt(p: Profile): string {
  const rows = SLOTS.filter((s) => p[s]).map((s) => `- ${SLOT_VI[s]}: ${p[s]!.v} (${p[s]!.s === "confirmed" ? "đã xác nhận" : "suy luận"})`);
  const miss = missingSlots(p).map((s) => SLOT_VI[s]);
  return [rows.length ? rows.join("\n") : "- (chưa có)", `Còn thiếu: ${miss.length ? miss.join(", ") : "không"}`].join("\n");
}
