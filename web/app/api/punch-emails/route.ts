import { NextResponse } from "next/server";
import { canEdit, canSee, currentUser } from "@/lib/auth";
import { PUNCH_MODES, setPunchMode, type PunchMode } from "@/lib/punchEmail";

/** A project's automatic deficiency email setting (Contacts tab). Techs and admins. */
export async function POST(req: Request) {
  const user = await currentUser();
  const { project, mode } = (await req.json().catch(() => ({}))) as { project?: string; mode?: string };
  if (!user || !project || !canEdit(user) || !canSee(user, project)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  if (!PUNCH_MODES.some((m) => m.key === mode)) return NextResponse.json({ error: "Unknown setting" }, { status: 400 });
  await setPunchMode(project, mode as PunchMode);
  return NextResponse.json({ ok: true });
}
