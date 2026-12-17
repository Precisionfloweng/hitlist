// Download from a deficiency email link (no sign-in): the report sent with that email, or a newer one of the same project.
import { readToken, punchLog, LINK_DAYS } from "@/lib/punchSend";
import { attachment, loadReportPdf, reportIndex } from "@/lib/reportPdf";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const t = readToken((await params).token);
  if (!t) return new Response("Not found", { status: 404 });
  const email = (await punchLog(t.project)).find((e) => e.id === t.id);
  if (email && Date.now() - Date.parse(email.sentAt) > LINK_DAYS * 86400e3) return new Response("This link has expired", { status: 410 });
  const reports = await reportIndex(t.project);
  const want = new URL(req.url).searchParams.get("r");
  const report = reports.find((r) => r.id === want) ?? reports.find((r) => r.id === email?.reportId) ?? reports[0];
  const stream = report && await loadReportPdf(t.project, report.id);
  if (!report || !stream) return new Response("Not found", { status: 404 });
  return new Response(stream, { headers: { "content-type": "application/pdf", "content-disposition": attachment(report.name), "cache-control": "private, no-store" } });
}
