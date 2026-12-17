"use client";
import { useState } from "react";

type Conn = { mailbox: string; name: string; connected_at: string } | null;

/** Connect my Outlook (any tech or admin): deficiency list emails for your projects go out from your own address. */
export default function MyOutlook({ configured, mine, notice }: { configured: boolean; mine: Conn; notice: string }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  async function act(action: string) {
    setBusy(action); setMsg(null);
    const r = await fetch("/api/outlook/manage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const data = await r.json().catch(() => ({}));
    setBusy("");
    if (!r.ok) { setMsg({ text: data.error || "Something went wrong", ok: false }); return; }
    if (action === "test-mine") setMsg({ text: "Test email sent from your Outlook. Check your inbox.", ok: true });
    else window.location.href = "/account?outlook=disconnected#email";
  }
  const notices: Record<string, [string, boolean]> = {
    connected: ["Your Outlook is connected. Deficiency list emails for your projects will come from you.", true],
    disconnected: ["Your Outlook is disconnected.", true],
    "needs-admin": ["Microsoft says an admin has to approve Hitlist first. Ask Rick.", false],
    cancelled: ["Microsoft sign-in was cancelled. Nothing changed.", false],
    expired: ["That sign-in took too long or was started on another device. Try again.", false],
    failed: ["Hitlist couldn't finish connecting. Try again; if it keeps failing, tell Rick.", false],
    "not-configured": ["Outlook isn't set up for Hitlist yet. Tell Rick.", false],
  };
  const n = notice.startsWith("other-mailbox:")
    ? [`You signed in as ${notice.slice(14)}, which isn't your Hitlist email. Disconnect and sign in with your work account if that's wrong.`, false] as [string, boolean]
    : notices[notice];
  return (
    <div className="card" id="email" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Deficiency list emails from your Outlook</h2>
      {n && <p className={n[1] ? "pill ok" : "error"} style={{ display: "inline-block", marginTop: 0 }}>{n[0]}</p>}
      {!configured ? <p className="muted">Outlook isn&apos;t set up for Hitlist yet.</p> : mine ? (
        <>
          <p style={{ margin: "0 0 10px" }}>
            <span className="pill ok">Connected</span> <b>{mine.name || mine.mailbox}</b> ({mine.mailbox}), since {new Date(mine.connected_at).toLocaleDateString()}.
          </p>
          <p className="muted" style={{ margin: "0 0 10px" }}>Deficiency list emails for your projects go to the customer from your address, replies come back to you, and a copy lands in your Sent Items. Hitlist can only send as you; it can&apos;t read your mail.</p>
          <div className="row" style={{ gap: 8 }}>
            <button disabled={!!busy} onClick={() => act("test-mine")}>{busy === "test-mine" ? "Sending…" : "Send me a test email"}</button>
            <button disabled={!!busy} onClick={() => { if (confirm("Disconnect your Outlook? Deficiency list emails for your projects will stop until you connect again.")) act("disconnect"); }}>Disconnect</button>
          </div>
        </>
      ) : (
        <>
          <p style={{ margin: "0 0 10px" }}>Connect your work Outlook once, so the deficiency list emails for your projects go to the customer from <b>you</b>: your name and address, replies to you, a copy in your Sent Items.</p>
          <p className="muted" style={{ margin: "0 0 10px" }}>Microsoft will ask you to sign in and to let Hitlist <i>send mail as you</i>. It also says &quot;This application is not published by Microsoft&quot;; that&apos;s normal for an app a company makes for itself.</p>
          <a className="btn primary" href="/api/outlook/start?next=/account" style={{ display: "inline-block", textDecoration: "none" }}>Connect my Outlook</a>
        </>
      )}
      {msg && <p className={msg.ok ? "pill ok" : "error"} style={{ marginTop: 10 }}>{msg.text}</p>}
    </div>
  );
}
