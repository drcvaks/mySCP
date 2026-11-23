"""Build a local review package from the supplied DOCX files. No database access."""
import copy
import base64
import hashlib
import html
import json
import re
from pathlib import Path
from xml.etree import ElementTree as E
from build_challah_import_preview import Reader, NS, tag, plain, markdown
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PACKAGE = ROOT / "Content/mySCP_Challah_Part2_ShiurBuilder_Package"
SOURCE = ROOT / "Content/Hafrashas Challah Part 2/Hafrashas Challah Part 2"
OUT = ROOT / "tmp/shiur-import-preview/challah-part2"


class Part2Reader(Reader):
    def image(self, drawing, paragraph):
        try:
            return super().image(drawing, paragraph)
        except (ValueError, KeyError, OSError) as exc:
            return {"kind": "unsupported", "paragraph": paragraph,
                    "text": "Original Word drawing requires visual review", "reason": type(exc).__name__}


def source_text(p):
    return "".join(n.text or "" if n.tag == tag("w:t") else "\t" if n.tag == tag("w:tab")
                   else "\n" if n.tag in (tag("w:br"), tag("w:cr")) else "" for n in p.iter())


def table_block(element, reader, number):
    rows, active = [], {}
    for row in element.findall("w:tr", NS):
        cells, column = [], 0
        for cell in row.findall("w:tc", NS):
            props = cell.find("w:tcPr", NS)
            span = props.find("w:gridSpan", NS) if props is not None else None
            colspan = int(span.get(tag("w:val"), "1")) if span is not None else 1
            merge = props.find("w:vMerge", NS) if props is not None else None
            if merge is not None and merge.get(tag("w:val"), "") != "restart":
                assert column in active, "Unresolved vertical table merge"
                active[column]["rowspan"] += 1
            else:
                paragraphs = [reader.paragraph(p, 0, 0) for p in cell.findall("w:p", NS)]
                blocks = []
                for p in paragraphs:
                    blocks.append({k: v for k, v in p.items() if k != "images"})
                    blocks.extend(p["images"])
                entry = {"colspan": colspan, "rowspan": 1, "blocks": blocks}
                cells.append(entry)
                if merge is not None:
                    active[column] = entry
                else:
                    active.pop(column, None)
            column += colspan
        rows.append(cells)
    return {"kind": "table", "tableNumber": number, "rows": rows}


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    data = json.loads((PACKAGE / "mySCP_Challah_Part2_ShiurBuilder_Import_DRAFT.json").read_text("utf-8-sig"))
    report = {"errors": [], "warnings": [], "chunks": [], "sourceFiles": [], "qaContextDependencies": {
        "HC2-Q3": ["HC2-Q2"], "HC2-Q8": ["HC2-Q7"], "HC2-Q9": ["HC2-Q8"],
        "HC2-Q11": ["HC2-Q10"], "HC2-Q12": ["HC2-Q10"]}}
    readers, raw_paragraphs, bodies, rich_paragraphs = {}, {}, {}, {}
    for kind, prefix in [("notes", "Notes"), ("qa", "Q&A")]:
        file = next(SOURCE.glob(prefix + "*.docx"))
        reader = Part2Reader(file, OUT)
        readers[kind] = reader
        body = E.fromstring(reader.z.read("word/document.xml")).find("w:body", NS)
        bodies[kind] = list(body)
        raw_paragraphs[kind] = list(body.findall("w:p", NS))
        reader.counts.clear()
        rich_paragraphs[kind] = [reader.paragraph(p, n, list(body).index(p)+1)
                                 for n, p in enumerate(raw_paragraphs[kind], 1)]
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        expected = next(s["sha256"] for s in data["manifest"]["source_files"] if s["name"] == file.name)
        report["sourceFiles"].append({"name": file.name, "sha256": digest, "matches": digest == expected,
                                     "paragraphs": len(raw_paragraphs[kind]), "tables": reader.tables,
                                     "footnotes": len(reader.footnotes), "special": reader.special})
        if digest != expected:
            report["errors"].append(file.name + ": source hash differs")
    all_codes = {c["chunk_code"] for c in data["chunks"]}
    assert len(all_codes) == 44
    pairs = set()
    for link in data["links"]:
        assert link["from_chunk_code"] in all_codes and link["to_chunk_code"] in all_codes
        key = (link["from_chunk_code"], link["to_chunk_code"])
        assert key not in pairs
        pairs.add(key)
        assert link["strength"] in ("primary", "supporting")
        assert link["link_type"] in ("related_qa", "related_notes")
    for a, b in pairs:
        assert (b, a) in pairs
    coverage = {"notes": set(), "qa": set()}
    all_tables = []
    for kind, reader in readers.items():
        reader.counts.clear()
        reader.table_blocks = {}
        for element in bodies[kind]:
            if element.tag == tag("w:tbl"):
                table = table_block(element, reader, len(all_tables)+1)
                all_tables.append(table)
                reader.table_blocks[id(element)] = table
    results = []
    for meta in data["chunks"]:
        kind = meta["source_type"]
        start, end = map(int, re.findall(r"\d+", meta["paragraph_range"]))
        assert 1 <= start <= end <= len(raw_paragraphs[kind])
        selected = raw_paragraphs[kind][start-1:end]
        text = "\n\n".join(source_text(p) for p in selected)
        normalize = lambda value: re.sub(r"\s+", " ", value).strip()
        same = normalize(text) == normalize(meta["content_text"])
        if not same:
            report["warnings"].append(meta["chunk_code"] + ": package text differs from source paragraphs")
        overlap = coverage[kind].intersection(range(start, end+1))
        if overlap:
            report["errors"].append(meta["chunk_code"] + ": overlapping source paragraphs")
        coverage[kind].update(range(start, end+1))
        reader = readers[kind]
        # Number every direct body paragraph, including blanks, to match python-docx.
        blocks, refs, tables, shapes = [], set(), [], 0
        counter = 0
        in_range = False
        for index, element in enumerate(bodies[kind], 1):
            if element.tag == tag("w:p"):
                counter += 1
                in_range = start <= counter <= end
                if not in_range:
                    continue
                p = rich_paragraphs[kind][counter-1]
                refs.update(p["footnoteIds"])
                if p["text"].strip():
                    blocks.append({k: v for k, v in p.items() if k != "images"})
                for image in p["images"]:
                    if image["kind"] == "unsupported":
                        shapes += 1
                    else:
                        blocks.append(image)
            elif element.tag == tag("w:tbl") and in_range:
                table_rows = [["\n".join(source_text(p) for p in cell.findall("w:p", NS)) for cell in row.findall("w:tc", NS)] for row in element.findall("w:tr", NS)]
                tables.append(table_rows)
                table = reader.table_blocks[id(element)]
                table_image = OUT / "assets" / ("table-" + str(table["tableNumber"]) + ".png")
                if table_image.exists():
                    image = Image.open(table_image)
                    blocks.append({"kind": "image", "paragraph": counter, "alt": "Original source table " + str(table["tableNumber"]),
                                   "uri": "data:image/png;base64," + base64.b64encode(table_image.read_bytes()).decode(),
                                   "width": image.width, "height": image.height, "displayWidth": 900})
                else:
                    blocks.append(table)
                shapes += sum(b["kind"] == "unsupported" for row in table["rows"] for cell in row for b in cell["blocks"])
        notes = [{"id": n, "blocks": [{k: v for k, v in p.items() if k != "images"} for p in reader.footnotes[n]]} for n in sorted(refs)]
        warnings = []
        if any(b["kind"] == "table" for b in blocks):
            warnings.append("Source table is shown here; generate its image for the app before import.")
        if shapes:
            warnings.append("Word drawing shapes require an original visual; extracted text alone is incomplete.")
        if kind == "notes":
            assert meta["official_shiur_number"] == data["manifest"]["pace_map"][meta["section_key"]]
        else:
            assert meta["question_text"].strip() and meta["answer_text"].strip()
            assert normalize(meta["content_text"]) == normalize(meta["question_text"] + "\n\n" + meta["answer_text"])
            consumed, question_end = [], None
            for pos, paragraph in enumerate(selected):
                consumed.append(source_text(paragraph))
                if normalize("\n\n".join(consumed)) == normalize(meta["question_text"]):
                    question_end = pos + start
                    break
            assert question_end is not None, meta["chunk_code"] + ": question/answer boundary is not at a source paragraph"
            for block in blocks:
                if block["kind"] != "image":
                    block["kind"] = "question" if block["paragraph"] <= question_end else "answer"
            if meta["chunk_code"] in report["qaContextDependencies"]:
                warnings.append("This question refers to an earlier question; include " +
                                ", ".join(report["qaContextDependencies"][meta["chunk_code"]]) + " for context.")
        if meta["chunk_code"] == "HC2-L11":
            warnings.append("Part 2 ends during section L; this is not the end of the section.")
        if blocks and blocks[-1].get("text", "").strip() == "Practical Applications":
            warnings.append("The final heading introduces the next chunk; review this boundary.")
        item = {**meta, "source_file_name": reader.path.name, "source_sha256": report["sourceFiles"][0 if kind == "notes" else 1]["sha256"],
                "content_document": {"version": 1, "language": "en", "blocks": blocks, "footnotes": notes},
                "source_tables": tables, "warnings": warnings, "source_matches_package": same}
        item["sourceNumbers"] = sorted({int(number) for block in blocks
                                       for number in re.findall(r"\((\d{2,3})\)", "".join(span["text"] for span in block.get("spans", []) if not span.get("footnote")))
                                       if 57 <= int(number) <= 200})
        results.append(item)
        report["chunks"].append({"code": meta["chunk_code"], "matches": same, "images": sum(b["kind"] == "image" for b in blocks),
                                 "tables": len(tables), "shapes": shapes, "footnotes": len(notes), "warnings": warnings})
    for kind, paragraphs in raw_paragraphs.items():
        uncovered = [{"paragraph": i, "text": source_text(p)} for i, p in enumerate(paragraphs, 1)
                     if i not in coverage[kind] and source_text(p).strip()]
        report[kind + "Uncovered"] = uncovered
    report["linkPairs"] = len(pairs) // 2
    # Part 1 codes are globally unique, not unique per learning program.
    sql = (ROOT / "supabase/imports/202610070002_challah_part1.sql").read_text("utf-8")
    previous = json.loads(sql.split("$hc1_payload$")[1])
    report["part1Overlaps"] = [c["chunk_code"] for c in previous["chunks"] if c["source_type"] == "notes" and c["section_key"] in list("HIJKL")]
    report["duplicatePart1Codes"] = sorted(all_codes.intersection(c["chunk_code"] for c in previous["chunks"]))
    report["footnotesPreserved"] = sorted({n["id"] for c in results for n in c["content_document"]["footnotes"]})
    assert len(report["footnotesPreserved"]) == len(readers["notes"].footnotes)
    report["warnings"].extend([
        "L7 ends with the heading Practical Applications, which introduces L8; review before final import.",
        "Q3, Q8, Q9, Q11 and Q12 need earlier Q&A context when selected individually.",
        "Link strengths primary/supporting have no field in the current link table; retain in import review metadata.",
        "Source sheet numbers are recorded, not yet resolved to individual source chunks.",
        "Canonical chunks are English; Hebrew must use translation overlays, not overwrite these codes.",
        "No live database lookup was performed; existing HC2 codes must be checked on import."
    ])
    output = {"manifest": data["manifest"], "chunks": results, "links": data["links"], "report": report}
    (OUT / "tables.json").write_text(json.dumps(all_tables, ensure_ascii=False), "utf-8")
    (OUT / "review-package.json").write_text(json.dumps(output, ensure_ascii=False, indent=2), "utf-8")
    (OUT / "validation.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf-8")
    template = (ROOT / "scripts/challah_part2_preview.html").read_text("utf-8")
    encoded = json.dumps(output, ensure_ascii=False).replace("<", "\\u003c")
    (OUT / "index.html").write_text(template.replace("__DATA__", encoded), "utf-8")
    # Prepare the same row/asset contract as Part 1, without SQL or any network writes.
    destination = OUT / "import"
    (destination / "assets").mkdir(parents=True, exist_ok=True)
    assets, rows, provenance = {}, [], []
    by_code = {c["chunk_code"]: c for c in results}
    for order, c in enumerate(results, 1):
        doc = copy.deepcopy(c["content_document"])
        for b in [*doc["blocks"], *[b for n in doc["footnotes"] for b in n["blocks"]]]:
            b.pop("assetPath", None)
            if b["kind"] != "image":
                continue
            match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,(.*)", b["uri"], re.S)
            assert match, "Unsupported image"
            raw = base64.b64decode(match[2], validate=True)
            digest = hashlib.sha256(raw).hexdigest()
            name = digest + (".jpg" if match[1] == "jpeg" else "." + match[1])
            storage = "sha256/" + name
            (destination / "assets" / name).write_bytes(raw)
            assets[storage] = {"storagePath": storage, "file": "assets/" + name, "sha256": digest,
                               "contentType": "image/" + match[1], "bytes": len(raw)}
            b.pop("uri")
            b["storagePath"] = storage
        group = c
        if c["source_type"] == "qa":
            first = next(l for l in data["links"] if l["from_chunk_code"] == c["chunk_code"] and l["strength"] == "primary")
            group = by_code[first["to_chunk_code"]]
        section_title = next(r for r in results if r["source_type"] == "notes" and r["section_key"] == group["section_key"])["content_document"]["blocks"][0]["text"].strip()
        portable = markdown(c["content_document"]["blocks"], c["content_document"]["footnotes"])
        for original, converted in zip(c["content_document"]["blocks"], doc["blocks"]):
            if original["kind"] == "image":
                portable = portable.replace(original["uri"], "storage://official-learning-materials/" + converted["storagePath"])
        rows.append({
            "program_id": "winter-5787", "language": "en", "chunk_code": c["chunk_code"],
            "source_type": c["source_type"], "siman": "Hafrashas Challah Part 2",
            "workbook_title": "Hafrashas Challah Part 2", "section_key": group["section_key"], "section_title": section_title,
            "chunk_title": c["chunk_title"], "chunk_summary": c.get("chunk_summary"),
            "content_markdown": portable, "content_document": doc, "sort_order": order * 10,
            "official_shiur_number": c["official_shiur_number"], "estimated_minutes": c["estimated_minutes"],
            "difficulty": "advanced" if c["difficulty"].lower() == "advanced" else "core",
            "tags": ["challah-part-2"] + ["source:" + str(n) for n in c["sourceNumbers"]],
            "source_file_name": c["source_file_name"], "source_start_page": None, "source_end_page": None,
            "is_selectable": True
        })
        provenance.append({"code": c["chunk_code"], "paragraph_range": c["paragraph_range"], "sha256": c["source_sha256"],
                           "question_text": c.get("question_text"), "answer_text": c.get("answer_text"), "warnings": c["warnings"]})
    payload = {"program": "winter-5787", "workbook": "Hafrashas Challah Part 2", "bucket": "official-learning-materials",
               "chunks": rows, "links": [{"parent": l["from_chunk_code"], "related": l["to_chunk_code"],
                                          "relation_type": "related_note" if l["link_type"] == "related_notes" else "related_qa"} for l in data["links"]],
               "assets": list(assets.values())}
    (destination / "payload.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), "utf-8")
    (destination / "review-metadata.json").write_text(json.dumps({"status": "awaiting-review", "provenance": provenance,
        "links": data["links"], "report": report}, ensure_ascii=False, indent=2), "utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "chunks"}, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    build()
