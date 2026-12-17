"""The worker loop: take the next refresh request, export, check, save, email."""

from __future__ import annotations

from datetime import date, datetime

import inspect
import json
import logging
import threading
import time
from pathlib import Path
from typing import Any, Callable

from .config import Settings
from .engine import active_only, check_project, dashboard_rows, gap_check
from .export_reader import read_export
from .exporter import ExportError, run_export
from .mailer import Mailer, esc
from .completion import complete_pct, work_from_settings
from .rules import load_rules
from .store import DONE, FAILED, RUNNING, HitlistStore, apply_overrides, now_iso

log = logging.getLogger("hitlist")

# export_fn(project) or export_fn(project, step) -> path of the downloaded xlsx
ExportFn = Callable[..., Path]
StepFn = Callable[[str], None]


def default_export_fn(settings: Settings) -> ExportFn:
    if settings.export_command:
        def command(project: str, step: StepFn = lambda m: None, **_: Any) -> Path:
            step("Downloading export")
            return run_export(settings.export_command, project, settings.export_dir,
                              settings.export_timeout_minutes)
        return command

    def builtin(project: str, step: StepFn = lambda m: None, name: str = "", folder: str = "") -> Path:
        from .buildingstart import download_project_xlsx

        def status(m: str) -> None:
            log.info("[BuildingStart] %s", m)
            step(m)
        try:
            return download_project_xlsx(project, settings.export_dir / (folder or project),
                                         settings.buildingstart_username, settings.buildingstart_password,
                                         settings.browser_session_dir,
                                         download_timeout_minutes=settings.export_timeout_minutes,
                                         status=status, project_name=name)
        except Exception as exc:  # noqa: BLE001 - surface as an export failure (retried once)
            raise ExportError(str(exc)) from exc
    return builtin


def process_next(store: HitlistStore, settings: Settings, mailer: Mailer,
                 export_fn: ExportFn | None = None) -> bool:
    """Handle one queued refresh. Returns False when the queue is empty."""
    job = store.next_job()
    if job is None:
        return False
    if job.get("kind") == "docs":
        process_docs_job(store, settings, job)
        return True
    if job.get("kind") == "report":
        process_report_job(store, settings, job, export_fn or default_export_fn(settings))
        return True
    if job.get("kind") == "punch":
        process_punch_job(store, settings, job, export_fn or default_export_fn(settings))
        return True
    export_fn = export_fn or default_export_fn(settings)
    number = job["project_number"]
    store.set_job(job, status=RUNNING, started_at=now_iso(), message="Starting")
    log.info("Refreshing %s (requested by %s)", number, job["requested_by"])
    project = store.project(number)
    step = _stepper(store, job)
    try:
        if project is None:
            raise ExportError(f"Project {number} is not on the Projects list")
        results = _refresh(store, settings, number, export_fn, step, project,
                           by=_who(store, job.get("requested_by", "")))
    except Exception as exc:  # noqa: BLE001 - any failure is reported, the loop keeps going
        log.exception("Refresh of %s failed", number)
        message = friendly_error(exc, job.get("message", ""))[:500]
        store.set_job(job, status=FAILED, finished_at=now_iso(), message=message)
        if project is not None:
            store.update_project(number, last_sync_status=f"failed: {message[:100]}")
        _email_failure(store, settings, mailer, job, project, message,
                       detail=f"{type(exc).__name__}: {exc}"[:500])
        return True

    store.set_job(job, status=DONE, finished_at=now_iso(), message="ok")
    if results.get("website_problem"):
        _email_website_problem(settings, mailer, job, project, results["website_problem"])
    elif results.get("values_problem"):
        _email_website_problem(settings, mailer, job, project, results["values_problem"], what="values")
    queue_docs_update(store, settings, number, job.get("requested_by", ""))
    return True


# ---- deficiency report (deficiency list PDF) -------------------------------------------------------
def default_report_fn(settings: Settings):
    def build(number: str, name: str, step: StepFn, out_dir: Path) -> Path:
        from .buildingstart import download_deficiency_report
        return download_deficiency_report(number, out_dir, settings.buildingstart_username, settings.buildingstart_password,
                                          settings.browser_session_dir, status=step, project_name=name,
                                          debug_dir=Path("logs") / "buildingstart_debug")
    return build


def _build_report(store: HitlistStore, settings: Settings, number: str, project: dict[str, str], expected: set[str],
                  step: StepFn, report_fn=None, dbx=None, day: date | None = None) -> dict[str, str]:
    """BuildingStart builds the Deficiency Report; it must list exactly `expected`; then it goes to the project's
    Dropbox Deficiency Reports folder and (with its photos) to the website. Returns {name, report_id}."""
    from .dropbox import Dropbox
    from .punchreport import check_report, report_name, save_report
    out_dir = settings.export_dir / number.replace("/", "_") / "reports"
    pdf = (report_fn or default_report_fn(settings))(project.get("project_number") or number, project.get("name", ""),
                                                     step, out_dir)
    step("Checking the report")
    check_report(pdf, expected)
    step("Saving the report to Dropbox")
    dbx = dbx or Dropbox(settings.dropbox_app_key, settings.dropbox_app_secret, settings.dropbox_refresh_token)
    dbx.use_team_space()
    folder = _project_folder(store, settings, dbx, number, project)
    name = report_name(project.get("name", ""), day or date.today())
    saved = save_report(dbx, folder, pdf, name)
    _save_photos(settings, number, dbx, folder, step)
    _save_punch_list(store, number, dbx, folder)
    h = str(saved.get("content_hash", ""))
    return {"name": saved.get("name", name), "report_id": "".join(c for c in h if c in "0123456789abcdef")[:24]}


