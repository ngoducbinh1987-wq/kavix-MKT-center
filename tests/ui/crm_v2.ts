// E2E CRM One-Screen V2 (17/12/2026) — chạy trên DB cục bộ có dữ liệu thử ẩn danh (Sales không được giao 'Khách thử 40'). Không gửi tin, không tạo bản ghi.
// BASE_URL=http://localhost:3000 CRM_CEO_PW=... CRM_SALES_PW=... npx tsx tests/ui/crm_v2.ts
import { chromium, type BrowserContext } from "playwright-core";
const pwOf = (k: string): string => process.env[k] ?? (() => { throw new Error('Thiếu biến môi trường ' + k); })();
const B = process.env.BASE_URL ?? 'http://localhost:3000';
const res: { name: string; pass: boolean; extra: string }[] = []; const ok = (name: string, cond: unknown, extra = '') => { res.push({ name, pass: !!cond, extra }); };
async function login(ctx: BrowserContext, email: string, file: string) {
  const p = await ctx.newPage(); await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', pwOf(file));
  await Promise.all([p.waitForURL((u: URL) => !u.pathname.startsWith('/login')), p.click('form button.primary')]); return p;
}
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await login(ctx, process.env.CRM_CEO_EMAIL ?? 'ceo@example.test', 'CRM_CEO_PW');
  const errs: string[] = []; p.on('pageerror', (e: Error) => errs.push(String(e)));
  const reqs: string[] = []; p.on('request', (r: { url(): string }) => { const u = r.url(); if (/anthropic|openai|generativelanguage/.test(u)) reqs.push(u); });
  await p.goto(B + '/crm/leads', { waitUntil: 'networkidle' });
  const kpiLate = Number((await p.locator('.cx-kpi').nth(1).locator('b').innerText()).split('/')[0]);
  const chipLate = Number(await p.locator('.cx-quick a', { hasText: 'Quá hạn' }).locator('b').innerText());
  ok('KPI quá hạn = số trên nút lọc nhanh', kpiLate === chipLate, `${kpiLate}/${chipLate}`);
  await p.locator('.cx-kpi').nth(1).click(); await p.waitForURL(/quick=late/);
  await p.waitForLoadState('networkidle');
  const footTxt = await p.locator('.cx-foot').innerText();
  const n = Number(footTxt.match(/\/ (\d+) khách/)![1]);
  ok('Bấm KPI quá hạn → danh sách đúng số', n === kpiLate, `${n}`);
  const badges = await p.locator('.cx-table tbody tr').evaluateAll((rows: Element[]) => rows.map((r) => r.querySelector('.cx-b.red')?.textContent ?? ''));
  ok('Mọi dòng lọc quá hạn đều có nhãn "Quá hạn"', badges.every((t: string) => /Quá hạn/.test(t)), `${badges.length} dòng`);
  // Đổi ô chọn → tự lọc (JS), giữ quick
  await p.selectOption('select[name=grade]', 'B'); await p.waitForURL(/grade=B/); await p.waitForLoadState('networkidle');
  ok('Đổi ô chọn hạng → tự lọc, giữ lọc quá hạn, URL gọn', /quick=late/.test(p.url()) && /grade=B/.test(p.url()) && !/q=&/.test(p.url()), p.url().replace(B, ''));
  ok('Chip bộ lọc đang bật hiển thị', (await p.locator('.cx-active .cx-chip').count()) === 2);
  // Tìm kiếm không dấu
  await p.goto(B + '/crm/leads', { waitUntil: 'networkidle' });
  await p.fill('input[name=q]', 'khach thu 05'); await p.press('input[name=q]', 'Enter'); await p.waitForURL(/q=/); await p.waitForLoadState('networkidle');
  const names = await p.locator('.cx-table .cx-name').allInnerTexts();
  ok('Tìm không dấu "khach thu 05"', names.length === 1 && names[0] === 'Khách thử 05', names.join(','));
  // Sắp xếp theo tên + phân trang
  await p.goto(B + '/crm/leads?sort=name&size=12', { waitUntil: 'networkidle' });
  const n1 = await p.locator('.cx-table .cx-name').allInnerTexts();
  ok('Sắp xếp tên A–Z', JSON.stringify(n1) === JSON.stringify([...n1].sort((a, b) => a.localeCompare(b, 'vi'))), n1.slice(0, 3).join(','));
  await p.locator('.cx-pages a', { hasText: /^2$/ }).click(); await p.waitForURL(/page=2/); await p.waitForLoadState('networkidle');
  const n2 = await p.locator('.cx-table .cx-name').allInnerTexts();
  ok('Trang 2 tiếp nối, giữ sắp xếp + cỡ trang', n2.length === 12 && n2[0].localeCompare(n1[11], 'vi') > 0 && /sort=name/.test(p.url()) && /size=12/.test(p.url()), n2[0]);
  // Cuộn trong bảng, mở ngăn chi tiết, Escape đóng, giữ vị trí cuộn + focus
  await p.goto(B + '/crm/leads?quick=late', { waitUntil: 'networkidle' });
  await p.locator('.cx-tablewrap').evaluate((e: Element) => { e.scrollTop = 200; });
  const row = p.locator('.cx-table tbody tr').nth(6); const rowName = await row.locator('.cx-name').innerText();
  await row.locator('.cx-name').click(); await p.waitForSelector('#cx-drawer'); await p.waitForLoadState('networkidle');
  ok('Bấm tên → mở đúng khách', (await p.locator('#cx-drawer h2').innerText()) === rowName, rowName);
  ok('Ngăn mở giữ bộ lọc trong URL', /quick=late/.test(p.url()) && /open=/.test(p.url()) && /tab=profile/.test(p.url()));
  ok('Hồ sơ 360°: việc tiếp theo nằm trên cùng', /Việc tiếp theo/.test(await p.locator('.cx-dbody > :first-child').innerText()));
  await p.waitForTimeout(300);
  ok('Focus vào ngăn khi mở', await p.evaluate(() => document.activeElement?.id === 'cx-drawer'));
  await p.keyboard.press('Escape'); await p.waitForSelector('#cx-drawer', { state: 'detached' }); await p.waitForTimeout(400);
  const st = await p.locator('.cx-tablewrap').evaluate((e: Element) => e.scrollTop);
  ok('Escape đóng ngăn, giữ lọc', /quick=late/.test(p.url()) && !/open=/.test(p.url()), p.url().replace(B, ''));
  ok('Giữ vị trí cuộn bảng sau khi đóng', st >= 150, `scrollTop=${st}`);
  ok('Trả focus về đúng dòng khách', await p.evaluate((nm: string) => document.activeElement?.textContent === nm, rowName));
  // Tab lịch sử qua nút Xem: không lộ mã ID / mã sự kiện
  await p.locator('.cx-table tbody tr').first().locator('.cx-act').click(); await p.waitForURL(/tab=history/); await p.waitForLoadState('networkidle');
  const hist = await p.locator('.cx-chat').innerText();
  ok('Lịch sử: không có mã UUID / system: / webhook:', !/[0-9a-f]{8}-[0-9a-f]{4}-|system:|webhook:/.test(hist), hist.split('\n').slice(0, 4).join(' | '));
  ok('Lịch sử: có "Đã phân công Sales" + "Nhắc chăm sóc quá hạn"', /Đã phân công Sales/.test(hist) && /Nhắc chăm sóc quá hạn/.test(hist));
  // Tab khác + back trình duyệt
  await p.locator('.cx-tabs a', { hasText: 'Chăm sóc' }).click(); await p.waitForURL(/tab=care/);
  await p.goBack(); await p.waitForURL(/tab=history/);
  ok('Nút Back trình duyệt về tab trước', /tab=history/.test(p.url()));
  // Deep link cũ
  const id = new URL(p.url()).searchParams.get('open');
  await p.goto(`${B}/crm/leads?open=${id}&tab=opp`, { waitUntil: 'networkidle' });
  ok('Deep link ?open=&tab=opp mở đúng tab Cơ hội', (await p.locator('.cx-tabs a.on').innerText()) === 'Cơ hội');
  // Xuất CSV đúng bộ lọc
  await p.goto(B + '/crm/leads?quick=late', { waitUntil: 'networkidle' });
  const href = await p.locator('a', { hasText: 'Xuất danh sách' }).getAttribute('href') ?? '';
  const csv = await (await ctx.request.get(B + href)).text();
  const csvRows = csv.trim().split('\n').length - 1;
  ok('Xuất CSV theo bộ lọc quá hạn', href.includes('quick=late') && csvRows === kpiLate, `${csvRows} dòng`);
  // Nút Bộ lọc nâng cao
  await p.locator('.cx-adv summary').click();
  ok('“+ Bộ lọc” mở 4 lọc nâng cao', (await p.locator('.cx-advbox select').count()) === 4);
  const box = (await p.locator('.cx-advbox').boundingBox())!; const selH = await p.locator('.cx-advbox select').first().evaluate((e: Element) => e.getBoundingClientRect().height);
  ok('Hộp lọc nâng cao nằm trong màn hình, ô chọn cao bình thường', box.x >= 0 && box.x + box.width <= 1366 && selH < 40, `x=${Math.round(box.x)} w=${Math.round(box.width)} h=${Math.round(selH)}`);
  await p.selectOption('.cx-advbox select[name=channel]', 'pending'); await p.waitForURL(/channel=pending/); await p.waitForLoadState('networkidle');
  const chN = Number((await p.locator('.cx-foot').innerText()).match(/\/ (\d+) khách/)![1]);
  ok('Lọc nâng cao kênh "Chờ Zalo" giữ lọc quá hạn', /quick=late/.test(p.url()) && chN > 0 && chN <= kpiLate, `${chN}`);
  ok('Không lỗi JS trên trang', errs.length === 0, errs.join(' | ').slice(0, 200));
  ok('Không gọi dịch vụ AI từ trình duyệt', reqs.length === 0);
  // Mobile 390: hộp lọc nâng cao không tràn
  const mp = await ctx.newPage(); await mp.setViewportSize({ width: 390, height: 844 });
  await mp.goto(B + '/crm/leads', { waitUntil: 'networkidle' }); await mp.locator('.cx-adv summary').click();
  const mb = (await mp.locator('.cx-advbox').boundingBox())!;
  ok('Mobile 390: hộp lọc nâng cao nằm trong màn hình', mb.x >= 0 && mb.x + mb.width <= 390, `x=${Math.round(mb.x)} w=${Math.round(mb.width)}`);
  ok('Mobile 390: không cuộn ngang trang', await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mp.close();
  // Phạm vi Sales
  const ctx2 = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const q = await login(ctx2, process.env.CRM_SALES_EMAIL ?? 's1@example.test', 'CRM_SALES_PW');
  await q.goto(B + '/crm/leads', { waitUntil: 'networkidle' });
  const sub = await q.locator('.cx-head p').innerText();
  ok('Sales chỉ thấy khách được giao, không có cột/ô chọn Sales', /Khách được giao cho/.test(sub) && (await q.locator('select[name=owner]').count()) === 0 && (await q.locator('.cx-table thead th').count()) === 8, sub);
  const owners = await q.locator('.cx-stable tbody tr').count();
  ok('Bảng Sales của nhân viên chỉ 1 dòng (chính mình)', owners === 1, `${owners}`);
  // Sales thử mở hồ sơ không được giao
  await p.goto(B + '/crm/leads?q=' + encodeURIComponent('Khách thử 40'), { waitUntil: 'networkidle' });
  const foreignId = await p.locator('.cx-table tbody tr').first().getAttribute('data-lead');
  await q.goto(`${B}/crm/leads?open=${foreignId}&tab=history`, { waitUntil: 'networkidle' });
  const denied = await q.locator('#cx-drawer').innerText();
  ok('Sales mở hồ sơ không được giao → bị chặn, không lộ lịch sử', /banner|không|Không/.test(denied) && !(await q.locator('.cx-chat').count()), denied.slice(0, 80));
  const csv2 = await (await ctx2.request.get(B + '/crm/leads/export')).text();
  ok('Sales xuất CSV chỉ khách mình', !csv2.includes('Lê Sales Ba') && !csv2.includes('Trần Thị Sales'), `${csv2.trim().split('\n').length - 1} dòng`);
  console.log(JSON.stringify(res, null, 1));
  console.log(`PASS ${res.filter((x) => x.pass).length}/${res.length}`);
  await b.close();
})().catch((e) => { console.error(e); console.log(JSON.stringify(res, null, 1)); process.exit(1); });
