import type { NextConfig } from "next";

const csp = (extra = "") =>
  `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:${extra}; media-src 'self'${extra}; connect-src 'self'${extra}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;
// AI Video Studio: trình duyệt tải tư liệu thẳng lên Video Worker và xem ảnh/video từ đó (liên kết KMC ký) — chỉ mở cho trang /content/video.
// VIDEO_WORKER_ORIGIN ghi đè khi đổi máy chủ; mặc định = worker VPS OVH (deploy/video/enable-https.sh, cổng 10443).
const rawWorker = process.env.VIDEO_WORKER_ORIGIN ?? "https://vps-c345ac5f.vps.ovh.ca:10443";
const workerOrigin = /^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i.test(rawWorker) ? rawWorker : "";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: csp() },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
  // Creative Studio V4.3 + ảnh bài Facebook (CEO 16/12/2026): logo + phông chữ đọc từ đĩa khi dựng ảnh trên máy chủ (sharp).
  outputFileTracingIncludes: { "/**": ["./assets/creative/**", "./public/creative/fonts/**", "./assets/social/**"] },
  // PDF báo giá bản đã duyệt tải lên qua form (Zalo cá nhân). Vercel giới hạn thân yêu cầu 4,5 MB → 4 MB.
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // Khai báo sau → ghi đè CSP chung cho riêng trang Video Studio.
      ...(workerOrigin ? [{ source: "/content/video", headers: [{ key: "Content-Security-Policy", value: csp(` ${workerOrigin}`) }] }] : []),
    ];
  },
};
export default nextConfig;
