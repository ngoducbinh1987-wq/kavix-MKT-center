/* KMC V3.2 — cài đặt bộ não A01 (org_settings.a01_brain).
   enabled: A01 dùng Claude nguyên bản + công cụ (tắt = quay về cách cũ). deep_enabled: cho dùng model mạnh nhất cho việc chiến lược/quyết định lớn,
   trong trần riêng opus_month_cap_vnd (nằm trong trần AI 2.000.000 đ/tháng). */
import type { PoolClient } from "pg";

export interface BrainSettings { enabled: boolean; deep_enabled: boolean; deep_model: string; deep_provider: string; opus_month_cap_vnd: number; seeded?: string }
export const DEFAULT_BRAIN: BrainSettings = { enabled: false, deep_enabled: true, deep_model: "claude-opus-5-5", deep_provider: "anthropic", opus_month_cap_vnd: 300_000 };

export async function brainSettings(c: PoolClient): Promise<BrainSettings> {
  const v = (await c.query("select value from kmc.org_settings where key = 'a01_brain'")).rows[0]?.value ?? {};
  return { ...DEFAULT_BRAIN, ...v };
}
