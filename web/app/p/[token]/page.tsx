import { readToken, punchLog, LINK_DAYS } from "@/lib/punchSend";
import { getProject } from "@/lib/data";
import { loadContacts } from "@/lib/contacts";
import { reportIndex } from "@/lib/reportPdf";
import Viewer from "./Viewer";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" }) : "");

/** The link in a deficiency email: see and download the deficiency list without signing in (60 days). No other project info. */
export default async function PunchLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const t = readToken((await params).token);
  const box = (inner: React.ReactNode) => <main><div className="card login" style={{ maxWidth: 560 }}>{inner}</div></main>;
  if (!t) return box(<><h1>Link not valid</h1><p className="muted">This deficiency list link isn&apos;t valid. Use the link in your most recent deficiency list email.</p></>);
  const [log, data, reports] = await Promise.all([punchLog(t.project, true), getProject(t.project), reportIndex(t.project)]);
  const email = log.find((e) => e.id === t.id);
  if (!data || !reports.length) return box(<><h1>Deficiency list not found</h1><p className="muted">Use the link in your most recent deficiency list email.</p></>);
  const sentAt = email?.sentAt ? Date.parse(email.sentAt) : Date.now();
  if (Date.now() - sentAt > LINK_DAYS * 86400e3) {
    return box(<><h1>This link has expired</h1><p>Links in deficiency list emails work for {LINK_DAYS} days. The latest deficiency list is in your most recent email
      {email?.sender ? <> from <a href={`mailto:${email.sender}`}>{email.sender}</a></> : ""}.</p></>);
  }
  const report = reports.find((r) => r.id === email?.reportId) ?? reports[0];
  const newest = reports[0];
  const sentTo = new Set([...(email?.to || "").split(","), ...(email?.cc || "").split(",")].map((x) => x.trim().toLowerCase()).filter(Boolean));
  const names = (await loadContacts(t.project)).filter((c) => sentTo.has(c.email.trim().toLowerCase()))
    .map((c) => (c.company ? `${c.name || c.email} (${c.company})` : c.name || c.email));
  return box(
    <>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Precision Flow Engineering · TAB deficiency list</p>
      <h1 style={{ margin: "4px 0 10px" }}>{data.project.name}</h1>
      <Viewer token={(await params).token} project={t.project} names={names} tracked={!!email}
        report={{ id: report.id, name: report.name, date: day(report.date) }}
        newer={newest.id !== report.id ? { id: newest.id, name: newest.name, date: day(newest.date) } : null} />
    </>,
  );
}
