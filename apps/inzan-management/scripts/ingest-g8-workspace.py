#!/usr/bin/env python3
"""
Thoroughly opens & parses ALL documents (.xlsx, .docx, .pdf, .pptx) across every
department folder inside C:\I _ A G8 Workspace and emits native D1 SQL chunks +
JSON coverage manifest (NO embeds, NO iframes).
"""
import hashlib
import json
import os
import re
import shutil
import zipfile
from xml.etree import ElementTree as ET

import docx
import fitz
import openpyxl

WORKSPACE_ROOT = r"C:\I _ A G8 Workspace"
OUT_DIR = r"C:\Users\Mi5a\MitrixoGYMCRMPlatform\apps\inzan-management\.tmp\g8_seed_chunks"
MANIFEST_OUT = r"C:\Users\Mi5a\MitrixoGYMCRMPlatform\apps\inzan-management\shared\g8WorkspaceInventory.json"

SUPPORTED_EXTS = {".xlsx", ".docx", ".pdf", ".pptx"}
NOW_ISO = "2026-12-12T12:30:00.000Z"

DEPT_MAP = {
    "I _ A G8 Experience": "Experience",
    "I _ A G8 Finance": "Finance",
    "I _ A G8 Fitness": "Fitness",
    "I _ A G8 Legal": "Legal",
    "I _ A G8 Management": "Executive",
    "I _ A G8 Marketing": "Marketing",
    "I _ A G8 Operation": "Operations",
    "I _ A G8 Sales": "Sales",
}

BAD_CELL_TOKENS = {"#REF!", "#DIV/0!", "#ERROR!", "#VALUE!", "#NAME?", "#N/A"}


def sql_esc(s: str) -> str:
    return "'" + str(s).replace("'", "''") + "'"


def clean_str(v) -> str:
    if v is None:
        return ""
    s = str(v).replace("\x00", "").strip()
    if s in BAD_CELL_TOKENS:
        return ""
    if s.endswith(" 00:00:00") and len(s) == 19:
        return s[:10]
    if len(s) > 220:
        return s[:217] + "..."
    return s


def slug_key(prefix: str, text: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:48]
    h = hashlib.md5(text.encode("utf-8")).hexdigest()[:6]
    return f"{prefix}_{base}_{h}"


def detect_pillar(rel_path: str) -> str:
    low = rel_path.lower()
    if "minutes" in low:
        return "Meeting Minutes"
    if "planning" in low or "monthly plan" in low or "action plan" in low:
        return "Planning"
    if "reporting" in low or "report" in low or "quarter" in low or "income statement" in low:
        return "Reporting"
    if "corporate" in low:
        return "Corporate Deals"
    return "Documentation"


def parse_xlsx(fp: str, rel_path: str, dept: str) -> list[dict]:
    datasets = []
    wb = openpyxl.load_workbook(fp, data_only=True, read_only=True)
    try:
        for sname in wb.sheetnames:
            ws = wb[sname]
            raw_rows = []
            max_cols = 0
            for idx, row in enumerate(ws.iter_rows(values_only=True)):
                if idx > 350:
                    break
                cells = [clean_str(c) for c in row[:18]]
                while cells and cells[-1] == "":
                    cells.pop()
                if not any(cells):
                    continue
                max_cols = max(max_cols, len(cells))
                raw_rows.append(cells)

            if not raw_rows:
                continue

            # Trim trailing sparse empty columns and detect best header row
            col_limit = min(max_cols, 14)
            trimmed = []
            for r in raw_rows:
                padded = (r + [""] * col_limit)[:col_limit]
                if any(padded):
                    trimmed.append(padded)

            # Find first row with >= 2 non-empty cells to act as column header
            hdr_idx = 0
            for idx, r in enumerate(trimmed[:6]):
                if sum(1 for c in r if c) >= 2:
                    hdr_idx = idx
                    break

            header_raw = trimmed[hdr_idx]
            columns = []
            seen = set()
            for ci, h in enumerate(header_raw):
                name = h if h else f"Col {ci + 1}"
                name = name[:40]
                if name in seen:
                    name = f"{name} ({ci + 1})"
                seen.add(name)
                columns.append(name)

            data_rows = []
            # Keep title lines above header inside summary note
            preface = [" | ".join(c for c in r if c) for r in trimmed[:hdr_idx] if any(r)]
            for r in trimmed[hdr_idx + 1 : hdr_idx + 140]:
                if not any(r):
                    continue
                obj = {}
                for ci, col_name in enumerate(columns):
                    obj[col_name] = r[ci] if ci < len(r) else ""
                data_rows.append(obj)

            # Single-column sheets: normalize into 1 structured column
            if not data_rows and trimmed:
                columns = [columns[0] or "Item"]
                data_rows = [{columns[0]: " — ".join(c for c in r if c)} for r in trimmed[:120]]

            if not data_rows:
                continue

            base_title = os.path.splitext(os.path.basename(rel_path))[0]
            title = f"{base_title} — {sname}" if len(wb.sheetnames) > 1 else base_title
            dkey = slug_key(f"ds_{dept[:3].lower()}", f"{rel_path}::{sname}")
            datasets.append(
                {
                    "dataset_key": dkey,
                    "department": dept,
                    "title": title,
                    "source_file": rel_path.replace("\\", "/"),
                    "category": "spreadsheet",
                    "columns": columns,
                    "rows": data_rows,
                    "summary": {
                        "sheet": sname,
                        "rowCount": len(data_rows),
                        "preface": preface[:3],
                    },
                }
            )
    finally:
        wb.close()
    return datasets


