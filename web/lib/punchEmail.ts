// Automatic deficiency emails: who sends them (the project's tech, from their own Outlook) and each project's setting.
import "server-only";
import { ensureHeader, readTab, updateRow } from "./sheets";
import { keyOf } from "./data";
import { loadConnection } from "./outlook";

export const PUNCH_MODES = [
  { key: "weekly", label: "Weekly (Mondays 7 AM, when there are new items)" },
  { key: "daily", label: "Daily (weekdays 7 AM, when there are new items)" },
  { key: "followups", label: "Follow-ups only" },
  { key: "off", label: "Off" },
] as const;
export type PunchMode = (typeof PUNCH_MODES)[number]["key"];

/** The project's tech as a Hitlist user (staff, active): matched by full name, first name or email, like the worker. */
export async function senderFor(tech: string): Promise<{ email: string; name: string } | null> {
  const key = (tech || "").trim().toLowerCase();
  if (!key) return null;
  const users = await readTab("Users");
  for (const u of users) {
    if ((u.role || "").toLowerCase() === "customer" || String(u.active).toLowerCase() === "no") continue;
    const name = (u.name || "").trim().toLowerCase();
    if (u.email.trim().toLowerCase() === key || name === key || name.split(" ")[0] === key) {
      return { email: u.email.trim().toLowerCase(), name: u.name || u.email };
    }
  }
  return null;
}

export type SenderStatus = { tech: string; user: { email: string; name: string } | null; connected: boolean; mailbox: string };
export async function senderStatus(tech: string): Promise<SenderStatus> {
  const user = await senderFor(tech);
  const conn = user ? await loadConnection(user.email) : null;
  return { tech, user, connected: !!conn, mailbox: conn?.mailbox ?? "" };
}

export async function setPunchMode(project: string, mode: PunchMode) {
  await ensureHeader("Projects");
  const p = (await readTab("Projects", true)).find((r) => keyOf(r) === project);
  if (!p) throw new Error("Project not found");
  await updateRow("Projects", p._row, { ...p, punch_emails: mode === "off" ? "" : mode });   // blank = Off (the default)
}
