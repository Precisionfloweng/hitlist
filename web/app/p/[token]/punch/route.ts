// Responses and notes from the link in a deficiency email (no sign-in): the person is who they picked in "Who's viewing?"
// (one of that email's contacts, or a name they typed). Same rules as the signed-in list, recorded as a customer.
import { NextResponse } from "next/server";
import { readToken, punchLog, LINK_DAYS } from "@/lib/punchSend";
import { loadContacts } from "@/lib/contacts";
import { loadResults } from "@/lib/results";
import { addPunchActivity, loadPunchActivity } from "@/lib/punch";
import { foldActivity, itemKey, responseOf } from "@/lib/punchCore";
import type { User } from "@/lib/auth";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const t = readToken((await params).token);
  if (!t) return NextResponse.json({ error: "This link isn't valid" }, { status: 404 });
  const email = (await punchLog(t.project, true)).find((e) => e.id === t.id);
  if (email && Date.now() - Date.parse(email.sentAt) > LINK_DAYS * 86400e3) return NextResponse.json({ error: "This link has expired" }, { status: 410 });
  const b = (await req.json().catch(() => ({}))) as { key?: string; kind?: string; value?: string; of?: string;
    who?: { email?: string; name?: string; company?: string } };
  const kind = b.kind ?? "";
  if (!b.key || !["response", "note", "note_edit", "note_delete"].includes(kind)) return NextResponse.json({ error: "Missing details" }, { status: 400 });
  // who: a contact on the project (by email), else the name they typed
  const contacts = await loadContacts(t.project);
  const c = b.who?.email ? contacts.find((x) => x.email.trim().toLowerCase() === b.who!.email!.trim().toLowerCase()) : undefined;
  const name = (c?.name || b.who?.name || "").trim().slice(0, 80);
  if (!name) return NextResponse.json({ error: "Pick who you are first" }, { status: 400 });
  const by: User = { email: c ? c.email.trim().toLowerCase() : `guest:${name.toLowerCase()}`, name, role: "customer", owner: false,
    hasPassword: false, projects: [t.project], company: (c?.company || b.who?.company || "").trim().slice(0, 80) };
  const text = String(b.value ?? "").trim();
  if (kind === "response" && text && !responseOf(text)) return NextResponse.json({ error: "Unknown response" }, { status: 400 });
  if ((kind === "note" || kind === "note_edit") && (!text || text.length > 2000)) return NextResponse.json({ error: "Write a note (up to 2,000 characters)" }, { status: 400 });
  const results = await loadResults(t.project, { all: true });
  if (!results?.deficiencies.some((d) => itemKey(d) === b.key)) return NextResponse.json({ error: "That deficiency isn't on this project" }, { status: 404 });
  if (kind === "note_edit" || kind === "note_delete") {
    const note = foldActivity(await loadPunchActivity(t.project, true))[b.key]?.notes.find((n) => n.id === b.of);
    if (!note || note.deleted) return NextResponse.json({ error: "That note isn't there any more" }, { status: 404 });
    if (note.by.email !== by.email) return NextResponse.json({ error: "You can only change your own notes" }, { status: 403 });
  }
  const stored = kind === "note_edit" ? JSON.stringify({ of: b.of, text }) : kind === "note_delete" ? JSON.stringify({ of: b.of }) : text;
  const row = await addPunchActivity(t.project, b.key, kind as "response" | "note" | "note_edit" | "note_delete", stored, by);
  return NextResponse.json({ ok: true, row });
}
