import Link from "next/link";
import { requirePage } from "@/lib/session";
import { can } from "@/lib/rbac";
import { PageHead } from "@/components/ui";

export default async function MorePage() {
  const u = await requirePage();
  const items = [
    { href: "/crm/leads", label: "Khách hàng (CRM)", sub: "Hồ sơ khách, lịch chăm sóc, lịch sử Messenger/Zalo", show: can(u.role, "crm.read") },
    { href: "/crm/care", label: "Chăm sóc & hiệu quả", sub: "Việc chăm sóc, khách quá hạn, hiệu quả từng Sales", show: can(u.role, "crm.read") },
    { href: "/pipeline", label: "Phễu khách hàng", sub: "Lead theo giai đoạn", show: can(u.role, "crm.read") },
    { href: "/goals", label: "Mục tiêu", sub: "KPI tuần, tháng và nhịp thực tế", show: true },
    { href: "/team", label: "Nhân sự AI", sub: "7 vị trí: việc, kỹ năng, ngân sách, kết quả", show: true },
    { href: "/automation", label: "Workflow", sub: "n8n, nhịp điều phối, trang theo dõi, kiểm tra website", show: true },
    { href: "/quality", label: "Chất lượng & hiệu quả", sub: "QA, tiền lãng phí, chi phí trên mỗi kết quả", show: true },
    { href: "/crm", label: "Đại lý & lead", sub: "Danh sách doanh nghiệp, nhập, xét trùng", show: can(u.role, "crm.read") },
    { href: "/tasks", label: "Việc của AI", sub: "Hàng đợi và lịch sử", show: true },
    { href: "/system", label: "Tình trạng hệ thống", sub: "Nguồn dữ liệu, cảnh báo, 11 mã nhân sự cũ", show: true },
    { href: "/director", label: "Điều hành CMO", sub: "Chiến lược 90 ngày, kế hoạch ngày, bản đồ thị trường, tín hiệu, mâu thuẫn thông số", show: true },
    { href: "/dashboard", label: "Dashboard kinh doanh", sub: "KPI kinh doanh", show: true },
    { href: "/ceo-tasks", label: "Việc CEO giao", sub: "Việc anh giao A01 và báo cáo trả lời", show: true },
    { href: "/content", label: "Content Studio", sub: "Brief, nháp, QA, xuất bản", show: true },
    { href: "/creative", label: "Creative Studio", sub: "Thiết kế ảnh, thư viện ảnh, GPT kiểm duyệt, ảnh sản phẩm gốc", show: true },
    { href: "/ads", label: "Quảng cáo", sub: "Google Ads, Meta: trần chi, chiến dịch, đề xuất chờ duyệt, chuyển đổi", show: true },
    { href: "/analytics", label: "Chiến dịch & số liệu", sub: "UTM, GSC/GA4, chi phí, doanh thu", show: true },
    { href: "/pricing/kavix", label: "Bảng giá", sub: "Giá Kavix đã duyệt; So sánh F120 (chỉ tài khoản được cấp quyền)", show: can(u.role, "pricing.read") },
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
