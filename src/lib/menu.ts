/** Menu theo vai trò (CEO yêu cầu 17/12/2026). Một nguồn duy nhất cho menu trái, thanh dưới (di động) và trang "Thêm".
 *  Menu chỉ ẩn mục; quyền thật vẫn kiểm ở máy chủ (requirePage/requireAction + RLS). Trang quản trị AI/chi phí còn chặn
 *  theo quyền "ops.read" để Sales không mở được bằng đường dẫn. */
import { PERMISSIONS, type Role } from "./rbac";

export type IconKey = "home" | "chat" | "target" | "crm" | "approve" | "content" | "image" | "megaphone" | "tag" | "team" | "flow" | "clip" | "chart" | "book" | "more";

export interface MenuItem { href: string; label: string; short?: string; icon: IconKey; roles: readonly Role[] }

const ALL: readonly Role[] = ["ceo", "admin", "marketing", "sales", "technical", "viewer"];
const OPS = PERMISSIONS["ops.read"];
const CRM = PERMISSIONS["crm.read"];

export const MENU: MenuItem[] = [
  { href: "/", label: "Tổng quan", icon: "home", roles: ["ceo", "admin", "marketing", "viewer"] },
  { href: "/chat", label: "Trao đổi với CMO AI", short: "Trao đổi", icon: "chat", roles: PERMISSIONS["task.create"] },
  { href: "/sales", label: "Bán hàng (Sales AI)", short: "Bán hàng", icon: "chat", roles: ["ceo", "admin", "marketing", "sales"] },
  { href: "/crm/leads", label: "Khách hàng (CRM)", short: "CRM", icon: "crm", roles: CRM },
  { href: "/pipeline", label: "Phễu khách hàng", short: "Phễu", icon: "crm", roles: CRM },
  { href: "/approvals", label: "Phê duyệt", short: "Duyệt", icon: "approve", roles: PERMISSIONS["approval.read"] },
  { href: "/pricing", label: "Bảng giá", short: "Giá", icon: "tag", roles: PERMISSIONS["pricing.read"] },
  { href: "/goals", label: "Mục tiêu", icon: "target", roles: ["ceo", "admin", "marketing", "sales", "viewer"] },
  { href: "/content", label: "Nội dung", icon: "content", roles: ["ceo", "admin", "marketing", "technical", "viewer"] },
  { href: "/creative", label: "Creative Studio", short: "Ảnh", icon: "image", roles: ["ceo", "admin", "marketing"] },
  { href: "/ads", label: "Quảng cáo", icon: "megaphone", roles: ["ceo", "admin", "marketing"] },
  { href: "/team", label: "Nhân sự AI", icon: "team", roles: OPS },
  { href: "/automation", label: "Workflow", icon: "flow", roles: OPS },
  { href: "/quality", label: "Chất lượng & hiệu quả", icon: "clip", roles: OPS },
  { href: "/analytics/cost", label: "Ngân sách & chi phí", icon: "chart", roles: OPS },
  { href: "/ai-resources", label: "Tài nguyên AI", icon: "chart", roles: OPS },
  { href: "/knowledge", label: "Kho kiến thức", icon: "book", roles: ALL },
  { href: "/more", label: "Thêm", icon: "more", roles: ALL },
];

/** Thanh dưới trên di động: tối đa 4 mục đầu theo thứ tự ưu tiên của vai trò + "Thêm". */
const BOTTOM: Record<Role, string[]> = {
  ceo: ["/", "/chat", "/sales", "/approvals"],
  admin: ["/", "/chat", "/sales", "/approvals"],
  marketing: ["/", "/content", "/sales", "/approvals"],
  sales: ["/sales", "/crm/leads", "/approvals", "/pricing"],
  technical: ["/approvals", "/knowledge", "/content"],
  viewer: ["/", "/crm/leads", "/content", "/knowledge"],
};

/** Trang con thuộc nhóm "Thêm" (để tô sáng nút Thêm trên di động). */
export const MORE_SECTIONS = ["/pipeline", "/goals", "/team", "/automation", "/quality", "/system", "/ceo-tasks", "/ads", "/dashboard", "/director", "/tasks", "/crm", "/content", "/analytics", "/knowledge", "/settings", "/more", "/notifications", "/pricing", "/creative", "/ai-resources"];

