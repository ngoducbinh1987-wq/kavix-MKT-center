/* Dùng chung cho các tab Creative Studio (server components). */
import type { SessionUser } from "@/lib/auth-core";

export type SP = Record<string, string | string[] | undefined>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export type Perm = { edit: boolean; approveRef: boolean; ceo: boolean; config: boolean };
export type U = SessionUser;

export const REVIEW: Record<string, { label: string; cls: string }> = {
  none: { label: "Chưa kiểm duyệt", cls: "" },
  pending_gpt_review: { label: "Chờ GPT", cls: "info" },
  approved: { label: "Đã duyệt", cls: "ok" },
  revision_required: { label: "Cần sửa", cls: "warn" },
  rejected: { label: "Không đạt", cls: "bad" },
  human_review_required: { label: "Cần người duyệt", cls: "warn" },
};
export const DECISION: Record<string, { label: string; cls: string }> = {
  APPROVED: { label: "ĐẠT", cls: "ok" }, REVISION_REQUIRED: { label: "Cần sửa", cls: "warn" }, REJECTED: { label: "Không đạt", cls: "bad" },
  HUMAN_REVIEW_REQUIRED: { label: "Cần người duyệt", cls: "warn" }, PENDING_GPT_REVIEW: { label: "Chờ GPT", cls: "info" },
};
export const ORIGIN: Record<string, string> = { real_photo: "Ảnh thật", edited: "Ảnh thật đã chỉnh", composite_real_product: "Ghép sản phẩm thật", ai_simulated: "AI mô phỏng", technical: "Kỹ thuật (code)", reference: "Tham chiếu", licensed: "Có giấy phép" };
export const thumb = (id: string | null | undefined, w = 360) => (id ? `/api/creative/asset/${id}?w=${w}` : null);
export const vnd = (n: number | null | undefined) => (n === null || n === undefined ? "chưa xác định" : `${Math.round(Number(n)).toLocaleString("vi-VN")} đ`);
export const NA = "chưa xác định";

export function Chip({ m, v }: { m: Record<string, { label: string; cls: string }>; v: string | null | undefined }) {
  const x = m[v ?? ""] ?? { label: v ?? "—", cls: "" };
  return <span className={`chip ${x.cls}`}>{x.label}</span>;
}

export function Tile({ id, title, sub, chips, href }: { id: string; title: string; sub?: string; chips?: React.ReactNode; href?: string }) {
  return (
    <div className="cs-tile">
      <a className="thumb" href={href ?? `/api/creative/asset/${id}`} target={href ? undefined : "_blank"} rel="noreferrer">
        <img src={thumb(id, 320)!} alt={title} loading="lazy" />
      </a>
      <div className="meta"><b title={title}>{title}</b>{sub && <span className="muted">{sub}</span>}{chips && <span className="row" style={{ gap: 4 }}>{chips}</span>}</div>
    </div>
  );
}
