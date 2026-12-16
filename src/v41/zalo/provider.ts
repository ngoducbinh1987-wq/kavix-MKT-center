/* KMC — Zalo cá nhân: giao diện bộ kết nối trung lập. KMC KHÔNG tự tạo QR đăng nhập, không thu mật khẩu/OTP/cookie, không trích phiên Zalo.
   Việc liên kết nick (quét QR) diễn ra trong ứng dụng của nhà cung cấp; KMC chỉ nhận dữ liệu nhà cung cấp chuyển sang và xác minh nick.
   Nhà cung cấp: ZaChat (zachat.ts, thử 13/12/2026) hoặc cầu nối tự host "kavix-zalo-bridge" (zalocrm.ts, CEO duyệt 16/12/2026:
   cầu nối trên VPS Kavix giữ phiên đã mã hóa và cấp QR qua API; KMC chỉ hiện QR, không lưu phiên/ảnh QR).
   Thiếu cấu hình → giao diện hiện "Chưa cấu hình nhà cung cấp". */

export type ZaloProviderName = "zachat" | "zalocrm" | "test_mock";

/** Trạng thái một lượt quét QR bên cầu nối (chỉ nhà cung cấp có qrLinkViaApi). */
export interface ZaloLinkState {
  sessionId: string;
  state: "starting" | "waiting_scan" | "scanned" | "connected" | "expired" | "declined" | "mismatch" | "unverifiable" | "failed";
  qr: string | null;            // data:image/png;base64,… — chỉ để hiển thị, không lưu
  expiresAt: Date | null;
  zaloUid: string | null;
  displayName: string | null;
  reason: string | null;
}

export interface ZaloMedia { url: string | null; fileName: string | null; mimeType: string | null; size: number | null }
export interface ZaloMessage {
  id: string;                  // mã tin nguồn
  accountId: string;           // mã nick bên nhà cung cấp
  threadId: string;            // mã cuộc chat
  isGroup: boolean;
  direction: "in" | "out";
  senderUid: string | null;
  senderName: string | null;
  type: string;                // text|photo|file|video|voice|sticker|…
  text: string | null;
  media: ZaloMedia | null;
  at: Date;
  recalled: boolean;
}
export type ZaloEvent =
  | { kind: "message"; eventId: string; message: ZaloMessage }
  | { kind: "status"; eventId: string; accountId: string; online: boolean; reason: string | null; at: Date }
  | { kind: "ignored"; eventId: string; event: string };

export interface ZaloAccountInfo { id: string; zaloUid: string; name: string | null; online: boolean }

export interface ZaloProvider {
  name: ZaloProviderName;
  /** Có cấp mã QR liên kết qua API không. ZaChat: KHÔNG (QR chỉ hiện trong ứng dụng ZaChat). */
  qrLinkViaApi: boolean;
  verifyWebhook(raw: string, headers: Headers, now?: number): { ok: boolean; reason?: string };
  parseWebhook(raw: string): ZaloEvent;
  listAccounts(): Promise<ZaloAccountInfo[]>;
  /** Tra số điện thoại → uid Zalo (dùng chính nick vừa liên kết để tra). null = nhà cung cấp không trả được. */
  lookupPhone(accountId: string, phone: string): Promise<string | null>;
  /** Cuộc chat có thay đổi kể từ con trỏ (lấy bù). */
  listThreads(accountId: string, cursor: string | null): Promise<{ threads: { id: string; isGroup: boolean; lastMessageAt: Date | null }[]; nextCursor: string | null; syncCursor: string | null }>;
  /** Tin của một cuộc chat, cũ → mới, lùi dần theo before. */
  listMessages(accountId: string, threadId: string, before: string | null): Promise<{ messages: ZaloMessage[]; nextBefore: string | null }>;
  fetchMedia(url: string, maxBytes: number): Promise<{ bytes: Buffer; mimeType: string | null } | { tooLarge: true }>;
  /** Chỉ khi qrLinkViaApi: xin QR cho số được cấp; nhà cung cấp tự kiểm nick quét có sở hữu số đó. */
  startQrLink?(phone: string): Promise<ZaloLinkState>;
  linkStatus?(sessionId: string): Promise<ZaloLinkState>;
  /** Thu hồi: hủy phiên Zalo bên nhà cung cấp (dừng nhận tin). */
  logout?(accountId: string): Promise<void>;
}

export interface ProviderStatus { configured: boolean; name: ZaloProviderName | null; missing: string[] }

/** Đọc cấu hình từ biến môi trường (secret chỉ ở secret manager của host, không bao giờ vào repo/DB). */
export function zaloProviderStatus(env: NodeJS.ProcessEnv = process.env): ProviderStatus {
  const name = (env.ZALO_PROVIDER ?? "").trim();
  if (!name) return { configured: false, name: null, missing: ["ZALO_PROVIDER"] };
  if (name === "zalocrm") {
    const missing = ["ZALOCRM_URL", "ZALOCRM_API_KEY", "ZALOCRM_WEBHOOK_SECRET"].filter((k) => !env[k]);
    return { configured: missing.length === 0, name: "zalocrm", missing };
  }
  if (name === "zachat") {
    const missing = ["ZACHAT_API_KEY", "ZACHAT_WEBHOOK_SECRET"].filter((k) => !env[k]);
    return { configured: missing.length === 0, name: "zachat", missing };
  }
  return { configured: false, name: null, missing: [`ZALO_PROVIDER không hỗ trợ: ${name}`] };
}

let testProvider: ZaloProvider | null = null;
/** Chỉ môi trường test: cài bộ kết nối mô phỏng. */
export function setTestZaloProvider(p: ZaloProvider | null) {
  if (process.env.APP_ENV !== "test") throw new Error("Bộ kết nối mô phỏng chỉ dùng trong test");
  testProvider = p;
}

export async function zaloProvider(): Promise<ZaloProvider | null> {
  if (testProvider && process.env.APP_ENV === "test") return testProvider;
  const st = zaloProviderStatus();
  if (!st.configured) return null;
  if (st.name === "zalocrm") {
    const { zalocrmProvider } = await import("./zalocrm");
    return zalocrmProvider({ url: process.env.ZALOCRM_URL!, apiKey: process.env.ZALOCRM_API_KEY!, webhookSecret: process.env.ZALOCRM_WEBHOOK_SECRET! });
  }
  const { zachatProvider } = await import("./zachat");
  return zachatProvider({ apiKey: process.env.ZACHAT_API_KEY!, webhookSecret: process.env.ZACHAT_WEBHOOK_SECRET!, baseUrl: process.env.ZACHAT_API_URL });
}