def process_report_job(store: HitlistStore, settings: Settings, job: dict[str, str], export_fn: ExportFn,
                       report_fn=None, dbx=None, day: date | None = None) -> None:
    """Sync the project, have BuildingStart build its Deficiency Report, check that it lists exactly the Open and
    Recheck items, and add it to the project's Dropbox Deficiency Reports folder (photos follow from it)."""
    from .dropbox import DropboxError
    from .documents import DocsError
    from .punchreport import ReportError, active_ids

    number = job["project_number"]
    store.set_job(job, status=RUNNING, started_at=now_iso(), message="Syncing first")
    step = _stepper(store, job)
    project = store.project(number)
    try:
        if project is None:
            raise ReportError(f"Project {number} is not on the Projects list")
        if not settings.dropbox_ready:
            raise ReportError("Dropbox isn't set up on the server yet (python -m hitlist dropbox-setup)")
        results = _refresh(store, settings, number, export_fn, step, project, by=_who(store, job.get("requested_by", "")))
        expected = active_ids(results)
        if not expected:
            store.set_job(job, status=DONE, finished_at=now_iso(), message="No Open or Recheck items, so no report was made")
            return
        saved = _build_report(store, settings, number, project, expected, step, report_fn, dbx, day)
        n = len(expected)
        store.set_job(job, status=DONE, finished_at=now_iso(),
                      message=f"Saved {saved['name']} to Dropbox ({n} item{'s' if n != 1 else ''})")
    except Exception as exc:  # noqa: BLE001 - shown on the website; the worker keeps going
        log.exception("Deficiency report for %s failed", number)
        if isinstance(exc, (ReportError, DocsError, DropboxError)):
            message = str(exc)
        elif isinstance(exc, ExportError):
            message = "The sync before the report failed: " + friendly_error(exc, job.get("message", ""))
        else:
            detail = str(exc).split("\n")[0][:250] or type(exc).__name__
            message = (f"Building the report in BuildingStart failed at \"{job.get('message', '')}\": {detail}. "
                       f"A screenshot was saved on the server in logs/buildingstart_debug.")
        store.set_job(job, status=FAILED, finished_at=now_iso(), message=message[:500])


# ---- automatic deficiency emails ------------------------------------------------------------------
def _setting(store: HitlistStore, name: str) -> str:
    try:
        return next((r.get("value", "") for r in store.rows("Settings") if r.get("setting") == name), "")
    except Exception:  # noqa: BLE001 - tab missing
        return ""


def _rows(store: HitlistStore, tab: str) -> list[dict[str, str]]:
    try:
        return store.rows(tab)
    except Exception:  # noqa: BLE001 - tab not created yet
        return []


def _pending_dir(settings: Settings) -> Path:
    return settings.results_dir / "punch_pending"


def process_punch_job(store: HitlistStore, settings: Settings, job: dict[str, str], export_fn: ExportFn,
                      report_fn=None, dbx=None, now: datetime | None = None, send=None) -> None:
    """Monday (or daily) deficiency email check for one project: sync, decide (punchmail.decide), and when an email is
    due build the report and get it ready to send at 7 AM. While the master switch is off, only note what would go."""
    from .dropbox import DropboxError
    from .documents import DocsError
    from .photos import norm_number
    from .punchmail import SEND_HOUR, customer_active, decide, mode_of
    from .punchreport import ReportError, active_ids

    number = job["project_number"]
    now = now or datetime.now().astimezone()
    store.set_job(job, status=RUNNING, started_at=now_iso(), message="Syncing for the deficiency email")
    step = _stepper(store, job)
    project = store.project(number)
    try:
        if project is None:
            raise ReportError(f"Project {number} is not on the Projects list")
        results = _refresh(store, settings, number, export_fn, step, project, by="server")
        current = active_ids(results)
        fixed = {norm_number(k.rsplit("#", 1)[-1]) for k, v in store.punch_responses().get(number, {}).items() if v == "fixed"}
        log_rows = [r for r in _rows(store, "PunchEmails") if r.get("project_number") == number]
        d = decide(mode_of(project), now.date(), current, fixed, log_rows,
                   customer_active(_rows(store, "PunchActivity"), number, now))
        base = {"project_number": number, "id": now.strftime("%Y%m%d%H%M%S") + number[-4:], "sent_at": now_iso(),
                "item_ids": ",".join(sorted(current, key=lambda x: int(x) if x.isdigit() else 0)), "items": len(current)}
        if d.kind is None:
            if d.flag:
                store.append("PunchEmails", [{**base, "kind": "followup", "status": "flag", "message": d.reason}])
            store.set_job(job, status=DONE, finished_at=now_iso(), message=f"No deficiency email: {d.reason}")
            return
        new_ids = ",".join(sorted(d.new_ids, key=lambda x: int(x) if x.isdigit() else 0))
        if _setting(store, "punch_emails_live") != "on":
            store.append("PunchEmails", [{**base, "kind": d.kind, "status": "would_send", "new_ids": new_ids,
                                          "message": f"Would have sent ({d.reason}); automatic deficiency emails are off"}])
            store.set_job(job, status=DONE, finished_at=now_iso(), message=f"Would send a {d.kind} deficiency email (switched off)")
            return
        saved = _build_report(store, settings, number, project, current, step, report_fn, dbx, now.date())
        pending = {"project": number, "kind": d.kind, "item_ids": base["item_ids"], "new_ids": new_ids,
                   "report_id": saved["report_id"], "report_name": saved["name"], "day": now.date().isoformat()}
        _pending_dir(settings).mkdir(parents=True, exist_ok=True)
        (_pending_dir(settings) / f"{number.replace('/', '_')}.json").write_text(json.dumps(pending), encoding="utf-8")
        msg = f"Deficiency email ready ({d.reason}); it goes out at 7 AM"
        if now.hour >= SEND_HOUR:
            send_pending(store, settings, now, send)
            msg = f"Deficiency email sent ({d.reason})"
        store.set_job(job, status=DONE, finished_at=now_iso(), message=msg)
    except Exception as exc:  # noqa: BLE001 - noted for the Monday email; the worker keeps going
        log.exception("Deficiency email check for %s failed", number)
        message = str(exc) if isinstance(exc, (ReportError, DocsError, DropboxError)) else friendly_error(exc, job.get("message", ""))
        store.set_job(job, status=FAILED, finished_at=now_iso(), message=message[:500])
        try:
            store.append("PunchEmails", [{"project_number": number, "id": now.strftime("%Y%m%d%H%M%S") + number[-4:],
                                          "kind": "new", "status": "failed", "sent_at": now_iso(), "message": message[:300]}])
        except Exception:  # noqa: BLE001
            pass


