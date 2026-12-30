
type Row = { id: string; kind: string; status: string; sentAt: string; to: string; cc: string; items: number; newIds: string[];
  message: string; views: number; viewedBy: string[]; lastViewed: string; reportName: string };

const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) : "");
const KIND: Record<string, string> = { new: "Deficiency list", followup: "Follow-up" };

/** Deficiency emails Hitlist sent for this project (and any it couldn't send), newest first. */
export default function PunchLogCard({ rows }: { rows: Row[] }) {
  return (
    <div className="card punch-log">
      <b>Deficiency emails sent</b>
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
                    {r.status === "failed" && <span className="error" title={r.message}>Not sent: {r.message}</span>}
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
