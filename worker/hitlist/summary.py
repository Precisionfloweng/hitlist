"""Monday weekly summary: days since each project's last sync, per tech."""

from __future__ import annotations

import re

import json
import logging
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .config import Settings
from .mailer import BRAND, FONT, MUTED, Mailer, esc
from .runner import admin_emails
from .store import HitlistStore, project_key


def days_since(stamp: str, now: datetime | None = None) -> int | None:
    if not stamp:
        return None
    try:
        when = datetime.fromisoformat(stamp)
    except ValueError:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    # Calendar days in the server's own time zone (Central), so last night's sync is 1 day, not 0.
    return ((now or datetime.now(timezone.utc)).astimezone().date() - when.astimezone().date()).days


def item_key(d: dict[str, Any]) -> str:
    """Same key as the website's punchCore.itemKey: path (or unit name) # deficiency number."""
    num = str(d.get("number") or "").strip() or str(d.get("text") or "").strip()[:40]
    return f"{str(d.get('path') or d.get('equipment') or '').strip()}#{num}"


def retest_counts(store: HitlistStore, results_dir: Path | None) -> dict[str, int]:
    """Deficiencies the customer marked "Fixed – ready for retest" that are still open (per the last results file;
    with no file, every item marked Fixed counts)."""
    out: dict[str, int] = {}
    for key, items in store.punch_responses().items():
        fixed = {k for k, v in items.items() if v == "fixed"}
        if not fixed:
            continue
        f = results_dir / f"{key}.json" if results_dir else None
        if f and f.exists():
            try:
                defs = json.loads(f.read_text(encoding="utf-8")).get("deficiencies", [])
                fixed &= {item_key(d) for d in defs if d.get("open", True)}
            except (OSError, ValueError):
                pass
        if fixed:
            out[key] = len(fixed)
    return out


def active_projects(store: HitlistStore, now: datetime | None = None, results_dir: Path | None = None) -> list[dict[str, Any]]:
    retest = retest_counts(store, results_dir)
    out = []
    for p in store.rows("Projects"):
        if p.get("status", "").lower() in ("archived", "deleted"):
            continue
        out.append({**p, "days": days_since(p.get("last_sync", ""), now),
                    "punch_days": days_since(p.get("punch_sent", ""), now),
                    "retest": retest.get(project_key(p), 0)})
    # Never-synced first, then the stalest.
    return sorted(out, key=lambda p: (p["days"] is not None, -(p["days"] or 0)))


def when_text(days: int | None) -> str:
    if days is None:
        return "Never synced"
    return "Today" if days == 0 else "Yesterday" if days == 1 else f"{days} days ago"


def _pct(p: dict[str, Any]) -> str:
    try:
        return f"{round(float(p.get('complete_pct') or p.get('fields_pct')))}%"
    except (TypeError, ValueError):
        return "–"


def _link(app_url: str, p: dict[str, Any]) -> str:
    return f"{app_url.rstrip('/')}/projects/{project_key(p)}" if app_url else ""


def _table(projects: list[dict[str, Any]], app_url: str, show_tech: bool) -> str:
    def th(i: int) -> str:     # Project left-aligned, every other column centered
        align = "left" if i == 0 else "center"
        return (f'align="{align}" style="text-align:{align};padding:8px 10px;background:{BRAND};color:#ffffff;'
                f'font-family:{FONT};font-size:13px;font-weight:bold"')
    cols = ["Project", *(["Tech"] if show_tech else []), "Last sync", "Complete", "Open deficiencies", "Ready for retest",
            "Possible issues", "Last deficiency list"]
    head = "<tr>" + "".join(f"<th {th(i)}>{c}</th>" for i, c in enumerate(cols)) + "</tr>"
    rows = []
    for i, p in enumerate(projects):
        bg = "#f1f4f8" if i % 2 else "#ffffff"

        def td(n: int) -> str:
            align = "left" if n == 0 else "center"
            return (f'align="{align}" style="text-align:{align};padding:8px 10px;border-bottom:1px solid #e3e6eb;'
                    f'font-family:{FONT};font-size:14px;background:{bg}"')
        stale = p["days"] is None or p["days"] >= 7
        url = _link(app_url, p)
        name = f"{esc(p['project_number'])} {esc(p['name'])}"
        name = f'<a href="{esc(url)}" style="color:{BRAND};font-weight:bold;text-decoration:none">{name}</a>' if url else f"<b>{name}</b>"
        when = when_text(p["days"])
        when = f'<span style="color:#b42318;font-weight:bold">{when}</span>' if stale else when
        cells = [name, *([esc(p.get("tech"))] if show_tech else []), when, _pct(p), esc(p.get("open_deficiencies") or 0),
                 _retest(p), _issues(p), esc(punch_text(p))]
        rows.append("<tr>" + "".join(f"<td {td(n)}>{c}</td>" for n, c in enumerate(cells)) + "</tr>")
    return ('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
            'style="border-collapse:collapse;border:1px solid #e3e6eb">' + head + "".join(rows) + "</table>")


