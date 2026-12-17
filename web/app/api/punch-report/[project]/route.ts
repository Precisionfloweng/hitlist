// Download the project's newest deficiency report PDF (the original). Anyone who can see the project, customers too.
import { canSee, currentUser } from "@/lib/auth";
import { attachment, latestReport, loadReportPdf } from "@/lib/reportPdf";

export async function GET(_req: Request, { params }: { params: Promise<{ project: string }> }) {
  const user = await currentUser();
  const project = decodeURIComponent((await params).project);
  if (!user || !canSee(user, project)) return new Response("Not found", { status: 404 });
  const latest = await latestReport(project);
  const stream = latest && await loadReportPdf(project, latest.id);
  if (!latest || !stream) return new Response("No deficiency list report yet", { status: 404 });
  return new Response(stream, { headers: { "content-type": "application/pdf", "content-disposition": attachment(latest.name),
    "cache-control": "private, no-store" } });
}
