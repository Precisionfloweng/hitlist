"use client";
import { useState } from "react";

type Conn = { mailbox: string; name: string; connected_at: string } | null;

/** Admin → Settings: who Hitlist's emails come from, and "Connect my Outlook". */
export default function EmailSender({ configured, mine, sender, notice }: {
  configured: boolean; mine: Conn; sender: { kind: string; email: string }; notice: string;
}) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  async function act(action: string, done?: string) {
    setBusy(action); setMsg(null);
    const r = await fetch("/api/outlook/manage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const data = await r.json().catch(() => ({}));
    setBusy("");
    if (!r.ok) { setMsg({ text: data.error || "Something went wrong", ok: false }); return; }
    if (action === "test") setMsg({ text: `Test email sent${data.sent === "gmail" ? " (through Gmail)" : " from your Outlook"}. Check your inbox.`, ok: true });
    else if (done) { window.location.href = `/admin/settings?outlook=${done}#email`; }
  }
  const usingMine = sender.kind === "outlook" && !!mine && sender.email === mine.mailbox;
  const notices: Record<string, [string, boolean]> = {
    connected: ["Your Outlook is connected.", true],
    using: ["Hitlist's emails now come from your Outlook. Send yourself a test to check.", true],
    gmail: ["Hitlist's emails come from the Gmail sender again.", true],
    disconnected: ["Your Outlook is disconnected.", true],
    "needs-admin": ["Microsoft says an admin has to approve Hitlist first (Entra → Hitlist app → API permissions → Grant admin consent).", false],
    cancelled: ["Microsoft sign-in was cancelled. Nothing changed.", false],
    expired: ["That sign-in took too long or was started on another device. Try again.", false],
    failed: ["Microsoft accepted the sign-in but Hitlist couldn't finish connecting. Try again; if it keeps failing, check the three MS_ settings in Vercel.", false],
    "not-configured": ["The Microsoft app settings (MS_CLIENT_ID, MS_TENANT_ID, MS_CLIENT_SECRET) aren't in Vercel yet.", false],
  };
  const n = notice.startsWith("other-mailbox:")
    ? [`You signed in as ${notice.slice(14)}, which isn't your Hitlist email. Emails would come from that mailbox; disconnect and sign in with the right account if that's wrong.`, false] as [string, boolean]
    : notices[notice];

  return (
    <div className="card" id="email" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Email sender</h2>
      <p style={{ margin: "0 0 10px" }}>
        Hitlist&apos;s emails (sign-in codes, welcome emails, the Monday email, server alerts) come from{" "}
        {sender.kind === "outlook"
          ? <span className="pill ok">{sender.email} (Outlook)</span>
          : <span className="pill gray">the Gmail sender &quot;PFE Hitlist&quot;</span>}
      </p>
      {n && <p className={n[1] ? "pill ok" : "error"} style={{ display: "inline-block", marginTop: 0 }}>{n[0]}</p>}
      {!configured ? (
        <p className="muted">The Microsoft app settings aren&apos;t in Vercel yet, so Outlook can&apos;t be connected.</p>
      ) : mine ? (
        <>
          <p className="muted" style={{ margin: "0 0 10px" }}>
            Your Outlook is connected: <b>{mine.name || mine.mailbox}</b> ({mine.mailbox}), since {new Date(mine.connected_at).toLocaleDateString()}.
            Hitlist can only send as you; it can&apos;t read your mail.
          </p>
          <div className="row" style={{ gap: 8 }}>
            {!usingMine
              ? <button className="primary" disabled={!!busy} onClick={() => act("use", "using")}>Send Hitlist&apos;s emails from my Outlook</button>
              : <button disabled={!!busy} onClick={() => act("gmail", "gmail")}>Switch back to Gmail</button>}
            <button disabled={!!busy} onClick={() => act("test")}>{busy === "test" ? "Sending…" : "Send me a test email"}</button>
            <button disabled={!!busy} onClick={() => { if (confirm("Disconnect your Outlook from Hitlist?")) act("disconnect", "disconnected"); }}>Disconnect</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted" style={{ margin: "0 0 10px" }}>
            Connect your work Outlook so Hitlist&apos;s emails come from your address: customers&apos; email systems trust it, replies come to you,
            and a copy of each one lands in your Sent Items.
          </p>
          <a className="btn primary" href="/api/outlook/start?next=/admin/settings" style={{ display: "inline-block", textDecoration: "none" }}>Connect my Outlook</a>
        </>
      )}
      {msg && <p className={msg.ok ? "pill ok" : "error"} style={{ marginTop: 10 }}>{msg.text}</p>}
    </div>
  );
}
