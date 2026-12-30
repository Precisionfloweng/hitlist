# Project Hitlist — notes for Claude

Owner: Rick (GitHub RickPFE), Precision Flow Engineering (PFE). Two admins: Rick and the owner.
Plan and decisions: the "Project Hitlist — Conversion Plan" doc in the Project Hitlist project.

## Hard rules (public repo)
- Never commit secrets: `.env`, service-account JSON, app passwords, BuildingStart logins.
- Never commit client data: BuildingStart exports, Hitlist workbooks, results files, real project
  names or numbers, technician or contractor names. Tests use invented data (see `worker/tests/conftest.py`).
- Before every push, scan the diff for client names and secrets.

## Architecture (short)
- `worker/` Python on a Windows mini PC (24/7). Polls the Queue tab, downloads the BuildingStart
  export by project # (`hitlist/buildingstart.py`, Playwright, adapted from Rick's
  airnab_downloader.py; login from .env), applies rules, writes the Google Sheet "PFE Hitlist Data"
  (tabs defined in `hitlist/store.py`) and hands one results JSON per project to the web app
  (`POST /api/worker/results/{project}` with `x-worker-secret`), which stores it in Vercel Blob.
  Emails via Rick's Gmail app password. Setup: `docs/MINI_PC_SETUP.md`.
- `web/` Next.js on Vercel (Hobby now, Pro before rollout). Sign-in with emailed 6-digit codes.
- Refresh is manual (button); weekly summary email shows days since last sync.

## Project documents (Dropbox)
- Dropbox app ("Full Dropbox", files.metadata.read + files.content.read + files.content.write: Hitlist only ADDS a Deficiency
  Reports folder and new report PDFs, never edits/moves/deletes; `Dropbox.create_folder`, `upload_new` mode add); key/secret/refresh token only in
  the server's .env (`hitlist dropbox-setup`). The team's shared folders are read from the team root (path root).
