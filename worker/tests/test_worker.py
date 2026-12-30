import json
from datetime import datetime, timedelta, timezone

from hitlist.config import Settings
from hitlist.mailer import Mailer
from hitlist.runner import process_next
from hitlist.store import HitlistStore, MemoryBackend, rows_to_rules, rules_to_rows
from hitlist.summary import send_weekly_summary

from conftest import SAMPLE_RULES


def make_store():
    store = HitlistStore(MemoryBackend())
    store.setup()
    store.seed_rules(SAMPLE_RULES)
    store.append("Users", [
        {"email": "boss@example.com", "name": "Boss Person", "role": "admin", "active": "yes"},
        {"email": "tech@example.com", "name": "Taylor Tech", "role": "tech", "active": "yes"}])
    store.append("Projects", [{"project_number": "99-001", "name": "Sample Building",
                               "tech": "Taylor", "status": "active"}])
    return store


def settings(tmp_path):
    return Settings(results_dir=tmp_path / "results", admin_emails=["rick@example.com"],
                    failure_emails=["rick@example.com"])


def test_setup_is_idempotent():
    store = make_store()
    assert store.setup() == []
    assert store.seed_rules(SAMPLE_RULES) == 0


def test_rules_round_trip():
    back = rows_to_rules([{k: str(v) for k, v in r.items()} for r in rules_to_rows(SAMPLE_RULES)])
    by_key = {t["key"]: t for t in back["types"]}
    assert [f["label"] for f in by_key["ahu"]["fields"]] == [f["label"] for f in SAMPLE_RULES["types"][0]["fields"]]
    assert by_key["vav_eh"]["parent_types"] == ["Terminal Unit"]
    assert by_key["vav"]["fields"][1]["when"] == [{"column": "Design Fan Airflow", "gt": 0.5}]


