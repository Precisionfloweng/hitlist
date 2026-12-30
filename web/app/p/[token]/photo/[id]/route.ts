// Deficiency photos for the link page (no sign-in), only while the link is good.
import { readToken, punchLog, LINK_DAYS } from "@/lib/punchSend";
import { loadPhoto } from "@/lib/photos";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const t = readToken(token);
  if (!t || !/^[a-f0-9]{8,40}$/.test(id)) return new Response("Not found", { status: 404 });
  const email = (await punchLog(t.project)).find((e) => e.id === t.id);
  if (email && Date.now() - Date.parse(email.sentAt) > LINK_DAYS * 86400e3) return new Response("Expired", { status: 410 });
  const stream = await loadPhoto(t.project, id);
  if (!stream) return new Response("Not found", { status: 404 });
  return new Response(stream, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" } });
}
