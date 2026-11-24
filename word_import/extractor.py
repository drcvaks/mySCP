import copy
import hashlib
import posixpath
import re
import tempfile
import warnings
import zipfile
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as E
from defusedxml.ElementTree import fromstring as safe_xml
from PIL import Image
from scripts.shiur_docx_reader import Reader, NS, tag, val

MAX_FILE = 2 * 1024 * 1024


class WordError(ValueError):
    pass


def validate_docx(raw):
    if not 0 < len(raw) <= MAX_FILE:
        raise WordError("Each Word file must be 2 MB or smaller.")
    try:
        z = zipfile.ZipFile(BytesIO(raw))
        infos = z.infolist()
        if len(infos) > 2000 or len({i.filename for i in infos}) != len(infos) or sum(i.file_size for i in infos) > 32 * 1024 * 1024:
            raise WordError("Word package exceeds safe extraction limits.")
        for i in infos:
            name = i.filename
            if i.flag_bits & 1 or name.startswith("/") or "\\" in name or ":" in name or ".." in name.split("/"):
                raise WordError("Encrypted or unsafe Word package.")
            if "vbaproject" in name.lower() or "embeddings/" in name.lower() or "activex/" in name.lower():
                raise WordError("Macros and embedded executable objects are not supported.")
            if name.endswith((".xml", ".rels")):
                if i.file_size > 8 * 1024 * 1024:
                    raise WordError("Word XML exceeds safe extraction limits.")
                safe_xml(z.read(name), forbid_dtd=True)
        root = safe_xml(z.read("word/document.xml"), forbid_dtd=True)
        if len(root.findall(".//w:p", NS)) > 5000 or len(root.findall(".//w:drawing", NS)) > 200:
            raise WordError("Split this document into smaller files before importing.")
        if root.findall(".//w:ins", NS) or root.findall(".//w:del", NS):
            raise WordError("Accept or reject tracked changes in Word before importing.")
        if root.findall(".//w:altChunk", NS):
            raise WordError("Embedded external document content is not supported.")
        return z, root
    except WordError:
        raise
    except Exception as exc:
        raise WordError("This is not a supported, unencrypted DOCX file.") from exc


class UploadReader(Reader):
    def __init__(self, path, output):
        self.problems, self.image_cache, self.pixel_total = [], {}, 0
        super().__init__(path, output)

    def image(self, drawing, paragraph):
        blip = drawing.find(".//a:blip", NS)
        crop = drawing.find(".//a:srcRect", NS)
        extent = drawing.find(".//wp:extent", NS)
        key = (blip.get(tag("r:embed")) if blip is not None else None,
               E.tostring(crop) if crop is not None else b"", E.tostring(extent) if extent is not None else b"")
        if key in self.image_cache:
            result = copy.deepcopy(self.image_cache[key])
            result["paragraph"] = paragraph
            return result
        try:
            for transform in drawing.findall(".//a:xfrm", NS):
                if int(transform.get("rot", "0")) or transform.get("flipH") in ("1", "true") or transform.get("flipV") in ("1", "true"):
                    raise WordError("Rotated or flipped Word images need to be flattened to pictures in Word.")
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                if blip is not None:
                    relationship = self.rels.get(blip.get(tag("r:embed")), {})
                    target = posixpath.normpath(posixpath.join("word", relationship.get("Target", "")))
                    with Image.open(BytesIO(self.z.read(target))) as original:
                        if original.width * original.height > 20000000:
                            raise WordError("A Word image is too large.")
                result = super().image(drawing, paragraph)
            if result["width"] * result["height"] > 20000000:
                raise WordError("A Word image is too large.")
            self.pixel_total += result["width"] * result["height"]
            if self.pixel_total > 40000000 or len(result["uri"]) > 2097200:
                raise WordError("Word images exceed the import limits.")
            if not re.match(r"^data:image/(png|jpeg|webp);base64,", result["uri"]):
                raise WordError("Convert unsupported Word graphics to PNG or JPEG.")
            self.image_cache[key] = copy.deepcopy(result)
            return result
        except Exception:
            self.problems.append("An unsupported or oversized drawing needs an original PNG/JPEG replacement in Word.")
            return {"kind": "unsupported", "paragraph": paragraph}

    def paragraph(self, p, number, xml_index):
        result = super().paragraph(p, number, xml_index)
        props = p.find("w:pPr", NS)
        numbering = props.find("w:numPr", NS) if props is not None else None
        if numbering is not None:
            num_id, level = val(numbering, "w:numId"), int(val(numbering, "w:ilvl", "0"))
            config = self.numbers[num_id][level]
            if config["format"] not in ("decimal", "upperLetter", "bullet") or len(re.findall(r"%\d", config["marker"])) > 1:
                self.problems.append("Unsupported list numbering: convert to decimal numbers, A/B/C or ordinary bullets in Word.")
        if p.findall(".//w:sym", NS):
            self.problems.append("A symbol-font character needs conversion to ordinary Unicode text or a picture in Word.")
        for span in result["spans"]:
            if "href" in span and not re.match(r"^https?://", span["href"]):
                self.problems.append("A non-web hyperlink needs to be removed or changed to HTTPS in Word.")
        return result


