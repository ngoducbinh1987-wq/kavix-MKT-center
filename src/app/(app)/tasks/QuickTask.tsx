import { createTaskAction } from "@/app/actions/core";

/** CEO free-text assignment (W10). The Director (A01) turns it into a DAG. */
export function QuickTask() {
  return (
    <section className="card">
      <h2>Giao việc cho đội AI</h2>
      <form action={createTaskAction}>
        <input type="hidden" name="workflow" value="W10" />
        <div className="field">
          <label htmlFor="qt-req">Yêu cầu</label>
          <textarea id="qt-req" name="request" required maxLength={2000}
            placeholder={'Ví dụ: Phát triển đại lý PCCC tại Hưng Yên và Thái Nguyên.\nHoặc: Viết bài SEO "cáp tín hiệu chống cháy cho hệ thống báo cháy" cho nhà thầu.'} />
        </div>
        <button className="primary full">Giao việc</button>
      </form>
      <p className="muted" style={{ marginTop: 6 }}>Giám đốc AI (A01) lập chuỗi việc, giao Agent phù hợp. Không Agent nào được tự đăng, gửi khách hay chi tiền.</p>
    </section>
  );
}