def punch_text(p: dict[str, Any]) -> str:
    """When the last deficiency list was sent: the newest file in the project's Dropbox Deficiency Reports folder."""
    if not p.get("punch_sent"):
        return "None yet" if p.get("dropbox_id") else "–"
    d = p.get("punch_days")
    return "–" if d is None else when_text(d)


def _retest(p: dict[str, Any]) -> str:
    n = p.get("retest") or 0
    return f'<span style="color:#1e6b39;font-weight:bold">{n}</span>' if n else "0"


def _issue_count(p: dict[str, Any]) -> int | None:
    """Units ticked Completed in BuildingStart with required fields still empty (from the last sync)."""
    if not p.get("last_sync"):
        return None
    try:
        return int(float(p.get("gap_flags") or 0))
    except (TypeError, ValueError):
        return 0


def _issues(p: dict[str, Any]) -> str:
    n = _issue_count(p)
    if n is None:
        return "–"
    return f'<span style="color:#b54708;font-weight:bold">{n}</span>' if n else "0"


def _text(projects: list[dict[str, Any]], app_url: str, show_tech: bool) -> str:
    out = []
    for p in projects:
        tech = f" ({p.get('tech')})" if show_tech and p.get("tech") else ""
        out.append(f"{p['project_number']} {p['name']}{tech}\n"
                   f"   Last sync: {when_text(p['days'])} | Complete: {_pct(p)} | "
                   f"Open deficiencies: {p.get('open_deficiencies') or 0} | "
                   f"Ready for retest: {p.get('retest') or 0} | "
                   f"Possible issues: {'-' if _issue_count(p) is None else _issue_count(p)} | "
                   f"Last deficiency list: {punch_text(p)}"
                   + (f"\n   {_link(app_url, p)}" if app_url else ""))
    return "\n\n".join(out)


def punch_notes(store: HitlistStore, now: datetime | None = None) -> dict[str, str]:
    """Per project key, ONE short line about its deficiency emails for the Monday email (only when there's something
    to say): what went out (or would have) in the last week, anything stuck, and what's next."""
    now = now or datetime.now(timezone.utc)
    since = (now - timedelta(days=8)).astimezone(timezone.utc).isoformat()
    try:
        rows = store.rows("PunchEmails")
    except Exception:  # noqa: BLE001 - tab not created yet
        rows = []
    by_key: dict[str, list[dict[str, str]]] = defaultdict(list)
    for r in rows:
        by_key[r.get("project_number", "")].append(r)
    due = {project_key(p): (p.get("punch_due") or "").strip() for p in store.rows("Projects")}

    def day(stamp: str) -> str:
        try:
            return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone().strftime("%a")
        except ValueError:
            return ""

    out: dict[str, str] = {}
    for key in set(by_key) | {k for k, v in due.items() if v}:
        recent = sorted((r for r in by_key.get(key, []) if r.get("sent_at", "") >= since), key=lambda r: r.get("sent_at", ""))
        parts: list[str] = []
        last = {st: next((r for r in reversed(recent) if r.get("status") == st), None) for st in ("sent", "would_send", "failed", "flag")}
        if last["sent"]:
            r = last["sent"]
            seen = "viewed by " + r["viewed_by"].replace(" | ", ", ") if r.get("viewed_by") else (
                "viewed" if (r.get("views") or "0") != "0" else "not opened yet")
            parts.append(f"sent {day(r.get('sent_at', ''))} ({r.get('items') or 0} items, {seen})")
        if last["would_send"]:
            r = last["would_send"]
            new = len([x for x in (r.get("new_ids") or "").split(",") if x])
            parts.append(f"would have sent {day(r.get('sent_at', ''))}" + (f" ({new} new)" if new else " (follow-up)"))
        if last["failed"]:
            parts.append(f"NOT sent: {last['failed'].get('message', '')[:90]}")
        if last["flag"]:
            parts.append("no answer to 4 follow-ups: call the customer")
        sent_all = sorted((r for r in by_key.get(key, []) if r.get("status") == "sent"), key=lambda r: r.get("sent_at", ""))[-2:]
        old = (now - timedelta(days=2)).astimezone(timezone.utc).isoformat()
        if len(sent_all) == 2 and all((r.get("views") or "0") == "0" and r.get("sent_at", "") < old for r in sent_all):
            parts.append("last two never opened: check they're getting them")
        if due.get(key):
            nxt = due[key]
            m = re.match(r".*?due (\w+ \w+ \d+), 7 AM \((.*)\)$", nxt)
            parts.append(f"next: {m.group(1)} ({m.group(2)})" if m else nxt)
        if parts:
            out[key] = " · ".join(parts)
    return out