def paragraph_blocks(p):
    blocks = [{k: v for k, v in p.items() if k != "images"}]
    blocks.extend(p["images"])
    return blocks


def read_table(element, reader, paragraph):
    rows, active = [], {}
    for row in element.findall("w:tr", NS):
        cells, column = [], 0
        for cell in row.findall("w:tc", NS):
            props = cell.find("w:tcPr", NS)
            span = props.find("w:gridSpan", NS) if props is not None else None
            colspan = int(span.get(tag("w:val"), "1")) if span is not None else 1
            merge = props.find("w:vMerge", NS) if props is not None else None
            if merge is not None and merge.get(tag("w:val"), "") != "restart":
                if column not in active:
                    raise WordError("A merged table cell needs manual review in Word.")
                active[column]["rowspan"] += 1
            else:
                blocks = []
                for p in cell.findall("w:p", NS):
                    blocks.extend(paragraph_blocks(reader.paragraph(p, paragraph, 0)))
                entry = {"colspan": colspan, "rowspan": 1, "blocks": blocks}
                cells.append(entry)
                if merge is not None:
                    active[column] = entry
                else:
                    active.pop(column, None)
            column += colspan
        rows.append(cells)
    if len(rows) > 100 or any(sum(c["colspan"] for c in r) > 20 for r in rows):
        raise WordError("A table exceeds the supported import size.")
    return {"kind": "table", "paragraph": max(1, paragraph), "rows": rows}


def walk(blocks):
    for b in blocks:
        if b["kind"] == "table":
            for row in b["rows"]:
                for cell in row:
                    yield from walk(cell["blocks"])
        else:
            yield b


def extract_document(raw, filename, kind, source_path):
    z, root = validate_docx(raw)
    problems = []
    notices = ["Original headers, footers and page layout remain in the private source Word file."]
    if root.findall(".//w:pict", NS) or root.findall(".//w:txbxContent", NS):
        problems.append("Legacy graphics or text boxes need to be converted to ordinary paragraphs or PNG/JPEG pictures in Word.")
    if root.findall(".//{http://schemas.openxmlformats.org/officeDocument/2006/math}oMath"):
        problems.append("Word equations need a source picture before this document can be imported.")
    if any(t.findall(".//w:tbl", NS) for t in root.findall("./w:body/w:tbl", NS)):
        problems.append("Nested Word tables are not supported.")
    if root.findall(".//w:vertAlign", NS):
        notices.append("Check superscript/subscript styling against the original Word file.")
    if any(int(n.get(tag("w:id"), "0")) <= 0 for n in root.findall(".//w:footnoteReference", NS)):
        problems.append("Footnote references must use positive IDs before importing.")
    if "word/footnotes.xml" in z.namelist():
        footnote_xml = safe_xml(z.read("word/footnotes.xml"))
        if any(footnote_xml.findall(".//" + key, NS) for key in ("w:tbl", "w:pict", "w:txbxContent", "w:ins", "w:del")):
            problems.append("Unsupported content inside a footnote needs manual conversion in Word.")
    if "word/endnotes.xml" in z.namelist():
        endnotes = safe_xml(z.read("word/endnotes.xml"))
        if any(int(n.get(tag("w:id"), "-1")) > 0 for n in endnotes):
            problems.append("Endnotes must be converted to footnotes before importing.")
    for part in ["word/document.xml", "word/settings.xml"]:
        if part not in z.namelist():
            continue
        xml = safe_xml(z.read(part))
        for props in xml.findall(".//w:footnotePr", NS):
            if val(props, "w:numRestart", "continuous") != "continuous" or val(props, "w:numFmt", "decimal") != "decimal" or val(props, "w:numStart", "1") != "1":
                problems.append("Use continuous Arabic footnote numbering before importing.")
    units = []
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "source.docx"
        file.write_bytes(raw)
        reader = UploadReader(file, Path(folder))
        reader.counts.clear()
        paragraph = 0
        for index, node in enumerate(root.find("w:body", NS), 1):
            if node.tag == tag("w:p"):
                paragraph += 1
                p = reader.paragraph(node, paragraph, index)
                style = val(node.find("w:pPr", NS), "w:pStyle")
                heading = p["kind"] == "heading" or bool(re.match(r"Heading[1-6]$", style, re.I))
                units.append({"paragraph": paragraph, "text": p["text"], "heading": heading,
                              "marker": p["marker"], "blocks": paragraph_blocks(p)})
            elif node.tag == tag("w:tbl"):
                units.append({"paragraph": max(1, paragraph), "text": "", "heading": False, "marker": "",
                              "blocks": [read_table(node, reader, paragraph)]})
            elif node.tag != tag("w:sectPr"):
                problems.append("A content control or unsupported body object needs conversion to ordinary paragraphs in Word.")
        referenced = []
        for block in walk([b for u in units for b in u["blocks"]]):
            for s in block.get("spans", []):
                if s.get("footnote") and s["footnote"] not in referenced:
                    referenced.append(s["footnote"])
        mapping = {old: i + 1 for i, old in enumerate(referenced)}
        if any(number not in mapping for number in reader.footnotes):
            problems.append("An unreferenced footnote needs review in Word.")
        footnotes = []
        for old, number in mapping.items():
            if old not in reader.footnotes:
                raise WordError("A footnote reference has no matching text.")
            note_blocks = []
            for p in reader.footnotes[old]:
                note_blocks.extend(paragraph_blocks(p))
            footnotes.append({"id": number, "source_id": old, "blocks": note_blocks})
        for block in walk([b for u in units for b in u["blocks"]]):
            for s in block.get("spans", []):
                if s.get("footnote"):
                    s["footnote"] = mapping[s["footnote"]]
                    s["text"] = "[" + str(s["footnote"]) + "]"
            if block.get("spans") is not None:
                block["text"] = "".join(s["text"] for s in block["spans"])
        problems.extend(reader.problems)
        reader.z.close()
    z.close()
    if not paragraph or not any(u["text"].strip() or any(b["kind"] in ("table", "image") for b in u["blocks"]) for u in units):
        raise WordError("The Word document has no supported body content.")
    return {"kind": kind, "filename": filename, "sha256": hashlib.sha256(raw).hexdigest(),
            "source_path": source_path, "paragraph_count": paragraph, "units": units,
            "footnotes": footnotes, "warnings": list(dict.fromkeys(notices)), "blockers": list(dict.fromkeys(problems))}


