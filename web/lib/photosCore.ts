// Client-safe photo helpers.
export type Photo = { id: string; captured: string };
export type PhotoManifest = { report: { name: string; date: string; hash: string }; items: Record<string, Photo[]> };
/** '0026' and '26' are the same item. */
export const normNumber = (n: unknown) => { const s = String(n ?? "").trim(); return s.replace(/^0+/, "") || (s ? "0" : ""); };
export const photoUrl = (project: string, id: string) => `/api/photos/${encodeURIComponent(project)}/${id}`;
