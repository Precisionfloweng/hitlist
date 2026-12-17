"use client";
import { useEffect, useState } from "react";

type R = { id: string; name: string; date: string };

/** "Who's viewing?" (remembered on this device), then the download. */
export default function Viewer({ token, project, names, tracked, report, newer }: {
  token: string; project: string; names: string[]; tracked: boolean; report: R; newer: R | null;
}) {
  const cookie = `hitlist_viewer_${project.replace(/[^A-Za-z0-9]/g, "_")}`;
  const [who, setWho] = useState<string | null>(null);
  useEffect(() => {
    const saved = document.cookie.split("; ").find((c) => c.startsWith(cookie + "="))?.split("=")[1];
    if (saved !== undefined) choose(decodeURIComponent(saved), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function choose(name: string, remember = true) {
    setWho(name);
    if (remember) document.cookie = `${cookie}=${encodeURIComponent(name)}; path=/p; max-age=${60 * 60 * 24 * 365}; samesite=lax; secure`;
    if (tracked) fetch(`/p/${token}/view`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }).catch(() => undefined);
  }
  if (who === null && names.length) {
    return (
      <div>
        <p style={{ margin: "0 0 10px" }}><b>Who&apos;s viewing?</b> <span className="muted">(so the team knows the list reached you)</span></p>
        <div style={{ display: "grid", gap: 8 }}>
          {names.map((n) => <button key={n} onClick={() => choose(n)} style={{ textAlign: "left" }}>{n}</button>)}
          <button className="linkish" onClick={() => choose("")} style={{ textAlign: "left" }}>Someone else</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      {newer && (
        <p className="pill warn" style={{ display: "block", margin: "0 0 12px", padding: "8px 10px" }}>
          There&apos;s a newer deficiency list ({newer.date}).{" "}
          <a href={`/p/${token}/pdf?r=${newer.id}`}>Download the newest</a>
        </p>
      )}
      <p style={{ margin: "0 0 12px" }}>{report.name}{report.date ? <span className="muted"> · {report.date}</span> : null}</p>
      <a className="btn primary" href={`/p/${token}/pdf?r=${report.id}`} style={{ display: "inline-block", textDecoration: "none" }}>⬇ Download the deficiency list (PDF)</a>
      <p className="muted" style={{ margin: "16px 0 0", fontSize: 13 }}>
        Please reply to the deficiency list email with the status of each item. If you have a Hitlist sign-in, you can also{" "}
        <a href={`/projects/${encodeURIComponent(project)}/deficiencies`}>mark items on the deficiency list online</a>.
      </p>
    </div>
  );
}
