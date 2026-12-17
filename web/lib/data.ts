import "server-only";
import { appendRows, deleteRow, deleteRows, ensureHeader, readTab, readTabs, updateRow, type Rec } from "./sheets";
import { deleteResults } from "./results";
import { deleteProjectDocs } from "./docs";
import { deleteValues } from "./bsvalues";
import { deleteWording } from "./wording";
import type { User } from "./auth";

export type Project = {
  id: string;          // key used in links and storage: usually the number; "99-083-2" for a second site on 99-083
  sharedWith: string[];// names of other projects with the same number
  number: string; name: string; tech: string; date: string; address: string; status: string;
  lastSync: string; lastSyncStatus: string; daysSinceSync: number | null;
  fieldsPct: number | null; completePct: number | null; unitsPct: number | null; units: number | null;
  openDeficiencies: number | null; openHigh: number | null; gapFlags: number | null;
  punchItems: number | null;   // all deficiencies, open and closed
  queue: "queued" | "running" | null; job: SyncJob | null; row: number;
  dropboxPath: string; docsUpdated: string; docsStatus: string;
  punchSent: string; punchFile: string;   // newest file in the Dropbox Deficiency Reports folder
  valuesUpdated: string; valuesStatus: string;   // BuildingStart values sent for Search the Documents
  punchEmails: "weekly" | "daily" | "followups" | "off";   // automatic deficiency emails (blank = weekly)
  punchDue: string;    // the next automatic deficiency email, worked out by the server after each sync ("" = none)
};

/** The latest refresh request for a project, as the Refresh button shows it. */
export type SyncJob = {
  id: string; status: "queued" | "running" | "done" | "failed"; step: string;
  requestedBy: string; requestedAt: string; startedAt: string; finishedAt: string;
  ahead: number;             // syncs that will run before this one (queued jobs only)
  lastMinutes: number | null; // how long this project's previous successful sync took
};

/** A project's key. Blank project_id = the project number (two sites can share a number). */
export const keyOf = (p: Rec) => (p.project_id || "").trim() || p.project_number;

const STALE_RUNNING_MS = 90 * 60_000;   // a "running" job this old means the worker was stopped mid-sync

function isActive(q: Rec, now = Date.now()) {
  if (q.status === "queued") return true;
  return q.status === "running" && now - Date.parse(q.started_at || q.requested_at) < STALE_RUNNING_MS;
}

/** Sync jobs only: document updates ("docs") have their own status on AI Tools. */
const isSync = (q: Rec) => !q.kind;

export function jobFor(number: string, queue: Rec[], kind: "" | "docs" | "report" = ""): SyncJob | null {
  const mine = queue.filter((q) => q.project_number === number && (kind ? q.kind === kind : isSync(q)))
    .sort((a, b) => a.requested_at.localeCompare(b.requested_at));
  const last = mine[mine.length - 1];
  if (!last) return null;
  // The server runs syncs and document updates one at a time, so count both as "ahead".
  const queued = queue.filter((q) => q.status === "queued").sort((a, b) => a.requested_at.localeCompare(b.requested_at));
  const running = queue.some((q) => q.status === "running" && isActive(q));
  const ahead = last.status === "queued" ? queued.findIndex((q) => q.id === last.id) + (running ? 1 : 0) : 0;
  const prev = [...mine].reverse().find((q) => q.status === "done" && q.started_at && q.finished_at && q.id !== last.id);
  const lastMinutes = prev ? Math.max(1, Math.round((Date.parse(prev.finished_at) - Date.parse(prev.started_at)) / 60_000)) : null;
  let status = last.status as SyncJob["status"];
  let step = last.message;
  if (status === "running" && !isActive(last)) {
    status = "failed";
    step = "The server stopped partway through this sync. Press Sync to try again.";
  }
  return { id: last.id, status, step, requestedBy: last.requested_by, requestedAt: last.requested_at,
    startedAt: last.started_at, finishedAt: last.finished_at, ahead, lastMinutes };
}

/** Always reads the Queue tab fresh (no cache), for the live status on the Refresh button. */
export async function syncStatus(number: string): Promise<SyncJob | null> {
  return jobFor(number, await readTab("Queue", 3_000));   // a few seconds old is fine: several Sync buttons poll at once
}

const num = (v: string) => (v === "" || v === undefined ? null : Number(v));

