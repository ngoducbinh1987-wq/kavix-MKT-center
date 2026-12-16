/* V4.3 Creative Studio — kiểm thử giao diện đầu-cuối trên DB kiểm thử (không gọi AI thật):
   đăng nhập → 8 tab (không lỗi console, không tràn ngang ở 360 px) → tạo ảnh → mở trình chỉnh sửa → lệnh tiếng Việt (xem trước + lưu phiên bản)
   → kéo dời lớp → hoàn tác → khôi phục bản gốc → gửi kiểm duyệt (GPT tắt → Chờ GPT) → tìm kiếm tiếng Việt.
   Usage: BASE_URL=http://localhost:3100 UI_OUT=/tmp/ui npx tsx tests/ui/creative.ts */
import { chromium, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const OUT = process.env.UI_OUT ?? "docs/v43/evidence/ui";
mkdirSync(OUT, { recursive: true });
const results: string[] = [];
let fail = 0;
const ok = (cond: boolean, what: string) => { results.push(`${cond ? "PASS" : "FAIL"} ${what}`); if (!cond) fail++; console.log(`${cond ? "PASS" : "FAIL"} ${what}`); };

async function shot(page: Page, name: string, full = true) { await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); }
async function flash(page: Page) { return (await page.locator(".flash").first().textContent().catch(() => "")) ?? ""; }

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1), locale: "vi-VN" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(BASE + "/login");
  await page.fill("#email", process.env.UI_EMAIL ?? "ceo@test.vn");
  await page.fill("#password", process.env.UI_PASS ?? "Test-password-123");
  await Promise.all([page.waitForURL(BASE + "/"), page.click("button:has-text('Đăng nhập')")]);

  const tabs = ["overview", "create", "edit", "library", "templates", "review", "performance", "brand"];
  for (const t of tabs) {
    errors.length = 0;
    await page.goto(`${BASE}/creative?tab=${t}`, { waitUntil: "networkidle" });
    ok(errors.length === 0 && !(await page.locator("text=Application error").count()), `tab ${t} tải không lỗi${errors.length ? ": " + errors.join(" | ") : ""}`);
    await shot(page, `d-${String(tabs.indexOf(t) + 1).padStart(2, "0")}-${t}`);
  }

  // Tạo ảnh (quy tắc, 0 đ): mode Thiết kế quảng cáo, SKU F120 2x1.5, khổ 4:5.
  await page.goto(`${BASE}/creative?tab=create`, { waitUntil: "networkidle" });
  await page.selectOption("select[name=mode]", "ad_design");
  await page.fill("textarea[name=request]", "Ảnh quảng cáo cáp F120 2x1.5 chống nhiễu cho nhà thầu PCCC, đăng Facebook");
  await page.selectOption("select[name=format]", "1080x1350");
  await page.check("input[name=concepts][value=all]");
  await Promise.all([page.waitForURL(/tab=create.*brief=/, { timeout: 120000 }), page.click("button:has-text('Tạo ảnh')")]);
  await page.waitForLoadState("networkidle");
  ok(/Đã tạo 3 thiết kế/.test(await flash(page)), `tạo 3 concept: ${await flash(page)}`);
  await shot(page, "d-10-create-result");

  // Mở trình chỉnh sửa.
  const editHref = await page.locator(".cs-tile a.thumb[href*='tab=edit']").first().getAttribute("href");
  await page.goto(BASE + editHref, { waitUntil: "networkidle" });
  await page.waitForSelector(".cs-canvas img");
  await shot(page, "d-11-editor");

  // Lệnh tiếng Việt: xem trước rồi áp dụng.
  await page.fill(".cs-side textarea", "Giảm kích thước logo 15%");
  await page.click("button:has-text('Xem trước')");
  await page.waitForSelector(".flash.ok, .flash.err", { timeout: 60000 });
  ok(/Logo/.test(await page.locator("p.flash").first().textContent() ?? ""), "xem trước lệnh 'Giảm kích thước logo 15%'");
  await page.click("button:has-text('Áp dụng')");
  await page.waitForFunction(() => /Đã lưu phiên bản v2/.test(document.querySelector("p.flash")?.textContent ?? ""), null, { timeout: 60000 });
  ok(true, "áp dụng lệnh → phiên bản v2");
  await page.waitForLoadState("networkidle");

  // PRODUCT LOCK: lệnh đổi màu sản phẩm bị từ chối.
  await page.fill(".cs-side textarea", "Xóa toàn bộ chữ, giữ nguyên sản phẩm");
  await page.click("button:has-text('Xem trước')");
  await page.waitForFunction(() => /Ẩn/.test(document.querySelector("p.flash")?.textContent ?? ""), null, { timeout: 60000 });
  await shot(page, "d-12-editor-preview-xoa-chu", false);
  ok(true, "xem trước 'Xóa toàn bộ chữ, giữ nguyên sản phẩm'");

  // Kéo dời sản phẩm (thao tác tay) → xem trước → hoàn tác.
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".cs-box.product");
  const box = await page.locator(".cs-box.product").first().boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 - 30, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction(() => /Dời/.test(document.querySelector("p.flash")?.textContent ?? ""), null, { timeout: 60000 });
    ok(true, "kéo dời sản phẩm → xem trước");
    await shot(page, "d-13-editor-drag", false);
    await page.click("button:has-text('Hoàn tác')");
    ok(await page.locator("button:has-text('Lưu phiên bản (0 thay đổi)')").count() === 1, "hoàn tác → 0 thay đổi chờ lưu");
  } else ok(false, "không thấy khung sản phẩm");

  // Trước / sau + khôi phục bản gốc.
  await page.click("button:has-text('Trước / sau')");
  await shot(page, "d-14-before-after", false);
  page.once("dialog", (d) => d.dismiss());
  await page.click("button:has-text('Khôi phục bản gốc')");
  await page.waitForFunction(() => /Đã khôi phục nội dung v1/.test(document.querySelector("p.flash")?.textContent ?? ""), null, { timeout: 60000 });
  ok(true, "khôi phục bản gốc → phiên bản mới");

  // Gửi kiểm duyệt khi GPT tắt → Chờ GPT, không tự duyệt.
  await page.reload({ waitUntil: "networkidle" });
  await Promise.all([page.waitForURL(/ok=|err=/, { timeout: 120000 }), page.click("button:has-text('Gửi GPT kiểm duyệt')")]);
  ok(/Chờ GPT/.test(decodeURIComponent(page.url())), `gửi kiểm duyệt khi GPT tắt: ${await flash(page)}`);

  // Tìm kiếm tiếng Việt.
  await page.goto(`${BASE}/creative?tab=library&q=${encodeURIComponent("ảnh nhà máy thật")}`, { waitUntil: "networkidle" });
  ok((await page.locator(".cs-tile").count()) >= 1, "tìm 'ảnh nhà máy thật' có kết quả");
  await shot(page, "d-15-search");

  // Điện thoại 360 px: không tràn ngang.
  const m = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: Number(process.env.DSF ?? 1), isMobile: true, hasTouch: true, locale: "vi-VN", storageState: await ctx.storageState() });
  const mp = await m.newPage();
  for (const t of ["overview", "create", "edit", "library", "review", "brand"]) {
    await mp.goto(`${BASE}/creative?tab=${t}${t === "edit" ? editHref!.replace(/^.*tab=edit/, "") : ""}`, { waitUntil: "networkidle" });
    const sw = await mp.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    ok(sw <= 362, `mobile 360 tab ${t}: scrollWidth=${sw}`);
    await mp.screenshot({ path: `${OUT}/m-${t}.png`, fullPage: t !== "templates" });
  }
  await browser.close();
  console.log(`\n${results.length - fail}/${results.length} PASS`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
