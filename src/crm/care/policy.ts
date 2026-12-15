/* CRM Customer Care — quy tắc thuần (0 đ AI, kiểm thử được): nhóm chăm sóc, chu kỳ, chọn kênh, xin số điện thoại, chủ đề, chống lặp.
   Mọi quyết định có lý do bằng chữ để Sales/quản lý hiểu và để ghi nhật ký. */

export type CareSegment = "new" | "quoted" | "negotiating" | "no_need" | "loyal" | "past";
export type CareMode = "auto" | "approve" | "remind" | "paused";
export type ZaloState = "unknown" | "consented" | "invite_pending" | "connected" | "unreachable" | "declined";

export const SEGMENT_VI: Record<CareSegment, string> = {
  new: "Khách mới", quoted: "Đã báo giá", negotiating: "Đang đàm phán", no_need: "Chưa có nhu cầu", loyal: "Khách thân thiết", past: "Khách hàng cũ",
};
export const MODE_VI: Record<CareMode, string> = {
  auto: "AI tự chăm sóc khi đủ điều kiện", approve: "AI soạn, người duyệt trước khi gửi", remind: "AI nhắc lịch, Sales tự chăm sóc", paused: "Tạm dừng chăm sóc",
};
export const ZALO_VI: Record<ZaloState, string> = {
  unknown: "Chưa chuyển Zalo", consented: "Khách đồng ý, chờ kết bạn", invite_pending: "Đã gửi lời mời kết bạn", connected: "Đã liên hệ qua Zalo",
  unreachable: "Không liên hệ được Zalo", declined: "Khách không muốn dùng Zalo",
};

/** Chu kỳ mặc định (ngày) theo yêu cầu CEO 15/12/2026. Ghi đè được trong org_settings sales_ai.care_cycles. */
export const DEFAULT_CYCLES: Record<CareSegment, [number, number]> = {
  new: [1, 2], quoted: [3, 5], negotiating: [2, 3], no_need: [14, 30], loyal: [15, 30], past: [30, 60],
};

export interface LeadCareInput {
  stage: string;
  care_segment?: CareSegment | null;
  orders_confirmed?: number;
  last_order_at?: Date | string | null;
}

/** Nhóm chăm sóc: chỉ định tay > đơn hàng > giai đoạn bán hàng. */
export function careSegment(l: LeadCareInput, now = new Date()): CareSegment {
  if (l.care_segment) return l.care_segment;
  const orders = l.orders_confirmed ?? 0;
  if (orders > 0) {
    const recent = l.last_order_at ? now.getTime() - new Date(l.last_order_at).getTime() < 120 * 86400_000 : false;
    return orders >= 2 || recent ? "loyal" : "past";
  }
  if (l.stage === "negotiating") return "negotiating";
  if (["quoted", "sample"].includes(l.stage)) return "quoted";
  if (["lost", "won"].includes(l.stage)) return "no_need";
  return "new";
}

export interface IntervalInput {
  segment: CareSegment;
  override?: number | null;            // Sales/quản lý đặt cố định
  touchesWithoutReply: number;         // số lần chăm sóc liên tiếp chưa thấy khách phản hồi
  customerRepliedSinceLast: boolean;
  aiSuggestDays?: number | null;       // AI đề xuất (đã đọc lịch sử) — bị kẹp trong biên
  cycles?: Partial<Record<CareSegment, [number, number]>>;
}

/** Chu kỳ (ngày) cho lần tiếp theo. Khách phản hồi → về mức ngắn; im lặng → giãn dần; AI chỉ chỉnh trong [min, 2×max]. */
export function careInterval(i: IntervalInput): { days: number; why: string } {
  const [min, max] = i.cycles?.[i.segment] ?? DEFAULT_CYCLES[i.segment];
  if (i.override) return { days: i.override, why: `Chu kỳ cố định ${i.override} ngày do Sales/quản lý đặt` };
  if (i.aiSuggestDays && i.aiSuggestDays > 0) {
    const d = Math.min(Math.max(Math.round(i.aiSuggestDays), min), max * 2);
    return { days: d, why: `AI điều chỉnh theo lịch sử trao đổi (khung ${min}–${max * 2} ngày)` };
  }
  if (i.customerRepliedSinceLast) return { days: min, why: `${SEGMENT_VI[i.segment]}: khách vừa phản hồi → ${min} ngày` };
  if (i.touchesWithoutReply <= 0) return { days: min, why: `${SEGMENT_VI[i.segment]}: chu kỳ ${min}–${max} ngày` };
  if (i.touchesWithoutReply === 1) return { days: max, why: `${SEGMENT_VI[i.segment]}: khách chưa phản hồi lần trước → giãn lên ${max} ngày` };
  const d = Math.min(Math.round(max * 1.5 ** (i.touchesWithoutReply - 1)), Math.max(max * 3, 30));
  return { days: d, why: `Khách chưa phản hồi ${i.touchesWithoutReply} lần liên tiếp → giãn ${d} ngày, tránh làm phiền` };
}

