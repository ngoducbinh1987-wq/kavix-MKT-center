/* Điểm khách (lead-v2): huy hiệu hạng + điểm, thẻ giải thích từng nhóm tiêu chí. Chỉ hiển thị, không tính. */
import { gradeOf, GRADE_VI } from "@/core/crm/score";

export function GradeBadge({ score, title }: { score: number | null | undefined; title?: string }) {
  const g = gradeOf(score);
  return (
    <span className={`cx-grade g${g ?? "N"}`} title={title ?? (g ? `${GRADE_VI[g]} · ${score}/100` : "Chưa chấm điểm")}>
      <i>{g ?? "–"}</i>{score ?? "chưa chấm"}
    </span>
  );
}

interface Part { part: string; points: number; max: number; reason: string }
export function ScoreCard({ score, breakdown }: { score: number | null; breakdown: { parts?: Part[]; missing?: string[]; scored_at?: string; rule_version?: string } | null }) {
  const g = gradeOf(score);
  const parts = breakdown?.parts ?? [];
  const v2 = String(breakdown?.rule_version ?? "").startsWith("lead-v2");
  return (
    <div className="cx-score">
      <div className="hd">
        <span className="num">{score ?? "—"}</span>
        <div><GradeBadge score={score} /><div className="muted">{g ? GRADE_VI[g] : "Chưa chấm"} · thang 100 · A ≥ 70, B 45–69, C &lt; 45</div></div>
      </div>
      {!v2 && <p className="muted" style={{ margin: "6px 0 0" }}>Điểm theo quy tắc cũ — hệ thống chấm lại trong vài phút.</p>}
      {parts.map((p, i) => (
        <div className="cx-part" key={i}>
          <span>{p.part}</span>
          {p.max > 0 ? <span className={`cx-bar${p.points < 0 ? " neg" : ""}`}><span style={{ width: `${Math.min(100, Math.abs(p.points) / p.max * 100)}%` }} /></span> : <span />}
          <b style={{ textAlign: "right", color: p.points < 0 ? "var(--bad)" : undefined }}>{p.points > 0 && p.max === 0 ? "+" : ""}{p.points}{p.max > 0 ? `/${p.max}` : ""}</b>
          <span className="why">{p.reason}</span>
        </div>))}
      {(breakdown?.missing?.length ?? 0) > 0 && <p className="muted" style={{ margin: "8px 0 0" }}>Bổ sung để chấm chính xác hơn: {breakdown!.missing!.join(", ")}.</p>}
    </div>
  );
}
