/* Chống trùng lặp & đa dạng (§XII): SHA-256 (trùng tuyệt đối), pHash (gần giống), lịch sử dùng ảnh theo kênh.
   Chính sách (cài đặt creative_studio.diversity): không lặp ảnh cùng kênh trong 30 ngày; không 2 bài liền dùng cùng template;
   một concept ≤ 25% ảnh trong 7 ngày; cơ cấu 60% đã hiệu quả / 20% cải tiến / 20% thử mới. Không sản xuất hàng loạt chỉ để đủ số lượng. */
import type { PoolClient } from "pg";
import { hamming } from "./imaging";
import type { CreativeSettings } from "./settings";

export async function nearDuplicates(c: PoolClient, phash: string, maxDistance: number, excludeId?: string): Promise<{ id: string; title: string; distance: number }[]> {
  const rows = (await c.query("select id, title, phash from kmc.media_assets where phash is not null and kind = 'image' and status <> 'archived' and id <> coalesce($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)", [excludeId ?? null])).rows;
  return rows.map((r) => ({ id: r.id, title: r.title, distance: hamming(phash, r.phash) })).filter((r) => r.distance <= maxDistance).sort((a, b) => a.distance - b.distance).slice(0, 10);
}

export interface DiversityResult { ok: boolean; violations: string[]; warnings: string[]; mix: { proven: number; improve: number; explore: number; total: number } }

/** Kiểm trước khi gắn ảnh vào bài đăng trên một kênh. Vi phạm = không cho gắn (người dùng có thể chọn ảnh khác). */
export async function diversityCheck(c: PoolClient, s: CreativeSettings, i: { assetId: string; channel: string }): Promise<DiversityResult> {
  const d = s.diversity;
  const a = (await c.query("select id, phash, template_id, concept_id, sha256 from kmc.media_assets where id = $1", [i.assetId])).rows[0];
  const violations: string[] = [], warnings: string[] = [];
  if (!a) return { ok: false, violations: ["Không tìm thấy ảnh"], warnings, mix: { proven: 0, improve: 0, explore: 0, total: 0 } };
  const recent = (await c.query(
    `select l.asset_id, l.template_id, l.concept_id, l.linked_at, m.phash from kmc.creative_asset_links l join kmc.media_assets m on m.id = l.asset_id
      where l.channel = $1 and l.linked_at > now() - make_interval(days => $2) order by l.linked_at desc`, [i.channel, d.repeat_days_same_channel])).rows;
  if (recent.some((r) => r.asset_id === a.id)) violations.push(`Ảnh đã dùng trên ${i.channel} trong ${d.repeat_days_same_channel} ngày qua`);
  const near = a.phash ? recent.filter((r) => r.asset_id !== a.id && r.phash && hamming(r.phash, a.phash) <= s.near_duplicate_hamming) : [];
  if (near.length) violations.push(`Ảnh gần giống (pHash ≤ ${s.near_duplicate_hamming}) đã dùng trên ${i.channel} trong ${d.repeat_days_same_channel} ngày`);
  const last = recent.slice(0, d.max_consecutive_template);
  if (a.template_id && last.length >= d.max_consecutive_template && last.every((r) => r.template_id === a.template_id)) violations.push(`Bài liền trước trên ${i.channel} đã dùng cùng template "${a.template_id}"`);
  const week = (await c.query("select concept_id, template_id from kmc.creative_asset_links where linked_at > now() - interval '7 days'")).rows;
  if (a.concept_id && week.length >= 4) {
    const share = (week.filter((r) => r.concept_id === a.concept_id).length + 1) / (week.length + 1);
    if (share > d.max_concept_week_share) warnings.push(`Concept ${a.concept_id} chiếm ${Math.round(share * 100)}% ảnh 7 ngày qua (> ${Math.round(d.max_concept_week_share * 100)}%)`);
  }
  // Cơ cấu: proven = template có ảnh hiệu quả (performance.leads > 0 hoặc GPT ≥ 95); improve = template đã dùng; explore = chưa dùng.
  const month = (await c.query(
    `select l.template_id, exists (select 1 from kmc.media_assets m where m.template_id = l.template_id and (coalesce((m.performance->>'leads')::numeric,0) > 0 or m.gpt_score >= 95)) proven
       from kmc.creative_asset_links l where l.linked_at > now() - interval '30 days'`)).rows;
  const seen = new Set<string>();
  let proven = 0, improve = 0, explore = 0;
  for (const r of month.reverse()) { if (r.proven) proven++; else if (seen.has(r.template_id)) improve++; else explore++; seen.add(r.template_id); }
  const total = proven + improve + explore;
  if (total >= 10 && proven / total < d.mix_proven - 0.15) warnings.push(`Tỉ lệ mẫu đã chứng minh hiệu quả ${Math.round((proven / total) * 100)}% < mục tiêu ${Math.round(d.mix_proven * 100)}%`);
  return { ok: violations.length === 0, violations, warnings, mix: { proven, improve, explore, total } };
}
