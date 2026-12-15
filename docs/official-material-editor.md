# Official Material Corrections

## Enable

1. Apply `supabase/migrations/202612130001_official_material_editor.sql` in the Supabase SQL Editor (after the existing language and rich-content migrations).
2. Apply `supabase/migrations/202612140001_official_preview_editing.sql` for selection-based preview editing. If the original editor migration is already installed, apply only this new migration.
3. Apply `supabase/migrations/202612140002_official_editor_images.sql` for picture uploads, replacements and layout changes. If the prior editor migrations are installed, apply only this new migration.
4. Deploy the app update.
5. Sign in as a Global Admin and open **Global Admin > Official Material Corrections > Edit Notes & Q&A**.

The migration creates a private revision table and a Global Admin-only RPC. It does not change existing material, packets, links, assets, account matches or role assignments.

## Correct Material

The chunk picker uses expandable section folders, with canonical section titles, chunk counts and natural code ordering. Search automatically opens matching folders; the current chunk stays highlighted. Expanding/collapsing folders and searching do not discard unsaved corrections. Notes and Q&A retain their own section grouping, and the existing packet/program/language filters remain in effect. This navigation change requires no database migration.

Select the learning program, packet, material type and language, then a chunk. On the website and PWA, type directly into the document. Select words and use the sticky toolbar for bold, italic or underline; direction and alignment apply to the selected paragraph(s). Undo/redo is local to the open editing session. Title and summary are plain-text fields styled in place above the material; the body toolbar is disabled while those fields are focused. The native app retains the existing passage-based correction controls.

The direct editor uses [ProseMirror](https://prosemirror.net/docs/guide/) and maps back to the existing structured-document format, not a replacement HTML format. Its layout retains the Word paragraph/list/tab metadata, with the same Hebrew phrase isolation as the published renderer. List labels and footnote references are locked, but footnote text is editable directly. Pasting inserts text only, not external HTML, links or images. Enter adds a line break within the current paragraph; paragraph boundaries remain fixed to protect chunking and existing references.

## Pictures (Web/PWA)

Use **Add Picture** to insert before/after the selected paragraph or picture, or at the end of the main material (before Source Notes). Click an existing picture, then **Edit Picture** to replace it or change width, alignment and description. **Apply Picture** changes only the current unsaved draft. Use **Save Corrections** with the existing reason/acknowledgement to update shared material. Local undo/redo includes picture changes; revision history restores earlier pictures after a confirmed save.

PNG, JPEG and WebP inputs up to 10 MB are decoded in the browser, stripped of embedded metadata by canvas conversion and scaled to at most 2400 pixels on the longest side and 1.5 MB stored size. WebP is normalized to PNG. SVG and arbitrary image URLs are not accepted. Width is 40-816 pixels, with preserved aspect ratio. Desktop preview, published viewing, native viewing and print use the same width/alignment fields.

The upload registry and image-upload API are Global Admin-only. Prepared bytes are checksummed, uploaded into the existing private `official-learning-materials` bucket without overwrite, and checked for completed storage metadata before a document may use them. The shared import/upload helper verifies an existing file byte-for-byte before reusing it. Identical normalized files share one storage object; published packets keep references, not copies. Earlier assets are never automatically deleted, including those retained for revision history. Interrupted/cancelled operations can leave an unreferenced file; deleting old assets safely would require separate reference-aware cleanup.

Inserting a picture never changes chunk IDs, paragraph numbering, source links or the other language. The Hebrew question-only synchronizer matches text independently of image offsets. It updates existing shared question-only pictures on replacement but does not automatically expose newly added answer illustrations in question-only sheets.

English and Hebrew are edited separately. Missing Hebrew is never replaced with English. The Hebrew question-only document is synchronized with question corrections while preserving answer blanks. Older Markdown-only material remains Markdown rather than being silently converted.

Enter a correction reason, acknowledge the published-packet warning and choose **Save Corrections**. A final confirmation is required. There is no autosave. Saving updates the shared material, so existing online packets using that language show corrections when reopened or refreshed; printed/downloaded copies do not change.

## Preserved Structure

This is a correction editor, not a rechunking or import tool. Chunk IDs/codes, program, packet membership/order, workbook/section metadata, Q&A/source relationships, inline links, colors, footnote IDs/references, list markers, indents, tabs and other text metadata remain unchanged. Paragraph counts and protected metadata are preserved server-side. Pictures are changed only through their controls; existing pictures cannot be accidentally deleted by a text selection. Selection formatting may split/merge ordinary text runs, while existing links, colors and reference markers remain protected. Text edits retain formatting unless explicitly changed with the toolbar.

Revision history records the Global Admin, timestamp, reason and before/after text. **Review Previous Version** loads an earlier state for preview only; restoration requires another confirmed save and creates a new revision. History starts when corrections are first saved through this editor.

Concurrent edits are rejected instead of overwriting another admin's changes. Copy any unsaved correction you need to retain, use **Reload**, then reapply it to the current version. Re-running older manual translation import SQL can overwrite later corrections; use this editor for corrections instead of re-running original import scripts.

## Verification

- `node scripts/test_official_material_editor.cjs`: isolated PostgreSQL permissions, real English/Hebrew documents, immutable structure, footnotes/assets, question-only synchronization, history/restoration, stale saves and unaffected linked tables.
- `node scripts/test_official_preview_model.cjs`: lossless round trips for all current Notes/Q&A, selection formatting and immutable run/paragraph metadata.
- `node scripts/test_official_material_editor_browser.cjs`: offline actual React editor and document renderer at desktop/phone widths, approval gates, revision review, RTL, assets and layout.
- Add `--images` to the editor database/browser tests for image upload approval, deduplication, replacement/addition, sizing/alignment, undo, prior-picture restoration and image-safe Hebrew question synchronization.
- Existing content-import and rich-content regression tests remain applicable.

These tests never write to the live Supabase project.
