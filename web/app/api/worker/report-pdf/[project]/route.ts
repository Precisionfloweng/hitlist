// The server sends each new deficiency report PDF (the original from Dropbox) here.
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { get, put, del } from "@vercel/blob";
import { saveReportPdf } from "@/lib/reportPdf";

function authorized(req: Request) {
  const expected = process.env.WORKER_SECRET || "";
  const got = req.headers.get("x-worker-secret") || "";
  return expected.length >= 16 && got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

// Big PDFs come in pieces (?part=1&parts=3, each under Vercel's 4.5 MB request limit); the last one puts them together.
export async function POST(req: Request, { params }: { params: Promise<{ project: string }> }) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const project = decodeURIComponent((await params).project);
  const q = new URL(req.url).searchParams;
  const meta = { name: q.get("name") || "Deficiency Report.pdf", date: q.get("date") || "", hash: q.get("hash") || "" };
  const part = Number(q.get("part") || 1), parts = Number(q.get("parts") || 1);
  let body = await req.arrayBuffer();
  if (parts > 1) {
    const tmp = (i: number) => `reports-upload/${project.replace(/[^A-Za-z0-9._-]/g, "_")}/${meta.hash.slice(0, 24)}-${i}`;
    await put(tmp(part), Buffer.from(body), { access: "private", allowOverwrite: true, addRandomSuffix: false });
    if (part < parts) return NextResponse.json({ ok: true, part });
    const bufs: Buffer[] = [];
    for (let i = 1; i <= parts; i++) {
      const r = await get(tmp(i), { access: "private", useCache: false });
      if (!r || r.statusCode !== 200) return NextResponse.json({ error: `piece ${i} missing` }, { status: 400 });
      bufs.push(Buffer.from(await new Response(r.stream).arrayBuffer()));
    }
    const all = Buffer.concat(bufs);
    body = all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
    await Promise.all(Array.from({ length: parts }, (_, i) => del(tmp(i + 1)).catch(() => undefined)));
  }
  if (Buffer.from(body.slice(0, 4)).toString() !== "%PDF") return NextResponse.json({ error: "not a PDF" }, { status: 400 });
  const entry = await saveReportPdf(project, meta, body);
  return NextResponse.json({ ok: true, id: entry.id });
}
