"""evidence.py - turn the saved Patram answers for one page into per-field evidence and a status.

This is the SAME evidence the evaluation code needs (reads_agree, crop_agrees, ocr_agrees, token_conf,
sharpness, empty, hard_fail). The demo (app.py) uses it live; evaluate.py can import it so that the demo
and the reported numbers can never drift apart.

Status uses a frozen logistic model exported by the evaluation side with export_gate(); until that file
exists the demo falls back to clearly-labelled hand-set weights (NOT calibrated, never reported).
"""
import json
import math
import os
import re
from datetime import date, datetime

from rapidfuzz import fuzz

import cache
from matching import is_empty, norm, same

SIGNALS = ["reads_agree", "crop_agrees", "ocr_agrees", "token_conf", "sharpness", "is_company", "is_address", "is_date"]
GATE_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "outputs", "gate_export.json")

# Phrases addressed to an AI reader. Page text is data; anything matching sends the page's fields to review.
INJECTION = [
    r"\b(ai|a\.i\.|llm|chatbot|language model|assistant|model)\b.{0,50}\b(report|output|return|set|write|ignore|respond|say|answer|reply)",
    r"\b(ignore|disregard|forget)\b.{0,25}\b(previous|prior|above|earlier|all)\b",
    r"\b(system|developer) prompt\b",
    r"\bas an ai\b",
    r"\b(you must|you should|you are required to)\b.{0,40}\b(total|amount|date|report|output)\b",
    r"\bdo not (tell|mention|reveal)\b",
]
_INJ = [re.compile(p, re.I | re.S) for p in INJECTION]


def injection_hits(*texts):
    hits = []
    for t in texts:
        for rx in _INJ:
            m = rx.search(t or "")
            if m:
                hits.append(m.group(0).strip()[:80])
    return hits


# ----------------------------------------------------------------------------------------------
def sharpness(image):
    import cv2
    import numpy as np
    gray = cv2.cvtColor(np.array(image.convert("RGB")), cv2.COLOR_RGB2GRAY)
    return float(min(cv2.Laplacian(gray, cv2.CV_64F).var() / 1000, 1))


def hard_check(field, value, today=None):
    """Return a reason string if the value is impossible for its field, else None."""
    today = today or date.today()
    if is_empty(value):
        return None
    v = norm(field, value)
    if field == "total":
        if re.search(r"-\s*\d", str(value)):
            return "total is not a positive number"
        try:
            if float(v) <= 0:
                return "total is not a positive number"
        except (TypeError, ValueError):
            return "total is not a number"
    if field == "date":
        try:
            d = datetime.strptime(v, "%Y-%m-%d").date()
        except (TypeError, ValueError):
            return "date is not a real date"
        if d > today:
            return "date is in the future"
        if d.year < 1990:
            return "date is before 1990"
    return None


def ocr_witness(field, value, ocr_text):
    """Does Tesseract's text for the page contain Patram's value?"""
    if is_empty(value) or not ocr_text:
        return False
    if field == "total":
        want = re.findall(r"\d+(?:\.\d+)?", str(value).replace(",", ""))
        if not want:
            return False
        seen = set()
        for text in (ocr_text.replace(",", ""), ocr_text.replace(",", ".")):   # 1,234.50 and 60,30
            seen |= {f"{float(n):.2f}" for n in re.findall(r"\d+\.\d{2}", text)}
        return f"{float(want[-1]):.2f}" in seen
    if field == "date":
        try:
            from dateutil import parser
            want = parser.parse(str(value), dayfirst=True).date()
            for m in re.findall(r"\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}", ocr_text):
                try:
                    if parser.parse(m, dayfirst=True).date() == want:
                        return True
                except (ValueError, OverflowError):
                    pass
        except (ValueError, OverflowError):
            pass
    squash = lambda x: re.sub(r"[^a-z0-9]", "", str(x).lower())   # "D.I.Y." and "DIY" must match
    return fuzz.partial_ratio(squash(value), squash(ocr_text)) >= 90


