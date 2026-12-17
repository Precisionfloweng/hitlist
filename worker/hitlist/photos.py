"""Deficiency photos: pulled out of the newest deficiency report PDF (BuildingStart's "Deficiency Report") in the
project's Dropbox Deficiency Reports folder and sent to the website, where the Deficiencies tab shows them.

In that PDF each item starts with "Issue ID: 0026 ..." and its photos sit under it (possibly on the next page).
The company logo at the top of every page is skipped: it's the same image on each page, and it sits in the header."""

from __future__ import annotations

import hashlib
import json
import re
import tempfile
from pathlib import Path
from typing import Any, Callable

ISSUE = re.compile(r"Issue ID:\s*(\d+)")
CAPTURED = re.compile(r"Captured:\s*([0-9/]+\s+[0-9:]+\s*[AP]M)", re.I)
MAX_WIDTH = 1200
HEADER_BOTTOM = 90      # points: the page header (logo, project block top) ends above this


def norm_number(n: object) -> str:
    """'0026' and '26' are the same item."""
    s = str(n or "").strip()
    return s.lstrip("0") or ("0" if s else "")


def extract_photos(pdf: Path) -> dict[str, list[dict[str, Any]]]:
    """{item number (no leading zeros): [{"id", "jpeg", "captured"}]} in the order they appear."""
    import pymupdf
    pymupdf.TOOLS.mupdf_display_errors(False)
    pymupdf.TOOLS.mupdf_display_warnings(False)
    out: dict[str, list[dict[str, Any]]] = {}
    with pymupdf.open(pdf) as doc:
        pages_of: dict[int, set[int]] = {}
        for pno, page in enumerate(doc):
            for info in page.get_image_info(xrefs=True):
                pages_of.setdefault(info["xref"], set()).add(pno)
        current = ""                                  # the item a photo at the top of a page belongs to
        for pno, page in enumerate(doc):
            marks = []                                # (y, kind, value): item starts and "Captured:" lines
            for b in page.get_text("blocks"):
                for m in ISSUE.finditer(b[4]):
                    marks.append((b[1], "issue", m.group(1)))
                for m in CAPTURED.finditer(b[4]):
                    marks.append((b[1], "captured", m.group(1)))
            marks.sort()
            images = sorted((i for i in page.get_image_info(xrefs=True)
                             if i["xref"] and len(pages_of.get(i["xref"], ())) == 1
                             and i["bbox"][3] > HEADER_BOTTOM),
                            key=lambda i: (round(i["bbox"][1]), i["bbox"][0]))
            for info in images:
                y = info["bbox"][1]
                above = [v for yy, k, v in marks if k == "issue" and yy < y]
                item = above[-1] if above else current
                if not item:
                    continue
                # the "Captured:" lines under this photo row (same item), in left-to-right order
                below = [v for yy, k, v in marks if k == "captured" and yy > y]
                jpeg = _jpeg(doc, info["xref"])
                if not jpeg:
                    continue
                lst = out.setdefault(norm_number(item), [])
                lst.append({"id": hashlib.sha1(jpeg).hexdigest()[:20], "jpeg": jpeg,
                            "captured": below[0] if below else ""})
            issues = [v for _, k, v in marks if k == "issue"]
            if issues:
                current = issues[-1]
    for lst in out.values():                          # same photo twice under one item: keep one
        seen: set[str] = set()
        lst[:] = [p for p in lst if not (p["id"] in seen or seen.add(p["id"]))]
    return out


def _jpeg(doc, xref: int) -> bytes:
    import pymupdf
    try:
        pix = pymupdf.Pixmap(doc, xref)
        if pix.alpha or pix.n - pix.alpha > 3:
            pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
        if pix.width > MAX_WIDTH:
            pix.shrink(1 if pix.width <= MAX_WIDTH * 2 else 2)
        if pix.width < 120 or pix.height < 90:         # icons and lines, not photos
            return b""
        return pix.tobytes("jpeg", jpg_quality=82)
    except Exception:  # noqa: BLE001 - an image MuPDF can't decode: skip it
        return b""


def newest_report(dbx, folder: dict) -> dict | None:
    """The newest PDF in the project's Deficiency Reports folder (by the date it was saved)."""
    from .documents import PUNCH_FOLDER, match_folder
    sub = match_folder(dbx.folders(folder["path_lower"]), PUNCH_FOLDER)
    if not sub:
        return None
    pdfs = [e for e in dbx.list_all(sub["path_lower"]) if e.get(".tag") == "file" and e["name"].lower().endswith(".pdf")]
    when = lambda e: e.get("client_modified") or e.get("server_modified") or ""  # noqa: E731
    return max(pdfs, key=when) if pdfs else None


def update_photos(dbx, folder: dict, local: Path, send_photo: Callable[[str, bytes], None],
                  send_manifest: Callable[[dict], None], send_pdf: Callable[[bytes, dict], None] | None = None) -> str:
    """Send the photos of the newest deficiency report (only when it changed), and the report PDF itself (so
    customers can download the original from the website). Items in that report get its photos; items not in it keep
    the photos from earlier reports. Returns a short status."""
    report = newest_report(dbx, folder)
    if report is None:
        return "no report"
    previous = json.loads(local.read_text(encoding="utf-8")) if local.exists() else {}
    same = previous.get("report", {}).get("hash") == report.get("content_hash") and bool(report.get("content_hash"))
    if same and (send_pdf is None or previous.get("pdf_sent") == report.get("content_hash")):
        return "unchanged"
    meta = {"name": report["name"], "date": report.get("client_modified") or report.get("server_modified") or "",
            "hash": report.get("content_hash", "")}
    with tempfile.TemporaryDirectory() as tmp:
        pdf = dbx.download(report["id"], Path(tmp) / "report.pdf")
        if send_pdf is not None:
            send_pdf(pdf.read_bytes(), meta)
        if same:                                   # photos already sent; only the PDF copy was missing
            local.write_text(json.dumps({**previous, "pdf_sent": meta["hash"]}), encoding="utf-8")
            return f"sent the PDF of {report['name']}"
        photos = extract_photos(pdf)
    uploaded = set(previous.get("uploaded", []))
    items: dict[str, list[dict[str, str]]] = dict(previous.get("items", {}))
    for num, lst in photos.items():
        for p in lst:
            if p["id"] not in uploaded:
                send_photo(p["id"], p["jpeg"])
                uploaded.add(p["id"])
        items[num] = [{"id": p["id"], "captured": p["captured"]} for p in lst]
    manifest = {"report": meta, "items": items}
    send_manifest(manifest)
    local.parent.mkdir(parents=True, exist_ok=True)
    local.write_text(json.dumps({**manifest, "uploaded": sorted(uploaded),
                                 **({"pdf_sent": meta["hash"]} if send_pdf is not None else {})}), encoding="utf-8")
    n = sum(len(v) for v in photos.values())
    return f"{n} photo{'s' if n != 1 else ''} from {report['name']}"
