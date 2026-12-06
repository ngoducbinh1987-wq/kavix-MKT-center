/** Đồng bộ dữ liệu sản phẩm từ MES BMT (chỉ đọc) vào kmc.mes_products / kmc.mes_materials.
 *  Nguồn: view integ.v_kavix_mes_export và integ.v_kavix_mes_materials trong MES (đề xuất ở docs/MES_READONLY.md, cần anh Bình
 *  duyệt áp lên MES), đăng nhập bằng role chỉ-đọc qua MES_DATABASE_URL. Chưa có biến này → không làm gì; dữ liệu
 *  hiện có là bản chép một lần (source_ref ghi rõ). Không đọc giá, khách hàng, đơn hàng. */
import { Client } from "pg";
import { withOrg, connOptions } from "@/lib/db";

const EVERY_HOURS = 24;

export async function syncMes(orgId: string, force = false): Promise<{ products: number; materials: number } | null> {
  const url = process.env.MES_DATABASE_URL;
  if (!url) return null;
  const ctx = { orgId, actor: "system:mes_sync", role: "kmc_worker" as const };
  if (!force) {
    const last = await withOrg(ctx, async (c) => (await c.query("select max(synced_at) t from kmc.mes_products where source_ref like 'MES sync%'")).rows[0].t as Date | null);
    if (last && Date.now() - new Date(last).getTime() < EVERY_HOURS * 3600_000) return { products: 0, materials: 0 };
  }
  const mes = new Client({ ...connOptions(url), statement_timeout: 20000 });
  await mes.connect();
  try {
    await mes.query("begin read only");
    const products = (await mes.query("select * from integ.v_kavix_mes_export")).rows;
    const materials = (await mes.query("select * from integ.v_kavix_mes_materials")).rows;
    await mes.query("commit");
    const src = `MES sync ${new Date().toISOString().slice(0, 16)}`;
    await withOrg(ctx, async (c) => {
      for (const p of products) {
        await c.query(
          `insert into kmc.mes_products (org_id, code, group_code, group_name, sales_name, description, brand, spec_version, spec_status, released_at, spec, results, source_ref, synced_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
           on conflict (org_id, code) do update set group_code = excluded.group_code, group_name = excluded.group_name, sales_name = excluded.sales_name, description = excluded.description,
             brand = excluded.brand, spec_version = excluded.spec_version, spec_status = excluded.spec_status, released_at = excluded.released_at, spec = excluded.spec, results = excluded.results,
             source_ref = excluded.source_ref, synced_at = now()`,
          [orgId, p.code, p.group_code, p.group_name, p.sales_name, p.description, p.brand, p.spec_version, p.spec_status, p.released_at, JSON.stringify(p.spec ?? {}), JSON.stringify(p.results ?? {}), src]);
      }
      for (const m of materials) {
        await c.query(
          `insert into kmc.mes_materials (org_id, code, name, group_code, purchase_spec, uom, density, data_note, source_ref, synced_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
           on conflict (org_id, code) do update set name = excluded.name, group_code = excluded.group_code, purchase_spec = excluded.purchase_spec, uom = excluded.uom,
             density = excluded.density, data_note = excluded.data_note, source_ref = excluded.source_ref, synced_at = now()`,
          [orgId, m.code, m.name, m.group_code, m.purchase_spec, m.uom, m.density, m.data_note, src]);
      }
    });
    return { products: products.length, materials: materials.length };
  } finally {
    await mes.end().catch(() => undefined);
  }
}
