/* Kiểm thử giao diện Báo giá & doanh thu trên trình duyệt thật (sau tests/ui/quotes_setup.ts, bản build `next start`).
   Luồng: Sales lập báo giá giảm 2% → chốt ngay, tải PDF, ghi đã gửi, khách ký HĐ; Sales lập giảm 5% → chờ duyệt, Sales không thấy nút duyệt,
   anh Giang (BoD) duyệt; ghi nhận báo giá ngoài KMC giảm 6% → cảnh báo; dán bảng kê MISA → gắn HĐ → doanh thu; CEO lưu cài đặt.
   Usage: BASE_URL=http://localhost:3100 npx tsx tests/ui/quotes.ts */
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const OUT = process.env.UI_OUT ?? "/tmp/quotes-ui";
mkdirSync(OUT, { recursive: true });
let fails = 0;
const check = (name: string, ok: boolean, info = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };
async function login(ctx: BrowserContext, email: string) {
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", email); await p.fill("#password", "Test-password-123");
  await Promise.all([p.waitForURL(BASE + "/"), p.click("button:has-text('Đăng nhập')")]);
  return p;
}
const flash = async (p: Page) => (await p.locator(".flash").first().textContent().catch(() => "")) ?? "";
/** Bấm nút gửi form rồi chờ trang tải lại (thông báo mới khác thông báo cũ). */
async function submit(p: Page, sel: string) {
  const before = p.url();
  await p.click(sel);
  await p.waitForURL((u) => u.toString() !== before, { timeout: 15000 }).catch(() => undefined);
  await p.waitForLoadState("networkidle");
}

