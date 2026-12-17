import { NextResponse } from "next/server";
import { canSee, currentUser } from "@/lib/auth";
import { loadResults } from "@/lib/results";
import { addPunchActivity } from "@/lib/punch";
import { foldActivity, itemKey, responseOf } from "@/lib/punchCore";
import { loadPunchActivity } from "@/lib/punch";

/** A customer's response on a deficiency (customers and admins), or a note on it (customers, techs and admins). */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { project, key, kind, value, of } = (await req.json().catch(() => ({}))) as
    { project?: string; key?: string; kind?: string; value?: string; of?: string };
  if (!project || !key || !["response", "note", "note_edit", "note_delete"].includes(kind ?? "")) return NextResponse.json({ error: "Missing details" }, { status: 400 });
  if (!canSee(user, project)) return NextResponse.json({ error: "You don't have access to this project" }, { status: 403 });
  if (user.role === "viewer") return NextResponse.json({ error: "You have read-only access" }, { status: 403 });
  if (kind === "response" && user.role !== "customer" && user.role !== "admin") {
    return NextResponse.json({ error: "Only the customer sets the response" }, { status: 403 });
  }
  const text = String(value ?? "").trim();
  if (kind === "response" && text && !responseOf(text)) return NextResponse.json({ error: "Unknown response" }, { status: 400 });
  if ((kind === "note" || kind === "note_edit") && (!text || text.length > 2000)) return NextResponse.json({ error: "Write a note (up to 2,000 characters)" }, { status: 400 });
  const results = await loadResults(project, { all: true });
  if (!results?.deficiencies.some((d) => itemKey(d) === key)) return NextResponse.json({ error: "That deficiency isn't on this project" }, { status: 404 });
  if (kind === "note_edit" || kind === "note_delete") {
    // only your own note, and only one that's still there
    const note = foldActivity(await loadPunchActivity(project, true))[key]?.notes.find((n) => n.id === of);
    if (!note || note.deleted) return NextResponse.json({ error: "That note isn't there any more" }, { status: 404 });
    if (note.by.email !== user.email) return NextResponse.json({ error: "You can only change your own notes" }, { status: 403 });
  }
  const stored = kind === "note_edit" ? JSON.stringify({ of, text }) : kind === "note_delete" ? JSON.stringify({ of }) : text;
  const row = await addPunchActivity(project, key, kind as "response" | "note" | "note_edit" | "note_delete", stored, user);
  return NextResponse.json({ ok: true, row });
}
