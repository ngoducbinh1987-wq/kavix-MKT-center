/* Cờ tính năng + cài đặt Creative Studio (org_settings 'creative_studio'). Mặc định TẮT mọi thứ có chi phí (migration 0100). */
import type { PoolClient } from "pg";

export interface ImageProviderCfg { id: "openai" | "gemini"; enabled: boolean; model: string | null; price_vnd_per_image: number | null; price_verified_by: string | null; price_verified_at: string | null }
export interface CreativeSettings {
  enabled: boolean; ai_generation: boolean; ai_editing: boolean; gpt_review: boolean; batch: boolean; learning: boolean;
  storage: "auto" | "db" | "supabase"; db_storage_cap_mb: number;
  image_providers: ImageProviderCfg[];
  max_auto_revisions: number; review_policy_version: string; review_max_cost_vnd: number; designer_max_cost_vnd: number;
  diversity: { repeat_days_same_channel: number; max_consecutive_template: number; max_concept_week_share: number; mix_proven: number; mix_improve: number; mix_explore: number };
  library_targets: Record<string, number>;
  fidelity_max_diff: number; near_duplicate_hamming: number;
}
export const FLAGS = ["enabled", "ai_generation", "ai_editing", "gpt_review", "batch", "learning"] as const;
export type Flag = (typeof FLAGS)[number];
export const FLAG_LABEL: Record<Flag, string> = {
  enabled: "Creative Studio", ai_generation: "Tạo ảnh AI (trả phí)", ai_editing: "AI Designer Claude: brief, concept, lệnh sửa bằng AI (trả phí)", gpt_review: "GPT kiểm duyệt (trả phí)",
  batch: "Sản xuất hàng loạt", learning: "Học tập sáng tạo",
};

export const CREATIVE_DEFAULTS: CreativeSettings = {
  enabled: false, ai_generation: false, ai_editing: false, gpt_review: false, batch: false, learning: false,
  storage: "auto", db_storage_cap_mb: 150,
  image_providers: [
    { id: "openai", enabled: false, model: null, price_vnd_per_image: null, price_verified_by: null, price_verified_at: null },
    { id: "gemini", enabled: false, model: null, price_vnd_per_image: null, price_verified_by: null, price_verified_at: null },
  ],
  max_auto_revisions: 2, review_policy_version: "1.0", review_max_cost_vnd: 3000, designer_max_cost_vnd: 3000,
  diversity: { repeat_days_same_channel: 30, max_consecutive_template: 1, max_concept_week_share: 0.25, mix_proven: 0.6, mix_improve: 0.2, mix_explore: 0.2 },
  library_targets: { product: 50, product_creative: 50, technical: 30, application: 50, factory: 30, quality: 20, branding: 30, education: 50, sales: 30, campaign: 30 },
  fidelity_max_diff: 2.5, near_duplicate_hamming: 6,
};

export async function creativeSettings(c: PoolClient): Promise<CreativeSettings> {
  const v = (await c.query("select value from kmc.org_settings where key = 'creative_studio'")).rows[0]?.value ?? {};
  const s = { ...CREATIVE_DEFAULTS, ...v } as CreativeSettings;
  s.max_auto_revisions = Math.min(2, Math.max(0, Number(s.max_auto_revisions ?? 2))); // trần cứng 2 lần sửa tự động (§X)
  return s;
}

/** Ghi cờ (chỉ người dùng có quyền; ghi audit). */
export async function setFlag(c: PoolClient, orgId: string, actor: string, flag: Flag, on: boolean) {
  await c.query(
    `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1, 'creative_studio', $2, 'approved', $3)
     on conflict (org_id, key) do update set value = kmc.org_settings.value || $2, status = 'approved', updated_by = $3, updated_at = now()`,
    [orgId, JSON.stringify({ [flag]: on }), actor]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.flag','org_setting','creative_studio',$3)",
    [orgId, actor, JSON.stringify({ flag, on })]);
}

/** Provider tạo ảnh dùng được: bật + có model + giá/ảnh đã được NGƯỜI xác minh. Thiếu → không gọi (fail closed). */
export function usableImageProvider(s: CreativeSettings, prefer?: string | null): ImageProviderCfg | null {
  const ok = (p: ImageProviderCfg) => p.enabled && !!p.model && typeof p.price_vnd_per_image === "number" && p.price_vnd_per_image > 0 && !!p.price_verified_by && !String(p.price_verified_by).startsWith("agent:");
  const list = s.image_providers.filter(ok);
  return list.find((p) => p.id === prefer) ?? list[0] ?? null;
}
