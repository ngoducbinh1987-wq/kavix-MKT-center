/* Cờ tính năng + cài đặt Creative Studio (org_settings 'creative_studio'). Mặc định TẮT mọi thứ có chi phí (migration 0100). */
import type { PoolClient } from "pg";

export interface ImageProviderCfg { id: "openai" | "gemini"; enabled: boolean; model: string | null; price_vnd_per_image: number | null; price_verified_by: string | null; price_verified_at: string | null;
  /** Trần lượt gọi/ngày (giờ VN). null/thiếu → mặc định theo nhà cung cấp (DEFAULT_DAILY_MAX). */
  max_per_day?: number | null }
/** CEO 16/12/2026: Gemini đắt — tối đa 3 lượt/ngày; còn lại ưu tiên Claude (thiết kế bằng code) và GPT. OpenAI: chỉ giới hạn bởi ngân sách. */
export const DEFAULT_DAILY_MAX: Record<ImageProviderCfg["id"], number | null> = { gemini: 3, openai: null };
export function providerDailyMax(p: Pick<ImageProviderCfg, "id" | "max_per_day">): number | null {
  return typeof p.max_per_day === "number" && Number.isFinite(p.max_per_day) && p.max_per_day >= 0 ? Math.floor(p.max_per_day) : DEFAULT_DAILY_MAX[p.id] ?? null;
}
export interface CreativeSettings {
  enabled: boolean; ai_generation: boolean; ai_editing: boolean; gpt_review: boolean; batch: boolean; learning: boolean; social_posts: boolean;
  storage: "auto" | "db" | "supabase"; db_storage_cap_mb: number;
  image_providers: ImageProviderCfg[];
  max_auto_revisions: number; review_policy_version: string; review_max_cost_vnd: number; designer_max_cost_vnd: number;
  diversity: { repeat_days_same_channel: number; max_consecutive_template: number; max_concept_week_share: number; mix_proven: number; mix_improve: number; mix_explore: number };
  library_targets: Record<string, number>;
  fidelity_max_diff: number; near_duplicate_hamming: number;
}
export const FLAGS = ["enabled", "ai_generation", "ai_editing", "gpt_review", "batch", "learning", "social_posts"] as const;
export type Flag = (typeof FLAGS)[number];
export const FLAG_LABEL: Record<Flag, string> = {
  enabled: "Creative Studio", ai_generation: "Tạo ảnh AI (trả phí)", ai_editing: "AI Designer Claude: brief, concept, lệnh sửa bằng AI (trả phí)", gpt_review: "GPT kiểm duyệt (trả phí)",
  batch: "Sản xuất hàng loạt", learning: "Học tập sáng tạo", social_posts: "Ảnh Studio cho bài Facebook (dựng từ ảnh gốc SKU, A14 duyệt)",
};

export const CREATIVE_DEFAULTS: CreativeSettings = {
  enabled: false, ai_generation: false, ai_editing: false, gpt_review: false, batch: false, learning: false, social_posts: false,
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
export function usableImageProviders(s: CreativeSettings): ImageProviderCfg[] {
  const ok = (p: ImageProviderCfg) => p.enabled && !!p.model && typeof p.price_vnd_per_image === "number" && p.price_vnd_per_image > 0 && !!p.price_verified_by && !String(p.price_verified_by).startsWith("agent:");
  return s.image_providers.filter(ok);
}
export function usableImageProvider(s: CreativeSettings, prefer?: string | null): ImageProviderCfg | null {
  const list = usableImageProviders(s);
  return list.find((p) => p.id === prefer) ?? list[0] ?? null;
}

/** Nhãn model thực tế của một agent (A13/A14) cho giao diện — cùng quy tắc với gateway.resolveRoutes:
    provider+model riêng của agent áp cho bậc khởi đầu; còn lại theo kmc.model_routes (bậc cheap → strong). */
export async function agentModelLabel(c: PoolClient, agentId: string): Promise<{ enabled: boolean; label: string | null }> {
  const a = (await c.query("select enabled, provider, model, start_tier, max_tier from kmc.agent_configs where agent_id = $1 and is_current", [agentId])).rows[0];
  if (!a) return { enabled: false, label: null };
  const tiers = ["cheap", "strong"];
  const base = Math.max(0, tiers.indexOf(a.start_tier ?? "cheap")), max = Math.max(base, tiers.indexOf(a.max_tier ?? a.start_tier ?? "cheap"));
  const routes = (await c.query("select tier, provider, model from kmc.model_routes where enabled")).rows as { tier: string; provider: string; model: string }[];
  const parts: string[] = [];
  for (let t = base; t <= max; t++) {
    const r = t === base && a.provider && a.model ? { provider: a.provider, model: a.model } : routes.find((x) => x.tier === tiers[t]);
    if (r) parts.push(`${r.provider} ${r.model}`);
    else if (t === base) break;
  }
  return { enabled: !!a.enabled, label: parts.length ? parts.join(" → ") : null };
}
