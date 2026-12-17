"""Downloads a project's full Excel export from BuildingStart (Airnab).

Based on Rick's airnab_downloader.py. Same steps, but the login comes from the
settings file (.env) instead of being written in the code, because this repo is public.

Needs:  pip install playwright   then   python -m playwright install chromium
"""

from __future__ import annotations

import re

import time
from pathlib import Path
from typing import Callable

LOGIN_URL = "https://live.buildingstart.com/pfe/PublicSite/Default/Login.aspx"
HOME_URL = "https://live.buildingstart.com/pfe/"

SEL_USERNAME = "#ctl00_ContentPlaceHolder1_lgvLogin_ctlLogin_lgnLogin_UserName"
SEL_PASSWORD = "#ctl00_ContentPlaceHolder1_lgvLogin_ctlLogin_lgnLogin_Password"
SEL_LOGIN_BTN = "#ctl00_ContentPlaceHolder1_lgvLogin_ctlLogin_lgnLogin_LoginButton"
SEL_PROJ_FILTER = "input[data-field='ProjectNumber']"


_WORD = re.compile(r"[a-z0-9]+")
_FILLER = {"the", "of", "and", "at", "for", "project", "site", "phase"}


def _words(text: str, number: str) -> set[str]:
    """Distinctive words of a project name, without the project number."""
    text = str(text or "").lower().replace(str(number or "").lower(), " ")
    return {w for w in _WORD.findall(text) if w not in _FILLER and not w.isdigit()}


def pick_project_row(row_names: list[str], project_number: str, project_name: str) -> int:
    """Which BuildingStart row to open when searching by number returns several projects.
    Picks the row whose name shares the most distinctive words with the Hitlist project name."""
    if len(row_names) == 1:
        return 0
    want = _words(project_name, project_number)
    row_words = [_words(n, project_number) for n in row_names]
    # 1. A row whose name is the same as the Hitlist name (ignoring the number, case and punctuation).
    exact = [i for i, words in enumerate(row_words) if words == want]
    if len(exact) == 1:
        return exact[0]
    # 2. Words that tell the rows apart; longer words count more ("Maple" beats "ES").
    shared = set.intersection(*row_words)          # e.g. the district name on both sites
    scores = [sum(len(w) for w in want & (words - shared)) for words in row_words]
    best = max(range(len(scores)), key=lambda i: scores[i])
    if scores[best] == 0 or scores.count(scores[best]) > 1:
        names = "; ".join(f"'{n.strip()}'" for n in row_names)
        raise RuntimeError(f"{len(row_names)} BuildingStart projects are numbered {project_number}: {names}. "
                           f"Change the Hitlist project name ('{project_name}') so it matches one of them.")
    return best
    # 3. Closest name overall: most words in common, then fewest extra words.
    ranks = [(len(want & words), -len(words - want)) for words in row_words]
    best = max(range(len(ranks)), key=lambda i: ranks[i])
    if ranks[best][0] == 0 or ranks.count(ranks[best]) > 1:
        names = "; ".join(f"'{n.strip()}'" for n in row_names)
        raise RuntimeError(f"{len(row_names)} BuildingStart projects are numbered {project_number}: {names}. "
                           f"Change the Hitlist project name ('{project_name}') so it matches one of them.")
    return best


