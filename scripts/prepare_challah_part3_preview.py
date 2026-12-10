"""Source-faithful local Part 3 review. Never connects to Supabase or an AI service."""
import copy
import csv
import hashlib
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree as E

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
if (ROOT / "tmp/word-import-deps/defusedxml").exists():
    sys.path.insert(0, str(ROOT / "tmp/word-import-deps"))
from scripts.shiur_docx_reader import Reader, NS, tag
from word_import.extractor import read_table

BASE = ROOT / "Content/Hafrashas Challah Part 3"
SOURCE = BASE / "Hafrashas Challah Part 3"
OUT = ROOT / "tmp/shiur-import-preview/challah-part3"


class PreviewReader(Reader):
    def __init__(self, *args):
        self.unsupported = []
        super().__init__(*args)

    def image(self, drawing, paragraph):
        try:
            return super().image(drawing, paragraph)
        except (ValueError, KeyError, OSError) as error:
            self.unsupported.append({"paragraph": paragraph, "reason": str(error)})
            return {"kind": "unsupported", "paragraph": paragraph,
                    "text": "Original Word drawing requires visual review"}


def source_text(p):
    return "".join(n.text or "" if n.tag == tag("w:t") else "\t" if n.tag == tag("w:tab")
                   else "\n" if n.tag in (tag("w:br"), tag("w:cr")) and
                   n.get(tag("w:type")) != "page" else "" for n in p.iter())


def inspect():
    OUT.mkdir(parents=True, exist_ok=True)
    supplied = json.loads((BASE / "mySCP_Challah_Part3_ShiurBuilder_Import_DRAFT.json").read_text("utf-8-sig"))
    docs, readers = {}, {}
    for kind, prefix in [("notes", "Notes"), ("qa", "Q&A")]:
        file = next(SOURCE.glob(prefix + "*.docx"))
        reader = PreviewReader(file, OUT)
        body = E.fromstring(reader.z.read("word/document.xml")).find("w:body", NS)
        reader.counts.clear()
        paragraphs = []
        for index, p in enumerate(body.findall("w:p", NS)):
            parsed = reader.paragraph(p, index + 1, list(body).index(p) + 1)
            paragraphs.append({"source_index": index, "plain": source_text(p), **parsed})
        header_images = []
        original_rels = reader.rels
        for name in reader.z.namelist():
            if not re.fullmatch(r"word/header\d+\.xml", name):
                continue
            rels_name = "word/_rels/" + Path(name).name + ".rels"
            if rels_name not in reader.z.namelist():
                continue
            reader.rels = {n.get("Id"): n.attrib for n in E.fromstring(reader.z.read(rels_name))}
            header = E.fromstring(reader.z.read(name))
            header_images.extend(reader.image(drawing, 0) for drawing in header.findall(".//w:drawing", NS))
        reader.rels = original_rels
        docs[kind] = {"filename": file.name, "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
                      "paragraphs": paragraphs, "footnotes": reader.footnotes,
                      "tables": reader.tables, "special": reader.special,
                      "unsupported": reader.unsupported,
                      "drawings": len(body.findall(".//w:drawing", NS)),
                      "legacyGraphics": len(body.findall(".//w:pict", NS))}
        docs[kind]["headerImages"] = header_images
        docs[kind]["headerImageCount"] = len(header_images)
        readers[kind] = reader
    (OUT / "source-audit.json").write_text(json.dumps(docs, ensure_ascii=False, indent=2), "utf-8")
    text = []
    for kind, doc in docs.items():
        text.append("\n=== " + kind.upper() + " ===")
        for p in doc["paragraphs"]:
            text.append(str(p["source_index"]) + " [" + p["kind"] + " " + p["marker"] + "] " + p["text"])
        text.append("\nFOOTNOTES")
        for number, paragraphs in doc["footnotes"].items():
            text.append("[" + str(number) + "] " + "\n".join(p["text"] for p in paragraphs))
    (OUT / "source-text.txt").write_text("\n\n".join(text), "utf-8")
    for reader in readers.values():
        reader.z.close()
    print(json.dumps({kind: {k: v for k, v in doc.items() if k not in ("paragraphs", "footnotes", "headerImages")} |
                     {"paragraphCount": len(doc["paragraphs"]), "footnoteCount": len(doc["footnotes"])}
                     for kind, doc in docs.items()}, ensure_ascii=True, indent=2))
    return supplied, docs


