"use client";
/* CRM One-Screen V2 — tăng cường nhỏ phía trình duyệt (không tải dữ liệu, không gọi AI):
   - Đổi một ô chọn trong hàng lọc → tự lọc, điều hướng mềm (vẫn còn nút "Lọc" + form GET thường khi tắt JS).
   - Ngăn chi tiết: Escape để đóng, đưa focus vào ngăn khi mở, trả focus về đúng dòng khách khi đóng. */
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function AutoSubmit({ formId }: { formId: string }) {
  const router = useRouter();
  useEffect(() => {
    const f = document.getElementById(formId) as HTMLFormElement | null;
    if (!f) return;
    const onChange = (e: Event) => { if ((e.target as HTMLElement).tagName === "SELECT") f.requestSubmit(); };
    // Điều hướng mềm (không tải lại trang), bỏ ô trống khỏi URL cho gọn; trang 1 khi đổi lọc.
    const onSubmit = (e: SubmitEvent) => {
      e.preventDefault();
      const p = new URLSearchParams();
      for (const [k, v] of new FormData(f)) if (typeof v === "string" && v.trim()) p.set(k, v.trim());
      router.push(`${f.getAttribute("action") ?? ""}${p.size ? "?" + p.toString() : ""}`, { scroll: false });
    };
    f.addEventListener("change", onChange);
    f.addEventListener("submit", onSubmit);
    return () => { f.removeEventListener("change", onChange); f.removeEventListener("submit", onSubmit); };
  }, [formId, router]);
  return null;
}

export function DrawerKeys({ closeHref, leadId }: { closeHref: string; leadId: string }) {
  const router = useRouter();
  useEffect(() => {
    const panel = document.getElementById("cx-drawer");
    panel?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") router.push(closeHref, { scroll: false }); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Trả focus về dòng khách vừa mở (bảng giữ nguyên vị trí cuộn vì không tải lại trang).
      requestAnimationFrame(() => (document.querySelector(`[data-lead="${leadId}"] .cx-name`) as HTMLElement | null)?.focus({ preventScroll: true }));
    };
  }, [closeHref, leadId, router]);
  return null;
}
