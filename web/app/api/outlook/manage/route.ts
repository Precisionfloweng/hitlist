import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { loadConnection, removeConnection, sendAs } from "@/lib/outlook";
import { mailSender, sendMail, wrapEmail } from "@/lib/mail";
import { saveSettings } from "@/lib/settings";

/** Admin → Settings, Email sender card: use my Outlook / back to Gmail / disconnect / send a test. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || (user.role !== "admin" && user.role !== "tech")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  try {
    const sender = await mailSender();
    if (action === "use" || action === "gmail") {
      if (user.role !== "admin") throw new Error("Only admins choose who Hitlist's emails come from");
      if (action === "use" && !(await loadConnection(user.email))) throw new Error("Connect your Outlook first");
      await saveSettings({ mail_from: action === "use" ? user.email.toLowerCase() : "" }, user);
    } else if (action === "disconnect") {
      if (sender.kind === "outlook" && sender.email === user.email.toLowerCase()) await saveSettings({ mail_from: "" }, user);
      await removeConnection(user.email);
    } else if (action === "test-mine") {
      await sendAs(user.email, [user.email], "Hitlist test email",
        wrapEmail(`<p style="margin:0 0 12px">This is a test from PFE Hitlist.</p>` +
          `<p style="margin:0">It came from your own Outlook, the way your deficiency list emails will.</p>`, true));
      return NextResponse.json({ ok: true, sent: "outlook" });
    } else if (action === "test") {
      const how = await sendMail(user.email, "Hitlist test email",
        `<p style="margin:0 0 12px">This is a test from PFE Hitlist.</p>` +
        `<p style="margin:0">If you can read this, Hitlist's emails reach you. It came from ` +
        `<b>${sender.kind === "outlook" ? sender.email + " (Outlook)" : "the Gmail sender"}</b>.</p>`);
      return NextResponse.json({ ok: true, sent: how });
    } else {
      throw new Error("Bad request");
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
