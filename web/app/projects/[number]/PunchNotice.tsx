import Link from "next/link";
import { recentUpdates, whoText, type ActivityRow } from "@/lib/punchCore";

/** "Jon Smith with ABC Mechanical updated the deficiency list" — the last 7 days' updates from the other side
 *  (customers' changes for PFE, PFE's replies for customers), with a link to the Deficiency list tab. */
export default function PunchNotice({ rows, customer, project, onList }: { rows: ActivityRow[]; customer: boolean; project: string; onList?: boolean }) {
  const since = new Date(Date.now() - 7 * 86400e3).toISOString();
  const ups = recentUpdates(rows, !customer, since).slice(0, 3);
  if (!ups.length) return null;
  const day = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <div className="pr-notice" role="status">
      {ups.map((u) => (
        <div key={u.who.email}>🔔 <b>{customer ? "Precision Flow Engineering" : whoText(u.who)}</b> {customer ? "replied on" : "updated"} the deficiency list
          {" "}({u.items} item{u.items === 1 ? "" : "s"}) · {day(u.at)}</div>
      ))}
      {!onList && <Link href={`/projects/${encodeURIComponent(project)}/deficiencies`}>See the deficiency list →</Link>}
    </div>
  );
}
