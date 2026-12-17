import "server-only";
import nodemailer from "nodemailer";
import { loadSettings } from "./settings";
import { outlookConfigured, sendAs } from "./outlook";

const BRAND = "#1f4e79", GREEN = "#5fd08a", INK = "#1c2430", MUTED = "#6b7684";
const FONT = "Arial,Helvetica,sans-serif";

/** Branded layout: navy HITLIST bar, white card, small footer. Tables and inline styles so Outlook shows it right. */
export function wrapEmail(inner: string, personal = false): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f8">` +
    `<tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background:#ffffff;border:1px solid #e3e6eb">` +
    `<tr><td style="background:${BRAND};padding:14px 24px;font-family:${FONT};font-size:20px;font-weight:900;letter-spacing:3px;color:#ffffff">HIT<span style="color:${GREEN}">LIST</span></td></tr>` +
    `<tr><td style="padding:22px 24px;font-family:${FONT};font-size:15px;line-height:1.5;color:${INK}">${inner}</td></tr>` +
    `<tr><td style="padding:12px 24px;border-top:1px solid #eef0f3;font-family:${FONT};font-size:12px;color:${MUTED}">` +
    (personal ? `Sent through PFE Hitlist &middot; Precision Flow Engineering</td></tr>`
      : `PFE Hitlist &middot; Precision Flow Engineering &middot; Automated message, please don&#39;t reply.</td></tr>`) +
    `</table></td></tr></table>`;
}

/** A button Outlook draws properly (it ignores padding on links, so the colour sits on a table cell). */
export function emailButton(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0"><tr>` +
    `<td bgcolor="${BRAND}" style="background:${BRAND};border-radius:6px;padding:10px 20px">` +
    `<a href="${url}" style="color:#ffffff;font-family:${FONT};font-size:15px;font-weight:bold;text-decoration:none">${label}</a>` +
    `</td></tr></table>`;
}

/** Plain version from the HTML (Outlook shows this for mail it has put in Junk). */
function toText(html: string): string {
  return html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, (_, url, label) => (label.trim() && !label.includes(url.replace(/^https?:\/\//, "")) ? `${label}: ${url}` : url))
    .replace(/<li[^>]*>/g, "\n - ").replace(/<br\s*\/?>|<\/p>|<\/tr>|<\/ol>|<\/ul>/g, "\n")
    .replace(/<[^>]+>/g, "").replace(/&middot;/g, "·").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ").replace(/\n +/g, "\n").replace(/ ?\n - /g, "\n - ").replace(/\n{3,}/g, "\n\n").trim();
}

/** Who Hitlist's emails come from: the admin whose Outlook is chosen on Admin → Settings (setting mail_from), else Gmail. */
export async function mailSender(): Promise<{ kind: "outlook" | "gmail"; email: string }> {
  const from = (await loadSettings()).mail_from?.trim().toLowerCase() || "";
  return from && outlookConfigured() ? { kind: "outlook", email: from } : { kind: "gmail", email: process.env.GMAIL_ADDRESS || "" };
}

/**
 * Send one of Hitlist's emails. Through the chosen Outlook when there is one (from that person's address, replies to
 * them, copy in their Sent Items); a refusal throws, so nobody thinks an email went out when it didn't.
 * `fallback`: on an Outlook failure use Gmail instead (sign-in codes only, so nobody is locked out).
 */
export async function sendMail(to: string | string[], subject: string, html: string, opts: { fallback?: boolean } = {}) {
  const list = (Array.isArray(to) ? to : to.split(",")).map((t) => t.trim()).filter(Boolean);
  if (!list.length) return "none" as const;
  const sender = await mailSender();
  if (sender.kind === "outlook") {
    try {
      await sendAs(sender.email, list, subject, wrapEmail(html, true));
      return "outlook" as const;
    } catch (e) {
      console.error("Outlook send failed", e);
      if (!opts.fallback) throw e;
    }
  }
  await sendGmail(list, subject, html);
  return "gmail" as const;
}

async function sendGmail(to: string[], subject: string, html: string) {
  const user = process.env.GMAIL_ADDRESS;
  const pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g, "");
  if (!user || !pass) throw new Error("GMAIL_ADDRESS / GMAIL_APP_PASSWORD are not set");
  const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
  await t.sendMail({
    from: { name: "PFE Hitlist", address: user }, to: to.join(", "), subject,
    html: wrapEmail(html),
    text: toText(html) + "\n\n-- \nPFE Hitlist, Precision Flow Engineering. Automated message, please don't reply.",
  });
}
