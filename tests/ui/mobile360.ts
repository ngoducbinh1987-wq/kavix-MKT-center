/* U21: CEO on a 360px phone — every main screen, no horizontal overflow, no console errors;
   assign a task and decide an approval end-to-end. Usage: BASE_URL=http://localhost:3100 npx tsx tests/ui/mobile360.ts */
import { chromium, type Page } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const EMAIL = process.env.UI_EMAIL ?? "ceo@test.vn";
const PASS = process.env.UI_PASS ?? "Test-password-123";
const OUT = process.env.UI_OUT ?? "docs/evidence/ui";
mkdirSync(OUT, { recursive: true });

const results: { page: string; ok: boolean; scrollWidth: number; errors: string[] }[] = [];

async function check(page: Page, path: string, name: string, errors: string[]) {
  errors.length = 0;
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  const sw = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const ok = sw <= 360 && errors.length === 0 && !(await page.locator("text=Application error").count());
  results.push({ page: path, ok, scrollWidth: sw, errors: [...errors] });
  console.log(`${ok ? "PASS" : "FAIL"} ${path} scrollWidth=${sw}${errors.length ? " errors=" + errors.join(" | ") : ""}`);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "vi-VN" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(BASE + "/login");
  await page.screenshot({ path: `${OUT}/00-login.png` });
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await Promise.all([page.waitForURL(BASE + "/"), page.click("button:has-text('Đăng nhập')")]);

  const pages: [string, string][] = [
    ["/", "01-tong-quan"], ["/tasks", "02-tasks"], ["/crm", "03-crm"], ["/crm/leads", "04-leads"], ["/content", "05-content"],
    ["/approvals?all=1", "06-approvals"], ["/analytics", "07-analytics"], ["/knowledge", "08-knowledge"], ["/settings", "09-settings"],
    ["/settings/agents", "10-agents"], ["/settings/users", "11-users"], ["/reports", "12-reports"], ["/more", "13-more"], ["/notifications", "14-notifications"],
  ];
  for (const [p, n] of pages) await check(page, p, n, errors);

  // detail pages from list links
  await page.goto(BASE + "/crm");
  const co = await page.locator("table a[href^='/crm/companies/']").first().getAttribute("href");
  if (co) await check(page, co, "15-company", errors);
  await page.goto(BASE + "/content");
  const ci = await page.locator("a[href^='/content/']").first().getAttribute("href");
  if (ci) await check(page, ci, "16-content-item", errors);

  // Flow 1: CEO assigns a task on the phone
  await page.goto(BASE + "/");
  await page.fill("#qt-req", "Phát triển đại lý PCCC tại tỉnh Hưng Yên (kiểm thử UI)");
  await Promise.all([page.waitForURL(/\/tasks\/[0-9a-f-]{36}/), page.click("button:has-text('Giao việc')")]);
  const taskUrl = page.url();
  await page.waitForTimeout(8000); // worker picks it up
  await page.reload({ waitUntil: "networkidle" });
  await check(page, new URL(taskUrl).pathname, "17-task-trace", errors);
  const taskText = await page.locator("main").innerText();
  const flow1 = /Hoàn thành|Chờ chạy|Đang chạy/.test(taskText);
  console.log(`${flow1 ? "PASS" : "FAIL"} flow: assign task → trace visible`);

  // Flow 2: CEO decides a pending approval on the phone (if one exists)
  await page.goto(BASE + "/approvals");
  const ap = page.locator("a[href^='/approvals/']").first();
  let flow2 = "SKIP (không có yêu cầu chờ duyệt)";
  if (await ap.count()) {
    const href = await ap.getAttribute("href");
    await check(page, href!, "18-approval-detail", errors);
    if (await page.locator("button:has-text('Duyệt phiên bản này')").count()) {
      await page.fill("textarea[name=note]", "Duyệt qua điện thoại (kiểm thử UI)");
      await Promise.all([page.waitForURL(/ok=/), page.click("button:has-text('Duyệt phiên bản này')")]);
      await page.screenshot({ path: `${OUT}/19-approval-done.png`, fullPage: true });
      flow2 = (await page.locator(".flash.ok").count()) ? "PASS" : "FAIL";
    } else flow2 = "SKIP (CEO không có quyền với yêu cầu này)";
  }
  console.log(`flow: approve on phone → ${flow2}`);

  await browser.close();
  const summary = { base: BASE, viewport: "360x780", at: new Date().toISOString(), pages: results, flow_assign_task: flow1, flow_approve: flow2, all_pages_ok: results.every((r) => r.ok) };
  writeFileSync(`${OUT}/u21-result.json`, JSON.stringify(summary, null, 1));
  console.log(summary.all_pages_ok && flow1 && !flow2.startsWith("FAIL") ? "U21 PASS" : "U21 FAIL");
  process.exit(summary.all_pages_ok && flow1 && !flow2.startsWith("FAIL") ? 0 : 1);
})();