QA_TITLES = [
    "When may challah be separated?", "Who should separate challah?",
    "Baking challah for Shabbos", "Tefillah at a communal challah bake",
    "The bracha, separation and Harei Zu Challah", "Forgot the bracha before separation",
    "The bracha wording and Min HaIsah", "Washing hands after hafrasha",
    "One person blesses and another separates", "Hafrasha from deep-fried sufganiot",
    "Homemade lasagna noodles", "Steamed bao buns", "Changed plans from bread to donuts",
    "Pancakes, crepes and waffles", "Mezonos rolls made with fruit juice",
    "Separated challah mixed back into dough", "Sheilah to repeat hafrasha with a bracha",
    "The cookie riddle after sheilah", "Tevel dough mixed with permitted dough",
]

ISSUES = [
    {"id": "lasagna", "severity": "review", "codes": ["HC3-S4", "HC3-Q11"],
     "message": "The official Q11 answer states that lasagna is exempt according to all opinions. Notes S4 ends by recommending hafrasha without a bracha for homemade noodles with a shiur. Both originals are preserved; please have the Rabbi reconcile this qualification before publication."},
    {"id": "cookie", "severity": "review", "codes": ["HC3-V7", "HC3-Q18"],
     "message": "Notes footnote 25 limits the cookie-riddle prohibition to Ashkenazim; Q18 omits that qualification. The answer is preserved exactly, with V7 and its footnote available beside it."},
    {"id": "incomplete", "severity": "review", "codes": ["HC3-P4"],
     "message": "The original Notes bullet ends 'even if they usually recite the bracha before the .'. This incomplete sentence is already present in Word. It has not been silently completed."},
    {"id": "table-schema", "severity": "info", "codes": ["HC3-R1", "HC3-R6"],
     "message": "The app's rich-document version 1 does not accept live table blocks. This review preserves the original structured cells and creates matching table pictures for a later app-compatible import, as in Part 2."},
    {"id": "pace", "severity": "info", "codes": [],
     "message": "No official Part 3 pace was supplied. All shiur/week fields remain blank."},
    {"id": "code-policy", "severity": "info", "codes": ["HC3-Q1", "HC3-Q01"],
     "message": "Keep zero-padded Q&A IDs Q01-Q19: Section Q already uses Notes IDs Q1-Q7. Removing the leading zero from Q01-Q07 would collide with Notes. No existing HC1/HC2 IDs are changed."},
    {"id": "conclusion-placement", "severity": "info", "codes": ["HC3-CONCLUSION1"],
     "message": "The preview keeps the conclusion last and supplemental. The current builder sorts section keys alphabetically, so a literal CONCLUSION Notes folder would precede M. Its supplemental placement needs a deliberate mapping before import, not an ordinary CONCLUSION Notes folder."},
]

LINK_REVIEW = {
    ("HC3-N2", "HC3-Q02"): ("weak", False, "Q2 asks about women's priority and a husband's participation, not minors or owner permission. N1 is the direct match."),
    ("HC3-R6", "HC3-Q12"): ("background", False, "R6 summarizes cooking/frying generally. The steam-oven ruling in Q12 is directly in S6."),
    ("HC3-S2", "HC3-Q13"): ("weak", False, "S2 discusses baking part of dough intended for frying; Q13 asks about dough initially intended entirely for baking. R1 and R2 address that case directly."),
    ("HC3-S3", "HC3-Q11"): ("background", True, "Pasta and toar lechem provide background for the lasagna question; S4 is the direct topic."),
    ("HC3-V5", "HC3-Q16"): ("supporting", True, "Gives the practical sheilah procedure mentioned briefly in Q16."),
}


def normalize(text):
    return re.sub(r"\s+", " ", text).strip()


def walk(blocks):
    for b in blocks:
        if b["kind"] == "table":
            for row in b["rows"]:
                for cell in row:
                    yield from walk(cell["blocks"])
        else:
            yield b