- Folder names match loosely (`folder_key`: case, &/and, plurals, leading numbers). `hitlist/documents.py`: project folder = folder starting with the job number in a technician folder (or directly
  under the technicians folder), the name must clearly pick one when a number is shared (the folder in the project tech's own folder wins; else it asks for Set folder), folders
  linked to another project with the same number are skipped; a job folder without the standard folders but with a
  folder per site uses the site folder that clearly matches the Hitlist name (`documents_folder`, `best_by_name`); reads only Drawings and Specs, Submittal, ASIs and RFIs,
  Change Orders, Deficiency Reports (all punch lists; TAB Plan is not read); page text (PyMuPDF) sent gzipped in parts to `POST /api/worker/docs/{project}?part=`, manifest last.
  Unchanged files (Dropbox content hash) are skipped. Queue rows with kind "docs" are document updates; each sync
  queues one. Projects columns dropbox_id, dropbox_path (pasted path or found), docs_updated, docs_status.
- Last punch list sent = newest file (client_modified) in the project's "Deficiency Reports" folder (names/dates only):
  Projects punch_sent/punch_file, updated by docs jobs and by `refresh_punch_lists` right before the Monday email.
- Web `lib/docs.ts`: storage, keyword/tag page search (`findPages`), history in Blob docs-qa/ (an Answer may hold
  `replies`). `lib/agent.ts`: the AI answers with lookup tools (equipment_index, find_units, unit_readings,
  tolerance_check, progress, search_documents, then a forced "answer"), max 8 rounds / ~200 s; replies get the
  thread's earlier Q/A. POST /api/docs action "ask" (optional replyTo) streams NDJSON {step}…{entry}; maxDuration 300
  (Fluid compute). Sources: [S#] pages, [B#] BuildingStart/Hitlist lookups. File names/contents are client data: never in the repo or tests.

## BuildingStart values (Search the Documents)
- After each sync `runner.send_project_values` packs every equipment sheet (`hitlist/values.py`: unit name, path, non-blank
  values) gzipped to `POST /api/worker/values/{key}` → Blob `values/<key>`. Skipped when the fingerprint
  (results/values/<key>.json) is unchanged; the website replies with units/values counted and they must match.
  Projects columns values_updated, values_status. CLI `hitlist values KEY` re-sends from the last export.
- Web `lib/bsvalues.ts`: storage plus helpers for the AI's lookup tools (columns, locations, progress per type,
  counted in code). Tolerance checks are calculated in
  `lib/tolCheck.ts` (Design/Actual airflow and water pairs → category → % off, OUTSIDE/within; amps via a per-sheet AMP_MAP: motor
  amps flagged when the highest phase is above design (design × "Number of Motors/Fans", else "Fan Wall Array" 3x3 → 9, on AHU/RTU/MAU);
  heater amps (EDH, unit heaters: electric heat only, no motor amps) fixed ±10%, phase furthest from design), shown as a check column
  plus a TOLERANCE CHECK summary; the AI must not recalculate. AI Tools "Suggestions" also runs `lib/reports.ts`
  (Out of tolerance, What's left to do, Design values – BuildingStart = `designReport`: the unit's non-reading fields
  plus sub-items under its path) in code via POST /api/docs action "report"; not saved. Design values – Drawings /
  Submittals / Compare all are AI modes dv_* (MODE_FOLDERS limits the document search; Compare fills the answer's `table`). The answer form has a hidden "working" field. Lookup results over 40k chars →
  TRUNCATED. `checkValues` cross-checks against the results (shown on the AI Tools card).

## Tolerances
- `web/lib/toleranceCats.ts`: groups AHUs/RTUs (supply, return, OA), Fans and Outlets & Inlets (supply, return, exhaust),
  Terminal Units (max, min; fan/reheat airflow use max), FCUs/Heat Pumps/Splits/Unit Heaters (unitary_air), Water (pumps, coils, TU/FCU coils); each value has plus and minus. `categoriesFor(itemType,
  unitName)` maps a unit to its categories (outlets by their BuildingStart page; fans by type and SF/RF/EF tag).
  Tolerances tab rows: category, plus, minus (pct = old single ± value, still read; old category keys expand via LEGACY).
- Company defaults (Admin → Settings): All equipment = Settings default_tol_plus/minus (±10% to start), and per category
  default_tol_plus_<key>/default_tol_minus_<key> (blank = All equipment); `settings.defaultTolerances()` gives every category's.
  They fill every category a project hasn't set (`withDefaults(tol, defaults)`, `isDefault` → shown "(default)"; AI gets "(company default)").
- Automatic spec tolerances (`web/lib/autoTolerances.ts`): when the docs manifest arrives (worker docs route, `after()`), a project with
  Drawings and Specs files and no saved tolerances gets the Tolerances question run once by the AI; found values are saved as source
  spec by "Hitlist (automatic)", the answer goes to history. State in Blob autotol/<key>.json (done/none stop; error retries after a day).
- Outlets: types supply_outlet / return_inlet / exhaust_inlet (sheets Supply Outlet, Return Inlet, Exhaust Inlet). `tolCheck.tolerancePairs(headers, sheet)`
  pairs Design Airflow with Final Reading on outlet sheets (`isOutletSheet`); Out of tolerance rows carry `where` (Area · Zone).
- Document folders named Older versions / Old / Superseded / Archive / Previous / Void are skipped (`is_old_copy`).

## Completion weights
- Overall % complete = Σ(work × unit %) / Σ(work) over every unit on the job (work per unit, Admin → Completion weights). Settings
  work_<typeKey> = how much work one unit is (blank = 1), work_unit = points | minutes (minutes per unit; totals shown in hours, `workText`; older "hours" reads as minutes;
  hours left shown to admins only: editor preview and Overview tile sub-line). Unit % = weighted_pct when the type has item weights, else required filled/required; units with
  nothing required are left out. Worker `hitlist/completion.py` (work_from_settings, complete_pct) writes Projects/History complete_pct on
  each sync; web `lib/completion.ts` (typeTotals → unit %s, jobProgress) is the same sum; `settings.saveWork` + `recalcCompletePcts` after
  changes. The category list (completion-categories.json, copy in the worker, a test checks they match) is now only headings; the old
  weight_<category> shares are no longer read.
- Item weights per type (AHUs first): Rules tab columns weight / weight_group (bundled in rules_seed.json; `hitlist set-weights TYPE`
  copies only the weights to the live tab; `set-weights new` does every type with no weights on the tab yet). Every type has
  bundled starter weights (AHU/RTU/VAV from the boss's sheets, the rest a starting point: main reading biggest, nameplate/design in "Unit Data"). A group (e.g. "Unit Data") counts as one item (weight = max of members, earned = share
  of its live members filled). Live = code P/R/O (in a group only P/R: a blank optional member doesn't hold it back); ignored/N/skipped items drop out and the rest scale to 100. Engine `weighted_pct` (unit and
  summary), web `lib/weights.ts` (`applyWeights` recomputes from the current Rules, `typePct`/`unitPct`). Admins edit work per unit and
  item weights on Admin → Completion weights (`WeightsEditor`: headings ▸ types (work box) ▸ items; add item / into a group /
  new group / remove; `lib/weightItems.ts`; POST /api/admin/weights {work?: {unit, perType}, types: typeKey → changed fields} → `rules.saveTypeWeights`,
  one `recalcCompletePcts`). The preview GET returns the project's fields + unit codes so the page computes the job % with the draft.

## Equipment on/off (per project)
- Sheet tab UnitsOff (project_number, path, off_by, off_at): one row per OFF parent = first part of a unit's Full Path
  (`top_of` / `topOf`). OFF leaves the parent and everything under it out; deficiencies and notes stay.
- Worker: results JSON sent to the website keeps every unit; `engine.active_only(results, store.units_off(key))` is what the
  Dashboard/History/Projects rows and complete_pct use. Web: `loadResults(key)` and `loadValues(key)` drop OFF units by default
  (`{ all: true }` = everything, used by the on/off card); results.units_off = {parents, items}. `lib/unitsOffCore.ts` (client-safe:
  activeOnly, parentRows, unitPctOf), `lib/unitsOff.ts` (load/save), POST /api/units-off (staff with edit, not customers) →
  `settings.recalcCompletePct(key)`. UI: `rules/UnitsOffCard.tsx` on a project's Rules tab; Overview labels the % "(active equipment only)".

## Customer punch responses
- Deficiencies tab columns Response (customers and admins set; RESPONSES in `lib/punchCore.ts`: fixed, in_progress, scheduled,
  need_info, disagree) and Notes (everyone but viewers; PFE replies). Sheet tab PunchActivity, append-only (project_number,
  item_key = `path||equipment#number`, kind response|note, value, by_email/name/company/role, at); latest response wins. Notes are edited/deleted by their author only: kinds note_edit/note_delete,
  value JSON {of: noteId(at|email), text?}; `foldActivity` applies them (shows "(edited)" / "Note removed").
  `lib/punch.ts` load/add, POST /api/punch. No emails: `PunchNotice` on Overview and Deficiencies shows the other side's
  updates from the last 7 days ("Name with Company"; Users column company, set on Admin → Users for customers).
  Monday email "Ready for retest" = open items (per the local results file) whose latest response is fixed (`summary.retest_counts`).

## Punch list report (BuildingStart PDF → Dropbox)
- Queue kind "report" (Deficiencies tab button `ReportButton.tsx`, staff only; POST/GET /api/report → `data.requestReport`/`reportJob`).
  Worker `runner.process_report_job`: sync first (`_refresh`), expected = Open/Recheck item numbers (`punchreport.active_ids`); none →
  done without a report. `buildingstart.download_deficiency_report` (`_open_project`, then `_report_center_download`: REPORTS →
  click "Project Deficiency Report" → the Download next to "Deficiency Report" (not Summary) → wait for a new "Deficiency Report" row with
  a "Mon D HH:MM" date in the reports list (reload every 45 s, 10 min max) → click it, download; screenshot + HTML to
  logs/buildingstart_debug on failure). `check_report`: the PDF's Issue IDs must equal expected, else ReportError, nothing saved.
  `save_report`: Deficiency Reports folder (created if missing) + "<name> TAB Deficiency Report MM-DD-YY.pdf" (`report_name`), then
  `_save_photos` and `_save_punch_list`. The Monday/Daily automatic emails (later) reuse this job.

## Punch list PDF download
- `photos.update_photos(..., send_pdf)` also sends the newest report PDF (when its hash changed, or once if never sent: local
  record pdf_sent) → POST /api/worker/report-pdf/{key}?name&date&hash&part&parts (3.5 MB pieces, joined on the last one) →
  `lib/reportPdf.ts` Blob reports/<key>/<id>.pdf + index.json (newest first; old PDFs kept for older email links).
  GET /api/punch-report/{key} (anyone who canSee, customers too) downloads the newest; Deficiencies tab "Download the punch list".

## Punch item photos
- Worker `hitlist/photos.py`: during each docs job (`runner._save_photos`, never fails the job) the newest PDF in Deficiency Reports
  (`newest_report`) is read when its content_hash changed: `extract_photos` matches each image to the "Issue ID: NNNN" above it
  (carries over to the next page; images used on several pages or in the header band = logo, skipped), JPEG ≤1200 px.
  Each new photo → POST /api/worker/photos/{key}?id=<sha1-20> (JPEG), then the manifest JSON {report, items: {number without
  leading zeros: [{id, captured}]}}; items not in the newest report keep earlier photos. Local record results/photos/<key>.json.
- Web `lib/photos.ts` (Blob photos/<key>/<id>.jpg + manifest.json, private), `lib/photosCore.ts` (normNumber, photoUrl),
  GET /api/photos/{key}/{id} (anyone who canSee the project, customers too). DeficiencyList thumbnails + `PhotoViewer`.

## Email sender (Outlook)
- Entra app "Hitlist" (single tenant), delegated Mail.Send + offline_access + User.Read; Vercel env MS_CLIENT_ID / MS_TENANT_ID /
  MS_CLIENT_SECRET (secret expires after 24 months). `lib/outlook.ts`: Connect my Outlook (/api/outlook/start → Microsoft →
  /api/outlook/callback, signed state + cookie), refresh token AES-GCM-encrypted (key from SESSION_SECRET) in Blob outlook/<hash>.json,
  `sendAs` = Graph /me/sendMail (copy in Sent Items). Settings mail_from = the admin whose Outlook sends Hitlist's emails (blank = Gmail);
  `lib/mail.ts` `sendMail` uses it and throws on refusal, except sign-in codes (`fallback: true` → Gmail). Admin → Settings "Email sender"
  card (`EmailSender.tsx`, POST /api/outlook/manage use|gmail|disconnect|test). The worker's Mailer posts to /api/worker/mail
  (x-worker-secret) and falls back to its own Gmail if that fails. Later: each tech connects for their own punch emails. Techs are NOT admins: their Connect my
  Outlook button must live on a page they can open (their account page / project Contacts tab), and /api/outlook/callback must
  send them back there, not to /admin/settings.

## Automatic punch emails
- Each project's tech sends from their own Outlook: My account page (/account, `MyOutlook.tsx`, staff) → /api/outlook/start?next=/account
  (cookie outlook_next; callback returns there). `lib/punchEmail.ts`: `senderFor(tech)` (Users by full/first name or email, staff,
  active), `senderStatus`, `setPunchMode`. Projects column punch_emails (blank = OFF, the default for all projects (Rick 2026-12-30: techs turn them on) | weekly | daily | followups), Contacts tab
  `PunchEmailsCard.tsx`, POST /api/punch-emails. Settings punch_emails_live = "on" is the company-wide master switch (off to start).
  Recipients = Contacts marked on list, each To or Cc.
- Worker `hitlist/punchmail.py` (`decide`: new items since the last sent email's item_ids → "new" (weekly/daily); Mondays, nothing
  new, ≥14 days, no customer PunchActivity in 7 days, something open not marked fixed, <4 follow-ups in a row → "followup";
  4 → flag; one per day; `next_run_day`, `due_text`). NO server syncs for emails (Rick: techs sync): after each sync
  `runner.update_punch_due` writes Projects punch_due (decision for the next run day, from the local results file).
  `runner.punch_tick` (every queue check): weekdays ≥5 AM once a day, for projects whose mode runs today, `_punch_decision` from the
  last sync; switch off → PunchEmails row would_send (no BuildingStart work); on → queue kind "punch". ≥7 AM `send_pending`.
  `process_punch_job` (no sync): `_download_report`, the report's Issue IDs are the current list (refuses if most are closed in the
  last sync = filter changed), decide again with them (nothing due → no email), `_save_report_files`, results/punch_pending/<key>.json,
  at/after 7 AM POST /api/worker/punch-email/{key}; after a send punch_due is recomputed. Sheet tab PunchEmails (status sent |
  failed | would_send | flag; views, viewed_by). Contacts tab card shows "Next: <punch_due>". Monday email (`summary.punch_notes` = ONE short line per project, `_punch_table`):
  techs get nothing while the master switch is off; when on, their projects that are on + one line naming their projects that are off
  (`_off_line`); admins get the table always. Rick: less is more in the techs' Monday email.
- Web `lib/punchSend.ts`: `sendPunchEmail` (sender = tech's Outlook, To/Cc from Contacts, PDF from `reportPdf` attached if ≤3 MB
  (Mail.Send only allows small attachments), `buildEmail`, logs every send), `linkToken`/`readToken` (HMAC of key+log id),
  `recordView`. Public /p/[token] (60 days; "Who's viewing?" = that email's contacts or a typed name, cookie hitlist_who_<key>; then the live list of open items
  (DeficiencyList with endpoint/photoSrc/extra props) where they set responses and notes without a sign-in: POST /p/[token]/punch (by_role customer,
  by_email = contact email or guest:<name>), GET /p/[token]/photo/[id]; /pdf, /view; the email's link is a table-cell button "Open the live deficiency list"),
  Contacts tab `PunchLogCard` (only status sent/failed; shown when there are some, or the project is on and the switch is on; would_send rows only feed the admins' Monday email) + "Send me a preview" in `PunchEmailsCard` (POST /api/punch-preview to yourself; logs a PunchEmails row status "preview", ignored everywhere except the card's setup checklist (green ✓ / red ✗: Outlook connected, Contacts added (≥1 on list as To), turned on for this project, preview sent, turned on company-wide); help text lives in `GettingStarted.tsx`), Admin → Settings `PunchSwitch`. 

## Project keys
- Projects can share a number (two sites on one contract). Each project's key is `project_id`, blank
  meaning "same as project_number"; a second site gets e.g. "99-083-2". URLs, Queue.project_number,
  Dashboard/Deficiencies/History/ProjectRules rows, results files and export folders all use the key.
- The worker searches BuildingStart by the real number; with several rows it opens the one whose name
  best matches the Hitlist name (`buildingstart.pick_project_row`).

## Rules engine facts
- Field codes: P filled, R required+missing, O optional+missing, - not applicable.
- Missing = blank, or only `?`/`` ` `` (BuildingStart's "can't calculate yet" marker).
- N/A entries (-, --, dashes, na, n/a, nd, n/d, none; any case, spaces/dots ignored) = code N:
  answered, left out of the counts. `?` is still missing, and so is `0` (`engine.is_zero`: BuildingStart fills calculated
  fields like Average Reading / Actual Total Flow with 0 before readings; Rick: a 0 never counts as done), except fields named/columned "Offset"
  (`engine.ZERO_COUNTS`: sensor calibration offsets, 0 = none needed). A 0 design = blank design.
- Design/Actual pairs (matched by name: "Design X" / "Actual X", 112 in the default rules): a completely blank Design skips
  both fields (unit doesn't have it); a "-" Design still requires the Actual.
- A field may list several columns (three-phase readings): filled if ANY has a value.
- Conditions: `equals` (spaces ignored, so "BeltDrive" = "Belt Drive"), `gt`, or `filled` (column has a value;
  coil air velocities only count when Airside Face Area is filled in).
- Rules: the Rules tab is the company default (admins edit). `update-rules TYPE [--statuses]` copies a type from
  the bundled seed; with the same field count it pairs fields by position, so renames carry over (and to ProjectRules);
  new fields are appended, or with --statuses the type is rewritten to match the seed exactly. `add-field TYPE "Label" --column COL
  [--status]` adds one field to the live Rules tab (and nothing else), `add-field TYPE --from-bundled` adds the bundled fields whose column the
  type doesn't use yet; `move-field TYPE "field" --after "other"` reorders (names: exact, start, or words in them);
  export columns match by `engine.col_key` (NFKC, ∆=Δ, spaces, case). ProjectRules holds one project's
  required/optional/ignore changes (anyone edits, on the project's Rules tab); blank status = default.
  The worker applies them per project (`store.apply_overrides`).
- The "Electric Coil" sheet feeds two types: under a Terminal Unit = VAV electric heat, else EDH sub-item.

## What's new
- Every change a tech or admin would notice gets a plain-English entry in `web/content/whats-new.json`
  (date, audience "all" or "admins", title, one-line text). The Monday email shows the 10 newest (link to the rest); the Help
  page and Admin → What's new show the list. No client names in entries.

## Wording
- Users see "deficiency list", "deficiency emails", "deficiencies" (Rick, 2026-12-17), never "punch list/emails/items". Code names
  (punch*, PunchEmails tab, /api/punch-*) stay as they are.

## Workflow
- Rick chose to have changes pushed straight to `main`.
- Run `python -m pytest` in `worker/` before pushing.
