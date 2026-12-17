// Saving and loading deficiency responses and notes (Sheet tab PunchActivity, one row per change).
import "server-only";
import { appendRows, ensureTab, readTab } from "./sheets";
import type { User } from "./auth";
import type { ActivityRow } from "./punchCore";

export async function loadPunchActivity(project: string, fresh: boolean | number = false): Promise<ActivityRow[]> {
  try {
    return (await readTab("PunchActivity", fresh)).filter((r) => r.project_number === project) as unknown as ActivityRow[];
  } catch {
    return [];     // tab not created yet: nothing entered anywhere
  }
}

export async function addPunchActivity(project: string, itemKey: string, kind: "response" | "note" | "note_edit" | "note_delete", value: string, by: User) {
  await ensureTab("PunchActivity");
  const at = new Date().toISOString().replace(/\.\d+Z$/, "+00:00");
  const row = { project_number: project, item_key: itemKey, kind, value, by_email: by.email, by_name: by.name,
    by_company: by.role === "customer" ? by.company : "Precision Flow Engineering", by_role: by.role, at };
  await appendRows("PunchActivity", [row]);
  return row;
}
