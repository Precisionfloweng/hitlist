"use client";
import { useEffect, useState } from "react";

type Job = { status: "queued" | "running" | "done" | "failed"; step: string; finishedAt: string; ahead: number } | null;

/** Staff: have the server sync, build the deficiency report in BuildingStart and save it to Dropbox. */
export default function ReportButton({ project, initial }: { project: string; initial: Job }) {
  const [job, setJob] = useState<Job>(initial);
  const [err, setErr] = useState("");
  const active = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/report?project=${encodeURIComponent(project)}`, { cache: "no-store" });
      if (r.ok) setJob((await r.json()).job);
    }, 5000);
    return () => clearInterval(t);
  }, [active, project]);
  async function start() {
    if (!confirm("Build a new deficiency list report?\n\nThe server syncs this project, has BuildingStart build the Deficiency Report (Open and Recheck items), checks it, and saves it to the project's Dropbox Deficiency Reports folder. It takes a few minutes.")) return;
    setErr("");
    const r = await fetch("/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(data.error || "Couldn't start it"); return; }
    setJob(data.job);
  }
  const when = job?.finishedAt ? new Date(job.finishedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  return (
    <div className="card report-card">
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="primary" disabled={active} onClick={start}>📄 {active ? "Building the report…" : "Build the deficiency list report"}</button>
        {active && <span className="muted">{job!.status === "queued" ? (job!.ahead > 0 ? `Waiting (${job!.ahead} ahead)…` : "Waiting to start…") : job!.step || "Working…"}</span>}
        {job?.status === "done" && <span className="pill ok">{job.step} · {when}</span>}
        {job?.status === "failed" && <span className="error">Report not saved ({when}): {job.step}</span>}
        {err && <span className="error">{err}</span>}
      </div>
      {!job && <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
        Saves the BuildingStart Deficiency Report to Dropbox for you (no downloading and moving it by hand), and the photos show up below.</p>}
    </div>
  );
}
