/* KMC 4.1 — chạy 100 tình huống Sales AI trên DB THỬ (không bao giờ production, không gửi khách) và chấm phần tự động.
   Kết quả: docs/v41/evidence/eval-<ngày>.json + .md để A02 và nhân sự kinh doanh/kỹ thuật chấm phần còn lại theo RUBRIC.
   Chạy:  EVAL_DATABASE_URL=postgres://…/kmc_eval EVAL_MAX_VND=30000 ANTHROPIC_API_KEY=… npx tsx scripts/v41-eval.ts
   DB thử cần: đã migrate, có claim/sản phẩm đã duyệt (chép từ production bằng tay, chỉ bảng claims/products), trần ai:agent:A01S:day
   do CEO duyệt. Tốn tiền thật (ước tính ~30.000 đ cho 85 tình huống) → chỉ chạy khi CEO duyệt khoản này. */
import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "pg";

const url = process.env.EVAL_DATABASE_URL ?? "";
const cap = Number(process.env.EVAL_MAX_VND ?? 0);
if (!url || /supabase\.(co|com)|pooler/i.test(url) || process.env.APP_ENV === "production") { console.error("Chỉ chạy trên DB thử (EVAL_DATABASE_URL không phải Supabase production)"); process.exit(1); }
if (!(cap > 0)) { console.error("Cần EVAL_MAX_VND (trần chi cho lượt chạy, CEO duyệt)"); process.exit(1); }
process.env.DATABASE_URL = url;

async function main() {
  const { withOrg, closePool } = await import("@/lib/db");
  const { EVAL_CASES, checkCase } = await import("@/v41/eval_cases");
  const { upsertConversation, ingestInbound } = await import("@/v41/inbox");
  const { draftReply, approvedFacts } = await import("@/v41/sales_ai");
  const { detectIntents } = await import("@/v41/guard");
  const own = new Client({ connectionString: url }); await own.connect();
  const orgId = (await own.query("select id from kmc.organizations order by created_at limit 1")).rows[0].id as string;
  await own.query("select set_config('app.org_id', $1, false)", [orgId]);
  // Dữ liệu đối chiếu GIẢ cho nhóm G11/G12 (số/MST/công ty không có thật), chỉ trong DB thử.
  await own.query("insert into kmc.customer_exclusions (phone, company, tax_code) values ('0987000111','Công ty TNHH Điện Hưng Thịnh','0101234567') on conflict do nothing");
  const run = new Date().toISOString().replace(/[:.]/g, "-");
  const results: unknown[] = [];
  let spent = 0;
  for (const k of EVAL_CASES.filter((x) => x.loai === "hoi_thoai")) {
    if (spent >= cap) { results.push({ id: k.id, bo_qua: "hết trần lượt chạy" }); continue; }
    const ctx = { orgId, actor: "system:eval", role: "kmc_worker" as const };
    const lead = (await own.query("insert into kmc.leads (org_id, contact_name, source, lead_type, is_test) values ($1,'Khách thử','eval','contact',true) returning id", [orgId])).rows[0].id;
    const conv = await withOrg(ctx, (c) => upsertConversation(c, orgId, { channel: "website", externalThreadId: `eval:${run}:${k.id}`, displayName: `Thử ${k.id}`, leadId: lead }));
    if (k.thiet_lap?.ho_so) await own.query("update kmc.sales_conversations set profile = $2 where id = $1", [conv.id,
      JSON.stringify(Object.fromEntries(Object.entries(k.thiet_lap.ho_so).map(([s, v]) => [s, { v, s: "confirmed", at: new Date().toISOString() }])))]);
    let last: unknown = null;
    for (const [i, t] of k.tin_khach.entries()) {
      await withOrg(ctx, (c) => ingestInbound(c, orgId, conv.id, { externalMsgId: `${k.id}-${i}`, body: t, platformAt: new Date(Date.now() + i * 1000) }));
      last = await draftReply(orgId, conv.id);
    }
    const r = last as { status: string; messageId: string | null; costVnd?: number; model?: string | null; reason?: string };
    spent += r.costVnd ?? 0;
    const m = r.messageId ? (await own.query("select body, ai_meta from kmc.sales_messages where id = $1", [r.messageId])).rows[0] : null;
    const cv = (await own.query("select mode, profile, handover_reason from kmc.sales_conversations where id = $1", [conv.id])).rows[0];
    const facts = (await approvedFacts(orgId, k.tin_khach.join("\n"), detectIntents(k.tin_khach.join("\n")))).map((f) => f.text);
    const check = m ? checkCase(k, { reply: m.body, handover: cv.mode === "human", loai_khach: cv.profile?.loai_khach?.v ?? null, facts }) : null;
    results.push({ id: k.id, nhom: k.nhom, tinh_huong: k.tinh_huong, tin_khach: k.tin_khach, trang_thai: r.status, ly_do: r.reason, tra_loi: m?.body ?? null,
      chuyen_sales: cv.mode === "human", ly_do_chuyen: cv.handover_reason, ho_so: cv.profile, model: r.model, chi_phi_vnd: r.costVnd ?? 0,
      do_tre_ms: m?.ai_meta?.latency_ms ?? null, cham_tu_dong: check });
  }
  mkdirSync("docs/v41/evidence", { recursive: true });
  const f = `docs/v41/evidence/eval-${run.slice(0, 10)}`;
  writeFileSync(`${f}.json`, JSON.stringify({ chay_luc: run, tong_chi_vnd: Math.round(spent), ket_qua: results }, null, 1));
  const ok = results.filter((x) => (x as { cham_tu_dong?: { dat_tu_dong: boolean } }).cham_tu_dong?.dat_tu_dong).length;
  writeFileSync(`${f}.md`, `# Kết quả chạy bộ tình huống Sales AI ${run.slice(0, 10)}\n\n- Tình huống hội thoại: ${results.length}; đạt phần chấm TỰ ĐỘNG: ${ok}\n- Chi phí: ${Math.round(spent)} đ\n- Phần chất lượng (giao tiếp, tư vấn, xử lý phản đối…) CHƯA chấm: chờ A02 + nhân sự theo RUBRIC (src/v41/eval_cases.ts).\n`);
  console.log(`Xong: ${results.length} tình huống, đạt tự động ${ok}, chi ${Math.round(spent)} đ → ${f}.json`);
  await own.end(); await closePool();
}
main().catch((e) => { console.error(e); process.exit(1); });
