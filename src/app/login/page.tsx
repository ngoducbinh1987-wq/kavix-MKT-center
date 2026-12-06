import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <div className="login-wrap">
      <div className="card login-card">
        <div style={{ fontWeight: 800, fontSize: 22, marginBottom: 2 }}>KAVIX <span style={{ color: "var(--brand)" }}>AI</span></div>
        <p className="muted">Trung tâm Marketing — đăng nhập bằng tài khoản được cấp</p>
        <LoginForm />
        <p className="muted" style={{ marginTop: 12 }}>Không có chức năng tự đăng ký. Liên hệ Quản trị để được cấp tài khoản.</p>
      </div>
    </div>
  );
}
