"""Authenticate with the caller's JWT; no privileged Supabase key is used."""
import json
import os
import re
from urllib.request import Request, urlopen
from urllib.parse import urlencode
from urllib.error import HTTPError, URLError
from .extractor import extract_pair, WordError, MAX_FILE


class AccessError(Exception):
    def __init__(self, message, status=403):
        super().__init__(message)
        self.status = status


def suggest_packet_code(title, batch_id, fetch):
    words = re.findall(r"[A-Za-z]+|\d+", title)
    base = "".join(word if word.isdigit() else word[0].upper()
                   for word in words if word.lower() not in ("the", "of", "for", "and", "part"))
    base = base[:10]
    if len(base) < 2:
        base = "PKT" + base
    candidates = [base, base + "_2", base + "_3", base + "_" + batch_id.replace("-", "")[-6:].upper()]
    for code in candidates:
        # Prefix ranges treat underscores literally, unlike SQL LIKE wildcards.
        library = "/rest/v1/content_chunks?" + urlencode([
            ("select", "chunk_code"), ("chunk_code", "gte." + code + "-"),
            ("chunk_code", "lt." + code + "."), ("limit", "1")])
        if json.loads(fetch(library, 16384)):
            continue
        drafts = "/rest/v1/content_import_batches?" + urlencode([
            ("select", "id"), ("status", "eq.draft"),
            ("package->chunks->0->>chunk_code", "gte." + code + "-"),
            ("package->chunks->0->>chunk_code", "lt." + code + "."), ("limit", "1")])
        if not json.loads(fetch(drafts, 16384)):
            return code
    raise WordError("Could not suggest an unused packet code. Enter a different Packet Code.")


def authorize(authorization, fetch=None):
    if not authorization or not re.fullmatch(r"Bearer [A-Za-z0-9_.-]{20,8192}", authorization):
        raise AccessError("Sign in as a Global Admin.", 401)
    base = os.getenv("SUPABASE_URL") or os.getenv("EXPO_PUBLIC_SUPABASE_URL", "")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "")
    if not base.startswith("https://") or not key:
        raise AccessError("Word import server is not configured.", 503)

    def remote(path, limit, payload=None):
        try:
            headers = {"Authorization": authorization, "apikey": key}
            if payload is not None:
                headers["Content-Type"] = "application/json"
            with urlopen(Request(base.rstrip("/") + path, headers=headers,
                         data=json.dumps(payload).encode() if payload is not None else None), timeout=12) as response:
                value = response.read(limit + 1)
                if len(value) > limit:
                    raise WordError("The source file exceeds the import limit.")
                return value
        except HTTPError as exc:
            if exc.code in (401, 403):
                raise AccessError("Your session cannot access Word import. Sign in again.", 403) from exc
            if "/rpc/word_import_ai_usage" in path:
                try:
                    message = json.loads(exc.read(4096)).get("message", "")
                    if message.startswith(("Shared daily AI limit", "Your daily AI limit", "Please wait one minute")):
                        raise AccessError(message, 429) from exc
                except (ValueError, AttributeError):
                    pass
                raise AccessError("AI usage check failed. Apply the Word AI migration and check daily limits.", 503) from exc
            raise AccessError("Could not read the private source. Check the upload and storage migration.", 502) from exc
        except (URLError, TimeoutError) as exc:
            raise AccessError("Word import could not reach Supabase. Retry shortly.", 502) from exc
    fetch = fetch or remote
    user = json.loads(fetch("/auth/v1/user", 16384))
    uid = user.get("id", "")
    if not re.fullmatch(r"[a-f0-9-]{36}", uid):
        raise AccessError("Invalid session.", 401)
    profile = json.loads(fetch("/rest/v1/profiles?select=role&id=eq." + uid, 16384))
    if len(profile) != 1 or profile[0].get("role") != "global_admin":
        raise AccessError("Only Global Admins can extract official documents.")
    return uid, fetch


def process(body, authorization, fetch=None):
    uid, fetch = authorize(authorization, fetch)
    return extract_verified(body, uid, fetch)


def extract_verified(body, uid, fetch):
    if not isinstance(body, dict):
        raise WordError("Invalid request.")
    body = dict(body)
    prefix = body.get("code_prefix", "")
    if not isinstance(prefix, str):
        raise WordError("Invalid Packet Code.")
    body["code_prefix"] = prefix.strip()
    for field, pattern in [("batch_id", r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}"),
                           ("program_id", r"[a-z0-9-]{1,64}")]:
        if not isinstance(body.get(field), str) or not re.fullmatch(pattern, body[field]):
            raise WordError("Invalid " + field.replace("_", " ") + ".")
    if not isinstance(body.get("workbook_title"), str) or not 1 <= len(body["workbook_title"].strip()) <= 200:
        raise WordError("Enter a Packet Title, up to 200 characters.")
    if body["code_prefix"] and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_]{1,15}", body["code_prefix"]):
        raise WordError("Packet Code must be 2-16 letters, numbers or underscores, starting with a letter or number.")
    for name in ("notes_name", "qa_name"):
        value = body.get(name)
        if value is None and name == "qa_name":
            continue
        if not isinstance(value, str) or not value.lower().endswith(".docx") or len(value) > 200 or "/" in value or "\\" in value:
            raise WordError("Choose a .docx file.")
    programs = json.loads(fetch("/rest/v1/learning_programs?select=id&id=eq." + body["program_id"] + "&archived=eq.false", 16384))
    if len(programs) != 1:
        raise WordError("Choose an active learning program.")
    if not body["code_prefix"]:
        body["code_prefix"] = suggest_packet_code(body["workbook_title"], body["batch_id"], fetch)
    path = uid + "/" + body["batch_id"] + "/"
    metadata = {**body, "notes_path": path + "notes.docx", "qa_path": path + "qa.docx"}
    notes = fetch("/storage/v1/object/authenticated/official-import-sources/" + metadata["notes_path"], MAX_FILE)
    qa = fetch("/storage/v1/object/authenticated/official-import-sources/" + metadata["qa_path"], MAX_FILE) if body.get("qa_name") else None
    result = extract_pair(notes, qa, metadata)
    if len(json.dumps(result, ensure_ascii=False).encode()) > 3500000:
        raise WordError("Extracted material is too large for one request. Split the Word files.")
    return result
