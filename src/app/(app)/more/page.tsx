import Link from "next/link";
import { requirePage } from "@/lib/session";
import { can } from "@/lib/rbac";
import { PageHead } from "@/components/ui";

export default async function MorePage() {
  const u = await requirePage();
  const items = [
    { href: "/director", label: "Điều hành A01", sub: "Chiến lược 90 ngày, kế hoạch ngày, bản đồ thị trường, tín hiệu, mâu thuẫn thông số", show: true },
    { href: "/dashboard", label: "Dashboard kinh doanh", sub: "KPI kinh doanh", show: true },
    { href: "/ceo-tasks", label: "Việc CEO giao", sub: "Việc anh giao A01 và báo cáo trả lời", show: true },
    { href: "/content", label: "Content Studio", sub: "Brief, nháp, QA, xuất bản", show: true },
    { href: "/analytics", label: "Chiến dịch & số liệu", sub: "UTM, GSC/GA4, chi phí, doanh thu", show: true },
    { href: "/knowledge", label: "Kho kiến thức", sub: "SKU, claim, catalogue, guideline", show: true },
    { href: "/reports", label: "Báo cáo CEO", sub: "Báo cáo ngày 07:00", show: true },
    { href: "/notifications", label: "Thông báo", sub: "", show: true },
    { href: "/settings", label: "Cài đặt & nhật ký", sub: "Kill switch, ngân sách, kết nối, DLQ", show: can(u.role, "settings.read") },
    { href: "/settings/agents", label: "Agent, model & lịch", sub: "", show: can(u.role, "settings.read") },
    { href: "/settings/users", label: "Người dùng", sub: "", show: can(u.role, "user.manage") },
    { href: "/settings/account", label: "Tài khoản của tôi", sub: "Đổi mật khẩu", show: true },
  ];
  return (
    <>
      <PageHead title="Thêm" />
      <section className="card">
        <ul className="list">{items.filter((i) => i.show).map((i) => (
          <li key={i.href}><Link href={i.href} className="item-title">{i.label}</Link>{i.sub && <div className="muted">{i.sub}</div>}</li>
        ))}</ul>
      </section>
    </>
  );
}
