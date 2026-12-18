// Ảnh chụp + đo bố cục trang Tổng quan (/) ở 4 kích thước. Chạy trên bản build với DB kiểm thử (tests/ui/exec_setup.ts). Không bấm thao tác có tác dụng phụ.
// BASE_URL=http://localhost:3000 EXEC_PW=Test-password-123 OUT=docs/exec-dashboard/evidence PREFIX=sau npx tsx tests/ui/exec_shots.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const B = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "/tmp/exec-shots";
const PREFIX = process.env.PREFIX ?? "sau";
const PW = process.env.EXEC_PW ?? (() => { throw new Error("Thiếu EXEC_PW"); })();
(async () => {
  mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
  const metrics: Record<string, unknown> = {};
  for (const [w, h] of [[1366, 768], [1920, 1080], [1024, 768], [390, 844]] as const) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    await p.goto(B + "/login"); await p.fill("#email", process.env.EXEC_EMAIL ?? "ceo@test.vn"); await p.fill("#password", PW);
    await Promise.all([p.waitForURL((u: URL) => !u.pathname.startsWith("/login")), p.click("form button.primary")]);
    await p.goto(B + "/", { waitUntil: "networkidle" });
    await p.screenshot({ path: `${OUT}/${PREFIX}-${w}x${h}.jpg`, type: "jpeg", quality: 80 });
    if (w >= 1366) await p.screenshot({ path: `${OUT}/${PREFIX}-${w}x${h}-full.jpg`, type: "jpeg", quality: 75, fullPage: true });
    metrics[`${w}x${h}`] = await p.evaluate(`(() => { const vh = ${h};
      const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), visible: b.top < vh && b.bottom > 0 }; };
      return {
        pageHeight: document.documentElement.scrollHeight, horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        kpis: r(".ex-kpis") ?? r(".grid.kpi"), decisions: r(".ex-decide") ?? r(".card.attention, .grid.two .card"), goals: r(".ex-goals"), signals: r(".ex-signals"), ai: r(".ex-ai"),
        smallText: [...document.querySelectorAll("main *")].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11 && e.offsetParent).length,
      }; })()`);
    await ctx.close();
  }
  writeFileSync(`${OUT}/${PREFIX}-layout-metrics.json`, JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify(metrics, null, 1));
  await b.close();
})();
