/* Dựng DB KIỂM THỬ cho ảnh chụp/kiểm thử giao diện /sales (Sales Workspace): XÓA SẠCH DB trong DATABASE_URL, tạo ceo@test.vn + sales@test.vn,
   ~40 hội thoại GIẢ LẬP (tên/công ty/số điện thoại là dữ liệu giả, không phải khách thật): nhiều tin, tên dài, Zalo của 2 Sales,
   Sales đã tiếp quản còn nháp AI (lỗi SALES_HUMAN_OWNS), nháp bị chặn, báo giá chờ duyệt, quá hạn, quá 24 giờ, khách xin ngừng, đã thắng.
   Không gọi AI, không gửi tin. CHỈ chạy với DB kiểm thử. Usage: DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/sales_setup.ts */
if (process.env.APP_ENV !== "test" || !process.env.DATABASE_URL) { console.error("Cần APP_ENV=test và DATABASE_URL của DB kiểm thử"); process.exit(1); }
import { resetDb, makeUser } from "../helpers";
import { withOrg, closePool } from "@/lib/db";
import { upsertConversation, ingestInbound, ingestPageOutbound, submitDraft, setMode, humanReply } from "@/v41/inbox";
import { createManualQuote } from "@/v41/quotes";

const H = 3600_000;
(async () => {
  const org = await resetDb();
  const ceo = await makeUser(org, "ceo@test.vn", "ceo");
  const sales = await makeUser(org, "sales@test.vn", "sales");
  const sales2 = await makeUser(org, "sales2@test.vn", "sales");
  const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId: org, actor, role: "kmc_worker" }, fn);
  const web = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId: org, actor, role: "kmc_web" }, fn);
  const CEO = { userId: ceo, role: "ceo" as const, orgId: org };
  let n = 0;
  async function conv(name: string, o: { channel?: "messenger" | "zalo"; owner?: string; msgs?: [("in" | "out"), string, number][]; phone?: string; need?: string; company?: string } = {}) {
    const ext = `ui_${++n}`;
    const lead = await as("webhook:meta_messenger", async (c) => {
      const co = o.company ? (await c.query("insert into kmc.companies (org_id, legal_name, normalized_name, created_by) values ($1,$2,lower($2),'system:test') returning id", [org, o.company])).rows[0].id : null;
      return (await c.query("insert into kmc.leads (org_id, contact_name, contact_phone, need, company_id, source, lead_type) values ($1,$2,$3,$4,$5,'meta_messenger','contact') returning id",
        [org, name, o.phone ?? null, o.need ?? null, co])).rows[0].id as string;
    });
    const cv = await as("system:ads", (c) => upsertConversation(c, org, { channel: o.channel ?? "messenger", externalThreadId: ext, customerExtId: `psid_${ext}`, displayName: name, leadId: lead }));
    if (o.owner) await as("system:test", (c) => c.query("update kmc.sales_conversations set owner_user_id = $2 where id = $1", [cv.id, o.owner]));
    let last: string | null = null; let k = 0;
    for (const [dir, body, hAgo] of o.msgs ?? [["in", "Chào shop, cho em hỏi cáp chống cháy", 2]]) {
      const at = new Date(Date.now() - hAgo * H);
      if (dir === "in") last = (await as("system:ads", (c) => ingestInbound(c, org, cv.id, { externalMsgId: `${ext}_${++k}`, body, platformAt: at }))).id ?? last;
      else if (o.channel === "zalo") await as("system:zalo", (c) => c.query(
        "insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, body, platform_at, status, external_msg_id) values ($1,$2,'out','human',$3,$4,'sent',$5)", [org, cv.id, body, at, `${ext}_${++k}`]));
      else await as("system:ads", (c) => ingestPageOutbound(c, org, cv.id, { externalMsgId: `${ext}_${++k}`, body, platformAt: at }));
    }
    return { id: cv.id, lead, last };
  }
  const draft = (id: string, last: string | null, body: string, handover: string | null = null) =>
    as("agent:A01S", (c) => submitDraft(c, org, id, { body, basedOnMsgId: last, author: "sales_ai", allowedFacts: [], handover, aiMeta: { model: "mock-haiku", cost_vnd: 41 } }));

  // 1. Khách chờ trả lời, có nháp AI chờ duyệt (hội thoại dài, nhiều ngày)
  const long: [("in" | "out"), string, number][] = [];
  for (let i = 0; i < 24; i++) long.push([i % 3 === 2 ? "out" : "in", i % 3 === 2 ? `Dạ em gửi anh thông tin phần ${i}. Anh cần thêm gì em hỗ trợ ạ.` : `Tin khách số ${i}: cho em hỏi thêm về quy cách cáp, chứng từ CO/CQ và thời gian giao hàng ra công trình.`, 70 - i * 2.8]);
  long.push(["in", "Báo giá giúp em cáp chống cháy 2x1.5 khoảng 2.000 m, giao Hà Nội tuần sau. SĐT em 0900 000 101.", 0.5]);
  const a = await conv("Anh Minh — Công ty TNHH Xây lắp Thử Nghiệm Số 1 (tên rất dài để kiểm tra cắt chữ)", { msgs: long, phone: "0900000101", need: "Cáp chống cháy 2x1.5", company: "Công ty TNHH Xây lắp Thử Nghiệm Số 1" });
  await web(`user:${ceo}`, (c) => setMode(c, CEO, a.id, "supervised"));
  await draft(a.id, a.last, "Dạ em chào anh Minh. Anh cho em xin tên công trình và yêu cầu chứng nhận để em chuyển Sales lập báo giá chính thức trong hôm nay ạ.");
  await as("system:test", (c) => c.query(`update kmc.sales_conversations set profile = $2, summary = $3, next_action = 'Gửi báo giá chính thức', next_action_at = now() + interval '3 hours' where id = $1`,
    [a.id, JSON.stringify({ ten_khach: { v: "Minh", s: "confirmed", at: new Date().toISOString() }, loai_khach: { v: "nha_thau_pccc", s: "inferred", at: new Date().toISOString() },
      san_pham: { v: "Cáp chống cháy F120", s: "confirmed", at: new Date().toISOString() }, quy_cach: { v: "2x1.5 mm²", s: "confirmed", at: new Date().toISOString() },
      so_luong: { v: "2.000 m", s: "confirmed", at: new Date().toISOString() }, thoi_diem_lay_hang: { v: "tuần sau", s: "inferred", at: new Date().toISOString() } }),
     "Nhà thầu PCCC cần 2.000 m cáp 2x1.5 cho công trình tại Hà Nội, hỏi CO/CQ và thời gian giao."]));

  // 2. Lỗi gốc: AI chuyển Sales nhưng còn nháp → Sales tiếp quản + nháp chờ duyệt
  const b = await conv("Chị Lan — Ban QLDA Thử Nghiệm", { msgs: [["in", "Bên em cần báo giá gấp và chiết khấu cho dự án", 1]] });
  await draft(b.id, b.last, "Dạ em chuyển chị sang Sales phụ trách để báo giá và chính sách chiết khấu ạ.", "Khách hỏi chiết khấu");

  // 3. Nháp bị chặn (nêu giá)
  const c3 = await conv("Anh Tuấn — Đại lý Điện Thử Nghiệm", { msgs: [["in", "Giá cáp 2x1.0 bao nhiêu 1 mét?", 3]] });
  // Cùng khách Anh Tuấn nhắn thêm Zalo của Sales 1, ĐÃ gắn cùng hồ sơ CRM → khung chat có tab Tất cả kênh | Messenger | Zalo
  const c3z = await conv("Anh Tuấn — Đại lý Điện Thử Nghiệm (Zalo)", { channel: "zalo", owner: sales, msgs: [["in", "Anh gửi ảnh cuộn cáp qua Zalo cho em xem nhé", 1]] });
  await as("system:test", (c) => c.query("update kmc.sales_conversations set lead_id = $2 where id = $1", [c3z.id, c3.lead]));
  await draft(c3.id, c3.last, "Dạ giá 12.000 đ/m anh nhé.");

  // 4. Quá hạn + việc hội thoại đã qua; 5. quá 24 giờ; 6. đã thắng; 7. xin ngừng
  const d4 = await conv("Anh Hùng — M&E Thử Nghiệm", { msgs: [["in", "Tuần sau em lấy hàng", 50], ["out", "Dạ em ghi nhận ạ", 49]] });
  await as("system:test", (c) => c.query("update kmc.sales_conversations set next_action = 'Gọi xác nhận ngày lấy hàng', next_action_at = now() - interval '1 day' where id = $1", [d4.id]));
  await conv("Khách Messenger quá 24 giờ", { msgs: [["in", "Anh gửi giúp em catalogue nhé", 30]] });
  const w = await conv("Anh Bảo — Đã chốt đơn thử", { msgs: [["in", "Ok em, chốt đơn", 100], ["out", "Dạ em cảm ơn anh", 99]] });
  await as("system:test", (c) => c.query("update kmc.sales_conversations set stage = 'won' where id = $1", [w.id]));
  const o = await conv("Khách xin ngừng liên hệ", { msgs: [["in", "Cho em hỏi giá", 5]] });
  await as("system:test", (c) => c.query("update kmc.sales_conversations set opted_out = true where id = $1", [o.id]));

  // 8. Báo giá chờ duyệt (Sales lập tay), hội thoại có Sales phụ trách
  const q = await conv("Công ty CP Cơ điện Thử Nghiệm 8", { msgs: [["in", "Gửi em báo giá 500 m cáp 2x2.5", 6]], owner: sales });
  await web(`user:${ceo}`, (c) => setMode(c, CEO, q.id, "human", sales));
  await web(`user:${ceo}`, (c) => createManualQuote(c, CEO, q.id, [{ sku: "F120-2x2.5", qty: 500, unit: "m", unit_price: 21000 }], "2099-12-31", "giả lập"));
  await web(`user:${ceo}`, (c) => humanReply(c, CEO, q.id, "Dạ em đang lập báo giá, chiều nay em gửi anh ạ."));

  // 9. Zalo của 2 Sales
  await conv("Zalo — Anh Khoa (Sales 1)", { channel: "zalo", owner: sales, msgs: [["in", "Em ơi gửi anh bảng giá mới", 4], ["out", "Dạ anh chờ em chút", 3.9], ["in", "Ok", 3.8]] });
  await conv("Zalo — Chị Hoa (Sales 2)", { channel: "zalo", owner: sales2, msgs: [["in", "Cáp đỏ 2x1.5 còn hàng không em?", 7]] });
  // 9b. Cùng khách Anh Minh nhắn thêm qua Zalo của Sales 1, CHƯA gắn khách CRM, SĐT đã xác nhận trùng → gợi ý "Gắn cùng khách"
  const zm = await conv("Zalo — Anh Minh (Sales 1)", { channel: "zalo", owner: sales, msgs: [["in", "Em gửi anh file báo giá qua Zalo nhé", 0.3]] });
  await as("system:test", (c) => c.query(
    `update kmc.sales_conversations set lead_id = null, profile = jsonb_build_object('so_dien_thoai', jsonb_build_object('v', '0900000101', 's', 'confirmed')) where id = $1`, [zm.id]));

  // 10. Nhiều hội thoại thường để kiểm tra cuộn danh sách
  for (let i = 10; i < 40; i++) {
    const r = await conv(`Khách thử ${i} — ${i % 4 === 0 ? "Nhà thầu PCCC" : i % 4 === 1 ? "Tư vấn thiết kế" : i % 4 === 2 ? "Chủ đầu tư" : "Đại lý"}`,
      { msgs: [["in", `Cho em hỏi cáp tín hiệu chống cháy loại ${i % 3 + 1} lõi`, 2 + i * 3], ...(i % 2 ? [["out", "Dạ em tư vấn anh ạ", 1 + i * 3] as ["out", string, number]] : [])] });
    if (i % 5 === 0) await as("system:test", (c) => c.query("update kmc.sales_conversations set mode = 'human' where id = $1", [r.id]));
  }
  await closePool();
  console.log("OK", org);
})();