def send_pending(store: HitlistStore, settings: Settings, now: datetime | None = None, send=None) -> int:
    """At 7 AM (or right away after 7): hand each ready deficiency email to the website, which sends it from the tech's
    Outlook and logs it. A ready email from an earlier day is dropped (the next run makes a fresh one)."""
    now = now or datetime.now().astimezone()
    folder = _pending_dir(settings)
    if not folder.exists():
        return 0
    send = send or _website_send(settings)
    n = 0
    for f in sorted(folder.glob("*.json")):
        try:
            p = json.loads(f.read_text(encoding="utf-8"))
        except ValueError:
            f.unlink(missing_ok=True)
            continue
        if p.get("day") != now.date().isoformat():
            f.unlink(missing_ok=True)
            continue
        try:
            result = send(p)
            log.info("Deficiency email for %s: %s", p["project"], result)
            f.unlink(missing_ok=True)
            n += 1
        except Exception:  # noqa: BLE001 - website unreachable: try again at the next check
            log.warning("Could not hand the deficiency email for %s to the website", p.get("project"), exc_info=True)
    return n


def _website_send(settings: Settings):
    import requests

    def send(p: dict) -> str:
        url = app_url(settings)
        r = requests.post(f"{url}/api/worker/punch-email/{p['project']}", json=p, timeout=180,
                          headers={"x-worker-secret": settings.worker_secret})
        if r.status_code >= 500 and "status" not in r.text:
            r.raise_for_status()
        return r.json().get("status", r.text[:200])
    return send


def punch_tick(store: HitlistStore, settings: Settings, now: datetime | None = None) -> int:
    """Called every queue check. From 5 AM on weekdays: queue the day's deficiency email checks (once a day).
    From 7 AM: send what's ready. Returns how many checks were queued."""
    from .punchmail import BUILD_HOUR, SEND_HOUR, runs_today, mode_of
    from .store import project_key
    now = now or datetime.now().astimezone()
    if now.weekday() >= 5:
        return 0
    state_file = settings.results_dir / "punch_state.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {}
    queued = 0
    today = now.date().isoformat()
    if now.hour >= BUILD_HOUR and state.get("queued") != today:
        active = {j["project_number"] for j in _rows(store, "Queue") if j.get("kind") == "punch" and j.get("status") in ("queued", "running")}
        for p in store.rows("Projects"):
            key = project_key(p)
            if (p.get("status", "") or "active").lower() in ("archived", "deleted") or not p.get("last_sync"):
                continue
            if runs_today(mode_of(p), now.date()) and key not in active:
                store.request_refresh(key, "server", kind="punch")
                queued += 1
        settings.results_dir.mkdir(parents=True, exist_ok=True)
        state_file.write_text(json.dumps({**state, "queued": today}), encoding="utf-8")
        log.info("Queued %s deficiency email check(s)", queued)
    if now.hour >= SEND_HOUR:
        send_pending(store, settings, now)
    return queued


# ---- project documents (Dropbox) ------------------------------------------------------------
def queue_docs_update(store: HitlistStore, settings: Settings, number: str, by: str) -> None:
    """After a sync, also check the project's Dropbox documents (only changed files are read).
    It goes in the queue, so other people's waiting syncs still run first."""
    if not settings.dropbox_ready:
        return
    try:
        if not any(j.get("kind") == "docs" and j["project_number"] == number and j["status"] == "queued"
                   for j in store.rows("Queue")):
            store.request_refresh(number, by or "server", kind="docs")
    except Exception:  # noqa: BLE001 - never fail a finished sync over this
        log.warning("Could not queue the document update for %s", number, exc_info=True)


