import { useEffect, useRef, useState } from "react";
import type { ImportBlock } from "./ImportDocument";
import { prepareOfficialImage, uploadOfficialEditorImage, type PreparedOfficialImage } from "./officialImageUpload.web";

export interface PictureTarget { key?: string; picture?: ImportBlock; uri?: string; anchorKey?: string }
export interface PictureEdit { target: PictureTarget; picture: ImportBlock; uri?: string; position: "before" | "after" | "end" }
export function OfficialPictureDialog({ target, close, apply, onBusy }: {
  target: PictureTarget; close: () => void; apply: (edit: PictureEdit) => void; onBusy: (value: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), mounted = useRef(true), lock = useRef(false);
  const [prepared, setPrepared] = useState<PreparedOfficialImage | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [width, setWidth] = useState(String(Math.round(Math.min(816, Math.max(40, target.picture?.displayWidth ?? 400)))));
  const [alt, setAlt] = useState(target.picture?.alt ?? ""), [alignment, setAlignment] = useState(target.picture?.alignment ?? "center");
  const [position, setPosition] = useState<PictureEdit["position"]>(target.anchorKey ? "after" : "end");
  useEffect(() => { mounted.current = true; dialog.current?.showModal(); return () => { mounted.current = false; onBusy(false); }; }, []);
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); onBusy(true); setError("");
    try { await work(); } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "Unable to upload picture."); }
    finally { lock.current = false; if (mounted.current) { setBusy(false); onBusy(false); } }
  }
  async function choose(file?: File) {
    if (!file) return;
    setPrepared(null);
    await run(async () => {
      const image = await prepareOfficialImage(file);
      if (!mounted.current) return;
      setPrepared(image);
      if (!alt.trim()) setAlt(file.name.replace(/\.[^.]+$/, "").slice(0, 500));
      if (!target.picture) setWidth(String(Math.min(816, Math.max(80, image.width))));
    });
  }
  const validWidth = /^\d+$/.test(width) && +width >= 40 && +width <= 816;
  async function commit() {
    if (!validWidth || !alt.trim() || (!target.picture && !prepared)) return;
    await run(async () => {
      const upload = prepared ? await uploadOfficialEditorImage(prepared) : null;
      if (!mounted.current) return;
      const picture: ImportBlock = { ...(target.picture ?? upload!.block), ...(upload ? upload.block : {}),
        paragraph: target.picture?.paragraph ?? 0,
        imageId: target.picture?.imageId ?? (target.key ? `${target.key}:${target.picture?.storagePath ?? "embedded"}` : upload!.block.imageId),
        displayWidth: +width, alignment, alt: alt.trim() };
      if (upload) delete picture.uri;
      apply({ target, picture, uri: upload?.uri ?? target.uri, position });
      close();
    });
  }
  const previewUri = prepared ? `data:${prepared.contentType};base64,${prepared.base64}` : target.uri;
  return <dialog ref={dialog} className="official-picture-dialog" aria-label={target.picture ? "Edit Picture" : "Add Picture"}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2>{target.picture ? "Edit Picture" : "Add Picture"}</h2>
    <label>{target.picture ? "Replace picture (optional)" : "Picture file"}<input aria-label="Picture file" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
      onChange={event => { void choose(event.target.files?.[0]); }} /></label>
    {error && <p role="alert" className="official-picture-error">{error}</p>}
    {busy && <p role="status">Preparing picture...</p>}
    <label>Description<input aria-label="Picture description" dir="auto" maxLength={500} value={alt} disabled={busy} onChange={event => setAlt(event.target.value)} /></label>
    <label>Width (pixels)<input aria-label="Picture width (pixels)" type="number" min={40} max={816} step={1} value={width} disabled={busy} onChange={event => setWidth(event.target.value)} /></label>
    <input aria-label="Picture width slider" type="range" min={40} max={816} step={1} value={validWidth ? +width : 400} disabled={busy} onChange={event => setWidth(event.target.value)} />
    <label>Alignment<select aria-label="Picture alignment" value={alignment} disabled={busy} onChange={event => setAlignment(event.target.value as "left" | "center" | "right")}>
      <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
    {!target.picture && <label>Insert position<select aria-label="Insert position" value={position} disabled={busy} onChange={event => setPosition(event.target.value as PictureEdit["position"])}>
      {target.anchorKey && <><option value="before">Before selected paragraph or picture</option><option value="after">After selected paragraph or picture</option></>}
      <option value="end">End of material</option></select></label>}
    {previewUri && <div className="official-picture-preview" style={{ textAlign: alignment }}><img src={previewUri} alt={alt} style={{ width: "100%", maxWidth: validWidth ? +width : 400, height: "auto", display: "inline-block" }} /></div>}
    <div className="official-picture-actions"><button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="button" className="primary" disabled={busy || !validWidth || !alt.trim() || (!prepared && !target.picture)} onClick={() => { void commit(); }}>Apply Picture</button></div>
  </dialog>;
}
