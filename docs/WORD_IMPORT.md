# Word Import (Phase 1)

Global Admin → Official Content Library → **Import Word Documents**.

1. Choose the active learning program and Packet Title. Packet Code is optional: leave it blank for an automatic unused suggestion, or enter your own (for example HC3).
2. Upload English Notes and optional official Q&A as DOCX (up to 2 MB each).
3. Extract. Review the original paragraphs, footnotes, diagrams and tables.
4. Adjust section names, chunk titles, paragraph boundaries and the last question paragraph. Split a chunk at a paragraph number if needed. Select Q&A links explicitly. Shiur/week is optional and is never guessed.
5. Open Import Review. Save the private JSON draft, check for conflicts, inspect all material, then approve separately when satisfied.

No AI provider or AI key is required for basic extraction. It proposes section-sized chunks and numbered questions. Optional AI-assisted topic chunking and Q&A links are available after extraction; see WORD_IMPORT_AI.md for private-key setup, the AI usage migration and limits. Neither workflow rewrites official source text. Source numbers are retained as tags for later source-sheet matching; PDF source-sheet extraction is not included in this step.

Automatic Packet Codes are derived from the title (Hafrashas Challah Part 3 becomes HC3). Existing library prefixes and saved drafts' initial chunk prefixes are checked across programs. If taken, the suggestion tries a suffix. This is not a reservation; unsaved browser sessions are not visible to others, and the final import conflict check remains authoritative. Manually entered codes remain unchanged.

## Deployment

- Apply supabase/migrations/202611230002_word_import_sources.sql after the existing content-library-import migration.
- Deploy the repository to Vercel. The Python function is api/word-import.py; requirements.txt installs Pillow and defusedxml.
- Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in the Vercel runtime environment (or server-only SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY). Do not add a service-role key.
- API routes are excluded from the SPA rewrite. Extraction makes no changes to existing official chunks, translations, Beis Midrash, packets or quizzes.
- The function authenticates the caller with Supabase Auth, verifies Global Admin role, validates the active program and derives private source paths from that verified user.

## Local Development

Expo alone does not run Python API routes. With Python 3 installed, run these PowerShell commands:

    py -3 -m pip install -r requirements.txt
    npm.cmd run web -- --port 8083

In another PowerShell window:

    npm.cmd run word-import:dev

Open http://localhost:8084/global-admin. This local same-origin server forwards page requests to Expo on 8083 and handles Word extraction on 8084. Change ports with:

    npm.cmd run word-import:dev -- --port 8086 --expo-port 8081

Refresh manually after code changes; the small proxy does not forward Expo's development WebSocket. WORD_IMPORT_PYTHON can select an existing Python executable. Install requirements.txt into that runtime. End the local helper with Ctrl+C.

## Fidelity and Privacy

- Body text, bold/italic/underline, list markers, tabs, paragraph direction, footnotes and supported raster diagrams use the existing OOXML reader.
- Tables are reviewed as structured text/cells and then captured as self-contained PNGs, including their original embedded graphics, for compatibility with current web and native viewers. Their text remains in the chunk's text fallback too. Cell borders, widths and typography are normalized; compare with Word during review.
- Word pagination, headers/footers and exact font metrics are not reproduced. Original Word files remain private for comparison.
- Outer Q&A list markers are numbered continuously in source order, even if Word restarts a list. Original markers remain in paragraph provenance; original extraction and numbered subparts are unchanged. This applies to newly generated review packages, not previously saved drafts.
- Unsupported drawings, equations, text boxes, list numbering, tracked changes or nested content block progression rather than silently dropping content. Some formatting needs manual comparison; extraction is not a substitute for review.
- Original DOCX uploads are immutable and Global Admin-only. They remain in official-import-sources even if an upload fails later, a package is never saved, or a draft is discarded. Manual storage cleanup by an authorized operator may be needed; no automatic source deletion is implemented.
- Boundaries and links are unsaved until a JSON review draft is saved. Closing/reloading the Word editor loses those unsaved edits; the private originals remain stored.
- Reusing an existing chunk prefix creates conflicts at review, never an overwrite.

## Checks

    py -3 scripts/test_word_import.py
    node scripts/test_word_import.cjs
    npx.cmd tsc --noEmit

The real-document regression and browser test use the local Part 2 reference DOCX files, and write only to tmp. After a web export to tmp/content-import-web, run node scripts/test_word_import_browser.cjs. It tests desktop/mobile with synthetic accounts and isolated PostgreSQL, never the live project.
