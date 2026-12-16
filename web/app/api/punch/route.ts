import { NextResponse } from "next/server";
import { canSee, currentUser } from "@/lib/auth";
import { loadResults } from "@/lib/results";
import { addPunchActivity } from "@/lib/punch";
import { itemKey, responseOf } from "@/lib/punchCore";

/** A customer's response on a punch item (customers and admins), or a note on it (customers, techs and admins). */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { project, key, kind, value } = (await req.json().catch(() => ({}))) as
    { project?: string; key?: string; kind?: string; value?: string };
  if (!project || !key || (kind !== "response" && kind !== "note")) return NextResponse.json({ error: "Missing details" }, { status: 400 });
  if (!canSee(user, project)) return NextResponse.json({ error: "You don't have access to this project" }, { status: 403 });
  if (user.role === "viewer") return NextResponse.json({ error: "You have read-only access" }, { status: 403 });
  if (kind === "response" && user.role !== "customer" && user.role !== "admin") {
    return NextResponse.json({ error: "Only the customer sets the response" }, { status: 403 });
  }
  const text = String(value ?? "").trim();
  if (kind === "response" && text && !responseOf(text)) return NextResponse.json({ error: "Unknown response" }, { status: 400 });
  if (kind === "note" && (!text || text.length > 2000)) return NextResponse.json({ error: "Write a note (up to 2,000 characters)" }, { status: 400 });
  const results = await loadResults(project, { all: true });
  if (!results?.deficiencies.some((d) => itemKey(d) === key)) return NextResponse.json({ error: "That punch item isn't on this project" }, { status: 404 });
  const row = await addPunchActivity(project, key, kind, text, user);
  return NextResponse.json({ ok: true, row });
}
