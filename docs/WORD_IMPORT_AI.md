# AI-Assisted Word Import

This is an optional Global Admin-only step AFTER Word extraction. It now uses Gemini with a Google Free Tier project. Manual extraction and JSON import still work without an AI key.

## One-Time Setup

1. Create a mySCP project and Gemini API key in Google AI Studio. Verify the project shows Free Tier with NO billing account attached. Do not upgrade or enable billing for this pilot.
2. Store the secret as GEMINI_API_KEY in local .env.local and in Vercel's server environment. Never use an EXPO_PUBLIC_ prefix. Never commit or paste the key into chat. An existing OPENAI_API_KEY is ignored by this importer; it can remain in the file for other uses.
3. Apply supabase/migrations/202611240001_word_import_ai.sql after the Word storage and content-library-import migrations, then apply supabase/migrations/202611240002_word_import_gemini_free.sql. If the first is already installed, apply only the second.
4. Redeploy Vercel. Locally, restart the Word preview helper after changing environment settings or Python files. Expo alone does not serve the Python endpoint.

For local use, keep Expo on 8083, run npm.cmd run word-import:dev, and open http://localhost:8084/global-admin.

No extra Python dependency is required: the server calls Google's generateContent REST API directly over HTTPS with one bounded request and no automatic retries. Keys go in a private request header, never the URL.

## Workflow

- Extract the Notes and optional Q&A normally.
- Choose **Suggest Chunks with AI** and confirm sending the official text to Google, including the free-tier data-use notice.
- Inspect the proposed topic titles, summaries, paragraph ranges, Q&A links and warnings. Existing edits remain unchanged.
- **Apply AI Suggestions** explicitly replaces only boundaries and metadata in this unsaved draft.
- Existing unambiguous Shiur/week assignments are retained. If a new chunk spans conflicting assignments, its week is left blank and flagged for review; the AI never guesses a week.
- **Restore Previous Chunking** restores the pre-Apply snapshot. Edits made after applying are replaced too; confirmation is required.
- Review every chunk, then open the existing Import Review to save/check/approve separately. AI never inserts official content or publishes a packet.

For this pilot, successful results are reused for identical source inputs. New AI Analysis is available after an unsuccessful attempt, but a still-running request is not duplicated. A stale or failed attempt still counts toward the daily attempt limit.

## Refining a Proposal

After extraction, open **Refine AI Suggestions**. Choose **Current draft** or **Latest AI proposal** and give a packet-specific request, such as "Split Section H into more topic-based chunks, keeping each case with its resolution." You can refine a pending proposal without applying it.

Each response is a complete replacement proposal with a short explanation. Compare **Current draft** and **Proposed**, then explicitly Apply if satisfied. Restore returns to the immediately preceding draft, including its week assignments and links; it is a one-level undo, not a permanent revision history.

The conversation is temporary browser-session state and is lost on refresh or leaving the importer. Clearing the conversation leaves the current draft and pending proposal intact. Up to four successful recent turns, the selected plan's metadata and a request of up to 2,000 characters are sent to Google alongside the re-extracted official text. Do not include personal or confidential information in the request or conversation.

Each new refinement uses the SAME three-per-admin/five-shared daily allowance and one-minute cooldown as initial suggestions. **Check Last Request** checks the identical frozen request, even if the text box was subsequently edited. A failed attempt is not automatically repeated with a new ID. Shorten the context if the existing payload cap is reached.

The endpoint accepts only bounded plan metadata, never replacement source text. It validates the baseline and returned proposal against the original sections and Q&A boundaries. It cannot publish, change the official wording, browse links or execute tools. Titles, summaries and suggested links still require human review. This is an organizational assistant, not a halachic-answer chat.

Refinements reuse the existing accounting RPC and audit table; no additional migration is needed beyond the two AI migrations above. The source fingerprint includes the refinement request, bounded history, current plan and refinement revision. Audit records retain the validated proposal and short AI explanation, not the user's conversation or full prompt.

## What AI Receives

The server re-reads the private originals using the verified admin's user JWT, rather than trusting source text supplied by the browser. It sends paragraph-numbered body text, table cell text, footnote text, section boundaries and canonical Q&A numbers.

It does not send account records, contact details, storage paths, API keys or embedded image bytes. Images are represented by paragraph-attached placeholders. Diagram-dependent boundaries still require human review. Confidentiality/permission to send the official material remains the operator's responsibility.

Document contents are explicitly treated as untrusted source material, not instructions. No model tools, browsing, retrieval or arbitrary external URLs are enabled.

## Source Integrity

The model returns only proposed Notes boundaries, titles, summaries, Q&A titles/summaries, suggested links and warnings. It cannot supply replacement body text or images.

The server rejects unknown fields, missing/overlapping paragraphs, cross-section chunks, invalid question IDs and incomplete/refused/malformed model responses. Original Q&A boundaries, official wording, footnotes, source references, diagrams and tables continue through the deterministic extractor and package builder.

AI titles, summaries and proposed links can still be wrong. A valid schema is not a halachic accuracy guarantee. Compare the pilot against Part 2's previously approved chunking before enabling wider use.

## Limits and Accounting

- Fixed pilot model: gemini-3.1-flash-lite, LOW thinking, one candidate, no tools or grounding.
- Prompt version: word-chunks-v2-gemini.
- Maximum outbound JSON request: 120,000 UTF-8 bytes, including prompt/schema. Maximum generated tokens: 8,000.
- New Gemini attempts reserve no money (reserved_microusd=0). At most five new attempts across mySCP and three per admin per UTC day; one minute between new requests per admin.
- The database serializes claims, preventing multiple Vercel instances from bypassing the shared attempt limit.
- Failed, interrupted and uncertain attempts still count. Cached successful results and checks of the same running request do not create a new attempt or model call.
- No OpenAI, alternate-model, paid-tier or paid-provider fallback is implemented. Quota exhaustion, service errors and invalid keys stop analysis.
- These are APPLICATION attempt limits, not Google's free quotas. Google may impose lower or changing limits. The key does not prove billing status: the operator must keep the Google project on Free Tier without a billing account. If billing is later enabled on that project, this same endpoint could be billable; the app cannot override Google's account billing configuration.
- Historical OpenAI audit rows are preserved, but are not reused by Gemini or counted against the new Gemini daily allowance. The original financial allowance is no longer shown or used for new requests.
- Private audit rows record requesting user, original-source batch/hash, model/prompt version, timestamps, status, token counts and validated proposal metadata. They contain no secret key or original body text.
- Provider token usage is returned to the UI; it is not a billing receipt.

Only Global Admins can read the audit table or call the accounting RPC; direct table writes are revoked. The application does not use a Supabase service-role key.

## Privacy

Google's unpaid-service terms allow prompts and responses to be used to improve products and to be reviewed by humans. Do not submit sensitive, confidential or personal information. The operator must have permission to send the official Notes. Account and regional eligibility restrictions also apply. The API key stays server-side; no local program can negate the provider's terms.

- https://ai.google.dev/gemini-api/terms
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite

## Tests

No real provider key is needed for these tests:

    py -3 -B scripts/test_word_import.py
    py -3 -B scripts/test_word_ai.py
    node scripts/test_word_ai.cjs
    npx.cmd tsc --noEmit

After exporting the web bundle to tmp/content-import-web, run:

    node scripts/test_word_import_browser.cjs

Python tests use a fake provider; browser tests intercept the AI endpoint and Supabase using synthetic accounts. They test the workflow and rejection rules, not the actual model's chunk quality. A live pilot requires a valid key and an eligible Free Tier project and should be reviewed against approved reference material.