def download_project_xlsx(project_number: str, output_dir: Path, username: str, password: str,
                          session_dir: Path = Path("browser_session"), headless: bool = True,
                          download_timeout_minutes: int = 15,
                          status: Callable[[str], None] = lambda m: print(f"[BuildingStart] {m}"),
                          project_name: str = "") -> Path:
    if not username or not password:
        raise RuntimeError("BUILDINGSTART_USERNAME / BUILDINGSTART_PASSWORD are not set in .env")
    from playwright.sync_api import sync_playwright

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    session_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        status("Opening BuildingStart")
        context = p.chromium.launch_persistent_context(
            str(session_dir), headless=headless, accept_downloads=True,
            viewport={"width": 1280, "height": 768}, args=["--disable-popup-blocking"])
        try:
            page = context.new_page()

            _open_project(page, project_number, project_name, username, password, status)

            # 5-6. Excel Export Tool dialog; find the Export button in the page or its frames
            status("Opening export tool")
            page.wait_for_selector("text=Excel Export Tool", timeout=30000)
            page.click("text=Excel Export Tool")
            export_frame = None
            for _ in range(60):
                for frame in page.frames:
                    try:
                        if frame.locator("#btn-export").count() > 0:
                            export_frame = frame
                            break
                    except Exception:  # noqa: BLE001 - frames come and go while loading
                        continue
                if export_frame is not None:
                    break
                time.sleep(0.5)
            if export_frame is None:
                raise RuntimeError("Export button did not appear within 30 seconds")

            # 7. Download
            status("Downloading export")
            btn = export_frame.locator("#btn-export")
            btn.wait_for(state="visible", timeout=30000)
            time.sleep(1)
            with page.expect_download(timeout=download_timeout_minutes * 60 * 1000) as dl:
                btn.click()
            out_path = output_dir / f"{project_number}_TAB_Report.xlsx"
            dl.value.save_as(str(out_path))
            status("Export downloaded")
            return out_path
        finally:
            context.close()


def _open_project(page, project_number: str, project_name: str, username: str, password: str,
                  status: Callable[[str], None]) -> None:
    """Log in (or reuse the saved session), find the project by number and open its page."""
    # 1. Log in, or reuse the saved session
    page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=30000)
    time.sleep(1)
    if "login" in page.url.lower():
        status("Logging in")
        page.fill(SEL_USERNAME, username)
        page.fill(SEL_PASSWORD, password)
        page.click(SEL_LOGIN_BTN)
        page.wait_for_url(lambda url: "login" not in url.lower(), timeout=30000)

    # 2-3. Project list, filtered by project number
    status("Finding the project")
    page.goto(HOME_URL, wait_until="domcontentloaded", timeout=30000)
    time.sleep(5)   # Kendo grid render
    box = page.locator(SEL_PROJ_FILTER)
    box.wait_for(timeout=20000)
    time.sleep(1)
    box.fill(project_number)
    time.sleep(3)   # grid filter

    # 4. Open the project (Project Name cell of the matching row)
    page.keyboard.press("Escape")
    time.sleep(1)
    rows = page.locator(f"tr:has-text('{project_number}')")
    if rows.count() == 0:
        raise RuntimeError(f"Project {project_number} was not found in BuildingStart")
    # Two sites under one contract can share a number: open the one whose name matches.
    if rows.count() > 1:
        names = [rows.nth(i).locator("td").nth(5).inner_text() for i in range(rows.count())]
        row = rows.nth(pick_project_row(names, project_number, project_name))
    else:
        row = rows.nth(0)
    cell = row.locator("td").nth(5)
    cell.wait_for(timeout=15000)
    cell.click()
    page.wait_for_load_state("domcontentloaded", timeout=30000)
    time.sleep(6)


# ---- deficiency report (PDF) ----------------------------------------------------------------
# Report Center: REPORTS (top menu) → expand "Project Deficiency Report" → "Download" next to "Deficiency Report".
# BuildingStart then adds a new "Deficiency Report" link (with its date and time) to the reports list on the right;
# clicking that link downloads the PDF. The report uses the filter saved in BuildingStart (Open + Recheck).

_REPORT_ROWS_JS = r"""
() => {
  const when = /\b[A-Z][a-z]{2} \d{1,2} \d{1,2}:\d{2}\b/;
  const out = [];
  for (const el of document.querySelectorAll('a, span, div, td, li')) {
    if (el.children.length > 1) continue;
    if ((el.textContent || '').trim() !== 'Deficiency Report') continue;
    let row = el.parentElement, hops = 0;
    while (row && hops < 5 && !when.test(row.innerText || '')) { row = row.parentElement; hops++; }
    if (!row || !when.test(row.innerText || '') || (row.innerText || '').length > 200) continue;
    out.push((row.innerText || '').replace(/\s+/g, ' ').trim());
  }
  return out;
}
"""

