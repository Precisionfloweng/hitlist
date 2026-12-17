// The server (worker) sends its emails (Monday summary, sync alerts) through here, so everything comes from the same
// sender as the website's (the chosen Outlook, else Gmail). It falls back to its own Gmail if this fails.
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sendMail } from "@/lib/mail";

function authorized(req: Request) {
  const expected = process.env.WORKER_SECRET || "";
  const got = req.headers.get("x-worker-secret") || "";
  return expected.length >= 16 && got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { to, subject, html } = (await req.json().catch(() => ({}))) as { to?: string[]; subject?: string; html?: string };
  if (!to?.length || !subject || !html) return NextResponse.json({ error: "to, subject and html are required" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, sent: await sendMail(to, subject, html) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
