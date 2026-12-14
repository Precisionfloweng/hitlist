import { NextResponse } from "next/server";
import { canEdit, canSee, currentUser } from "@/lib/auth";
import { getProject } from "@/lib/data";
import { saveUnitsOff } from "@/lib/unitsOff";
import { recalcCompletePct } from "@/lib/settings";

/** Turn parent equipment ON or OFF on one project (Rules → Equipment on/off). Admins and techs, not customers.
 *  The project's % complete is recalculated right away; the server uses the same list on its next sync. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { project, changes } = (await req.json().catch(() => ({}))) as
    { project?: string; changes?: { path: string; off: boolean }[] };
  if (!project || !Array.isArray(changes)) return NextResponse.json({ error: "Missing project or changes" }, { status: 400 });
  if (!canEdit(user) || !canSee(user, project)) return NextResponse.json({ error: "You have read-only access" }, { status: 403 });
  if (!(await getProject(project))) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    const changed = await saveUnitsOff(project, changes.slice(0, 5000), user);
    const pct = changed ? await recalcCompletePct(project) : null;
    return NextResponse.json({ ok: true, changed, complete_pct: pct });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