def process_docs_job(store: HitlistStore, settings: Settings, job: dict[str, str], dbx=None) -> None:
    """Find (or re-find) the project's Dropbox folder, read its documents and send the index to the website."""
    from .documents import DocsError, documents_folder, dropbox_path_from, find_project_folder, update_documents
    from .dropbox import Dropbox, DropboxError

    number = job["project_number"]
    store.set_job(job, status=RUNNING, started_at=now_iso(), message="Looking for the Dropbox folder")
    step = _stepper(store, job)
    project = store.project(number)
    try:
        if project is None:
            raise DocsError(f"Project {number} is not on the Projects list")
        if not settings.dropbox_ready:
            raise DocsError("Dropbox isn't set up on the server yet (python -m hitlist dropbox-setup)")
        dbx = dbx or Dropbox(settings.dropbox_app_key, settings.dropbox_app_secret, settings.dropbox_refresh_token)
        dbx.use_team_space()
        folder = _project_folder(store, settings, dbx, number, project)

        settings.docs_dir.mkdir(parents=True, exist_ok=True)
        local = settings.docs_dir / f"{number}.json"
        previous = json.loads(local.read_text(encoding="utf-8")) if local.exists() else None
        if previous and previous.get("folder", {}).get("id") != folder["id"]:
            previous = None                         # a different folder now: read everything again
        manifest = update_documents(dbx, folder, number, previous, _docs_uploader(settings, number), step,
                                    now=now_iso())
        local.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        _save_punch_list(store, number, dbx, folder)
        _save_photos(settings, number, dbx, folder, step)
        n = len(manifest["files"])
        status = f"ok: {n} file{'s' if n != 1 else ''}" + (f", {len(manifest['skipped'])} skipped" if manifest["skipped"] else "")
        store.update_project(number, docs_updated=now_iso(), docs_status=status)
        store.set_job(job, status=DONE, finished_at=now_iso(), message="ok")
    except Exception as exc:  # noqa: BLE001 - reported on the website; the worker keeps going
        log.exception("Document update for %s failed", number)
        message = str(exc) if isinstance(exc, (DocsError, DropboxError)) else f"Something went wrong ({type(exc).__name__})"
        store.set_job(job, status=FAILED, finished_at=now_iso(), message=message[:500])
        if project is not None:
            try:
                store.update_project(number, docs_status=f"failed: {message[:150]}")
            except Exception:  # noqa: BLE001
                pass


def _project_folder(store: HitlistStore, settings: Settings, dbx, number: str, project: dict[str, str]) -> dict:
    """The project's documents folder in Dropbox: the saved one, a pasted path, or found by job number and name."""
    from .documents import DocsError, documents_folder, dropbox_path_from, find_project_folder
    from .dropbox import DropboxError
    folder = None
    if project.get("dropbox_id"):
        try:
            folder = dbx.metadata(project["dropbox_id"])
        except DropboxError:
            folder = None                       # moved out of reach or deleted: look again below
    if folder is None and project.get("dropbox_path", "").strip():
        path = dropbox_path_from(project["dropbox_path"])
        try:
            folder = dbx.metadata(path)
        except DropboxError:
            raise DocsError(f"No Dropbox folder at {path}. Choose it with Set folder on the project's AI Tools tab.")
    if folder is None:
        real = project.get("project_number") or number
        taken = _taken_folders(dbx, store.rows("Projects"), project)
        folder = find_project_folder(dbx, settings.dropbox_tech_folder, real, project.get("name", ""), taken,
                                     project.get("tech", ""))
        if folder is None:
            raise DocsError(f"No folder starting with {project.get('project_number') or number} in the "
                            f"technician folders. Choose it with Set folder on the project's AI Tools tab.")
    if folder.get(".tag") != "folder":
        raise DocsError("That Dropbox path is a file, not a folder.")
    folder = documents_folder(dbx, folder, project.get("name", ""))
    store.update_project(number, dropbox_id=folder["id"], dropbox_path=folder.get("path_display", ""))
    return folder


def _taken_folders(dbx, projects: list[dict[str, str]], project: dict[str, str]) -> set[str]:
    """Folders already linked to the other projects with this job number. A shared job folder that holds one
    folder per site doesn't count: each project then gets its own site folder inside it."""
    from .documents import _is_project_level
    from .dropbox import DropboxError
    out = set()
    for o in projects:
        if o.get("dropbox_id") and o.get("project_number") == project.get("project_number") and o["_row"] != project["_row"]:
            try:
                if not _is_project_level(dbx, dbx.metadata(o["dropbox_id"])):
                    continue
            except DropboxError:
                continue
            out.add(o["dropbox_id"])
    return out


