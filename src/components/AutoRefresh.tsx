"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-render the server page every few seconds while work is queued/running (stops by itself when idle). */
export function AutoRefresh({ active, everyMs = 3000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(t);
  }, [active, everyMs, router]);
  return active ? <p className="muted" aria-live="polite" style={{ fontSize: 13 }}>Đang xử lý… trang tự cập nhật.</p> : null;
}
