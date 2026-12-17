// "Who's viewing?": count the view on that email's log row, with the name picked (none for "someone else").
import { NextResponse } from "next/server";
import { readToken, recordView } from "@/lib/punchSend";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const t = readToken((await params).token);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { name } = (await req.json().catch(() => ({}))) as { name?: string };
  try { await recordView(t.project, t.id, String(name || "").slice(0, 120)); } catch { /* never block the download */ }
  return NextResponse.json({ ok: true });
}
