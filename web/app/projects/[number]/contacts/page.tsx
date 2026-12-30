import { notFound, redirect } from "next/navigation";
import Header from "../../../Header";
import ProjectHeader from "../ProjectHeader";
import ContactsList from "./ContactsList";
import { canEdit, canSee, requireUser } from "@/lib/auth";
import { getProject } from "@/lib/data";
import { loadContacts } from "@/lib/contacts";
import { loadResults } from "@/lib/results";
import { loadSettings } from "@/lib/settings";
import { senderStatus } from "@/lib/punchEmail";
import PunchEmailsCard from "./PunchEmailsCard";
import PunchLogCard from "./PunchLogCard";
import { punchLog } from "@/lib/punchSend";

export const dynamic = "force-dynamic";

/** Who gets this project's deficiency list. Staff only; techs and admins edit. */
export default async function ContactsPage({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const number = decodeURIComponent((await params).number);
  if (user.role === "customer") redirect(`/projects/${encodeURIComponent(number)}`);
  const [data, results, contacts] = await Promise.all([getProject(number), loadResults(number), loadContacts(number)]);
  if (!data || !canSee(user, data.project.id)) notFound();
  const p = data.project;
  const [sender, settings, log] = await Promise.all([senderStatus(p.tech), loadSettings(), punchLog(p.id)]);
  return (
    <>
      <Header user={user} />
      <main>
        <ProjectHeader user={{ customer: false, canSync: canEdit(user) }} project={p} tab="contacts"
          missingRequired={results?.summary.missing_required} notes={results?.notes?.length} />
        <PunchEmailsCard project={p.id} mode={p.punchEmails} sender={sender} live={settings.punch_emails_live === "on"}
          canEdit={canEdit(user)} due={p.punchDue} isMe={sender.user?.email === user.email.toLowerCase()} recipients={contacts.filter((c) => c.onList && c.email).length}
          toCount={contacts.filter((c) => c.onList && c.email && c.sendAs === "to").length} previewed={log.some((e) => e.status === "preview")} />
        {/* only emails Hitlist actually sent (or tried to): no "would have sent" notes; nothing while the project is Off and nothing went yet */}
        {(() => {
          const real = log.filter((e) => e.status === "sent" || e.status === "failed").slice(0, 30).map(({ row: _r, ...e }) => e);
          return real.length > 0 || (p.punchEmails !== "off" && settings.punch_emails_live === "on")
            ? <PunchLogCard rows={real} /> : null;
        })()}
        <ContactsList project={p.id} subject={`${p.name} - TAB Deficiency List`} initial={contacts} canEdit={canEdit(user)} />
      </main>
    </>
  );
}
