/* Dựng DB KIỂM THỬ cho kiểm thử giao diện Báo giá & doanh thu: XÓA SẠCH DB trong DATABASE_URL, tạo ceo@test.vn, sales@test.vn,
   giang@test.vn (quản lý cấp cao: Sales + quyền quote_senior), giá niêm yết 2 mã, 2 khách GIẢ LẬP. Không gọi AI, không gửi tin.
   Usage: DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/quotes_setup.ts */
if (process.env.APP_ENV !== "test" || !process.env.DATABASE_URL) { console.error("Cần APP_ENV=test và DATABASE_URL của DB kiểm thử"); process.exit(1); }
import { resetDb, makeUser, asOwner } from "../helpers";
import { withOrg, closePool } from "@/lib/db";

(async () => {
  const org = await resetDb();
  const ceo = await makeUser(org, "ceo@test.vn", "ceo");
  const sales = await makeUser(org, "sales@test.vn", "sales");
  const giang = await makeUser(org, "giang@test.vn", "sales");
  await asOwner(org, async (c) => {
    await c.query("insert into kmc.pricing_access (org_id, user_id, scope, granted_by) values ($1,$2,'quote_senior','test')", [org, giang]);
    for (const [code, name, spec] of [
      ["F120-KV15S2LZ", "Cáp tín hiệu KAVIX F120 2 lõi x 1.5mm, có chống nhiễu (S), vỏ LSZH", { cores: 2, shield: true, conductor_mat: "BC", insulation: "SIL", sheath: "LSZH", m_per_pack: 200 }],
      ["HOME-KV15X1SI", "Dây đơn KAVIX HOMESAFE 1 lõi x 1.5mm", { cores: 1, conductor_mat: "BC", insulation: "SIL", m_per_pack: 100 }]] as const) {
      await c.query("insert into kmc.mes_products (org_id, code, sales_name, spec, spec_status, source_ref) values ($1,$2,$3,$4,'RELEASED','test')", [org, code, name, JSON.stringify(spec)]);
    }
  });
  const web = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId: org, actor, role: "kmc_web" }, fn);
  for (const [sku, p] of [["F120-KV15S2LZ", 19900], ["HOME-KV15X1SI", 8000]] as const) {
    const id = await web(`user:${ceo}`, async (c) => (await c.query(
      "insert into kmc.price_policies (org_id, code, kind, sku, rules, effective_from) values ($1,$2,'list_price',$3,$4, current_date - 1) returning id",
      [org, `LP-${sku}`, sku, JSON.stringify({ price_vnd: p, unit: "m", vat: "excluded", channel: "truc_tiep" })])).rows[0].id);
    await web(`user:${ceo}`, (c) => c.query("update kmc.price_policies set status = 'approved', approved_by = $2, approved_at = now() where id = $1", [id, ceo]));
  }
  await withOrg({ orgId: org, actor: "system:test", role: "kmc_worker" }, async (c) => {
    const co = (await c.query("insert into kmc.companies (org_id, legal_name, normalized_name, address, created_by) values ($1,'Công ty Thử Nghiệm PCCC','cong ty thu nghiem pccc','Số 1 Đường Giả Lập, Hà Nội','system:test') returning id", [org])).rows[0].id;
    await c.query("insert into kmc.leads (org_id, contact_name, contact_phone, company_id, source, lead_type, sales_owner) values ($1,'Anh Thử Một','0900000001',$2,'meta_messenger','contact',$3)", [org, co, sales]);
    await c.query("insert into kmc.leads (org_id, contact_name, contact_phone, source, lead_type, sales_owner) values ($1,'Chị Thử Hai','0900000002','zalo','contact',$2)", [org, sales]);
  });
  console.log("OK", { org });
  await closePool();
})();
