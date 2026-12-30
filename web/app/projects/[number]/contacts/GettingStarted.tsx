"use client";
import { useEffect } from "react";

type Props = { onClose: () => void; connected: boolean; senderName: string; isMe: boolean; recipients: number; mode: string };

const Step = ({ n, done, title, children }: { n: number; done: boolean | null; title: string; children: React.ReactNode }) => (
  <li className="gs-step">
    <span className={done ? "gs-n gs-done" : "gs-n"}>{done ? "✓" : n}</span>
    <div><b>{title}</b><div className="gs-text">{children}</div></div>
  </li>
);

/** "Getting started" with automatic deficiency emails: the setup steps, ticked off where this project already is. */
export default function GettingStarted({ onClose, connected, senderName, isMe, recipients, mode }: Props) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="gs-back" onClick={onClose}>
      <div className="gs-box" role="dialog" aria-modal="true" aria-label="Getting started with deficiency emails" onClick={(e) => e.stopPropagation()}>
        <div className="gs-head"><b>Getting started: automatic deficiency emails</b><button type="button" className="linkish" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="muted" style={{ margin: "0 0 12px" }}>Hitlist can email this project&apos;s deficiency list to the customer for you, from your own Outlook. Set it up once:</p>
        <ol className="gs-steps">
          <Step n={1} done={connected} title="Connect your Outlook">
            {connected ? <>{senderName}&apos;s Outlook is connected, so the emails come from their address and replies go back to them. </> : null}
            The project&apos;s tech does this once{isMe || !senderName ? "" : ` (${senderName}, on their own sign-in)`}: open <a href="/account#email">My account</a> in the top menu,
            click <b>Connect my Outlook</b>, sign in with your work email, and click <b>Accept</b>. Microsoft&apos;s screen says &quot;This application is not
            published by Microsoft&quot;; that&apos;s normal. Back in Hitlist, <b>Send me a test email</b> checks it worked.
          </Step>
          <Step n={2} done={recipients > 0} title="Add the contacts">
            {recipients > 0 ? `${recipients} contact${recipients === 1 ? " is" : "s are"} marked on list.` : "None yet."} In the list below, tick <b>On list</b> for each person who gets the deficiency list and pick <b>To</b> or <b>Cc</b>.
          </Step>
          <Step n={3} done={mode !== "off"} title="Turn this project on">
            Pick <b>Weekly</b> (Mondays 7 AM) or <b>Daily</b> (the next weekday 7 AM) in the Deficiency emails box. Projects start <b>Off</b>.
          </Step>
          <Step n={4} done={null} title="Check it with a preview">
            <b>Send me a preview</b> emails you exactly what the contacts would get. Only you get it.
          </Step>
          <Step n={5} done={null} title="Keep syncing">
            After you add deficiencies in BuildingStart, press <b>Sync</b>. Hitlist compares the open items to the last email and the box shows what&apos;s next, e.g. <i>Deficiency email due Mon, 7 AM (3 new items)</i>. That morning it makes a fresh PDF, saves it to Dropbox and sends it with the list attached.
          </Step>
        </ol>
        <div className="gs-how">
          <b>The live deficiency list</b>
          <p style={{ margin: "6px 0 0" }}>The project&apos;s <b>Deficiencies</b> tab in Hitlist is the live list: every <b>Sync</b> rebuilds it from BuildingStart, so new items show up
            and items closed there drop off. It has the photos from the latest report and a <b>Download the deficiency list (PDF)</b> button. Customers
            with a Hitlist sign-in see the same list and can mark each item (<b>Fixed – ready for retest</b>, <b>In progress</b>, <b>Scheduled</b>…) and add
            notes you can reply to; when they do, a notice at the top of the project says who updated it. None of that changes BuildingStart: close
            items there after the retest, then Sync.</p>
        </div>
        <div className="gs-how">
          <b>Good to know</b>
          <ul>
            <li>Emails only go out when there are new items since the last one, never more than one a day.</li>
            <li>If nothing is new, a <b>follow-up</b> goes out after 14 days, but not if the customer answered online in the last week or marked every open item Fixed. After 4 with no answer it stops, and the Monday email says to call.</li>
            <li>The email&apos;s link opens the list without a sign-in for 60 days. The <b>Deficiency emails sent</b> box shows who viewed it.</li>
            <li><b>📄 Create new PDF → Dropbox</b> (Deficiencies tab) makes a fresh BuildingStart Deficiency Report right away and saves it to the project&apos;s
              Dropbox Deficiency Reports folder, without emailing anyone. Each automatic email does the same before it sends.</li>
          </ul>
        </div>
        <button type="button" className="primary" onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}
