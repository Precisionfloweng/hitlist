"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ParentRow } from "@/lib/unitsOffCore";
import { jobProgress, type Work } from "@/lib/completion";
import { byTypeOrder } from "@/lib/typeOrder";

/** Each unit's % for the preview: its parent, its type, and how far along it is (item weights already applied). */
export type PreviewUnit = { top: string; type: string; pct: number };

/**
 * Rules → Equipment on/off: one switch per parent unit (first part of its BuildingStart Full Path). OFF leaves the
 * unit and everything under it out of this job's checklist, % complete, AI Tools and emails; deficiencies stay.
 * Admins and techs can change it; one Save stores the changes and recalculates the job's % right away.
 */
export default function UnitsOffCard({ project, rows, initialOff, canEdit, units, work, fieldsPct }: {
  project: string; rows: ParentRow[]; initialOff: string[]; canEdit: boolean;
  units: PreviewUnit[]; work: Work; fieldsPct: number;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(() => new Set(initialOff));
  const [off, setOff] = useState(() => new Set(initialOff));
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const ql = q.trim().toLowerCase();
  const shown = rows.filter((r) => !ql || r.path.toLowerCase().includes(ql) || r.area.toLowerCase().includes(ql) || r.type.toLowerCase().includes(ql));
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; rows: ParentRow[] }>();
    for (const r of shown) {
      const g = m.get(r.type) ?? { key: r.typeKey, name: r.type, rows: [] };
      g.rows.push(r);
      m.set(r.type, g);
    }
    for (const g of m.values()) g.rows.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    return [...m.values()].sort(byTypeOrder);
  }, [shown]);

  const changes = [...new Set([...off, ...saved])].filter((p) => off.has(p) !== saved.has(p)).map((p) => ({ path: p, off: off.has(p) }));
  const dirty = changes.length > 0;
  const offRows = rows.filter((r) => off.has(r.path));
  const offItems = offRows.reduce((n, r) => n + 1 + r.under, 0);

  const pctWith = (o: Set<string>) => {
    const byType = new Map<string, number[]>();
    for (const u of units) if (!o.has(u.top)) byType.set(u.type, [...(byType.get(u.type) ?? []), u.pct]);
    return jobProgress([...byType.entries()].map(([key, pcts]) => ({ key, name: key, pcts })), work, fieldsPct).pct;
  };
  const now = useMemo(() => pctWith(saved), [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = useMemo(() => pctWith(off), [off]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (paths: string[], turnOff: boolean) => {
    const n = new Set(off);
    for (const p of paths) { if (turnOff) n.add(p); else n.delete(p); }
    setOff(n); setMsg(null);
  };
  const toggleGroup = (name: string) => { const s = new Set(open); if (s.has(name)) s.delete(name); else s.add(name); setOpen(s); };

  async function save() {
    setBusy(true); setMsg(null);
    const r = await fetch("/api/units-off", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ project, changes }) });
    const data = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setMsg({ text: data.error || "Save failed", ok: false }); return; }
    setSaved(new Set(off));
    setMsg({ text: `Saved. This job's % complete (active equipment only) is now ${data.complete_pct ?? next}%.`, ok: true });
    router.refresh();
  }

  if (!rows.length) return null;
  return (
    <div className="card tol-card uo">
      <div className="card-head">
        <b>Equipment on/off</b>
        <span className="muted" style={{ fontSize: 13 }}>Turn a parent unit OFF to leave it and everything under it (fans, coils,
          filters, sensors, VAVs and their grilles) out of this job&apos;s checklist, % complete, AI Tools and the Monday email. Handy when
          part of a job (like phase 1) is already done. Nothing changes in BuildingStart; turn it back ON anytime. Deficiencies still show.</span>
      </div>

      <div className="row uo-tools">
        <input type="search" placeholder="Find equipment (e.g. Level 2, AHU-1)" value={q} onChange={(e) => setQ(e.target.value)} />
        {canEdit && <button type="button" onClick={() => set(rows.filter((r) => r.done).map((r) => r.path), true)}>Turn off everything already 100% done</button>}
        <span style={{ flex: 1 }} />
        {canEdit && <><button type="button" onClick={() => set(shown.map((r) => r.path), false)}>All on</button>
          <button type="button" onClick={() => set(shown.map((r) => r.path), true)}>All off</button></>}
      </div>

      <div className={offRows.length ? "uo-banner" : "uo-banner uo-none"}>
        {offRows.length ? <><b>{offRows.length}</b> of {rows.length} parent units are OFF ({offItems} items in all, including what&apos;s under them).</>
          : <>All {rows.length} parent units are ON: everything on this job counts.</>}
      </div>

      <table className="uo-table">
        <thead><tr><th>Parent equipment</th><th>Area</th><th className="r">Items under it</th><th className="r">Done</th><th className="r">Counts</th></tr></thead>
        <tbody>
          {groups.map((g) => {
            const on = g.rows.filter((r) => !off.has(r.path)).length;
            const isOpen = open.has(g.name) || !!ql;
            return (
              <FragmentRows key={g.name}>
                <tr className="uo-grp">
                  <td colSpan={5}>
                    <button type="button" className="cw-arrow" aria-expanded={isOpen} onClick={() => toggleGroup(g.name)}>{isOpen ? "▾" : "▸"} <b>{g.name}</b></button>
                    <span className="muted"> · {on} of {g.rows.length} on</span>
                    <span className="uo-grp-switch">
                      <span className="muted uo-grp-label">All {g.name}</span>
                      <button type="button" role="switch" aria-checked={on === g.rows.length ? true : on === 0 ? false : "mixed"} disabled={!canEdit}
                        className={on === g.rows.length ? "uo-switch" : on === 0 ? "uo-switch off" : "uo-switch mixed"}
                        title={on ? `Turn all ${g.name} OFF` : `Turn all ${g.name} ON`} aria-label={`All ${g.name}`}
                        onClick={() => set(g.rows.map((r) => r.path), on > 0)}><span /></button>
                      <span className="uo-state">{on === g.rows.length ? "ON" : on === 0 ? "OFF" : "SOME"}</span>
                    </span>
                  </td>
                </tr>
                {isOpen && g.rows.map((r) => {
                  const isOff = off.has(r.path);
                  return (
                    <tr key={r.path} className={isOff ? "uo-off" : ""}>
                      <td>{r.path}</td>
                      <td>{r.area || "—"}</td>
                      <td className="r">{r.under ? `${r.under}${r.underText ? ` (${r.underText})` : ""}` : "0"}</td>
                      <td className="r"><span className={r.done ? "pill ok" : "pill gray"}>{Math.round(r.pct)}%</span></td>
                      <td className="r">
                        <button type="button" role="switch" aria-checked={!isOff} disabled={!canEdit} className={isOff ? "uo-switch off" : "uo-switch"}
                          aria-label={`${r.path} counts on this job`} onClick={() => set([r.path], !isOff)}><span /></button>
                        <span className="uo-state">{isOff ? "OFF" : "ON"}</span>
                      </td>
                    </tr>
                  );
                })}
              </FragmentRows>
            );
          })}
          {!groups.length && <tr><td colSpan={5} className="muted">No equipment matches “{q}”.</td></tr>}
        </tbody>
      </table>

      {canEdit && (
        <div className="row" style={{ marginTop: 12, flexWrap: "wrap", gap: 10 }}>
          <button className="primary" disabled={busy || !dirty} onClick={save}>{busy ? "Saving…" : dirty ? `Save ${changes.length} change${changes.length === 1 ? "" : "s"}` : "No changes"}</button>
          {dirty && <button disabled={busy} onClick={() => { setOff(new Set(saved)); setMsg(null); }}>Discard</button>}
          <span className="muted" style={{ fontSize: 13 }}>% complete (active equipment only): <b>{now}%</b>{dirty && next !== now && <> → <b>{next}%</b> with these changes</>}</span>
          {msg && <span className={msg.ok ? "pill ok" : "error"}>{msg.text}</span>}
        </div>
      )}
    </div>
  );
}

function FragmentRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
