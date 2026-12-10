"""Build a read-only source-sheet review; never connect to Supabase."""
import hashlib
import json
import shutil
from io import BytesIO
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tmp/shiur-import-preview/challah-sources-parts2-3"
PDF = ROOT / "Content/Hafrashas Challah Part 3/Hafrashas_Challah_Sources_058-160_One_Per_Page.pdf"


def read(relative):
    return json.loads((ROOT / relative).read_text(encoding="utf-8"))


def main():
    (OUT / "assets").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "SCP Icon.png", OUT / "assets/scp-logo.png")
    existing = read("tmp/shiur-import-preview/challah-part1/import/payload.json")
    p2 = read("tmp/shiur-import-preview/challah-part2/import/payload.json")
    p3 = read("tmp/shiur-import-preview/challah-part3/import/mySCP_Challah_Part3_Reviewed.myscp.json")
    notes_qa = p2["chunks"] + p3["chunks"]
    assert len(notes_qa) == 103
    existing_57 = next(c for c in existing["chunks"] if c["chunk_code"] == "HC1-S57")
    chunks, ledger, contacts, links = [], [], [], []
    seen = set()
    pdf = pdfium.PdfDocument(str(PDF))
    assert len(pdf) == 103
    try:
        for index in range(len(pdf)):
            number = index + 58
            part = 2 if number <= 91 else 3
            related = [c for c in notes_qa if "source:" + str(number) in c["tags"]]
            assert related, f"Source {number} has no direct reference"
            primary = next((c for c in related if c["source_type"] == "notes"), related[0])
            page = pdf[index]
            bitmap = page.render(scale=2.5)
            image = bitmap.to_pil().convert("RGB")
            bitmap.close()
            page.close()
            ink = ImageChops.difference(image, Image.new("RGB", image.size, "white")).convert("L")
            bounds = ink.point(lambda p: 255 if p > 45 else 0).getbbox()
            assert bounds and bounds[2] - bounds[0] > 200 and bounds[3] - bounds[1] > 30
            original_size = image.size
            crop = (max(0, bounds[0] - 18), max(0, bounds[1] - 18),
                    min(image.width, bounds[2] + 18), min(image.height, bounds[3] + 18))
            image = image.crop(crop)
            raw_io = BytesIO()
            image.save(raw_io, format="JPEG", quality=94, optimize=True)
            raw = raw_io.getvalue()
            digest = hashlib.sha256(raw).hexdigest()
            assert digest not in seen, f"Duplicate visible page at source {number}"
            seen.add(digest)
            asset = f"assets/source-{number:03}.jpg"
            (OUT / asset).write_bytes(raw)
            doc = {"version": 1, "language": "en", "blocks": [{"kind": "image", "paragraph": index + 1,
                   "alt": f"Official Hafrashas Challah source {number}, PDF page {index + 1}",
                   "width": image.width, "height": image.height, "displayWidth": 816,
                   "storagePath": f"sha256/{digest}.jpg"}], "footnotes": [],
                   "provenance": {"file": PDF.name, "pdf_page": index + 1, "source_number": number,
                                  "number_assignment": "sequential-pages-visible-contact-sheets-checked"}}
            code = f"HC{part}-S{number}"
            chunk = {"program_id": "winter-5787", "language": "en", "chunk_code": code,
                     "source_type": "source", "siman": f"Hafrashas Challah Part {part}",
                     "workbook_title": f"Hafrashas Challah Part {part}",
                     "section_key": primary["section_key"], "section_title": primary["section_title"],
                     "chunk_title": f"Source {number}", "chunk_summary": None,
                     "content_markdown": f"![Source {number}](storage://official-learning-materials/sha256/{digest}.jpg)",
                     "content_document": doc, "sort_order": number * 10,
                     "official_shiur_number": primary["official_shiur_number"], "estimated_minutes": None,
                     "difficulty": "core", "tags": [f"challah-part-{part}", f"source:{number}"],
                     "source_file_name": PDF.name, "source_start_page": None, "source_end_page": None,
                     "is_selectable": True}
            chunks.append(chunk)
            for c in related:
                links.append({"parent": c["chunk_code"], "related": code, "relation_type": "related_source"})
                if c["source_type"] == "notes":
                    links.append({"parent": code, "related": c["chunk_code"], "relation_type": "related_note"})
            ledger.append({"number": number, "part": part, "page": index + 1, "code": code,
                           "asset": asset, "sha256": digest, "bytes": len(raw), "bounds": bounds,
                           "originalSize": original_size, "cropBox": crop,
                           "width": image.width, "height": image.height,
                           "section": primary["section_key"], "related": [c["chunk_code"] for c in related]})
            thumb = image.copy()
            thumb.thumbnail((300, 390))
            contacts.append(thumb)
    finally:
        pdf.close()
    for c in notes_qa:
        if "source:57" in c["tags"]:
            links.extend([{"parent": c["chunk_code"], "related": existing_57["chunk_code"], "relation_type": "related_source"},
                          {"parent": existing_57["chunk_code"], "related": c["chunk_code"], "relation_type": "related_note"}])
    for offset in range(0, len(contacts), 20):
        sheet = Image.new("RGB", (4 * 320, 5 * 420), "#e9eef5")
        draw = ImageDraw.Draw(sheet)
        for j, thumb in enumerate(contacts[offset:offset + 20]):
            x, y = (j % 4) * 320, (j // 4) * 420
            sheet.paste(thumb, (x + 10, y + 24))
            draw.text((x + 12, y + 6), f"Source {offset + j + 58} / PDF page {offset + j + 1}", fill="black")
        sheet.save(OUT / f"assets/contact-{offset // 20 + 1}.jpg", quality=92)
    codes = {c["chunk_code"] for c in notes_qa + chunks + [existing_57]}
    assert all(l["parent"] in codes and l["related"] in codes for l in links)
    assert len({tuple(l.values()) for l in links}) == len(links)
    assert not ({c["chunk_code"] for c in chunks} & {c["chunk_code"] for c in existing["chunks"] + notes_qa})
    report = {"status": "preview-only-not-imported", "pdf": PDF.name,
              "pdfSha256": hashlib.sha256(PDF.read_bytes()).hexdigest(), "pages": len(ledger),
              "newSources": len(chunks), "part2": 34, "part3": 69, "renderScale": 2.5,
              "imageBytes": sum(s["bytes"] for s in ledger), "links": len(links),
              "existing57": "Reuse HC1-S57; add links only, no replacement or duplicate image",
              "qaOnlySources": [s["number"] for s in ledger if not any(c["source_type"] == "notes" and c["chunk_code"] in s["related"] for c in notes_qa)],
              "warnings": ["PDF text layer contains neighboring sources and is not authoritative for page content.",
                           "Links target existing content across workbooks; the current single-workbook JSON importer cannot apply these links unchanged.",
                           "Source 141 has a direct Q&A reference only; do not invent a Notes reference."],
              "sources": ledger}
    data = {"report": report, "chunks": chunks, "links": links,
            "existing57": existing_57, "references": notes_qa}
    (OUT / "review-package.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT / "validation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    template = (ROOT / "scripts/challah_sources_review.html").read_text(encoding="utf-8")
    (OUT / "index.html").write_text(template.replace("__REVIEW_DATA__", json.dumps(data, ensure_ascii=False).replace("</", "<\\/")), encoding="utf-8")
    (OUT / "README.txt").write_text(
        "Open index.html in a browser. This is a private, offline review only.\n"
        "Part 2: 34 new sources (58-91). Reuse existing HC1-S57, linked to HC2-H2.\n"
        "Part 3: 69 new sources (92-160). Source 141 is linked directly to Q&A only.\n"
        "Expand Direct References to check the exact existing Notes/Q&A behind each proposed link.\n"
        "Print Current Part omits chunk labels and uses compact source images.\n"
        "All 103 visible source labels checked against six contact sheets.\n"
        "Only surrounding white space was cropped; original borders and text remain.\n"
        "Images total about 8.3 MB before storage. Images use checksum-based shared paths.\n"
        "review-package.json is review data, NOT a current single-workbook import package.\n"
        "Its 281 link rows include connections to existing library material. Apply with an additive,\n"
        "cross-workbook-aware import after approval; never replace existing Notes, Q&A or packets.\n"
        "Nothing has been uploaded to Supabase.\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "sources"}, indent=2))
    print(OUT / "index.html")


if __name__ == "__main__":
    main()