def _save_photos(settings: Settings, number: str, dbx, folder: dict, step=None) -> None:
    """Deficiency photos from the newest deficiency report PDF, for the Deficiencies tab. Never fails the update."""
    import requests
    from .photos import update_photos
    url = app_url(settings)
    if not url or not settings.worker_secret:
        return
    headers = {"x-worker-secret": settings.worker_secret}

    def send_photo(pid: str, jpeg: bytes) -> None:
        r = requests.post(f"{url}/api/worker/photos/{number}", params={"id": pid}, data=jpeg, timeout=120,
                          headers={**headers, "content-type": "image/jpeg"})
        r.raise_for_status()

    def send_manifest(m: dict) -> None:
        r = requests.post(f"{url}/api/worker/photos/{number}", json=m, timeout=60, headers=headers)
        r.raise_for_status()

    def send_pdf(pdf: bytes, meta: dict) -> None:
        size = 3_500_000                         # under Vercel's 4.5 MB request limit
        pieces = [pdf[i:i + size] for i in range(0, len(pdf), size)] or [b""]
        for n, piece in enumerate(pieces, start=1):
            r = requests.post(f"{url}/api/worker/report-pdf/{number}", params={**meta, "part": n, "parts": len(pieces)},
                              data=piece, timeout=180, headers={**headers, "content-type": "application/pdf"})
            r.raise_for_status()
    try:
        if step:
            step("Checking the deficiency report for photos")
        msg = update_photos(dbx, folder, settings.results_dir / "photos" / f"{number}.json", send_photo, send_manifest,
                            send_pdf)
        log.info("Photos for %s: %s", number, msg)
    except Exception:  # noqa: BLE001
        log.warning("Could not send the deficiency list photos for %s", number, exc_info=True)


def _save_punch_list(store: HitlistStore, number: str, dbx, folder: dict) -> None:
    """Record the newest file in the project's Deficiency Reports folder (the last deficiency list sent)."""
    from .documents import last_punch_list
    try:
        punch = last_punch_list(dbx, folder)
    except Exception:  # noqa: BLE001 - never fail the document update over this
        log.warning("Could not check the Deficiency Reports folder for %s", number, exc_info=True)
        return
    p = store.project(number) or {}
    new = {"punch_sent": (punch or {}).get("date", ""), "punch_file": (punch or {}).get("name", "")}
    if any(p.get(k, "") != v for k, v in new.items()):
        store.update_project(number, **new)


def refresh_punch_lists(store: HitlistStore, settings: Settings, dbx=None) -> int:
    """Before the Monday email: check every active project's Deficiency Reports folder, so the date is current
    even if nobody synced. Projects not linked to a folder yet are matched by job number and name (and linked).
    Returns how many projects were checked. Problems are logged and skipped; the email still goes out."""
    from .documents import DocsError, documents_folder, folder_index, pick_project_folder
    from .dropbox import Dropbox, DropboxError
    if not settings.dropbox_ready:
        return 0
    try:
        dbx = dbx or Dropbox(settings.dropbox_app_key, settings.dropbox_app_secret, settings.dropbox_refresh_token)
        dbx.use_team_space()
        index = None
        projects = store.rows("Projects")
    except Exception:  # noqa: BLE001
        log.warning("Could not reach Dropbox for the deficiency list dates", exc_info=True)
        return 0
    checked = 0
    for p in projects:
        if p.get("status", "").lower() in ("archived", "deleted"):
            continue
        key = p.get("project_id") or p["project_number"]
        try:
            folder = None
            if p.get("dropbox_id"):
                try:
                    folder = dbx.metadata(p["dropbox_id"])
                except DropboxError:
                    folder = None
            if folder is None:
                if index is None:
                    index = folder_index(dbx, settings.dropbox_tech_folder)
                taken = _taken_folders(dbx, projects, p)
                folder = pick_project_folder(index, p["project_number"], p.get("name", ""), taken, p.get("tech", ""))
                if folder is None:
                    continue
            site = documents_folder(dbx, folder, p.get("name", ""))
            if site["id"] != p.get("dropbox_id"):
                store.update_project(key, dropbox_id=site["id"], dropbox_path=site.get("path_display", ""))
            folder = site
            _save_punch_list(store, key, dbx, folder)
            checked += 1
        except (DocsError, DropboxError) as exc:
            log.info("Deficiency list date skipped for %s: %s", key, exc)
        except Exception:  # noqa: BLE001
            log.warning("Deficiency list date failed for %s", key, exc_info=True)
    return checked


def _docs_uploader(settings: Settings, number: str):
    """Send one gzipped part of the document index to the website (stored in Vercel Blob)."""
    import requests
    url = app_url(settings)
    if not url or not settings.worker_secret:
        from .documents import DocsError
        raise DocsError("APP_URL / WORKER_SECRET aren't set in the server's .env")

    def upload(part: str, body: bytes) -> None:
        r = requests.post(f"{url}/api/worker/docs/{number}", params={"part": part}, data=body, timeout=180,
                          headers={"x-worker-secret": settings.worker_secret, "content-type": "application/gzip"})
        if not r.ok:
            from .documents import DocsError
            raise DocsError(f"The website didn't accept the document index ({r.status_code}): {r.text[:150]}")
    return upload


