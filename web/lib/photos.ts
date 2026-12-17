// Punch item photos (from the newest deficiency report PDF in Dropbox), stored privately in Blob photos/<key>/.
import "server-only";
import { get, put } from "@vercel/blob";
import type { PhotoManifest } from "./photosCore";

const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");
export const photoPath = (key: string, id: string) => `photos/${safe(key)}/${id}.jpg`;
const manifestPath = (key: string) => `photos/${safe(key)}/manifest.json`;

export async function savePhoto(key: string, id: string, body: ArrayBuffer) {
  await put(photoPath(key, id), Buffer.from(body), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "image/jpeg" });
}
export async function savePhotoManifest(key: string, m: PhotoManifest) {
  await put(manifestPath(key), JSON.stringify(m), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" });
}
export async function loadPhotoManifest(key: string): Promise<PhotoManifest | null> {
  try {
    const r = await get(manifestPath(key), { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text()) as PhotoManifest;
  } catch {
    return null;
  }
}
export async function loadPhoto(key: string, id: string) {
  const r = await get(photoPath(key, id), { access: "private" });
  return r && r.statusCode === 200 ? r.stream : null;
}
