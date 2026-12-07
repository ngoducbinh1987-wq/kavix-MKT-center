/* KMC V2 — W13: tối ưu chiến dịch không đạt KPI (A01, chạy bằng code, không gọi AI).
   Đầu vào: params.campaign_id (+ reason từ engine). Chẩn đoán lại bằng số liệu mới nhất trong kmc.v_campaign_funnel,
   giao việc trong quyền (thông báo đúng chức danh), việc vượt quyền (ngân sách/QC/giá) → approval chờ CEO. */
import { out, saveArtifact, type Handler } from "./ctx";
import { campaignFunnels, diagnoseCampaign, optimizationActions, CAMPAIGN_RULE_VERSION } from "@/core/crm/funnel";
import { requestApproval } from "@/core/approvals";
import { notifyOwner } from "@/core/engine/engine";
import { hashJson } from "@/lib/util";

export const a01CampaignOptimize: Handler = async (h) => {
  const id = String(h.task.input_json?.campaign_id ?? h.task.campaign_id ?? "");
  if (!id) return out({ status: "blocked", summary: "Thiếu campaign_id", missing_inputs: ["campaign_id"] });
  return h.db(async (c) => {
    const f = (await campaignFunnels(c)).find((x) => x.campaign_id === id);
    if (!f) return out({ status: "blocked", summary: "Không tìm thấy chiến dịch" });
    const now = new Date();
    const issues = diagnoseCampaign(f, now);
    if (!issues.length) return out({ status: "succeeded", summary: `"${f.name}": số liệu mới nhất đã đạt KPI — không cần tối ưu.` });
    const actions = optimizationActions(f, issues);
    const week = now.toISOString().slice(0, 10);
    const approvals: string[] = [];
    for (const a of actions.filter((x) => x.needs_ceo && x.approval)) {
      const scope = { campaign_id: f.campaign_id, action: a.action, issues: issues.map((i) => i.reason), rule: CAMPAIGN_RULE_VERSION };
      const ap = await requestApproval(c, {
        orgId: h.orgId, actionType: a.approval!, targetType: "campaign", targetId: f.campaign_id, hash: hashJson({ ...scope, week }), scope,
        summary: `${f.name}: ${a.action}. Lý do: ${issues.map((i) => i.text).join("; ")}`.slice(0, 500), requestedByAgent: "A01", ttlHours: 96,
      });
      approvals.push(ap.id);
    }
    for (const role of ["marketing", "sales"] as const) {
      const mine = actions.filter((x) => x.owner_role === role);
      if (!mine.length) continue;
      await notifyOwner(c, h.orgId, role, `Tối ưu chiến dịch "${f.name}"`, `${issues.map((i) => i.text).join("; ")}.\nViệc cần làm:\n${mine.map((x, i) => `${i + 1}. ${x.action}`).join("\n")}`,
        "/analytics?tab=campaigns", `w13:${h.task.root_id}:${role}`);
    }
    const body = { rule_version: CAMPAIGN_RULE_VERSION, funnel: f, issues, actions, approvals };
    await saveArtifact(c, h, "campaign_optimization", `Tối ưu ${f.name}`, body);
    return out({
      status: "succeeded",
      summary: `"${f.name}": ${issues.length} vấn đề, ${actions.length} việc tối ưu${approvals.length ? `, ${approvals.length} việc chờ CEO duyệt` : ""}.`,
      warnings: issues.map((i) => i.text),
      proposed_actions: actions.map((a) => ({ type: a.needs_ceo ? "request_approval" : "flag_for_review", owner_role: a.owner_role, due_in_hours: a.needs_ceo ? 48 : 72, description: a.action })),
    });
  });
};