def friendly_error(exc: BaseException, step: str = "") -> str:
    """Turn an exception into a message people can act on. The technical detail stays in the log."""
    text = str(exc).strip()
    name = type(exc).__name__
    where = f" while {step[0].lower() + step[1:]}" if step and step not in ("ok", "Starting") else ""
    low = text.lower()
    if isinstance(exc, ExportError) and ("not found in buildingstart" in low or "not on the projects list" in low):
        return text                                             # already plain English
    if "not found in buildingstart" in low:
        return text
    if "timeout" in name.lower() or "timed out" in low or "timeout" in low:
        return f"BuildingStart took too long to respond{where}. Try again; if it keeps happening, check that BuildingStart is up."
    if "login" in low or "password" in low or "buildingstart_username" in low:
        return "Couldn't log in to BuildingStart. Check the BuildingStart username and password in the server's .env file."
    if "net::" in low or "connection" in low or "name resolution" in low or "getaddrinfo" in low:
        return f"The server couldn't reach the internet{where}. Check its network connection and try again."
    if "google sheets error" in low or "sheets.googleapis" in low:
        return "The server couldn't update the Google Sheet. Try again in a few minutes."
    if step in ("Reading export", "Checking rules") or name in ("BadZipFile", "InvalidFileException", "KeyError", "ValueError"):
        return (f"The BuildingStart export couldn't be read{where} (it may contain a value the checker "
                "doesn't understand). Rick has been sent the details.")
    if isinstance(exc, ExportError):
        return f"The BuildingStart export failed{where}: {text}"
    return f"Something went wrong{where}. Rick has been sent the details."


def _stepper(store: HitlistStore, job: dict[str, str]) -> StepFn:
    """Write what the worker is doing to the job's message so the website can show it."""
    def step(message: str) -> None:
        if job.get("message") == message:
            return
        try:
            store.set_job(job, message=message)
        except Exception:  # noqa: BLE001 - a status update must never break the sync
            log.warning("Could not update the job status to %r", message)
    return step


def _call_export(export_fn: ExportFn, number: str, step: StepFn, name: str = "", folder: str = "") -> Path:
    try:
        params = inspect.signature(export_fn).parameters
    except (TypeError, ValueError):
        params = {}
    has_kw = any(p.kind == p.VAR_KEYWORD for p in params.values())
    kwargs = {k: v for k, v in (("name", name), ("folder", folder)) if has_kw or k in params}
    return export_fn(number, step, **kwargs) if len(params) >= 2 else export_fn(number)


def _weights(store: HitlistStore) -> dict[str, float]:
    """Work per unit from the Settings tab (Admin -> Completion weights); types not set count 1."""
    try:
        settings = {r.get("setting", ""): r.get("value", "") for r in store.rows("Settings")}
    except Exception:  # noqa: BLE001 - tab missing or unreadable: defaults
        settings = {}
    return work_from_settings(settings)


def _who(store: HitlistStore, email: str) -> str:
    """The name of whoever pressed Sync (from Users), else their email; "server" stays "server"."""
    email = (email or "").strip()
    if not email or "@" not in email:
        return email or "server"
    try:
        u = next((u for u in store.rows("Users") if u.get("email", "").strip().lower() == email.lower()), None)
    except Exception:  # noqa: BLE001 - a name is nice to have; never fail a sync over it
        u = None
    return (u or {}).get("name", "").strip() or email


def _refresh(store: HitlistStore, settings: Settings, number: str, export_fn: ExportFn,
             step: StepFn = lambda m: None, project: dict[str, str] | None = None, by: str = "") -> dict[str, Any]:
    # `number` is the project's key (usually its number). BuildingStart is searched by the real
    # project number, and by name when two projects share a number.
    bs_number = (project or {}).get("project_number") or number
    bs_name = (project or {}).get("name", "")
    try:
        path = _call_export(export_fn, bs_number, step, name=bs_name, folder=number)
    except ExportError as exc:
        log.warning("Export failed once for %s, retrying", number)
        step("Export failed, trying again")
        path = _call_export(export_fn, bs_number, step, name=bs_name, folder=number)

    step("Reading export")
    export = read_export(path)
    step("Checking rules")
    rules_dict = store.load_rules_dict()
    if rules_dict is None:
        rules_dict = json.loads((Path(__file__).parent / "data" / "rules_seed.json").read_text(encoding="utf-8"))
    rules = load_rules(apply_overrides(rules_dict, store.project_rule_overrides(number)))
    results = check_project(export, rules, project_number=number)

    settings.results_dir.mkdir(parents=True, exist_ok=True)
    result_file = settings.results_dir / f"{number}.json"
    previous = json.loads(result_file.read_text(encoding="utf-8")) if result_file.exists() else None
    results["gap_flags"] = gap_check(previous, results)
    result_file.write_text(json.dumps(results, ensure_ascii=False, default=str), encoding="utf-8")
    step("Saving results")
    website_problem = _publish(settings, number, results)

    step("Updating dashboard")
    # The website gets every unit (its Equipment on/off list needs them all); the Sheet, % complete and emails count
    # only the equipment that's ON for this project.
    counted = active_only(results, store.units_off(number))

    stamp = now_iso()
    store.replace_for_project("Dashboard", number,
                              [{**r, "updated_at": stamp} for r in dashboard_rows(counted)])
    d = results["deficiency_summary"]
    groups = [("status", d["by_status"]), ("open_priority", d["open_by_priority"]),
              ("open_role", d["open_by_role"]), ("open_contact", d["open_by_contact"])]
    store.replace_for_project("Deficiencies", number, [
        {"project_number": number, "group": g, "value": v, "count": c, "updated_at": stamp}
        for g, counts in groups for v, c in counts.items()])
    s = counted["summary"]
    open_high = d["open_by_priority"].get("High", 0)
    complete = complete_pct(counted, _weights(store))
    store.append("History", [{"project_number": number, "synced_at": stamp, "fields_pct": s["fields_pct"],
                              "units_pct": s["units_pct"], "units": s["units"],
                              "open_deficiencies": d["open"], "open_high": open_high, "synced_by": by,
                              "complete_pct": complete}])
    store.update_project(number, last_sync=stamp, last_sync_status="ok", fields_pct=s["fields_pct"],
                         units_pct=s["units_pct"], units=s["units"], open_deficiencies=d["open"],
                         open_high=open_high, gap_flags=len(results["gap_flags"]), last_sync_by=by,
                         complete_pct=complete)
    step("Sending BuildingStart values")
    values_problem = send_project_values(store, settings, number, export, stamp)
    if website_problem:
        results["website_problem"] = website_problem
    if values_problem:
        results["values_problem"] = values_problem
    return results


