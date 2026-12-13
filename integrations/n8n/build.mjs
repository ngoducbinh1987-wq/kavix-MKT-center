/* Sinh 9 workflow n8n vào integrations/n8n/workflows/*.json. Chạy: node integrations/n8n/build.mjs
   Nguyên tắc: n8n thu thập + gọi API; luật quyết định nằm ở KMC (src/v3/automation.ts). Không node nào gửi khách, đăng bài, chi tiền hay gọi AI.
   Biến n8n: KMC_URL, (tùy chọn) VIETQR_URL. Mã bí mật nằm trong credential "KMC automation" (Header Auth: Authorization = Bearer …), không nằm trong file. */
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const DIR = fileURLToPath(new URL("./workflows/", import.meta.url));
mkdirSync(DIR, { recursive: true });
const CRED = { httpHeaderAuth: { id: "kmcAutomation01", name: "KMC automation" } };
const RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 4000 };
let x = 0;
const node = (name, type, typeVersion, parameters, extra = {}) => ({ id: `n${++x}`, name, type: `n8n-nodes-base.${type}`, typeVersion, position: [220 * (x % 9), 120 * Math.floor(x / 9)], parameters, ...extra });
const cron = (e) => node("Lịch", "scheduleTrigger", 1.2, { rule: { interval: [{ field: "cronExpression", expression: e }] } });
const kmcGet = (name, a) => node(name, "httpRequest", 4.2, { method: "GET", url: `={{ $env.KMC_URL }}/api/v3/automation/${a}`, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth", options: { timeout: 30000 } }, { credentials: CRED, ...RETRY });
const kmcPost = (name, a, body) => node(name, "httpRequest", 4.2, { method: "POST", url: `={{ $env.KMC_URL }}/api/v3/automation/${a}`, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth", sendBody: true, specifyBody: "json", jsonBody: body, options: { timeout: 110000 } }, { credentials: CRED, ...RETRY });
/** Tải trang công khai: thử 3 lần, giãn cách, hỏng thì đi tiếp (không làm hỏng cả lượt). */
const fetchPage = (name, url, size = 2, gap = 1500) => node(name, "httpRequest", 4.2, { method: "GET", url, sendHeaders: true, headerParameters: { parameters: [{ name: "User-Agent", value: "KavixMarketBot/1.0 (+https://kavix.vn)" }] }, options: { timeout: 25000, batching: { batch: { batchSize: size, batchInterval: gap } }, response: { response: { fullResponse: true, responseFormat: "text" } } } }, { ...RETRY, onError: "continueRegularOutput" });
const split = (name, field) => node(name, "splitOut", 1, { fieldToSplitOut: field, options: {} });
const code = (name, jsCode) => node(name, "code", 2, { jsCode });
const wf = (key, title, nodes, active = true, links = null) => {
  const connections = {};
  const L = links ?? nodes.slice(1).map((n, i) => [nodes[i].name, n.name, 0]);
  if (nodes[0].type.endsWith("scheduleTrigger")) { nodes = [...nodes, node("Chạy tay", "manualTrigger", 1, {})]; L.push(["Chạy tay", nodes[1].name, 0]); }
  for (const [a, b, out] of L) { connections[a] ??= { main: [] }; while (connections[a].main.length <= out) connections[a].main.push([]); connections[a].main[out].push({ node: b, type: "main", index: 0 }); }
  const j = { id: `kmc${key}workflow`, name: `${key} ${title}`, nodes, connections, active, settings: { executionOrder: "v1", timezone: "Asia/Ho_Chi_Minh", executionTimeout: 600, saveDataSuccessExecution: "none", saveDataErrorExecution: "all", ...(key === "N00" ? {} : { errorWorkflow: "kmcN00workflow" }) }, tags: [] };
  writeFileSync(`${DIR}${key}.json`, JSON.stringify(j, null, 2) + "\n");
};

wf("N00", "Bắt lỗi workflow", [node("Khi có lỗi", "errorTrigger", 1, {}),
  kmcPost("Báo KMC", "run", `={{ JSON.stringify({ workflow: ($json.workflow.name.match(/^N\\d{2}/) || ['N00'])[0], execution_id: 'err-' + ($json.execution?.id ?? $execution.id), status: 'error', error: String($json.execution?.error?.message ?? 'Không rõ lỗi').slice(0, 1500), detail: { node: $json.execution?.lastNodeExecuted ?? null } }) }}`)]);

{ const a = cron("*/15 * * * *"), b = kmcGet("Sức khỏe KMC", "status"), c = node("Có cảnh báo?", "if", 2.2, { conditions: { options: { caseSensitive: true, typeValidation: "loose", version: 2 }, conditions: [{ id: "c1", leftValue: "={{ $json.ok }}", rightValue: false, operator: { type: "boolean", operation: "false", singleValue: true } }], combinator: "and" }, options: {} }),
    d = kmcPost("Gửi cảnh báo nội bộ", "alert", "={{ JSON.stringify({ workflow: 'N01', execution_id: String($execution.id), alerts: $json.alerts }) }}");
  wf("N01", "Canh lead và sức khỏe hệ thống", [a, b, c, d], true, [[a.name, b.name, 0], [b.name, c.name, 0], [c.name, d.name, 0]]); }

wf("N02", "Theo dõi đối thủ và quy chuẩn", [cron("10 6,18 * * *"), kmcGet("Danh sách trang", "watch-list"), split("Từng trang", "pages"), fetchPage("Tải trang", "={{ $json.url }}"),
  code("Gom kết quả", `const src = $('Từng trang').all();
const pages = $input.all().map((r, i) => { const j = r.json; const ok = typeof j.data === 'string'; return { id: src[i].json.id, status: ok ? (j.statusCode ?? 200) : Number(j.error?.status ?? j.error?.httpCode ?? 0) || 0, html: ok ? j.data.slice(0, 300000) : null, error: ok ? null : String(j.error?.message ?? 'lỗi tải').slice(0, 280) }; });
return [{ json: { workflow: 'N02', execution_id: String($execution.id), pages } }];`),
  kmcPost("Gửi KMC", "pages", "={{ JSON.stringify($json) }}")]);

wf("N03", "Xác minh doanh nghiệp theo MST", [cron("40 10 * * *"), kmcGet("Hàng chờ xác minh", "verify-queue"), split("Từng doanh nghiệp", "companies"), fetchPage("Tra đăng ký", "={{ ($env.VIETQR_URL || 'https://api.vietqr.io') + '/v2/business/' + $json.tax_code }}", 1, 2500),
  code("Gom kết quả", `const src = $('Từng doanh nghiệp').all();
const results = $input.all().flatMap((r, i) => { let d; try { d = JSON.parse(r.json.data); } catch { return []; } /* tra lỗi mạng → bỏ qua lượt này, không tính là trượt */
  const t = src[i].json.tax_code; return [{ company_id: src[i].json.id, tax_code: t, name: d.code === '00' ? (d.data?.name ?? null) : null, url: 'https://api.vietqr.io/v2/business/' + t }]; });
return [{ json: { workflow: 'N03', execution_id: String($execution.id), results } }];`),
  kmcPost("Gửi KMC", "verifications", "={{ JSON.stringify($json) }}")]);

wf("N04", "Tin dự án và gói thầu", [cron("25 */6 * * *"), kmcGet("Danh sách nguồn tin", "feed-list"), split("Từng nguồn", "feeds"), fetchPage("Tải tin", "={{ $json.url }}"),
  code("Đọc RSS", `const un = (s) => (s ?? '').replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
const items = [];
for (const r of $input.all()) { const xml = typeof r.json.data === 'string' ? r.json.data : ''; for (const m of xml.matchAll(/<item[\\s>]([\\s\\S]*?)<\\/item>/g)) { const g = (t) => un((m[1].match(new RegExp('<' + t + '[^>]*>([\\\\s\\\\S]*?)</' + t + '>')) ?? [])[1]); const link = g('link'); if (!/^https?:/.test(link)) continue; items.push({ title: g('title').replace(/<[^>]+>/g, '').slice(0, 390), link: link.slice(0, 490), date: g('pubDate') || null, summary: g('description').replace(/<[^>]+>/g, ' ').slice(0, 1500) }); } }
return [{ json: { workflow: 'N04', execution_id: String($execution.id), items: items.slice(0, 300) } }];`),
  kmcPost("Gửi KMC", "news", "={{ JSON.stringify($json) }}")]);

wf("N05", "Kiểm tra SEO kavix.vn", [cron("30 5 * * 1"), kmcGet("Danh sách trang KAVIX", "site-pages"), split("Từng trang", "pages"), fetchPage("Tải trang", "={{ $json.url }}", 1, 2000),
  code("Gom kết quả", `const src = $('Từng trang').all();
const pages = $input.all().map((r, i) => { const j = r.json; const ok = typeof j.data === 'string'; const html = ok ? (/application\\/ld\\+json/i.test(j.data) ? '<!--k--><meta data-k="application/ld+json">' : '') + j.data.replace(/<(script|style|svg|noscript)[\\s\\S]*?<\\/\\1>/gi, '').slice(0, 60000) : null; return { url: src[i].json.url, status: ok ? (j.statusCode ?? 200) : Number(j.error?.status ?? j.error?.httpCode ?? 0) || 0, html }; });
return [{ json: { workflow: 'N05', execution_id: String($execution.id), pages: pages.slice(0, 60) } }];`),
  kmcPost("Gửi KMC", "seo", "={{ JSON.stringify($json) }}")]);

wf("N06", "Báo cáo thị trường và hiệu quả tuần", [cron("30 16 * * 5"), kmcPost("Lập báo cáo", "weekly-report", "={{ JSON.stringify({ workflow: 'N06', execution_id: String($execution.id) }) }}")]);

wf("N07", "Nhập danh sách doanh nghiệp", [node("Nhận danh sách", "webhook", 2, { httpMethod: "POST", path: "kmc-companies", authentication: "headerAuth", responseMode: "lastNode", options: {} }, { webhookId: "kmc-companies", credentials: CRED }),
  kmcPost("Gửi KMC", "companies", "={{ JSON.stringify({ workflow: 'N07', execution_id: String($execution.id), companies: $json.body.companies ?? [] }) }}")]);
// N08 (V4): sự kiện SOP do KMC phát hiện → webhook routine Paperclip "R-SU-KIEN" (đánh thức A01) → báo KMC đã giao.
// URL webhook điền lúc cài (deploy/v4/install-n08.sh), mã bí mật nằm trong credential "Paperclip sự kiện", không nằm trong file.
{ const PC = { httpHeaderAuth: { id: "pcEvent01", name: "Paperclip sự kiện" } };
  const a = cron("*/15 * * * *"), b = kmcGet("Sự kiện chờ", "sop-events"), c = split("Từng sự kiện", "events"),
    d = node("Gửi Paperclip", "httpRequest", 4.2, { method: "POST", url: "__PAPERCLIP_EVENT_URL__", authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth", sendBody: true, specifyBody: "json",
      jsonBody: "={{ JSON.stringify({ su_kien: $json.su_kien, tieu_de: $json.tieu_de, sop: $json.sop, noi_dung: $json.noi_dung, ma: $json.ma }) }}",
      options: { timeout: 30000, batching: { batch: { batchSize: 1, batchInterval: 2000 } }, response: { response: { fullResponse: true, neverError: true } } } }, { credentials: PC, ...RETRY, onError: "continueRegularOutput" }),
    e = code("Kết quả giao", `const src = $('Từng sự kiện').all();
const ok = [], bad = [];
$input.all().forEach((r, i) => { const s = Number(r.json.statusCode ?? 0); (s >= 200 && s < 300 ? ok : bad).push(src[i].json.id); });
const out = [];
if (ok.length) out.push({ json: { ids: ok, ok: true } });
if (bad.length) out.push({ json: { ids: bad, ok: false, error: 'Paperclip trả lỗi' } });
return out;`),
    f = kmcPost("Báo KMC", "sop-events-ack", "={{ JSON.stringify($json) }}");
  wf("N08", "Sự kiện SOP sang Paperclip", [a, b, c, d, e, f], true, [[a.name, b.name, 0], [b.name, c.name, 0], [c.name, d.name, 0], [d.name, e.name, 0], [e.name, f.name, 0]]); }
console.log("Đã sinh N00–N08");
