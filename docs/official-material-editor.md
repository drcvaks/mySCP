# Official Material Corrections

## Enable

1. Apply `supabase/migrations/202612130001_official_material_editor.sql` in the Supabase SQL Editor (after the existing language and rich-content migrations).
2. Deploy the app update.
3. Sign in as a Global Admin and open **Global Admin > Official Material Corrections > Edit Notes & Q&A**.

The migration creates a private revision table and a Global Admin-only RPC. It does not change existing material, packets, links, assets, account matches or role assignments.

## Correct Material

Select the learning program, packet, material type and language. Choose a chunk, then a paragraph or source note and the text passage to correct. Bold, italic and underline apply to that passage. Paragraph direction and alignment are separate controls. The preview uses the same structured-document renderer as published packets.

English and Hebrew are edited separately. Missing Hebrew is never replaced with English. The Hebrew question-only document is synchronized with question corrections while preserving answer blanks. Older Markdown-only material remains Markdown rather than being silently converted.

Enter a correction reason, acknowledge the published-packet warning and choose **Save Corrections**. A final confirmation is required. There is no autosave. Saving updates the shared material, so existing online packets using that language show corrections when reopened or refreshed; printed/downloaded copies do not change.

## Preserved Structure

This is a correction editor, not a rechunking or import tool. Chunk IDs/codes, program, packet membership/order, workbook/section metadata, Q&A/source relationships, images, inline links, colors, footnote IDs/references, list markers, indents, tabs and other document metadata remain unchanged. Text-run and paragraph counts are preserved server-side. Text edits retain formatting unless explicitly changed with the toolbar.

Revision history records the Global Admin, timestamp, reason and before/after text. **Review Previous Version** loads an earlier state for preview only; restoration requires another confirmed save and creates a new revision. History starts when corrections are first saved through this editor.

Concurrent edits are rejected instead of overwriting another admin's changes. Copy any unsaved correction you need to retain, use **Reload**, then reapply it to the current version. Re-running older manual translation import SQL can overwrite later corrections; use this editor for corrections instead of re-running original import scripts.

## Verification

- `node scripts/test_official_material_editor.cjs`: isolated PostgreSQL permissions, real English/Hebrew documents, immutable structure, footnotes/assets, question-only synchronization, history/restoration, stale saves and unaffected linked tables.
- `node scripts/test_official_material_editor_browser.cjs`: offline actual React editor and document renderer at desktop/phone widths, approval gates, revision review, RTL, assets and layout.
- Existing content-import and rich-content regression tests remain applicable.

These tests never write to the live Supabase project.
