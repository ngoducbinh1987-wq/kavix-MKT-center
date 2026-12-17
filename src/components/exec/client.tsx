"use client";
/* Tổng quan điều hành V2 — phần tương tác phía trình duyệt. Chỉ hiển thị dữ liệu đã tải ở server: KHÔNG fetch thêm, KHÔNG gọi AI khi mở/lọc. */
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionGroup, ActionItem } from "@/v3/executive";
import { vnTimeDayMonth } from "@/v3/exec-format";

/** Ngăn chi tiết bên phải: nút mở là `trigger`, nội dung server-render sẵn. Escape/nút × đóng, focus vào ngăn khi mở và trả về nút khi đóng. */
export function ExecDrawer({ trigger, title, kicker, triggerClass, triggerLabel, children }: { trigger: ReactNode; title: string; kicker?: string; triggerClass?: string; triggerLabel?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); btn.current?.focus(); };
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" className={triggerClass ?? "ex-linkbtn"} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} aria-label={triggerLabel}>{trigger}</button>
      {open && (
        <div className="ex-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="ex-drawer" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
            <div className="ex-drawer-head">
              <div>{kicker && <span className="ex-tag">{kicker}</span>}<h2>{title}</h2></div>
              <button type="button" className="ex-close" onClick={() => setOpen(false)} aria-label="Đóng">×</button>
            </div>
            <div className="ex-drawer-body">{children}</div>
          </div>
        </div>
      )}
    </>
  );
}

const TABS: { key: "all" | ActionGroup; label: string }[] = [
  { key: "all", label: "Ưu tiên" }, { key: "ceo", label: "CEO duyệt" }, { key: "sales", label: "Kinh doanh" }, { key: "ai", label: "AI & ngân sách" }, { key: "notice", label: "Thông báo" },
];
const LEVEL_VI = { critical: "Nghiêm trọng", warning: "Cần chú ý", info: "Thông tin" } as const;
const ddmm = (iso: string) => vnTimeDayMonth(iso);

/** Hàng đợi việc cần điều hành: lọc theo nhóm ở trình duyệt (không tải lại). "Ưu tiên" = mọi việc trừ thông báo thường. Mỗi dòng mở trang gốc (duyệt/giao việc vẫn qua guard cũ). */
export function DecisionCenter({ items, counts }: { items: ActionItem[]; counts: Record<ActionGroup, number> }) {
  const [tab, setTab] = useState<"all" | ActionGroup>("all");
  const list = items.filter((a) => (tab === "all" ? a.group !== "notice" && a.level !== "info" : a.group === tab));
  const empty: Record<string, string> = { all: "Không có việc nghiêm trọng hoặc cần chú ý.", ceo: "Không có đề xuất nào chờ duyệt.", sales: "Không có cảnh báo kinh doanh.", ai: "Chi phí và đội AI trong ngưỡng.", notice: "Không có thông báo chưa đọc." };
  return (
    <>
      <div className="ex-tabs" role="tablist" aria-label="Lọc việc cần điều hành">
        {TABS.map((t) => {
          const n = t.key === "all" ? items.filter((a) => a.group !== "notice" && a.level !== "info").length : counts[t.key];
          return (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? "on" : ""} onClick={() => setTab(t.key)}>
              {t.label}{n > 0 && <b>{n > 999 ? "999+" : n}</b>}
            </button>
          );
        })}
      </div>
      <ul className="ex-actions" role="tabpanel">
        {list.length ? list.map((a) => (
          <li key={a.id}>
            <Link href={a.href} className={`ex-action lv-${a.level}`}>
              <span className="ex-mark" aria-hidden />
              <span className="ex-action-main">
                <span className="ex-action-title" title={a.title}><span className="sr-only">{LEVEL_VI[a.level]}: </span>{a.title}</span>
                <span className="ex-action-sub" title={a.detail}>{a.detail}{a.owner ? ` · ${a.owner}` : ""}{a.due ? ` · hạn ${ddmm(a.due)}` : ""}</span>
              </span>
              <span className={`ex-badge lv-${a.level}`}>{a.badge}</span>
              <span className="ex-chev" aria-hidden>›</span>
            </Link>
          </li>
        )) : <li className="ex-empty">{empty[tab]}</li>}
      </ul>
    </>
  );
}

/** Nút gửi form chống bấm trùng: khóa trong lúc server action đang chạy. */
export function SubmitOnce({ children, className }: { children: ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending} aria-busy={pending}>{pending ? "Đang gửi…" : children}</button>;
}
