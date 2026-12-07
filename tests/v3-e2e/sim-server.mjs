/* Máy chủ MÔ PHỎNG cho kiểm thử V3 trong môi trường kín (không internet): (1) Claude API, (2) trang đối thủ, (3) RSS báo, (4) API tra MST, (5) website.
   Dữ liệu hư cấu, chỉ chứng minh đường đi của hệ thống — không phải kết quả kinh doanh. */
import http from "node:http";
let hits = 0, rss = 0, flaky = 0;
const company = (n, p, kind) => ({ legal_name: `Công ty TNHH ${kind} Mô Phỏng ${n}`, province: p, category: kind === "PCCC" ? "nha_thau_pccc" : "dai_ly_vat_tu_dien", website: null, business_phone: null, tax_code: `010999${String(1000 + n)}`, address: p,
  evidence: kind === "PCCC" ? "Thi công lắp đặt hệ thống báo cháy, chữa cháy cho nhà xưởng" : "Cửa hàng phân phối dây cáp điện, vật tư điện", source_url: `https://danhba-mophong.vn/${n}`, approach: "Giới thiệu F120 kèm phiếu thử nghiệm" });
const AI = {
  prospect_discover: (b) => { const t = JSON.stringify(b.messages); const pc = /nha_thau/.test(t); const p = /"province\\*":\\*"([^"\\]+)/.exec(t)?.[1] ?? "Hà Nội"; const base = ++hits * 10; const cs = [1, 2, 3, 4, 5, 6].map((i) => company(base + i, p, pc ? "PCCC" : "Điện"));
    return { json: { companies: cs }, search: cs.map((c) => ({ url: c.source_url, title: c.legal_name })) }; },
  market_scan: () => ({ json: { items: [{ type: "project", title: "Khởi công nhà máy mô phỏng tại Bắc Ninh", province: "Bắc Ninh", summary: "Dự án nhà xưởng 5 ha, cần hệ thống PCCC và điện nhẹ.", source_url: "https://baobacninh.vn/mo-phong", date: new Date().toISOString().slice(0, 10), action: "Tìm nhà thầu M&E, PCCC của dự án" }] }, search: [{ url: "https://baobacninh.vn/mo-phong", title: "x" }] }),
  registry_lookup: (b) => { const ids = [...JSON.stringify(b.messages).matchAll(/company_id\\*":\\*"([0-9a-f-]{36})\\*",\\*"name\\*":\\*"([^"\\]+)\\*",\\*"province\\*":\\*"?([^"\\,]*)\\*"?,\\*"tax_code\\*":\\*"?(\d+)?/g)];
    return { json: { results: ids.map((m) => ({ company_id: m[1], registry_url: m[4] ? `https://masothue.com/${m[4]}` : null })) }, search: ids.filter((m) => m[4]).map((m) => ({ url: `https://masothue.com/${m[4]}`, title: `${m[4]} - ${m[2].toUpperCase()}` })) }; },
};
const send = (res, s, body, type = "application/json") => { res.writeHead(s, { "content-type": type }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
http.createServer((req, res) => {
  let raw = ""; req.on("data", (d) => (raw += d)); req.on("end", () => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/v1/messages") {
      const b = JSON.parse(raw); const tool = b.tools.at(-1).name; const f = AI[tool];
      if (!f) return send(res, 400, { error: { message: `sim: no reply for ${tool}` } });
      const r = f(b);
      return send(res, 200, { id: "sim", stop_reason: "tool_use", content: [...(r.search ? [{ type: "web_search_tool_result", content: r.search }] : []), { type: "tool_use", name: tool, input: r.json }], usage: { input_tokens: 9000, output_tokens: 2200, server_tool_use: { web_search_requests: r.search ? 3 : 0 } } });
    }
    if (u.pathname.startsWith("/v2/business/")) { const t = u.pathname.split("/").pop(); const n = Number(t.slice(6)) - 1000;
      return send(res, 200, n > 0 ? { code: "00", desc: "ok", data: { id: t, name: `CÔNG TY TNHH ${Math.floor(n / 10) % 2 ? "ĐIỆN" : "PCCC"} MÔ PHỎNG ${n}`, address: "Mô phỏng" } } : { code: "51", desc: "không có", data: null }); }
    if (u.pathname === "/rss") { rss++; return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Báo mô phỏng</title>
<item><title>Phú Thọ khởi công cụm công nghiệp mô phỏng 80 ha</title><link>https://baophutho.vn/sim-1</link><pubDate>${new Date().toUTCString()}</pubDate><description>Dự án nhà xưởng cần hệ thống điện, PCCC.</description></item>
<item><title>Mời thầu gói thầu hệ thống báo cháy bệnh viện tại Thái Nguyên</title><link>https://baothainguyen.vn/sim-2</link><pubDate>${new Date().toUTCString()}</pubDate><description>Gói thầu cơ điện, phòng cháy.</description></item>
<item><title>Giá vàng hôm nay tăng</title><link>https://baophutho.vn/sim-3</link><pubDate>${new Date().toUTCString()}</pubDate><description>Không liên quan.</description></item></channel></rss>`, "application/rss+xml"); }
    if (u.pathname === "/competitor") return send(res, 200, `<html><body><p>Hãng cáp mô phỏng: cáp chống cháy cho công trình dân dụng</p>${globalThis.changed ? "<p>Ra mắt dòng cáp tín hiệu chống cháy mới kèm chính sách chiết khấu cho đại lý miền Bắc từ quý 1</p>" : ""}</body></html>`, "text/html");
    if (u.pathname === "/flaky") return ++flaky % 3 ? send(res, 503, "busy") : send(res, 200, "<p>Trang hay lỗi nhưng thử lại lần ba thì được, nội dung đủ dài</p>", "text/html");
    if (u.pathname === "/change") { globalThis.changed = true; return send(res, 200, { ok: true }); }
    if (u.pathname.startsWith("/site")) return send(res, 200, "<html><head><title>Trang mô phỏng</title></head><body><h1>A</h1></body></html>", "text/html");
    send(res, 404, "no");
  });
}).listen(4010, "127.0.0.1", () => console.log("sim on 4010"));
