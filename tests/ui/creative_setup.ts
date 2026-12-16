/* Dựng DB KIỂM THỬ cho kiểm thử giao diện Creative Studio (tests/ui/creative.ts): XÓA SẠCH DB trong DATABASE_URL rồi tạo
   người dùng ceo@test.vn, 2 SKU MES mẫu, ảnh tổng hợp, ảnh tham chiếu sản phẩm đã duyệt, bật cờ enabled/batch/learning.
   CHỈ chạy với DB kiểm thử (APP_ENV=test). Usage: DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/creative_setup.ts */
if (process.env.APP_ENV !== "test" || !process.env.DATABASE_URL) { console.error("Cần APP_ENV=test và DATABASE_URL của DB kiểm thử"); process.exit(1); }
import { resetDb, makeUser, asDefiner } from "../helpers";
import { withOrg, closePool } from "@/lib/db";
import { putBytes } from "@/creative/storage";
import { normalizeOriginal, dhash } from "@/creative/imaging";
import { fixtureProduct, fixtureFactory } from "../fixtures/creative";
const SPEC = { cores: 2, conductor_mat: "BC", insulation: "SIL", ins_thickness_mm: 0.6, shield: true, drain_wires: 15, sheath: "LSZH", sheath_thickness_mm: 0.75, sheath_color: "RAL 2004", core_colors: ["Trắng", "Nâu"] };
(async () => {
  const org = await resetDb();
  const user = await makeUser(org, "ceo@test.vn", "ceo");
  const actor = `user:${user}`;
  await asDefiner(async (c) => {
    for (const [code, name] of [["F120-KV15S2LZ", "KAVIX F120 2x1.5 chống nhiễu"], ["F120-KV25S2LZ", "KAVIX F120 2x2.5 chống nhiễu"]])
      await c.query("insert into kmc.mes_products (org_id, code, brand, sales_name, spec_version, spec_status, released_at, spec, source_ref) values ($1,$2,'KAVIX',$3,1,'RELEASED',now(),$4,'test')", [org, code, name, JSON.stringify(SPEC)]);
    await c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'video_studio',$2,'approved','system:test') on conflict (org_id, key) do update set value = excluded.value", [org, JSON.stringify({ hotline: "0965 639 719" })]);
    await c.query("update kmc.org_settings set value = value || '{\"enabled\":true,\"batch\":true,\"learning\":true}' where key = 'creative_studio'");
  });
  const ctx = { orgId: org, actor, role: "kmc_web" as const };
  const add = async (bytes: Buffer, title: string, category: string, subject: string, codes: string[]) => withOrg(ctx, async (c) => {
    const n = await normalizeOriginal(bytes); const s = await putBytes(c, org, n.bytes, n.mime, "db", 150);
    return (await c.query(`insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, rights, approved, subject, product_codes, width, height, status, category, origin, phash, search_text, review_status)
      values ($1,'image',$2,$3,$4,$5,$6,$7,'upload','owned',true,$8,$9,$10,$11,'ready',$12,'real_photo',$13,$14,'none') returning id`,
      [org, title, s.sha256, s.mime_type, s.size_bytes, s.storage, s.storage_path, subject, codes, n.width, n.height, category, await dhash(n.bytes), `${title} ${category}`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase()])).rows[0].id as string;
  });
  const prod = await add(await fixtureProduct(), "Đoạn cáp F120 2x1.5 (ẢNH TỔNG HỢP KIỂM THỬ, không phải ảnh thật)", "product", "product", ["F120-KV15S2LZ"]);
  await add(fixtureFactory(), "Dây chuyền bọc cáp nhà máy BMT", "factory", "factory", []);
  await withOrg(ctx, (c) => c.query("insert into kmc.product_references (org_id, sku, version, asset_id, mask_method, status, approved_by, approved_at) values ($1,'F120-KV15S2LZ',1,$2,'auto_uniform_bg','approved',$3,now())", [org, prod, actor]));
  console.log("org", org);
  await closePool();
})().catch((e) => { console.error(e); process.exit(1); });