def build():
    supplied, docs = inspect()
    report = {"errors": [], "corrections": [], "issues": ISSUES, "sourceFiles": [],
              "qaContextDependencies": {"HC3-Q06": ["HC3-Q05"]},
              "notesContextDependencies": {"HC3-R4": ["HC3-R3"], "HC3-R5": ["HC3-R1"],
                                           "HC3-R6": ["HC3-R1"], "HC3-T2": ["HC3-T1"]},
              "liveDatabaseChecked": False, "published": False}
    assert len(supplied["chunks"]) == 40 and len(supplied["questions"]) == 19
    for kind in ("notes", "qa"):
        doc = docs[kind]
        assert doc["sha256"] == supplied["source"][kind + "_sha256"], "Original Word file differs from handoff"
        assert not any(doc["special"].values()) and not doc["unsupported"] and not doc["legacyGraphics"]
        report["sourceFiles"].append({k: v for k, v in doc.items() if k not in ("paragraphs", "footnotes", "headerImages")})
    notes = docs["notes"]["paragraphs"]
    headings = {p["marker"].rstrip("."): p for p in notes if re.fullmatch(r"[M-W]\.", p["marker"])}
    headings["CONCLUSION"] = headings.pop("W")
    metas = copy.deepcopy(supplied["chunks"])
    # All supplied paragraph offsets are ZERO-based direct body paragraphs.
    starts = []
    seen_sections = set()
    for meta in metas:
        section = meta["section"]
        start = meta["source_span"]["first_paragraph"]
        if section not in seen_sections:
            start = headings[section]["source_index"]
            seen_sections.add(section)
        if meta["code"] == "HC3-T2":
            start = 125  # Keep the timing question and its answer in the waffle chunk.
        starts.append(start)
        original = "\n\n".join(notes[p["paragraph_index"]]["plain"] for p in meta["paragraphs"])
        assert normalize(original) == normalize(meta["full_text"]), meta["code"] + ": supplied text mismatch"
        for p in meta["paragraphs"]:
            assert normalize(p["text"]) == normalize(notes[p["paragraph_index"]]["plain"])
    chunks, tables = [], []
    units = {"notes": [], "qa": []}
    for kind in ("notes", "qa"):
        reader = PreviewReader(next(SOURCE.glob(("Notes" if kind == "notes" else "Q&A") + "*.docx")), OUT)
        reader.counts.clear()
        body = E.fromstring(reader.z.read("word/document.xml")).find("w:body", NS)
        paragraph = 0
        for node in body:
            if node.tag == tag("w:p"):
                p = docs[kind]["paragraphs"][paragraph]
                units[kind].append({"source_index": paragraph,
                                   "blocks": [{k: copy.deepcopy(v) for k, v in p.items()
                                               if k not in ("images", "plain", "source_index")}, *copy.deepcopy(p["images"])]})
                paragraph += 1
            elif node.tag == tag("w:tbl"):
                table = read_table(node, reader, paragraph)
                table["tableNumber"] = len(tables) + 1
                table["columnWidths"] = [int(col.get(tag("w:w"), "1"))
                                         for col in node.findall("w:tblGrid/w:gridCol", NS)]
                for block in walk([table]):
                    text = block.get("text", "")
                    if re.search(r"[\u0590-\u05ff]", text) and not re.search(r"[A-Za-z]", text):
                        block["rtl"] = True
                units[kind].append({"source_index": paragraph - 1, "blocks": [table]})
                tables.append(table)
        reader.z.close()
    assert len(tables) == 2
    report["corrections"].append("Section headings and blank paragraphs are assigned exactly once; supplied zero-based offsets are retained in provenance and shown as one-based paragraph numbers in the preview.")
    report["corrections"].append("T1/T2 boundary moved before source index 125: the question about when to separate waffles now stays with its answer in T2. No wording is changed.")
    report["corrections"].append("Original Word restarts its Q&A numbering at questions 11 and 17. Display numbering is normalized to 1-19, while all answer sublists and original markers are preserved.")
    report["corrections"].append("Hebrew-only table paragraphs use RTL base direction, so the Hebrew words and their dash-separated results remain in reading order.")
    report["tableTextMatchesHandoff"] = []
    for table, proposed in zip(tables, supplied["tables"]):
        matrix = [[normalize("\n".join(b.get("text", "") for b in cell["blocks"]))
                   for cell in row] for row in table["rows"]]
        report["tableTextMatchesHandoff"].append(matrix == [[normalize(s) for s in row] for row in proposed["rows"]])
    assert all(report["tableTextMatchesHandoff"]), "A supplied table differs from the original Word cells"
    def make(meta, kind, start, end):
        blocks = copy.deepcopy([b for u in units[kind] if start <= u["source_index"] <= end for b in u["blocks"]])
        refs = {s["footnote"] for b in walk(blocks) for s in b.get("spans", []) if s.get("footnote")}
        footnotes = [{"id": int(n), "blocks": [
            {k: copy.deepcopy(v) for k, v in p.items() if k != "images"} for p in paras
        ]} for n, paras in docs[kind]["footnotes"].items() if int(n) in refs]
        assert refs == {n["id"] for n in footnotes}
        refs_text = "\n".join("".join(s["text"] for s in b.get("spans", []) if not s.get("footnote"))
                              for b in walk(blocks + [b for n in footnotes for b in n["blocks"]]))
        return {**meta, "source_type": kind, "source_file_name": docs[kind]["filename"],
                "source_sha256": docs[kind]["sha256"], "paragraph_range": str(start + 1) + "-" + str(end + 1),
                "source_span": {"first_paragraph": start, "last_paragraph": end, "index_base": 0},
                "official_shiur_number": None, "chunk_summary": None, "status": "awaiting-review",
                "sourceNumbers": sorted({int(n) for n in re.findall(r"\((\d{2,3})\)", refs_text) if 92 <= int(n) <= 160}),
                "content_document": {"version": 1, "language": "en", "blocks": blocks, "footnotes": footnotes}}
    for index, meta in enumerate(metas):
        start = starts[index]
        end = starts[index + 1] - 1 if index + 1 < len(starts) else len(notes) - 1
        section = meta["section"]
        section_title = headings[section]["text"].strip()
        if meta["section_title"] != section_title:
            report["corrections"].append(meta["code"] + ": section title corrected from " +
                                         meta["section_title"] + " to " + section_title)
        item = make({"chunk_code": meta["code"], "section_key": section, "section_title": section_title,
                     "chunk_title": meta["title"], "original_source_span": meta["source_span"],
                     "supplemental": section == "CONCLUSION"}, "notes", start, end)
        chunks.append(item)
    for index, q in enumerate(supplied["questions"]):
        question_index = q["source_paragraph_index"]
        start = question_index if index else 0
        end = supplied["questions"][index + 1]["source_paragraph_index"] - 1 if index < 18 else len(docs["qa"]["paragraphs"]) - 1
        raw = docs["qa"]["paragraphs"]
        assert normalize(raw[question_index]["plain"]) == normalize(q["question"])
        assert normalize("\n".join(p["plain"] for p in raw[question_index + 1:end + 1])) == normalize(q["answer"]), q["question_code"]
        item = make({"chunk_code": q["question_code"], "question_number": q["question_number"],
                     "section_key": "QA", "section_title": "Official Questions & Answers",
                     "chunk_title": QA_TITLES[index], "question_text": q["question"], "answer_text": q["answer"],
                     "question_end": question_index + 1}, "qa", start, end)
        question = next(b for b in item["content_document"]["blocks"] if b["paragraph"] == question_index + 1)
        item["original_question_marker"] = question["marker"]
        question["kind"], question["marker"] = "question", str(index + 1) + ")"
        # Preserve all answer list markers (especially both numbered lists in Q7).
        first_answer = next(b for b in item["content_document"]["blocks"]
                            if b["paragraph"] > question_index + 1 and b.get("text", "").strip())
        if first_answer["kind"] == "paragraph":
            first_answer["kind"] = "answer"
        chunks.append(item)
    codes = {c["chunk_code"] for c in chunks}
    assert len(codes) == 59
    links = []
    for link in supplied["links"]:
        note, question = link["chunk_code"], link["question_code"]
        assert note in codes and question in codes
        strength, recommended, reason = LINK_REVIEW.get((note, question), ("direct", True, "The Notes chunk directly addresses the question's subject."))
        links.append({"note": note, "qa": question, "strength": strength, "recommended": recommended,
                      "reason": reason, "status": "pending", "original": link})
    assert len(links) == 36 and len({(l["note"], l["qa"]) for l in links}) == 36
    for suffix, key in [("Chunk_Map", "chunk_code"), ("QA", "question_code")]:
        with (BASE / ("mySCP_Challah_Part3_" + suffix + ".csv")).open(encoding="utf-8-sig", newline="") as file:
            csv_rows = list(csv.DictReader(file))
        assert {row[key] for row in csv_rows} == {c["chunk_code"] for c in chunks if c["source_type"] == ("notes" if suffix == "Chunk_Map" else "qa")}
        for row in csv_rows:
            original = next(c for c in supplied["chunks" if suffix == "Chunk_Map" else "questions"]
                            if c["code" if suffix == "Chunk_Map" else "question_code"] == row[key])
            if suffix == "Chunk_Map":
                assert int(row["first_para"]) == original["source_span"]["first_paragraph"]
                assert int(row["last_para"]) == original["source_span"]["last_paragraph"]
            else:
                assert normalize(row["question"]) == normalize(original["question"])
                assert normalize(row["answer"]) == normalize(original["answer"])
    with (BASE / "mySCP_Challah_Part3_Links.csv").open(encoding="utf-8-sig", newline="") as file:
        assert {(row["chunk_code"], row["question_code"]) for row in csv.DictReader(file)} == {(l["note"], l["qa"]) for l in links}
    for kind in ("notes", "qa"):
        ranges = [c["source_span"] for c in chunks if c["source_type"] == kind]
        assigned = [n for span in ranges for n in range(span["first_paragraph"], span["last_paragraph"] + 1)]
        assert assigned == list(range(len(docs[kind]["paragraphs"]))), kind + ": source coverage"
    note_ids = [n["id"] for c in chunks for n in c["content_document"]["footnotes"]]
    assert sorted(note_ids) == list(range(1, 26)), "Every footnote must belong to its referenced chunk only"
    assert sum(b["kind"] == "table" for c in chunks for b in c["content_document"]["blocks"]) == 2
    for c in chunks:
        c["issues"] = [i["id"] for i in ISSUES if c["chunk_code"] in i["codes"]]
        c["context"] = report["qaContextDependencies"].get(c["chunk_code"], []) + report["notesContextDependencies"].get(c["chunk_code"], [])
    report["stats"] = {"notes": 40, "qa": 19, "footnotes": 25, "tables": 2, "embeddedImages": 0,
                       "headerImages": len({image["uri"] for doc in docs.values() for image in doc["headerImages"]}),
                       "candidateLinks": 36, "recommendedLinks": sum(l["recommended"] for l in links),
                       "approvedLinks": 0, "notesParagraphs": len(notes), "qaParagraphs": len(docs["qa"]["paragraphs"])}
    report["footnoteAssignments"] = {str(n): c["chunk_code"] for c in chunks for n in [f["id"] for f in c["content_document"]["footnotes"]]}
    report["sourceNumberReferences"] = sorted({n for c in chunks for n in c["sourceNumbers"]})
    report["chunkCodes"] = [c["chunk_code"] for c in chunks]
    existing_sql = "\n".join(p.read_text("utf-8") for p in (ROOT / "supabase/imports").glob("*.sql"))
    report["repositoryCodeConflicts"] = sorted(c for c in codes if c in existing_sql)
    assert not report["repositoryCodeConflicts"], "Existing repository import already uses a candidate code"
    report["csvMatchesJson"] = True
    output = {"format": "myscp.editorial-preview.v1", "program_id": "winter-5787",
              "workbook_title": "Hafrashas Challah Part 3", "language": "en", "approval": "pending",
              "chunks": chunks, "links": links, "report": report, "tables": tables,
              "headerLogo": docs["notes"]["headerImages"][0] if docs["notes"]["headerImages"] else None}
    (OUT / "review-package.json").write_text(json.dumps(output, ensure_ascii=False, indent=2), "utf-8")
    (OUT / "validation.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf-8")
    print(json.dumps(report["stats"], indent=2))



if __name__ == "__main__":
    build()