/** Calendar date (YYYY-MM-DD) in PFE's time zone. The website runs in UTC, so this can't use the server's clock. */
const localDay = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(t);

/** Calendar days since a sync, in Central time: a sync last night is 1 ("Yesterday"), not "Today". */
export function daysSince(iso: string): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const days = (Date.parse(localDay(Date.now())) - Date.parse(localDay(t))) / 86_400_000;
  return Math.max(0, Math.round(days));
}

/** Total deficiencies per project, from the "status" counts the worker saves. */
function punchTotals(defs: Rec[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of defs) if (d.group === "status") out.set(d.project_number, (out.get(d.project_number) ?? 0) + (Number(d.count) || 0));
  return out;
}

function toProject(p: Rec, queue: Rec[], punch?: Map<string, number>, all: Rec[] = []): Project {
  const key = keyOf(p);
  const pending = queue.filter((q) => q.project_number === key && isSync(q) && isActive(q));
  return {
    id: key,
    sharedWith: all.filter((o) => o.project_number === p.project_number && keyOf(o) !== key).map((o) => o.name),
    number: p.project_number, name: p.name, tech: p.tech, date: p.date, address: p.address,
    status: p.status || "active", lastSync: p.last_sync, lastSyncStatus: p.last_sync_status,
    daysSinceSync: daysSince(p.last_sync), fieldsPct: num(p.fields_pct), completePct: num(p.complete_pct) ?? num(p.fields_pct), unitsPct: num(p.units_pct),
    units: num(p.units), openDeficiencies: num(p.open_deficiencies), openHigh: num(p.open_high),
    gapFlags: num(p.gap_flags),
    punchItems: p.last_sync ? (punch?.get(key) ?? 0) : null,
    queue: pending.some((q) => q.status === "running") ? "running" : pending.length ? "queued" : null,
    job: jobFor(key, queue),
    row: p._row,
    dropboxPath: p.dropbox_path || "", docsUpdated: p.docs_updated || "", docsStatus: p.docs_status || "",
    punchSent: p.punch_sent || "", punchFile: p.punch_file || "",
    valuesUpdated: p.values_updated || "", valuesStatus: p.values_status || "",
    punchEmails: (["daily", "followups", "off"].includes(p.punch_emails) ? p.punch_emails : "weekly") as Project["punchEmails"],
    punchDue: p.punch_due || "",
  };
}

export async function listProjects(fresh = false): Promise<Project[]> {
  const { Projects, Queue, Deficiencies } = await readTabs(["Projects", "Queue", "Deficiencies"], fresh);
  const punch = punchTotals(Deficiencies);
  return Projects.filter((p) => p.status !== "deleted").map((p) => toProject(p, Queue, punch, Projects));
}

export async function getProject(key: string) {
  const { Projects, Queue, Dashboard, Deficiencies, History } =
    await readTabs(["Projects", "Queue", "Dashboard", "Deficiencies", "History"]);
  const p = Projects.find((x) => keyOf(x) === key);
  if (!p) return null;
  const mine = <T extends Rec>(rows: T[]) => rows.filter((r) => r.project_number === key);
  return {
    project: toProject(p, Queue, punchTotals(Deficiencies), Projects),
    dashboard: mine(Dashboard),
    deficiencies: mine(Deficiencies),
    history: mine(History).sort((a, b) => a.synced_at.localeCompare(b.synced_at)),
  };
}

/** Is this the user's project? Matches the Tech column against the user's full or first name. */
export function isMine(p: Project, u: User): boolean {
  const tech = (p.tech || "").trim().toLowerCase();
  if (!tech) return false;
  const full = u.name.trim().toLowerCase();
  return tech === full || tech === full.split(" ")[0] || tech === u.email;
}

export async function requestRefresh(number: string, by: User): Promise<"queued" | "already" | "missing"> {
  // `number` is the project's key; the Queue's project_number column holds that key.
  const { Projects, Queue } = await readTabs(["Projects", "Queue"], true);
  if (!Projects.some((p) => keyOf(p) === number)) return "missing";
  if (Queue.some((q) => q.project_number === number && isSync(q) && isActive(q))) {
    return "already";
  }
  const now = new Date();
  const id = now.toISOString().replace(/\D/g, "").slice(0, 17) + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
  await appendRows("Queue", [{ id, project_number: number, requested_by: by.email,
    requested_at: now.toISOString().replace(/\.\d+Z$/, "+00:00"), status: "queued" }]);
  return "queued";
}

