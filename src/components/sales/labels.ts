/* Sales Workspace — nhãn tiếng Việt (một nơi), định dạng thời gian ngắn. */
export const MODE: Record<string, string> = { supervised: "AI soạn, CEO duyệt", auto: "AI tự trả lời", human: "Sales tiếp quản", paused: "Tạm dừng" };
export const MODE_SHORT: Record<string, string> = { supervised: "AI soạn", auto: "AI tự trả lời", human: "Sales giữ", paused: "Tạm dừng" };
export const STAGE: Record<string, string> = { new: "Mới", consulting: "Đang tư vấn", need_defined: "Đã rõ nhu cầu", quote_requested: "Cần báo giá", quoted: "Đã báo giá",
  negotiating: "Đàm phán", won: "Thắng", lost: "Mất", dormant: "Tạm ngủ" };
export const ROUTE: Record<string, string> = { unchecked: "Chưa đối chiếu", policy: "Theo chính sách", sales_decides: "Heizka — Sales quyết giá", verify_first: "Cần xác minh trước báo giá" };
export const LY_DO: Record<string, string> = { can_sales_nhan: "Cần Sales nhận", gia_do_sales: "Giá do Sales quyết", theo_doi_bao_gia: "Theo dõi báo giá", sap_lay_hang: "Sắp lấy hàng",
  nguy_co_mat: "Nguy cơ mất", thieu_thong_tin: "Thiếu thông tin", den_han: "Đến hạn" };
export const CHANNEL: Record<string, string> = { messenger: "Messenger", zalo: "Zalo", website: "Website", email: "Email" };
export const LOAI_KHACH_VI: Record<string, string> = { nha_thau_pccc: "Nhà thầu PCCC", nha_thau_me: "Nhà thầu M&E", tu_van_thiet_ke: "Tư vấn thiết kế", chu_dau_tu: "Chủ đầu tư",
  dai_ly: "Đại lý", nha_phan_phoi: "Nhà phân phối", khac: "Khác" };
export const MSG_STATUS: Record<string, string> = { sent: "đã gửi", pending_approval: "chờ duyệt", approved: "đã duyệt, chưa gửi", queued: "đang gửi", rejected: "đã bỏ",
  superseded: "đã thay thế", blocked: "bị chặn", failed: "gửi lỗi", received: "", draft: "nháp" };

/** Khoảng thời gian ngắn tính tới hiện tại: "vừa xong", "5 phút", "3 giờ", "2 ngày", rồi ngày/tháng. Giờ Việt Nam. */
export function ago(d: string | Date | null | undefined, now = Date.now()): string {
  if (!d) return "—";
  const t = new Date(d).getTime();
  const s = Math.round((now - t) / 1000);
  if (s < 0) return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(t);
  if (s < 60) return "vừa xong";
  if (s < 3600) return `${Math.floor(s / 60)} phút`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} ngày`;
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit" }).format(t);
}
export const hm = (d: string | Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }).format(new Date(d));
export const dayKey = (d: string | Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(d));
