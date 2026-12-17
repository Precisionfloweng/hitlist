// The server hands a due deficiency email here at 7 AM; the website sends it from the project tech's Outlook and logs it.
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sendPunchEmail } from "@/lib/punchSend";
import { loadSettings } from "@/lib/settings";

export const maxDuration = 120;

function authorized(req: Request) {
  const expected = process.env.WORKER_SECRET || "";
  const got = req.headers.get("x-worker-secret") || "";
  return expected.length >= 16 && got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export async function POST(req: Request, { params }: { params: Promise<{ project: string }> }) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const project = decodeURIComponent((await params).project);
  const b = (await req.json().catch(() => ({}))) as { kind?: string; item_ids?: string; new_ids?: string; report_id?: string };
  if ((await loadSettings()).punch_emails_live !== "on") return NextResponse.json({ status: "failed", message: "Automatic deficiency emails are switched off" });
  const r = await sendPunchEmail({ project, kind: b.kind === "followup" ? "followup" : "new",
    itemIds: (b.item_ids || "").split(",").filter(Boolean), newIds: (b.new_ids || "").split(",").filter(Boolean),
    reportId: b.report_id, origin: process.env.APP_URL?.replace(/\/$/, "") || new URL(req.url).origin });
  return NextResponse.json(r);
}