// ---- admin: project list ------------------------------------------------------------
export type ProjectInput = { number: string; name: string; tech: string; date: string; address: string; status: string };

/** Thrown when a project number is already on the list and the admin hasn't confirmed it's a second site. */
export class SharedNumberError extends Error {
  constructor(public number: string, public names: string[]) {
    super(`${number} is already on the list: ${names.join("; ")}. Is this a second site on the same contract?`);
  }
}

/** Add or edit a project. `originalKey` is the key of the row being edited. Returns the project's key.
 *  A number already in use is only allowed when the admin confirms it's another site on the same contract
 *  (`secondSite`) and the name differs; the new project then gets its own key, e.g. "99-083-2". */
export async function saveProject(input: ProjectInput, originalKey?: string, secondSite = false): Promise<string> {
  await ensureHeader("Projects");
  const rows = await readTab("Projects", true);
  const existing = originalKey ? rows.find((r) => keyOf(r) === originalKey) : undefined;
  const others = rows.filter((r) => r !== existing && r.status !== "deleted");
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");     // capitals, spaces, punctuation ignored
  const sameNumber = (r: Rec) => norm(r.project_number) === norm(input.number);
  const dup = others.find((r) => sameNumber(r) && norm(r.name) === norm(input.name));
  if (dup) throw new Error(`${dup.project_number} ${dup.name} is already on the list.`);
  const numberIsNew = !existing || norm(existing.project_number) !== norm(input.number);
  const sharing = others.filter(sameNumber);
  if (numberIsNew && sharing.length && !secondSite) throw new SharedNumberError(input.number, sharing.map((r) => r.name));
  let projectId = existing?.project_id || "";
  if (existing && !projectId && existing.project_number !== input.number) {
    projectId = existing.project_number;   // number changed: keep the old key so its data stays attached
  }
  if (!existing) {
    const taken = new Set(rows.map(keyOf));
    let key = input.number, n = 2;
    while (taken.has(key)) key = `${input.number}-${n++}`;
    projectId = key === input.number ? "" : key;
  }
  const rec = {
    ...(existing ?? {}), project_number: input.number, name: input.name, tech: input.tech,
    date: input.date || new Date().toISOString().slice(0, 10), address: input.address,
    status: input.status || "active", project_id: projectId,
  };
  if (existing) await updateRow("Projects", existing._row, rec);
  else await appendRows("Projects", [rec]);
  return projectId || input.number;
}

/** Delete a project and everything kept for it: results file, dashboard, deficiency, history, project rules,
 *  tolerances, contacts and queue rows, its Dropbox document text and question history, and its AI Review
 *  suggestions. (The server clears its own local copies within the hour.) Archiving hides a project but keeps it. */
export async function removeProject(number: string) {
  const rows = await readTab("Projects", true);
  const p = rows.find((r) => keyOf(r) === number);
  if (!p) return;
  const tabs = ["Dashboard", "Deficiencies", "History", "ProjectRules", "Tolerances", "Contacts", "Queue"] as const;
  for (const tab of tabs) {
    let recs: Rec[] = [];
    try { recs = await readTab(tab, true); } catch { continue; }   // e.g. ProjectRules not created yet
    await deleteRows(tab, recs.filter((r) => r.project_number === number).map((r) => r._row));
  }
  await deleteResults(number);
  await Promise.all([deleteProjectDocs(number), deleteWording(number), deleteValues(number)]);
  await deleteRow("Projects", p._row);
}

// ---- admin: users ------------------------------------------------------------------
export type UserRow = { email: string; name: string; role: string; active: boolean; added: string; projects: string[];
  lastSeen: string; company: string };