def test_refresh_success(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.request_refresh("99-001", "tech@example.com")
    assert process_next(store, s, mail, export_fn=lambda n: sample_export) is True
    assert process_next(store, s, mail, export_fn=lambda n: sample_export) is False   # queue empty

    job = store.rows("Queue")[0]
    assert job["status"] == "done" and job["message"] == "ok"
    p = store.project("99-001")
    assert p["last_sync_status"] == "ok" and p["units"] == "7" and p["open_deficiencies"] == "2"
    assert {r["type"] for r in store.rows("Dashboard")} == {"AHUs", "VAVs", "VAV Electric Heat",
                                                            "Electric Heat (sub-item)"}
    assert len(store.rows("History")) == 1
    # who pressed Sync: their name from Users, on Projects and on the History row
    assert p["last_sync_by"] == "Taylor Tech" and store.rows("History")[0]["synced_by"] == "Taylor Tech"
    assert (tmp_path / "results" / "99-001.json").exists()
    # A successful sync emails nobody but Rick, and only because the website hand-off failed (no APP_URL in tests).
    assert len(mail.sent) == 1 and mail.sent[0]["To"] == "rick@example.com"
    assert "APP_URL is not set" in mail.sent[0].get_body(("html",)).get_content()


def test_units_turned_off_are_left_out_of_the_sheet_but_sent_to_the_website(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.append("UnitsOff", [{"project_number": "99-001", "path": "AHU-1", "off_by": "tech@example.com", "off_at": "x"},
                              {"project_number": "99-002", "path": "AHU-2", "off_by": "tech@example.com", "off_at": "x"}])
    store.request_refresh("99-001", "tech@example.com")
    process_next(store, s, mail, export_fn=lambda n: sample_export)
    p = store.project("99-001")
    assert p["units"] == "2"                      # AHU-2 and AHU-3; AHU-1 and its VAVs and coils are OFF
    assert {r["type"] for r in store.rows("Dashboard")} == {"AHUs"}
    assert p["open_deficiencies"] == "2"          # deficiencies on OFF equipment still count
    saved = json.loads((tmp_path / "results" / "99-001.json").read_text())
    assert sum(len(t["units"]) for t in saved["types"]) == 7      # the website still gets every unit


def test_second_refresh_replaces_dashboard_rows(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    for _ in range(2):
        store.request_refresh("99-001", "Taylor")
        process_next(store, s, mail, export_fn=lambda n: sample_export)
    assert len(store.rows("Dashboard")) == 4
    assert len(store.rows("History")) == 2
    assert store.project("99-001")["last_sync_by"] == "Taylor"          # not an email: kept as given


def test_sync_by_unknown_email_or_server(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.request_refresh("99-001", "someone@example.com")
    process_next(store, s, mail, export_fn=lambda n: sample_export)
    assert store.project("99-001")["last_sync_by"] == "someone@example.com"
    store.request_refresh("99-001", "")
    process_next(store, s, mail, export_fn=lambda n: sample_export)
    assert store.project("99-001")["last_sync_by"] == "server"
    assert [r["synced_by"] for r in store.rows("History")] == ["someone@example.com", "server"]


def test_refresh_failure_emails_requester_and_admins(tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.request_refresh("99-001", "tech@example.com")

    def broken(_):
        raise RuntimeError("BuildingStart login failed")
    process_next(store, s, mail, export_fn=broken)
    job = store.rows("Queue")[0]
    assert job["status"] == "failed" and "Couldn't log in to BuildingStart" in job["message"]
    assert store.project("99-001")["last_sync_status"].startswith("failed")
    assert set(mail.sent[-1]["To"].split(", ")) == {"tech@example.com", "rick@example.com"}   # not the owner


def test_unknown_project_fails_cleanly(tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.request_refresh("00-000", "tech@example.com")
    process_next(store, s, mail, export_fn=lambda n: None)
    assert store.rows("Queue")[0]["status"] == "failed"


def test_weekly_summary(tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    now = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)
    store.update_project("99-001", last_sync=(now - timedelta(days=9)).isoformat())
    store.append("Projects", [{"project_number": "99-002", "name": "Other Site", "tech": "Taylor",
                               "status": "active"},
                              {"project_number": "99-003", "name": "Old Job", "tech": "Taylor",
                               "status": "archived"}])
    sent = send_weekly_summary(store, s, mail, now=now, dry_run=True)
    assert sent["tech@example.com"] == 2          # archived project left out
    assert sent["boss@example.com"] == 2 and sent["rick@example.com"] == 2
    body = mail.sent[0].get_body(("html",)).get_content()
    assert "Never synced" in body and "9 days ago" in body
    text = mail.sent[0].get_body(("plain",)).get_content()
    assert "99-001 Sample Building" in text and "Last sync: 9 days ago" in text and "<" not in text
    assert body.index("99-002") < body.index("99-001")   # never-synced listed first


def test_refresh_reports_each_step(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.request_refresh("99-001", "tech@example.com")
    seen = []
    original = store.set_job

    def spy(job, **changes):
        if "message" in changes:
            seen.append(changes["message"])
        original(job, **changes)
    store.set_job = spy

    def export(n, step):
        step("Logging in to BuildingStart")
        return sample_export
    process_next(store, s, mail, export_fn=export)
    assert seen[0] == "Starting"
    assert "Logging in to BuildingStart" in seen
    assert "Checking rules" in seen
    assert seen[-1] == "ok"


class _Resp:
    def __init__(self, code, text=""):
        self.status_code, self.text, self.ok = code, text, code < 400


def test_publish_explains_problems(monkeypatch, tmp_path):
    import requests
    from hitlist.runner import publish
    s = Settings(results_dir=tmp_path, app_url="hitlist.example.com/", worker_secret="x" * 32)
    calls = []

    def fake_post(url, **kw):
        calls.append(url)
        return _Resp(401)
    monkeypatch.setattr(requests, "post", fake_post)
    assert "WORKER_SECRET" in publish(s, "99-001", {"a": 1})
    assert calls == ["https://hitlist.example.com/api/worker/results/99-001"]
    monkeypatch.setattr(requests, "post", lambda url, **kw: _Resp(200))
    assert publish(s, "99-001", {"a": 1}) == ""


def test_project_rule_overrides_apply_to_that_project_only(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.append("Projects", [{"project_number": "99-002", "name": "Other Site", "status": "active"}])
    # On 99-001 only, Sheave MFG (AHU field 5) doesn't count.
    store.append("ProjectRules", [{"project_number": "99-001", "type_key": "ahu", "field": "Sheave MFG",
                                   "status": "ignore"}])
    for n in ("99-001", "99-002"):
        store.request_refresh(n, "tech@example.com")
        process_next(store, s, mail, export_fn=lambda _: sample_export)
    one = json.loads((tmp_path / "results" / "99-001.json").read_text(encoding="utf-8"))
    two = json.loads((tmp_path / "results" / "99-002.json").read_text(encoding="utf-8"))
    ahu1 = next(t for t in one["types"] if t["key"] == "ahu")
    ahu2 = next(t for t in two["types"] if t["key"] == "ahu")
    assert next(u for u in ahu1["units"] if u["name"] == "AHU-1")["codes"][4] == "-"
    assert next(u for u in ahu2["units"] if u["name"] == "AHU-1")["codes"][4] == "R"


def test_friendly_errors():
    from hitlist.exporter import ExportError
    from hitlist.runner import friendly_error
    assert "couldn't be read" in friendly_error(ValueError("invalid literal for int() with base 10: 'Infinity'"), "Reading export")
    assert "took too long" in friendly_error(TimeoutError("Timeout 30000ms exceeded"), "Opening export tool")
    assert friendly_error(ExportError("Project 99-9 was not found in BuildingStart")) == "Project 99-9 was not found in BuildingStart"


def test_export_with_infinity_is_readable(tmp_path):
    import openpyxl, zipfile, re
    from hitlist import read_export
    f = tmp_path / "inf.xlsx"
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Air Handling Unit"
    ws.append(["Full Path", "Equipment Name", "% Diff"]); ws.append(["AHU-1", "AHU-1", 12345])
    wb.save(f)
    # Rewrite the saved number as BuildingStart does after a divide-by-zero.
    with zipfile.ZipFile(f) as z:
        files = {n: z.read(n) for n in z.namelist()}
    name = next(n for n in files if n.startswith("xl/worksheets/sheet"))
    files[name] = files[name].replace(b"<v>12345</v>", b"<v>Infinity</v>")
    with zipfile.ZipFile(f, "w") as z:
        for n, b in files.items():
            z.writestr(n, b)
    e = read_export(f)
    assert e.sheets["Air Handling Unit"].rows[0]["% Diff"] == float("inf")


def test_pick_project_row_by_name():
    from hitlist.buildingstart import pick_project_row
    rows = ["NISD Maple Elementary", "NISD Cedar Point ES"]
    assert pick_project_row(rows, "99-083", "99-083 NISD Maple ES") == 0
    assert pick_project_row(rows, "99-083", "Cedar Point") == 1
    assert pick_project_row(["Only One"], "99-083", "anything") == 0
    import pytest
    with pytest.raises(RuntimeError, match="2 BuildingStart projects are numbered 99-083"):
        pick_project_row(rows, "99-083", "NISD")          # matches both equally
    with pytest.raises(RuntimeError):
        pick_project_row(rows, "99-083", "Somewhere Else")


def test_projects_sharing_a_number(sample_export, tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.append("Projects", [{"project_number": "99-001", "name": "Second Site", "status": "active",
                               "project_id": "99-001-2"}])
    calls = []

    def export(n, step, name="", folder=""):
        calls.append((n, name, folder))
        return sample_export
    store.request_refresh("99-001-2", "tech@example.com")
    process_next(store, s, mail, export_fn=export)
    assert calls == [("99-001", "Second Site", "99-001-2")]      # BuildingStart searched by real number + name
    assert store.project("99-001-2")["last_sync_status"] == "ok"
    assert store.project("99-001")["last_sync_status"] == ""       # the other site is untouched
    assert (tmp_path / "results" / "99-001-2.json").exists()
    assert "99-001 Second Site" in mail.sent[-1]["Subject"]


def test_update_rules_keeps_status():
    store = make_store()
    rows = store.rows("Rules")
    ahu = next(r for r in rows if r["type_key"] == "ahu" and r["field"] == "Manufacturer")
    store.update("Rules", ahu["_row"], {**ahu, "status": "optional", "columns": "Wrong Column", "export_sheet": "Old"})
    import copy
    rules = copy.deepcopy(SAMPLE_RULES)
    assert store.refresh_rule_mapping(rules, "ahu") >= 1
    ahu = next(r for r in store.rows("Rules") if r["type_key"] == "ahu" and r["field"] == "Manufacturer")
    assert ahu["columns"] == "Unit Manufacturer" and ahu["export_sheet"] == "Air Handling Unit"
    assert ahu["status"] == "optional"                   # the user's choice is kept
    assert store.refresh_rule_mapping(rules, "ahu") == 0  # nothing left to change


def test_update_rules_renames_fields_and_keeps_project_changes():
    import copy
    store = make_store()
    rules = copy.deepcopy(SAMPLE_RULES)
    ahu = next(t for t in rules["types"] if t["key"] == "ahu")
    old = ahu["fields"][0]["label"]
    store.append("ProjectRules", [{"project_number": "99-001", "type_key": "ahu", "field": old, "status": "ignore"}])
    ahu["fields"][0]["label"] = "Renamed Field"
    ahu["fields"][0]["status"] = "ignore"
    assert store.refresh_rule_mapping(rules, "ahu") == 1
    row = next(r for r in store.rows("Rules") if r["type_key"] == "ahu" and r["order"] in ("1", 1))
    assert row["field"] == "Renamed Field" and row["status"] != "ignore"      # status kept by default
    assert store.project_rule_overrides("99-001") == {("ahu", "Renamed Field"): "ignore"}
    assert store.refresh_rule_mapping(rules, "ahu", statuses=True) == 1
    row = next(r for r in store.rows("Rules") if r["type_key"] == "ahu" and r["order"] in ("1", 1))
    assert row["status"] == "ignore"


def test_update_rules_adds_new_fields():
    import copy
    store = make_store()
    rules = copy.deepcopy(SAMPLE_RULES)
    ahu = next(t for t in rules["types"] if t["key"] == "ahu")
    ahu["fields"].insert(1, {"label": "Brand New", "columns": ["Brand New"], "status": "optional"})
    count = lambda: len([r for r in store.rows("Rules") if r["type_key"] == "ahu"])
    before = count()
    assert store.refresh_rule_mapping(rules, "ahu") >= 1                       # by name: added at the end
    assert count() == before + 1
    store2 = make_store()
    store2.refresh_rule_mapping(rules, "ahu", statuses=True)                  # rewrite: same order as bundled
    rows = sorted((r for r in store2.rows("Rules") if r["type_key"] == "ahu"), key=lambda r: int(r["order"]))
    assert [r["field"] for r in rows] == [f["label"] for f in ahu["fields"]]


def test_update_rules_adds_a_new_type():
    import copy
    store = make_store()
    rules = copy.deepcopy(SAMPLE_RULES)
    rules["types"].append({"key": "newtype", "name": "New Things", "export_sheet": "New Thing",
                           "fields": [{"label": "Serial", "columns": ["Serial"], "status": "required"}]})
    assert store.refresh_rule_mapping(rules, "newtype") == 1
    assert any(r["type_key"] == "newtype" for r in store.rows("Rules"))
    assert store.refresh_rule_mapping(rules, "newtype") == 0


def test_never_emails_the_sending_gmail():
    m = Mailer("sender@example.com", "")
    m.send(["sender@example.com", "Sender@Example.com", "rick@example.com"], "x", "<p>x</p>")
    assert m.sent[-1]["To"] == "rick@example.com"
    m.send(["sender@example.com"], "x", "<p>x</p>")
    assert len(m.sent) == 1          # nothing left to send to


def test_interrupted_syncs_are_closed_on_startup():
    from hitlist.runner import recover_interrupted
    store = make_store()
    store.request_refresh("99-001", "tech@example.com")
    store.request_refresh("99-001", "tech@example.com")
    a, b = store.rows("Queue")
    store.set_job(a, status="running", message="Sending email")
    store.set_job(b, status="running", message="Downloading export")
    assert recover_interrupted(store) == 2
    a, b = store.rows("Queue")
    assert (a["status"], a["message"]) == ("done", "ok")
    assert b["status"] == "failed" and "restarted" in b["message"]


def test_pick_project_row_prefers_the_exact_or_closest_name():
    from hitlist.buildingstart import pick_project_row
    rows = ["99-127 Acme", "99-127 Acme Holdings Corp"]
    assert pick_project_row(rows, "99-127", "99-127 Acme") == 0             # exact
    assert pick_project_row(rows, "99-127", "Acme Holdings") == 1           # closest
    assert pick_project_row(rows, "99-127", "acme") == 0                    # case / number ignored


def test_customers_are_never_emailed_as_a_tech():
    store = make_store()
    store.append("Users", [{"email": "cust@example.com", "name": "Taylor Customer", "role": "customer", "active": "yes"}])
    assert store.email_for("Taylor") != "cust@example.com"


def test_heartbeat_records_server_time():
    store = make_store()
    store.heartbeat()
    store.heartbeat()                        # updates the same row, doesn't add another
    rows = [r for r in store.rows("Status") if r["name"] == "server_last_seen"]
    assert len(rows) == 1 and rows[0]["value"]


def test_weekly_summary_whats_new(tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    now = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)
    entries = [{"date": "2026-10-01", "audience": "all", "title": "New tab", "text": "Does a thing."},
               {"date": "2026-10-02", "audience": "admins", "title": "Admin bit", "text": "Only admins."},
               {"date": "2026-08-01", "audience": "all", "title": "Old news", "text": "Too old."}]
    send_weekly_summary(store, s, mail, now=now, dry_run=True, whats_new=entries)
    tech = next(m for m in mail.sent if m["To"] == "tech@example.com").get_body(("html",)).get_content()
    boss = next(m for m in mail.sent if m["To"] == "boss@example.com").get_body(("html",)).get_content()
    assert "New tab" in tech and "Admin bit" not in tech and "Old news" in tech     # newest 10, however old
    assert "New tab" in boss and "Admin bit" in boss
    assert tech.index("Sample Building") < tech.index("New in Hitlist")          # techs: projects first, What's new last
    tech_text = next(m for m in mail.sent if m["To"] == "tech@example.com").get_body(("plain",)).get_content()
    assert tech_text.index("Sample Building") < tech_text.index("NEW IN HITLIST")
    mail2 = Mailer("app@example.com", "")
    send_weekly_summary(store, s, mail2, now=now, dry_run=True, whats_new=[])
    assert "New in Hitlist" not in mail2.sent[0].get_body(("html",)).get_content()


def test_weekly_summary_whats_new_shows_ten_then_a_link(tmp_path):
    from hitlist.summary import whats_new_block
    now = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)
    entries = [{"date": f"2026-10-{d:02d}", "audience": "all", "title": f"Change {d}", "text": "x"} for d in range(1, 5)] * 4
    html, text = whats_new_block(entries, admin=False, now=now, app_url="https://site.example")
    assert html.count("Change ") == 10 and "See all 16 changes in Hitlist" in html
    assert 'href="https://site.example/help#whats-new"' in html and "...and 6 more: https://site.example/help#whats-new" in text
    admin_html, _ = whats_new_block(entries, admin=True, now=now, app_url="https://site.example")
    assert "https://site.example/admin/whats-new" in admin_html
    few, _ = whats_new_block(entries[:3], admin=False, now=now, app_url="https://site.example")
    assert "See all" not in few


def test_weekly_summary_shows_possible_issues(tmp_path):
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    now = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)
    store.update_project("99-001", last_sync=(now - timedelta(days=2)).isoformat(), gap_flags="3")
    send_weekly_summary(store, s, mail, now=now, dry_run=True, whats_new=[])
    msg = next(m for m in mail.sent if m["To"] == "tech@example.com")
    assert "Possible issues" in msg.get_body(("html",)).get_content()
    assert "Possible issues: 3" in msg.get_body(("plain",)).get_content()


def test_cleanup_removes_local_files_of_deleted_projects(tmp_path):
    from hitlist.runner import cleanup_deleted
    store = make_store()
    s = Settings(results_dir=tmp_path / "results", docs_dir=tmp_path / "docs", export_dir=tmp_path / "exports")
    for d in (s.results_dir, s.docs_dir, s.results_dir / "values"):
        d.mkdir()
        (d / "99-001.json").write_text("{}")
        (d / "99-999.json").write_text("{}")
    (s.export_dir / "99-001").mkdir(parents=True)
    (s.export_dir / "99-999").mkdir()
    removed = cleanup_deleted(store, s)
    assert len(removed) == 4
    assert (s.results_dir / "values" / "99-001.json").exists() and not (s.results_dir / "values" / "99-999.json").exists()
    assert (s.results_dir / "99-001.json").exists() and not (s.docs_dir / "99-999.json").exists()
    assert (s.export_dir / "99-001").exists() and not (s.export_dir / "99-999").exists()


def test_add_rule_field_adds_one_field_once():
    store = make_store()
    key = store.rows("Rules")[0]["type_key"]
    before = [r for r in store.rows("Rules") if r["type_key"] == key]
    assert store.add_rule_field(key, "Actual Air ΔT DB Cooling", ["Act. Air ΔT - DB Cooling"], "required")
    after = [r for r in store.rows("Rules") if r["type_key"] == key]
    assert len(after) == len(before) + 1
    new = after[-1]
    assert new["field"] == "Actual Air ΔT DB Cooling" and new["columns"] == "Act. Air ΔT - DB Cooling"
    assert new["status"] == "required" and int(new["order"]) == max(int(r["order"]) for r in before) + 1
    assert new["export_sheet"] == before[0]["export_sheet"]
    # a second time changes nothing
    assert not store.add_rule_field(key, "actual air δt db cooling", ["Other"], "required")
    assert len([r for r in store.rows("Rules") if r["type_key"] == key]) == len(after)


def test_column_names_match_either_delta_and_spacing():
    from hitlist.engine import col_key
    assert col_key("Act. Air ΔT - DB Cooling") == col_key("act.  air ∆T - DB Cooling ")


def test_add_bundled_fields_adds_only_new_columns():
    store = make_store()
    t = SAMPLE_RULES["types"][0]
    rows = [r for r in store.rows("Rules") if r["type_key"] == t["key"]]
    store.update("Rules", rows[0]["_row"], {**rows[0], "field": "Renamed by an admin"})   # renamed: not added again
    bundled = {"types": [{**t, "fields": t["fields"] + [
        {"label": "Actual Air ΔT DB Cooling", "columns": ["Act. Air ΔT - DB Cooling"], "status": "required"}]}]}
    assert store.add_bundled_fields(bundled, t["key"]) == ["Actual Air ΔT DB Cooling"]
    assert store.add_bundled_fields(bundled, t["key"]) == []
    assert len([r for r in store.rows("Rules") if r["type_key"] == t["key"]]) == len(rows) + 1


def test_move_rule_field_after_another():
    store = make_store()
    key = store.rows("Rules")[0]["type_key"]
    order = lambda: [r["field"] for r in sorted((r for r in store.rows("Rules") if r["type_key"] == key),  # noqa: E731
                                                 key=lambda r: int(r["order"]))]
    store.add_rule_field(key, "Actual Air ΔT DB Cooling", ["Act. Air ΔT - DB Cooling"])
    first, second = order()[0], order()[1]
    import pytest
    with pytest.raises(KeyError):                       # "Actual Airflow" starts the same way: ambiguous
        store.move_rule_field(key, "actual air", second)
    assert store.move_rule_field(key, "air cooling", second) == "Actual Air ΔT DB Cooling"
    assert order()[:3] == [first, second, "Actual Air ΔT DB Cooling"]
    assert sorted(int(r["order"]) for r in store.rows("Rules") if r["type_key"] == key) == list(range(1, len(order()) + 1))
    with pytest.raises(KeyError):
        store.move_rule_field(key, "no such field", first)


def test_complete_pct_is_work_per_unit(sample_export, tmp_path):
    from hitlist.completion import complete_pct, work_from_settings
    types = [{"key": "ahu", "units": [{"required": 20, "required_filled": 20}, {"required": 20, "required_filled": 10, "weighted_pct": 50}]},
             {"key": "chw_coil_sub", "units": [{"required": 4, "required_filled": 0}] * 2},
             {"key": "supply_outlet", "units": [{"required": 2, "required_filled": 2}] * 80 + [{"required": 2, "required_filled": 0}] * 20},
             {"key": "something_new", "units": [{"required": 0, "required_filled": 0}]}]           # nothing required: left out
    w = work_from_settings({"work_ahu": "4", "work_chw_coil_sub": "2", "work_supply_outlet": "0.1", "work_unit": "hours", "work_x": "abc"})
    assert w == {"ahu": 4.0, "chw_coil_sub": 2.0, "supply_outlet": 0.1}
    # AHUs 4 + 2 of 8, coils 0 of 4, outlets 8 of 10  ->  14 / 22
    assert complete_pct({"types": types}, w) == round(100 * 14 / 22, 1)
    # not set: every unit counts 1  ->  (1 + 0.5 + 0 + 80) / 104
    assert complete_pct({"types": types}, {}) == round(100 * 81.5 / 104, 1)
    assert complete_pct({"types": [], "summary": {"fields_pct": 42.0}}, w) == 42.0
    # written on each sync, to Projects and History
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    store.request_refresh("99-001", "tech@example.com")
    process_next(store, s, mail, export_fn=lambda n: sample_export)
    assert store.project("99-001")["complete_pct"] != "" and store.rows("History")[0]["complete_pct"] != ""


def test_completion_categories_match_the_website():
    import pathlib
    here = pathlib.Path(__file__).resolve().parents[2]
    a = (here / "web" / "content" / "completion-categories.json").read_text(encoding="utf-8")
    b = (here / "worker" / "hitlist" / "data" / "completion_categories.json").read_text(encoding="utf-8")
    assert a == b, "copy web/content/completion-categories.json to worker/hitlist/data/completion_categories.json"


def test_set_weights_copies_only_the_weights():
    store = make_store()
    key = SAMPLE_RULES["types"][0]["key"]
    first = [r for r in store.rows("Rules") if r["type_key"] == key][0]
    bundled = json.loads(json.dumps({"types": [SAMPLE_RULES["types"][0]]}))
    bundled["types"][0]["fields"][0].update({"weight": 12.5, "weight_group": "Unit Data"})
    store.update("Rules", first["_row"], {**first, "status": "optional"})          # an admin's choice stays
    assert store.set_weights(bundled, key) == 1
    row = [r for r in store.rows("Rules") if r["type_key"] == key][0]
    assert row["weight"] == "12.5" and row["weight_group"] == "Unit Data" and row["status"] == "optional"
    assert store.set_weights(bundled, key) == 0
    from hitlist.store import rows_to_rules
    f = rows_to_rules(store.rows("Rules"))["types"][0]["fields"][0]
    assert f["weight"] == "12.5" and f["weight_group"] == "Unit Data"


def test_update_many_writes_runs_of_rows():
    store = make_store()
    writes = []
    real = store.b.write
    store.b.write = lambda tab, start, rows: (writes.append((start, len(rows))), real(tab, start, rows))[1]
    rules = store.rows("Rules")
    rows = [r for r in rules[:3]] + [rules[5]]
    store.update_many("Rules", [(r["_row"], {**r, "weight": "7"}) for r in rows])
    assert writes == [(rules[0]["_row"], 3), (rules[5]["_row"], 1)]
    assert [r["weight"] for r in store.rows("Rules")[:3]] == ["7", "7", "7"] and store.rows("Rules")[5]["weight"] == "7"


def test_weekly_summary_counts_ready_for_retest(tmp_path):
    from hitlist.summary import item_key
    store, s, mail = make_store(), settings(tmp_path), Mailer("app@example.com", "")
    now = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)
    store.update_project("99-001", last_sync=(now - timedelta(days=1)).isoformat())
    defs = [{"path": "AHU-1", "number": "1", "open": True}, {"path": "AHU-1", "number": "2", "open": True},
            {"path": "VAV-3", "number": "4", "open": False}]
    s.results_dir.mkdir(parents=True)
    (s.results_dir / "99-001.json").write_text(json.dumps({"deficiencies": defs}))
    assert item_key(defs[0]) == "AHU-1#1"
    act = lambda k, v, at: {"project_number": "99-001", "item_key": k, "kind": "response", "value": v,
                            "by_email": "c@example.com", "by_name": "Casey Customer", "by_role": "customer", "at": at}
    store.append("PunchActivity", [
        act("AHU-1#1", "fixed", "2026-10-01T10:00:00+00:00"),
        act("AHU-1#2", "fixed", "2026-10-01T10:00:00+00:00"),
        act("AHU-1#2", "in_progress", "2026-10-02T10:00:00+00:00"),   # changed its mind: not ready
        act("VAV-3#4", "fixed", "2026-10-01T10:00:00+00:00"),         # already closed by PFE: not counted
    ])
    send_weekly_summary(store, s, mail, now=now, dry_run=True, whats_new=[])
    msg = next(m for m in mail.sent if m["To"] == "tech@example.com")
    assert "Ready for retest" in msg.get_body(("html",)).get_content()
    assert "Ready for retest: 1" in msg.get_body(("plain",)).get_content()


def test_mailer_sends_through_the_website_then_falls_back(monkeypatch):
    import requests
    calls = []

    class R:
        def __init__(self, ok): self.ok, self.status_code, self.text = ok, 200 if ok else 502, ""

    def fake_post(url, json=None, headers=None, timeout=None):
        calls.append((url, json["to"], headers["x-worker-secret"]))
        return R(len(calls) == 1)                                  # first OK, second refused

    monkeypatch.setattr(requests, "post", fake_post)
    smtp_used = []
    monkeypatch.setattr("smtplib.SMTP_SSL", lambda *a, **k: smtp_used.append(1) or (_ for _ in ()).throw(RuntimeError("no smtp in tests")))
    m = Mailer("app@example.com", "", relay_url="https://site.example/", relay_secret="s" * 20)
    m.send(["boss@example.com"], "Hello", "<p>Hi</p>")
    assert calls[0] == ("https://site.example/api/worker/mail", ["boss@example.com"], "s" * 20)
    m.send(["boss@example.com"], "Again", "<p>Hi</p>")             # website refused; no Gmail password -> nothing more
    assert len(calls) == 2 and not smtp_used


def _report_pdf(path, items):
    """A made-up deficiency report: a logo on every page, then 'Issue ID' blocks with photos under some."""
    import pymupdf
    doc = pymupdf.open()
    logo = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 300, 60), False)
    logo.clear_with(200)
    logo_bytes = logo.tobytes("png")
    for page_items in items:
        page = doc.new_page()
        page.insert_image(pymupdf.Rect(170, 18, 470, 76), stream=logo_bytes)
        y = 100
        for num, n_photos in page_items:
            page.insert_text((54, y), f"Issue ID: {num} Status: Open Issue Priority: High")
            y += 20
            for k in range(n_photos):
                pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 400, 300), False)
                pix.clear_with(40 + 60 * k + int(num) % 50)
                page.insert_image(pymupdf.Rect(54 + 180 * k, y, 230 + 180 * k, y + 130), stream=pix.tobytes("png"))
            if n_photos:
                y += 135
                page.insert_text((54, y), "Captured: 10/6/2026 8:54 AM")
            y += 30
    doc.save(path)


def test_photos_are_matched_to_their_items_and_the_logo_is_skipped(tmp_path):
    from hitlist.photos import extract_photos, norm_number
    pdf = tmp_path / "r.pdf"
    _report_pdf(pdf, [[("0009", 0), ("0026", 2)], [("0055", 1), ("0060", 0)]])
    got = extract_photos(pdf)
    assert sorted(got) == ["26", "55"]
    assert len(got["26"]) == 2 and len(got["55"]) == 1
    assert got["26"][0]["captured"] == "10/6/2026 8:54 AM" and got["26"][0]["jpeg"][:2] == b"\xff\xd8"
    assert norm_number("0026") == "26" and norm_number("0") == "0"


def test_update_photos_sends_only_new_photos_once(tmp_path):
    from hitlist.photos import update_photos
    pdf = tmp_path / "r.pdf"
    _report_pdf(pdf, [[("0026", 1)]])

    class Dbx:
        def folders(self, path): return [{".tag": "folder", "name": "Deficiency Reports", "path_lower": "/p/dr"}]
        def list_all(self, path): return [{".tag": "file", "name": "Job TAB Deficiency Report 12-14-26.pdf", "id": "id:1",
                                           "content_hash": "h1", "client_modified": "2026-12-14T12:00:00Z"}]
        def download(self, path, dest): dest.write_bytes(pdf.read_bytes()); return dest

    sent, manifests = [], []
    local = tmp_path / "photos" / "99-001.json"
    msg = update_photos(Dbx(), {"path_lower": "/p"}, local, lambda i, b: sent.append(i), manifests.append)
    assert msg.startswith("1 photo") and len(sent) == 1 and list(manifests[0]["items"]) == ["26"]
    assert update_photos(Dbx(), {"path_lower": "/p"}, local, lambda i, b: sent.append(i), manifests.append) == "unchanged"
    assert len(sent) == 1
    # the PDF copy for the website: sent once, also for a report whose photos were sent before
    pdfs = []
    msg = update_photos(Dbx(), {"path_lower": "/p"}, local, lambda i, b: sent.append(i), manifests.append,
                        lambda b, meta: pdfs.append(meta["name"]))
    assert msg.startswith("sent the PDF") and pdfs == ["Job TAB Deficiency Report 12-14-26.pdf"] and len(sent) == 1
    assert update_photos(Dbx(), {"path_lower": "/p"}, local, lambda i, b: sent.append(i), manifests.append,
                         lambda b, meta: pdfs.append(meta["name"])) == "unchanged"


class _FakeDbx:
    """A project folder with Drawings and Specs and Submittal but no Deficiency Reports folder yet."""
    def __init__(self):
        self.tree = {"/jobs/99-001 sample building": ["Drawings and Specs", "Submittal"]}
        self.created, self.uploaded = [], []

    def use_team_space(self): return True

    def metadata(self, path):
        return {".tag": "folder", "id": "id:job", "name": "99-001 Sample Building",
                "path_lower": "/jobs/99-001 sample building", "path_display": "/Jobs/99-001 Sample Building"}

    def folders(self, path):
        return [{".tag": "folder", "name": n, "path_lower": f"{path}/{n.lower()}", "path_display": f"{path}/{n}"}
                for n in self.tree.get(path, [])]

    def list_all(self, path): return [{".tag": "file", "name": n.split("/")[-1], "client_modified": "2026-12-17T13:00:00Z"}
                                      for n, _ in self.uploaded]

    def create_folder(self, path):
        self.created.append(path)
        parent, name = path.rsplit("/", 1)
        self.tree.setdefault(parent.lower(), []).append(name)
        return {".tag": "folder", "name": name, "path_lower": path.lower(), "path_display": path}

    def upload_new(self, path, data):
        self.uploaded.append((path, data))
        return {"name": path.rsplit("/", 1)[-1], "path_display": path}


def _report_settings(tmp_path):
    s = settings(tmp_path)
    s.dropbox_app_key, s.dropbox_app_secret, s.dropbox_refresh_token = "k", "s", "t"
    s.export_dir = tmp_path / "exports"
    return s


def test_report_job_saves_the_checked_report_to_a_new_deficiency_reports_folder(tmp_path, sample_export):
    from datetime import date
    from hitlist.runner import process_report_job
    store, s = make_store(), _report_settings(tmp_path)
    store.update_project("99-001", dropbox_id="id:job")
    store.request_refresh("99-001", "tech@example.com", kind="report")
    job = store.next_job()

    def report_fn(number, name, step, out_dir):
        out_dir.mkdir(parents=True, exist_ok=True)
        _report_pdf(out_dir / "r.pdf", [[("0001", 0), ("0003", 0)]])     # the two Open items in the sample export
        return out_dir / "r.pdf"
    dbx = _FakeDbx()
    process_report_job(store, s, job, lambda n: sample_export, report_fn=report_fn, dbx=dbx, day=date(2026, 12, 17))
    done = next(j for j in store.rows("Queue") if j.get("kind") == "report")
    assert done["status"] == "done", done["message"]
    assert dbx.created == ["/Jobs/99-001 Sample Building/Deficiency Reports"]
    assert dbx.uploaded[0][0] == "/Jobs/99-001 Sample Building/Deficiency Reports/Sample Building TAB Deficiency Report 12-17-26.pdf"
    assert "2 items" in done["message"]


def test_report_job_refuses_a_report_that_does_not_match_the_open_items(tmp_path, sample_export):
    from hitlist.runner import process_report_job
    store, s = make_store(), _report_settings(tmp_path)
    store.update_project("99-001", dropbox_id="id:job")
    store.request_refresh("99-001", "tech@example.com", kind="report")
    job = store.next_job()

    def report_fn(number, name, step, out_dir):
        out_dir.mkdir(parents=True, exist_ok=True)
        _report_pdf(out_dir / "r.pdf", [[("0001", 0), ("0002", 0), ("0003", 0)]])   # 0002 is Fixed: filter changed
        return out_dir / "r.pdf"
    dbx = _FakeDbx()
    process_report_job(store, s, job, lambda n: sample_export, report_fn=report_fn, dbx=dbx)
    done = next(j for j in store.rows("Queue") if j.get("kind") == "report")
    assert done["status"] == "failed" and "doesn't match" in done["message"] and "Nothing was saved" in done["message"]
    assert not dbx.uploaded


def test_report_name_drops_characters_windows_does_not_allow():
    from datetime import date
    from hitlist.punchreport import report_name
    assert report_name('Job: "A/B" Site.', date(2026, 1, 5)) == "Job AB Site TAB Deficiency Report 01-05-26.pdf"


def test_dropbox_retries_when_the_connection_drops(monkeypatch):
    import requests
    from hitlist import dropbox as d
    monkeypatch.setattr(d.time, "sleep", lambda s: None)
    calls = []

    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise requests.ConnectionError("An existing connection was forcibly closed by the remote host")
        return "ok"
    assert d._with_retries(flaky) == "ok" and len(calls) == 3


def test_punch_email_decisions():
    from datetime import date
    from hitlist.punchmail import decide, runs_today
    mon, tue = date(2026, 12, 21), date(2026, 12, 22)
    assert runs_today("weekly", mon) and not runs_today("weekly", tue) and runs_today("daily", tue)
    assert not runs_today("off", mon) and not runs_today("daily", date(2026, 12, 26))   # Saturday
    sent = lambda d, ids, kind="new": {"status": "sent", "kind": kind, "sent_at": f"{d}T13:00:00+00:00", "item_ids": ids}
    # first email: everything open is new
    d = decide("weekly", mon, {"1", "3"}, set(), [], False)
    assert d.kind == "new" and d.new_ids == {"1", "3"}
    # a new item since the last email
    d = decide("weekly", mon, {"1", "3", "7"}, set(), [sent("2026-12-14", "1,3")], False)
    assert d.kind == "new" and d.new_ids == {"7"}
    # nothing new, only 7 days: nothing
    assert decide("weekly", mon, {"1", "3"}, set(), [sent("2026-12-14", "1,3")], False).kind is None
    # nothing new, 14+ days: follow-up, unless the customer answered lately or everything open is marked Fixed
    old = [sent("2026-12-07", "1,3")]
    assert decide("weekly", mon, {"1", "3"}, set(), old, False).kind == "followup"
    assert decide("weekly", mon, {"1", "3"}, set(), old, True).kind is None
    assert decide("weekly", mon, {"1", "3"}, {"1", "3"}, old, False).kind is None
    # follow-ups only on Mondays; never twice in one day; four in a row is the limit
    assert decide("daily", tue, {"1", "3"}, set(), old, False).kind is None
    assert decide("weekly", mon, {"1", "3", "9"}, set(), [sent("2026-12-21", "1,3")], False).kind is None
    four = [sent("2026-10-01", "1,3")] + [sent(f"2026-1{m}-0{k}", "1,3", "followup") for m, k in ((0, 8), (1, 2), (1, 6), (2, 1))]
    d = decide("weekly", mon, {"1", "3"}, set(), four, False)
    assert d.kind is None and d.flag == "followups_used_up"
    # follow-ups only: no new-item emails
    assert decide("followups", mon, {"1", "3", "7"}, set(), old, False).kind == "followup"
    assert decide("off", mon, {"1"}, set(), [], False).kind is None


def _synced(tmp_path, sample_export, live=False):
    """A store where a tech has synced 99-001 (Open items 1 and 3), and the settings."""
    store, s = make_store(), _report_settings(tmp_path)
    if live:
        store.append("Settings", [{"setting": "punch_emails_live", "value": "on"}])
    store.update_project("99-001", dropbox_id="id:job", punch_emails="weekly")     # the tech turned them on
    store.request_refresh("99-001", "tech@example.com")
    process_next(store, s, Mailer("app@example.com", ""), export_fn=lambda n: sample_export)
    return store, s


def test_deficiency_emails_are_off_until_a_tech_turns_them_on(tmp_path, sample_export):
    from hitlist.punchmail import mode_of
    from hitlist.runner import punch_tick
    assert mode_of({"punch_emails": ""}) == "off" and mode_of({}) == "off"
    store, s = make_store(), settings(tmp_path)                 # a project nobody has turned on
    store.update_project("99-001", punch_due="old")
    store.request_refresh("99-001", "tech@example.com")
    process_next(store, s, Mailer("app@example.com", ""), export_fn=lambda n: sample_export)
    assert store.project("99-001")["punch_due"] == ""
    assert punch_tick(store, s, datetime(2026, 12, 21, 5, 1).astimezone()) == 0 and not store.rows("PunchEmails")


def test_a_sync_notes_the_next_deficiency_email(tmp_path, sample_export):
    store, s = _synced(tmp_path, sample_export)
    due = store.project("99-001")["punch_due"]
    assert due.startswith("Deficiency email due Mon") and "2 new items" in due


def test_switched_off_the_morning_check_only_notes_what_would_go(tmp_path, sample_export):
    from hitlist.runner import punch_tick
    store, s = _synced(tmp_path, sample_export)
    monday = datetime(2026, 12, 21, 5, 1).astimezone()
    assert punch_tick(store, s, monday) == 0                  # nothing queued: no BuildingStart work at all
    rows = store.rows("PunchEmails")
    assert len(rows) == 1 and rows[0]["status"] == "would_send" and rows[0]["new_ids"] == "1,3"
    assert punch_tick(store, s, monday) == 0 and len(store.rows("PunchEmails")) == 1     # once a day
    tuesday = datetime(2026, 12, 22, 5, 1).astimezone()
    assert punch_tick(store, s, tuesday) == 0 and len(store.rows("PunchEmails")) == 1    # weekly: Mondays only


def test_switched_on_due_projects_get_the_report_and_the_email(tmp_path, sample_export):
    from hitlist.runner import process_punch_job, punch_tick
    store, s = _synced(tmp_path, sample_export, live=True)
    store.append("Projects", [{"project_number": "99-002", "name": "Never Synced", "tech": "Taylor", "status": "active"}])
    monday = datetime(2026, 12, 21, 5, 1).astimezone()
    assert punch_tick(store, s, monday) == 1                  # only the synced project with something due
    job = next(j for j in store.rows("Queue") if j.get("kind") == "punch")
    assert job["project_number"] == "99-001"

    def report_fn(number, name, step, out_dir):
        out_dir.mkdir(parents=True, exist_ok=True)
        _report_pdf(out_dir / "r.pdf", [[("0001", 0), ("0003", 0)]])
        return out_dir / "r.pdf"
    sent = []
    process_punch_job(store, s, job, report_fn=report_fn, dbx=_FakeDbx(), now=datetime(2026, 12, 21, 7, 30).astimezone(),
                      send=lambda p: sent.append(p) or "sent")
    assert len(sent) == 1 and sent[0]["kind"] == "new" and sent[0]["item_ids"] == "1,3" and sent[0]["new_ids"] == "1,3"
    done = next(j for j in store.rows("Queue") if j.get("kind") == "punch")
    assert done["status"] == "done" and "sent" in done["message"]


def test_the_report_is_the_current_list(tmp_path, sample_export):
    """Items closed in BuildingStart after the tech's sync: the report decides; nothing new left = no email."""
    from hitlist.runner import process_punch_job
    store, s = _synced(tmp_path, sample_export, live=True)
    store.append("PunchEmails", [{"project_number": "99-001", "id": "x", "kind": "new", "status": "sent",
                                  "sent_at": "2026-12-18T13:00:00+00:00", "item_ids": "1"}])
    store.request_refresh("99-001", "server", kind="punch")
    job = next(j for j in store.rows("Queue") if j.get("kind") == "punch")

    def report_fn(number, name, step, out_dir):              # item 3 was closed after the sync
        out_dir.mkdir(parents=True, exist_ok=True)
        _report_pdf(out_dir / "r.pdf", [[("0001", 0)]])
        return out_dir / "r.pdf"
    sent = []
    process_punch_job(store, s, job, report_fn=report_fn, dbx=_FakeDbx(), now=datetime(2026, 12, 21, 7, 30).astimezone(),
                      send=lambda p: sent.append(p) or "sent")
    assert not sent
    done = next(j for j in store.rows("Queue") if j.get("kind") == "punch")
    assert done["status"] == "done" and "No deficiency email after all" in done["message"]


def test_monday_email_deficiency_section_is_short(tmp_path):
    store, s = make_store(), settings(tmp_path)
    now = datetime(2026, 12, 21, 12, tzinfo=timezone.utc)
    store.update_project("99-001", last_sync=(now - timedelta(days=1)).isoformat(), punch_emails="daily",
                         punch_due="Deficiency email due Tue Dec 22, 7 AM (2 new items)")
    store.append("PunchEmails", [
        {"project_number": "99-001", "id": str(i), "kind": "new", "status": "would_send", "sent_at": f"2026-12-{15 + i}T11:10:00+00:00",
         "items": "2", "new_ids": "1,3"} for i in range(5)])                       # a week of daily checks
    mail = Mailer("app@example.com", "")
    send_weekly_summary(store, s, mail, now=now, dry_run=True, whats_new=[])
    tech = next(m for m in mail.sent if m["To"] == "tech@example.com").get_body(("plain",)).get_content()
    boss = next(m for m in mail.sent if m["To"] == "boss@example.com").get_body(("plain",)).get_content()
    assert "DEFICIENCY EMAILS" not in tech and "deficiency emails are off" not in tech     # switched off: nothing for techs
    line = next(l for l in boss.splitlines() if l.startswith(" - 99-001"))
    assert line.count("would have sent") == 1 and "(2 new)" in line and "next: Tue Dec 22 (2 new items)" in line
    # switched on: the tech sees the same one line, and a single reminder for projects that are off
    store.append("Settings", [{"setting": "punch_emails_live", "value": "on"}])
    store.append("Projects", [{"project_number": "99-002", "name": "Second Job", "tech": "Taylor Tech", "status": "active",
                               "last_sync": (now - timedelta(days=2)).isoformat()}])
    mail = Mailer("app@example.com", "")
    send_weekly_summary(store, s, mail, now=now, dry_run=True, whats_new=[])
    tech = next(m for m in mail.sent if m["To"] == "tech@example.com").get_body(("plain",)).get_content()
    assert "DEFICIENCY EMAILS" in tech and "Automatic deficiency emails are off for 99-002" in tech
