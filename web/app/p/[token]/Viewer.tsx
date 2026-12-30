"use client";
import { useEffect, useState } from "react";
import DeficiencyList from "../../projects/[number]/deficiencies/DeficiencyList";
import type { Deficiency } from "@/lib/results";
import type { ActivityRow } from "@/lib/punchCore";
import type { PhotoManifest } from "@/lib/photosCore";

type R = { id: string; name: string; date: string };
type Who = { email?: string; name: string; company: string };

/** "Who's viewing?" (remembered on this device), then the live deficiency list they can answer, and the PDF. */
export default function Viewer({ token, project, people, tracked, items, activity, photos, report, newer, synced }: {
  token: string; project: string; people: { email: string; name: string; company: string }[]; tracked: boolean;
  items: Deficiency[]; activity: ActivityRow[]; photos: PhotoManifest | null; report: R | null; newer: R | null; synced: string;
}) {
  const cookie = `hitlist_who_${project.replace(/[^A-Za-z0-9]/g, "_")}`;
  const [who, setWho] = useState<Who | null>(null);
  const [other, setOther] = useState(false);
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  useEffect(() => {
    const saved = document.cookie.split("; ").find((c) => c.startsWith(cookie + "="))?.split("=").slice(1).join("=");
    if (saved) { try { choose(JSON.parse(decodeURIComponent(saved)), false); } catch { /* ignore */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function choose(w: Who, remember = true) {
    setWho(w);
    if (remember) document.cookie = `${cookie}=${encodeURIComponent(JSON.stringify(w))}; path=/p; max-age=${60 * 60 * 24 * 365}; samesite=lax; secure`;
    if (tracked) fetch(`/p/${token}/view`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: w.company ? `${w.name} (${w.company})` : w.name }) }).catch(() => undefined);
  }
  if (!who) {
    return (
      <div className="card" style={{ maxWidth: 560 }}>
        <p style={{ margin: "0 0 10px" }}><b>Who&apos;s viewing?</b> <span className="muted">(so your updates show your name)</span></p>
        <div style={{ display: "grid", gap: 8 }}>
          {people.map((p) => <button key={p.email} onClick={() => choose(p)} style={{ textAlign: "left" }}>{p.name}{p.company ? ` (${p.company})` : ""}</button>)}
          {!other ? <button className="linkish" onClick={() => setOther(true)} style={{ textAlign: "left" }}>Someone else</button> : (
            <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) choose({ name: name.trim(), company: company.trim() }); }} style={{ display: "grid", gap: 6 }}>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoFocus />
              <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company" />
              <button className="primary" disabled={!name.trim()}>Continue</button>
            </form>
          )}
        </div>
      </div>
    );
  }
  const me = { role: "customer", email: who.email || `guest:${who.name.toLowerCase()}`, canRespond: true, canNote: true };
  return (
    <div>
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap", margin: "0 0 6px" }}>
        {report && <a className="btn" href={`/p/${token}/pdf?r=${report.id}`} style={{ textDecoration: "none" }}>⬇ Download the deficiency list (PDF)</a>}
        <span className="muted" style={{ fontSize: 13 }}>
          Viewing as <b>{who.name}{who.company ? ` (${who.company})` : ""}</b> ·{" "}
          <button className="linkish" style={{ fontSize: 13, padding: 0 }} onClick={() => { document.cookie = `${cookie}=; path=/p; max-age=0`; setWho(null); }}>not you?</button>
        </span>
      </div>
      {newer && <p className="pill warn" style={{ display: "inline-block", margin: "4px 0" }}>There&apos;s a newer PDF ({newer.date}). <a href={`/p/${token}/pdf?r=${newer.id}`}>Download it</a></p>}
      {synced && <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>Open items as of {synced}.</p>}
      <DeficiencyList items={items} project={project} activity={activity} photos={photos} me={me}
        endpoint={`/p/${token}/punch`} photoSrc={(id) => `/p/${token}/photo/${id}`} extra={{ who }} />
    </div>
  );
}
