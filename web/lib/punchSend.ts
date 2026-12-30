// Writing and sending a deficiency list email (from the project tech's Outlook), its log (Sheet tab PunchEmails) and the
// private link in it (/p/<token>: view and download the PDF without signing in, 60 days, "who's viewing" names).
import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { appendRows, ensureTab, readTab, updateRow, type Rec } from "./sheets";
import { getProject } from "./data";
import { loadContacts } from "./contacts";
import { loadResults, type Deficiency } from "./results";
import { MAX_ATTACH_BYTES, sendAs } from "./outlook";
import { latestReport, loadReportPdf, reportIndex, type ReportPdf } from "./reportPdf";
import { senderStatus } from "./punchEmail";
import { loadPunchActivity } from "./punch";
import { foldActivity, itemKey } from "./punchCore";

export const LINK_DAYS = 60;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const norm = (n: unknown) => { const s = String(n ?? "").trim(); return s.replace(/^0+/, "") || (s ? "0" : ""); };
const byNum = (a: string, b: string) => (Number(a) || 0) - (Number(b) || 0);

// ---- the private link ----
const key = () => createHash("sha256").update(`punchlink:${process.env.SESSION_SECRET ?? ""}`).digest();
const mac = (s: string) => createHmac("sha256", key()).update(s).digest("base64url").slice(0, 22);
export function linkToken(project: string, id: string) {
  const body = `${Buffer.from(project).toString("base64url")}.${id}`;
  return `${body}.${mac(body)}`;
}
export function readToken(token: string): { project: string; id: string } | null {
  const [p, id, sig] = token.split(".");
  if (!p || !id || !sig) return null;
  const good = mac(`${p}.${id}`);
  if (good.length !== sig.length || !timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  return { project: Buffer.from(p, "base64url").toString(), id };
}

// ---- the log ----
export type PunchEmail = { row: number; id: string; kind: string; status: string; sentAt: string; sender: string;
  to: string; cc: string; itemIds: string[]; newIds: string[]; items: number; reportId: string; reportName: string;
  message: string; views: number; viewedBy: string[]; lastViewed: string };
const toEmail = (r: Rec): PunchEmail => ({ row: r._row, id: r.id, kind: r.kind, status: r.status, sentAt: r.sent_at,
  sender: r.sender, to: r.to, cc: r.cc, itemIds: (r.item_ids || "").split(",").filter(Boolean), newIds: (r.new_ids || "").split(",").filter(Boolean),
  items: Number(r.items) || 0, reportId: r.report_id, reportName: r.report_name, message: r.message, views: Number(r.views) || 0,
  viewedBy: (r.viewed_by || "").split(" | ").filter(Boolean), lastViewed: r.last_viewed });

export async function punchLog(project: string, fresh = false): Promise<PunchEmail[]> {
  try {
    return (await readTab("PunchEmails", fresh)).filter((r) => r.project_number === project).map(toEmail)
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  } catch {
    return [];
  }
}

/** Someone opened the link (name = who they picked, or "" for "someone else"). */
export async function recordView(project: string, id: string, name: string) {
  const r = (await readTab("PunchEmails", true)).find((x) => x.project_number === project && x.id === id);
  if (!r) return;
  const names = (r.viewed_by || "").split(" | ").filter(Boolean);
  if (name && !names.includes(name)) names.push(name);
  await updateRow("PunchEmails", r._row, { ...r, views: String((Number(r.views) || 0) + 1), viewed_by: names.join(" | "),
    last_viewed: new Date().toISOString().replace(/\.\d+Z$/, "+00:00") });
}

// ---- writing the email ----
type Built = { subject: string; html: string };
export function buildEmail(o: { kind: string; projectName: string; senderName: string; open: Deficiency[]; newItems: Deficiency[];
  fixedCount: number; reportDate: string; link: string; attached: boolean; preview: boolean }): Built {
  const today = new Date().toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit", timeZone: "America/Chicago" });
  const subject = (o.preview ? "[Preview] " : "") + (o.kind === "followup"
    ? `${o.projectName} - TAB Deficiency List status check` : `${o.projectName} - TAB Deficiency List ${today}`);
  const p = (t: string) => `<p style="margin:0 0 12px">${t}</p>`;
  const n = o.open.length;
  const table = (rows: Deficiency[]) => `<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;margin:0 0 14px;font-size:14px">` +
    `<tr style="background:#1f4e79;color:#fff"><th align="left">No.</th><th align="left">Equipment</th><th align="left">Deficiency</th><th align="left">Assigned</th></tr>` +
    rows.map((d, i) => `<tr style="background:${i % 2 ? "#f3f6fa" : "#fff"}"><td>${esc(d.number)}</td><td>${esc(d.equipment)}</td>` +
      `<td>${esc(d.text)}</td><td>${esc(d.role)}</td></tr>`).join("") + `</table>`;
  // a real button: Outlook for Windows draws the VML rounded box; every other mail app uses the padded table cell
  const link = `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" ` +
    `href="${o.link}" style="height:44px;v-text-anchor:middle;width:300px" arcsize="14%" strokecolor="#163a5c" fillcolor="#1f4e79">` +
    `<w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold">Open the live deficiency list</center>` +
    `</v:roundrect><![endif]--><!--[if !mso]><!-->` +
    `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:6px 0 10px;border-collapse:separate"><tr>` +
    `<td align="center" bgcolor="#1f4e79" style="background:#1f4e79;border:1px solid #163a5c;border-radius:6px;padding:12px 26px;` +
    `box-shadow:0 2px 4px rgba(0,0,0,.25)">` +
    `<a href="${o.link}" target="_blank" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;` +
    `color:#ffffff;text-decoration:none;display:inline-block">Open the live deficiency list &rarr;</a>` +
    `</td></tr></table><!--<![endif]-->` +
    `<p style="margin:0 0 14px;font-size:13px;color:#5b6573">See the open items with photos and mark each one Fixed, In progress or Scheduled. ` +
    (o.attached ? "The PDF is also attached." : "The PDF is too large to attach; download it from the same page.") + `</p>`;
  let body = o.preview ? `<p style="margin:0 0 14px;padding:8px 10px;background:#fff8e6;border:1px solid #e0b34a">` +
    `<b>Preview.</b> This is what the project's contacts would get. Only you received this copy.</p>` : "";
  body += p("Hi all,");
  if (o.kind === "followup") {
    body += p(`Following up on the TAB deficiency list for <b>${esc(o.projectName)}</b>${o.reportDate ? ` (latest list ${esc(o.reportDate)})` : ""}. ` +
      `${n} item${n === 1 ? " is" : "s are"} still open. Could you let us know where ${n === 1 ? "it stands" : "these stand"}?` +
      (o.fixedCount ? ` (${o.fixedCount} you marked fixed ${o.fixedCount === 1 ? "is" : "are"} waiting on our retest.)` : ""));
  } else {
    const m = o.newItems.length;
    body += p(`Attached is the updated TAB deficiency list for <b>${esc(o.projectName)}</b>. There ${n === 1 ? "is 1 open item" : `are ${n} open items`}` +
      (m && m < n ? `, ${m} of them new since our last list:` : m ? ":" : "."));
    if (m) body += table(o.newItems.slice(0, 40)) + (m > 40 ? p(`…and ${m - 40} more in the attached list.`) : "")
      + `<div style="height:18px;line-height:18px;font-size:1px">&nbsp;</div>`;   // Outlook ignores a table's margin
  }
  body += p("Please reply to this email with the status of each item, or mark them on the deficiency list online.");
  body += link;
  body += `<p style="margin:0">Thank you,<br>${esc(o.senderName)}<br>Precision Flow Engineering</p>`;
  return { subject, html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1c2430;line-height:1.45">${body}</div>` };
}

export type SendInput = { project: string; kind: "new" | "followup"; itemIds: string[]; newIds: string[]; reportId?: string;
  origin: string; previewTo?: string };

/** Send (or preview) a deficiency email. Returns what happened; every real send, failed or not, is logged. */
export async function sendPunchEmail(i: SendInput): Promise<{ status: "sent" | "failed"; message: string; id: string }> {
  const id = new Date().toISOString().replace(/\D/g, "").slice(0, 14) + Math.floor(Math.random() * 1000);
  const log = async (status: string, message: string, extra: Record<string, unknown> = {}) => {
    if (i.previewTo) return;
    await ensureTab("PunchEmails");
    await appendRows("PunchEmails", [{ project_number: i.project, id, kind: i.kind, status, message,
      sent_at: new Date().toISOString().replace(/\.\d+Z$/, "+00:00"), item_ids: i.itemIds.join(","), new_ids: i.newIds.join(","),
      items: i.itemIds.length, views: 0, ...extra }]);
  };
  const fail = async (message: string) => { await log("failed", message); return { status: "failed" as const, message, id }; };

  const data = await getProject(i.project);
  if (!data) return fail("Project not found");
  const p = data.project;
  const sender = await senderStatus(p.tech);
  if (!sender.user) return fail(p.tech ? `No Hitlist user named "${p.tech}" (the project's Tech)` : "The project has no Tech");
  if (!sender.connected) return fail(`${sender.user.name} hasn't connected their Outlook (My account → Connect my Outlook)`);
  const contacts = (await loadContacts(i.project, true)).filter((c) => c.onList && c.email.includes("@"));
  const to = contacts.filter((c) => c.sendAs === "to").map((c) => c.email.trim());
  const cc = contacts.filter((c) => c.sendAs === "cc").map((c) => c.email.trim());
  if (!i.previewTo && !to.length) return fail("No contacts marked on list as To on the Contacts tab");
  const reports = await reportIndex(i.project);
  const report: ReportPdf | null = reports.find((r) => r.id === i.reportId) ?? reports[0] ?? null;
  if (!report) return fail("There's no deficiency list report for this project yet");
  const stream = await loadReportPdf(i.project, report.id);
  const pdf = stream ? Buffer.from(await new Response(stream).arrayBuffer()) : null;
  if (!pdf) return fail("Couldn't load the deficiency list PDF");

  const results = await loadResults(i.project, { all: true });
  const ids = new Set(i.itemIds.map(norm));
  const open = (results?.deficiencies ?? []).filter((d) => ids.has(norm(d.number))).sort((a, b) => byNum(norm(a.number), norm(b.number)));
  const newSet = new Set(i.newIds.map(norm));
  const act = foldActivity(await loadPunchActivity(i.project, true));
  const fixedCount = open.filter((d) => act[itemKey(d)]?.response?.value === "fixed").length;
  const attached = pdf.length <= MAX_ATTACH_BYTES;
  const reportDate = report.date ? new Date(report.date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }) : "";
  const email = buildEmail({ kind: i.kind, projectName: p.name, senderName: sender.user.name, open, fixedCount,
    newItems: open.filter((d) => newSet.has(norm(d.number))), reportDate, attached, preview: !!i.previewTo,
    link: `${i.origin}/p/${linkToken(i.project, id)}` });
  try {
    await sendAs(sender.user.email, i.previewTo ? [i.previewTo] : to, email.subject, email.html,
      attached ? [{ name: report.name, contentType: "application/pdf", base64: pdf.toString("base64") }] : [],
      i.previewTo ? [] : cc);
  } catch (e) {
    return fail((e as Error).message);
  }
  await log("sent", i.previewTo ? "" : `${to.length} To, ${cc.length} Cc`, { sender: sender.user.email, to: to.join(", "), cc: cc.join(", "),
    report_id: report.id, report_name: report.name });
  return { status: "sent", message: i.previewTo ? `Preview sent to ${i.previewTo}` : `Sent to ${to.length + cc.length} contact${to.length + cc.length === 1 ? "" : "s"}`, id };
}

export { latestReport };