_REPORT_LINKS_JS = r"""
() => {
  // every "Deficiency Report" LINK in the reports list, with its row's text ("Deficiency Report Dec 17 12:42").
  // While BuildingStart is still making a report its row shows the name without a link.
  const when = /\b[A-Z][a-z]{2} \d{1,2} \d{1,2}:\d{2}\b/;
  const out = [];
  for (const el of document.querySelectorAll('a[href]')) {
    if ((el.textContent || '').trim() !== 'Deficiency Report') continue;
    let row = el.parentElement, hops = 0;
    while (row && hops < 5 && !when.test(row.innerText || '')) { row = row.parentElement; hops++; }
    if (row) out.push({ row: (row.innerText || '').replace(/\s+/g, ' ').trim(), href: el.href });
  }
  return out;
}
"""

_CLICK_DOWNLOAD_JS = r"""
() => {
  // BuildingStart marks each report's links with its name: <span class="ReportExecuteLinks"
  // data-reportdisplayname="Deficiency Report"><a class="Download">
  const exact = document.querySelector('.ReportExecuteLinks[data-reportdisplayname="Deficiency Report"] a.Download');
  if (exact) { exact.click(); return 'Deficiency Report (by name)'; }
  // otherwise: the "Download" on the "Deficiency Report" line (not "Project Deficiency Summary Report"): look up a few levels
  // from each Download for the smallest block whose text starts with "Deficiency Report"
  const norm = (t) => (t || '').replace(/\s+/g, ' ').trim();
  for (const el of document.querySelectorAll('a, span, button, input, div, td')) {
    const label = norm(el.children.length ? '' : (el.textContent || el.value || ''));
    if (label !== 'Download' && !(el.tagName === 'INPUT' && norm(el.value) === 'Download')) continue;
    let box = el.parentElement;
    for (let hops = 0; box && hops < 4; hops++, box = box.parentElement) {
      const line = norm(box.innerText);
      if (line.length > 120) break;
      if (/^Deficiency Report\b/.test(line) && !/Summary/i.test(line)) { el.click(); return line; }
      // label in a sibling cell: <td>Deficiency Report</td><td><a>Download</a></td>
      const prev = norm(box.previousElementSibling?.innerText);
      if (/^Deficiency Report$/.test(prev)) { el.click(); return prev + ' ' + line; }
    }
  }
  return '';
}
"""


def download_deficiency_report(project_number: str, output_dir: Path, username: str, password: str,
                               session_dir: Path = Path("browser_session"), headless: bool = True,
                               status: Callable[[str], None] = lambda m: print(f"[BuildingStart] {m}"),
                               project_name: str = "", debug_dir: Path | None = None,
                               wait_minutes: int = 10) -> Path:
    """Have BuildingStart build the project's Deficiency Report and download the PDF. On failure a screenshot and
    the page's HTML go to debug_dir (on the server only) so the step can be fixed."""
    if not username or not password:
        raise RuntimeError("BUILDINGSTART_USERNAME / BUILDINGSTART_PASSWORD are not set in .env")
    from playwright.sync_api import sync_playwright

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    session_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        status("Opening BuildingStart")
        context = p.chromium.launch_persistent_context(
            str(session_dir), headless=headless, accept_downloads=True,
            viewport={"width": 1400, "height": 900}, args=["--disable-popup-blocking"])
        page = context.new_page()
        try:
            _open_project(page, project_number, project_name, username, password, status)

            out_path = _report_center_download(page, context, output_dir / f"{project_number}_Deficiency_Report.pdf",
                                               status, wait_minutes, debug_dir=debug_dir)
            status("Report downloaded")
            return out_path
        except Exception:
            if debug_dir:
                try:
                    debug_dir.mkdir(parents=True, exist_ok=True)
                    stamp = time.strftime("%Y%m%d-%H%M%S")
                    page.screenshot(path=str(debug_dir / f"report-{stamp}.png"), full_page=True)
                    (debug_dir / f"report-{stamp}.html").write_text(page.content(), encoding="utf-8")
                except Exception:  # noqa: BLE001
                    pass
            raise
        finally:
            context.close()

