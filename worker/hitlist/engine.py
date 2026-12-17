"""Apply the rules to an export and produce results, dashboard numbers and warnings."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any

from .export_reader import Export
from .matching import best_column, similarity
from .rules import IGNORE, OPTIONAL, REQUIRED, RuleSet, TypeRule

# Result codes stored per field (compact, so a big project's results file stays small).
# MARKED_NA: the tech typed "-", "N/A", "ND" etc. Answered, but left out of the completion counts.
PASS, MISSING_REQUIRED, MISSING_OPTIONAL, NOT_APPLICABLE, MARKED_NA = "P", "R", "O", "-", "N"
SYMBOL = {PASS: "✓", MISSING_REQUIRED: "✖", MISSING_OPTIONAL: "⚠", NOT_APPLICABLE: "", MARKED_NA: "–"}

# Entries that mean "not applicable / no design", compared lower-case with spaces and dots removed.
NA_ENTRIES = {"-", "--", "---", "–", "—", "na", "n/a", "nd", "n/d", "none"}

NON_TYPE_SHEETS = {"Project", "Deficiency", "Note"}

CLOSED_DEFICIENCY = {"fixed", "accepted", "closed", "resolved", "complete", "completed", "void", "cancelled"}


def is_zero(value: Any) -> bool:
    """0, 0.0, "0", "0.00", "0%" ... BuildingStart fills calculated fields (averages, totals, % diff) with 0 until
    readings are entered, so a 0 never counts as a reading (Rick, Oct 2026)."""
    if value is None or isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return value == 0
    text = str(value).strip().replace(",", "").rstrip("%").strip()
    try:
        return text != "" and float(text) == 0
    except ValueError:
        return False


# Fields where 0 is a real answer, not BuildingStart's "nothing entered yet": sensor calibration offsets
# (0 = no offset needed). Matched on the field name or its export column. Add more here as they come up.
ZERO_COUNTS = re.compile(r"\boffset\b", re.I)


def zero_counts(label: str, columns: list[str] | None = None) -> bool:
    return bool(ZERO_COUNTS.search(label or "") or any(ZERO_COUNTS.search(c or "") for c in columns or []))


def is_missing(value: Any) -> bool:
    """Blank cells, BuildingStart's "can't calculate" markers (?, ??, `) and 0 count as missing."""
    if value is None:
        return True
    if isinstance(value, bool):
        return not value              # a checkbox (BuildingStart's Completed): unticked counts as not filled
    text = str(value).strip()
    return text == "" or set(text) <= {"?", "`"} or is_zero(value)


def is_na(value: Any) -> bool:
    """Did the tech mark this "not applicable"? (-, N/A, NA, ND, N/D, none ... any case)"""
    if value is None or isinstance(value, bool):
        return False
    text = str(value).strip().lower().replace(" ", "").replace(".", "")
    return text in NA_ENTRIES


def is_blank(value: Any) -> bool:
    """Empty, or 0 (a design of 0 means the unit doesn't have that item, like a blank design)."""
    return value is None or (not isinstance(value, bool) and (str(value).strip() == "" or is_zero(value)))


_DESIGN = re.compile(r"^(design|des)\.?\s+", re.I)
_ACTUAL = re.compile(r"^(actual|act)\.?\s+", re.I)


def design_partners(type_rule: TypeRule) -> dict[int, int]:
    """{actual field index: design field index} for pairs like "Design O/A" / "Actual O/A"."""
    designs = {_DESIGN.sub("", f.label).strip().lower(): i
               for i, f in enumerate(type_rule.fields) if _DESIGN.match(f.label)}
    return {i: designs[key] for i, f in enumerate(type_rule.fields) if _ACTUAL.match(f.label)
            and (key := _ACTUAL.sub("", f.label).strip().lower()) in designs}


def _parent_path(full_path: str) -> str | None:
    parts = [p for p in str(full_path or "").split("/") if p != ""]
    return "/".join(parts[:-1]) if len(parts) > 1 else None


def col_key(name: str) -> str:
    """A column name for matching: Unicode-normalized (both Δ characters the same), spaces collapsed, any case."""
    return " ".join(unicodedata.normalize("NFKC", str(name or "")).replace("\u2206", "\u0394").split()).casefold()