/** Các mục trong trang "Thêm". */
export const MORE_ITEMS: { href: string; label: string; sub: string; roles: readonly Role[] }[] = [
  { href: "/crm/leads", label: "Khách hàng (CRM)", sub: "Hồ sơ khách, lịch chăm sóc, lịch sử Messenger/Zalo", roles: CRM },
  { href: "/crm/care", label: "Chăm sóc & hiệu quả", sub: "Việc chăm sóc, khách quá hạn, hiệu quả từng Sales", roles: CRM },
  { href: "/pipeline", label: "Phễu khách hàng", sub: "Lead theo giai đoạn", roles: CRM },
  { href: "/crm", label: "Đại lý & lead", sub: "Danh sách doanh nghiệp, nhập, xét trùng", roles: CRM },
  { href: "/pricing", label: "Bảng giá", sub: "Giá Kavix đã duyệt; So sánh F120 (chỉ tài khoản được cấp quyền)", roles: PERMISSIONS["pricing.read"] },
  { href: "/goals", label: "Mục tiêu", sub: "KPI tuần, tháng và nhịp thực tế", roles: ["ceo", "admin", "marketing", "sales", "viewer"] },
  { href: "/content", label: "Content Studio", sub: "Brief, nháp, QA, xuất bản", roles: ["ceo", "admin", "marketing", "technical", "viewer"] },
  { href: "/creative", label: "Creative Studio", sub: "Thiết kế ảnh, thư viện ảnh, GPT kiểm duyệt, ảnh sản phẩm gốc", roles: ["ceo", "admin", "marketing"] },
  { href: "/ads", label: "Quảng cáo", sub: "Google Ads, Meta: trần chi, chiến dịch, đề xuất chờ duyệt, chuyển đổi", roles: ["ceo", "admin", "marketing"] },
  { href: "/analytics", label: "Chiến dịch & số liệu", sub: "UTM, GSC/GA4, chi phí, doanh thu", roles: ["ceo", "admin", "marketing"] },
  { href: "/knowledge", label: "Kho kiến thức", sub: "SKU, claim, catalogue, guideline", roles: ALL },
  { href: "/team", label: "Nhân sự AI", sub: "7 vị trí: việc, kỹ năng, ngân sách, kết quả", roles: OPS },
  { href: "/automation", label: "Workflow", sub: "n8n, nhịp điều phối, trang theo dõi, kiểm tra website", roles: OPS },
  { href: "/quality", label: "Chất lượng & hiệu quả", sub: "QA, tiền lãng phí, chi phí trên mỗi kết quả", roles: OPS },
  { href: "/ai-resources", label: "Tài nguyên AI", sub: "Quota gói Max, hạn mức, điều phối", roles: OPS },
  { href: "/tasks", label: "Việc của AI", sub: "Hàng đợi và lịch sử", roles: OPS },
  { href: "/system", label: "Tình trạng hệ thống", sub: "Nguồn dữ liệu, cảnh báo, 11 mã nhân sự cũ", roles: OPS },
  { href: "/director", label: "Điều hành CMO", sub: "Chiến lược 90 ngày, kế hoạch ngày, bản đồ thị trường, tín hiệu, mâu thuẫn thông số", roles: OPS },
  { href: "/dashboard", label: "Dashboard kinh doanh", sub: "KPI kinh doanh", roles: OPS },
  { href: "/ceo-tasks", label: "Việc CEO giao", sub: "Việc anh giao A01 và báo cáo trả lời", roles: OPS },
  { href: "/reports", label: "Báo cáo CEO", sub: "Báo cáo ngày 07:00", roles: OPS },
  { href: "/notifications", label: "Thông báo", sub: "", roles: ALL },
  { href: "/settings", label: "Cài đặt & nhật ký", sub: "Kill switch, ngân sách, kết nối, DLQ", roles: PERMISSIONS["settings.read"] },
  { href: "/settings/agents", label: "Agent, model & lịch", sub: "", roles: PERMISSIONS["settings.read"] },
  { href: "/settings/users", label: "Người dùng", sub: "", roles: PERMISSIONS["user.manage"] },
  { href: "/settings/account", label: "Tài khoản của tôi", sub: "Đổi mật khẩu", roles: ALL },
];

const has = (roles: readonly Role[], role: Role) => roles.includes(role);

export function menuFor(role: Role): MenuItem[] {
  return MENU.filter((m) => has(m.roles, role));
}

export function bottomFor(role: Role): MenuItem[] {
  const mine = menuFor(role);
  const picked = (BOTTOM[role] ?? []).map((h) => mine.find((m) => m.href === h)).filter((m): m is MenuItem => !!m).slice(0, 4);
  return [...picked, MENU.find((m) => m.href === "/more")!];
}

export function moreFor(role: Role) {
  return MORE_ITEMS.filter((m) => has(m.roles, role));
}

/** Trang mở đầu sau đăng nhập: "/" nếu vai trò có Tổng quan, không thì mục đầu tiên của menu. */
export function homeFor(role: Role): string {
  const mine = menuFor(role);
  return mine.some((m) => m.href === "/") ? "/" : (mine[0]?.href ?? "/more");
}
