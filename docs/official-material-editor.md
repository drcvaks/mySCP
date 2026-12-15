# Official Material Corrections

## Enable

1. Apply `supabase/migrations/202612130001_official_material_editor.sql` in the Supabase SQL Editor (after the existing language and rich-content migrations).
2. Apply `supabase/migrations/202612140001_official_preview_editing.sql` for selection-based preview editing. If the original editor migration is already installed, apply only this new migration.
3. Deploy the app update.
4. Sign in as a Global Admin and open **Global Admin > Official Material Corrections > Edit Notes & Q&A**.

The migration creates a private revision table and a Global Admin-only RPC. It does not change existing material, packets, links, assets, account matches or role assignments.

## Correct Material

Select the learning program, packet, material type and language, then a chunk. On the website and PWA, type directly into the document. Select words and use the sticky toolbar for bold, italic or underline; direction and alignment apply to the selected paragraph(s). Undo/redo is local to the open editing session. Title and summary are plain-text fields styled in place above the material; the body toolbar is disabled while those fields are focused. The native app retains the existing passage-based correction controls.

The direct editor uses [ProseMirror](https://prosemirror.net/docs/guide/) and maps back to the existing structured-document format, not a replacement HTML format. Its layout retains the Word paragraph/list/tab metadata, with the same Hebrew phrase isolation as the published renderer. Images, list labels and footnote references are locked, but footnote text is editable directly. Pasting inserts text only, not external HTML, links or images. Enter adds a line break within the current paragraph; paragraph boundaries remain fixed to protect chunking and existing references.

English and Hebrew are edited separately. Missing Hebrew is never replaced with English. The Hebrew question-only document is synchronized with question corrections while preserving answer blanks. Older Markdown-only material remains Markdown rather than being silently converted.

Enter a correction reason, acknowledge the published-packet warning and choose **Save Corrections**. A final confirmation is required. There is no autosave. Saving updates the shared material, so existing online packets using that language show corrections when reopened or refreshed; printed/downloaded copies do not change.

## Preserved Structure

This is a correction editor, not a rechunking or import tool. Chunk IDs/codes, program, packet membership/order, workbook/section metadata, Q&A/source relationships, images, inline links, colors, footnote IDs/references, list markers, indents, tabs and other document metadata remain unchanged. Paragraph counts and protected metadata are preserved server-side. Selection formatting may split/merge ordinary text runs, while existing links, colors and reference markers remain protected. Text edits retain formatting unless explicitly changed with the toolbar.

Revision history records the Global Admin, timestamp, reason and before/after text. **Review Previous Version** loads an earlier state for preview only; restoration requires another confirmed save and creates a new revision. History starts when corrections are first saved through this editor.

Concurrent edits are rejected instead of overwriting another admin's changes. Copy any unsaved correction you need to retain, use **Reload**, then reapply it to the current version. Re-running older manual translation import SQL can overwrite later corrections; use this editor for corrections instead of re-running original import scripts.

## Verification

- `node scripts/test_official_material_editor.cjs`: isolated PostgreSQL permissions, real English/Hebrew documents, immutable structure, footnotes/assets, question-only synchronization, history/restoration, stale saves and unaffected linked tables.
- `node scripts/test_official_preview_model.cjs`: lossless round trips for all current Notes/Q&A, selection formatting and immutable run/paragraph metadata.
- `node scripts/test_official_material_editor_browser.cjs`: offline actual React editor and document renderer at desktop/phone widths, approval gates, revision review, RTL, assets and layout.
- Existing content-import and rich-content regression tests remain applicable.

These tests never write to the live Supabase project.
