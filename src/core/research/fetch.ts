import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { sha256 } from "@/lib/util";

/** Safe public fetch for A02/A07/A03: SSRF guard, robots.txt, per-host rate limit, size/time limits.
 *  Fetched text is UNTRUSTED data and is only ever passed to models inside <untrusted_data>. */

const USER_AGENT = "KavixMarketingBot/0.1 (+https://kavix.vn; research; contact via website)";
const MAX_BYTES = 2 * 1024 * 1024;
const lastHit = new Map<string, number>();
const robotsCache = new Map<string, { at: number; disallow: string[] }>();

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 6) {
    const x = ip.toLowerCase();
    return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || x.startsWith("::ffff:127.") || x.startsWith("::ffff:10.") || x.startsWith("::ffff:192.168.");
  }
  const p = ip.split(".").map(Number);
  return p[0] === 10 || p[0] === 127 || p[0] === 0 || (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
}

function privateAllowed() {
  return process.env.APP_ENV === "test" && process.env.ALLOW_PRIVATE_FETCH === "1";
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("URL không hợp lệ"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Chỉ cho phép http/https");
  if (u.username || u.password) throw new Error("Không cho phép URL có thông tin đăng nhập");
  if (u.port && !["80", "443"].includes(u.port) && !privateAllowed()) throw new Error("Cổng không được phép");
  if (privateAllowed()) return u;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("Host nội bộ bị chặn");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("Địa chỉ IP nội bộ bị chặn (SSRF)");
  return u;
}

async function robotsAllows(u: URL): Promise<boolean> {
  const origin = u.origin;
  let r = robotsCache.get(origin);
  if (!r || Date.now() - r.at > 3600_000) {
    let disallow: string[] = [];
    try {
      const res = await fetch(origin + "/robots.txt", { headers: { "user-agent": USER_AGENT }, redirect: "manual", signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        let applies = false;
        for (const line of (await res.text()).split(/\r?\n/)) {
          const [k, ...rest] = line.split(":");
          const v = rest.join(":").trim();
          if (/^user-agent$/i.test(k.trim())) applies = v === "*" || /kavix/i.test(v);
          else if (applies && /^disallow$/i.test(k.trim()) && v) disallow.push(v);
        }
      }
    } catch { disallow = []; }
    r = { at: Date.now(), disallow };
    robotsCache.set(origin, r);
  }
  return !r.disallow.some((d) => u.pathname.startsWith(d));
}

export interface FetchedPage {
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  text: string;
  capturedAt: string;
  hash: string;
}

export async function safeFetch(raw: string, opts: { minIntervalMs?: number } = {}): Promise<FetchedPage> {
  let u = await assertPublicUrl(raw);
  if (!(await robotsAllows(u))) throw new Error("robots.txt không cho phép thu thập trang này");
  const wait = (lastHit.get(u.host) ?? 0) + (opts.minIntervalMs ?? 2000) - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  let res: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    lastHit.set(u.host, Date.now());
    res = await fetch(u, { headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      u = await assertPublicUrl(new URL(res.headers.get("location")!, u).toString());
      continue;
    }
    break;
  }
  if (!res) throw new Error("Không tải được trang");
  const ct = res.headers.get("content-type") ?? "";
  if (!/text\/html|text\/plain|application\/xhtml/.test(ct)) throw new Error(`Định dạng không hỗ trợ: ${ct}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error("Trang quá lớn");
  const html = buf.toString("utf8");
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const text = htmlToText(html);
  return { url: raw, finalUrl: u.toString(), status: res.status, title: decodeEntities(title), text, capturedAt: new Date().toISOString(), hash: sha256(text) };
}

export function decodeEntities(s: string): string {
  return s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)));
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  ).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 60000);
}