def _resolve_columns(type_rule: TypeRule, headers: list[str], warnings: list[str]) -> list[list[str] | None]:
    """Columns per field; fill in unmapped ones by fuzzy match against this export's headers."""
    header_set = set(headers)
    by_key = {col_key(h): h for h in headers}
    used = {c for f in type_rule.fields for c in (f.columns or [])}
    resolved: list[list[str] | None] = []
    for f in type_rule.fields:
        if f.columns:
            present = [c if c in header_set else by_key[col_key(c)] for c in f.columns
                       if c in header_set or col_key(c) in by_key]
            if not present:
                warnings.append(f"{type_rule.name}: column(s) {f.columns} for '{f.label}' not in export")
            resolved.append(present or None)
        else:
            col, score = best_column(f.label, headers, used)
            if col:
                used.add(col)
                warnings.append(f"{type_rule.name}: '{f.label}' auto-matched to column '{col}' "
                                f"({score:.2f}), please confirm in Rules")
                resolved.append([col])
            else:
                warnings.append(f"{type_rule.name}: no export column found for '{f.label}'")
                resolved.append(None)
    return resolved


def _resolve_conditions(type_rule: TypeRule, headers: list[str], warnings: list[str]) -> list[list[str | None]]:
    header_set = set(headers)
    out = []
    for f in type_rule.fields:
        cols = []
        for c in f.when:
            col = c.column if c.column in header_set else best_column(c.label, headers)[0]
            if col is None:
                warnings.append(f"{type_rule.name}: condition column '{c.label}' for '{f.label}' not found")
            elif col != c.column:
                warnings.append(f"{type_rule.name}: condition '{c.label}' auto-matched to column '{col}'")
            cols.append(col)
        out.append(cols)
    return out


def check_project(export: Export, rules: RuleSet, project_number: str | None = None) -> dict[str, Any]:
    warnings: list[str] = []
    path_sheet: dict[str, str] = {}
    for name, sheet in export.equipment_sheets().items():
        for row in sheet.rows:
            fp = str(row.get("Full Path") or "").strip()
            if fp:
                path_sheet[fp] = name

    types_out = []
    tracked_sheets = set()
    # Match sheet names ignoring case and spaces ("Electric Coil-" finds "Electric Coil -").
    sheet_key = lambda n: re.sub(r"\s+", "", str(n or "")).lower()  # noqa: E731
    by_key = {sheet_key(n): sh for n, sh in export.sheets.items()}
    for type_rule in rules.types:
        sheet = export.sheets.get(type_rule.export_sheet) or by_key.get(sheet_key(type_rule.export_sheet))
        if sheet is None:
            # A missing sheet usually just means the project has none of that equipment. Only a
            # near-identical sheet name in the export suggests a typo in the rule.
            used = {sheet_key(t.export_sheet) for t in rules.types}   # sheets other rules read
            close = [n for n in export.sheets if n not in NON_TYPE_SHEETS and sheet_key(n) not in used
                     and similarity(n, type_rule.export_sheet) >= 0.8]
            if close:
                warnings.append(f"{type_rule.name}: no sheet named '{type_rule.export_sheet}'; "
                                f"the export has '{close[0]}'")
            continue
        tracked_sheets.add(sheet.name)
        columns = _resolve_columns(type_rule, sheet.headers, warnings)
        cond_columns = _resolve_conditions(type_rule, sheet.headers, warnings)
        partners = design_partners(type_rule)          # actual index -> design index
        paired_designs = set(partners.values())
        fields_out = [{"label": f.label, "status": f.status} for f in type_rule.fields]
        units = []
        for row in sheet.rows:
            full_path = str(row.get("Full Path") or "").strip()
            name = str(row.get("Equipment Name") or full_path).strip()
            if not name:
                continue
            parent = _parent_path(full_path)
            parent_sheet = path_sheet.get(parent) if parent else None
            if not type_rule.accepts_parent(parent_sheet):
                continue
            codes = []
            req_total = req_filled = opt_total = opt_filled = 0
            # A design cell left completely blank means this unit doesn't have that item
            # (e.g. no outside air): skip the design and its actual. A "-" design still needs the actual.
            no_design = {i for i in paired_designs
                         if columns[i] is not None and all(is_blank(row.get(c)) for c in columns[i])}
            for i, (f, cols, ccols) in enumerate(zip(type_rule.fields, columns, cond_columns)):
                if (f.status == IGNORE or cols is None
                        or not all(c.holds(row, cc) for c, cc in zip(f.when, ccols))):
                    codes.append(NOT_APPLICABLE)
                    continue
                values = [row.get(c) for c in cols]
                zero_ok = zero_counts(f.label, cols)
                filled = any((not is_missing(v) or (zero_ok and is_zero(v))) and not is_na(v) for v in values)
                if not filled and any(is_na(v) for v in values):
                    codes.append(MARKED_NA)
                    continue
                if not filled and (i in no_design or partners.get(i) in no_design):
                    codes.append(NOT_APPLICABLE)
                    continue
                if f.status == REQUIRED:
                    req_total += 1
                    req_filled += filled
                    codes.append(PASS if filled else MISSING_REQUIRED)
                else:
                    opt_total += 1
                    opt_filled += filled
                    codes.append(PASS if filled else MISSING_OPTIONAL)
            units.append({
                "name": name, "path": full_path, "parent": parent,
                "area": row.get("Area"), "zone": row.get("Zone"),
                "completed_box": bool(row.get("Completed")) if row.get("Completed") is not None else None,
                "codes": "".join(codes),
                "required": req_total, "required_filled": req_filled,
                "optional": opt_total, "optional_filled": opt_filled,
            })
            wp = weighted_pct(type_rule.fields, units[-1]["codes"])
            if wp is not None:
                units[-1]["weighted_pct"] = wp
        if units:
            summary = _summarize(units)
            if any("weighted_pct" in u for u in units):     # the type has completion weights: its % follows them
                summary["weighted_pct"] = round(sum(u.get("weighted_pct", 100.0) for u in units) / len(units), 1)
            types_out.append({
                "key": type_rule.key, "name": type_rule.name, "export_sheet": type_rule.export_sheet,
                "fields": [{**fo, **({"weight": f.weight} if f.weight is not None else {}),
                            **({"weight_group": f.group} if f.group else {})} for fo, f in zip(fields_out, type_rule.fields)],
                "units": units, "summary": summary,
            })

    untracked = {n: len(s.rows) for n, s in export.equipment_sheets().items()
                 if n not in tracked_sheets and s.rows}
    deficiencies = [_clean_deficiency(d) for d in export.deficiencies]
    notes = [n for n in (_clean_note(x) for x in export.notes) if n["text"]]
    return {
        "schema": 1,
        "project_number": project_number or str(export.project.get("Number") or "").strip() or None,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "rules_version": rules.version,
        "summary": _summarize([u for t in types_out for u in t["units"]]),
        "types": types_out,
        "untracked_sheets": untracked,
        "deficiencies": deficiencies,
        "deficiency_summary": summarize_deficiencies(deficiencies),
        "notes": notes,
        "warnings": warnings,
    }


