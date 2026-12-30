"use client";
import { useMemo, useState } from "react";
import type { Deficiency } from "@/lib/results";
import { foldActivity, itemKey, RESPONSES, responseOf, whoText, type ActivityRow } from "@/lib/punchCore";
import { normNumber, photoUrl, type PhotoManifest } from "@/lib/photosCore";
import PhotoViewer, { type Viewing } from "./PhotoViewer";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * The deficiency list from BuildingStart, plus two Hitlist columns: the customer's Response (dropdown, saved as soon as it's
 * picked) and Notes (a thread customers and PFE both add to). Nothing here is written back to BuildingStart.
 */
export default function DeficiencyList({ items, project, activity: initial, me, photos, endpoint = "/api/punch", photoSrc, extra }: {
  items: Deficiency[]; project: string; activity: ActivityRow[]; photos: PhotoManifest | null;
  me: { role: string; email: string; canRespond: boolean; canNote: boolean };
  endpoint?: string;                       // where responses and notes are saved (the email link page uses its own)
  photoSrc?: (id: string) => string;       // photo addresses (the email link page uses its own)
  extra?: Record<string, unknown>;          // sent with every save (the email link page: who's responding)
}) {
  const [openOnly, setOpenOnly] = useState(false);
  const [priority, setPriority] = useState("");
  const [contact, setContact] = useState("");
  const [resp, setResp] = useState("");
  const [rows, setRows] = useState<ActivityRow[]>(initial);
  const [writing, setWriting] = useState<string>("");      // item key with its note box open
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState("");               // note id being edited
  const [editText, setEditText] = useState("");
  const [err, setErr] = useState("");
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const photosOf = (d: Deficiency) => photos?.items[normNumber(d.number)] ?? [];
  const act = useMemo(() => foldActivity(rows), [rows]);
  const priorities = [...new Set(items.map((d) => d.priority))].sort();
  const contacts = [...new Set(items.map((d) => d.contact))].sort();
  const shown = useMemo(() => items.filter((d) => (!openOnly || d.open) && (!priority || d.priority === priority) &&
    (!contact || d.contact === contact) &&
    (!resp || (resp === "none" ? !act[itemKey(d)]?.response : act[itemKey(d)]?.response?.value === resp))),
    [items, openOnly, priority, contact, resp, act]);

  async function save(key: string, kind: "response" | "note" | "note_edit" | "note_delete", value: string, of?: string) {
    setBusy(key + kind); setErr("");
    const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ project, key, kind, value, of, ...extra }) });
    const data = await r.json().catch(() => ({}));
    setBusy("");
    if (!r.ok) { setErr(data.error || "Couldn't save"); return false; }
    setRows((rs) => [...rs, data.row as ActivityRow]);
    return true;
  }

  return (
    <div style={{ marginTop: 16 }}>
      <div className="row" style={{ marginBottom: 6 }}>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Open only</label>
        <select value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">All priorities</option>{priorities.map((p) => <option key={p}>{p}</option>)}</select>
        <select value={contact} onChange={(e) => setContact(e.target.value)}><option value="">All contacts</option>{contacts.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={resp} onChange={(e) => setResp(e.target.value)} aria-label="Filter by response">
          <option value="">All responses</option><option value="none">No response yet</option>
          {RESPONSES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <span className="muted">{shown.length} of {items.length}</span>
        <span style={{ flex: 1 }} />
        {me.canRespond && <span className="muted" style={{ fontSize: 12 }}>Your response saves as soon as you pick it · PFE sees it right away</span>}
        {err && <span className="error">{err}</span>}
      </div>
      {me.role === "customer" && <p className="muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
        The <span className="pr-tag">Response</span> and <span className="pr-tag">Notes</span> columns are yours to fill in. Everything else
        comes from PFE&apos;s deficiency list in BuildingStart.</p>}
      {photos && Object.keys(photos.items).length > 0 && <p className="muted" style={{ fontSize: 12, margin: "0 0 6px" }}>
        📷 Photos from the latest deficiency report in Dropbox: {photos.report.name}. Tap a photo to see it full size.</p>}
      {viewing && <PhotoViewer v={viewing} onClose={() => setViewing(null)} />}
      <div className="scroll">
        <table className="pr-table">
          <thead><tr><th>No.</th><th>Equipment</th><th>Deficiency</th><th>Priority</th><th>Status</th><th>Role</th><th>Contact</th><th>Due</th>
            <th className="pr-col">Response</th><th className="pr-col pr-notes">Notes</th></tr></thead>
          <tbody>
            {shown.map((d, i) => {
              const key = itemKey(d);
              const a = act[key];
              const r = a?.response ? responseOf(a.response.value) : undefined;
              return (
                <tr key={key + i}>
                  <td>{d.number}</td><td title={d.path}>{d.equipment}<div className="muted" style={{ fontSize: 12 }}>{d.item_type}</div></td>
                  <td style={{ maxWidth: 380 }}>{d.text}
                    {photosOf(d).length > 0 && (
                      <div className="pr-thumbs">
                        {photosOf(d).map((ph, k) => (
                          <button key={ph.id} type="button" className="pr-thumb" aria-label={`Photo ${k + 1} for item ${d.number}`}
                            onClick={() => setViewing({ title: `Item ${d.number} · ${d.equipment}`, text: d.text, index: k,
                              photos: photosOf(d).map((x) => ({ src: (photoSrc ? photoSrc(x.id) : photoUrl(project, x.id)), captured: x.captured })) })}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={(photoSrc ? photoSrc(ph.id) : photoUrl(project, ph.id))} alt="" loading="lazy" />
                          </button>
                        ))}
                      </div>
                    )}
                  </td>
                  <td><span className={`pill ${d.priority === "High" ? "bad" : d.priority === "Medium" ? "warn" : "gray"}`}>{d.priority}</span></td>
                  <td>{d.status}</td><td>{d.role}</td><td>{d.contact}</td><td>{d.date_due}</td>
                  <td className="pr-col">
                    {me.canRespond ? (
                      <select className={`pr-resp ${r ? "pr-" + r.tone : ""}`} value={a?.response?.value ?? ""} disabled={busy === key + "response"}
                        aria-label={`Response for item ${d.number}`} onChange={(e) => save(key, "response", e.target.value)}>
                        <option value="">— Choose a response —</option>
                        {RESPONSES.map((x) => <option key={x.key} value={x.key}>{x.icon} {x.label}</option>)}
                      </select>
                    ) : r ? <span className={`pr-badge pr-${r.tone}`}>{r.icon} {r.label}</span> : <span className="muted">—</span>}
                    {a?.response && <div className="muted pr-by">{whoText(a.response.by)} · {when(a.response.at)}</div>}
                  </td>
                  <td className="pr-col pr-notes">
                    {a?.notes.map((n) => n.deleted ? (
                      <div key={n.id} className="muted pr-removed">Note removed · {whoText(n.by)}</div>
                    ) : editing === n.id ? (
                      <div key={n.id} style={{ marginBottom: 4 }}>
                        <textarea rows={3} autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} style={{ width: "100%" }} />
                        <div className="row" style={{ gap: 6, marginTop: 4 }}>
                          <button className="primary" disabled={!editText.trim() || editText === n.text || busy === key + "note_edit"}
                            onClick={async () => { if (await save(key, "note_edit", editText, n.id)) setEditing(""); }}>
                            {busy === key + "note_edit" ? "Saving…" : "Save"}</button>
                          <button onClick={() => setEditing("")}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <div key={n.id} className={n.by.role === "customer" ? "pr-note" : "pr-note pr-pfe"}>{n.text}
                        <div className="muted pr-by">{whoText(n.by)} · {when(n.at)}{n.edited && <> · <i title={`Edited ${when(n.edited)}`}>(edited)</i></>}</div>
                        {n.by.email === me.email && me.canNote && (
                          <div className="pr-own">
                            <button type="button" className="linkish" onClick={() => { setEditing(n.id); setEditText(n.text); }}>Edit</button>
                            <button type="button" className="linkish" disabled={busy === key + "note_delete"}
                              onClick={() => { if (confirm("Delete this note?")) save(key, "note_delete", "", n.id); }}>Delete</button>
                          </div>
                        )}
                      </div>
                    ))}
                    {me.canNote && (writing === key ? (
                      <div>
                        <textarea rows={2} autoFocus value={draft} placeholder={me.role === "customer" ? "Add a note for PFE…" : "Reply to the customer…"}
                          onChange={(e) => setDraft(e.target.value)} style={{ width: "100%" }} />
                        <div className="row" style={{ gap: 6, marginTop: 4 }}>
                          <button className="primary" disabled={!draft.trim() || busy === key + "note"}
                            onClick={async () => { if (await save(key, "note", draft)) { setDraft(""); setWriting(""); } }}>
                            {busy === key + "note" ? "Saving…" : "Save note"}</button>
                          <button onClick={() => { setWriting(""); setDraft(""); }}>Cancel</button>
                        </div>
                      </div>
                    ) : <button type="button" className="linkish pr-add" onClick={() => { setWriting(key); setDraft(""); }}>
                      + {me.role === "customer" ? "Add note" : a?.notes.length ? "Reply" : "Add note"}</button>)}
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={10} className="muted">No deficiencies match.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
