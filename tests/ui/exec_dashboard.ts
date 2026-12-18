// E2E Tổng quan điều hành V2 (17/12/2026) — bản build + DB kiểm thử dựng bởi tests/ui/exec_setup.ts (dữ liệu giả lập). Không gửi tin, không duyệt, không giao việc thật.
// BASE_URL=http://localhost:3000 EXEC_PW=Test-password-123 DATABASE_URL=<db kiểm thử> npx tsx tests/ui/exec_dashboard.ts
import { chromium, type Browser, type Page } from "playwright-core";
import { Client } from "pg";
const B = process.env.BASE_URL ?? "http://localhost:3000";
const PW = process.env.EXEC_PW ?? (() => { throw new Error("Thiếu EXEC_PW"); })();
const res: { name: string; pass: boolean; extra: string }[] = [];
const ok = (name: string, cond: unknown, extra: unknown = "") => { res.push({ name, pass: !!cond, extra: String(extra) }); };
const num = (s: string) => Number(s.replace(/[^\d]/g, ""));
async function login(b: Browser, email: string, w = 1366, h = 768): Promise<Page> {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  await p.goto(B + "/login"); await p.fill("#email", email); await p.fill("#password", PW);
  await Promise.all([p.waitForURL((u: URL) => !u.pathname.startsWith("/login")), p.click("form button.primary")]);
  return p;
}
async function dbCount(sql: string) { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); try { return Number((await c.query(sql)).rows[0].n); } finally { await c.end(); } }

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
  const before = { tasks: await dbCount("select count(*) n from kmc.tasks"), llm: await dbCount("select count(*) n from kmc.llm_calls"), unread: await dbCount("select count(*) n from kmc.notifications where read_at is null"),
    approvals: await dbCount("select count(*) n from kmc.approvals where status = 'pending'") };

  // ---- CEO, 1366×768
  const p = await login(b, "ceo@test.vn");
  const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(String(e)));
  const ai: string[] = []; const posts: string[] = [];
  p.on("request", (r) => { const u = r.url(); if (/anthropic|openai|generativelanguage/.test(u)) ai.push(u); if (r.method() !== "GET") posts.push(`${r.method()} ${u}`); });
  const t0 = Date.now();
  await p.goto(B + "/", { waitUntil: "networkidle" });
  const loadMs = Date.now() - t0;
  ok("6 KPI ưu tiên trên một hàng (1366)", (await p.locator(".ex-kpi").count()) === 6 && new Set(await p.locator(".ex-kpi").evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().top)))).size === 1);
  const labels = await p.locator(".ex-kpi .lb").allInnerTexts();
  ok("Thứ tự KPI: lead → đủ ĐK → doanh thu → CRM quá hạn → CEO duyệt → chi phí AI", /Lead thật/.test(labels[0]) && /đủ điều kiện/.test(labels[1]) && /Doanh thu/.test(labels[2]) && /quá hạn/.test(labels[3]) && /CEO/.test(labels[4]) && /phát sinh tiền/.test(labels[5]), labels.join(" | "));
  ok("Doanh thu chưa có đơn → 'Chưa xác định' (không phải 0)", (await p.locator(".ex-kpi").nth(2).locator("b").innerText()).includes("Chưa xác định"));
  const vh = 768;
  const tops = await p.evaluate(`(() => ["ex-kpis", "ex-decide", "ex-goals"].map((c) => document.querySelector("." + c).getBoundingClientRect().top))()`) as number[];
  ok("KPI + Việc cần điều hành + Mục tiêu tuần bắt đầu trong màn đầu 1366×768", tops.every((t) => t < vh - 200), tops.map(Math.round).join(","));
  const crmLate = num((await p.locator(".ex-kpi").nth(3).locator("b").innerText()).split("/")[0]);
  const crmTotal = num((await p.locator(".ex-kpi").nth(3).locator("b small").innerText()));
  const pending = num(await p.locator(".ex-kpi").nth(4).locator("b").innerText());
  const navPending = num(await p.locator(".sidenav a[href='/approvals'] .chip").innerText());
  ok("Chờ CEO quyết định = số trên menu Phê duyệt = số đề xuất chờ trong DB", pending === navPending && pending === before.approvals, `${pending}/${navPending}/${before.approvals}`);
  // Tabs: lọc ở trình duyệt
  await p.locator(".ex-tabs button", { hasText: "CEO duyệt" }).click();
  const ceoHrefs = await p.locator(".ex-actions a").evaluateAll((e) => e.map((x) => x.getAttribute("href")));
  ok("Tab CEO duyệt: đúng số đề xuất, mỗi dòng mở đúng trang duyệt", ceoHrefs.length === pending && ceoHrefs.every((h) => /^\/approvals\/[0-9a-f-]{36}$/.test(h ?? "")), ceoHrefs.length);
  await p.locator(".ex-tabs button", { hasText: "Kinh doanh" }).click();
  const salesTitles = await p.locator(".ex-actions .ex-action-title").allInnerTexts();
  ok("Tab Kinh doanh có cảnh báo CRM quá hạn đúng số KPI", salesTitles.some((t) => t.includes(`${crmLate} khách CRM quá hạn`)), salesTitles.join(" | "));
  await p.locator(".ex-tabs button", { hasText: "Thông báo" }).click();
  const noticeRows = await p.locator(".ex-actions li").count();
  ok("Tab Thông báo: gom theo loại (3 nhóm cho 40 thông báo)", noticeRows === 3, noticeRows);
  await p.locator(".ex-tabs button", { hasText: "Ưu tiên" }).click();
  ok("Tab Ưu tiên: không có dòng 'thông tin' thường", (await p.locator(".ex-actions .ex-action.lv-info").count()) === 0);
  // Ngăn tín hiệu: mở, Escape đóng, focus trả về
  const sig = p.locator(".ex-sig").first();
  await sig.click();
  const dlg = p.locator("[role=dialog]");
  ok("Bấm tín hiệu → mở ngăn chi tiết có nguồn, hạn, nhãn chưa xác minh", (await dlg.count()) === 1 && (await dlg.innerText()).includes("chưa phải cơ hội trong CRM") && (await dlg.locator("a[target=_blank]").count()) === 1);
  ok("Focus vào ngăn khi mở", await p.evaluate(`document.activeElement?.getAttribute("role") === "dialog"`));
  await p.keyboard.press("Escape");
  ok("Escape đóng ngăn, focus trả về dòng tín hiệu", (await dlg.count()) === 0 && (await p.evaluate(`document.activeElement?.classList.contains("ex-sig")`)));
  // Chi phí AI (18/12): tách phần có thể phát sinh tiền / trong gói Claude; ngăn chi tiết có đủ 7 vị trí
  const aiTxt = await p.locator(".ex-ai").innerText();
  ok("Khối AI tách 'Có thể phát sinh tiền' và 'Trong gói Claude Max'", /Có thể phát sinh tiền/i.test(aiTxt) && /Trong gói Claude Max/i.test(aiTxt), aiTxt.slice(0, 200));
  const k6 = await p.locator(".ex-kpis > *").nth(5).innerText();
  ok("KPI chi phí = 19.825 đ ngoài gói, 10% trần 200.000 đ (không phải tổng 1,18 tr đ gồm Claude)", k6.includes("19.825 đ") && k6.includes("10% / trần 200.000 đ"), k6);
  await p.locator(".ex-tabs button", { hasText: "AI" }).click();
  const q = await p.locator(".ex-decide").innerText();
  await p.locator(".ex-tabs button", { hasText: "Ưu tiên" }).click();
  ok("Tab AI & ngân sách: cảnh báo A12 85% trần ngày; có trần tháng → không nhắc thiếu trần; không còn cảnh báo 'vượt hạn mức theo dõi'", /85% trần ngày/.test(q) && !/Chưa có trần tháng/.test(q) && !/hạn mức theo dõi/.test(q), q.slice(0, 400));
  await p.locator(".ex-ai .ex-pfoot button").click();
  ok("'Chi tiết chi phí' mở ngăn có bảng ngoài gói + đủ 7 vị trí", (await p.locator("[role=dialog] table").nth(1).locator("tbody tr").count()) === 7);
  await p.locator("[role=dialog] .ex-close").click();
  // Giao việc CMO AI: mở form không chạy gì
  await p.locator(".ex-bottom button", { hasText: "Giao việc CMO AI" }).click();
  ok("Ngăn Giao việc CMO AI có form + nút gửi (chưa gửi)", (await p.locator("[role=dialog] textarea[name=request]").count()) === 1);
  await p.keyboard.press("Escape");
  ok("Không có lệnh ghi (POST) và không gọi AI khi lọc/mở chi tiết", posts.length === 0 && ai.length === 0, posts.join(","));
  // KPI CRM → CRM lọc quá hạn, cùng số
  await p.locator(".ex-kpi").nth(3).click(); await p.waitForURL(/quick=late/); await p.waitForLoadState("networkidle");
  const chipLate = num(await p.locator(".cx-quick a", { hasText: "Quá hạn" }).locator("b").innerText());
  const crmKpiTotal = num((await p.locator(".cx-kpi").nth(1).locator("b").innerText()).split("/")[1] ?? "0");
  ok("Bấm KPI CRM quá hạn → /crm/leads?quick=late, cùng số với CRM", chipLate === crmLate, `${crmLate} vs ${chipLate}`);
  ok("Mẫu số CRM = tổng hồ sơ CRM trong quyền", crmKpiTotal === crmTotal || crmKpiTotal === 0, `${crmTotal} vs ${crmKpiTotal}`);
  await p.goto(B + "/", { waitUntil: "networkidle" });
  ok("Không lỗi trang (pageerror)", errs.length === 0, errs.join(" | "));

  // ---- Sales: chỉ khách được giao
  const s = await login(b, "sales@test.vn");
  await s.goto(B + "/", { waitUntil: "networkidle" });
  const sLate = num((await s.locator(".ex-kpi").nth(3).locator("b").innerText()).split("/")[0]);
  const sTotal = num(await s.locator(".ex-kpi").nth(3).locator("b small").innerText());
  await s.goto(B + "/crm/leads?quick=late", { waitUntil: "networkidle" });
  const sChip = num(await s.locator(".cx-quick a", { hasText: "Quá hạn" }).locator("b").innerText());
  ok("Sales: KPI CRM theo phạm vi được giao, khớp CRM của Sales", sLate === sChip && sTotal < crmTotal, `${sLate}/${sTotal} vs chip ${sChip}`);
  // ---- Technical: không quyền CRM, không giao việc
  const t = await login(b, "tech@test.vn");
  await t.goto(B + "/", { waitUntil: "networkidle" });
  ok("Kỹ thuật: KPI CRM 'Không có quyền xem', không có cảnh báo CRM, không có nút giao việc",
    (await t.locator(".ex-kpi").nth(3).innerText()).includes("Không có quyền") && (await t.locator(".ex-bottom button", { hasText: "Giao việc" }).count()) === 0 && !(await t.locator(".ex-decide").innerText()).includes("khách CRM"));

  // ---- Responsive
  for (const [w, h] of [[1920, 1080], [1024, 768], [390, 844]] as const) {
    const m = await login(b, "ceo@test.vn", w, h);
    await m.goto(B + "/", { waitUntil: "networkidle" });
    const o = await m.evaluate(`(() => ({ over: document.documentElement.scrollWidth > innerWidth, cols: getComputedStyle(document.querySelector(".ex-kpis")).gridTemplateColumns.split(" ").length, h: document.documentElement.scrollHeight, bottom: Math.round(document.querySelector(".ex-bottom").getBoundingClientRect().bottom) }))()`) as { over: boolean; cols: number; h: number; bottom: number };
    ok(`${w}×${h}: không cuộn ngang, KPI ${w >= 1200 ? 6 : w >= 640 ? 3 : 2} cột`, !o.over && o.cols === (w >= 1200 ? 6 : w >= 640 ? 3 : 2), JSON.stringify(o));
    if (w === 1920) ok("1920×1080: 6 KPI + 4 khối + dải hoạt động nằm trọn trong màn hình đầu", o.bottom <= h, `đáy dải hoạt động ${o.bottom} px / ${h}`);
    await m.context().close();
  }

  const after = { tasks: await dbCount("select count(*) n from kmc.tasks"), llm: await dbCount("select count(*) n from kmc.llm_calls"), unread: await dbCount("select count(*) n from kmc.notifications where read_at is null"),
    approvals: await dbCount("select count(*) n from kmc.approvals where status = 'pending'") };
  ok("Không side effect: số việc, lượt gọi AI, thông báo chưa đọc, đề xuất chờ không đổi", JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
  ok(`Thời gian tải trang 1366 (bản build cục bộ) = ${loadMs} ms`, loadMs < 5000, loadMs);
  await b.close();
  for (const r of res) console.log(`${r.pass ? "ĐẠT " : "LỖI "} ${r.name}${r.extra ? ` — ${r.extra}` : ""}`);
  console.log(`${res.filter((r) => r.pass).length}/${res.length} đạt`);
  process.exit(res.every((r) => r.pass) ? 0 : 1);
})();