export async function listUsers(): Promise<UserRow[]> {
  const rows = await readTab("Users", true);
  return rows.map((u) => ({
    email: u.email.trim().toLowerCase(), name: u.name, role: u.role || "tech",
    active: !["no", "false", "0"].includes((u.active || "").toLowerCase()), added: u.added,
    projects: (u.projects || "").split("|").map((x) => x.trim()).filter(Boolean),
    lastSeen: (u.last_seen || "").slice(0, 10), company: (u.company || "").trim(),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveUser(input: { email: string; name: string; role: string; active: boolean; projects?: string[]; company?: string },
                               originalEmail?: string) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address");
  if (!input.name.trim()) throw new Error("Name is required");
  if (!["owner", "admin", "tech", "viewer", "customer"].includes(input.role)) {
    throw new Error("Role must be owner, admin, tech, viewer or customer");
  }
  const projects = input.role === "customer" ? [...new Set((input.projects ?? []).map((x) => x.trim()).filter(Boolean))] : [];
  if (input.role === "customer" && projects.length === 0) throw new Error("Pick at least one project for a customer");
  await ensureHeader("Users");
  const rows = await readTab("Users", true);
  const orig = (originalEmail ?? "").trim().toLowerCase();
  if (rows.some((r) => r.email.trim().toLowerCase() === email && r.email.trim().toLowerCase() !== orig)) {
    throw new Error(`${email} is already on the list`);
  }
  const existing = orig ? rows.find((r) => r.email.trim().toLowerCase() === orig) : undefined;
  const rec = { email, name: input.name.trim(), role: input.role, active: input.active ? "yes" : "no",
    added: existing?.added || new Date().toISOString().slice(0, 10),
    password_hash: existing?.password_hash || "",   // keep their password when an admin edits the row
    projects: projects.join(" | "), last_seen: existing?.last_seen || "",
    company: String(input.company ?? existing?.company ?? "").trim().slice(0, 80) };
  if (existing) await updateRow("Users", existing._row, rec);
  else await appendRows("Users", [rec]);
}

export async function removeUser(email: string) {
  const rows = await readTab("Users", true);
  const u = rows.find((r) => r.email.trim().toLowerCase() === email.trim().toLowerCase());
  if (u) await deleteRow("Users", u._row);
}

// ---- project documents (Dropbox) -------------------------------------------------------
/** The latest document update for a project (queued, running with its step, done or failed). */
export async function docsJob(number: string): Promise<SyncJob | null> {
  return jobFor(number, await readTab("Queue", true), "docs");
}

/** Ask the server to read the project's Dropbox documents (only changed files are read). */
export async function requestDocs(number: string, by: User): Promise<"queued" | "already" | "missing"> {
  const { Projects, Queue } = await readTabs(["Projects", "Queue"], true);
  if (!Projects.some((p) => keyOf(p) === number)) return "missing";
  if (Queue.some((q) => q.project_number === number && q.kind === "docs" && isActive(q))) return "already";
  await ensureHeader("Queue");
  const now = new Date();
  const id = now.toISOString().replace(/\D/g, "").slice(0, 17) + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
  await appendRows("Queue", [{ id, project_number: number, requested_by: by.email,
    requested_at: now.toISOString().replace(/\.\d+Z$/, "+00:00"), status: "queued", kind: "docs" }]);
  return "queued";
}

export async function reportJob(number: string): Promise<SyncJob | null> {
  return jobFor(number, await readTab("Queue", 3_000), "report");
}

/** Ask the server to sync the project, have BuildingStart build the deficiency report, and save it to Dropbox. */
export async function requestReport(number: string, by: User): Promise<"queued" | "already" | "missing"> {
  const { Projects, Queue } = await readTabs(["Projects", "Queue"], true);
  if (!Projects.some((p) => keyOf(p) === number)) return "missing";
  if (Queue.some((q) => q.project_number === number && q.kind === "report" && isActive(q))) return "already";
  await ensureHeader("Queue");
  const now = new Date();
  const id = now.toISOString().replace(/\D/g, "").slice(0, 17) + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
  await appendRows("Queue", [{ id, project_number: number, requested_by: by.email,
    requested_at: now.toISOString().replace(/\.\d+Z$/, "+00:00"), status: "queued", kind: "report" }]);
  return "queued";
}

/** Point the project at a different Dropbox folder (pasted path or link); the server resolves it next update. */
export async function setDocsFolder(number: string, path: string): Promise<void> {
  await ensureHeader("Projects");
  const p = (await readTab("Projects", true)).find((r) => keyOf(r) === number);
  if (!p) throw new Error("Project not found");
  await updateRow("Projects", p._row, { ...p, dropbox_path: path.trim(), dropbox_id: "", docs_status: "" });
}
