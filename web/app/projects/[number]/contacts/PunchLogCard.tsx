"use client";
import { useState } from "react";

type Row = { id: string; kind: string; status: string; sentAt: string; to: string; cc: string; items: number; newIds: string[];
  message: string; views: number; viewedBy: string[]; lastViewed: string; reportName: string };

const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) : "");
const KIND: Record<string, string> = { new: "Deficiency list", followup: "Follow-up" };

/** Deficiency emails sent for this project (and, while switched off, what would have gone), plus "Send me a preview". */
export default function PunchLogCard({ project, rows, canEdit }: { project: string; rows: Row[]; canEdit: boolean }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  async function preview() {
    setBusy(true); setMsg(null);
    const r = await fetch("/api/punch-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project }) });
    const data = await r.json().catch(() => ({}));
    setBusy(false);
    setMsg(r.ok ? { text: `${data.message}. Check your inbox.`, ok: true } : { text: data.error || "Couldn't send the preview", ok: false });
  }
  return (
    <div className="card punch-log">
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <b>Deficiency emails sent</b>
        <span style={{ flex: 1 }} />
        {canEdit && <button disabled={busy} onClick={preview}>{busy ? "Sending…" : "Send me a preview"}</button>}
      </div>
      {msg && <p className={msg.ok ? "pill ok" : "error"} style={{ margin: "8px 0 0" }}>{msg.text}</p>}
      {rows.length === 0 ? <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>None yet.</p> : (
        <div className="scroll" style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th>When</th><th>What</th><th>Items</th><th>To</th><th>Viewed</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{when(r.sentAt)}</td>
                  <td>
                    {r.status === "sent" && <span className="pill ok">{KIND[r.kind] ?? r.kind}</span>}
                    {r.status === "would_send" && <span className="pill gray" title={r.message}>Would send: {KIND[r.kind] ?? r.kind}</span>}
                    {r.status === "failed" && <span className="error" title={r.message}>Not sent: {r.message}</span>}
                    {r.status === "flag" && <span className="pill warn">{r.message}: call the customer</span>}
                  </td>
                  <td>{r.items || ""}{r.newIds.length ? <span className="muted"> ({r.newIds.length} new)</span> : null}</td>
                  <td style={{ maxWidth: 280, fontSize: 13 }}>{r.to}{r.cc ? <span className="muted"> · Cc {r.cc}</span> : null}</td>
                  <td style={{ fontSize: 13 }}>{r.status !== "sent" ? "" : r.views
                    ? <>{r.viewedBy.length ? r.viewedBy.join(", ") : `${r.views} time${r.views === 1 ? "" : "s"}`}<div className="muted">last {when(r.lastViewed)}</div></>
                    : <span className="muted">Not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
