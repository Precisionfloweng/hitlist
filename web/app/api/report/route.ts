import { NextResponse } from "next/server";
import { canEdit, canSee, currentUser } from "@/lib/auth";
import { reportJob, requestReport } from "@/lib/data";

/** The "Create new deficiency list (PDF) → Dropbox" button on the Deficiencies tab (staff only). */
export async function GET(req: Request) {
  const user = await currentUser();
  const project = new URL(req.url).searchParams.get("project") || "";
  if (!user || !canEdit(user) || !canSee(user, project)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  return NextResponse.json({ job: await reportJob(project) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const user = await currentUser();
  const { project } = (await req.json().catch(() => ({}))) as { project?: string };
  if (!user || !project || !canEdit(user) || !canSee(user, project)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const r = await requestReport(project, user);
  if (r === "missing") return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return NextResponse.json({ status: r, job: await reportJob(project) });
}
