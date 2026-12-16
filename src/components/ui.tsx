import Link from "next/link";
import type { ReactNode } from "react";
import { fmtDateTime } from "@/lib/util";

export const TASK_STATUS: Record<string, { label: string; cls: string }> = {
  queued: { label: "Chờ chạy", cls: "info" },
  running: { label: "Đang chạy", cls: "info" },
  succeeded: { label: "Hoàn thành", cls: "ok" },
  needs_review: { label: "Cần xem", cls: "warn" },
  failed: { label: "Thất bại", cls: "bad" },
  blocked: { label: "Bị chặn", cls: "bad" },
  cancelled: { label: "Đã hủy", cls: "" },
};
export const CONTENT_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Nháp", cls: "" }, qa_pass: { label: "QA đạt", cls: "ok" }, qa_fail: { label: "QA lỗi", cls: "bad" }, approved: { label: "Đã duyệt", cls: "ok" },
  scheduled: { label: "Đã lên lịch", cls: "info" }, publishing: { label: "Đang đăng", cls: "info" }, published: { label: "Đã đăng", cls: "ok" }, failed: { label: "Lỗi", cls: "bad" },
  cancelled: { label: "Hủy", cls: "" }, unknown: { label: "Chưa rõ", cls: "warn" }, blocked: { label: "Bị chặn", cls: "bad" },
};
export const APPROVAL_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Chờ duyệt", cls: "warn" }, approved: { label: "Đã duyệt", cls: "ok" }, rejected: { label: "Từ chối", cls: "bad" },
  superseded: { label: "Hết hiệu lực (đã sửa)", cls: "" }, expired: { label: "Hết hạn", cls: "" }, used: { label: "Đã dùng", cls: "ok" },
};
export const ACTION_LABEL: Record<string, string> = {
  publish_website: "Đăng website", publish_social: "Đăng mạng xã hội", outreach: "Tiếp cận khách", claim_new: "Claim kỹ thuật mới",
  seo_change: "Thay đổi SEO kỹ thuật", ads_change: "Quảng cáo / ngân sách", price_commit: "Giá / cam kết", send_external: "Gửi ra ngoài", run_plan: "Chạy đề xuất của Giám đốc AI", escalation: "Vướng mắc chuyển cấp",
  tech_proposal: "Phương án kỹ thuật (A11)", content_plan: "Kế hoạch chủ đề bài web",
};
export const TIER_CLS: Record<string, string> = { A: "ok", B: "info", C: "" };

export function Chip({ map, value }: { map: Record<string, { label: string; cls: string }>; value: string }) {
  const m = map[value] ?? { label: value, cls: "" };
  return <span className={`chip ${m.cls}`}>{m.label}</span>;
}

export function ModeChip({ mode }: { mode: string | null | undefined }) {
  if (mode === "mock") return <span className="chip mock" title="Kết quả mô phỏng — không dùng vận hành">MOCK</span>;
  if (mode === "real") return <span className="chip info">AI thật</span>;
  return <span className="chip">Luật (không AI)</span>;
}

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const err = typeof sp.err === "string" ? sp.err : null;
  const denied = typeof sp.denied === "string" ? sp.denied : null;
  return (
    <>
      {ok && <div className="flash ok" role="status">{ok}</div>}
      {err && <div className="flash err" role="alert">{err}</div>}
      {denied && <div className="flash err" role="alert">Bạn không có quyền truy cập chức năng này ({denied}).</div>}
    </>
  );
}

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {sub && <div className="muted">{sub}</div>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function When({ d }: { d: Date | string | null | undefined }) {
  return <span className="muted">{fmtDateTime(d)}</span>;
}

export function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="muted" style={{ display: "inline-block", marginBottom: 8 }}>← {children}</Link>;
}

/** Simple line diff (LCS) for approval review. */
export function Diff({ before, after }: { before: string; after: string }) {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length, m = b.length;
  if (n * m > 400_000) return <div className="diff">{after}</div>;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { t: "same" | "add" | "del"; s: string }[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ t: "same", s: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: "del", s: a[i++] });
    else out.push({ t: "add", s: b[j++] });
  }
  while (i < n) out.push({ t: "del", s: a[i++] });
  while (j < m) out.push({ t: "add", s: b[j++] });
  return (
    <div className="diff">
      {out.map((l, k) => (l.t === "same" ? <span key={k}>{l.s + "\n"}</span> : <span key={k} className={l.t}>{(l.t === "add" ? "+ " : "- ") + l.s}</span>))}
    </div>
  );
}