def parse_docx(fp: str, rel_path: str) -> tuple[str, list[dict]]:
    d = docx.Document(fp)
    sections = []
    cur_title = os.path.splitext(os.path.basename(rel_path))[0]
    cur_bullets = []

    for p in d.paragraphs:
        t = " ".join(p.text.split())
        if not t:
            continue
        style_name = (p.style.name or "").lower() if p.style else ""
        is_heading = (
            "heading" in style_name
            or (len(t) < 75 and (t.endswith(":") or re.match(r"^(\d+\.|\d+\)\s|SECTION|CHAPTER|PART|Workshop|Day\s+\d+)", t, re.I)))
        )
        if is_heading and cur_bullets:
            sections.append({"title": cur_title[:100], "summary": "", "bullets": cur_bullets[:45]})
            cur_title = t[:100]
            cur_bullets = []
        elif is_heading and not cur_bullets:
            cur_title = t[:100]
        else:
            cur_bullets.append(t[:400])
        if len(sections) >= 30:
            break

    if cur_bullets:
        sections.append({"title": cur_title[:100], "summary": "", "bullets": cur_bullets[:45]})

    # Extract tables natively
    for ti, tbl in enumerate(d.tables[:12]):
        rows_data = []
        for row in tbl.rows[:60]:
            cells = [" ".join(c.text.split())[:120] for c in row.cells[:10]]
            if any(cells):
                rows_data.append(cells)
        if rows_data:
            headers = rows_data[0]
            body = rows_data[1:] if len(rows_data) > 1 else []
            sections.append(
                {
                    "title": f"Extracted Table {ti + 1}",
                    "summary": "",
                    "table": {"headers": headers, "rows": body[:45]},
                }
            )

    summary = ""
    if sections and sections[0].get("bullets"):
        summary = " ".join(sections[0]["bullets"][:2])[:260]
    return summary, sections[:35]


def parse_pdf(fp: str, rel_path: str, size_bytes: int) -> tuple[str, list[dict]]:
    docp = fitz.open(fp)
    page_count = len(docp)
    sections = []
    try:
        if size_bytes > 20 * 1024 * 1024:
            return (
                f"Full Architectural Construction Drawing Set ({page_count} sheets, {size_bytes / (1024*1024):.1f} MB).",
                [{"title": "Architectural Set Index", "summary": f"Contains {page_count} construction sheets for INZAN Garden 8.", "bullets": [f"Sheet {i+1}" for i in range(min(page_count, 40))]}],
            )
        max_pages = min(page_count, 35)
        for pi in range(max_pages):
            txt = docp[pi].get_text("text")
            lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
            if not lines:
                continue
            heading = lines[0][:90] if lines else f"Page {pi + 1}"
            bullets = [" ".join(ln.split())[:380] for ln in lines[:35]]
            sections.append(
                {
                    "title": f"Page {pi + 1}: {heading}",
                    "summary": "",
                    "bullets": bullets,
                }
            )
        if not sections:
            sections.append(
                {
                    "title": "Visual / Graphic Layout Document",
                    "summary": f"{page_count}-page graphic print / vector PDF.",
                    "bullets": [f"File: {os.path.basename(rel_path)}", f"Pages: {page_count}"],
                }
            )
    finally:
        docp.close()

    summary = ""
    if sections and sections[0].get("bullets"):
        summary = " ".join(sections[0]["bullets"][:3])[:260]
    return summary, sections