/** Sau bấy nhiêu lần chăm sóc không phản hồi thì dừng tự động, giao Sales đánh giá lại. */
export const MAX_SILENT_TOUCHES = 4;

export interface ChannelInput {
  optedOut: boolean;
  phone: string | null;
  zaloState: ZaloState;
  zaloStateAt?: Date | string | null;
  hasZaloConv: boolean;              // đã có hội thoại Zalo (đồng bộ ZaChat) gắn khách này
  ownerZaloLinked: boolean;          // Sales phụ trách có nick Zalo công việc đang kết nối
  messenger: null | { inWindow: boolean; convMode: string; sendEnabled: boolean };
}
export type CareAction =
  | { kind: "stop"; channel: "none"; reason: string }
  | { kind: "care_message"; channel: "messenger" | "zalo"; reason: string; kmcCanSend: boolean }
  | { kind: "ask_consent" | "zalo_invite" | "call" | "review"; channel: "messenger" | "zalo" | "phone" | "none"; reason: string };

/** Quy tắc chọn kênh (yêu cầu CEO mục 3). KMC KHÔNG gửi Zalo (D41-11, DB chặn): Zalo luôn là Sales gửi từ điện thoại. */
export function chooseChannel(i: ChannelInput, now = new Date()): CareAction {
  if (i.optedOut) return { kind: "stop", channel: "none", reason: "Khách đã từ chối liên hệ" };
  if (i.zaloState === "connected" || i.hasZaloConv) {
    return { kind: "care_message", channel: "zalo", kmcCanSend: false,
      reason: "Đã liên hệ qua Zalo của Sales → chăm sóc trên Zalo, dừng nhắn chủ động Facebook (Sales gửi từ điện thoại)" };
  }
  if (i.phone) {
    if (i.zaloState === "consented") return { kind: "zalo_invite", channel: "zalo", reason: "Khách đã đồng ý, đã xác minh số → Sales gửi lời mời kết bạn Zalo (soạn sẵn)" };
    if (i.zaloState === "invite_pending") {
      const days = i.zaloStateAt ? (now.getTime() - new Date(i.zaloStateAt).getTime()) / 86400_000 : 99;
      if (days < 3) return { kind: "review", channel: "zalo", reason: "Đã gửi lời mời Zalo, chờ khách chấp nhận (dưới 3 ngày)" };
      return { kind: "call", channel: "phone", reason: "Lời mời Zalo chưa được chấp nhận sau 3 ngày → Sales gọi điện xác nhận" };
    }
    if (i.zaloState === "unknown") {
      if (i.messenger?.inWindow) return { kind: "ask_consent", channel: "messenger",
        reason: "Đã có SĐT, đang trong 24 giờ Messenger → hỏi khách đồng ý để Sales phụ trách kết nối Zalo" };
      return { kind: "call", channel: "phone", reason: "Đã có SĐT nhưng chưa xác minh/chưa được khách đồng ý chuyển Zalo → Sales gọi xác minh và xin phép" };
    }
    // unreachable / declined: quay lại Messenger nếu còn trong cửa sổ, không thì giao Sales.
  }
  if (i.messenger) {
    if (!i.messenger.inWindow) return { kind: "review", channel: "messenger",
      reason: "Messenger quá 24 giờ từ tin cuối của khách: chính sách Meta không cho nhắn chủ động → chờ khách nhắn lại hoặc Sales liên hệ kênh hợp lệ" };
    const kmcCanSend = i.messenger.sendEnabled && ["supervised", "auto"].includes(i.messenger.convMode);
    return { kind: "care_message", channel: "messenger", kmcCanSend,
      reason: kmcCanSend ? "Trong 24 giờ Messenger → nhắn chăm sóc qua Messenger" : i.messenger.convMode === "human" || i.messenger.convMode === "paused"
        ? "Sales đã tiếp quản hội thoại Messenger → AI soạn gợi ý, Sales tự nhắn" : "Kênh Messenger chưa được bật gửi từ KMC → Sales nhắn tay" };
  }
  if (i.phone) return { kind: "call", channel: "phone", reason: "Chỉ có số điện thoại → Sales gọi/nhắn trực tiếp" };
  return { kind: "review", channel: "none", reason: "Chưa có kênh liên hệ hợp lệ → Sales bổ sung thông tin" };
}

