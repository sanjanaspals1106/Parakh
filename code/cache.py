"""cache.py - save every Patram answer and resume after a stop.

One line per Patram call is appended to outputs/answers.jsonl. A call is identified by
(doc_id, step). On restart, calls already in the file are skipped, so a stopped Kaggle
session continues where it left off.
"""
import json
import os
import re


def load_done(path):
    """Return {(doc_id, step): row} for every complete line already saved.

    A half-written last line (session killed mid-write) is ignored, so that call is simply redone.
    """
    done = {}
    if not os.path.exists(path):
        return done
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            done[(row["doc_id"], row["step"])] = row
    return done


def save(path, row):
    """Append one row and flush it to disk immediately."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


_FENCE_START = re.compile(r"^\s*```[a-zA-Z]*\s*")
_FENCE_END = re.compile(r"\s*```\s*$")


def strip_fences(text):
    """Patram often wraps JSON in ```json ... ``` fences. Remove them."""
    text = (text or "").strip()
    text = _FENCE_START.sub("", text)
    return _FENCE_END.sub("", text).strip()


def parse_json(text, fields=None):
    """Parse a JSON answer into a dict. Never raises, never 'repairs' values by hand.

    Order of attempts: the whole text, then the outermost {...}, then (if the answer was cut off
    by max_new_tokens) a key-by-key read of whatever complete "key": "value" pairs exist.
    Returns {} if nothing usable is found, which the caller counts as an empty answer.
    """
    text = strip_fences(text)
    for candidate in (text, _outer_braces(text)):
        if not candidate:
            continue
        try:
            obj = json.loads(candidate)
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
    return _salvage(text, fields)


def _outer_braces(text):
    m = re.search(r"\{.*\}", text, re.S)
    return m.group(0) if m else ""


_PAIR = re.compile(r'"([^"\\]+)"\s*:\s*(null|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)', re.S)


def _salvage(text, fields=None):
    out = {}
    for key, raw in _PAIR.findall(text):
        if fields and key not in fields:
            continue
        try:
            out[key] = json.loads(raw)
        except json.JSONDecodeError:
            continue
    return out


def as_text(value):
    """JSON values may come back as numbers or lists; make them plain strings (None stays None)."""
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        return " ".join(str(v) for v in value)
    if isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def parse_value(text):
    """Parse a cropped re-read, which should be a bare value (not JSON).

    Strips code fences, quotes and a leading 'field:' label, and keeps the first non-empty line.
    """
    text = strip_fences(text)
    for line in text.splitlines():
        line = line.strip().strip('"').strip("'").strip()
        if line:
            return line
    return ""


def closest_number(text, value):
    """From a transcribed line, return the number closest to `value` (so a misread shows as a different number).

    Returns the text unchanged if it holds no number (e.g. UNCLEAR).
    """
    from rapidfuzz import fuzz
    t = re.sub(r"(?<=\d),(?=\d{3}\b)", "", text or "")
    nums = [n.replace(",", ".") for n in re.findall(r"\d+[.,]\d+|\d+", t)]
    if not nums:
        return (text or "").strip()
    want = re.sub(r"[^0-9]", "", str(value))
    return max(nums, key=lambda n: fuzz.ratio(re.sub(r"[^0-9]", "", n), want))
