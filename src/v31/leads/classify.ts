/* V3.1 Lead-to-Deal — phân loại lead bằng luật (0 đồng AI), có giải thích.
   - segment: nhà thầu / đại lý / NPP / chủ đầu tư / tư vấn / khác
   - priority: hot (cần hàng, có dự án/số lượng, xin báo giá) / warm / cold
   - nguồn quảng cáo: gclid/gbraid/wbraid → Google; fbclid hoặc Lead Ads → Meta; utm_campaign
   Hệ thống không tự liên hệ khách: kết quả chỉ để chuyển Sales đúng người, đúng hạn. */
import { stripAccents } from "@/lib/util";

export const LEAD_CLASSIFY_VERSION = "lead-v31-2026-12-10";
export type Segment = "nha_thau" | "dai_ly" | "npp" | "chu_dau_tu" | "tu_van" | "khac";
export type Priority = "hot" | "warm" | "cold";
export const SEGMENT_LABEL: Record<Segment, string> = { nha_thau: "Nhà thầu", dai_ly: "Đại lý", npp: "Nhà phân phối", chu_dau_tu: "Chủ đầu tư", tu_van: "Tư vấn thiết kế", khac: "Khác" };
export const PRIORITY_LABEL: Record<Priority, string> = { hot: "Gấp", warm: "Quan tâm", cold: "Tìm hiểu" };
/** Hạn liên hệ lần đầu (phút) theo mức ưu tiên — mặc định, CEO/Sales chỉnh trong org_settings.lead_sla.priority_minutes. */
export const DEFAULT_SLA_MIN: Record<Priority, number> = { hot: 15, warm: 120, cold: 1440 };

export interface LeadInput {
  form: string; need?: string | null; product_interest?: string | null; company_name?: string | null;
  utm?: Record<string, string> | null; page_url?: string | null; ad?: { platform: "google" | "meta"; campaign_id?: string | null } | null;
}
export interface LeadClass {
  segment: Segment; priority: Priority; reasons: string[];
  ad_platform: "google" | "meta" | null; ad_campaign_external_id: string | null; utm_campaign: string | null; click_ids: Record<string, string>;
}

const SEG_RULES: [Segment, RegExp][] = [
  ["npp", /nha phan phoi|\bnpp\b|phan phoi (cap|vat tu|thiet bi)|tong dai ly/],
  ["dai_ly", /dai ly|cua hang|cua hang dien|ban le|nhap hang|lam dai ly|hop tac phan phoi/],
  ["tu_van", /tu van thiet ke|thiet ke (pccc|m&e|me|dien)|don vi tu van|tham tra/],
  ["chu_dau_tu", /chu dau tu|ban quan ly du an|\bbqlda\b|cdt\b/],
  ["nha_thau", /nha thau|thi cong|cong trinh|du an|lap dat|tong thau|pccc|m&e|\bme\b|co dien/],
];
const HOT = /bao gia|gia ban|bang gia|can gap|can ngay|trong tuan|tuan nay|so luong|\d+\s*(m|met|cuon|km|cuộn)\b|\d{3,}\s*m\b|du an|trung thau|dang thi cong|giao hang|nhap hang/;
const WARM = /catalog|thong so|tai lieu|mau|tu van|lua chon|so sanh|tieu chuan/;

function clickIds(utm: Record<string, string> | null | undefined, pageUrl: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const take = (k: string, v: string | null | undefined) => { if (v && /^[A-Za-z0-9_\-.~]{6,300}$/.test(v)) out[k] = v; };
  for (const k of ["gclid", "gbraid", "wbraid", "fbclid"]) take(k, utm?.[k]);
  if (pageUrl) {
    try { const u = new URL(pageUrl); for (const k of ["gclid", "gbraid", "wbraid", "fbclid"]) take(k, out[k] ?? u.searchParams.get(k)); } catch { /* không phải URL đầy đủ */ }
  }
  return out;
}

export function classifyLead(l: LeadInput): LeadClass {
  const text = stripAccents(`${l.need ?? ""} ${l.product_interest ?? ""} ${l.company_name ?? ""}`).toLowerCase();
  const reasons: string[] = [];
  let segment: Segment = "khac";
  if (l.form === "dealer_application") { segment = "dai_ly"; reasons.push("form đăng ký đại lý"); }
  for (const [s, re] of SEG_RULES) {
    if (segment !== "khac") break;
    const m = re.exec(text);
    if (m) { segment = s; reasons.push(`nhóm "${SEGMENT_LABEL[s]}" vì có "${m[0]}"`); }
  }
  if (segment === "dai_ly" && /nha phan phoi|\bnpp\b|tong dai ly/.test(text)) { segment = "npp"; reasons.push("ghi nhà phân phối"); }

  let priority: Priority = "cold";
  const hot = HOT.exec(text);
  if (l.form === "rfq" || l.form === "sample_request") { priority = "hot"; reasons.push(l.form === "rfq" ? "xin báo giá" : "xin mẫu"); }
  else if (hot) { priority = "hot"; reasons.push(`có "${hot[0]}"`); }
  else if (l.form === "dealer_application" || l.form === "project" || WARM.test(text)) { priority = "warm"; reasons.push("quan tâm sản phẩm / hợp tác"); }

  const ids = clickIds(l.utm, l.page_url);
  const src = (l.utm?.utm_source ?? "").toLowerCase();
  let ad_platform: "google" | "meta" | null = l.ad?.platform ?? null;
  if (!ad_platform && (ids.gclid || ids.gbraid || ids.wbraid || (src === "google" && /cpc|paid|ppc/.test(l.utm?.utm_medium ?? "")))) ad_platform = "google";
  if (!ad_platform && (ids.fbclid || /^(facebook|fb|meta|instagram|ig)$/.test(src))) ad_platform = "meta";
  if (ad_platform) reasons.push(`nguồn quảng cáo ${ad_platform === "google" ? "Google" : "Meta"}`);
  const camp = l.ad?.campaign_id ?? l.utm?.utm_id ?? null;
  return {
    segment, priority, reasons, ad_platform, click_ids: ids,
    ad_campaign_external_id: camp && /^[A-Za-z0-9_-]{1,40}$/.test(camp) ? camp : null,
    utm_campaign: l.utm?.utm_campaign ? l.utm.utm_campaign.slice(0, 200) : null,
  };
}

export function slaMinutes(p: Priority, settings: { priority_minutes?: Partial<Record<Priority, number>> } | null | undefined): number {
  const v = Number(settings?.priority_minutes?.[p]);
  return Number.isFinite(v) && v >= 5 && v <= 7 * 24 * 60 ? v : DEFAULT_SLA_MIN[p];
}
