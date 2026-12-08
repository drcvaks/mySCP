import copy
import json
import os
import sys
import unittest
from io import BytesIO
from urllib.error import HTTPError
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from word_import.ai import suggest, validate_proposal, source_data, gemini_request, MODEL, PROMPT_VERSION, OUTPUT_LIMIT
from word_import.service import AccessError
from word_import.extractor import WordError
from test_word_import import docx, P


class AiTests(unittest.TestCase):
    def setUp(self):
        os.environ["SUPABASE_URL"] = "https://synthetic.invalid"
        os.environ["SUPABASE_PUBLISHABLE_KEY"] = "synthetic-publishable"
        os.environ["GEMINI_API_KEY"] = "synthetic-test-key-not-a-secret"
        self.uid = "00000000-0000-4000-8000-000000000010"
        self.payload = dict(batch_id="00000000-0000-4000-8000-000000000099", program_id="winter-5787",
                            workbook_title="Sample", code_prefix="ZZ1", notes_name="notes.docx", qa_name=None,
                            request_id="00000000-0000-4000-8000-000000000098")
        self.proposal = {"notes": [{"section": "A", "start": 1, "end": 1, "title": "Exact topic",
                                   "summary": "A short descriptive summary.", "question_numbers": []}],
                         "qa": [], "warnings": []}
        self.role, self.provider_calls, self.failures, self.reserves = "global_admin", 0, 0, 0
        self.run = None

    def fetch(self, path, limit, payload=None):
        if path == "/auth/v1/user":
            return json.dumps({"id": self.uid}).encode()
        if "/profiles?" in path:
            return json.dumps([{"role": self.role}]).encode()
        if "/learning_programs?" in path:
            return b'[{"id":"winter-5787"}]'
        if "/storage/v1/object/authenticated/official-import-sources/" in path:
            self.assertEqual(path.split("/official-import-sources/")[1], self.uid + "/" + self.payload["batch_id"] + "/notes.docx")
            return docx(P)
        if path == "/rest/v1/rpc/word_import_ai_usage":
            self.assertEqual(payload["request_id"], self.payload["request_id"])
            action = payload["action"]
            claimed = False
            if action == "reserve":
                self.reserves += 1
                if self.run is None:
                    claimed = True
                    self.run = {"id": payload["request_id"], "source_hash": payload["source_hash"], "status": "reserved",
                                "model": MODEL, "prompt_version": PROMPT_VERSION, "reserved_microusd": 0}
            elif action == "succeed":
                self.run.update(status="succeeded", result=payload["result"],
                                input_tokens=payload.get("input_tokens"), output_tokens=payload.get("output_tokens"))
            else:
                self.failures += 1
                self.run.update(status="failed")
            return json.dumps({"claimed": claimed, "run": self.run}).encode()
        raise AssertionError("Unexpected URL")

    def provider(self, payload, key):
        self.provider_calls += 1
        self.assertEqual(payload["generationConfig"]["maxOutputTokens"], OUTPUT_LIMIT)
        self.assertEqual(payload["generationConfig"]["responseMimeType"], "application/json")
        self.assertFalse(payload["generationConfig"]["responseJsonSchema"]["additionalProperties"])
        self.assertNotIn("tools", payload)
        serialized = json.dumps(payload)
        self.assertNotIn(self.uid, serialized)
        self.assertNotIn("data:image", serialized)
        return {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(self.proposal)}]}}],
                "usageMetadata": {"promptTokenCount": 1234, "candidatesTokenCount": 300, "thoughtsTokenCount": 21}}

    def test_authenticated_analysis_and_cache(self):
        original = copy.deepcopy(self.payload)
        result = suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(result["chunks"][0]["start"], 1)
        self.assertEqual(result["chunks"][0]["title"], "Exact topic")
        self.assertEqual(result["usage"]["input_tokens"], 1234)
        self.assertFalse(result["usage"]["cached"])
        cached = suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertTrue(cached["usage"]["cached"])
        self.assertEqual(self.provider_calls, 1)
        self.assertEqual(original, self.payload)

    def refinement_payload(self):
        from word_import.service import extract_verified
        extraction = extract_verified(self.payload, self.uid, self.fetch)
        return {**self.payload, "action": "refine", "instruction": "Use more specific topic titles.",
                "current_plan": {"chunks": extraction["proposals"], "links": []},
                "history": [{"request": "Keep cases together.", "reply": "Cases will remain with their resolutions."}]}

    def test_refinement_proposal_cache_and_context(self):
        body = self.refinement_payload()
        original = copy.deepcopy(body)
        self.proposal["reply"] = "I made the topic title more specific."
        def provider(payload, key):
            content = json.loads(payload["contents"][0]["parts"][0]["text"])
            self.assertEqual(content["refinement_context"]["request"], body["instruction"])
            self.assertEqual(content["refinement_context"]["current_plan"], body["current_plan"])
            self.assertIn("reply", payload["generationConfig"]["responseJsonSchema"]["required"])
            return self.provider(payload, key)
        result = suggest(body, "Bearer synthetic-token-value123", self.fetch, provider)
        self.assertTrue(result["refinement"])
        self.assertEqual(result["reply"], self.proposal["reply"])
        self.assertTrue(suggest(body, "Bearer synthetic-token-value123", self.fetch, provider)["usage"]["cached"])
        self.assertEqual(self.provider_calls, 1)
        first_hash = result["audit"]["source_hash"]
        self.run = None
        body["instruction"] = "Keep this title and improve its summary."
        changed = suggest(body, "Bearer synthetic-token-value123", self.fetch, provider)
        self.assertNotEqual(first_hash, changed["audit"]["source_hash"])
        body["instruction"] = original["instruction"]
        self.assertEqual(body, original)

    def test_invalid_refinement_before_quota(self):
        good = self.refinement_payload()
        for mutate in [
            lambda b: b.update(instruction=""),
            lambda b: b.update(instruction="x"*2001),
            lambda b: b.update(history=b["history"]*5),
            lambda b: b["current_plan"]["chunks"][0].update(content_document={}),
            lambda b: b["current_plan"]["chunks"][0].update(start=2),
            lambda b: b["current_plan"]["links"].append({"note":"bad","qa":"bad"}),
        ]:
            body = copy.deepcopy(good)
            mutate(body)
            with self.assertRaises(WordError):
                suggest(body, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.reserves, 0)
        self.assertEqual(self.provider_calls, 0)

    def test_refinement_invalid_reply_keeps_source(self):
        body = self.refinement_payload()
        for reply in ["", "x"*1501]:
            self.run = None
            self.proposal["reply"] = reply
            with self.assertRaisesRegex(WordError, "invalid reply"):
                suggest(body, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.failures, 2)

    def test_google_errors_never_fall_back(self):
        for status, error, message in [
            (400, {"error": {"details": [{"reason": "API_KEY_INVALID"}]}}, "Google rejected"),
            (429, {"error": {"status": "RESOURCE_EXHAUSTED"}}, "quota or rate limit"),
            (503, {"error": {"status": "UNAVAILABLE"}}, "temporarily unavailable")]:
            with patch("word_import.ai.urlopen", side_effect=HTTPError(
                    "https://generativelanguage.googleapis.com", status, "Rejected", {}, BytesIO(json.dumps(error).encode()))) as remote:
                with self.assertRaisesRegex(AccessError, message):
                    gemini_request({"contents": []}, "synthetic-private-test-value")
                self.assertEqual(remote.call_count, 1)
                request = remote.call_args.args[0]
                self.assertEqual(request.full_url, "https://generativelanguage.googleapis.com/v1beta/models/"+MODEL+":generateContent")
                self.assertNotIn("synthetic-private-test-value", request.full_url)

    def test_old_provider_ledger_blocks_new_request(self):
        self.run = {"model": "gpt-6.1-terra", "prompt_version": "word-chunks-v1", "reserved_microusd": 200000}
        with self.assertRaisesRegex(AccessError, "Gemini free-tier migration"):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.provider_calls, 0)

    def test_access_configuration_and_in_progress(self):
        self.role = "participant"
        with self.assertRaises(AccessError):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.reserves, 0)
        self.role = "global_admin"
        with patch.dict(os.environ, {"GEMINI_API_KEY": "", "OPENAI_API_KEY": "never-fall-back-to-this"}):
            with self.assertRaisesRegex(AccessError, "not connected"):
                suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.reserves, 0)
        self.run = {"status": "reserved", "model": MODEL, "prompt_version": PROMPT_VERSION, "reserved_microusd": 0}
        with self.assertRaisesRegex(AccessError, "already running"):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.provider_calls, 0)

    def test_invalid_or_incomplete_ai_does_not_apply(self):
        self.proposal["notes"][0]["end"] = 9
        with self.assertRaisesRegex(WordError, "rejected"):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.failures, 1)
        self.assertEqual(self.run["status"], "failed")
        with self.assertRaisesRegex(AccessError, "previous AI analysis failed"):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.provider_calls, 1)
        self.run = None
        with self.assertRaisesRegex(WordError, "incomplete"):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, lambda *_: {
                "candidates": [{"finishReason": "MAX_TOKENS", "content": {"parts": [{"text": "{}"}]}}]})

    def test_input_limit_before_spending(self):
        from word_import.service import extract_verified
        extraction = extract_verified(self.payload, self.uid, self.fetch)
        extraction["documents"][0]["units"][0]["blocks"][0]["spans"][0]["text"] = "x" * 160000
        with patch("word_import.ai.extract_verified", return_value=extraction):
            with self.assertRaisesRegex(WordError, "too large"):
                suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, self.provider)
        self.assertEqual(self.reserves, 0)

    def test_quota_and_refusal_do_not_apply(self):
        def denied(path, limit, payload=None):
            if path == "/rest/v1/rpc/word_import_ai_usage":
                raise AccessError("Shared daily AI limit reached.", 429)
            return self.fetch(path, limit, payload)
        with self.assertRaisesRegex(AccessError, "daily AI limit"):
            suggest(self.payload, "Bearer synthetic-token-value123", denied, self.provider)
        self.assertEqual(self.provider_calls, 0)
        with self.assertRaisesRegex(WordError, "declined"):
            suggest(self.payload, "Bearer synthetic-token-value123", self.fetch, lambda *_: {
                "promptFeedback": {"blockReason": "SAFETY"}})
        self.assertEqual(self.failures, 1)

    def test_real_part2_proposal_and_content_integrity(self):
        file = Path("tmp/word-extraction.json")
        if not file.exists():
            self.skipTest("Run test_word_import.py to generate local reference extraction")
        data = json.loads(file.read_text("utf-8"))
        original = copy.deepcopy(data)
        notes, qa = [], []
        for p in data["proposals"]:
            if p["kind"] == "notes":
                mid = (p["start"] + p["end"]) // 2
                for start, end in [(p["start"], mid), (mid+1, p["end"])]:
                    notes.append({"section": p["section"], "start": start, "end": end, "title": "Topic",
                                  "summary": "Human review is still required.", "question_numbers": [1]})
            else:
                qa.append({"number": len(qa)+1, "title": "Question topic", "summary": "Answer summary."})
        proposal = {"notes": notes, "qa": qa, "warnings": []}
        result = validate_proposal(data, proposal)
        self.assertEqual(len(result["chunks"]), 23)
        self.assertEqual(data, original)
        wire = json.dumps(source_data(data))
        self.assertNotIn("data:image", wire)
        self.assertNotIn("private/notes.docx", wire)
        for mutate in [
            lambda p: p["notes"][0].update(start=2),
            lambda p: p["notes"][1].update(start=1),
            lambda p: p["notes"][0].update(end=999),
            lambda p: p["notes"][0].update(section="Unknown"),
            lambda p: p["notes"][0].update(content="Rewritten source text"),
            lambda p: p["notes"][0].update(question_numbers=[999]),
            lambda p: p["qa"].pop(),
            lambda p: p["qa"][1].update(number=1),
        ]:
            invalid = copy.deepcopy(proposal)
            mutate(invalid)
            with self.assertRaises(WordError):
                validate_proposal(data, invalid)
        Path("tmp/word-ai-suggestion.json").write_text(json.dumps({**result,
            "audit": {"id": self.payload["request_id"], "source_hash": "1"*64, "model": MODEL, "prompt_version": PROMPT_VERSION},
            "usage": {"input_tokens": 24000, "output_tokens": 4500, "reserved_usd": 0, "provider": "gemini", "cached": False}}), encoding="utf-8")


if __name__ == "__main__":
    unittest.main()