export interface PhoneAskInput {
  phone: string | null; declined: boolean; askCount: number; lastAskedAt: Date | string | null; customerMsgs: number; now?: Date;
}
/** Xin số điện thoại khéo: chỉ khi chưa có số, khách chưa từ chối, đã trao đổi ≥2 tin, chưa hỏi trong 7 ngày, tối đa 2 lần. */
export function shouldAskPhone(i: PhoneAskInput): { ask: boolean; why: string } {
  if (i.phone) return { ask: false, why: "Đã có số" };
  if (i.declined) return { ask: false, why: "Khách không muốn cho số" };
  if (i.askCount >= 2) return { ask: false, why: "Đã xin 2 lần" };
  if (i.customerMsgs < 2) return { ask: false, why: "Mới chào hỏi, chưa phù hợp" };
  const now = i.now ?? new Date();
  if (i.lastAskedAt && now.getTime() - new Date(i.lastAskedAt).getTime() < 7 * 86400_000) return { ask: false, why: "Vừa xin số trong 7 ngày" };
  return { ask: true, why: "Chưa có số, khách đang trao đổi" };
}

/** Nhận diện bên Kavix đã xin số điện thoại trong tin (để không hỏi lặp). */
export const PHONE_ASK_RE = /(số điện thoại|sđt|số zalo|số liên hệ|số di động|xin số|cho em số|để lại số)/iu;
/** Khách từ chối cho số / muốn nhắn ở đây. */
export const PHONE_DECLINE_RE = /((không|ko|k|chưa)\s*(muốn\s*)?(cho|để lại|cung cấp|gửi)\s*(số|sđt))|(nhắn\s*(ở|qua|trên)\s*(đây|messenger|facebook|fb)\s*(thôi|được rồi|là được))/iu;

/** Dịp lễ (dương lịch cố định + ngày CEO khai báo thêm trong sales_ai.care_occasions dạng {"2027-02-06":"Tết Nguyên đán"}). */
const FIXED_OCCASIONS: Record<string, string> = { "01-01": "Năm mới", "04-30": "Lễ 30/4 – 1/5", "05-01": "Lễ 30/4 – 1/5", "09-02": "Quốc khánh 2/9" };
export function occasionNear(now: Date, extra: Record<string, string> = {}, windowDays = 3): string | null {
  for (let d = -1; d <= windowDays; d++) {
    const t = new Date(now.getTime() + d * 86400_000);
    const iso = t.toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
    if (extra[iso]) return extra[iso];
    if (FIXED_OCCASIONS[iso.slice(5)]) return FIXED_OCCASIONS[iso.slice(5)];
  }
  return null;
}

export const TOPICS = ["hoi_tham_du_an", "thong_tin_huu_ich", "hoi_tham_cong_viec", "theo_doi_bao_gia", "nhac_nhu_cau", "chuc_dip_le", "hoi_y_kien_su_dung"] as const;
export type Topic = typeof TOPICS[number];
export const TOPIC_VI: Record<Topic, string> = {
  hoi_tham_du_an: "Hỏi thăm tiến độ dự án/công trình", thong_tin_huu_ich: "Chia sẻ thông tin kỹ thuật hữu ích (đã duyệt)", hoi_tham_cong_viec: "Hỏi thăm công việc, sức khỏe chung",
  theo_doi_bao_gia: "Theo dõi báo giá đã gửi", nhac_nhu_cau: "Hỏi lại nhu cầu, vướng mắc", chuc_dip_le: "Chúc mừng dịp lễ", hoi_y_kien_su_dung: "Hỏi ý kiến sau khi dùng hàng",
};

/** Chủ đề lần này: dịp lễ ưu tiên; còn lại theo nhóm, tránh 2 chủ đề gần nhất (không lặp). */
export function pickTopic(seg: CareSegment, recent: string[], occasion: string | null): Topic {
  if (occasion && !recent.slice(0, 1).includes("chuc_dip_le")) return "chuc_dip_le";
  const pref: Record<CareSegment, Topic[]> = {
    new: ["nhac_nhu_cau", "thong_tin_huu_ich", "hoi_tham_du_an"],
    quoted: ["theo_doi_bao_gia", "hoi_tham_du_an", "thong_tin_huu_ich"],
    negotiating: ["nhac_nhu_cau", "theo_doi_bao_gia", "hoi_tham_du_an"],
    no_need: ["hoi_tham_cong_viec", "thong_tin_huu_ich", "hoi_tham_du_an"],
    loyal: ["hoi_tham_cong_viec", "hoi_y_kien_su_dung", "hoi_tham_du_an", "thong_tin_huu_ich"],
    past: ["hoi_tham_cong_viec", "hoi_tham_du_an", "thong_tin_huu_ich"],
  };
  const avoid = recent.slice(0, 2);
  return pref[seg].find((t) => !avoid.includes(t)) ?? pref[seg][0];
}