def _report_center_download(page, context, out_path: Path, status: Callable[[str], None], wait_minutes: int = 10,
                            open_reports: bool = True, debug_dir: Path | None = None) -> Path:
    """From the project's page: Report Center → Project Deficiency Report → Download, wait for the new report in
    the list, download it to out_path."""
    if open_reports:
        status("Opening the Report Center")
        page.locator("a", has_text=re.compile(r"^\s*REPORTS\s*$", re.I)).first.click()
        page.wait_for_load_state("domcontentloaded", timeout=30000)
    page.get_by_text("Project Deficiency Report", exact=True).first.wait_for(timeout=30000)
    time.sleep(3)
    before = set(page.evaluate(_REPORT_ROWS_JS))
    before_links = {l["href"] for l in page.evaluate(_REPORT_LINKS_JS)}

    status("Building the deficiency report")
    page.get_by_text("Project Deficiency Report", exact=True).first.click()
    clicked = ""
    for _ in range(10):                      # the section may load a moment after it opens
        time.sleep(1.5)
        clicked = page.evaluate(_CLICK_DOWNLOAD_JS)
        if clicked:
            break
    if not clicked:
        raise RuntimeError("Couldn't find the Download link next to Deficiency Report in the Report Center")

    status("Waiting for BuildingStart to finish the report")
    url, seen_new = "", False
    deadline = time.time() + wait_minutes * 60
    reloaded = time.time()
    while time.time() < deadline:
        time.sleep(3)
        fresh = [l for l in page.evaluate(_REPORT_LINKS_JS) if l["href"] not in before_links and l["row"] not in before]
        if fresh:
            url = fresh[0]["href"]
            break
        seen_new = seen_new or any(r not in before for r in page.evaluate(_REPORT_ROWS_JS))
        if time.time() - reloaded > 45:          # the list may only update on a reload
            page.reload(wait_until="domcontentloaded")
            time.sleep(4)
            reloaded = time.time()
    if not url:
        what = "listed the new report but its link never appeared" if seen_new else "didn't list a new Deficiency Report"
        raise RuntimeError(f"BuildingStart {what} within {wait_minutes} minutes")

    status("Downloading the report")
    # The link opens in a new tab. First fetch it directly with the same sign-in (BuildingStart may still be finishing
    # the file, so try for a while); if that doesn't give a PDF, click the real link and take the download or the tab.
    body, note, last_bad = b"", "", b""
    for _ in range(8):
        r = context.request.get(url, timeout=120000)
        body = r.body() if r.ok else b""
        note = f"HTTP {r.status}, {r.headers.get('content-type', '?')}, {len(r.body() if r.ok else b'')} bytes"
        if body[:4] == b"%PDF":
            break
        last_bad = r.body()
        time.sleep(5)
    if body[:4] != b"%PDF":
        if debug_dir:
            debug_dir.mkdir(parents=True, exist_ok=True)
            (debug_dir / f"report-response-{time.strftime('%Y%m%d-%H%M%S')}.html").write_bytes(last_bad[:2_000_000])
        status("Downloading the report (opening the link)")
        page.evaluate("u => { for (const a of document.querySelectorAll('a')) if (a.href === u) "
                      "{ a.setAttribute('data-hitlist-report', '1'); a.removeAttribute('target'); return; } }", url)
        link = page.locator("a[data-hitlist-report='1']").first
        try:
            with page.expect_download(timeout=90000) as dl:
                link.click()                     # same tab (target removed): a PDF download, or the PDF shown
            dl.value.save_as(str(out_path))
            body = out_path.read_bytes()
        except Exception:  # noqa: BLE001 - the tab may show the PDF instead of downloading it
            tabs = [pg for pg in context.pages]
            for t in tabs:
                try:
                    r2 = context.request.get(t.url, timeout=120000)
                    if r2.ok and r2.body()[:4] == b"%PDF":
                        body = r2.body()
                        break
                except Exception:  # noqa: BLE001
                    continue
    if body[:4] != b"%PDF":
        raise RuntimeError(f"BuildingStart's report link didn't give a PDF ({note}). What it sent is saved in "
                           f"logs/buildingstart_debug as report-response-….html")
    out_path.write_bytes(body)
    if out_path.read_bytes()[:4] != b"%PDF":
        raise RuntimeError("The downloaded report isn't a PDF")
    return out_path