def weighted_pct(fields: list[Any], codes: str) -> float | None:
    """A unit's % complete by completion weight (Default Rules): each weighted item (a field, or a weight_group such
    as "Unit Data" counting each member equally) earns its weight times the share of its fields filled in.
    Items that don't apply to this unit (ignored, no design, condition not met, marked N/A) are left out and their
    weight spread over the rest, so the total always scales to 100. Inside a group a blank Optional field doesn't count
    against it (only filled fields and required ones do), so a group is full once its required fields are filled.
    None when the type has no weights.
    The website (web/lib/weights.ts) does the same sum."""
    items: dict[str, list[Any]] = {}
    for i, f in enumerate(fields):
        w = getattr(f, "weight", None) if not isinstance(f, dict) else f.get("weight")
        g = (getattr(f, "group", "") if not isinstance(f, dict) else f.get("weight_group", "")) or ""
        if not w or float(w) <= 0:
            continue
        key = f"g:{g.lower()}" if g else f"f:{i}"
        item = items.setdefault(key, [0.0, []])
        item[0] = max(item[0], float(w))
        item[1].append(i)
    if not items:
        return None
    earned = available = 0.0
    for key, (w, idx) in items.items():
        counted = (PASS, MISSING_REQUIRED) if key.startswith("g:") else (PASS, MISSING_REQUIRED, MISSING_OPTIONAL)
        live = [i for i in idx if i < len(codes) and codes[i] in counted]
        if not live:
            continue
        available += w
        earned += w * sum(codes[i] == PASS for i in live) / len(live)
    return round(100.0 * earned / available, 1) if available else 100.0


def _summarize(units: list[dict[str, Any]]) -> dict[str, Any]:
    req = sum(u["required"] for u in units)
    filled = sum(u["required_filled"] for u in units)
    complete = sum(1 for u in units if u["required"] == u["required_filled"])
    return {
        "units": len(units),
        "units_complete": complete,
        "required_fields": req,
        "required_filled": filled,
        "missing_required": req - filled,
        "missing_optional": sum(u["optional"] - u["optional_filled"] for u in units),
        "fields_pct": round(100 * filled / req, 1) if req else 100.0,
        "units_pct": round(100 * complete / len(units), 1) if units else 100.0,
    }


