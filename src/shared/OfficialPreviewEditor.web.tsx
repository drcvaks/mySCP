import { useEffect, useRef, useState, type RefObject } from "react";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { EditorView } from "prosemirror-view";
import { EditorState, NodeSelection, type Command } from "prosemirror-state";
import { baseKeymap, toggleMark } from "prosemirror-commands";
import { history, undo, redo, undoDepth, redoDepth } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { officialPreviewModel, previewMarkActive } from "./officialPreviewModel";
import { resolveDocumentAssets } from "./documentAssets";
import type { RichContentDocument } from "./documentContent";
import type { OfficialPreviewEditorProps } from "./OfficialPreviewEditor.types";
import { OfficialPictureDialog, type PictureEdit, type PictureTarget } from "./OfficialPictureDialog.web";

type Toolbar = { bold: boolean; italic: boolean; underline: boolean; rtl: boolean; alignment: string; undo: boolean; redo: boolean };
const emptyToolbar: Toolbar = { bold: false, italic: false, underline: false, rtl: false, alignment: "left", undo: false, redo: false };
export function OfficialPreviewEditor({ value, language, sessionKey, disabled, onChange, onBusyChange }: OfficialPreviewEditorProps) {
  const mount = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null);
  const titleInput = useRef<HTMLTextAreaElement>(null), summaryInput = useRef<HTMLTextAreaElement>(null);
  useExpandingField(titleInput, value.title); useExpandingField(summaryInput, value.summary);
  const current = useRef(value), change = useRef(onChange), emitted = useRef<RichContentDocument | null>(null);
  const loaded = useRef<RichContentDocument | null>(null), loadedKey = useRef("");
  const release = useRef<(() => void) | null>(null);
  const disabledRef = useRef(disabled), [toolbar, setToolbar] = useState(emptyToolbar), [notice, setNotice] = useState("");
  const [metadataFocused, setMetadataFocused] = useState(false);
  const modelRef = useRef<ReturnType<typeof officialPreviewModel> | null>(null);
  const [selectedPicture, setSelectedPicture] = useState<PictureTarget | null>(null), [pictureDialog, setPictureDialog] = useState<PictureTarget | null>(null);
  current.current = value; change.current = onChange; disabledRef.current = disabled;
  function updateToolbar(state: EditorState) {
    const selected = state.selection instanceof NodeSelection && state.selection.node.type.name === "image" ? state.selection.node : null;
    setSelectedPicture(selected ? { key: selected.attrs.key, picture: modelRef.current!.pictureFor(selected), uri: selected.attrs.uri } : null);
    const marks = state.storedMarks ?? (state.selection.empty ? state.selection.$from.marks() : []);
    const active = (name: string) => state.selection.empty ? previewMarkActive(marks, name) : state.doc.rangeHasMark(state.selection.from, state.selection.to, state.schema.marks[name]);
    const paragraph = state.selection.$from.parent;
    const rtl = paragraph.attrs.rtl ?? language === "he";
    setToolbar({ bold: active("bold"), italic: active("italic"), underline: active("underline"), rtl,
      alignment: paragraph.attrs.alignment ?? (rtl ? "right" : "left"), undo: undoDepth(state) > 0, redo: redoDepth(state) > 0 });
  }
  useEffect(() => {
    if (!mount.current || !value.document) return;
    if (loadedKey.current === sessionKey && (loaded.current === value.document || emitted.current === value.document)) return;
    release.current?.(); mount.current.replaceChildren();
    loadedKey.current = sessionKey; loaded.current = value.document; emitted.current = null; setNotice("");
    let active = true;
    const model = officialPreviewModel(value.document, () => setNotice("Numbering, paragraph boundaries and footnote references are protected. Use the picture controls to add or replace images."));
    modelRef.current = model;
    const lineBreak: Command = (state, dispatch) => {
      if (!state.selection.$from.parent.isTextblock) return false;
      dispatch?.(state.tr.replaceSelectionWith(state.schema.nodes.hard_break.create(null, null, state.storedMarks ?? state.selection.$from.marks())).scrollIntoView());
      return true;
    };
    const keys = { ...baseKeymap, Enter: lineBreak, "Shift-Enter": lineBreak,
      "Mod-b": toggleMark(model.schema.marks.bold), "Mod-i": toggleMark(model.schema.marks.italic), "Mod-u": toggleMark(model.schema.marks.underline),
      "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo,
      Tab: ((state, dispatch) => { dispatch?.(state.tr.insertText("\t")); return true; }) as Command };
    const editor = new EditorView(mount.current, {
      state: EditorState.create({ doc: model.doc, plugins: [model.protection, model.bidi, history(), keymap(keys)] }),
      attributes: { role: "textbox", "aria-label": "Official material text", "aria-multiline": "true", lang: language,
        dir: language === "he" ? "rtl" : "ltr", spellcheck: "true" },
      editable: () => !disabledRef.current,
      handleDOMEvents: { focus: () => { setMetadataFocused(false); return false; } },
      dispatchTransaction(transaction) {
        const next = editor.state.applyTransaction(transaction).state;
        editor.updateState(next); updateToolbar(next);
        if (transaction.docChanged && !transaction.getMeta("asset-resolution")) {
          const document = model.decode(next.doc);
          if (JSON.stringify(document) !== JSON.stringify(current.current.document)) {
            emitted.current = document; change.current({ ...current.current, document });
          }
        }
      },
      handlePaste(editor, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (text === undefined) return true;
        // Paste words only; never import external HTML, links, pictures or paragraph metadata.
        const { from, to } = editor.state.selection;
        editor.dispatch(editor.state.tr.insertText(text.replace(/\r\n?/g, "\n"), from, to)); return true;
      },
      handleDrop: () => true,
      handleClickOn(editor, pos, node) {
        if (node.type.name !== "image") return false;
        editor.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos))); return true;
      },
      handleClick(_editor, _pos, event) {
        if ((event.target as HTMLElement).closest("a")) { event.preventDefault(); return true; }
        return false;
      }
    });
    view.current = editor; updateToolbar(editor.state);
    void resolveDocumentAssets([value.document]).then(([resolved]) => {
      if (!active) return;
      const locations = [...resolved.blocks.map((block, index) => ({ key: `body-${index}`, block })),
        ...resolved.footnotes.flatMap((note, noteIndex) => note.blocks.map((block, index) => ({ key: `note-${noteIndex}-${index}`, block })))];
      const uris = new Map(locations.filter(l => l.block.kind === "image").map(l => [l.key, l.block.uri]));
      const transaction = editor.state.tr;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "image" && uris.get(node.attrs.key)) transaction.setNodeMarkup(pos, undefined, { ...node.attrs, uri: uris.get(node.attrs.key) });
      });
      if (transaction.docChanged) editor.dispatch(transaction.setMeta("asset-resolution", true).setMeta("addToHistory", false));
    }).catch(() => { if (active) setNotice("Images could not be loaded. Reload before saving so you can review the complete material."); });
    release.current = () => { active = false; if (view.current === editor) view.current = null; loaded.current = null; loadedKey.current = ""; editor.destroy(); };
  }, [value.document, sessionKey, language]);
  useEffect(() => () => release.current?.(), []);
  useEffect(() => { view.current?.setProps({ editable: () => !disabled }); }, [disabled]);
  function command(action: Command) {
    const editor = view.current;
    if (!editor || disabled) return;
    setNotice(""); action(editor.state, editor.dispatch, editor); editor.focus(); updateToolbar(editor.state);
  }
  function paragraph(attrs: { rtl?: boolean; alignment?: string }) {
    command((state, dispatch) => {
      const transaction = state.tr;
      const from = state.selection.from, to = state.selection.to;
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (node.type.name === "paragraph") transaction.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
      });
      if (!transaction.docChanged && state.selection.$from.parent.type.name === "paragraph") {
        const pos = state.selection.$from.before();
        transaction.setNodeMarkup(pos, undefined, { ...state.selection.$from.parent.attrs, ...attrs });
      }
      if (!transaction.docChanged) return false;
      dispatch?.(transaction); return true;
    });
  }
  function mark(name: "bold" | "italic" | "underline") { if (view.current) command(toggleMark(view.current.state.schema.marks[name])); }
  function addPicture() {
    const editor = view.current;
    if (!editor) return;
    const selection = editor.state.selection;
    const key = selection instanceof NodeSelection ? selection.node.attrs.key : selection.$from.parent.attrs.key;
    setPictureDialog({ anchorKey: !metadataFocused && (key?.startsWith("body-") || key?.startsWith("added-")) ? key : undefined });
  }
  function applyPicture(edit: PictureEdit) {
    const editor = view.current;
    if (!editor || !modelRef.current) throw new Error("Material changed. Reopen the picture controls.");
    const transaction = editor.state.tr;
    let pos: number | undefined, end = editor.state.doc.content.size;
    editor.state.doc.forEach((node, offset) => {
      if (node.type.name === "footnote_heading") end = Math.min(end, offset);
      if (node.attrs.key === (edit.target.key ?? edit.target.anchorKey)) pos = offset;
    });
    if (edit.target.key) {
      if (pos === undefined) throw new Error("Picture no longer exists. Reopen its controls.");
      const original = editor.state.doc.nodeAt(pos)!;
      transaction.setNodeMarkup(pos, undefined, { ...original.attrs, picture: edit.picture, uri: edit.uri ?? original.attrs.uri });
    } else {
      if (edit.position === "end" || pos === undefined) pos = end;
      else if (edit.position === "after") pos += editor.state.doc.nodeAt(pos)!.nodeSize;
      transaction.insert(pos, editor.state.schema.nodes.image.create({ key: `added-${crypto.randomUUID()}`, picture: edit.picture, uri: edit.uri ?? "" }));
    }
    const next = transaction.setSelection(NodeSelection.create(transaction.doc, pos!)).scrollIntoView();
    editor.dispatch(next); editor.focus();
    if (!editor.state.doc.eq(next.doc)) throw new Error("Picture could not be applied. Existing material was preserved.");
  }
  const toolsDisabled = disabled || metadataFocused || !!selectedPicture;
  return <div className="official-preview-editor">
    <style>{CSS}</style>
    <div className="official-preview-toolbar" role="toolbar" aria-label="Document formatting">
      <Tool label="Bold" icon="format-bold" active={toolbar.bold} disabled={toolsDisabled} press={() => mark("bold")} />
      <Tool label="Italic" icon="format-italic" active={toolbar.italic} disabled={toolsDisabled} press={() => mark("italic")} />
      <Tool label="Underline" icon="format-underline" active={toolbar.underline} disabled={toolsDisabled} press={() => mark("underline")} />
      <span className="official-toolbar-divider" />
      <Tool label="Left to right" icon="format-pilcrow-arrow-right" active={!toolbar.rtl} disabled={toolsDisabled} press={() => paragraph({ rtl: false, alignment: "left" })} />
      <Tool label="Right to left" icon="format-pilcrow-arrow-left" active={toolbar.rtl} disabled={toolsDisabled} press={() => paragraph({ rtl: true, alignment: "right" })} />
      {(["left", "center", "right"] as const).map(alignment => <Tool key={alignment} label={`Align ${alignment}`} icon={`format-align-${alignment}`} active={toolbar.alignment === alignment} disabled={toolsDisabled} press={() => paragraph({ alignment })} />)}
      <span className="official-toolbar-divider" />
      <Tool label="Undo" icon="undo" disabled={disabled || metadataFocused || !toolbar.undo} press={() => command(undo)} />
      <Tool label="Redo" icon="redo" disabled={disabled || metadataFocused || !toolbar.redo} press={() => command(redo)} />
      <span className="official-toolbar-divider" />
      <Tool label="Add Picture" caption="Add Picture" icon="image-plus" disabled={disabled} press={addPicture} />
      {selectedPicture && <Tool label="Edit Picture" caption="Edit Picture" icon="image-edit" disabled={disabled} press={() => setPictureDialog(selectedPicture)} />}
    </div>
    {notice && <p className="official-editor-notice" role="status">{notice}</p>}
    {pictureDialog && <OfficialPictureDialog target={pictureDialog} close={() => setPictureDialog(null)} apply={applyPicture} onBusy={value => onBusyChange?.(value)} />}
    <div className="official-editor-page" dir={language === "he" ? "rtl" : "ltr"} style={{ textAlign: language === "he" ? "right" : "left" }}>
      <textarea ref={titleInput} className="official-editor-title" aria-label="Chunk title" placeholder="Chunk title" rows={1} value={value.title} disabled={disabled} onFocus={() => setMetadataFocused(true)} onChange={event => onChange({ ...value, title: event.target.value.replace(/[\r\n]+/g, " ") })} />
      <textarea ref={summaryInput} className="official-editor-summary" aria-label="Chunk summary" placeholder="Chunk summary" value={value.summary} disabled={disabled} rows={2} onFocus={() => setMetadataFocused(true)} onChange={event => onChange({ ...value, summary: event.target.value })} />
      <div ref={mount} />
    </div>
  </div>;
}
function useExpandingField(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useEffect(() => {
    const field = ref.current;
    if (!field) return;
    function resize() { field!.style.height = "auto"; field!.style.height = `${Math.max(36, field!.scrollHeight + 2)}px`; }
    resize(); let width = field.clientWidth;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (field.clientWidth !== width) { width = field.clientWidth; resize(); }
    });
    observer?.observe(field); return () => observer?.disconnect();
  }, [ref, value]);
}
function Tool({ label, icon, active, disabled, press, caption }: { label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; active?: boolean; disabled: boolean; press: () => void; caption?: string }) {
  return <button type="button" className="official-editor-tool" title={label} aria-label={label} aria-pressed={active} disabled={disabled}
    style={caption ? { width: "auto", padding: "0 9px", gap: 6 } : undefined} onMouseDown={event => event.preventDefault()} onClick={press}>
    <MaterialCommunityIcons name={icon} size={19} color={active ? "#FFFFFF" : "#172033"} />
    {caption && <span>{caption}</span>}
  </button>;
}
const CSS = `
.official-preview-editor{min-width:0;width:100%;max-width:880px;margin:0 auto;letter-spacing:0}
.official-preview-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;position:sticky;top:0;z-index:5;padding:7px;background:#f6f8fc;border:1px solid #c5d2e8;border-radius:6px 6px 0 0}
.official-editor-tool{display:flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border:1px solid transparent;border-radius:4px;background:transparent;cursor:pointer}
.official-editor-tool:hover:not(:disabled){background:#e6ecf8;border-color:#a8bce0}.official-editor-tool[aria-pressed=true]{background:#062a72;border-color:#062a72}
.official-editor-tool:disabled{opacity:.4;cursor:default}.official-editor-tool:focus-visible{outline:2px solid #315df1;outline-offset:2px}
.official-toolbar-divider{height:22px;width:1px;background:#c5d2e8;margin:0 4px}
.official-editor-page{background:white;border:1px solid #c5d2e8;border-top:0;padding:20px 24px;max-width:880px;margin:0 auto;box-sizing:border-box;min-width:0}
.official-editor-title,.official-editor-summary{display:block;box-sizing:border-box;width:100%;min-width:0;color:#172033;background:transparent;border:1px solid transparent;border-radius:3px;padding:6px;margin:0 0 8px;font-family:Arial,sans-serif;letter-spacing:0;text-align:inherit;direction:inherit}
.official-editor-title{font-weight:700;font-size:19px;line-height:1.4;resize:none;overflow:hidden}.official-editor-summary{font-size:13px;line-height:1.5;resize:none;overflow:hidden;color:#516282}
.official-editor-title:hover,.official-editor-summary:hover{border-color:#d4dfef}.official-editor-title:focus,.official-editor-summary:focus{outline:2px solid #315df1;outline-offset:0}
.official-preview-editor .ProseMirror{position:relative;outline:none;min-height:180px;font:16px/1.7 Arial,sans-serif;letter-spacing:0;white-space:break-spaces;overflow-wrap:anywhere;font-variant-ligatures:none;font-feature-settings:"liga" 0}
.official-preview-editor .ProseMirror-hideselection *::selection{background:transparent}.official-preview-editor .ProseMirror-hideselection{caret-color:transparent}
.official-preview-editor img.ProseMirror-separator{display:inline!important;border:none!important;margin:0!important}
.official-preview-editor .ProseMirror:focus{outline:2px solid #d4e1f8;outline-offset:6px}
.official-edit-paragraph{position:relative}.official-edit-paragraph:hover{background:#f7faff}.official-edit-paragraph img{max-width:100%}
.official-preview-editor .ProseMirror .ProseMirror-selectednode{outline:2px solid #315df1}
.official-editor-notice{font:13px/1.5 Arial,sans-serif;color:#8a5a00;margin:6px 0;letter-spacing:0}
.official-picture-dialog{box-sizing:border-box;width:520px;max-width:calc(100vw - 24px);max-height:85dvh;overflow:auto;border:1px solid #b8cbe4;border-radius:6px;padding:20px;color:#172033;background:#fff;font:14px/1.5 Arial,sans-serif;letter-spacing:0}
.official-picture-dialog::backdrop{background:#101e3d88}.official-picture-dialog h2{font-size:19px;margin:0 0 14px}
.official-picture-dialog label{display:flex;flex-direction:column;gap:5px;margin:10px 0;font-weight:600}
.official-picture-dialog input:not([type=range]),.official-picture-dialog select{box-sizing:border-box;max-width:100%;min-height:36px;padding:7px;border:1px solid #c5d2e8;border-radius:4px;font:14px Arial,sans-serif}
.official-picture-dialog input[type=range]{width:100%}.official-picture-dialog button{min-height:38px;padding:7px 12px;border:1px solid #c5d2e8;border-radius:4px;background:#fff;color:#172033;font-weight:600;cursor:pointer}
.official-picture-dialog button.primary{background:#062a72;color:#fff}.official-picture-dialog button:disabled{opacity:.45;cursor:default}
.official-picture-preview{max-height:220px;overflow:auto;padding:10px 0}.official-picture-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}.official-picture-error{color:#a21d28}
@media(max-width:600px){.official-editor-page{padding:14px 12px}.official-preview-toolbar{gap:2px}.official-toolbar-divider{margin:0 2px}}
`;
