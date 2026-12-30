import { notFound } from "next/navigation";
import Header from "../../../Header";
import ProjectHeader from "../ProjectHeader";
import Breakdown from "./Breakdown";
import DeficiencyList from "./DeficiencyList";
import PunchNotice from "../PunchNotice";
import { loadPunchActivity } from "@/lib/punch";
import { loadPhotoManifest } from "@/lib/photos";
import { latestReport } from "@/lib/reportPdf";
import { canEdit, canSee, requireUser } from "@/lib/auth";
import { getProject, reportJob } from "@/lib/data";
import ReportButton from "./ReportButton";
import { loadResults } from "@/lib/results";

export const dynamic = "force-dynamic";

export default async function DeficienciesPage({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const number = decodeURIComponent((await params).number);
  const [data, results, activity, photos, pdf] = await Promise.all([getProject(number), loadResults(number), loadPunchActivity(number, true), loadPhotoManifest(number), latestReport(number)]);
  const report = canEdit(user) ? await reportJob(number) : null;
  if (!data || !canSee(user, data.project.id)) notFound();
  const { project: p, deficiencies } = data;
  const group = (g: string) => deficiencies.filter((d) => d.group === g)
    .map((d) => ({ value: d.value, count: Number(d.count) })).sort((a, b) => b.count - a.count);
  const sum = (g: string) => group(g).reduce((t, r) => t + r.count, 0);
  const totalCount = sum("status");
  const openCount = results ? results.deficiencies.filter((d) => d.open).length : sum("open_priority");

  return (
    <>
      <Header user={user} />
      <main>
        <ProjectHeader user={{ customer: user.role === "customer", canSync: canEdit(user) }} project={p} tab="deficiencies" missingRequired={results?.summary.missing_required} notes={results?.notes?.length} />
        <PunchNotice rows={activity} customer={user.role === "customer"} project={number} onList />
        {p.lastSync ? (
          <>
            <details className="card def-summary">
              <summary><b>Summary</b> <span className="muted">({openCount} open · {totalCount} total)</span></summary>
              <div className="two" style={{ marginTop: 12 }}>
                <Breakdown title="Open by priority" rows={group("open_priority")} />
                <Breakdown title="Open by contractor role" rows={group("open_role")} />
                <Breakdown title="Open by assigned contact" rows={group("open_contact")} />
                <Breakdown title="All by status" rows={group("status")} showTotal />
              </div>
            </details>
            {canEdit(user) && <ReportButton project={number} initial={report} />}
            {pdf && (
              <div className="card pdf-card">
                <a className="btn" href={`/api/punch-report/${encodeURIComponent(number)}`} download style={{ textDecoration: "none" }}>⬇ Download the deficiency list (PDF)</a>
                <span className="muted">{pdf.name}{pdf.date ? ` · report from ${new Date(pdf.date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" })}` : ""}</span>
              </div>
            )}
            {results ? <DeficiencyList items={results.deficiencies} project={number} activity={activity} photos={photos}
              me={{ role: user.role, email: user.email, canRespond: user.role === "customer" || user.role === "admin", canNote: user.role !== "viewer" }} /> :
              <p className="muted">The full list appears after the next sync.</p>}
          </>
        ) : (
          <div className="card">This project hasn&apos;t been synced yet. Press <b>Sync</b> to pull it from BuildingStart.</div>
        )}
      </main>
    </>
  );
}
