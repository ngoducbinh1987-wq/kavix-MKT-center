/* Chọn cảnh quay thật cho từng cảnh kịch bản. Không dùng AI: điểm = trùng thẻ + chất lượng + đúng sản phẩm − đã dùng nhiều.
   Chỉ nhận tư liệu có quyền (owned/licensed) và đã duyệt; mỗi shot dùng tối đa 1 lần trong một video nếu còn shot khác. */
import { coverKeep } from "./storyboard";

export interface ShotCandidate {
  asset_id: string;
  shot_id: string;
  /** Đường dẫn trong dự án dựng: assets/media/<sha>.<ext> */
  path: string;
  kind: "video" | "image";
  t_start: number;
  t_end: number;
  tags: string[];
  product_codes: string[];
  quality: number;
  used_count: number;
  rights: string;
  approved: boolean;
  grade?: { exposure: number; contrast: number };
  focus_x?: number;
  focus_y?: number;
  src_w?: number;
  src_h?: number;
  /** AI nhìn ảnh báo có chữ/logo in sẵn lớn → không dùng */
  burned_text?: boolean;
}

export const USABLE_RIGHTS = new Set(["owned", "licensed"]);

export function shotScore(want: string[], s: ShotCandidate, productCodes: string[]): number {
  const hit = want.filter((t) => s.tags.includes(t)).length;
  if (!hit) return -1;
  const prod = productCodes.length && s.product_codes.some((c) => productCodes.includes(c)) ? 10 : 0;
  return hit * 30 + s.quality * 0.4 + prod - Math.min(15, s.used_count * 2);
}

/** Trả về shot cho từng cảnh (null = không có/không cần). rotate>0 xoay lựa chọn cho biến thể A/B. */
export function pickShots(wants: string[][], pool: ShotCandidate[], o: { productCodes: string[]; rotate?: number; frame?: { width: number; height: number } }): (ShotCandidate | null)[] {
  const ok = pool.filter((s) => s.approved && USABLE_RIGHTS.has(s.rights) && s.quality >= 40 && !s.burned_text);
  // Ưu tiên cảnh quay cùng hướng khung (dọc cho 9:16): lệch tỷ lệ trừ tới 25 điểm.
  const fitPenalty = (s: ShotCandidate) => (o.frame ? (1 - coverKeep(s.src_w, s.src_h, o.frame.width, o.frame.height)) * 25 : 0);
  const usedShot = new Set<string>();
  const usedAsset = new Map<string, number>();
  return wants.map((want) => {
    if (!want.length) return null;
    const ranked = ok
      .map((s) => ({ s, v: shotScore(want, s, o.productCodes) - (usedShot.has(s.shot_id) ? 1000 : 0) - (usedAsset.get(s.asset_id) ?? 0) * 8 - fitPenalty(s) }))
      .filter((x) => x.v > -500 && shotScore(want, x.s, o.productCodes) >= 0)
      .sort((a, b) => b.v - a.v || a.s.shot_id.localeCompare(b.s.shot_id));
    if (!ranked.length) return null;
    const top = ranked.filter((x) => x.v >= ranked[0].v - 20);
    const pick = top[(o.rotate ?? 0) % top.length].s;
    usedShot.add(pick.shot_id);
    usedAsset.set(pick.asset_id, (usedAsset.get(pick.asset_id) ?? 0) + 1);
    return pick;
  });
}

/** CEO 18/12: không cảnh nội dung nào được để nền tối. Khi không có cảnh quay đúng thẻ, lấy cảnh quay thật tốt nhất còn lại
    (ưu tiên chưa dùng trong video, cùng hướng khung, chất lượng cao); hết cảnh mới thì dùng lại cảnh ít dùng nhất. */
export function fallbackShot(pool: ShotCandidate[], used: Map<string, number>, o: { frame?: { width: number; height: number }; prefer?: string[] } = {}): ShotCandidate | null {
  const ok = pool.filter((s) => s.approved && USABLE_RIGHTS.has(s.rights) && s.quality >= 40 && !s.burned_text);
  if (!ok.length) return null;
  const v = (s: ShotCandidate) => s.quality * 0.5 - (used.get(s.shot_id) ?? 0) * 100 + (o.prefer ?? []).filter((t) => s.tags.includes(t)).length * 10
    - (o.frame ? (1 - coverKeep(s.src_w, s.src_h, o.frame.width, o.frame.height)) * 25 : 0);
  return [...ok].sort((a, b) => v(b) - v(a) || a.shot_id.localeCompare(b.shot_id))[0];
}
