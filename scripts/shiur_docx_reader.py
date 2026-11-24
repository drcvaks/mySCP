"""Shared OOXML reader used by local previews and the private upload service."""
from __future__ import annotations
import base64
import mimetypes
import posixpath
import re
import zipfile
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as E
from PIL import Image

NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
      "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"}


def tag(name):
    prefix, local = name.split(":")
    return "{" + NS[prefix] + "}" + local


def val(node, path, default=""):
    found = node.find(path, NS) if node is not None else None
    return found.get(tag("w:val"), default) if found is not None else default


def plain(node):
    return "".join(t.text or "" for t in node.iter(tag("w:t")))


def formatting(node):
    result = {}
    if node is None:
        return result
    for name, key in [("b", "bold"), ("i", "italic"), ("u", "underline")]:
        item = node.find("w:" + name, NS)
        if item is not None:
            result[key] = item.get(tag("w:val"), "1") not in ("0", "false", "off", "none")
    color = val(node, "w:color")
    if re.fullmatch(r"[a-fA-F0-9]{6}", color):
        result["color"] = "#" + color
    return result


def paragraph_layout(props):
    result = {}
    if props is None:
        return result
    ind = props.find("w:ind", NS)
    if ind is not None:
        for attr, key in [("left", "indent"), ("right", "rightIndent"), ("firstLine", "firstLine"), ("hanging", "hanging")]:
            if ind.get(tag("w:" + attr)) is not None:
                result[key] = int(ind.get(tag("w:" + attr))) / 20
    tabs = props.find("w:tabs", NS)
    if tabs is not None:
        result["tabStops"] = [{"position": int(t.get(tag("w:pos"))) / 20,
                               "alignment": t.get(tag("w:val"), "left"),
                               "leader": t.get(tag("w:leader"), "none")} for t in tabs]
    return result


