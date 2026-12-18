"use client";
/* Sales Workspace — phần tương tác phía trình duyệt (không gọi API mới, không gọi AI):
   tìm kiếm/lọc có debounce (đổi URL), cuộn hội thoại, giữ nháp khi chuyển khách, chép nháp AI vào khung soạn, ngăn hồ sơ (drawer). */
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useLinkStatus } from "next/link";

/** Ô tìm kiếm + chọn kênh: đổi URL sau 300 ms ngừng gõ (không gọi theo từng phím), giữ hội thoại đang chọn. Không JS → form GET vẫn chạy. */
export function QueueSearch({ q, channel }: { q: string; channel: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [text, setText] = useState(q);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setText(q), [q]);
  const go = (patch: Record<string, string>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    p.delete("n"); p.delete("ok"); p.delete("err");
    const s = p.toString();
    start(() => router.replace(s ? `${path}?${s}` : path, { scroll: false }));
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <form className="sw-search" role="search" action={path} method="get" onSubmit={(e) => { e.preventDefault(); go({ q: text.trim() }); }} aria-busy={pending}>
      {[...sp.entries()].filter(([k]) => !["q", "ch", "n", "ok", "err"].includes(k)).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <input type="search" name="q" value={text} placeholder="Tìm khách, SĐT, nhu cầu…" aria-label="Tìm khách"
        onChange={(e) => { const v = e.target.value; setText(v); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => go({ q: v.trim() }), 300); }} />
      <select name="ch" defaultValue={channel} aria-label="Kênh" onChange={(e) => go({ ch: e.target.value })} key={channel}>
        <option value="">Mọi kênh</option><option value="messenger">Messenger</option><option value="zalo">Zalo</option><option value="website">Website</option><option value="email">Email</option>
      </select>
      {/* Không dùng <noscript> trong client component (lệch HTML khi hydrate, React #418). Nút ẩn: Enter vẫn gửi form khi không có JS. */}
      <button type="submit" className="sr-only" tabIndex={-1}>Lọc</button>
    </form>
  );
}

/** Chấm "đang mở…" trên hàng vừa bấm (không tải trước hàng loạt). */
export function RowPending() {
  const { pending } = useLinkStatus();
  // Chỉ hiện sau khi đã hydrate: nếu đang có điều hướng lúc trang vừa tải, pending=true ở trình duyệt nhưng máy chủ render rỗng → lệch HTML (React #418).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted && pending ? <span className="sw-rowpending" role="status" aria-label="Đang mở hội thoại" /> : null;
}

/** Danh sách tin: mở hội thoại → xuống tin mới nhất; đang đọc lịch sử thì KHÔNG tự cuộn khi có tin mới, chỉ hiện nút "Tin mới". */
export function ChatScroll({ convId, count, children }: { convId: string; count: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef({ convId: "", count: 0 });
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (last.current.convId !== convId) { el.scrollTop = el.scrollHeight; setFresh(false); }
    else if (count > last.current.count) { if (nearBottom) el.scrollTop = el.scrollHeight; else setFresh(true); }
    last.current = { convId, count };
  }, [convId, count]);
  return (
    <div className="sw-msgs-wrap">
      <div className="sw-msgs" ref={ref} tabIndex={0} aria-label="Nội dung hội thoại" role="log"
        onScroll={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) setFresh(false); }}>
        {children}
      </div>
      {fresh && <button type="button" className="sw-fresh small" onClick={() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; setFresh(false); }}>Tin mới ↓</button>}
    </div>
  );
}

const KEY = (id: string) => `kmc-sales-compose:${id}`;
/** Khung soạn: giữ nội dung đang gõ theo từng hội thoại (sessionStorage, chỉ trên máy này) khi chuyển khách; xóa khi đã gửi. */
export function ComposerField({ convId, disabled, placeholder, describedBy }: { convId: string; disabled: boolean; placeholder: string; describedBy?: string }) {
  const [v, setV] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    try { setV(sessionStorage.getItem(KEY(convId)) ?? ""); } catch { setV(""); }
    const fill = (e: Event) => { const t = (e as CustomEvent<string>).detail; setV(t); try { sessionStorage.setItem(KEY(convId), t); } catch { /* bỏ qua */ } ref.current?.focus(); };
    window.addEventListener("kmc-fill-composer", fill);
    const form = ref.current?.form;
    const clear = () => { try { sessionStorage.removeItem(KEY(convId)); } catch { /* bỏ qua */ } };
    form?.addEventListener("submit", clear);
    return () => { window.removeEventListener("kmc-fill-composer", fill); form?.removeEventListener("submit", clear); };
  }, [convId]);
  return (
    <textarea ref={ref} name="body" rows={2} value={v} disabled={disabled} required placeholder={placeholder} aria-label="Nội dung tin nhắn" aria-describedby={describedBy}
      onChange={(e) => { setV(e.target.value); try { sessionStorage.setItem(KEY(convId), e.target.value); } catch { /* bỏ qua */ } }}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
  );
}

/** Sales đã tiếp quản: chép nội dung nháp AI vào khung soạn để Sales tự gửi dưới tên mình. */
export function FillComposerButton({ text }: { text: string }) {
  return <button type="button" className="small" onClick={() => window.dispatchEvent(new CustomEvent("kmc-fill-composer", { detail: text }))}>Chép vào khung soạn</button>;
}

/** Nút mở/đóng hồ sơ khách (drawer ở màn hình hẹp). Esc để đóng. */
export function ProfileToggle({ target }: { target: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = document.getElementById(target);
    if (el) el.dataset.profile = open ? "open" : "closed";
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, target]);
  useEffect(() => {
    const close = () => setOpen(false);
    window.addEventListener("kmc-close-profile", close);
    return () => window.removeEventListener("kmc-close-profile", close);
  }, []);
  return <button type="button" className="small sw-profile-btn" aria-expanded={open} aria-controls="sw-profile" onClick={() => setOpen((o) => !o)}>{open ? "Đóng hồ sơ" : "Hồ sơ khách"}</button>;
}

export function ProfileClose() {
  return <button type="button" className="small ghost sw-profile-close" onClick={() => window.dispatchEvent(new Event("kmc-close-profile"))} aria-label="Đóng hồ sơ khách">✕</button>;
}

/** Hàng đang chọn luôn nằm trong vùng nhìn thấy của danh sách (mở từ deep link/CRM hoặc sau khi duyệt). */
export function KeepSelectedVisible({ id }: { id: string | null }) {
  useEffect(() => {
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [id]);
  return null;
}