def proposals(doc, prefix):
    units = [u for u in doc["units"] if any(b.get("text", "").strip() or b["kind"] in ("image", "table") for b in u["blocks"])]
    starts = []
    if doc["kind"] == "notes":
        starts = [(u["paragraph"], u) for u in units if u["heading"] and u["text"].strip()]
    else:
        starts = [(u["paragraph"], u) for u in units if re.match(r"^\d+[.)]", u["marker"]) and "?" in u["text"]]
    if not starts:
        starts = [(1, units[0] if units else {"text": "Review source boundaries", "marker": ""})]
    starts[0] = (1, starts[0][1])
    result = []
    seen = set()
    for i, (start, unit) in enumerate(starts):
        end = starts[i+1][0]-1 if i+1 < len(starts) else doc["paragraph_count"]
        if doc["kind"] == "notes":
            match = re.match(r"^([A-Z])[.)]", unit["marker"])
            section = match[1] if match else chr(65+i) if i < 26 else "S"+str(i+1)
            if section in seen:
                section = "S"+str(i+1)
            seen.add(section)
            code = prefix+"-"+section+"1"
            title = unit["text"].strip()[:200]
        else:
            section, code, title = "QA", prefix+"-Q"+str(i+1), "Question "+str(i+1)
        result.append({"code": code, "kind": doc["kind"], "section": section,
                       "sectionTitle": title if doc["kind"] == "notes" else "Questions & Answers",
                       "title": title, "summary": "", "start": start, "end": end,
                       "questionEnd": unit.get("paragraph", start) if doc["kind"] == "qa" else None,
                       "shiur": None})
    return result


def extract_pair(notes, qa, metadata):
    docs = [extract_document(notes, metadata["notes_name"], "notes", metadata["notes_path"])]
    if qa is not None:
        docs.append(extract_document(qa, metadata["qa_name"], "qa", metadata["qa_path"]))
    result = {"format": "myscp.word-extraction.v1", "program_id": metadata["program_id"],
              "workbook_title": metadata["workbook_title"], "code_prefix": metadata["code_prefix"], "documents": docs,
              "proposals": [p for doc in docs for p in proposals(doc, metadata["code_prefix"])]}
    if len(result["proposals"]) > 200:
        raise WordError("Too many proposed chunks. Split the source files.")
    return result
