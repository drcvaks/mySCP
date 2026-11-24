import json
import os
import sys
import unittest
import zipfile
from io import BytesIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from word_import.extractor import extract_document, extract_pair, validate_docx, WordError
from word_import.service import process, AccessError, suggest_packet_code
from urllib.parse import urlparse, parse_qs

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def docx(body, extras=None):
    output = BytesIO()
    parts = {"word/document.xml": '<w:document xmlns:w="' + W + '"><w:body>' + body + '</w:body></w:document>',
             "word/styles.xml": '<w:styles xmlns:w="' + W + '"/>',
             "word/_rels/document.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'}
    parts.update(extras or {})
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as z:
        for name, value in parts.items():
            z.writestr(name, value)
    return output.getvalue()


P = '<w:p><w:r><w:t>Exact source text (51).</w:t></w:r></w:p>'


class WordTests(unittest.TestCase):
    def test_suggested_packet_codes(self):
        calls = []
        def fetch(path, limit):
            calls.append(path)
            query = parse_qs(urlparse(path).query)
            field = "chunk_code" if "/content_chunks?" in path else "package->chunks->0->>chunk_code"
            start, end = query[field]
            code = start.removeprefix("gte.").removesuffix("-")
            self.assertEqual(end, "lt." + code + ".")
            occupied = code == "HC3" or code == "HC3_2" and "/content_import_batches?" in path
            return b'[{"id":"occupied"}]' if occupied else b'[]'
        code = suggest_packet_code("Hafrashas Challah Part 3", "00000000-0000-4000-8000-000000000099", fetch)
        self.assertEqual(code, "HC3_3")
        self.assertTrue(any("/content_import_batches?" in c for c in calls))
        for title in ("The", "123", "A" * 200, "\u05d7\u05dc\u05d4"):
            code = suggest_packet_code(title, "00000000-0000-4000-8000-000000000099", lambda *_: b"[]")
            self.assertRegex(code, r"^[A-Za-z0-9][A-Za-z0-9_]{1,15}$")
        with self.assertRaises(WordError):
            suggest_packet_code("Sample Packet", "00000000-0000-4000-8000-000000000099", lambda *_: b'[{}]')

    def test_exact_text_and_format(self):
        raw = docx('<w:p><w:r><w:rPr><w:b/><w:i/><w:u/></w:rPr><w:t>Original</w:t><w:tab/><w:t>source</w:t></w:r></w:p>')
        result = extract_document(raw, "notes.docx", "notes", "private/notes.docx")
        block = result["units"][0]["blocks"][0]
        self.assertEqual(block["text"], "Original\tsource")
        self.assertTrue(all(block["spans"][0][key] for key in ("bold", "italic", "underline")))

    def test_rejects_unsafe_packages(self):
        for raw in [b"no zip", b"x" * (2097152 + 1), docx(P, {"../evil.xml": "<x/>"}),
                    docx(P, {"word/vbaProject.bin": "macro"}),
                    docx(P, {"evil.xml": '<!DOCTYPE x [<!ENTITY e "unsafe">]><x>&e;</x>'}),
                    docx('<w:ins>' + P + '</w:ins>')]:
            with self.assertRaises(WordError):
                validate_docx(raw)
        with self.assertRaises(WordError):
            extract_document(docx(""), "empty.docx", "notes", "private")

    def test_unsupported_content_blocks_review(self):
        raw = docx('<w:sdt>' + P + '</w:sdt>' + P)
        self.assertTrue(extract_document(raw, "n.docx", "notes", "private")["blockers"])

    def test_authorization_and_private_paths(self):
        os.environ["SUPABASE_URL"] = "https://synthetic.invalid"
        os.environ["SUPABASE_PUBLISHABLE_KEY"] = "synthetic-publishable"
        uid = "00000000-0000-4000-8000-000000000010"
        calls = []
        role = "participant"
        def fetch(path, limit):
            calls.append(path)
            if path == "/auth/v1/user":
                return json.dumps({"id": uid}).encode()
            if "/profiles?" in path:
                return json.dumps([{"role": role}]).encode()
            if "/learning_programs?" in path:
                return b'[{"id":"winter-5787"}]'
            if "/content_chunks?" in path or "/content_import_batches?" in path:
                return b"[]"
            if path == "/storage/v1/object/authenticated/official-import-sources/" + uid + "/" + payload["batch_id"] + "/notes.docx":
                return docx(P)
            raise AssertionError("Unexpected remote request " + path)
        payload = dict(batch_id="00000000-0000-4000-8000-000000000099", program_id="winter-5787",
                       workbook_title="Sample", code_prefix="ZZ1", notes_name="notes.docx", qa_name=None,
                       role="global_admin", notes_path="https://attacker.invalid")
        with self.assertRaises(AccessError):
            process(payload, None, fetch)
        with self.assertRaises(AccessError):
            process(payload, "Bearer synthetic-token-value123", fetch)
        self.assertFalse(any("/storage/" in c for c in calls))
        role = "global_admin"
        result = process(payload, "Bearer synthetic-token-value123", fetch)
        self.assertEqual(result["documents"][0]["source_path"], uid + "/" + payload["batch_id"] + "/notes.docx")
        self.assertEqual(result["proposals"][0]["shiur"], None)
        payload["code_prefix"] = " "
        payload["workbook_title"] = "Hafrashas Challah Part 3"
        result = process(payload, "Bearer synthetic-token-value123", fetch)
        self.assertEqual(result["code_prefix"], "HC3")
        self.assertTrue(result["proposals"][0]["code"].startswith("HC3-"))
        payload["program_id"] = "winter-5787&select=*"
        with self.assertRaises(WordError):
            process(payload, "Bearer synthetic-token-value123", fetch)

    def test_real_challah_part2(self):
        folder = Path("Content/Hafrashas Challah Part 2/Hafrashas Challah Part 2")
        if not folder.exists():
            self.skipTest("Local reference DOCX files not present")
        n, q = next(folder.glob("Notes*.docx")), next(folder.glob("Q&A*.docx"))
        result = extract_pair(n.read_bytes(), q.read_bytes(), dict(notes_name=n.name, qa_name=q.name,
            notes_path="private/notes.docx", qa_path="private/qa.docx", program_id="winter-5787",
            workbook_title="Word Import Test", code_prefix="WORDTEST"))
        notes, qa = result["documents"]
        self.assertEqual(len(notes["footnotes"]), 29)
        self.assertEqual(len([p for p in result["proposals"] if p["kind"] == "qa"]), 13)
        self.assertEqual(len([p for p in result["proposals"] if p["kind"] == "notes"]), 5)
        self.assertEqual([d["blockers"] for d in result["documents"]], [[], []])
        blocks = [b for u in notes["units"] for b in u["blocks"]]
        self.assertEqual(sum(b["kind"] == "table" for b in blocks), 3)
        self.assertEqual(sum(b["kind"] == "image" for b in blocks), 3)
        text = " ".join(u["text"] for u in notes["units"])
        self.assertIn("cloth", text.lower())
        Path("tmp/word-extraction.json").write_text(json.dumps(result), encoding="utf-8")


if __name__ == "__main__":
    unittest.main()