def send_project_values(store: HitlistStore, settings: Settings, number: str, export, stamp: str,
                        force: bool = False, upload=None) -> str:
    """Send the project's BuildingStart values to the website (skipped when unchanged) and note the result
    in the Projects tab (values_updated, values_status). Returns "" or the problem."""
    from .values import ValuesError, send_values, status_text
    try:
        result = send_values(export, number, stamp, settings.results_dir / "values",
                             upload or _values_uploader(settings, number), force=force)
    except Exception as exc:  # noqa: BLE001 - the sync itself still counts as done
        problem = str(exc) if isinstance(exc, ValuesError) else f"{type(exc).__name__}: {str(exc)[:200]}"
        log.warning("BuildingStart values for %s not confirmed: %s", number, problem)
        store.update_project(number, values_status=f"failed: {problem[:200]}")
        return problem
    store.update_project(number, values_updated=stamp, values_status=status_text(result))
    return ""


def _values_uploader(settings: Settings, number: str):
    """POST the gzipped values; the website replies with the units and values it counted."""
    import requests
    from .values import ValuesError
    url = app_url(settings)
    if not url or not settings.worker_secret:
        raise ValuesError("APP_URL / WORKER_SECRET aren't set in the server's .env")

    def upload(body: bytes) -> dict[str, Any]:
        r = requests.post(f"{url}/api/worker/values/{number}", data=body, timeout=180,
                          headers={"x-worker-secret": settings.worker_secret, "content-type": "application/gzip"})
        if not r.ok:
            raise ValuesError(f"the website didn't accept them ({r.status_code}): {r.text[:150]}")
        try:
            return r.json()
        except ValueError as exc:
            raise ValuesError("the website's reply wasn't readable") from exc
    return upload


def app_url(settings: Settings) -> str:
    url = (settings.app_url or "").strip().rstrip("/")
    if url and not url.startswith(("http://", "https://")):
        url = "https://" + url
    return url


def publish(settings: Settings, number: str, results: dict[str, Any] | str) -> str:
    """Hand the results file to the web app (which stores it in Vercel Blob).

    Returns "" on success, otherwise a plain-English reason (the sync itself still counts as done).
    """
    url = app_url(settings)
    if not url:
        return "APP_URL is not set in the server's .env file"
    if not settings.worker_secret:
        return "WORKER_SECRET is not set in the server's .env file"
    import requests
    body = results if isinstance(results, str) else json.dumps(results, ensure_ascii=False, default=str)
    target = f"{url}/api/worker/results/{number}"
    try:
        r = requests.post(target, data=body.encode("utf-8"), timeout=120,
                          headers={"x-worker-secret": settings.worker_secret,
                                   "content-type": "application/json"})
    except Exception as exc:  # noqa: BLE001
        return f"could not reach {url} ({exc.__class__.__name__}: {str(exc)[:150]})"
    if r.ok:
        return ""
    detail = r.text[:200].strip()
    if r.status_code == 401:
        return ("the website rejected the WORKER_SECRET: the one in the server's .env must match "
                "WORKER_SECRET in Vercel exactly")
    if r.status_code == 404:
        return f"{target} was not found (404): check APP_URL in the server's .env"
    return f"the website returned {r.status_code}: {detail}"


def _publish(settings: Settings, number: str, results: dict[str, Any]) -> str:
    problem = publish(settings, number, results)
    if problem:
        log.warning("Could not send results for %s to the website: %s", number, problem)
    return problem


def _link(settings: Settings, number: str) -> str:
    return f'<p><a href="{esc(settings.app_url)}/projects/{esc(number)}">Open the project</a></p>' \
        if settings.app_url else ""


def _email_website_problem(settings, mailer, job, project, problem, what: str = "results") -> None:
    """The sync worked but the results (or the BuildingStart values) didn't reach the website: only Rick
    needs to know."""
    to = [e for e in settings.failure_emails if e]
    if not to:
        return
    shown = project.get("project_number") or job["project_number"]
    if what == "values":
        lost, subject = ("BuildingStart values were not confirmed by the website, so Search the Documents "
                         "won't use this sync's readings (it will try again next sync)"), "BuildingStart values not on website"
    else:
        lost, subject = ("equipment details did not reach the website, so the Equipment checklist won't show "
                         "this sync"), "Results not on website"
    body = (f"<p>The sync for <b>{esc(shown)} {esc(project.get('name'))}</b> finished, but the {lost}.</p>"
            f"<p>Reason: {esc(problem)}</p>" + _link(settings, job["project_number"]))
    mailer.send(to, f"{subject}: {shown} {project.get('name', '')}", body)


