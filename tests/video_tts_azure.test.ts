import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { azureSsml, azureTts, monthlyBudget } from "@/video/worker/tts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tts-"));

describe("Giọng đọc Azure Speech F0", () => {
  it("SSML tiếng Việt, thoát ký tự đặc biệt (không chèn được thẻ lạ)", () => {
    const x = azureSsml(`Cáp F120 <b>"chống cháy"</b> & an toàn`);
    expect(x).toContain("xml:lang='vi-VN'");
    expect(x).toContain("name='vi-VN-HoaiMyNeural'");
    expect(x).toContain("Cáp F120 &lt;b&gt;&quot;chống cháy&quot;&lt;/b&gt; &amp; an toàn");
    expect(x).not.toContain("<b>");
  });

  it("gọi đúng điểm cuối + tiêu đề, ghi tệp mp3; sai khóa → báo lỗi rõ, không thử mãi", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const ok = (async (u: string, init: RequestInit) => { calls.push({ url: String(u), headers: init.headers as Record<string, string> }); return new Response(new Uint8Array(4000)); }) as unknown as typeof fetch;
    const out = path.join(tmp, "a.mp3");
    expect(await azureTts("Xin chào", out, { key: "k", region: "southeastasia" }, ok)).toEqual({ chars: 8 });
    expect(fs.statSync(out).size).toBe(4000);
    expect(calls[0].url).toBe("https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1");
    expect(calls[0].headers).toMatchObject({ "Ocp-Apim-Subscription-Key": "k", "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3" });
    let n = 0;
    const bad = (async () => { n++; return new Response("", { status: 401 }); }) as unknown as typeof fetch;
    await expect(azureTts("Xin chào", out, { key: "sai", region: "southeastasia" }, bad)).rejects.toThrow(/401.*sai khóa/);
    expect(n).toBe(1);
    await expect(azureTts("x", out, { key: "k", region: "evil.com/x" }, ok)).rejects.toThrow(/REGION/);
  });

  it("trần ký tự theo tháng: cộng dồn, sang tháng mới đếm lại", () => {
    const f = path.join(tmp, "usage.json");
    const b = monthlyBudget(f, 1000, new Date("2026-12-16T00:00:00Z"));
    expect(b.canSpend(900)).toBe(true); b.add(900);
    expect(b.used()).toBe(900); expect(b.canSpend(200)).toBe(false);
    expect(monthlyBudget(f, 1000, new Date("2027-01-02T00:00:00Z")).used()).toBe(0);
  });
});
