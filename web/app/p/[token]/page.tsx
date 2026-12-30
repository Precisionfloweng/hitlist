import { readToken, punchLog, LINK_DAYS } from "@/lib/punchSend";
import { getProject } from "@/lib/data";
import { loadContacts } from "@/lib/contacts";
import { reportIndex } from "@/lib/reportPdf";
import { loadResults } from "@/lib/results";
import { loadPunchActivity } from "@/lib/punch";
import { loadPhotoManifest } from "@/lib/photos";
import Viewer from "./Viewer";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" }) : "");

/** The link in a deficiency email: the live deficiency list (no sign-in, 60 days), where the people on the email can mark
 *  items and add notes, plus the PDF. Nothing else about the project is shown. */
export default async function PunchLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token;
  const t = readToken(token);
  const box = (inner: React.ReactNode) => <main><div className="card login" style={{ maxWidth: 560 }}>{inner}</div></main>;
  if (!t) return box(<><h1>Link not valid</h1><p className="muted">This deficiency list link isn&apos;t valid. Use the link in your most recent deficiency list email.</p></>);
  const [log, data, reports, results, activity, photos, contacts] = await Promise.all([punchLog(t.project, true), getProject(t.project),
    reportIndex(t.project), loadResults(t.project), loadPunchActivity(t.project, true), loadPhotoManifest(t.project), loadContacts(t.project)]);
  const email = log.find((e) => e.id === t.id);
  if (!data) return box(<><h1>Deficiency list not found</h1><p className="muted">Use the link in your most recent deficiency list email.</p></>);
  const sentAt = email?.sentAt ? Date.parse(email.sentAt) : Date.now();
  if (Date.now() - sentAt > LINK_DAYS * 86400e3) {
    return box(<><h1>This link has expired</h1><p>Links in deficiency list emails work for {LINK_DAYS} days. The latest deficiency list is in your most recent email
      {email?.sender ? <> from <a href={`mailto:${email.sender}`}>{email.sender}</a></> : ""}.</p></>);
  }
  const report = reports.find((r) => r.id === email?.reportId) ?? reports[0] ?? null;
  const newest = reports[0] ?? null;
  const sentTo = new Set([...(email?.to || "").split(","), ...(email?.cc || "").split(",")].map((x) => x.trim().toLowerCase()).filter(Boolean));
  const people = contacts.filter((c) => c.email && (sentTo.size ? sentTo.has(c.email.trim().toLowerCase()) : c.onList))
    .map((c) => ({ email: c.email.trim().toLowerCase(), name: c.name || c.email, company: c.company || "" }));
  const open = (results?.deficiencies ?? []).filter((d) => d.open);
  return (
    <main>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Precision Flow Engineering · TAB deficiency list</p>
      <h1 style={{ margin: "4px 0 6px" }}>{data.project.name}</h1>
      <Viewer token={token} project={t.project} people={people} tracked={!!email} items={open} activity={activity} photos={photos}
        synced={day(data.project.lastSync)}
        report={report ? { id: report.id, name: report.name, date: day(report.date) } : null}
        newer={newest && report && newest.id !== report.id ? { id: newest.id, name: newest.name, date: day(newest.date) } : null} />
    </main>
  );
}