def _punch_table(projects: list[dict[str, Any]], notes: dict[str, str], title: str) -> tuple[str, str]:
    """A small two-column table: project, one line about its deficiency emails. Empty when there's nothing to say."""
    lines = [(p, notes[project_key(p)]) for p in projects if notes.get(project_key(p))]
    if not lines:
        return "", ""
    td = f'style="padding:6px 10px;border-top:1px solid #e3e8ef;font-family:{FONT};font-size:13px;vertical-align:top"'
    html = (f'<p style="margin:20px 0 6px;font-family:{FONT};font-size:15px;font-weight:bold">{esc(title)}</p>'
            f'<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e3e8ef">' +
            "".join(f'<tr><td {td}><b>{esc(p["project_number"])}</b> {esc(p["name"])}</td><td {td}>{esc(n)}</td></tr>' for p, n in lines) +
            "</table>")
    text = f"\n\n{title.upper()}\n" + "\n".join(f" - {p['project_number']} {p['name']}: {n}" for p, n in lines)
    return html, text


def _off_line(projects: list[dict[str, Any]], modes: dict[str, str]) -> tuple[str, str]:
    """Techs: one line naming their projects whose automatic deficiency emails are off."""
    off = [p for p in projects if modes.get(project_key(p), "off") == "off"]
    if not off:
        return "", ""
    nums = ", ".join(p["project_number"] for p in off[:8]) + (f" and {len(off) - 8} more" if len(off) > 8 else "")
    msg = (f"Automatic deficiency emails are off for {nums}. To have Hitlist send the deficiency list for you, "
           f"turn them on in the project's Contacts tab.")
    return (f'<p style="margin:16px 0 0;font-family:{FONT};font-size:13px;color:{MUTED}">{esc(msg)}</p>', "\n\n" + msg)


def _body(intro: str, projects: list[dict[str, Any]], app_url: str, show_tech: bool) -> tuple[str, str]:
    html = (f"<p style=\"margin:0 0 14px\">{intro}</p>" + _table(projects, app_url, show_tech)
            + f'<p style="margin:14px 0 0;font-size:12px;color:{MUTED}">Red means 7 or more days since the last sync. '
              f'Possible issues are units ticked Completed in BuildingStart with required fields still empty '
              f'(listed on the project\'s Overview). Ready for retest is open deficiencies the customer marked '
              f'"Fixed – ready for retest" on the website. Last deficiency list is the newest file in the project\'s Dropbox '
              f'Deficiency Reports folder.</p>')
    return html, intro + "\n\n" + _text(projects, app_url, show_tech)


log = logging.getLogger(__name__)
ADMIN_TAG = ' <span style="font-size:11px;color:#7a6aa8">(admins)</span>'
_LOCAL_WHATS_NEW = Path(__file__).resolve().parents[2] / "web" / "content" / "whats-new.json"


