import type { Handler } from "./ctx";
import { a07Prospect, a10ProspectQa, a01DealerHandoff } from "./dealer";
import { a03Brief, a04Draft, a04Revise, a10ContentQa, a01RequestApproval } from "./content";
import { a02ArticleResearch } from "./article_research";
import { a11Answer, a11Materials } from "./technical";
import { a01CampaignOptimize } from "./campaign";
import { a07Discover } from "./prospecting";
import { a10BenchmarkDirect } from "./benchmark_direct";
import { a09ConsultPlan, a06Repurpose } from "./sales_support";
import { a06Facebook } from "./facebook";
import { a02MarketScan } from "./market_scan";
import { a07Verify } from "./verify";
import { a01Strategy } from "./strategy";
import { a10PracticalExam } from "./exam";
import { a01Answer } from "./ceo_answer";
import { a01Chat } from "./chat";
import { a01Review } from "@/v32/ops";
import { examA01, examDirect, examJudge } from "@/v32/exam";
import { a01Video } from "@/video/a01";
import { a02Research, a10ResearchQa, a01ResearchSummary, a10Kpi, a01CeoReport, a01Plan } from "./research_director";

/** (workflow, step) → handler. A step without a handler is blocked, never faked. */
const HANDLERS: Record<string, Handler> = {
  "W01:research": a02Research,
  "W01:qa": a10ResearchQa,
  "W01:summary": a01ResearchSummary,
  "W02:prospect": a07Prospect,
  "W02:qa": a10ProspectQa,
  "W02:handoff": a01DealerHandoff,
  "W03:brief": a03Brief,
  "W03:research": a02ArticleResearch,
  "W03:draft": a04Draft,
  "W03:revise": a04Revise,
  "W03:qa": a10ContentQa,
  "W03:approval": a01RequestApproval,
  "W09:kpi": a10Kpi,
  "W09:report": a01CeoReport,
  "W10:plan": a01Plan,
  "W11:answer": a11Answer,
  "W12:materials": a11Materials,
  "W13:optimize": a01CampaignOptimize,
  "W15:discover": a07Discover,
  "W16:compare": a10BenchmarkDirect,
  "W17:plan": a09ConsultPlan,
  "W18:repurpose": a06Repurpose,
  "W24:draft": a06Facebook,
  "W19:scan": a02MarketScan,
  "W14:answer": a01Answer,
  "W20:chat": a01Chat,
  "W21:verify": a07Verify,
  "W22:strategy": a01Strategy,
  "W23:exam": a10PracticalExam,
  "W25:review": a01Review,
  "W26:a01": examA01,
  "W26:direct": examDirect,
  "W26:judge": examJudge,
  "W30:video": a01Video,
};

export function handlerFor(workflowId: string | null, stepKey: string | null): Handler | null {
  return HANDLERS[`${workflowId}:${stepKey}`] ?? null;
}
