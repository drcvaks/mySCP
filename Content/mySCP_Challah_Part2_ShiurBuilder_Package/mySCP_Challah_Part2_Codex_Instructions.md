# Codex Handoff — Hafrashas Challah Part 2 / Shiur Builder

## Objective
Load **official Challah Part 2 Notes sections H–L** plus **13 official Q&A items** into the existing mySCP Shiur Builder using the Part 1 structure. Provide **a reusable admin Content Import feature** for later Notes/Q&A uploads so Codex is not required for every zman.

## Files supplied
- `mySCP_Challah_Part2_ShiurBuilder_Import_DRAFT.json`: complete exact DOCX paragraph text, Q&A question and answer, reviewed section/chunk boundaries, suggested reciprocal links, tables, source hashes, pace mapping.
- `mySCP_Challah_Part2_Chunk_Map.csv`: human-reviewable chunk metadata.
- `mySCP_Challah_Part2_Links.csv`: suggested links, primary/supporting.
- `mySCP_Challah_Part2_Editorial_Review.md`: editor checklist.
- Original `Notes for Hafrashas Challah - Part 2.docx` and `Q&A's for Hafrashas Challah - Part 2.docx` are needed to preserve source images and perform text fidelity checks.

## First: inspect existing code and DB before changing anything
1. Read actual Supabase migrations and definitions for `content_chunks`, `content_chunk_links`, `review_packets`, `review_packet_items`, source file entities, auth roles, RLS, and import/admin functions.
2. Read Part 1 pipeline and how codes like `HC1-A1`, `HC1-Q1` are stored and connected to Shiur Builder, Q&A suggestions, Notes reader, and Review Packet drafts.
3. Adapt the supplied JSON to the **real existing tables and constraints**. Do NOT assume example columns exist. Avoid duplicate records and maintain stable `chunk_code` unique semantics within the proper source/zman.
4. Compare any existing H/I entries, if Part 1 already includes some, to avoid duplicate Notes. **Part 2 is the authoritative supplied source for H–L; do not silently overwrite existing published text or renumber identifiers**. If overlapping H/I appear, prepare an explicit reconciliation report for review before import.

## Import behavior
- Treat every `HC2-...` chunk code as a proposed **Part 2 code**, not a verified existing DB ID. Do not invent UUIDs or source IDs.
- Preserve `content_text`, including Hebrew, punctuation and paragraphs. Do not rewrite halachic wording or change conclusions.
- For QA chunks, `question_text` and `answer_text` are distinct; show as an official Q&A (NOT as a generated quiz question).
- Store `paragraph_range` for provenance; it denotes **1-based python-docx paragraph numbers**, not printed pages. Store input DOCX file hash for version tracking.
- Preserve images/diagrams from original DOCX: grain-pairing chart on page 3, illustrated cloth wrapping, freezer images, and other visuals. Important: the grain matrix has checkmarks/X as visual shapes; JSON-extracted cells alone are INCOMPLETE. Render or attach the original visual or reconstruct with reviewer-confirmed values.
- Honor official pace mapping: H–I Shiur 5, J–K Shiur 6, L Shiur 7. Part 2 concludes mid-Section L; later notes continue it.
- Link exact Notes to Q&A with primary or supporting badges as suggested; always resolve link endpoints by matching stored chunk codes to real database records. Surface unresolved or duplicate references before commit.
- `content_chunk_links` may require a directional link in one or both directions; match existing Part 1 behavior rather than blindly writing duplicate reciprocal edges.
- All new import content is **draft** in a secured staging area until editor approval. Do not affect current published Part 1, user's packets, or existing questions.
- On approval, upsert idempotently by stable source/version/chunk code; show how many new / unchanged / changed / removed; do not delete prior content without explicit review.
- Test Hebrew and RTL, source excerpts, QA suggestions, draft packet creation, publication to chaburah, and re-import of same JSON.

## Phase 2: no-Codex future uploads (recommended)
Implement **Admin → Content Library → Import Notes & Q&A**. Authorized `global_admin` and optionally explicitly delegated `content_editor` can:
1. Select zman, topic, part, language and source document version.
2. Upload paired `.docx` Notes and `.docx` Q&A or a pre-reviewed JSON package. Files go to a **private Supabase storage bucket** with RLS; no public URL. Set upload limits, malware scanning where available and limit parse size.
3. Server-side extract paragraphs, headings, numbered Q&A, embedded tables and media; preserve the original files and hashes. For chunk suggestions, split on conceptual boundaries, not page length. This will require a parsing service (Node/Python server/Edge or worker) — do not claim the React Native client or Supabase SQL alone can reliably parse complex DOCX.
4. Suggest meaningful chunks, Q&A links, shiur assignment by explicit pace sheet and direct sources. An AI classifier is optional; suggestions must be labeled *unverified*, with citations to source paragraphs. If pace information is absent, leave shiur number blank, never guess.
5. Present review screen with side-by-side source and chunk preview, editable titles/ranges, images, question/answer boundaries, primary/supporting links, warnings for overlapping chunk codes, incomplete text and missing Q&A matches.
6. Offer preview, save draft, approve/publish, rollback to previous approved version, and audit trail of who approved and what changed. Disable ordinary users and participants from access to staging/import artifacts and related storage.
7. Make imports repeatable and idempotent; validate JSON against a versioned schema, check all referenced chunk codes, and use a transaction or atomic workflow to avoid partial publication. Lock published version from unintended replacement and keep history.
8. Provide clear manual testing with a non-admin, Rabbi and content editor; demonstrate that non-admin cannot read unpublished materials or raw upload storage, even via direct Supabase API calls.

## UI: do not overload the rabbi
- Show `H–L` and 31 concise chunks in existing Rabbi Hub Shiur Builder.
- Selecting a Notes chunk suggests matching **official** Q&A items, not ad-hoc AI answers.
- Rabbi may include/exclude/edit/reorder suggestions and save a **Draft** or **Published** packet.
- Show citation back to source section and chunk; emphasize Q&A is official but link strengths are editorial suggestions.

## Acceptance criteria
- 31 Notes chunks + 13 Q&A entries are present once; 13 Q&A have nonempty official question and answer text.
- Source Hebrew & English read correctly; charts/visuals checked, not missing or blank.
- All curated links resolve to existing rows; no cross-link to Stam Yeinam or other zman.
- H/I=5, J/K=6, L=7; source ends mid L.
- Repeated import leaves data unchanged; staging and storage inaccessible to unauthorized users; current Part 1 unchanged.
- Administrator can upload future source DOCX pair and review proposals without running Codex, after import-tool deployment.

## Codex prompt
> Inspect the current mySCP repository and Supabase schema and compare the earlier Part 1 Shiur Builder import conventions. Use the attached Part 2 JSON, CSVs and original DOCX files to stage and validate sections H–L and 13 Q&A, preserving exact official text, embedded tables/images and Q&A links, with no accidental duplicate H/I. Do not publish until approval. Then propose and implement a secured versioned Admin Content Import workflow for future Notes/Q&A DOCX uploads, including extraction, chunk suggestions, explicit editorial review, versioning, and idempotent publication. Report actual schema mappings, overlap risks and tests. Avoid changing unrelated app functionality.