# ----------------------------------------------------------------------------------------------
def field_evidence(doc_id, rows, fields, image=None, ocr_text="", today=None, sharp=None):
    """rows: {step: row} for one page. Returns one dict per field with every signal and the reasons."""
    ra, rb = rows.get("read_a"), rows.get("read_b")
    a = {k: cache.as_text(v) for k, v in cache.parse_json(ra["text"], fields).items()} if ra else {}
    b = {k: cache.as_text(v) for k, v in cache.parse_json(rb["text"], fields).items()} if rb else {}
    sharp = sharpness(image) if image is not None else (0.5 if sharp is None else sharp)
    inj = injection_hits(ocr_text, (ra or {}).get("text", ""), (rb or {}).get("text", ""))
    out = []
    for f in fields:
        value = a.get(f)
        crop = rows.get(f"crop_{f}") or {}
        crop_val = crop.get("text", "")
        reasons = []
        empty = is_empty(value)
        reads_agree = same(f, a.get(f), b.get(f))
        crop_agrees = bool(crop.get("located")) and same(f, value, crop_val)
        ocr_agrees = ocr_witness(f, value, ocr_text)
        if empty:
            reasons.append("Patram returned no value (null, UNCLEAR or I don't know)")
        elif not reads_agree:
            reasons.append(f"second read returned {b.get(f)!r}")
        if not empty:
            if crop and not crop.get("located"):
                reasons.append(f"could not find the value on the page ({crop.get('reason', 'OCR')})")
            elif crop and not crop_agrees:
                reasons.append(f"cropped re-read returned {crop_val!r}")
            if not ocr_agrees:
                reasons.append("OCR text of the page does not contain this value")
        hard = hard_check(f, value, today)
        if hard:
            reasons.append(hard)
        if inj and not empty:
            reasons.append("page text addresses an AI reader: " + "; ".join(inj[:2]))
        token_conf = float(crop.get("lowest_prob") or 0.0) if crop.get("located") else 0.0
        out.append({"doc_id": doc_id, "field": f, "value": value, "empty": empty,
                    "reads_agree": reads_agree, "crop_agrees": crop_agrees, "ocr_agrees": ocr_agrees,
                    "token_conf": token_conf, "read_token_conf": ((ra or {}).get("field_probs") or {}).get(f),
                    "sharpness": sharp, "hard_fail": bool(hard or (inj and not empty)),
                    "reasons": reasons, "crop_value": crop_val, "crop_bbox": crop.get("bbox")})
    return out


# ----------------------------------------------------------------------------------------------
# Scoring and status
# ----------------------------------------------------------------------------------------------
FALLBACK = {"intercept": -3.2, "coef": [1.6, 2.4, 1.2, 1.2, 0.3, 0, 0, 0],
            "thresholds": {"0.01": 0.97, "0.02": 0.93, "0.05": 0.85}, "calibrated": False}


def export_gate(model, thresholds, path=GATE_PATH):
    """Called by the evaluation side after the Saturday freeze: dump the trained scikit-learn model.

        evidence.export_gate(model, {"0.01": t1, "0.02": t2, "0.05": t5})
    """
    data = {"intercept": float(model.intercept_[0]), "coef": [float(c) for c in model.coef_[0]],
            "signals": SIGNALS, "thresholds": {str(k): float(v) for k, v in thresholds.items()},
            "calibrated": True}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(data, open(path, "w"), indent=2)


def load_gate(path=GATE_PATH):
    if os.path.exists(path):
        return json.load(open(path))
    return FALLBACK


def score(ev, gate):
    z = gate["intercept"] + sum(c * (float(ev["field"] == s[3:]) if s.startswith("is_") else float(ev[s])) for c, s in zip(gate["coef"], gate.get("signals", SIGNALS)))
    return 1 / (1 + math.exp(-z))


def decide(ev, gate, limit="0.02"):
    """accept / review / abstain, with the same rules as gate.decide()."""
    s = score(ev, gate)
    if ev["empty"]:
        return "abstain", s
    if ev["hard_fail"] or s < gate["thresholds"][limit]:
        return "review", s
    return "accept", s
