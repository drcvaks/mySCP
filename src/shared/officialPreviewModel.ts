import { Schema, type DOMOutputSpec, type Mark, type Node as EditorNode } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { ImportBlock, ImportSpan } from "./ImportDocument";
import { hebrewPhraseRanges, paragraphLayout, paragraphSpans, safeImageUri, safeLinkUri, type RichContentDocument } from "./documentContent";
import { correctionBlocks } from "./officialCorrections";

// The editor owns text selections; the original document remains the authority for
// chunk structure, images, references and Word-specific paragraph/run metadata.
export function officialPreviewModel(source: RichContentDocument, onProtectedEdit: () => void = () => {}) {
  const locations = correctionBlocks(source), byKey = new Map(locations.map(location => [location.key, location]));
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: {
        group: "block", content: "inline*", defining: true, whitespace: "pre",
        attrs: { key: { default: "" }, rtl: { default: null }, alignment: { default: null } },
        parseDOM: [{ tag: "div[data-editor-block]", contentElement: "[data-editor-text]", getAttrs: dom => ({ key: (dom as HTMLElement).dataset.editorBlock,
          rtl: (dom as HTMLElement).dataset.rtl === "true", alignment: (dom as HTMLElement).dataset.alignment || null }) }],
        toDOM(node): DOMOutputSpec {
          const location = byKey.get(node.attrs.key)!;
          const block = location.block, rtl = node.attrs.rtl ?? block.rtl ?? false;
          const alignment = node.attrs.alignment ?? block.alignment ?? (rtl ? "right" : "left");
          const list = block.kind === "list" || block.kind === "question", heading = block.kind === "heading";
          const layout = paragraphLayout(block), small = location.noteIndex !== undefined;
          const bodyStyle = `min-width:0;flex:1;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;line-height:1.7;text-align:${alignment};direction:${rtl ? "rtl" : "ltr"};${small ? "font-size:0.8em;" : ""}${heading ? "font-size:1.125em;font-weight:700;" : ""}${!list ? `text-indent:${layout.firstLine}pt;` : ""}`;
          const body: DOMOutputSpec = ["div", { "data-editor-text": "true", style: bodyStyle }, 0];
          const marker: DOMOutputSpec = ["span", { contenteditable: "false", "data-protected-marker": "true", style: "width:20pt;flex-shrink:0;text-align:right;direction:ltr;user-select:none" }, block.marker || ""];
          const content: DOMOutputSpec = list
            ? ["div", { style: `display:flex;gap:8pt;direction:${rtl ? "rtl" : "ltr"};align-items:flex-start` }, marker, body]
            : heading && block.marker ? ["div", { style: bodyStyle }, ["span", { contenteditable: "false", "data-protected-marker": "true" }, block.marker + " "], ["span", { "data-editor-text": "true" }, 0]] : body;
          const indent = list ? block.indent ? Math.max(0, block.indent - (block.hanging ?? 18)) : 12 + (block.level ?? 0) * 18 : layout.indent;
          const attrs = { class: "official-edit-paragraph", "data-editor-block": location.key,
            "data-rtl": String(rtl), "data-alignment": alignment,
            style: `margin-bottom:12px;margin-${rtl ? "right" : "left"}:${indent}pt;margin-${rtl ? "left" : "right"}:${block.rightIndent ?? 0}pt;` };
          if (small && location.blockIndex === 0) {
            const number = source.footnotes[location.noteIndex!].id;
            return ["div", attrs, ["div", { style: "display:flex;gap:8px;align-items:flex-start" },
              ["span", { contenteditable: "false", "data-protected-marker": "true", style: "min-width:30px;flex-shrink:0;direction:ltr;font-size:0.8em;user-select:none" }, `[${number}]`], content]];
          }
          return ["div", attrs, content];
        }
      },
      text: { group: "inline" },
      hard_break: { inline: true, group: "inline", selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
      reference: {
        inline: true, group: "inline", atom: true, marks: "", selectable: false,
        attrs: { key: {}, index: {} },
        parseDOM: [{ tag: "sup[data-editor-reference]", getAttrs: dom => ({ key: (dom as HTMLElement).dataset.editorReference, index: Number((dom as HTMLElement).dataset.index) }) }],
        toDOM(node): DOMOutputSpec {
          const span = byKey.get(node.attrs.key)!.block.spans![node.attrs.index];
          const style = `font-size:0.7em;user-select:none;${span.bold !== undefined ? `font-weight:${span.bold ? 700 : 400};` : ""}${span.italic !== undefined ? `font-style:${span.italic ? "italic" : "normal"};` : ""}${span.underline ? "text-decoration:underline;" : ""}${/^#[a-fA-F0-9]{6}$/.test(span.color ?? "") ? `color:${span.color};` : ""}`;
          return ["sup", { contenteditable: "false", "data-editor-reference": node.attrs.key, "data-index": node.attrs.index, style }, span.text];
        }
      },
      image: {
        group: "block", atom: true, selectable: true, attrs: { key: {}, uri: { default: "" }, picture: { default: null } },
        parseDOM: [{ tag: "div[data-editor-image]", getAttrs: dom => ({ key: (dom as HTMLElement).dataset.editorImage, uri: (dom as HTMLElement).querySelector("img")?.getAttribute("src") || "" }) }],
        toDOM(node): DOMOutputSpec {
          const block: ImportBlock = node.attrs.picture ?? byKey.get(node.attrs.key)!.block;
          const alignment = block.alignment === "left" || block.alignment === "right" ? block.alignment : "center", margin = alignment === "left" ? "0 auto 0 0" : alignment === "right" ? "0 0 0 auto" : "auto";
          return ["div", { contenteditable: "false", "data-editor-image": node.attrs.key, style: `text-align:${alignment};margin:12px 0;cursor:pointer` },
            ["img", { src: safeImageUri(node.attrs.uri) ? node.attrs.uri : undefined, alt: block.alt || "Official image",
              draggable: "false", style: `display:block;margin:${margin};width:100%;max-width:${block.displayWidth ?? 816}px;height:auto;${node.attrs.uri ? "" : "min-height:80px;"}` }]];
        }
      },
      footnote_heading: {
        group: "block", atom: true, selectable: false,
        parseDOM: [{ tag: "div[data-editor-footnotes]" }],
        toDOM: () => ["div", { contenteditable: "false", "data-editor-footnotes": "true", style: "border-top:1px solid #cbd5e1;padding:12px 0 8px;margin-top:16px;font-size:0.8em;font-weight:700" }, source.language === "he" ? "הערות שוליים" : "Source Notes"]
      }
    },
    marks: {
      origin: {
        attrs: { index: {} }, inclusive: true,
        parseDOM: [{ tag: "span[data-editor-origin]", getAttrs: dom => ({ index: Number((dom as HTMLElement).dataset.editorOrigin) }) }],
        toDOM: mark => ["span", { "data-editor-origin": mark.attrs.index, style: "font-weight:400;font-style:normal" }, 0]
      },
      color: { attrs: { value: {} }, parseDOM: [{ style: "color", getAttrs: value => ({ value }) }], toDOM: mark => ["span", { style: `color:${mark.attrs.value}` }, 0] },
      link: { attrs: { href: {} }, inclusive: true, parseDOM: [{ tag: "a[href]", getAttrs: dom => ({ href: (dom as HTMLElement).getAttribute("href") }) }],
        toDOM: mark => ["a", { href: mark.attrs.href, rel: "noopener noreferrer", tabindex: "-1" }, 0] },
      bold: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
      italic: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
      underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] }
    }
  });
  function initialMarks(span: ImportSpan, index: number, block: ImportBlock) {
    const marks = [schema.marks.origin.create({ index })];
    if (/^#[A-Fa-f0-9]{6}$/.test(span.color ?? "")) marks.push(schema.marks.color.create({ value: span.color }));
    if (safeLinkUri(span.href)) marks.push(schema.marks.link.create({ href: span.href }));
    if (span.bold ?? block.kind === "heading") marks.push(schema.marks.bold.create());
    if (span.italic) marks.push(schema.marks.italic.create());
    if (span.underline) marks.push(schema.marks.underline.create());
    return marks;
  }
  const children: EditorNode[] = [];
  for (const location of locations) {
    if (location.noteIndex === 0 && location.blockIndex === 0) children.push(schema.nodes.footnote_heading.create());
    const block = location.block;
    if (block.kind === "image") { children.push(schema.nodes.image.create({ key: location.key, uri: safeImageUri(block.uri) ? block.uri : "" })); continue; }
    const content: EditorNode[] = [];
    paragraphSpans(block).forEach((span, index) => {
      if (span.footnote !== undefined) { content.push(schema.nodes.reference.create({ key: location.key, index })); return; }
      const marks = initialMarks(span, index, block);
      span.text.split("\n").forEach((line, lineIndex) => {
        if (lineIndex) content.push(schema.nodes.hard_break.create(null, null, marks));
        if (line) content.push(schema.text(line, marks));
      });
    });
    children.push(schema.nodes.paragraph.create({ key: location.key, rtl: block.rtl ?? null, alignment: block.alignment ?? null }, content));
  }
  const doc = schema.nodes.doc.create(null, children);
  function structure(document: EditorNode) {
    const result: string[] = [];
    document.descendants(node => {
      if (node.type.name === "reference") result.push(`reference:${node.attrs.key}:${node.attrs.index}`);
      else if (node.isBlock && !(node.type.name === "image" && !byKey.has(node.attrs.key))) result.push(`${node.type.name}:${node.attrs.key ?? ""}`);
    });
    return JSON.stringify(result);
  }
  const protectedStructure = structure(doc);
  function decode(document: EditorNode): RichContentDocument {
    if (structure(document) !== protectedStructure) throw new Error("Protected document structure");
    const next = structuredClone(source), nextLocations = new Map(correctionBlocks(next).map(location => [location.key, location]));
    const body: ImportBlock[] = [], notes = next.footnotes.map(() => [] as ImportBlock[]), imageKeys = new Set<string>();
    let inFootnotes = false;
    document.forEach(node => {
      if (node.type.name === "footnote_heading") { inFootnotes = true; return; }
      if (node.type.name === "image") {
        const original = byKey.get(node.attrs.key), picture: ImportBlock = node.attrs.picture ?? original?.block;
        if (!picture || picture.kind !== "image" || imageKeys.has(node.attrs.key) || (!original && (inFootnotes || !/^added-/.test(node.attrs.key)))) throw new Error("Invalid picture insertion");
        imageKeys.add(node.attrs.key);
        const target = original?.noteIndex === undefined ? body : notes[original.noteIndex];
        target.push(structuredClone(picture)); return;
      }
      if (node.type.name !== "paragraph") return;
      const location = byKey.get(node.attrs.key)!, block = location.block;
      const baseSpans = block.spans ?? [];
      const tail = baseSpans.at(-1)?.footnote !== undefined;
      const originalSpans = !baseSpans.length && node.childCount ? [{ text: "" }] : tail ? [...baseSpans, { text: "" }] : baseSpans;
      const visibleSpans = !baseSpans.length && node.childCount ? [{ text: "" }] : tail ? [...paragraphSpans(block), { text: "" }] : paragraphSpans(block);
      const fragments = originalSpans.map(() => [] as ImportSpan[]);
      let lastIndex = 0;
      node.forEach(child => {
        if (child.type.name === "reference") {
          const index = child.attrs.index;
          if (index < lastIndex || child.attrs.key !== location.key) throw new Error("Reference moved");
          fragments[index].push(structuredClone(originalSpans[index])); lastIndex = index; return;
        }
        const origin = child.marks.find(mark => mark.type === schema.marks.origin);
        let index = origin?.attrs.index ?? Math.min(lastIndex, originalSpans.length - 1);
        if (originalSpans[index]?.footnote !== undefined) index++;
        else if (index < lastIndex && originalSpans[lastIndex]?.footnote !== undefined) index = lastIndex + 1;
        if (!Number.isInteger(index) || index < lastIndex || !originalSpans[index] || originalSpans[index].footnote !== undefined) throw new Error("Invalid text provenance");
        lastIndex = index;
        const original = originalSpans[index];
        const text = child.type.name === "hard_break" ? "\n" : child.text ?? "";
        const span: ImportSpan = { ...original, text };
        for (const format of ["bold", "italic", "underline"] as const) {
          const marked = child.marks.some(mark => mark.type === schema.marks[format]);
          const initial = format === "bold" ? original.bold ?? block.kind === "heading" : !!original[format];
          if (marked !== initial) span[format] = marked;
        }
        // Link/color marks are never imported from pasted HTML. The original run owns them.
        const previous = fragments[index].at(-1);
        if (previous && JSON.stringify({ ...previous, text: "" }) === JSON.stringify({ ...span, text: "" })) previous.text += text;
        else fragments[index].push(span);
      });
      const spans = fragments.flatMap((parts, index) => {
        if (index >= baseSpans.length && baseSpans.length && !parts.length) return [];
        const original = originalSpans[index];
        const prefix = original.text.slice(0, original.text.length - visibleSpans[index].text.length);
        if (!parts.length) return [{ ...original, text: prefix }];
        if (original.footnote === undefined && prefix) parts[0].text = prefix + parts[0].text;
        return parts;
      });
      const result: ImportBlock = { ...block, spans, ...("text" in block ? { text: spans.map(span => span.text).join("") } : {}) };
      if (node.attrs.rtl !== (block.rtl ?? null)) result.rtl = node.attrs.rtl;
      if (node.attrs.alignment !== (block.alignment ?? null)) result.alignment = node.attrs.alignment;
      const target = nextLocations.get(location.key)!;
      const blocks = target.noteIndex === undefined ? next.blocks : next.footnotes[target.noteIndex].blocks;
      blocks[target.blockIndex] = result;
      (target.noteIndex === undefined ? body : notes[target.noteIndex]).push(result);
    });
    next.blocks = body;
    next.footnotes.forEach((note, index) => { note.blocks = notes[index]; });
    return next;
  }
  const protection = new Plugin({ filterTransaction(transaction) {
    if (!transaction.docChanged) return true;
    try { decode(transaction.doc); return true; }
    catch { onProtectedEdit(); return false; }
  }, appendTransaction(transactions, _old, state) {
    if (!transactions.some(transaction => transaction.docChanged)) return null;
    let transaction: ReturnType<typeof state.tr.setMeta> | undefined;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "reference" && node.marks.length) {
        transaction ??= state.tr;
        transaction.setNodeMarkup(pos, undefined, node.attrs, []);
      }
    });
    return transaction?.setMeta("addToHistory", false);
  } });
  const bidi = new Plugin({ props: { decorations(state) {
    const decorations: Decoration[] = [];
    state.doc.descendants((node, pos) => {
      if (node.type.name !== "paragraph") return;
      let text = "";
      node.forEach(child => { text += child.isText ? child.text : " ".repeat(child.nodeSize); });
      for (const range of hebrewPhraseRanges(text)) {
        for (const [offset, character, side] of [[range.start, "\u2067", -1], [range.end, "\u2069", 1]] as const) {
          decorations.push(Decoration.widget(pos + 1 + offset, () => {
            const span = document.createElement("span"); span.textContent = character;
            span.contentEditable = "false"; span.setAttribute("aria-hidden", "true"); span.dataset.directionIsolate = "true";
            return span;
          }, { side, ignoreSelection: true }));
        }
      }
    });
    return DecorationSet.create(state.doc, decorations);
  } } });
  function pictureFor(node: EditorNode): ImportBlock { return node.attrs.picture ?? byKey.get(node.attrs.key)!.block; }
  return { schema, doc, decode, protection, bidi, pictureFor };
}

export function previewMarkActive(marks: readonly Mark[], name: string) { return marks.some(mark => mark.type.name === name); }
