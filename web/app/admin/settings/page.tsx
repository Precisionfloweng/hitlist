import Header from "../../Header";
import AdminNav from "../AdminNav";
import DefaultTolerance from "./DefaultTolerance";
import { requireAdmin } from "@/lib/auth";
import { companyTolerances, loadSettings } from "@/lib/settings";
import EmailSender from "./EmailSender";
import PunchSwitch from "./PunchSwitch";
import { loadConnection, outlookConfigured } from "@/lib/outlook";
import { mailSender } from "@/lib/mail";

export const dynamic = "force-dynamic";

export default async function SettingsAdmin({ searchParams }: { searchParams: Promise<{ outlook?: string }> }) {
  const [user, def, sender, sp] = await Promise.all([requireAdmin(), companyTolerances(), mailSender(), searchParams]);
  const conn = await loadConnection(user.email);
  const live = (await loadSettings()).punch_emails_live === "on";
  const mine = conn ? { mailbox: conn.mailbox, name: conn.name, connected_at: conn.connected_at } : null;
  return (
    <>
      <Header user={user} />
      <main>
        <h1>Admin</h1>
        <AdminNav on="settings" />
        <p className="muted">Company-wide settings. Only admins can see or change these; every change is logged with who made it.</p>
        <DefaultTolerance initial={def} />
        <PunchSwitch initial={live} />
        <EmailSender configured={outlookConfigured()} mine={mine} sender={sender} notice={sp.outlook ?? ""} />
      </main>
    </>
  );
}
