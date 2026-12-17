"""The deficiency report ("deficiency list"): BuildingStart builds the PDF, Hitlist checks it and saves it to the project's
Dropbox Deficiency Reports folder as "<project name> TAB Deficiency Report MM-DD-YY.pdf"."""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path
from typing import Any

from .photos import ISSUE, norm_number

ACTIVE = {"open", "recheck"}           # what the report lists (BuildingStart's saved filter: Open + Recheck)


class ReportError(RuntimeError):
    """A plain-English reason the report wasn't saved."""


def report_name(project_name: str, day: date) -> str:
    """'Sample Building TAB Deficiency Report 12-17-26.pdf': characters Windows/Dropbox don't allow are left out."""
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", project_name or "").strip()
    clean = re.sub(r"\s+", " ", clean).rstrip(". ")
    return f"{clean + ' ' if clean else ''}TAB Deficiency Report {day:%m-%d-%y}.pdf"


def pdf_issue_ids(pdf: Path) -> set[str]:
    import pymupdf
    pymupdf.TOOLS.mupdf_display_errors(False)
    with pymupdf.open(pdf) as doc:
        return {norm_number(m.group(1)) for page in doc for m in ISSUE.finditer(page.get_text("text"))}


def active_ids(results: dict[str, Any]) -> set[str]:
    return {norm_number(d.get("number")) for d in results.get("deficiencies", [])
            if str(d.get("status", "")).strip().lower() in ACTIVE and str(d.get("number", "")).strip()}


def check_report(pdf: Path, expected: set[str]) -> None:
    """The PDF must list exactly the project's Open and Recheck items, else BuildingStart's report filter changed."""
    got = pdf_issue_ids(pdf)
    if got == expected:
        return
    missing, extra = sorted(expected - got, key=lambda x: int(x) if x.isdigit() else 0), sorted(got - expected)
    bits = []
    if missing:
        bits.append(f"{len(missing)} Open/Recheck item{'s' if len(missing) != 1 else ''} missing from the report "
                    f"(e.g. {', '.join(missing[:5])})")
    if extra:
        bits.append(f"{len(extra)} other item{'s' if len(extra) != 1 else ''} in it (e.g. {', '.join(extra[:5])})")
    raise ReportError("The report BuildingStart made doesn't match the open items: " + "; ".join(bits) +
                      ". Check the report filter in BuildingStart's Report Center (Deficiency tab: Open and Recheck only). "
                      "Nothing was saved.")


def save_report(dbx, folder: dict, pdf: Path, name: str) -> dict:
    """Add the PDF to the project's Deficiency Reports folder, making that folder if the project has none."""
    from .documents import PUNCH_FOLDER, match_folder
    sub = match_folder(dbx.folders(folder["path_lower"]), PUNCH_FOLDER)
    # Always "make" the folder: if it's there Dropbox just says so, and if Hitlist isn't allowed to add to Dropbox
    # this gives a clear "not allowed" (an upload without permission only shows up as a dropped connection).
    sub = dbx.create_folder(sub["path_display"] if sub else f"{folder['path_display'].rstrip('/')}/{PUNCH_FOLDER}")
    return dbx.upload_new(f"{sub['path_display'].rstrip('/')}/{name}", pdf.read_bytes())
