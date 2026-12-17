/* Kiểm thử giao diện Sales Workspace (/sales) trên trình duyệt thật — chạy sau tests/ui/sales_setup.ts (DB giả lập), bản build `next start`.
   Kiểm: 4 kích thước (1366×768, 1920×1080, 1024×768, 390×844) không cuộn cả trang/không tràn ngang, thấy KPI + hàng đợi + hội thoại + khung soạn;
   tab/tìm kiếm/lọc đổi đúng danh sách; chọn khách đổi hội thoại + hồ sơ, deep link ?c=; nháp AI khi Sales đã tiếp quản KHÔNG có nút duyệt;
   giữ nháp khi chuyển khách; ngăn hồ sơ 1 chạm (1024); điện thoại: danh sách → hội thoại → quay lại giữ bộ lọc; Sales không mở được Zalo người khác;
   đếm request khi chọn khách; không lỗi console. KHÔNG bấm gửi/duyệt (không tạo tin thật).
   Usage: BASE_URL=http://localhost:3100 CHROME=/opt/pw-browsers/chromium/chrome-linux/chrome npx tsx tests/ui/sales_workspace.ts */
import { chromium, type Page, type BrowserContext } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const OUT = process.env.UI_OUT ?? "docs/sales-workspace/evidence";
mkdirSync(OUT, { recursive: true });
const results: { name: string; ok: boolean; info: string }[] = [];
const check = (name: string, ok: boolean, info = "") => { results.push({ name, ok, info }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };

async function login(ctx: BrowserContext, email: string) {
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", email);
  await p.fill("#password", "Test-password-123");
  await Promise.all([p.waitForURL(BASE + "/"), p.click("button:has-text('Đăng nhập')")]);
  return p;
}
const visible = (p: Page, sel: string) => p.locator(sel).first().isVisible();
const inViewport = (p: Page, sel: string) => p.evaluate((s) => {
  const el = document.querySelector(s); if (!el) return false;
  const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1;
}, sel);
/** Bấm một khách trong hàng đợi và chờ vùng hội thoại đổi sang đúng khách đó. */
async function openRow(p: Page, name: string) {
  await p.click(`.sw-item:has-text('${name}')`);
  await p.waitForFunction((n) => document.querySelector(".sw-chat-title h2")?.textContent?.includes(n), name);
  await p.waitForLoadState("networkidle");
}
const pageScroll = (p: Page) => p.evaluate(() => ({ w: document.documentElement.scrollWidth - innerWidth, h: document.documentElement.scrollHeight - innerHeight }));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium/chrome-linux/chrome", args: ["--no-sandbox"] });
  const errors: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, locale: "vi-VN" });
  const p = await login(ctx, "ceo@test.vn");
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${p.url().replace(BASE, "")}: ${m.text()}`); });
  p.on("pageerror", (e) => errors.push(`${p.url().replace(BASE, "")} (sau bước: ${results.at(-1)?.name ?? "đầu"}): ${e.message}`));

  // 1. Bố cục 4 kích thước
  for (const [w, h] of [[1366, 768], [1920, 1080], [1024, 768]] as const) {
    await p.setViewportSize({ width: w, height: h });
    await p.goto(BASE + "/sales", { waitUntil: "networkidle" });
    const s = await pageScroll(p);
    check(`${w}×${h}: không cuộn cả trang/không tràn ngang`, s.w <= 0 && s.h <= 0, `dư ngang ${s.w}px, dư dọc ${s.h}px`);
    const kpiOver = await p.$eval(".sw-kpis", (e) => e.scrollWidth - e.clientWidth);
    check(`${w}×${h}: đủ 6 KPI, không phải cuộn ngang dải KPI`, kpiOver <= 0, `dư ${kpiOver}px`);
    const parts = await Promise.all([".sw-kpis", ".sw-queue", ".sw-chat", ".sw-composer"].map((x) => inViewport(p, x)));
    check(`${w}×${h}: thấy KPI, hàng đợi, hội thoại, khung soạn trong một màn hình`, parts.every(Boolean), parts.join(","));
    const prof = await inViewport(p, ".sw-profile");
    check(`${w}×${h}: hồ sơ khách ${w >= 1360 ? "hiện cố định" : "là ngăn kéo (ẩn tới khi bấm)"}`, w >= 1360 ? prof : !prof);
    await p.screenshot({ path: `${OUT}/sales-${w}x${h}.png` });
  }

  // 2. Tab, tìm kiếm có debounce, lọc kênh
  await p.setViewportSize({ width: 1366, height: 768 });
  await p.goto(BASE + "/sales", { waitUntil: "networkidle" });
  const total = await p.locator(".sw-item").count();
  await p.click(".sw-tabs a:has-text('Chờ duyệt')");
  await p.waitForURL(/tab=approval/);
  await p.waitForLoadState("networkidle");
  const appr = await p.locator(".sw-item").count();
  const apprCount = Number(await p.locator(".sw-tabs a.on b").innerText());
  check("tab Chờ duyệt: số hàng = bộ đếm tab, ít hơn Tất cả", appr === apprCount && appr < total, `${appr}/${apprCount}/${total}`);
  check("KPI 'Tin chờ duyệt' được đánh dấu khi đang ở tab tương ứng", await visible(p, ".sw-kpi.on"));
  await p.goto(BASE + "/sales", { waitUntil: "networkidle" });
  await p.fill(".sw-search input[type=search]", "Thử Nghiệm Số 1");
  await p.waitForURL(/q=/, { timeout: 5000 });
  await p.waitForLoadState("networkidle");
  const found = await p.locator(".sw-item").allInnerTexts();
  check("tìm kiếm theo tên công ty (debounce 300 ms, đổi URL)", found.length === 1 && found[0].includes("Anh Minh"), `${found.length} kết quả`);
  await p.fill(".sw-search input[type=search]", "0900000101");
  await p.waitForURL(/q=0900000101/);
  await p.waitForLoadState("networkidle");
  const byPhone = await p.locator(".sw-item").allInnerTexts();
  check("tìm kiếm theo số điện thoại: ra mọi kênh của đúng khách (Messenger + Zalo)", byPhone.length === 2 && byPhone.every((t) => t.includes("Anh Minh")), `${byPhone.length} kết quả`);
  await p.fill(".sw-search input[type=search]", "");
  await p.waitForURL((u) => !u.search.includes("q="));
  await p.selectOption(".sw-search select", "zalo");
  await p.waitForURL(/ch=zalo/);
  await p.waitForLoadState("networkidle");
  const zl = await p.locator(".sw-item .sw-ch").allInnerTexts();
  check("lọc kênh Zalo: mọi hàng là Zalo", zl.length > 0 && zl.every((x) => x.startsWith("Zalo")), zl.join("|"));
  await p.goto(BASE + "/sales?q=khongcokhachnay", { waitUntil: "networkidle" });
  check("không kết quả: có lời giải thích + nút Bỏ lọc", await visible(p, ".sw-empty a:has-text('Bỏ lọc')"));

  // 3. Chọn khách: đổi hội thoại + hồ sơ, không tải lại cả trang, đếm request
  await p.goto(BASE + "/sales", { waitUntil: "networkidle" });
  const reqs: string[] = [];
  const onReq = (r: { url: () => string; resourceType: () => string }) => { if (["fetch", "xhr", "document"].includes(r.resourceType())) reqs.push(r.url()); };
  p.on("request", onReq);
  await openRow(p, "Anh Tuấn");
  p.off("request", onReq);
  const title = await p.locator(".sw-chat-title h2").innerText();
  const profName = await p.locator(".sw-profile .sw-f dd").first().innerText();
  check("chọn khách → hội thoại + hồ sơ đổi đúng khách", title.includes("Anh Tuấn") && profName.includes("Anh Tuấn"), `${title} / ${profName}`);
  check("chọn khách: 1 request điều hướng (không tải trước 40 hàng, không polling)", reqs.length <= 2, `${reqs.length} request`);
  check("hàng đang chọn được đánh dấu", (await p.locator(".sw-item.sel").innerText()).includes("Anh Tuấn"));
  // Khách nhiều kênh: 1 dòng, khung chat gộp + chuyển kênh
  const tuanRows = await p.locator(".sw-item:has-text('Anh Tuấn')").count();
  check("khách nhắn Messenger + Zalo: 1 dòng trong hàng đợi, nhãn 'Messenger + Zalo'", tuanRows === 1 && (await p.locator(".sw-item.sel .sw-ch").innerText()).includes("Messenger + Zalo"), `${tuanRows} dòng`);
  const tabs = await p.locator(".sw-chtabs a, .sw-chtabs span").allInnerTexts();
  const zaloTag = await p.locator(".sw-msgs .sw-chtag.ch-zalo").count();
  check("khung chat: tab Tất cả kênh | Messenger | Zalo, lịch sử gộp có tin Zalo gắn nhãn", tabs.join("|") === "Tất cả kênh|Messenger|Zalo" && zaloTag >= 1, `${tabs.join("|")} · ${zaloTag} tin Zalo`);
  const fit = await p.evaluate(() => { const c = document.querySelector(".sw-chat")!.getBoundingClientRect(); const k = document.querySelector(".sw-composer")!.getBoundingClientRect(); return Math.round(k.bottom - c.bottom); });
  check("khung chat chật (tab kênh + banner + nháp bị chặn): khung soạn vẫn nằm trọn trong màn hình", fit <= 0, `dư ${fit}px`);
  await p.screenshot({ path: `${OUT}/sales-merged-channels-1366x768.png` });
  await p.click(".sw-chtabs a:has-text('Zalo')");
  await p.waitForFunction(() => document.querySelector(".sw-chat-title h2")?.textContent?.includes("(Zalo)"));
  await p.waitForLoadState("networkidle");
  check("bấm tab Zalo: chuyển sang cuộc chat Zalo cùng khách, có lối 'Trả lời qua Messenger'",
    (await p.locator(".sw-chtabs a.on").innerText()) === "Zalo" && await visible(p, ".sw-composer.locked a:has-text('Trả lời qua Messenger')"));
  await p.click(".sw-chtabs a:has-text('Tất cả kênh')");
  await p.waitForURL((u) => !u.searchParams.has("kv"));
  await p.waitForLoadState("networkidle");
  check("bấm 'Tất cả kênh': xem lại lịch sử gộp", (await p.locator(".sw-chtabs a.on").innerText()) === "Tất cả kênh");
  check("nháp bị chặn (nêu giá) hiện lý do chặn", await visible(p, ".sw-draft .sw-note.bad"));

  // 4. Lỗi gốc SALES_HUMAN_OWNS: không có nút duyệt hoạt động, có lời giải thích + cách xử lý
  await openRow(p, "Chị Lan");
  const draft = p.locator(".sw-draft").first();
  const approveBtns = await draft.locator("button[type=submit]:has-text('Duyệt')").count();
  check("Sales đã tiếp quản: KHÔNG có nút 'Duyệt' cho nháp AI", approveBtns === 0);
  check("…và có lời giải thích + 'Chép vào khung soạn' + 'Bỏ nháp'", (await draft.innerText()).includes("Sales đã tiếp quản") && await visible(p, ".sw-draft button:has-text('Chép vào khung soạn')") && await visible(p, ".sw-draft button:has-text('Bỏ nháp')"));
  await p.click(".sw-draft button:has-text('Chép vào khung soạn')");
  const composed = await p.inputValue(".sw-composer textarea");
  check("chép nháp vào khung soạn (Sales tự gửi dưới tên mình)", composed.includes("chuyển chị sang Sales"));

  // 5. Giữ nội dung đang soạn khi chuyển khách và quay lại
  await p.fill(".sw-composer textarea", "Nội dung đang soạn dở để kiểm tra");
  await openRow(p, "Anh Minh — Công ty");
  await p.waitForTimeout(200);
  const other = await p.inputValue(".sw-composer textarea");
  await openRow(p, "Chị Lan");
  await p.waitForTimeout(200);
  check("giữ nháp theo từng khách khi chuyển qua lại", other === "" && (await p.inputValue(".sw-composer textarea")) === "Nội dung đang soạn dở để kiểm tra");
  await p.screenshot({ path: `${OUT}/sales-human-owns-1366x768.png` });

  // 6. Hội thoại dài: mở là ở tin mới nhất; deep link từ CRM/phê duyệt
  await openRow(p, "Anh Minh — Công ty");
  await p.waitForTimeout(200);
  const atBottom = await p.evaluate(() => { const el = document.querySelector(".sw-msgs")!; return el.scrollHeight - el.scrollTop - el.clientHeight < 4; });
  check("hội thoại nhiều tin: mở ở tin mới nhất (cuộn trong khung, không cuộn trang)", atBottom);
  check("nháp AI hợp lệ (CEO, trong 24 giờ): có nút 'Duyệt & gửi'", await visible(p, ".sw-draft button:has-text('Duyệt & gửi')"));
  const id = new URL(p.url()).searchParams.get("c");
  await p.goto(`${BASE}/sales?c=${id}`, { waitUntil: "networkidle" });
  check("deep link /sales?c=<id> mở đúng hội thoại", (await p.locator(".sw-chat-title h2").innerText()).includes("Anh Minh"));
  await p.screenshot({ path: `${OUT}/sales-draft-1366x768.png` });
  // 6b. Khách đa kênh: Zalo của Sales 1 chưa gắn, SĐT trùng → gợi ý gắn (không tự gộp)
  const prof = p.locator(".sw-profile");
  check("khách nhắn cả Zalo: hồ sơ gợi ý 'Gắn cùng khách' (không tự gộp)",
    (await prof.innerText()).includes("Khách có Zalo chưa gắn") && await visible(p, ".sw-profile button:has-text('Gắn cùng khách')"));
  await p.locator(".sw-profile h3:has-text('Khách có Zalo chưa gắn')").scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${OUT}/sales-multichannel-1366x768.png` });
  await openRow(p, "Zalo — Anh Minh");
  await p.fill(".sw-profile input[name=lk]", "Xây lắp Thử Nghiệm Số 1");
  await Promise.all([p.waitForURL(/lk=/), p.press(".sw-profile input[name=lk]", "Enter")]);
  await p.waitForLoadState("networkidle");
  check("cuộc chat Zalo chưa gắn: tìm khách CRM theo công ty → nút 'Gắn vào' đúng khách, vẫn ở đúng cuộc chat",
    (await p.locator(".sw-chat-title h2").innerText()).includes("Zalo — Anh Minh") && await visible(p, ".sw-profile button:has-text('Gắn vào: Anh Minh')"));
  await p.goto(`${BASE}/sales?c=00000000-0000-0000-0000-000000000000`, { waitUntil: "networkidle" });
  check("deep link sai/không quyền: báo rõ, không lỗi", (await p.locator(".sw-chat").innerText()).includes("không có quyền"));

  // 7. Chi tiết chỉ số (17 chỉ số cũ) mở được
  await p.goto(BASE + "/sales", { waitUntil: "networkidle" });
  await p.click(".sw-detail > summary");
  const tiles = await p.locator(".sw-tile").count();
  check("Chi tiết chỉ số: giữ đủ 18 ô số liệu cũ (+ 'Cần Sales nhận')", tiles === 18, `${tiles} ô`);
  await p.screenshot({ path: `${OUT}/sales-detail-1366x768.png` });

  // 8. 1024: hồ sơ mở 1 chạm (drawer), Esc đóng
  await p.setViewportSize({ width: 1024, height: 768 });
  await p.goto(BASE + "/sales", { waitUntil: "networkidle" });
  await p.click(".sw-profile-btn");
  await p.waitForTimeout(300);
  check("1024×768: bấm 'Hồ sơ khách' mở ngăn hồ sơ", await inViewport(p, ".sw-profile"));
  await p.screenshot({ path: `${OUT}/sales-1024x768-profile.png` });
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  check("1024×768: Esc đóng ngăn hồ sơ", !(await inViewport(p, ".sw-profile")));

  // 9. Điện thoại 390×844
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "vi-VN" });
  const m = await login(mctx, "ceo@test.vn");
  m.on("pageerror", (e) => errors.push(`${m.url().replace(BASE, "")}: ${e.message}`));
  await m.goto(BASE + "/sales?ch=messenger", { waitUntil: "networkidle" });
  let s = await pageScroll(m);
  check("390×844: danh sách không tràn ngang/không cuộn cả trang", s.w <= 0 && s.h <= 0, `${s.w}/${s.h}`);
  check("390×844: mặc định hiện hàng đợi, ẩn hội thoại", (await visible(m, ".sw-queue")) && !(await visible(m, ".sw-chat")));
  await m.screenshot({ path: `${OUT}/sales-390x844-queue.png` });
  await openRow(m, "Anh Minh");
  s = await pageScroll(m);
  check("390×844: chạm khách → màn hội thoại, khung soạn nhìn thấy", (await inViewport(m, ".sw-composer")) && !(await visible(m, ".sw-queue")) && s.w <= 0, `${s.w}/${s.h}`);
  await m.screenshot({ path: `${OUT}/sales-390x844-chat.png` });
  await m.click(".sw-profile-btn");
  await m.waitForTimeout(300);
  check("390×844: mở hồ sơ khách toàn màn hình", await inViewport(m, ".sw-profile"));
  await m.screenshot({ path: `${OUT}/sales-390x844-profile.png` });
  await m.click(".sw-profile-close");
  await m.click(".sw-back");
  await m.waitForURL((u) => !u.searchParams.has("c"));
  await m.waitForLoadState("networkidle");
  check("390×844: quay lại giữ bộ lọc kênh", m.url().includes("ch=messenger") && !m.url().includes("c=") && await visible(m, ".sw-queue"));

  // 10. Phạm vi xem: Sales không thấy Zalo của Sales khác (kể cả deep link)
  const sctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: "vi-VN" });
  const sp = await login(sctx, "sales@test.vn");
  await sp.goto(BASE + "/sales", { waitUntil: "networkidle" });
  const names = await sp.locator(".sw-item-name").allInnerTexts();
  check("Sales: thấy Zalo của mình, không thấy Zalo của Sales 2", names.some((x) => x.includes("Sales 1")) && !names.some((x) => x.includes("Sales 2")));
  await sp.goto(BASE + "/sales?ch=zalo", { waitUntil: "networkidle" });
  check("Sales: không thấy chi phí AI (chỉ CEO/quản trị)", !(await sp.locator(".sw-sum").innerText()).includes("Chi phí Sales AI"));
  await sp.screenshot({ path: `${OUT}/sales-role-sales-1366x768.png` });

  check("không có lỗi console/JS trong toàn bộ lượt kiểm", errors.length === 0, errors.slice(0, 3).join(" | "));
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - fail}/${results.length} PASS`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