def load_whats_new(settings: Settings) -> list[dict[str, str]]:
    """The "What's new" list, from the website (always current) or else this server's copy of the repo."""
    if settings.app_url and settings.worker_secret:
        try:
            import requests
            r = requests.get(f"{settings.app_url.rstrip('/')}/api/worker/whats-new", timeout=20,
                             headers={"x-worker-secret": settings.worker_secret})
            if r.ok:
                return list(r.json().get("entries", []))
        except Exception:  # noqa: BLE001 - fall back to the local copy
            log.warning("Could not fetch What's new from the website", exc_info=True)
    try:
        return json.loads(_LOCAL_WHATS_NEW.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return []


WHATS_NEW_SHOWN = 10        # the newest changes shown in the email; the rest are a link away


def whats_new_block(entries: list[dict[str, str]], admin: bool, now: datetime | None = None,
                    app_url: str = "") -> tuple[str, str]:
    """HTML and text for "New in Hitlist": the 10 newest changes (however old), then a link to the full list.
    ("", "") when there are none."""
    items = sorted((e for e in entries if admin or e.get("audience") == "all"),
                   key=lambda e: e.get("date", ""), reverse=True)
    if not items:
        return "", ""
    def day(d: str) -> str:
        try:
            return datetime.fromisoformat(d).strftime("%b %d").replace(" 0", " ")
        except ValueError:
            return d
    shown, more = items[:WHATS_NEW_SHOWN], len(items) - WHATS_NEW_SHOWN
    base = (app_url or "").rstrip("/")
    full = f"{base}/admin/whats-new" if admin else f"{base}/help#whats-new"
    rows = "".join(
        f'<tr><td valign="top" style="padding:9px 12px 9px 0;border-top:1px solid #e3dcf3;font-family:{FONT};'
        f'font-size:12px;color:#7a6aa8;white-space:nowrap;width:52px">{esc(day(e.get("date", "")))}</td>'
        f'<td valign="top" style="padding:9px 0;border-top:1px solid #e3dcf3;font-family:{FONT};font-size:14px;'
        f'line-height:1.4;color:#1c2430"><b>{esc(e.get("title"))}</b>'
        f'{ADMIN_TAG if e.get("audience") == "admins" else ""}'
        f'<br><span style="color:#475467">{esc(e.get("text"))}</span></td></tr>' for e in shown)
    if more > 0:
        label = f"See all {len(items)} changes in Hitlist &rarr;"
        link = (f'<a href="{esc(full)}" style="color:#4b3591;font-weight:bold;text-decoration:none">{label}</a>'
                if base else f'<span style="color:#4b3591;font-weight:bold">+ {more} more on the Help page</span>')
        rows += (f'<tr><td></td><td style="padding:10px 0 6px;border-top:1px solid #e3dcf3;font-family:{FONT};'
                 f'font-size:14px">{link}</td></tr>')
    html = (f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
            f'style="background:#f7f4fd;border:1px solid #d9cff0;margin:0 0 18px">'
            f'<tr><td style="padding:12px 16px 4px;font-family:{FONT};font-size:15px;font-weight:bold;color:#4b3591">'
            f'New in Hitlist <span style="font-weight:normal;font-size:13px;color:#7a6aa8">(latest changes)</span></td></tr>'
            f'<tr><td style="padding:0 16px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
            f'{rows}</table></td></tr></table>')
    text = "NEW IN HITLIST (latest changes)\n" + "\n".join(
        f"- {day(e.get('date', ''))}  {e.get('title')}: {e.get('text')}" for e in shown)
    if more > 0:
        text += f"\n...and {more} more" + (f": {full}" if base else " on the Help page")
    text += "\n\n"
    return html, text


def send_weekly_summary(store: HitlistStore, settings: Settings, mailer: Mailer,
                        now: datetime | None = None, dry_run: bool = False,
                        whats_new: list[dict[str, str]] | None = None) -> dict[str, int]:
    if not dry_run:
        from .runner import refresh_punch_lists
        n = refresh_punch_lists(store, settings)
        log.info("Checked the last deficiency list for %s project(s)", n)
    entries = load_whats_new(settings) if whats_new is None else whats_new
    new_tech, new_tech_text = whats_new_block(entries, admin=False, now=now, app_url=settings.app_url)
    new_admin, new_admin_text = whats_new_block(entries, admin=True, now=now, app_url=settings.app_url)
    projects = active_projects(store, now, settings.results_dir)
    notes = punch_notes(store, now)
    from .punchmail import mode_of
    modes = {project_key(p): mode_of(p) for p in store.rows("Projects")}
    live = next((r.get("value", "") for r in store.rows("Settings") if r.get("setting") == "punch_emails_live"), "") == "on"
    by_email: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for p in projects:
        email = store.email_for(p.get("tech", ""))
        if email:
            by_email[email].append(p)
    sent = {}
    intro = "Here are your projects and when each was last synced. Click a project to open it, and press Sync on any you've worked on this week."
    for email, mine in by_email.items():
        html, text = _body(intro, mine, settings.app_url, show_tech=False)
        # deficiency emails: nothing while switched off company-wide; then one line per project that has them on
        if live:
            on = [p for p in mine if modes.get(project_key(p), "off") != "off"]
            h, t = _punch_table(on, notes, "Deficiency emails")
            oh, ot = _off_line(mine, modes)
            html, text = html + h + oh, text + t + ot
        # the techs' email: their projects first, What's new at the bottom
        mailer.send([email], "Weekly Hitlist summary", html + (f'<div style="height:22px"></div>{new_tech}' if new_tech else ""),
                    dry_run, text=text + ("\n\n" + new_tech_text.rstrip() if new_tech_text else ""))
        sent[email] = len(mine)
    for email in admin_emails(store, settings):
        html, text = _body("All active projects, the longest since a sync first.", projects, settings.app_url, show_tech=True)
        h, t = _punch_table(projects, notes, "Deficiency emails" + ("" if live else " (switched off: nothing was sent)"))
        mailer.send([email], "Weekly Hitlist summary: all projects", new_admin + html + h, dry_run, text=new_admin_text + text + t)
        sent[email] = len(projects)
    return sent
