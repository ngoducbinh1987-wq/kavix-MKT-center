/* KMC V4.2 — cờ tính năng (org_settings key 'v42'). Mặc định TẮT hết; CEO bật từng cờ sau khi duyệt.
   a01_guard: kiểm tra code câu trả lời A01 (claim/“đã làm”/thứ trong tuần) + tối đa 1 lượt tự sửa.
   core_rules: nạp KMC Core Rules v1 vào lời nhắn hệ thống của mọi Agent gọi qua AI Gateway.
   lesson_pipeline: gom lỗi lặp thành bài học ứng viên (chỉ đề xuất, không tự áp dụng bài học rủi ro cao).
   sales_knowledge: Sales AI + AI chăm sóc CRM đọc tài liệu đã duyệt trong /knowledge (top-K, có nguồn). */
import type { PoolClient } from "pg";

export interface V42Flags { a01_guard: boolean; core_rules: boolean; lesson_pipeline: boolean; sales_knowledge: boolean }
export const V42_DEFAULTS: V42Flags = { a01_guard: false, core_rules: false, lesson_pipeline: false, sales_knowledge: false };

export async function v42Flags(c: PoolClient): Promise<V42Flags> {
  const v = (await c.query("select value from kmc.org_settings where key = 'v42'")).rows[0]?.value ?? {};
  const out = { ...V42_DEFAULTS };
  for (const k of Object.keys(V42_DEFAULTS) as (keyof V42Flags)[]) out[k] = v[k] === true;
  return out;
}
