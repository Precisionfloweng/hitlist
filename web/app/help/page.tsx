import Link from "next/link";
import Header from "../Header";
import { requireStaff } from "@/lib/auth";
import { whatsNew } from "@/lib/whatsNew";

export const dynamic = "force-dynamic";

const SECTIONS = [
  ["whats-new", "What's new"],
  ["getting-around", "Getting around"],
  ["sync", "Syncing a project"],
  ["checklist", "Reading the equipment checklist"],
  ["fix", "Clearing a red ✕"],
  ["special", "Special rules"],
  ["issues", "Possible issues found"],
  ["deficiencies", "Deficiencies"],
  ["notes", "Notes"],
  ["rules", "Rules"],
  ["ai", "AI Tools"],
  ["sharing", "Sharing and confidentiality"],
  ["ipad", "iPad Home Screen"],
] as const;

export default async function HelpPage() {
  const user = await requireStaff();
  const admin = user.role === "admin";
  return (
    <>
      <Header user={user} />
      <main className="help">
        <h1>How PFE Hitlist works</h1>
        <p className="lead">
          Hitlist reads each project&apos;s BuildingStart export and shows what&apos;s been filled in, what&apos;s still
          missing, and the open deficiencies. It only <b>reads</b> BuildingStart. To change anything you see here, update
          it in BuildingStart and press <b>Sync</b> on the Hitlist project.
        </p>
        <p className="lead">
          New to Hitlist? <Link href="/training"><b>🎬 Watch the training videos</b></Link>:
          short narrated chapters, from the Overview and putting Hitlist on your iPad to the AI Tools.
        </p>

        <nav className="help-toc card">
          <b>On this page</b>
          <ol>
            {SECTIONS.map(([id, title]) => <li key={id}><a href={`#${id}`}>{title}</a></li>)}
            {admin && <li><a href="#admin">For admins</a></li>}
          </ol>
        </nav>

        <section id="whats-new">
          <h2>What&apos;s new</h2>
          <ul className="whats-new">
            {whatsNew(admin).slice(0, 15).map((e, i) => (
              <li key={i}><span className="muted">{new Date(`${e.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>{" "}
                <b>{e.title}</b>{e.audience === "admins" && <span className="pill gray" style={{ marginLeft: 6 }}>Admins</span>}: {e.text}</li>
            ))}
          </ul>
        </section>

        <section id="getting-around">
          <h2>Getting around</h2>
          <ul>
            <li><b>All Projects</b> lists every active project. Tick <b>My projects</b> to see only your projects. Use the search box to find a project by number, name or tech.</li>
            <li>Click a project to open it. Each project has these tabs:
              <ul>
                <li><b>Overview</b>: items fully complete (each unit and each sub-item, like a fan, coil or filter, counts as one item), open and closed deficiencies, and a card for each equipment type. Click a card to jump to that type. The fourth card shows when the <b>last deficiency list was sent</b>: the newest file in the project&apos;s Dropbox <b>Deficiency Reports</b> folder (checked on each sync and before the Monday email), so keep saving each sent deficiency list there.</li>
                <li><b>Equipment checklist</b>: every unit and field, marked done or missing.</li>
                <li><b>Deficiencies</b>: the deficiency list, with breakdowns by priority, contractor and contact.</li>
                <li><b>Notes</b>: the notes entered in BuildingStart. See <a href="#notes">Notes</a>.</li>
                <li><b>Contacts</b>: who gets the deficiency list. See <a href="#contacts">Contacts</a>.</li>
                <li><b>Rules</b>: what this project checks, and its tolerances. See <a href="#rules">Rules</a>.</li>
                <li><b>✨ AI Tools</b> (techs and admins): clean up a deficiency or note before you enter it, and ask questions about the project&apos;s specs and submittals. See <a href="#ai">AI Tools</a>.</li>
              </ul>
            </li>
            <li>On a phone held upright, the top bar&apos;s links, your name and <b>Sign out</b> are under the <b>☰</b> button at the top right.</li>
            <li>When the tabs don&apos;t fit on one line (an iPad held upright, a phone), they fold into one <b>☰</b> button showing the tab you&apos;re on. Tap it to pick another tab.</li>
          </ul>
        </section>

        <section id="sync">
          <h2>Syncing a project</h2>
          <p><b>Don&apos;t see your project on the Projects page?</b> Ask an admin to add it. While Hitlist is in beta testing, only admins can add projects.</p>
          <p>Press <b>Sync</b> to pull the latest data from BuildingStart. A server downloads the project&apos;s export and checks it. It usually takes <b>1–5 minutes</b>, and longer for big projects. You can leave the page while it runs.</p>
          <table className="card help-table"><tbody>
            <tr><td><span className="pill gray">Waiting</span></td><td>In line for the server. If another project is syncing, yours starts next.</td></tr>
            <tr><td><span className="pill warn">Syncing</span></td><td>Running. The line underneath shows the current step (logging in, downloading export, checking rules…).</td></tr>
            <tr><td><span className="pill ok">✓ Complete</span></td><td>Done. The numbers on the site are now from this sync.</td></tr>
            <tr><td><span className="pill bad">Failed</span></td><td>Something went wrong; the reason is shown underneath. Press <b>Try again</b>. You and Rick also get an email.</td></tr>
            <tr><td className="error">The server has not started.</td><td>The server didn&apos;t pick the sync up within 2 minutes. It may be off or restarting. Let Rick know.</td></tr>
            <tr><td><span className="pill warn">Server down</span></td><td>An orange banner at the top, <b>&ldquo;The server is currently down so the site is unable to sync,&rdquo;</b> means the server hasn&apos;t checked in for over 10 minutes. Everything already synced still shows; new syncs wait until it&apos;s back. The admins get an email.</td></tr>
          </tbody></table>
          <p><b>Last sync</b> shows how long ago the project was synced. Nothing updates on its own, so sync after you&apos;ve entered data in BuildingStart. Every Monday morning you get an email listing your projects and the days since each was last synced.</p>
        </section>

        <section id="checklist">
          <h2>Reading the equipment checklist</h2>
          <p>Pick an equipment type at the top (they&apos;re in the same order as BuildingStart). Each row is a unit and each column is a field.</p>
          <table className="card help-table"><tbody>
            <tr><td><span className="ck-key p">✓</span></td><td><b>Filled in.</b></td></tr>
            <tr><td><span className="ck-key r"><span>✕</span></span></td><td><b>Required and missing.</b> This counts against the unit and the project.</td></tr>
            <tr><td><span className="ck-key o">!</span></td><td><b>Optional and missing.</b> It&apos;s shown as a reminder but doesn&apos;t count against anything. Optional fields have grey headings.</td></tr>
            <tr><td><span className="ck-key mn">–</span></td><td><b>Marked with a dash</b> in BuildingStart. It counts as answered.</td></tr>
            <tr><td><span className="ck-key na">·</span></td><td><b>Doesn&apos;t apply</b> to this unit (see <a href="#special">Special rules</a>). Columns that don&apos;t apply to any unit on screen are hidden.</td></tr>
          </tbody></table>
          <ul>
            <li id="done"><b>Done</b> (for example 17/26) is required fields filled out of required fields for that unit. Optional fields aren&apos;t counted, so a unit can show 8/8 with a few <b>!</b> marks.</li>
            <li>A unit is <b>fully complete</b> when all its required fields are filled. The Overview counts these.</li>
            <li><b>All units</b> shows everything; <b>Needs data</b> shows only units with a required field missing.</li>
            <li>A <b>light red row</b> with a red <b>“1 open”</b> tag means the unit has an open deficiency. This includes items on its sub-items; for example, an item on a coil also marks its AHU. Tap (or click) the tag to read them.</li>
            <li>A <b>light blue row</b> with a blue <b>“1 note”</b> tag means the unit has a note in BuildingStart (again including its sub-items). Tap the tag to read it. A unit with both stays light red and shows both tags.</li>
            <li>The last column, <b>Completed</b>, shows whether the unit is ticked Completed in BuildingStart (✓) or not (<b>!</b>). It&apos;s optional, so it doesn&apos;t count toward Done or % complete.</li>
            <li>Hover over (or press and hold) any mark to see the field name.</li>
          </ul>
        </section>

        <section id="fix">
          <h2>Clearing a red ✕</h2>
          <p>Go to BuildingStart and do one of these, then press <b>Sync</b>:</p>
          <ul>
            <li><b>Enter the reading</b>, or</li>
            <li>if the field genuinely doesn&apos;t apply to that unit, <b>enter a dash ( - )</b>. The ✕ becomes a grey dash and stops counting against the unit.</li>
          </ul>
          <p><b>?</b> in a field (BuildingStart&apos;s &quot;can&apos;t calculate yet&quot;) still counts as missing. <b>0</b> also counts as missing (except in <b>Offset</b> fields on the sensor sheets, where 0 means no offset was needed): BuildingStart puts 0 in calculated fields (averages, totals) until readings are taken, so enter the real reading. A design value of 0 means the unit doesn&apos;t have that item, like a blank design.</p>
        </section>

        <section id="special">
          <h2>Special rules</h2>
          <ul>
            <li><b>Design and Actual pairs</b> (Design Airflow / Actual Airflow, Design O/A / Actual O/A, and so on):
              <ul>
                <li>If the <b>Design</b> field is left completely blank, both fields are skipped. The unit doesn&apos;t have that item (for example, no outside air).</li>
                <li>If there&apos;s no design but the reading is still needed, put a <b>dash ( - )</b> in the Design field. The Actual is then still required.</li>
              </ul>
            </li>
            <li><b>Coil air velocities</b> (Air Velocity Design / Actual) are only checked once <b>Airside Face Area</b> is filled in.</li>
            <li><b>Sheaves and belts</b> are only checked when the drive type is <b>Belt Drive</b>.</li>
            <li><b>VAV fan and reheat fields</b> are only checked when the box has a design fan or reheat airflow. <b>Unit heater</b> electrical readings are only checked when it has a design kW.</li>
            <li><b>Electric heat volts and amps</b> use phase 1 only. On other equipment, a volts or amps reading in any phase counts.</li>
          </ul>
        </section>

        <section id="issues">
          <h2>Possible issues found</h2>
          <p>Shown on the Overview when a unit is <b>ticked Complete in BuildingStart</b> but still has required fields empty, grouped by equipment type. The first 15 are listed; press <b>Show all</b> for the rest. Either fill in the fields, or untick Complete until the unit is really finished.</p>
        </section>

        <section id="deficiencies">
          <h2>Deficiencies</h2>
          <p>The Deficiencies tab lists every deficiency from BuildingStart, with breakdowns by priority, contractor role, assigned contact and status. Filter by open only, priority, contact or response. <b>Deficiencies</b> on the projects list is the total count, open and closed. Items marked <b>Fixed</b> or <b>Accepted</b> (or Closed, Resolved, Complete, Void, Cancelled) count as closed; every other status counts as open, and the red number on the Deficiencies tab is the open count.</p>
          <p><b>Create new deficiency list (PDF) → Dropbox.</b> Techs and admins see a <b>📄 Create new deficiency list (PDF) → Dropbox</b> button (the <b>?</b> next to it explains it) above the list. The server syncs the project, has BuildingStart build its Deficiency Report (the Open and Recheck items), checks that the report lists exactly those items, and saves it to the project&apos;s Dropbox <b>Deficiency Reports</b> folder as <i>Project name TAB Deficiency Report MM-DD-YY.pdf</i> (making that folder if the project doesn&apos;t have one). It takes a few minutes; the button shows how far along it is. If the report doesn&apos;t match the open items (say the report filter in BuildingStart was changed), nothing is saved and it tells you why. Hitlist only adds files to Dropbox; it never changes or deletes anything there.</p>
          <p><b>Download the deficiency list.</b> <b>⬇ Download the deficiency list (PDF)</b> gives the newest deficiency report from the project&apos;s Dropbox Deficiency Reports folder, the original BuildingStart PDF, whether Hitlist built it or someone saved it by hand. Everyone who can see the project can download it, customers included; Hitlist keeps its own copy, so nobody needs Dropbox access.</p>
          <p><b>Photos.</b> Items with photos show small pictures under the deficiency; tap one to see it full size (arrows for the item&apos;s other photos). They come from the newest deficiency report PDF in the project&apos;s Dropbox <b>Deficiency Reports</b> folder, read after each sync, so save each report there as usual. Items that aren&apos;t in the newest report keep the photos from earlier reports. Customers see the photos too.</p>
          <p><b>Customer responses.</b> The two blue columns, <b>Response</b> and <b>Notes</b>, are for the customer. A customer picks a response on each item (<b>Fixed – ready for retest</b>, <b>In progress</b>, <b>Scheduled</b>, <b>Need more info</b> or <b>Disagree</b>); it saves as soon as they pick it. Anyone can add a note, and PFE answers with <b>+ Reply</b> under theirs, so the back-and-forth stays with the item. Under your own notes, <b>Edit</b> fixes a note (it then shows <i>(edited)</i>) and <b>Delete</b> removes it (the thread shows <i>Note removed</i>). You can only change your own notes. No emails are sent: when a customer changes something, a blue notice at the top of the project&apos;s Overview and Deficiencies tabs says who did it (e.g. <i>Jon Smith with ABC Mechanical updated the deficiency list (3 items)</i>) for a week, and customers see a notice when PFE replies. The Monday email has a <b>Ready for retest</b> column: open items the customer marked Fixed. Responses and notes live only in Hitlist; they never change BuildingStart, so close the item there after the retest.</p>
        </section>

        <section id="notes">
          <h2>Notes</h2>
          <p>The <b>Notes</b> tab lists every note entered in BuildingStart for the project: <b>Project notes</b> (not tied to a unit) first, then <b>Notes by unit</b>. Notes update on each <b>Sync</b>. To add or change a note, do it in BuildingStart. Customers don&apos;t see notes.</p>
          <p><b>AI Review</b> (techs and admins) on the Notes tab has Claude flag notes that are unclear or have spelling or grammar problems and suggests clearer wording. <b>Copy</b> it into the note in BuildingStart, or press <b>Keep as is</b>.</p>
        </section>

        <section id="contacts">
          <h2>Contacts</h2>
          <p><b>Deficiency emails.</b> Hitlist can send the deficiency list to the project&apos;s contacts for you, from the project tech&apos;s own Outlook. <b>Getting started</b> in the Deficiency emails box (Contacts tab) walks through the setup. Each tech connects once on <Link href="/account">My account</Link> → <b>Connect my Outlook</b> (sign in with your work email and Accept; Hitlist can only send as you, never read your mail). At the top of each project&apos;s Contacts tab, <b>Deficiency emails</b> sets how often: <b>Off</b> (the default for every project: the tech turns them on), <b>Weekly</b> (Mondays 7 AM, only when there are new items), <b>Daily</b> (weekdays 7 AM, only when there are new items), or <b>Follow-ups only</b>. It goes to the contacts marked on list, as To or Cc, with the deficiency list PDF attached. Nothing is sent until an admin turns automatic deficiency emails on.</p>
          <p><b>How the deficiency emails work.</b> What&apos;s due comes from your syncs: the server doesn&apos;t sync projects on its own for this. After each sync, Hitlist compares the Open and Recheck items to the last deficiency email, and the Contacts tab shows what&apos;s next (e.g. <i>Deficiency email due Mon Dec 21, 7 AM (3 new items)</i>). On that morning the server has BuildingStart build the report for just the projects that are due (that report is the current list, so items closed since your sync are left out) and at 7 AM the email goes out from your Outlook. Weekly projects go Mondays; Daily projects go the next weekday after the sync. A <b>deficiency list</b> email lists the new items (the full list is attached). A <b>follow-up</b> goes on a Monday when nothing is new, items are still open, and the last email was 14 or more days ago, but not if the customer answered on the deficiency list in the last week, and not if every open item is marked Fixed (those wait on our retest); no sync needed. After 4 follow-ups with no answer it stops and the Monday email says to call. Never more than one a day. The email&apos;s link opens the deficiency list without signing in for 60 days (it asks who&apos;s viewing, so the log can show who looked). Reports over about 3 MB go as the link only. The Contacts tab lists every email Hitlist sent for the project (when, what, who it went to, who viewed it, and any it couldn&apos;t send); <b>Send me a preview</b> (top of the Contacts tab) sends you the exact email the contacts would get. While automatic deficiency emails are switched off company-wide, only the admins&apos; Monday email mentions what <i>would</i> have been sent.</p>
          <p>The <b>Contacts</b> tab keeps the project&apos;s email list for the deficiency list in one place, so you don&apos;t have to dig up the last email to find everyone. Techs and admins add, edit and remove contacts; customers don&apos;t see this tab.</p>
          <ul>
            <li>When someone asks to be added, type their name, position, company, trade and email into <b>Add a contact</b>.</li>
            <li>Set each person to <b>To</b> or <b>Cc</b>. PFE staff start on <b>Cc</b>, everyone else on <b>To</b>; tap to switch.</li>
            <li><b>✉ New email</b> (in the list's header row, far right) opens a new email in your own mail app (Outlook) with everyone ticked on the To and Cc lines and the project name in the subject. Attach the deficiency list and send it as usual. It goes out from your account and shows in your Sent Items.</li>
            <li>Untick <b>On list</b> to leave someone off for now without deleting them. <b>✕</b> removes them for good.</li>
            <li><b>Added</b> shows when each person joined the list, so you can see who&apos;s new since your last send.</li>
            <li>On an iPad, set Outlook as your email app first: <b>Settings → Apps → Default Apps → Email</b>.</li>
          </ul>
        </section>

        <section id="rules">
          <h2>Rules</h2>
          <ul>
            <li>Rules decide which fields are <b>Required</b>, <b>Optional</b> or <b>Ignored</b> for each equipment type.</li>
            <li><b>Default Rules</b> (top bar) are the company standard. Only admins can change them.</li>
            <li>A project&apos;s <b>Rules</b> tab lets anyone change a field for <b>that project only</b>. Changed fields are highlighted blue, with the default shown next to them and a <b>Reset</b> button. Every change is logged and can be undone.</li>
            <li><b>Equipment on/off</b> (top of a project&apos;s Rules tab): one switch per parent unit (AHUs, RTUs, pumps, exhaust fans…). Turn one <b>OFF</b> to leave it and everything under it (its fans, coils, sensors, VAVs and their grilles) out of that job&apos;s checklist, % complete, AI Tools and the Monday email, e.g. phase 1 equipment that&apos;s already done. Use search, <b>All on / All off</b> (whole job or one type), or <b>Turn off everything already 100% done</b>, then <b>Save</b>. Nothing changes in BuildingStart, deficiencies still show, and the Overview says how many units are off. Customers can&apos;t change it and only see the ON equipment.</li>
            <li>Rule changes show up on the project&apos;s next <b>Sync</b>.</li>
            <li><b>Tolerances</b>: at the top of a project&apos;s Rules tab, enter the spec&apos;s tolerances as <b>+%</b> and <b>−%</b> of design, split the way specs usually do: AHUs/RTUs (supply, return, outside air), fans and outlets &amp; inlets (supply, return, exhaust), terminal units (max, min airflow), FCUs, heat pumps, splits &amp; unit heaters (airflow), and water (pumps, coils, TU/FCU coils). Typing in + fills − to match; change − when the spec differs (e.g. +10 / −0). A blank box uses the <b>company default</b> for that line (±10% unless an admin changes it), shown in grey with &quot;(default)&quot;. Tolerances show on the Overview and under each equipment type on the Equipment checklist, and the AI uses them when wording deficiencies and searching.</li>
          </ul>
        </section>

        <section id="ai">
          <h2>AI Tools</h2>
          <p>On a project&apos;s <b>✨ AI Tools</b> tab, choose <b>Deficiency</b> or <b>Note</b>, pick the unit if you like, and type, paste or dictate what you found (rough is fine; tap 🎤 on the iPad keyboard to talk). Press <b>Refine</b> and Claude rewrites it the PFE way, using the same rules as AI Review and the project&apos;s tolerances. Edit it if needed, fill in any <b>___</b>, press <b>Copy</b> and paste it into BuildingStart. Nothing you type there is saved.</p>
          <h3>Search the Documents</h3>
          <p>Below Refine, <b>Search the Documents</b> answers questions from the project&apos;s Dropbox folder and its <b>BuildingStart data</b> (every design and actual value entered, as of the last sync). It reads the <b>Drawings and Specs</b>, <b>Submittal</b>, <b>ASIs and RFIs</b>, <b>Change Orders</b> and <b>Deficiency Reports</b> folders (every deficiency list sent, so you can ask things like <i>When did we first report VAV-2-14?</i>); the other folders are left alone, and Hitlist can only read Dropbox, never change it.</p>
          <ul>
            <li>There's nothing to do the first time: each <b>Sync</b> also looks for the job's Dropbox folder (by the job number in the technician folders, and by name when several projects share a number) and reads any new or changed files. A big project can take several minutes the first time. <b>Find documents</b> (or <b>Update documents</b>, once files have been read) runs the same check right away, without waiting for a sync. If it can't tell which folder is the job's, it says so here and asks you to pick.</li>
            <li>Hitlist prefers the folder inside the project&apos;s tech&apos;s own Dropbox folder. If it picks the wrong folder (or can&apos;t find one), press <b>Set folder</b> and paste the folder&apos;s path from File Explorer or its dropbox.com link.</li>
            <li>Type a question (for example <i>What is the design airflow on AHU-16?</i>) and press <b>Ask</b>, or pick from <b>Suggestions</b>: <b>Tolerances</b> (from the spec), <b>TAB requirements</b>, <b>Design values for the unit</b>, <b>Out of tolerance</b> or <b>What&apos;s left to do</b>. Put a unit tag in the unit box to ask about just that unit; <b>Ask</b> uses it too. Under <b>Design values</b> pick where to look for the unit in the box: <b>BuildingStart</b> (what&apos;s entered, including its coils and other sub-items; instant, no AI), <b>✨ Drawings</b> (schedules), <b>✨ Submittals</b>, or <b>✨ Compare all</b> (a table of all three side by side with mismatches flagged). They cover airflow, outside air, static pressure, fan and motor data, GPM and every coil on the unit (water, DX or electric heat). Pick one with the box empty and it lights up: type or pick the unit and press Enter. Options marked ✨ use AI.</li>
            <li><b>Out of tolerance</b> checks every unit&apos;s design and actual airflow and water flow (CFM, outside air, max/min, GPM), and every grille&apos;s <b>Final Reading</b> against its <b>Design Airflow</b> (supply outlets, return and exhaust inlets, with their area and zone), with the % of design rounded to a whole number first, the way reports show it (110.4% counts as 110%, within ±10%; 110.5% as 111%, outside), against the project&apos;s tolerances, or the company default, motor amps (flagged when the highest actual reading is above design by any amount; on fan arrays the design is the motor amps × the number of motors, or the Fan Wall Array size like 3x3 or 3/3 when the number isn&apos;t filled in) and electric heat amps (always ±10% of design). Each unit is listed once with all its problems together, as percent of design, plus the units with no reading yet. <b>What&apos;s left to do</b> shows each equipment type&apos;s complete, not started and partly done units with what they&apos;re missing. Both are worked out by Hitlist from the last sync (no AI) and aren&apos;t saved under Asked before.</li>
            <li>It also knows the project&apos;s BuildingStart data, so you can ask things like <i>Does the design CFM entered for AHU-16 match the submittal?</i>, <i>How many VAVs are left on floor 3?</i> or <i>Which pumps still need amps?</i> Floors are matched to each unit&apos;s Area, Zone or path. The <b>BuildingStart data</b> line on the card shows how many units it has and when it was synced; red means something didn&apos;t arrive, and the next Sync sends it again. Questions about the BuildingStart data work even before the documents have been read.</li>
            <li>The AI looks things up itself: it starts from the project&apos;s equipment list (each BuildingStart sheet and its tag families), then reads the units, readings, Hitlist&apos;s tolerance check, progress and document pages it needs, trying another way if a search comes up empty. While it works you see what it&apos;s doing (e.g. <i>Reading BuildingStart values: CRAH-…</i>); a question usually takes 10–40 seconds.</li>
            <li>If your question could mean more than one thing, it asks you instead of guessing. Answer in the <b>Reply</b> box under the answer, or ask a follow-up (<i>now just the ones on level 2</i>): it remembers the conversation. Conversations are saved under <b>Asked before</b> with their replies, and the <b>✕</b> deletes the whole conversation.</li>
            <li>Every value comes with its source: <b>S1</b>, <b>S2</b>... are document pages (folder, file, page and file date), and <b>B1</b>, <b>B2</b>... are BuildingStart data with its sync date, so you can check it. If the answer isn&apos;t in the documents it says so instead of guessing, and it points out when an ASI, RFI or change order changes a value.</li>
            <li>Tolerances found by <b>Tolerances</b> (or any tolerance question) are saved to the project straight away, including different + and − values: they show on the Rules / Tol. tab, the Overview and the Equipment checklist, and the AI uses them. Check them on the Rules / Tol. tab. You usually don&apos;t need to ask: the first time a job&apos;s documents are read, if no tolerances are set yet, Hitlist asks the AI for the spec&apos;s tolerances on its own and saves them (the answer shows under Asked before, by Hitlist (automatic)); it never replaces tolerances someone already saved. On an older answer under Asked before, <b>Use the spec&apos;s tolerances</b> appears only when the project&apos;s values now differ from what the spec says (listed above the button), and puts the spec values back.</li>
            <li>Sub-folders named like <b>Older versions</b>, <b>Old</b>, <b>Superseded</b> or <b>Archive</b> aren&apos;t read, so answers come from the current documents only.</li>
            <li><b>Asked before</b> lists earlier questions and answers on the project, so you don&apos;t need to ask twice. The <b>✕</b> in the corner of an answer deletes it for good.</li>
            <li>Scanned files with no text can&apos;t be read yet; they&apos;re listed under &quot;couldn&apos;t be read&quot;.</li>
          </ul>
        </section>

        <section id="sharing">
          <h2>Sharing and confidentiality</h2>
          <ul>
            <li>Everything in Hitlist is <b>confidential Precision Flow Engineering information</b>. That includes project data, checklists, deficiencies and screenshots of any page.</li>
            <li><b>Don&apos;t share it with customers, contractors or anyone outside PFE without permission</b> from Cody.</li>
            <li><b>Want a customer to see their project?</b> Ask Cody. If he OKs it, an admin sets the customer up with their own sign-in. It&apos;s <b>read-only</b> (except answering the deficiency list) and shows only that customer&apos;s projects. Never give a customer your own sign-in.</li>
          </ul>
        </section>

        <section id="ipad">
          <h2>iPad Home Screen</h2>
          <ol>
            <li>Open this site in <b>Safari</b>.</li>
            <li>Tap <b>Share</b> (the square with an arrow pointing up), then <b>Add to Home Screen</b>, then <b>Add</b>. It&apos;s named <b>PFE</b>.</li>
            <li>Open <b>PFE</b> from the Home Screen and sign in once. It stays signed in and opens full-screen.</li>
          </ol>
          <p>Forgot your password? On the sign-in page, choose <b>Email me a code</b>. You can change your password any time by clicking your name in the top bar.</p>
        </section>

        <section id="desktop">
          <h2>Desktop app (Windows)</h2>
          <p>Install Hitlist as an app on your computer. It opens in its own window with the Hitlist icon, like a regular program.</p>
          <ol>
            <li>Open this site in <b>Chrome</b> or <b>Edge</b> and sign in.</li>
            <li><b>Chrome:</b> click <b>⋮</b> (top right), then <b>Cast, save, and share</b>, then <b>Install page as app…</b>, then <b>Install</b>.<br />
              <b>Edge:</b> click <b>⋯</b> (top right), then <b>Apps</b>, then <b>Install this site as an app</b>, then <b>Install</b>.</li>
            <li>When it asks, tick <b>Create desktop shortcut</b> and <b>Pin to taskbar</b> if you want them.</li>
          </ol>
          <p>If there&apos;s no desktop shortcut afterwards, open the Start menu, find <b>PFE Hitlist</b>, right-click it and choose <b>Pin to taskbar</b>, or drag it onto the desktop. A link dragged from the address bar works too, but shows the browser&apos;s icon instead of Hitlist&apos;s.</p>
        </section>

        {admin && (
          <section id="admin">
            <h2>For admins</h2>
            <ul>
              <li><b>Projects</b> (<Link href="/admin">Admin → Project list</Link>): add a project with its BuildingStart number, name and tech. The tech name must match the person&apos;s name on the Users page for <b>My projects</b> to work.</li>
              <li><b>Archive vs delete</b>: <b>Archived</b> hides a project but keeps all its data. <b>Delete</b> removes it along with its sync results, history and project rules.</li>
              <li><b>Two sites on one contract</b> can share a project number, as long as the names differ. The server opens the BuildingStart project whose name matches best, so keep the Hitlist name close to the BuildingStart name.</li>
              <li><b>Users</b> (<Link href="/admin/users">Admin → Users</Link>): add people with their work email. Tick <b>Email them a welcome</b> to send sign-in and iPad instructions, or press <b>Send welcome</b> on anyone already listed. <b>Last used</b> shows the last day each person opened the app. Roles: <b>Admin</b> (everything), <b>Tech</b> (projects, Sync, project rules), <b>Viewer</b> (read-only), <b>Customer</b> (read-only, only the projects you pick, except their deficiency list responses and notes). <b>Email sender</b> (<Link href="/admin/settings#email">Admin → Settings</Link>): press <b>Connect my Outlook</b>, sign in with your work email and Accept, then <b>Send Hitlist&apos;s emails from my Outlook</b>. Sign-in codes, welcome emails, the Monday email and server alerts then come from your work address (copies in your Sent Items, replies to you); Hitlist can only send as you, never read your mail. <b>Send me a test email</b> checks it. Fill in a customer&apos;s <b>Company</b> under their name so notices read &quot;Jon Smith with ABC Mechanical&quot;.</li>
              <li><b>Settings</b> (<Link href="/admin/settings">Admin → Settings</Link>): the <b>default tolerances</b>: one <b>All equipment</b> value (±10% to start) and, if you want, a different + and − for any line (AHU supply, fan exhaust, pumps…). They&apos;re used for any tolerance a project hasn&apos;t set from its spec. Only admins can change it; changes are logged.</li>
              <li><b>Completion weights</b> (<Link href="/admin/weights">Admin → Completion weights</Link>): one number per equipment type, <b>how much work one of them is</b> (in points, or minutes per unit; the Points/Minutes switch picks which). A project&apos;s <b>overall % complete</b> on the Projects list, Overview and Monday email = work done ÷ total work, counted from that job&apos;s own equipment, so nothing is set per project. Sub-items (coils, sensors…) are just equipment with their own number; a type left blank counts 1. Pick a project to preview its % and the work left (minutes add up to hours); with Minutes chosen, admins also see hours left on the Overview (techs never do). Saving recalculates every project right away.</li>
              <li><b>Item weights</b> (same page: open an equipment type such as AHUs with ▸): how much of one unit each item is (Actual Airflow, Unit Data, Actual O/A…), one row each. A unit&apos;s % = the weights of what&apos;s filled in, scaled to 100%; items the unit doesn&apos;t have are left out and the rest scaled up. A <b>combined item</b> (e.g. Unit Data) counts several fields together; a blank Optional field doesn&apos;t count against it. Use <b>+ Add an item</b> to weight another field (on its own or into a combined item), <b>+ New combined item</b> to group fields under a name, <b>Edit fields</b> to take one out, and × to remove an item. Equipment with no item weights counts its required fields equally.</li>
              <li><b>Emails</b>: a failed sync emails the tech and Rick. The Monday summary goes to each tech and the admins.</li>
              <li><b>&quot;Rules that didn&apos;t match this export&quot;</b> on an Overview means a sheet or column name in the Default Rules looks mistyped. Fix it on the Rules page and Sync.</li>
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
