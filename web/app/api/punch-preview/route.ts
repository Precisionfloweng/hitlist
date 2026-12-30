// "Send me a preview" (Contacts tab): the deficiency email the contacts would get, sent only to the person who asked.
import { NextResponse } from "next/server";
import { canEdit, canSee, currentUser } from "@/lib/auth";
import { loadResults } from "@/lib/results";
import { punchLog, sendPunchEmail } from "@/lib/punchSend";
import { appendRows, ensureTab } from "@/lib/sheets";

export const maxDuration = 120;

export async function POST(req: Request) {
  const user = await currentUser();
  const { project } = (await req.json().catch(() => ({}))) as { project?: string };
  if (!user || !project || !canEdit(user) || !canSee(user, project)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const results = await loadResults(project, { all: true });
  const norm = (n: unknown) => String(n ?? "").trim().replace(/^0+/, "");
  const open = (results?.deficiencies ?? []).filter((d) => ["open", "recheck"].includes(String(d.status).trim().toLowerCase())).map((d) => norm(d.number));
  if (!open.length) return NextResponse.json({ error: "This project has no Open or Recheck items, so there's nothing to send" }, { status: 400 });
  const last = (await punchLog(project, true)).find((e) => e.status === "sent" && (e.kind === "new" || e.kind === "followup"));
  const before = new Set(last?.itemIds ?? []);
  const newIds = open.filter((n) => !before.has(n));
  const r = await sendPunchEmail({ project, kind: newIds.length || !last ? "new" : "followup", itemIds: open, newIds,
    origin: new URL(req.url).origin, previewTo: user.email });
  if (r.status === "sent") {
    // remembered only for the setup checklist on the Contacts tab
    await ensureTab("PunchEmails");
    await appendRows("PunchEmails", [{ project_number: project, id: r.id, kind: "preview", status: "preview", sender: user.email,
      sent_at: new Date().toISOString().replace(/\.\d+Z$/, "+00:00"), message: `Preview sent to ${user.email}` }]);
    return NextResponse.json({ ok: true, message: r.message });
  }
  return NextResponse.json({ error: r.message }, { status: 400 });
}
