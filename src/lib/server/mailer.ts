import nodemailer from "nodemailer";
import { PRODUCT_NAME } from "@/lib/config";

export interface MailSendResult {
  delivered: boolean;
  /**
   * "none" = no mail transport configured (RESEND_API_KEY or SMTP_HOST/SMTP_USER/SMTP_PASS).
   * "console_dev" is kept only for type compatibility with older callers; it is never returned —
   * mail content (including OTP codes) is never printed to logs or echoed back to clients.
   */
  provider: "resend" | "smtp" | "none" | "console_dev";
  error?: string;
}

function getFromAddress(): string | null {
  return process.env.EMAIL_FROM?.trim() || null;
}

function wrapHtmlTemplate(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>${title}</title></head>
<body style="margin:0;padding:24px;background:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
      <div style="font-size:15px;font-weight:700;letter-spacing:0.3px;">${PRODUCT_NAME}</div>
      <div style="font-size:12px;color:#94a3b8;margin-top:2px;">Virtual AI Software House Control Plane</div>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      ${bodyHtml}
    </div>
    <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      This is an automated security & billing message from ${PRODUCT_NAME}. Do not share OTP codes with anyone.
    </div>
  </div>
</body>
</html>`;
}

export async function sendMail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<MailSendResult> {
  const from = getFromAddress();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    if (!from) {
      return { delivered: false, provider: "resend", error: "EMAIL_FROM is not configured (must be a sender on a verified Resend domain)." };
    }
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          from,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
        }),
      });
      if (res.ok) return { delivered: true, provider: "resend" };
      const errText = await res.text().catch(() => "");
      return { delivered: false, provider: "resend", error: `Resend HTTP ${res.status}: ${errText.slice(0, 200)}` };
    } catch (err) {
      return { delivered: false, provider: "resend", error: (err as Error).message };
    }
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    if (!from) {
      return { delivered: false, provider: "smtp", error: "EMAIL_FROM is not configured." };
    }
    try {
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure: port === 465,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });
      return { delivered: true, provider: "smtp" };
    } catch (err) {
      return { delivered: false, provider: "smtp", error: (err as Error).message };
    }
  }

  return {
    delivered: false,
    provider: "none",
    error: "No email transport configured: set RESEND_API_KEY or SMTP_HOST/SMTP_USER/SMTP_PASS (and EMAIL_FROM).",
  };
}

export async function sendVerificationOtpEmail(to: string, name: string, code: string) {
  const html = wrapHtmlTemplate(
    `Verify your ${PRODUCT_NAME} email`,
    `<p>Hi <strong>${name}</strong>,</p>
     <p>Enter the 6-digit verification code below to activate your workspace:</p>
     <div style="margin:20px 0;padding:16px;text-align:center;background:#f1f5f9;border-radius:12px;font-family:monospace;font-size:30px;font-weight:800;letter-spacing:8px;color:#0f172a;">
       ${code}
     </div>
     <p style="font-size:12px;color:#64748b;">This code expires in <strong>15 minutes</strong>.</p>`
  );
  return sendMail({
    to,
    subject: `${code} is your ${PRODUCT_NAME} verification code`,
    html,
    text: `Hi ${name}, your ${PRODUCT_NAME} email verification code is ${code}. It expires in 15 minutes.`,
  });
}

export async function sendPasswordResetEmail(to: string, name: string, code: string) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!appUrl) {
    return { delivered: false, provider: "none", error: "NEXT_PUBLIC_APP_URL is not configured; cannot build the reset link." } as MailSendResult;
  }
  const html = wrapHtmlTemplate(
    `Reset your ${PRODUCT_NAME} password`,
    `<p>Hi <strong>${name}</strong>,</p>
     <p>We received a request to reset your password. Use the 6-digit reset code below:</p>
     <div style="margin:20px 0;padding:16px;text-align:center;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;font-family:monospace;font-size:30px;font-weight:800;letter-spacing:8px;color:#b91c1c;">
       ${code}
     </div>
     <p><a href="${appUrl}/forgot-password?email=${encodeURIComponent(to)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Reset Password</a></p>
     <p style="font-size:12px;color:#64748b;">This code expires in 15 minutes. If you did not request this, you can safely ignore this email.</p>`
  );
  return sendMail({
    to,
    subject: `${code} — Reset your ${PRODUCT_NAME} password`,
    html,
    text: `Hi ${name}, your password reset code is ${code}. Visit ${appUrl}/forgot-password to complete your reset. Expires in 15 minutes.`,
  });
}

export async function sendSubscriptionApprovedEmail(opts: {
  to: string;
  name: string;
  workspaceName: string;
  plan: string;
  billingCycle: string;
  amountUsd: number;
  expiresAt: Date;
  invoiceId: string;
}) {
  const html = wrapHtmlTemplate(
    `Subscription Upgraded — ${opts.plan} Plan`,
    `<p>Hi <strong>${opts.name}</strong>,</p>
     <p>Your manual payment for <strong>${opts.workspaceName}</strong> has been verified and approved!</p>
     <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
       <tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">Plan</td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;font-weight:700;text-align:right;">${opts.plan} (${opts.billingCycle})</td></tr>
       <tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">Amount Paid</td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;font-weight:700;text-align:right;">$${opts.amountUsd.toFixed(2)} USD</td></tr>
       <tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">Invoice ID</td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;font-family:monospace;text-align:right;">${opts.invoiceId}</td></tr>
       <tr><td style="padding:8px 0;color:#64748b;">Active Until</td><td style="padding:8px 0;font-weight:700;text-align:right;">${opts.expiresAt.toDateString()}</td></tr>
     </table>
     <p>All expanded quotas (Agents, Departments, Sandbox Storage, and Built-in Jarvis Voice) are now active immediately.</p>`
  );
  return sendMail({
    to: opts.to,
    subject: `Payment Approved: ${opts.workspaceName} upgraded to ${opts.plan} Plan`,
    html,
    text: `Your payment of $${opts.amountUsd.toFixed(2)} for ${opts.workspaceName} (${opts.plan} ${opts.billingCycle}) is approved. Invoice: ${opts.invoiceId}. Active until ${opts.expiresAt.toDateString()}.`,
  });
}
