import Link from "next/link";
import { redirect } from "next/navigation";
import Header from "../Header";
import MyOutlook from "./MyOutlook";
import { currentUser } from "@/lib/auth";
import { loadConnection, outlookConfigured } from "@/lib/outlook";

export const dynamic = "force-dynamic";

/** My account: password, and (staff) Connect my Outlook so the deficiency list emails for their projects come from them. */
export default async function AccountPage({ searchParams }: { searchParams: Promise<{ outlook?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const staff = user.role === "admin" || user.role === "tech";
  const conn = staff ? await loadConnection(user.email) : null;
  const sp = await searchParams;
  return (
    <>
      <Header user={user} />
      <main>
        <h1>My account</h1>
        <div className="card">
          <p style={{ margin: 0 }}><b>{user.name}</b> · {user.email}{user.company ? ` · ${user.company}` : ""}</p>
          <p style={{ margin: "8px 0 0" }}><Link href="/account/password">{user.hasPassword ? "Change your password" : "Create a password"}</Link></p>
        </div>
        {staff && <MyOutlook configured={outlookConfigured()} notice={sp.outlook ?? ""}
          mine={conn ? { mailbox: conn.mailbox, name: conn.name, connected_at: conn.connected_at } : null} />}
      </main>
    </>
  );
}
