/** Internal email via SMTP (Zoho Mail by default). Only to the company's own users — never to customers.
 *  Env: SMTP_HOST (default smtppro.zoho.com), SMTP_PORT (465), SMTP_USER, SMTP_PASS (Zoho app password), MAIL_FROM (defaults to SMTP_USER). */
import nodemailer, { type Transporter } from "nodemailer";

export interface SmtpConfig { host: string; port: number; user: string; pass: string; from: string; requireTls: boolean }

export function smtpConfigFromEnv(env: Record<string, string | undefined> = process.env): SmtpConfig | null {
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;
  if (!user || !pass) return null;
  const port = Number(env.SMTP_PORT ?? 465);
  return {
    host: env.SMTP_HOST?.trim() || "smtppro.zoho.com", port: Number.isFinite(port) ? port : 465, user, pass, from: env.MAIL_FROM?.trim() || user,
    requireTls: env.SMTP_REQUIRE_TLS !== "no", // "no" only for a local test server
  };
}

let transport: { key: string; t: Transporter } | null = null;

function getTransport(cfg: SmtpConfig): Transporter {
  const key = `${cfg.host}:${cfg.port}:${cfg.user}`;
  if (!transport || transport.key !== key) {
    transport = {
      key,
      t: nodemailer.createTransport({
        host: cfg.host, port: cfg.port, secure: cfg.port === 465, requireTLS: cfg.port !== 465 && cfg.requireTls, ignoreTLS: !cfg.requireTls,
        auth: { user: cfg.user, pass: cfg.pass },
        connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
      }),
    };
  }
  return transport.t;
}

export async function sendMail(cfg: SmtpConfig, m: { to: string; subject: string; text: string; html?: string }): Promise<string> {
  const info = await getTransport(cfg).sendMail({ from: `KAVIX AI Marketing <${cfg.from}>`, to: m.to, subject: m.subject, text: m.text, html: m.html });
  return info.messageId ?? "";
}

/** Login check only (no message sent). */
export async function verifySmtp(cfg: SmtpConfig): Promise<{ ok: boolean; detail: string }> {
  try {
    await getTransport(cfg).verify();
    return { ok: true, detail: `Đăng nhập SMTP ${cfg.host}:${cfg.port} thành công (${cfg.user})` };
  } catch (e) {
    return { ok: false, detail: `SMTP ${cfg.host}:${cfg.port}: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}` };
  }
}
