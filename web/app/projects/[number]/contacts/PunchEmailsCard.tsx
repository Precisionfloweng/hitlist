"use client";
import { useState } from "react";
import GettingStarted from "./GettingStarted";

type Status = { tech: string; user: { email: string; name: string } | null; connected: boolean; mailbox: string };

const MODES = [
  { key: "off", label: "Off (default): no automatic emails" },
  { key: "weekly", label: "Weekly: Mondays 7 AM, when there are new items" },
  { key: "daily", label: "Daily: next weekday 7 AM, when there are new items" },
  { key: "followups", label: "Follow-ups only" },
];

/** Top of the Contacts tab: how often the deficiency list goes out automatically, and who it comes from. */
export default function PunchEmailsCard({ project, mode: initial, sender, live, canEdit, isMe, recipients, due, toCount, previewed: wasPreviewed }: {
  project: string; mode: string; sender: Status; live: boolean; canEdit: boolean; isMe: boolean; recipients: number; due: string;
  toCount: number; previewed: boolean;
}) {
  const [mode, setMode] = useState(initial);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);
  const [previewed, setPreviewed] = useState(wasPreviewed);
  async function preview() {
    setBusy(true); setMsg(null);
    const r = await fetch("/api/punch-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project }) });
    const data = await r.json().catch(() => ({}));
    setBusy(false);
    setMsg(r.ok ? { text: `${data.message}. Check your inbox.`, ok: true } : { text: data.error || "Couldn't send the preview", ok: false });
    if (r.ok) setPreviewed(true);
  }
  async function save(v: string) {
    const old = mode;
    setMode(v); setMsg(null);
    const r = await fetch("/api/punch-emails", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project, mode: v }) });
    if (!r.ok) { setMode(old); setMsg({ text: (await r.json().catch(() => ({}))).error || "Couldn't save", ok: false }); return; }
    setMsg({ text: "Saved", ok: true });
  }
  const who = sender.user
    ? sender.connected
      ? <span><span className="pill ok">✓</span> {sender.user.name} ({sender.mailbox})</span>
      : <span><b>{sender.user.name}</b> <span className="error" style={{ fontSize: 13 }}>hasn&apos;t connected their Outlook yet</span>{isMe && <> · <a href="/account#email">Connect it now</a></>}</span>
    : <span className="error" style={{ fontSize: 13 }}>{sender.tech ? `No Hitlist user named "${sender.tech}" (the project's Tech)` : "This project has no Tech set"}, so nothing can be sent.</span>;
  return (
    <div className="card punch-emails">
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <b>Deficiency emails</b>
        <select value={mode} disabled={!canEdit} onChange={(e) => save(e.target.value)} aria-label="Automatic deficiency emails">
          {MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
        </select>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={() => setGuide(true)}>📘 Getting started</button>
        {canEdit && <button disabled={busy} onClick={preview}>{busy ? "Sending…" : "Send me a preview"}</button>}
      </div>
      {msg && <p className={msg.ok ? "pill ok" : "error"} style={{ margin: "8px 0 0" }}>{msg.text}</p>}
      {guide && <GettingStarted onClose={() => setGuide(false)} connected={sender.connected} senderName={sender.user?.name ?? sender.tech}
        isMe={isMe} recipients={recipients} mode={mode} />}
      {(() => {
        const left = [
          { done: sender.connected, label: "Connect Outlook" },
          { done: toCount > 0, label: "Add contacts" },
          { done: mode !== "off", label: "Turn on" },
          { done: previewed, label: "Send a preview" },
        ].filter((x) => !x.done);
        return left.length === 0 ? (
          <div className="gs-check gs-all"><span className="pill ok">✓ Set up</span> Ready for automatic deficiency emails.</div>
        ) : (
          <div className="gs-check gs-pills"><b className="gs-todo">To do:</b>{left.map((x) => <span key={x.label} className="gs-pill">☐ {x.label}</span>)}</div>
        );
      })()}
      <div className="muted" style={{ fontSize: 13, marginTop: 6, display: "grid", gap: 3 }}>
        <div>Next: {mode === "off" ? "nothing: automatic emails are off for this project. Pick Weekly or Daily above to turn them on." : due ? <b style={{ color: "#1f4e79" }}>{due}{live ? "" : " (would send: switched off)"}</b>
          : "nothing due. Sync after adding new deficiencies in BuildingStart and the next email lines up here."}</div>
        <div>From: {who}</div>
        <div>To: the {recipients} contact{recipients === 1 ? "" : "s"} below marked <b>on list</b> (each as To or Cc), with the deficiency list PDF attached.</div>
        {!live && <div><span className="pill gray">Not sending yet</span> Automatic deficiency emails are turned off company-wide until an admin turns them on (Admin → Settings).</div>}
      </div>
    </div>
  );
}
