"use client";
import { useState } from "react";

/** The company-wide master switch for automatic deficiency emails (off to start: the server only notes what would go). */
export default function PunchSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function flip() {
    const next = !on;
    if (next && !confirm("Turn on automatic deficiency emails?\n\nFrom the next Monday (or weekday, for Daily projects) 7 AM, deficiency lists go to each project's contacts from the tech's Outlook, following each project's Deficiency emails setting.")) return;
    setBusy(true); setErr("");
    const r = await fetch("/api/admin/settings", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ values: { punch_emails_live: next ? "on" : "" } }) });
    setBusy(false);
    if (!r.ok) { setErr((await r.json().catch(() => ({}))).error || "Couldn't save"); return; }
    setOn(next);
  }
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Automatic deficiency emails</h2>
      <p style={{ margin: "0 0 10px" }}>
        {on ? <span className="pill ok">On</span> : <span className="pill gray">Off</span>}{" "}
        {on ? "Deficiency lists go to each project's contacts automatically, from the project tech's Outlook (each project's Contacts tab sets how often)."
          : "Nothing is sent to customers. Each Monday the server still checks every project and notes on its Contacts tab what would have been sent, so you can check before turning this on."}
      </p>
      <button className={on ? "" : "primary"} disabled={busy} onClick={flip}>{on ? "Turn off" : "Turn on automatic deficiency emails"}</button>
      {err && <span className="error" style={{ marginLeft: 10 }}>{err}</span>}
    </div>
  );
}
