// Saving and loading which parent units are OFF on a project (Sheet tab UnitsOff, one row per OFF parent).
import "server-only";
import { appendRows, deleteRows, ensureTab, readTab } from "./sheets";
import type { User } from "./auth";

/** OFF parents for one project. A missing tab (nothing turned off yet anywhere) = none. */
export async function loadUnitsOff(project: string, fresh: boolean | number = false): Promise<Set<string>> {
  try {
    const rows = await readTab("UnitsOff", fresh);
    return new Set(rows.filter((r) => r.project_number === project && r.path.trim()).map((r) => r.path.trim()));
  } catch {
    return new Set();
  }
}

/** Turn parents ON or OFF. Returns how many changed. */
export async function saveUnitsOff(project: string, changes: { path: string; off: boolean }[], by: User): Promise<number> {
  await ensureTab("UnitsOff");
  const rows = (await readTab("UnitsOff", true)).filter((r) => r.project_number === project);
  const have = new Map(rows.map((r) => [r.path.trim(), r._row]));
  const at = new Date().toISOString().replace(/\.\d+Z$/, "+00:00");
  const add: Record<string, string>[] = [];
  const remove: number[] = [];
  for (const c of changes) {
    const path = String(c.path ?? "").trim();
    if (!path || path.length > 200) continue;
    if (c.off && !have.has(path)) { add.push({ project_number: project, path, off_by: by.email, off_at: at }); have.set(path, -1); }
    if (!c.off && (have.get(path) ?? -1) > 0) { remove.push(have.get(path)!); have.delete(path); }
  }
  if (remove.length) await deleteRows("UnitsOff", remove);
  if (add.length) await appendRows("UnitsOff", add);
  return add.length + remove.length;
}
