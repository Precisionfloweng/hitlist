// The project's deficiency report PDFs (the originals from Dropbox), kept privately so customers can download them
// from the Deficiencies tab and from deficiency emails. Blob reports/<key>/<id>.pdf + index.json (newest first).
import "server-only";
import { get, put } from "@vercel/blob";

export type ReportPdf = { id: string; name: string; date: string; saved_at: string };
const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");
const pdfPath = (key: string, id: string) => `reports/${safe(key)}/${id}.pdf`;
const indexPath = (key: string) => `reports/${safe(key)}/index.json`;

export async function reportIndex(key: string): Promise<ReportPdf[]> {
  try {
    const r = await get(indexPath(key), { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return [];
    return JSON.parse(await new Response(r.stream).text()) as ReportPdf[];
  } catch {
    return [];
  }
}
export async function latestReport(key: string): Promise<ReportPdf | null> {
  return (await reportIndex(key))[0] ?? null;
}

/** Keep a report PDF (id = start of Dropbox's content hash, so the same file is only stored once). */
export async function saveReportPdf(key: string, meta: { name: string; date: string; hash: string }, body: ArrayBuffer): Promise<ReportPdf> {
  const id = (meta.hash || String(Date.now())).replace(/[^a-f0-9]/gi, "").slice(0, 24) || String(Date.now());
  const index = await reportIndex(key);
  const entry: ReportPdf = { id, name: meta.name, date: meta.date, saved_at: new Date().toISOString() };
  if (!index.some((r) => r.id === id)) {
    await put(pdfPath(key, id), Buffer.from(body), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/pdf" });
  }
  const next = [entry, ...index.filter((r) => r.id !== id)].sort((a, b) => (b.date || b.saved_at).localeCompare(a.date || a.saved_at));
  await put(indexPath(key), JSON.stringify(next), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" });
  return entry;
}

export async function loadReportPdf(key: string, id: string) {
  const r = await get(pdfPath(key, id), { access: "private" });
  return r && r.statusCode === 200 ? r.stream : null;
}

/** Content-Disposition for a file name with spaces and any characters. */
export const attachment = (name: string) =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
