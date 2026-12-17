// A deficiency photo, for people who can see the project (customers included).
import { canSee, currentUser } from "@/lib/auth";
import { loadPhoto } from "@/lib/photos";

export async function GET(_req: Request, { params }: { params: Promise<{ project: string; id: string }> }) {
  const user = await currentUser();
  const { project: raw, id } = await params;
  const project = decodeURIComponent(raw);
  if (!user || !canSee(user, project)) return new Response("Not found", { status: 404 });
  if (!/^[a-f0-9]{8,40}$/.test(id)) return new Response("Not found", { status: 404 });
  const stream = await loadPhoto(project, id);
  if (!stream) return new Response("Not found", { status: 404 });
  return new Response(stream, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
}
