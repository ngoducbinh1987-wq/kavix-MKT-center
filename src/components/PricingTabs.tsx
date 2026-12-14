import Link from "next/link";

/** Thanh mục "Bảng giá". Tab đối thủ chỉ hiện khi tài khoản có quyền 'intel' theo ID (dữ liệu vẫn được chặn ở máy chủ + RLS). */
export function PricingTabs({ active, intel }: { active: "model" | "kavix" | "f120" | "import" | "data"; intel: boolean }) {
  const tabs = [
    { k: "model", href: "/pricing/model", label: "Bảng so sánh giá", show: intel },
    { k: "kavix", href: "/pricing/kavix", label: "Giá Kavix", show: true },
    { k: "f120", href: "/pricing/f120", label: "So sánh F120", show: intel },
    { k: "import", href: "/pricing/f120/import", label: "Báo giá đối thủ", show: intel },
    { k: "data", href: "/pricing/f120/data", label: "Chỉ số & quy tắc", show: intel },
  ].filter((t) => t.show);
  return (
    <nav className="row" aria-label="Bảng giá" style={{ marginBottom: 12 }}>
      {tabs.map((t) => <Link key={t.k} href={t.href} className={`btn small${t.k === active ? " primary" : ""}`} aria-current={t.k === active ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
}