def _email_failure(store, settings, mailer, job, project, message, detail: str = "") -> None:
    requester = store.email_for(job["requested_by"])
    tech = store.email_for((project or {}).get("tech", ""))
    name = project.get("name", "") if project else ""
    shown = (project or {}).get("project_number") or job["project_number"]
    body = (f"<p>The sync for <b>{esc(shown)} {esc(name)}</b> failed.</p>"
            f"<p>Reason: {esc(message)}</p><p>Rick has been notified.</p>"
            + (f'<p style="color:#888;font-size:12px">Technical detail: {esc(detail)}</p>' if detail else ""))
    to = list(dict.fromkeys(e for e in [requester, tech, *settings.failure_emails] if e))   # no Cody, no repeats
    mailer.send(to, f"Sync failed: {shown} {name}", body)


def admin_emails(store: HitlistStore, settings: Settings) -> list[str]:
    """Who gets the all-projects weekly summary: admins, plus ADMIN_EMAILS. The owner only if listed there."""
    return sorted({*settings.admin_emails,
                   *(u["email"] for u in store.users() if u.get("role", "").lower() == "admin")})


def recover_interrupted(store: HitlistStore) -> int:
    """On startup, close off syncs that were 'running' when the worker stopped (e.g. a restart),
    so they don't sit on 'Syncing' until the website's 90-minute cutoff. Returns how many."""
    n = 0
    for job in [j for j in store.rows("Queue") if j.get("status") == RUNNING]:
        if job.get("message") == "Sending email":      # old last step: everything was already saved
            store.set_job(job, status=DONE, finished_at=now_iso(), message="ok")
        else:
            store.set_job(job, status=FAILED, finished_at=now_iso(),
                          message="The server restarted during this sync. Press Sync to try again.")
        n += 1
    return n


HEARTBEAT_SECONDS = 5 * 60
CLEANUP_EVERY = 12                     # heartbeats (about once an hour)


def cleanup_deleted(store: HitlistStore, settings: Settings) -> list[str]:
    """Remove the server's local copies for projects deleted on the website: results files, the document
    file lists, the BuildingStart values fingerprints and the downloaded BuildingStart exports. Returns what was removed."""
    import shutil
    from .store import project_key
    keys = {project_key(p) for p in store.rows("Projects")}
    if not keys:
        return []                      # never wipe everything because the sheet came back empty
    safe = lambda k: k.replace("/", "_")  # noqa: E731
    keep = {safe(k) for k in keys}
    removed = []
    for folder in (settings.results_dir, settings.docs_dir, settings.results_dir / "values", settings.results_dir / "photos"):
        for f in (folder.glob("*.json") if folder.exists() else []):
            if f.stem not in keep:
                f.unlink(missing_ok=True)
                removed.append(str(f))
    if settings.export_dir.exists():
        for d in settings.export_dir.iterdir():
            if d.is_dir() and d.name not in keep:
                shutil.rmtree(d, ignore_errors=True)
                removed.append(str(d))
    if removed:
        log.info("Removed local files of deleted projects: %s", ", ".join(removed))
    return removed


def _heartbeat_loop(store: HitlistStore, settings: Settings | None = None) -> None:
    """Every 5 minutes, even while a long sync is running, note in the sheet that the server is up.
    About once an hour, also clear local files of deleted projects."""
    n = 0
    while True:
        try:
            store.heartbeat()
        except Exception:  # noqa: BLE001 - Google briefly unreachable; try again next time
            log.warning("Could not record the server heartbeat", exc_info=True)
        if settings is not None and n % CLEANUP_EVERY == 0:
            try:
                cleanup_deleted(store, settings)
            except Exception:  # noqa: BLE001
                log.warning("Could not clear files of deleted projects", exc_info=True)
        n += 1
        time.sleep(HEARTBEAT_SECONDS)


def run_forever(store: HitlistStore, settings: Settings, mailer: Mailer) -> None:
    log.info("Worker started; checking the queue every %ss", settings.poll_seconds)
    threading.Thread(target=_heartbeat_loop, args=(store, settings), daemon=True, name="heartbeat").start()
    try:
        store.setup()                       # adds any new columns/tabs after an update
    except Exception:  # noqa: BLE001
        log.exception("Could not check the sheet's tabs and columns")
    try:
        if (n := recover_interrupted(store)):
            log.info("Closed %s sync(s) interrupted by the last restart", n)
    except Exception:  # noqa: BLE001
        log.exception("Could not check for interrupted syncs")
    while True:
        try:
            punch_tick(store, settings)
        except Exception:  # noqa: BLE001
            log.exception("Deficiency email schedule check failed")
        try:
            while process_next(store, settings, mailer):
                pass
        except Exception:  # noqa: BLE001 - e.g. Google briefly unreachable; try again next poll
            log.exception("Queue check failed")
        time.sleep(settings.poll_seconds)