def _clean_deficiency(d: dict[str, Any]) -> dict[str, Any]:
    g = lambda k: (str(d.get(k)).strip() if d.get(k) not in (None, "") else "")  # noqa: E731
    status = g("Deficiency Status") or "Open"
    return {
        "equipment": g("Equipment Name"), "path": g("Full Path"), "item_type": g("Item Type"),
        "number": g("No."), "text": g("Deficiency"), "status": status,
        "priority": g("Deficiency Priority") or "Unset",
        "role": g("Assigned Role") or "Unassigned", "contact": g("Assigned Contact") or "Unassigned",
        "date_due": g("Date due"), "date_completed": g("Date Completed"), "comments": g("Comments"),
        "open": status.lower() not in CLOSED_DEFICIENCY,
    }


def _clean_note(n: dict[str, Any]) -> dict[str, Any]:
    """A row of the export's Note sheet. A blank path = a general note for the whole project."""
    g = lambda k: (str(n.get(k)).strip() if n.get(k) not in (None, "") else "")  # noqa: E731
    return {
        "equipment": g("Equipment Name"), "path": g("Full Path"), "item_type": g("Item Type"),
        "category": g("Category"), "number": g("No."), "text": g("Field details"),
        "reading": g("Reading"), "units": g("Units"), "comments": g("Comments"),
    }


def summarize_deficiencies(items: list[dict[str, Any]]) -> dict[str, Any]:
    open_items = [d for d in items if d["open"]]
    by = lambda key, rows: dict(Counter(r[key] for r in rows).most_common())  # noqa: E731
    return {
        "total": len(items), "open": len(open_items), "closed": len(items) - len(open_items),
        "by_status": by("status", items),
        "open_by_priority": by("priority", open_items),
        "open_by_role": by("role", open_items),
        "open_by_contact": by("contact", open_items),
        "open_by_item_type": by("item_type", open_items),
    }


def gap_check(previous: dict[str, Any] | None, current: dict[str, Any]) -> list[dict[str, Any]]:
    """Flag units whose Completed box is ticked while required fields are empty.
    (`previous` is kept for callers; data that went blank since the last sync isn't flagged.)"""
    flags: list[dict[str, Any]] = []
    for t in current["types"]:
        labels = [f["label"] for f in t["fields"]]
        for u in t["units"]:
            if u.get("completed_box") and u["required_filled"] < u["required"]:
                missing = [lab for lab, c in zip(labels, u["codes"]) if c == MISSING_REQUIRED]
                flags.append({"type": t["name"], "unit": u["name"], "path": u.get("path", ""),
                              "kind": "completed_but_missing", "fields": missing})
    return flags


def top_of(unit: dict[str, Any]) -> str:
    """The parent unit a unit belongs to: the first part of its Full Path (a top-level unit is its own parent)."""
    path = str(unit.get("path") or unit.get("name") or "").strip()
    return path.split("/")[0].strip()


def active_only(results: dict[str, Any], off: set[str]) -> dict[str, Any]:
    """The results with parent units turned OFF (and everything under them) left out, every summary counted again.
    Deficiencies and notes are kept (deficiencies on OFF equipment still show). Same as web lib/unitsOffCore.ts."""
    if not off:
        return results
    types_out = []
    for t in results["types"]:
        units = [u for u in t["units"] if top_of(u) not in off]
        if not units:
            continue
        summary = _summarize(units)
        if any("weighted_pct" in u for u in units):
            summary["weighted_pct"] = round(sum(u.get("weighted_pct", 100.0) for u in units) / len(units), 1)
        types_out.append({**t, "units": units, "summary": summary})
    return {**results, "types": types_out, "summary": _summarize([u for t in types_out for u in t["units"]])}


def dashboard_rows(results: dict[str, Any]) -> list[dict[str, Any]]:
    """One row per equipment type, for the Dashboard tab of the Google Sheet."""
    rows = []
    for t in results["types"]:
        s = t["summary"]
        rows.append({"project_number": results["project_number"], "type": t["name"], **s})
    return rows


def missing_by_field(type_result: dict[str, Any]) -> dict[str, int]:
    """How many units are missing each required field (helps techs see what to chase)."""
    counts: dict[str, int] = defaultdict(int)
    for u in type_result["units"]:
        for f, c in zip(type_result["fields"], u["codes"]):
            if c == MISSING_REQUIRED:
                counts[f["label"]] += 1
    return dict(sorted(counts.items(), key=lambda kv: -kv[1]))