const words = (s: string) => s.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
/** Độ giống (Jaccard trên cụm 2 từ). ≥ 0.5 coi là lặp nội dung. */
export function similarity(a: string, b: string): number {
  const g = (s: string) => { const w = words(s); const out = new Set<string>(); for (let i = 0; i < w.length - 1; i++) out.add(w[i] + " " + w[i + 1]); return out; };
  const A = g(a), B = g(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}
export const isRepeat = (text: string, recent: string[]) => recent.some((r) => similarity(text, r) >= 0.5);

/** Không thu thập/nhắc thông tin đời tư nhạy cảm (sức khỏe chi tiết, tài chính cá nhân, tôn giáo, chính trị, hôn nhân). */
export const SENSITIVE_RE = /(bệnh gì|bị bệnh|chẩn đoán|thu nhập|lương bao nhiêu|nợ nần|tôn giáo|theo đạo|đảng viên|chính trị|ly hôn|ly thân|có thai|mang bầu|địa chỉ nhà riêng|số tài khoản|cmnd|cccd|căn cước)/iu;

/** Cách xưng hô: tên đã có danh xưng ("Anh Tuấn", "Ks Long") thì dùng luôn, không thành "anh/chị Anh Tuấn"; bỏ phần trong ngoặc. */
export function addressOf(name: string | null): string {
  const n = (name ?? "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (!n) return "anh/chị";
  const m = n.match(/^(anh|chị|chi|cô|chú|bác|ông|bà|ks|kts|mr|ms)\.?\s+(.+)$/iu);
  if (m) {
    const h = m[1].toLowerCase();
    return `${h === "chi" ? "chị" : h === "ks" ? "anh/chị" : h === "kts" ? "anh/chị" : h === "mr" ? "anh" : h === "ms" ? "chị" : h} ${m[2]}`;
  }
  return `anh/chị ${n}`;
}

/** Mẫu 0 đ (không gọi AI) — dùng cho chế độ nhắc lịch, hoặc khi AI tắt/hết ngân sách. Sales sửa trước khi gửi. */
export function templateMessage(x: { kind: string; topic: Topic | null; name: string | null; product: string | null; salesName: string | null; occasion: string | null; askPhone: boolean }): string {
  const xung = addressOf(x.name);
  const sp = x.product ? ` về ${x.product}` : "";
  if (x.kind === "zalo_invite") return `Em chào ${xung}, em là ${x.salesName ?? "Sales"} phòng kinh doanh Kavix, đã trao đổi với ${xung}${sp}. Em kết bạn Zalo để tiện gửi tài liệu và báo giá cho ${xung} ạ.`;
  if (x.kind === "ask_consent") return `Dạ để tiện gửi tài liệu và trao đổi nhanh hơn, ${xung} cho phép bạn ${x.salesName ?? "Sales"} phụ trách bên em kết bạn Zalo theo số ${xung} đã để lại được không ạ?`;
  if (x.kind === "call") return `Gọi ${xung}${sp}: hỏi thăm tình hình, xác nhận số điện thoại và xin phép kết nối Zalo để tiện trao đổi.`;
  const ask = x.askPhone ? ` Nếu tiện ${xung} cho em xin số điện thoại để bộ phận kỹ thuật/kinh doanh hỗ trợ nhanh hơn ạ.` : "";
  const t: Record<Topic, string> = {
    chuc_dip_le: `Dạ em chào ${xung}, nhân dịp ${x.occasion ?? "lễ"} em chúc ${xung} và gia đình nhiều sức khỏe, công việc thuận lợi ạ.`,
    hoi_tham_du_an: `Dạ em chào ${xung}, công trình bên mình dạo này tiến độ thế nào rồi ạ? Có phần nào cần Kavix hỗ trợ${sp} anh/chị cứ nhắn em nhé.`,
    thong_tin_huu_ich: `Dạ em chào ${xung}, bên em có tài liệu kỹ thuật${sp} cập nhật, nếu cần cho hồ sơ công trình em gửi ${xung} tham khảo ạ.`,
    hoi_tham_cong_viec: `Dạ em chào ${xung}, lâu rồi em chưa hỏi thăm, dạo này công việc của ${xung} vẫn thuận lợi chứ ạ?`,
    theo_doi_bao_gia: `Dạ em chào ${xung}, báo giá bên em gửi${sp} ${xung} đã xem qua chưa ạ? Có điểm nào cần điều chỉnh em báo lại phòng kinh doanh ngay ạ.`,
    nhac_nhu_cau: `Dạ em chào ${xung}, nhu cầu${sp} bên mình đã chốt được quy cách, số lượng chưa ạ? Em hỗ trợ ${xung} chuẩn bị phương án nhé.`,
    hoi_y_kien_su_dung: `Dạ em chào ${xung}, hàng Kavix bên mình dùng ở công trình có thuận lợi không ạ? Có góp ý gì ${xung} chia sẻ để bên em phục vụ tốt hơn ạ.`,
  };
  return (t[x.topic ?? "hoi_tham_cong_viec"] + ask).trim();
}
