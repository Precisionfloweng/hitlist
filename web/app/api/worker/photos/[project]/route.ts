// The server sends punch item photos here: one JPEG per call (?id=...), then the manifest (JSON) last.
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { savePhoto, savePhotoManifest } from "@/lib/photos";
import type { PhotoManifest } from "@/lib/photosCore";

function authorized(req: Request) {
  const expected = process.env.WORKER_SECRET || "";
  const got = req.headers.get("x-worker-secret") || "";
  return expected.length >= 16 && got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export async function POST(req: Request, { params }: { params: Promise<{ project: string }> }) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const project = decodeURIComponent((await params).project);
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (!/^[a-f0-9]{8,40}$/.test(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    const body = await req.arrayBuffer();
    if (body.byteLength < 100 || body.byteLength > 4_000_000) return NextResponse.json({ error: "bad photo" }, { status: 400 });
    await savePhoto(project, id, body);
    return NextResponse.json({ ok: true });
  }
  const m = (await req.json().catch(() => null)) as PhotoManifest | null;
  if (!m?.items || typeof m.items !== "object") return NextResponse.json({ error: "bad manifest" }, { status: 400 });
  await savePhotoManifest(project, m);
  return NextResponse.json({ ok: true, items: Object.keys(m.items).length });
}