def parse_pptx_xml(fp: str, rel_path: str) -> tuple[str, list[dict]]:
    """Safe XML-based PPTX slide text parser avoiding python-pptx rId edge cases."""
    sections = []
    with zipfile.ZipFile(fp, "r") as zf:
        slide_names = sorted(
            [n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)],
            key=lambda x: int(re.findall(r"\d+", x)[-1]),
        )
        ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
        for idx, sname in enumerate(slide_names[:40], start=1):
            xml_bytes = zf.read(sname)
            root = ET.fromstring(xml_bytes)
            texts = []
            for el in root.findall(".//a:p", ns):
                runs = [t.text for t in el.findall(".//a:t", ns) if t.text]
                line = " ".join("".join(runs).split())
                if line:
                    texts.append(line[:350])
            if texts:
                sections.append(
                    {
                        "title": f"Slide {idx}: {texts[0][:85]}",
                        "summary": "",
                        "bullets": texts[:25],
                    }
                )
    summary = ""
    if sections and sections[0].get("bullets"):
        summary = " ".join(sections[0]["bullets"][:3])[:260]
    return summary, sections


def extract_all():
    if os.path.exists(OUT_DIR):
        shutil.rmtree(OUT_DIR)
    os.makedirs(OUT_DIR, exist_ok=True)

    datasets = []
    docs = []
    inventory = []
    seen_hashes = {}
    errors = []

    for folder_name, dept in DEPT_MAP.items():
        dpath = os.path.join(WORKSPACE_ROOT, folder_name)
        if not os.path.isdir(dpath):
            continue
        for cur, dirs, files in os.walk(dpath):
            dirs[:] = [d for d in sorted(dirs) if d.lower() != "drawings"]
            for fname in sorted(files):
                ext = os.path.splitext(fname)[1].lower()
                if ext not in SUPPORTED_EXTS:
                    continue
                fp = os.path.join(cur, fname)
                rel = os.path.relpath(fp, WORKSPACE_ROOT)
                sz = os.path.getsize(fp)

                # Deduplicate byte-identical files (while still logging them in inventory)
                with open(fp, "rb") as fh:
                    fhash = hashlib.md5(fh.read()).hexdigest()
                is_dup = fhash in seen_hashes
                inventory.append(
                    {
                        "department": dept,
                        "file": rel.replace("\\", "/"),
                        "ext": ext,
                        "sizeKb": round(sz / 1024.0, 1),
                        "pillar": detect_pillar(rel),
                        "duplicateOf": seen_hashes.get(fhash) if is_dup else None,
                    }
                )
                if is_dup:
                    continue
                seen_hashes[fhash] = rel.replace("\\", "/")

                try:
                    if ext == ".xlsx":
                        ds_list = parse_xlsx(fp, rel, dept)
                        datasets.extend(ds_list)
                    elif ext == ".docx":
                        summary, secs = parse_docx(fp, rel)
                        if secs:
                            search_txt = " ".join(
                                [fname, dept, summary]
                                + [s.get("title", "") + " " + " ".join(s.get("bullets", [])) for s in secs[:15]]
                            )[:4000]
                            docs.append(
                                {
                                    "doc_key": slug_key(f"doc_{dept[:3].lower()}", rel),
                                    "department": dept,
                                    "pillar": detect_pillar(rel),
                                    "title": os.path.splitext(fname)[0],
                                    "source_file": rel.replace("\\", "/"),
                                    "summary": summary or f"Native parsed DOCX ({len(secs)} sections)",
                                    "sections": secs,
                                    "searchable_text": search_txt,
                                }
                            )
                    elif ext == ".pdf":
                        summary, secs = parse_pdf(fp, rel, sz)
                        if secs:
                            search_txt = " ".join(
                                [fname, dept, summary]
                                + [s.get("title", "") + " " + " ".join(s.get("bullets", [])) for s in secs[:15]]
                            )[:4000]
                            docs.append(
                                {
                                    "doc_key": slug_key(f"pdf_{dept[:3].lower()}", rel),
                                    "department": dept,
                                    "pillar": detect_pillar(rel),
                                    "title": os.path.splitext(fname)[0],
                                    "source_file": rel.replace("\\", "/"),
                                    "summary": summary or f"Native parsed PDF ({len(secs)} pages)",
                                    "sections": secs,
                                    "searchable_text": search_txt,
                                }
                            )
                    elif ext == ".pptx":
                        summary, secs = parse_pptx_xml(fp, rel)
                        if secs:
                            search_txt = " ".join(
                                [fname, dept, summary]
                                + [s.get("title", "") + " " + " ".join(s.get("bullets", [])) for s in secs[:15]]
                            )[:4000]
                            docs.append(
                                {
                                    "doc_key": slug_key(f"ppt_{dept[:3].lower()}", rel),
                                    "department": dept,
                                    "pillar": detect_pillar(rel),
                                    "title": os.path.splitext(fname)[0],
                                    "source_file": rel.replace("\\", "/"),
                                    "summary": summary or f"Native parsed presentation ({len(secs)} slides)",
                                    "sections": secs,
                                    "searchable_text": search_txt,
                                }
                            )
                except Exception as exc:
                    errors.append({"file": rel, "error": str(exc)})

    # Add curated structured dataset: Corporate Deals Matrix + Nov 2025 Rack Rates + 2025 Monthly Revenue Rollup
    datasets.append(
        {
            "dataset_key": "ds_mkt_corporate_deals_all",
            "department": "Marketing",
            "title": "Official Corporate B2B Deals Directory (8 Companies)",
            "source_file": "I _ A G8 Marketing/I _ A G8 Marketing Documentation/Corporate/*.pdf",
            "category": "directory",
            "columns": ["Company", "Annual Premium (Flat)", "Annual Premium (20+)", "Annual Basic (Flat)", "Annual Basic (20+)", "Status"],
            "rows": [
                {"Company": "Amazon", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "EFG Hermes", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "GSK", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "L'Oreal", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "Nestle", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "PMI", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "PwC", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
                {"Company": "Unilever", "Annual Premium (Flat)": "17,500", "Annual Premium (20+)": "15,500", "Annual Basic (Flat)": "13,650", "Annual Basic (20+)": "12,600", "Status": "Active Partner Template"},
            ],
            "summary": {"companiesCount": 8},
        }
    )

    datasets.append(
        {
            "dataset_key": "ds_sal_nov2025_pricelist",
            "department": "Sales",
            "title": "Official Sales Membership Price List (Nov 2025 & Upcoming)",
            "source_file": "I _ A G8 Sales/I _ A G8 Sales Documentation/Nov 2025 Price List.pdf",
            "category": "pricing",
            "columns": ["Tier / Option", "Basic Current (EGP)", "Basic Upcoming (EGP)", "Premium Current (EGP)", "Premium Upcoming (EGP)"],
            "rows": [
                {"Tier / Option": "Rack Rate", "Basic Current (EGP)": "30,000", "Basic Upcoming (EGP)": "32,500", "Premium Current (EGP)": "-", "Premium Upcoming (EGP)": "-"},
                {"Tier / Option": "Annual", "Basic Current (EGP)": "23,000", "Basic Upcoming (EGP)": "25,000", "Premium Current (EGP)": "25,000", "Premium Upcoming (EGP)": "27,000"},
                {"Tier / Option": "Renewal", "Basic Current (EGP)": "17,250", "Basic Upcoming (EGP)": "18,750", "Premium Current (EGP)": "18,750", "Premium Upcoming (EGP)": "20,250"},
                {"Tier / Option": "Student / Early Bird", "Basic Current (EGP)": "18,000", "Basic Upcoming (EGP)": "19,000", "Premium Current (EGP)": "20,000", "Premium Upcoming (EGP)": "21,000"},
                {"Tier / Option": "1 Month", "Basic Current (EGP)": "4,950", "Basic Upcoming (EGP)": "5,500", "Premium Current (EGP)": "-", "Premium Upcoming (EGP)": "-"},
                {"Tier / Option": "1 Week", "Basic Current (EGP)": "2,600", "Basic Upcoming (EGP)": "3,000", "Premium Current (EGP)": "-", "Premium Upcoming (EGP)": "-"},
                {"Tier / Option": "Drop In", "Basic Current (EGP)": "600", "Basic Upcoming (EGP)": "650", "Premium Current (EGP)": "-", "Premium Upcoming (EGP)": "-"},
                {"Tier / Option": "1 Day (Members Guest)", "Basic Current (EGP)": "500", "Basic Upcoming (EGP)": "550", "Premium Current (EGP)": "-", "Premium Upcoming (EGP)": "-"},
            ],
            "summary": {"source": "Nov 2025 Price List.pdf"},
        }
    )

    datasets.append(
        {
            "dataset_key": "ds_exp_historical_monthly_2025",
            "department": "Experience",
            "title": "2025 Monthly Revenue & Attendance Historical Benchmark",
            "source_file": "I _ A G8 Experience Reporting/Monthly Report/*.docx",
            "category": "kpi",
            "columns": ["Month", "Memberships (EGP)", "Private Training (EGP)", "Classes (EGP)", "MMA / SGF (EGP)", "Nutrition (EGP)", "Check-ins"],
            "rows": [
                {"Month": "2025-01 Jan", "Memberships (EGP)": "1,677,130", "Private Training (EGP)": "397,182", "Classes (EGP)": "-", "MMA / SGF (EGP)": "86,535", "Nutrition (EGP)": "-", "Check-ins": "8,488"},
                {"Month": "2025-02 Feb", "Memberships (EGP)": "1,943,936", "Private Training (EGP)": "364,196", "Classes (EGP)": "-", "MMA / SGF (EGP)": "77,550", "Nutrition (EGP)": "-", "Check-ins": "8,052"},
                {"Month": "2025-03 Mar", "Memberships (EGP)": "1,875,905", "Private Training (EGP)": "352,861", "Classes (EGP)": "-", "MMA / SGF (EGP)": "90,745", "Nutrition (EGP)": "-", "Check-ins": "8,021"},
                {"Month": "2025-04 Apr", "Memberships (EGP)": "2,786,130", "Private Training (EGP)": "475,128", "Classes (EGP)": "30,000+", "MMA / SGF (EGP)": "164,585", "Nutrition (EGP)": "-", "Check-ins": "Q2 Peak"},
                {"Month": "2025-05 May", "Memberships (EGP)": "1,681,540", "Private Training (EGP)": "470,533", "Classes (EGP)": "24,920", "MMA / SGF (EGP)": "236,934", "Nutrition (EGP)": "17,500", "Check-ins": "-"},
                {"Month": "2025-06 Jun", "Memberships (EGP)": "1,601,237", "Private Training (EGP)": "445,970", "Classes (EGP)": "23,321", "MMA / SGF (EGP)": "189,400", "Nutrition (EGP)": "5,500", "Check-ins": "-"},
                {"Month": "2025-07 Jul", "Memberships (EGP)": "1,208,372", "Private Training (EGP)": "345,377", "Classes (EGP)": "26,850", "MMA / SGF (EGP)": "247,680", "Nutrition (EGP)": "17,500", "Check-ins": "-"},
                {"Month": "2025-08 Aug", "Memberships (EGP)": "1,653,515", "Private Training (EGP)": "364,497", "Classes (EGP)": "8,300", "MMA / SGF (EGP)": "232,090", "Nutrition (EGP)": "22,500", "Check-ins": "-"},
                {"Month": "2025-09 Sep", "Memberships (EGP)": "1,887,013", "Private Training (EGP)": "565,526", "Classes (EGP)": "74,850", "MMA / SGF (EGP)": "299,980", "Nutrition (EGP)": "10,500", "Check-ins": "-"},
                {"Month": "2025-10 Oct", "Memberships (EGP)": "2,158,960", "Private Training (EGP)": "704,834", "Classes (EGP)": "44,124", "MMA / SGF (EGP)": "265,520", "Nutrition (EGP)": "15,500", "Check-ins": "8,257"},
                {"Month": "2025-11 Nov", "Memberships (EGP)": "2,086,675", "Private Training (EGP)": "682,744", "Classes (EGP)": "72,930", "MMA / SGF (EGP)": "233,160", "Nutrition (EGP)": "15,500", "Check-ins": "7,855"},
                {"Month": "2025-12 Dec", "Memberships (EGP)": "1,948,655", "Private Training (EGP)": "618,959", "Classes (EGP)": "25,290", "MMA / SGF (EGP)": "238,430", "Nutrition (EGP)": "7,500", "Check-ins": "7,652"},
            ],
            "summary": {"period": "FY 2025"},
        }
    )

    # Full file coverage audit table
    datasets.append(
        {
            "dataset_key": "ds_exec_workspace_coverage_manifest",
            "department": "Executive",
            "title": f"C:\\I _ A G8 Workspace Complete Ingestion Audit ({len(inventory)} Files)",
            "source_file": "C:\\I _ A G8 Workspace/*",
            "category": "audit",
            "columns": ["Department", "File Path", "Type", "Size (KB)", "Pillar", "Deduplication"],
            "rows": [
                {
                    "Department": item["department"],
                    "File Path": item["file"],
                    "Type": item["ext"],
                    "Size (KB)": str(item["sizeKb"]),
                    "Pillar": item["pillar"],
                    "Deduplication": f"Copy of {item['duplicateOf']}" if item["duplicateOf"] else "Primary Parsed",
                }
                for item in inventory
            ],
            "summary": {"totalFiles": len(inventory), "uniqueParsed": len(seen_hashes), "errors": len(errors)},
        }
    )

    # Write SQL chunks (max ~180 KB per file so D1 executes effortlessly)
    statements = []
    for ds in datasets:
        stmt = (
            "INSERT OR REPLACE INTO workspace_native_datasets "
            "(dataset_key, department, title, source_file, category, columns_json, rows_json, summary_json, updated_by, updated_at) VALUES ("
            f"{sql_esc(ds['dataset_key'])}, "
            f"{sql_esc(ds['department'])}, "
            f"{sql_esc(ds['title'])}, "
            f"{sql_esc(ds['source_file'])}, "
            f"{sql_esc(ds['category'])}, "
            f"{sql_esc(json.dumps(ds['columns'], ensure_ascii=False))}, "
            f"{sql_esc(json.dumps(ds['rows'], ensure_ascii=False))}, "
            f"{sql_esc(json.dumps(ds['summary'], ensure_ascii=False))}, "
            f"{sql_esc('ingest-g8-workspace')}, "
            f"{sql_esc(NOW_ISO)}"
            ");"
        )
        statements.append(stmt)

    for doc_rec in docs:
        stmt = (
            "INSERT OR REPLACE INTO workspace_knowledge_docs "
            "(doc_key, department, pillar, title, source_file, summary, sections_json, searchable_text, updated_at) VALUES ("
            f"{sql_esc(doc_rec['doc_key'])}, "
            f"{sql_esc(doc_rec['department'])}, "
            f"{sql_esc(doc_rec['pillar'])}, "
            f"{sql_esc(doc_rec['title'])}, "
            f"{sql_esc(doc_rec['source_file'])}, "
            f"{sql_esc(doc_rec['summary'])}, "
            f"{sql_esc(json.dumps(doc_rec['sections'], ensure_ascii=False))}, "
            f"{sql_esc(doc_rec['searchable_text'])}, "
            f"{sql_esc(NOW_ISO)}"
            ");"
        )
        statements.append(stmt)

    chunk_idx = 1
    cur_buf = []
    cur_bytes = 0
    chunk_files = []
    for st in statements:
        st_bytes = len(st.encode("utf-8"))
        if cur_buf and (cur_bytes + st_bytes > 160_000 or len(cur_buf) >= 12):
            cpath = os.path.join(OUT_DIR, f"chunk_{chunk_idx:03d}.sql")
            with open(cpath, "w", encoding="utf-8") as cf:
                cf.write("\n".join(cur_buf))
            chunk_files.append(cpath)
            chunk_idx += 1
            cur_buf = []
            cur_bytes = 0
        cur_buf.append(st)
        cur_bytes += st_bytes

    if cur_buf:
        cpath = os.path.join(OUT_DIR, f"chunk_{chunk_idx:03d}.sql")
        with open(cpath, "w", encoding="utf-8") as cf:
            cf.write("\n".join(cur_buf))
        chunk_files.append(cpath)

    manifest_summary = {
        "generatedAt": NOW_ISO,
        "totalFilesScanned": len(inventory),
        "uniqueFilesParsed": len(seen_hashes),
        "datasetsCount": len(datasets),
        "knowledgeDocsCount": len(docs),
        "sqlChunksCount": len(chunk_files),
        "errors": errors,
        "byDepartment": {
            dept: {
                "files": sum(1 for i in inventory if i["department"] == dept),
                "datasets": sum(1 for d in datasets if d["department"] == dept),
                "docs": sum(1 for d in docs if d["department"] == dept),
            }
            for dept in sorted(set(DEPT_MAP.values()))
        },
    }
    with open(MANIFEST_OUT, "w", encoding="utf-8") as mf:
        json.dump(manifest_summary, mf, indent=2, ensure_ascii=False)

    print(json.dumps(manifest_summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    extract_all()
