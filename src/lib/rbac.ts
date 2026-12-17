/** Server-side permission matrix (sheet 06). The UI hides what a role cannot do, but every
 *  mutation re-checks here. Agents are never approvers: they have no user role. */
export type Role = "ceo" | "admin" | "marketing" | "sales" | "technical" | "viewer";
export const ROLES: Role[] = ["ceo", "admin", "marketing", "sales", "technical", "viewer"];
export const ROLE_LABEL: Record<Role, string> = {
  ceo: "CEO", admin: "Quản trị", marketing: "Marketing", sales: "Sales", technical: "Kỹ thuật", viewer: "Chỉ xem",
};

const ALL: Role[] = ROLES;
export const PERMISSIONS = {
  "task.read": ALL,
  "task.create": ["ceo", "admin", "marketing"],
  "task.cancel": ["ceo", "admin"],
  "task.retry": ["ceo", "admin"],
  "task.review": ["ceo", "marketing", "admin"],
  "approval.read": ["ceo", "admin", "marketing", "sales", "technical"],
  "approval.decide.publish_website": ["ceo", "marketing"],
  "approval.decide.publish_social": ["ceo"],
  "approval.decide.claim_new": ["ceo", "technical"],
  "approval.decide.outreach": ["ceo", "sales", "marketing"],
  "approval.decide.send_external": ["ceo", "sales", "marketing"],
  "approval.decide.seo_change": ["ceo", "admin"],
  "approval.decide.ads_change": ["ceo"],
  "approval.decide.price_commit": ["ceo", "sales"],
  "approval.decide.run_plan": ["ceo"],
  "approval.decide.escalation": ["ceo"],
  "approval.decide.tech_proposal": ["ceo"],
  "approval.decide.content_plan": ["ceo"],
  "content.read": ALL,
  "content.edit": ["ceo", "marketing"],
  "content.request_approval": ["ceo", "marketing"],
  "knowledge.read": ALL,
  "knowledge.upload": ["ceo", "admin", "marketing", "technical"],
  "knowledge.approve": ["ceo", "technical"],
  "claim.submit": ["ceo", "marketing", "technical"],
  "claim.review": ["ceo", "technical"],
  "crm.read": ["ceo", "admin", "marketing", "sales", "viewer"],
  "company.import": ["ceo", "admin", "marketing", "sales"],
  "company.verify": ["ceo", "sales"],
  "company.assign": ["ceo", "sales", "admin"],
  "dedupe.decide": ["ceo", "sales", "admin"],
  "lead.stage": ["ceo", "sales"],
  "lead.create": ["ceo", "sales", "marketing"],
  "order.confirm": ["ceo", "sales"],
  "metrics.read": ALL,
  "metrics.import": ["ceo", "admin", "marketing"],
  "campaign.manage": ["ceo", "marketing"],
  "report.read": ALL,
  "settings.read": ["ceo", "admin"],
  "budget.set": ["ceo"],
  "agent.config": ["ceo", "admin"],
  "integration.manage": ["admin", "ceo"],
  "killswitch.set": ["ceo", "admin"],
  "audit.read": ["ceo", "admin"],
  "dlq.replay": ["ceo", "admin"],
  "user.manage": ["ceo", "admin"],
  // Trang điều hành AI/chi phí (Nhân sự AI, Workflow, Chất lượng, Ngân sách & chi phí, Tài nguyên AI, Hệ thống, Điều hành CMO,
  // Việc CEO giao, Việc của AI, Dashboard, Báo cáo CEO). Menu theo vai trò — CEO yêu cầu 17/12/2026.
  "ops.read": ["ceo", "admin"],
  // Bảng giá Kavix (giá bán trực tiếp đã duyệt). Ban hành giá: CEO hoặc tài khoản được cấp quyền BoD theo ID (kiểm ở DB).
  // Dữ liệu đối thủ / So sánh F120 KHÔNG cấp theo vai trò: chỉ tài khoản có quyền 'intel' theo ID (kmc.pricing_access).
  "pricing.read": ["ceo", "admin", "sales"],
  "pricing.edit": ["ceo", "admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined | null, perm: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[perm] as readonly Role[]).includes(role);
}
