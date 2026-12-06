"use client";
import { useActionState } from "react";
import { createUserAction } from "@/app/actions/domain";

export function CreateUser({ isCeo }: { isCeo: boolean }) {
  const [state, action, pending] = useActionState(createUserAction, null as { ok?: string; error?: string; password?: string } | null);
  return (
    <details className="card" open={!!state}>
      <summary>+ Tạo tài khoản</summary>
      {state?.error && <div className="flash err">{state.error}</div>}
      {state?.ok && (
        <div className="flash ok">{state.ok}<br />Mật khẩu một lần: <code style={{ fontSize: 14 }}>{state.password}</code><br /><small>Chỉ hiển thị một lần. Không gửi qua chat công khai.</small></div>
      )}
      <form action={action} className="grid two" style={{ marginTop: 8 }}>
        <input type="text" name="full_name" placeholder="Họ tên" required />
        <input type="email" name="email" placeholder="Email công việc" required />
        <select name="role" defaultValue="viewer" aria-label="Vai trò">
          {isCeo && <option value="ceo">CEO</option>}
          <option value="admin">Quản trị</option><option value="marketing">Marketing</option><option value="sales">Sales</option><option value="technical">Kỹ thuật/QC</option><option value="viewer">Chỉ xem</option>
        </select>
        <input type="text" name="provinces" placeholder="Tỉnh phụ trách (Sales)" />
        <label className="check"><input type="checkbox" name="sales_lead" /> Trưởng Sales (nhận lead dự phòng)</label>
        <button className="primary" disabled={pending}>{pending ? "Đang tạo…" : "Tạo tài khoản"}</button>
      </form>
    </details>
  );
}
