// Customer responses and notes on deficiencies (Deficiency list tab). Client-safe: shared by the list, the notices and the API.

export const RESPONSES = [
  { key: "fixed", label: "Fixed – ready for retest", icon: "✓", tone: "fixed" },
  { key: "in_progress", label: "In progress", icon: "◔", tone: "prog" },
  { key: "scheduled", label: "Scheduled", icon: "⏱", tone: "sched" },
  { key: "need_info", label: "Need more info", icon: "?", tone: "info" },
  { key: "disagree", label: "Disagree", icon: "✗", tone: "disp" },
] as const;
export type ResponseKey = (typeof RESPONSES)[number]["key"];
export const responseOf = (key: string) => RESPONSES.find((r) => r.key === key);

/** One deficiency's key: its BuildingStart path (or unit name) and deficiency number. Stays the same across syncs. */
export const itemKey = (d: { path?: string; equipment?: string; number?: string; text?: string }) =>
  `${(d.path || d.equipment || "").trim()}#${String(d.number ?? "").trim() || (d.text ?? "").trim().slice(0, 40)}`;

export type Who = { email: string; name: string; company: string; role: string };
export type Note = { id: string; text: string; at: string; by: Who; edited?: string; deleted?: boolean };
/** A note's id: when it was posted and by whom (the Sheet has no ids; this pair is unique). */
export const noteId = (at: string, email: string) => `${at}|${email}`;
export type ItemActivity = { response?: { value: string; at: string; by: Who }; notes: Note[] };
export type ActivityRow = { item_key: string; kind: string; value: string; by_email: string; by_name: string;
  by_company: string; by_role: string; at: string };

/** Fold the activity rows (oldest first) into each item's latest response and its notes. */
export function foldActivity(rows: ActivityRow[]): Record<string, ItemActivity> {
  const out: Record<string, ItemActivity> = {};
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
    const it = (out[r.item_key] ??= { notes: [] });
    const by = { email: r.by_email, name: r.by_name, company: r.by_company, role: r.by_role };
    if (r.kind === "response") it.response = r.value ? { value: r.value, at: r.at, by } : undefined;
    else if (r.kind === "note" && r.value.trim()) it.notes.push({ id: noteId(r.at, r.by_email), text: r.value, at: r.at, by });
    else if (r.kind === "note_edit" || r.kind === "note_delete") {
      // value = {of: note id, text?}; only the note's own author counts
      let v: { of?: string; text?: string } = {};
      try { v = JSON.parse(r.value); } catch { continue; }
      const n = it.notes.find((x) => x.id === v.of && x.by.email === r.by_email);
      if (!n) continue;
      if (r.kind === "note_delete") n.deleted = true;
      else if (v.text?.trim()) { n.text = v.text; n.edited = r.at; }
    }
  }
  return out;
}

/** "Jon Smith with ABC Mechanical" (or just the name). */
export const whoText = (w: { name: string; company: string }) => (w.company ? `${w.name} with ${w.company}` : w.name);

/** Recent updates grouped by person, newest first: who, how many items, when. `fromCustomers`: only customers' changes
 *  (shown to PFE); otherwise only PFE's (shown to customers). */
export function recentUpdates(rows: ActivityRow[], fromCustomers: boolean, sinceIso: string) {
  const byPerson = new Map<string, { who: Who; items: Set<string>; at: string }>();
  for (const r of rows) {
    if (r.at < sinceIso || (r.by_role === "customer") !== fromCustomers) continue;
    const g = byPerson.get(r.by_email) ?? { who: { email: r.by_email, name: r.by_name, company: r.by_company, role: r.by_role }, items: new Set<string>(), at: r.at };
    g.items.add(r.item_key);
    if (r.at > g.at) g.at = r.at;
    byPerson.set(r.by_email, g);
  }
  return [...byPerson.values()].sort((a, b) => b.at.localeCompare(a.at)).map((g) => ({ who: g.who, items: g.items.size, at: g.at }));
}
