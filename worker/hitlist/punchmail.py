"""Automatic deficiency list emails: which projects get one, when, and what kind.

Off by default (each project's tech turns it on). Weekly: Mondays, when there are new Open/Recheck items since the last email. Daily: weekdays, same rule.
Follow-up (Mondays, any mode but Off): nothing new, items still open, 14+ days since the last email, no customer
response in the last 7 days, and at least one open item the customer hasn't marked Fixed; at most 4 in a row, then
the Monday email flags it for a phone call instead. Never more than one deficiency email per project per day.
What's due comes from the techs' own syncs (no syncing by the server for this): after each sync the project's next
email is worked out (Projects column punch_due). On the run day at about 5 AM the server builds the Airnab report for
just the projects that are due; the website sends the email (from the tech's Outlook) at 7 AM."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any

MODES = ("weekly", "daily", "followups", "off")
FOLLOWUP_DAYS = 14
QUIET_DAYS = 7
MAX_FOLLOWUPS = 4
BUILD_HOUR, SEND_HOUR = 5, 7


def mode_of(project: dict[str, str]) -> str:
    m = (project.get("punch_emails") or "").strip().lower()
    return m if m in MODES else "off"          # blank = Off: techs turn each project on themselves


def runs_today(mode: str, day: date) -> bool:
    """Is this project looked at today? Daily: every weekday. Weekly and follow-ups only: Mondays."""
    if mode == "off" or day.weekday() >= 5:
        return False
    return mode == "daily" or day.weekday() == 0


def next_run_day(mode: str, now: datetime) -> date | None:
    """The next morning this project is looked at: today if it's a run day and before the 5 AM check, else the next one."""
    if mode == "off":
        return None
    day = now.date()
    if not (runs_today(mode, day) and now.hour < BUILD_HOUR):
        day += timedelta(days=1)
        while not runs_today(mode, day):
            day += timedelta(days=1)
    return day


def due_text(d: "Decision", day: date) -> str:
    if not d.kind:
        return ""
    what = "Deficiency email" if d.kind == "new" else "Follow-up"
    return f"{what} due {day:%a %b} {day.day}, 7 AM ({d.reason})"


def _ids(text: str) -> set[str]:
    return {x.strip() for x in (text or "").split(",") if x.strip()}


def _day(stamp: str) -> date | None:
    try:
        return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone().date()
    except ValueError:
        return None


@dataclass
class Decision:
    kind: str | None                     # "new", "followup" or None (nothing to send)
    reason: str = ""
    new_ids: set[str] = field(default_factory=set)
    flag: str = ""                       # for the Monday email: e.g. follow-ups used up


def decide(mode: str, day: date, current: set[str], fixed: set[str], log: list[dict[str, str]],
           customer_active: bool) -> Decision:
    """What to send for one project today. `log` = its PunchEmails rows (any order)."""
    sent = sorted((r for r in log if r.get("status") == "sent" and r.get("kind") in ("new", "followup")),
                  key=lambda r: r.get("sent_at", ""))
    if any(_day(r.get("sent_at", "")) == day for r in sent):
        return Decision(None, "a deficiency email already went out today")
    if not current:
        return Decision(None, "no Open or Recheck items")
    last = sent[-1] if sent else None
    new_ids = current - (_ids(last["item_ids"]) if last else set())
    if mode in ("weekly", "daily") and new_ids:
        return Decision("new", f"{len(new_ids)} new item{'s' if len(new_ids) != 1 else ''}", new_ids)
    if mode == "off" or day.weekday() != 0:
        return Decision(None, "no new items")
    if last is None:
        return Decision(None, "nothing has been sent yet to follow up on")
    last_day = _day(last.get("sent_at", "")) or day
    if (day - last_day).days < FOLLOWUP_DAYS:
        return Decision(None, f"last deficiency email {(day - last_day).days} days ago")
    if customer_active:
        return Decision(None, "the customer responded in the last week")
    if not (current - fixed):
        return Decision(None, "every open item is marked Fixed by the customer, waiting on our retest")
    since_new = 0
    for r in reversed(sent):
        if r.get("kind") != "followup":
            break
        since_new += 1
    if since_new >= MAX_FOLLOWUPS:
        return Decision(None, f"{since_new} follow-ups with no answer", flag="followups_used_up")
    return Decision("followup", f"follow-up {since_new + 1} ({len(current)} items open)")


def customer_active(activity: list[dict[str, str]], project: str, now: datetime) -> bool:
    since = (now - timedelta(days=QUIET_DAYS)).astimezone(timezone.utc).isoformat()
    return any(a.get("project_number") == project and a.get("by_role") == "customer" and a.get("at", "") >= since
               for a in activity)