async function newQuote(p: Page, lead: string, lines: [string, string, string][]) {
  await p.goto(`${BASE}/sales/quotes?lead_q=${encodeURIComponent(lead)}`);
  await p.click(`tr:has-text('${lead}') a:has-text('Lập báo giá')`);
  for (const [i, [sku, qty, price]] of lines.entries()) {
    if (i > 0) await p.click("button:has-text('+ Thêm dòng')");
    await p.locator("select[name=sku]").nth(i).selectOption(sku);
    await p.locator("input[name=qty]").nth(i).fill(qty);
    await p.locator("input[name=price]").nth(i).fill(price);
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium/chrome-linux/chrome", args: ["--no-sandbox"] });
  const errors: string[] = [];
  const mk = async (email: string) => { const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "vi-VN", acceptDownloads: true });
    const p = await login(ctx, email); p.on("pageerror", (e) => errors.push(`${email}: ${e.message}`)); return p; };
  const s = await mk("sales@test.vn");

  // 1) Giảm 2% → Sales tự chốt
  await newQuote(s, "Anh Thử Một", [["F120-KV15S2LZ", "500", "19502"], ["HOME-KV15X1SI", "200", "8000"]]);
  check("form hiện 'Trong thẩm quyền Sales'", await s.locator("text=Trong thẩm quyền Sales").isVisible());
  await s.screenshot({ path: `${OUT}/1-lap-bao-gia.png`, fullPage: true });
  await Promise.all([s.waitForURL(/\/sales\/quotes\/[0-9a-f-]{36}/), s.click("button:has-text('Lập báo giá')")]);
  check("báo giá 2% chốt ngay", (await s.locator(".page-head .chip").textContent())?.includes("Đã chốt") === true, await flash(s));
  const [dl] = await Promise.all([s.waitForEvent("download"), s.click("a:has-text('Tải PDF báo giá')")]);
  const pdfPath = `${OUT}/bao-gia.pdf`; await dl.saveAs(pdfPath);
  check("tải PDF", /Bao-gia-KAVIX-BG-/.test(dl.suggestedFilename()), dl.suggestedFilename());
  await s.screenshot({ path: `${OUT}/2-chi-tiet.png`, fullPage: true });
  await s.selectOption("select[name=channel]", "zalo"); await submit(s, "button:has-text('Ghi nhận đã gửi')");
  check("ghi đã gửi", (await s.locator(".page-head .chip").textContent())?.includes("Đã gửi") === true, await flash(s));
  await s.fill("#contract_no", "HD-TEST-001"); await submit(s, "button:has-text('Ghi hợp đồng')");
  check("ghi hợp đồng", (await s.locator(".page-head .chip").textContent())?.includes("Khách đồng ý") === true, await flash(s));

  // 2) Giảm 5% → chờ quản lý cấp cao
  await newQuote(s, "Chị Thử Hai", [["F120-KV15S2LZ", "1000", "18905"]]);
  check("form cảnh báo vượt ngưỡng", await s.locator("text=vượt ngưỡng 3%").first().isVisible());
  await Promise.all([s.waitForURL(/\/sales\/quotes\/[0-9a-f-]{36}/), s.click("button:has-text('Lập báo giá')")]);
  const pendingUrl = s.url();
  check("báo giá 5% chờ duyệt", (await s.locator(".page-head .chip").textContent())?.includes("Chờ quản lý duyệt") === true);
  check("Sales không có nút duyệt", !(await s.locator("button:has-text('Duyệt giá này')").count()));
  check("Sales chưa tải được PDF", !(await s.locator("a:has-text('Tải PDF báo giá')").count()));
  const g = await mk("giang@test.vn");
  await g.goto(pendingUrl);
  await g.screenshot({ path: `${OUT}/3-cho-duyet.png`, fullPage: true });
  await submit(g, "button:has-text('Duyệt giá này')");
  check("anh Giang duyệt", (await g.locator(".page-head .chip").textContent())?.includes("Đã chốt") === true, await flash(g));

  // 3) Báo giá ngoài KMC
  await s.goto(`${BASE}/sales/quotes?lead_q=${encodeURIComponent("Chị Thử Hai")}`);
  await s.click("tr:has-text('Chị Thử Hai') a:has-text('Ghi nhận báo giá ngoài')");
  await s.fill("#external_ref", "BG-NGOAI-01");
  await s.locator("select[name=sku]").first().selectOption("HOME-KV15X1SI");
  await s.locator("input[name=qty]").first().fill("300"); await s.locator("input[name=price]").first().fill("7520");
  await Promise.all([s.waitForURL(/\/sales\/quotes\/[0-9a-f-]{36}/), s.click("button:has-text('Ghi nhận báo giá')")]);
  check("ghi nhận báo giá ngoài + cảnh báo", /vượt ngưỡng/.test(await flash(s)), await flash(s));

  // 4) Hóa đơn MISA
  const ceo = await mk("ceo@test.vn");
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10).split("-").reverse().join("/");
  await ceo.goto(`${BASE}/sales/invoices`);
  await ceo.fill("textarea[name=paste]", `Ký hiệu\tSố hóa đơn\tNgày hóa đơn\tTên người mua\tMã số thuế\tTiền hàng\tTiền thuế\tTổng tiền\n1C26TKV\t0000123\t${today}\tNhà phân phối Thử\t0100000000\t11.000.000\t1.100.000\t12.100.000\n\t\t\tTổng cộng\t\t11.000.000\t\t`);
  await submit(ceo, "button:has-text('Nhập hóa đơn')");
  check("dán bảng kê MISA", /Đã nhập 1 hóa đơn/.test(await flash(ceo)), await flash(ceo));
  const sel = ceo.locator("tr:has-text('0000123') select[name=order]");
  const v = await sel.locator("option", { hasText: "HD-TEST-001" }).getAttribute("value");
  await sel.selectOption(v!);
  await submit(ceo, "tr:has-text('0000123') button:has-text('Gắn')");
  check("gắn hóa đơn vào hợp đồng", /Đã gắn/.test(await flash(ceo)), await flash(ceo));
  await ceo.goto(`${BASE}/sales/quotes`);
  const kpi = await ceo.locator(".kpi-card:has-text('Doanh thu') .value").textContent();
  check("KPI doanh thu = 11.000.000", kpi?.trim() === "11.000.000", kpi ?? "");
  await ceo.screenshot({ path: `${OUT}/4-tong-quan.png`, fullPage: true });

  // 5) Cài đặt CEO
  await ceo.goto(`${BASE}/sales/quotes?tab=settings`);
  await ceo.fill("input[name=name]", "Công ty Thử Nghiệm"); await submit(ceo, "button:has-text('Lưu cài đặt')");
  check("CEO lưu cài đặt", /Đã lưu cài đặt/.test(await flash(ceo)), await flash(ceo));
  await s.goto(`${BASE}/sales/quotes?tab=settings`);
  check("Sales không thấy tab cài đặt", !(await s.locator("a:has-text('Cài đặt mẫu báo giá')").count()));

  check("không lỗi JS trên trang", errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();
  console.log(fails ? `${fails} FAIL` : "ALL PASS");
  process.exit(fails ? 1 : 0);
})();