class Reader:
    def __init__(self, path, output):
        self.path, self.output = path, output
        self.z = zipfile.ZipFile(path)
        self.rels = {n.get("Id"): n.attrib for n in E.fromstring(self.z.read("word/_rels/document.xml.rels"))}
        self.styles = {n.get(tag("w:styleId")): n for n in E.fromstring(self.z.read("word/styles.xml"))}
        self.assets, self.counts, self.numbers = [], {}, {}
        self.default_tab_width = 36
        if "word/settings.xml" in self.z.namelist():
            self.default_tab_width = int(val(E.fromstring(self.z.read("word/settings.xml")), "w:defaultTabStop", "720")) / 20
        if "word/numbering.xml" in self.z.namelist():
            root = E.fromstring(self.z.read("word/numbering.xml"))
            abstracts = {n.get(tag("w:abstractNumId")): n for n in root.findall("w:abstractNum", NS)}
            for num in root.findall("w:num", NS):
                levels = {int(l.get(tag("w:ilvl"))): {"format": val(l, "w:numFmt"), "marker": val(l, "w:lvlText"),
                          "start": int(val(l, "w:start", "1")), "layout": paragraph_layout(l.find("w:pPr", NS))}
                          for l in abstracts[val(num, "w:abstractNumId")].findall("w:lvl", NS)}
                for override in num.findall("w:lvlOverride", NS):
                    if val(override, "w:startOverride"):
                        levels[int(override.get(tag("w:ilvl")))]["start"] = int(val(override, "w:startOverride"))
                self.numbers[num.get(tag("w:numId"))] = levels
        root = E.fromstring(self.z.read("word/document.xml"))
        body = root.find("w:body", NS)
        self.tables = len(body.findall("w:tbl", NS))
        self.special = {"equations": len(root.findall(".//{http://schemas.openxmlformats.org/officeDocument/2006/math}oMath")),
                        "textboxes": len(root.findall(".//w:txbxContent", NS)),
                        "trackedChanges": len(root.findall(".//w:ins", NS)) + len(root.findall(".//w:del", NS))}
        self.paragraphs = []
        for index, p in enumerate(body, 1):
            if p.tag == tag("w:p") and (plain(p).strip() or p.findall(".//w:drawing", NS)):
                self.paragraphs.append(self.paragraph(p, len(self.paragraphs) + 1, index))
        self.footnotes = {}
        if "word/footnotes.xml" in self.z.namelist():
            for note in E.fromstring(self.z.read("word/footnotes.xml")):
                number = int(note.get(tag("w:id")))
                if number > 0:
                    self.footnotes[number] = [self.paragraph(p, 0, 0) for p in note.findall("w:p", NS)]

    def style_flags(self, style_id, visited=None):
        visited = visited or set()
        if not style_id or style_id in visited or style_id not in self.styles:
            return {}
        visited.add(style_id)
        style = self.styles[style_id]
        return {**self.style_flags(val(style, "w:basedOn"), visited), **formatting(style.find("w:rPr", NS))}

    def style_layout(self, style_id, visited=None):
        visited = visited or set()
        if not style_id or style_id in visited or style_id not in self.styles:
            return {}
        visited.add(style_id)
        style = self.styles[style_id]
        return {**self.style_layout(val(style, "w:basedOn"), visited), **paragraph_layout(style.find("w:pPr", NS))}

    def image(self, drawing, paragraph):
        blip = drawing.find(".//a:blip", NS)
        if blip is None:
            raise ValueError("Non-raster drawing needs manual review")
        path = posixpath.normpath(posixpath.join("word", self.rels[blip.get(tag("r:embed"))]["Target"]))
        raw = self.z.read(path)
        image = Image.open(BytesIO(raw))
        suffix = Path(path).suffix
        crop = drawing.find(".//a:srcRect", NS)
        if crop is not None and any(int(v) for v in crop.attrib.values()):
            w, h = image.size
            image = image.crop((w * int(crop.get("l", "0")) / 100000, h * int(crop.get("t", "0")) / 100000,
                                w * (1 - int(crop.get("r", "0")) / 100000), h * (1 - int(crop.get("b", "0")) / 100000)))
            buffer = BytesIO()
            image.save(buffer, format="PNG")
            raw, suffix = buffer.getvalue(), ".png"
        name = f"notes-p{paragraph}-{len(self.assets) + 1}{suffix}"
        (self.output / "assets").mkdir(parents=True, exist_ok=True)
        (self.output / "assets" / name).write_bytes(raw)
        extent = drawing.find(".//wp:extent", NS)
        block = {"kind": "image", "paragraph": paragraph,
                 "uri": f"data:{mimetypes.guess_type(name)[0]};base64," + base64.b64encode(raw).decode(),
                 "alt": f"Official diagram at paragraph {paragraph}", "width": image.width, "height": image.height,
                 "displayWidth": round(int(extent.get("cx")) / 9525) if extent is not None else image.width,
                 "assetPath": "assets/" + name}
        self.assets.append(block)
        return block

    def paragraph(self, p, number, xml_index):
        props = p.find("w:pPr", NS)
        style = val(props, "w:pStyle")
        spans, refs, images = [], [], []
        parents = {child: parent for parent in p.iter() for child in parent}
        for run in p.iter(tag("w:r")):
            rprops = run.find("w:rPr", NS)
            fmt = {**self.style_flags(style), **self.style_flags(val(rprops, "w:rStyle")), **formatting(rprops)}
            parent = parents.get(run)
            if parent is not None and parent.tag == tag("w:hyperlink"):
                relationship = self.rels.get(parent.get(tag("r:id")), {})
                if relationship.get("TargetMode") == "External":
                    fmt["href"] = relationship["Target"]
            for child in run:
                text, ref = None, None
                if child.tag == tag("w:t"):
                    text = child.text or ""
                elif child.tag == tag("w:tab"):
                    text = "\t"
                elif child.tag in (tag("w:br"), tag("w:cr")) and child.get(tag("w:type")) != "page":
                    text = "\n"
                elif child.tag == tag("w:footnoteReference"):
                    ref = int(child.get(tag("w:id")))
                    refs.append(ref)
                    text = f"[{ref}]"
                elif child.tag == tag("w:drawing"):
                    images.append(self.image(child, number))
                if text is not None:
                    span = {"text": text, **fmt}
                    if ref:
                        span["footnote"] = ref
                    if spans and not ref and {k: v for k, v in spans[-1].items() if k != "text"} == fmt:
                        spans[-1]["text"] += text
                    else:
                        spans.append(span)
        text = "".join(s["text"] for s in spans)
        kind, marker, level = "paragraph", "", 0
        numbering = props.find("w:numPr", NS) if props is not None else None
        layout = self.style_layout(style)
        if numbering is not None:
            num_id, level = val(numbering, "w:numId"), int(val(numbering, "w:ilvl", "0"))
            config = self.numbers[num_id][level]
            layout.update(config["layout"])
            key = (num_id, level)
            self.counts[key] = self.counts.get(key, config["start"] - 1) + 1
            for deeper in [k for k in self.counts if k[0] == num_id and k[1] > level]:
                del self.counts[deeper]
            count = self.counts[key]
            kind = "heading" if style == "IntenseQuote" else "list"
            marker = ("o" if level else "\u2022") if config["format"] == "bullet" else re.sub(r"%\d", chr(64 + count) if config["format"] == "upperLetter" else str(count), config["marker"])
        ind = props.find("w:ind", NS) if props is not None else None
        rtl = props.find("w:bidi", NS) if props is not None else None
        alignment = val(props, "w:jc", "left")
        layout.update(paragraph_layout(props))
        return {"kind": kind, "paragraph": number, "xmlIndex": xml_index, "text": text, "spans": spans,
                "marker": marker, "level": level, "indent": round(int(ind.get(tag("w:left"), "0")) / 20) if ind is not None else 0,
                "firstLine": round(int(ind.get(tag("w:firstLine"), "0")) / 20) if ind is not None else 0,
                "leadingTabs": len(text) - len(text.lstrip("\t")),
                "alignment": alignment if alignment in ("left", "right", "center") else "left",
                "rtl": rtl is not None and rtl.get(tag("w:val"), "1") not in ("0", "false"),
                "footnoteIds": refs, "images": images, "defaultTabWidth": self.default_tab_width, **layout}
