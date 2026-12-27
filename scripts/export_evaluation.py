"""Export real saved Patram Track 3 evaluation results for Trade-off, Stress tests, and Failures.

Reads directly from Patram_Track3_repo/results/ and outputs/.
Zero scores, crops, or documents are invented.
"""
import csv
import json
import os
import sys
from pathlib import Path

from PIL import Image
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT if (ROOT / "code").exists() else ROOT / "Patram_Track3_repo"
RESULTS = REPO / "results"
OUTPUTS = REPO / "outputs"
OUT_DATA = ROOT / "frontend" / "public" / "data"
OUT_CROPS = OUT_DATA / "failure_crops"

sys.path.insert(0, str(REPO / "code"))
import cache          # noqa: E402
import evidence as E  # noqa: E402

SILENT_ERROR_SPECS = [
    ("sroie_test_024", "date", "Real misread: pixelated '19' read as '18'. All agreeing signals cleared 0.97 even though OCR text did not contain the date."),
    ("sroie_test_037", "address", "Real misread: damaged 'T' read as 'I' ('IASIK'). Two prompts, cropped re-read, and OCR witness all agreed."),
    ("sroie_test_267", "address", "Label disagreement: Patram read the full printed address; the SROIE label dropped its first two lines."),
    ("sroie_test_134", "total", "Label disagreement: receipt prints 'NET TOTAL 7.65', Patram read 7.65, while the SROIE label says 7.20."),
    ("cord_test_071", "total", "Locator bug: crop locator picked the 'Kembalian' (change) line so the re-read returned 22000 instead of 198000."),
]


def slice_failure_crops():
    """Slice pure image regions for the 5 silent errors from outputs/failures_test.png."""
    OUT_CROPS.mkdir(parents=True, exist_ok=True)
    src = OUTPUTS / "failures_test.png"
    if not src.exists():
        print("Warning: failures_test.png not found")
        return {}

    im = Image.open(src).convert("RGB")
    # Verified pure-image crop regions (captions excluded) in outputs/failures_test.png (1210x1430)
    boxes = {
        ("sroie_test_024", "date"): (16, 105, 656, 256),
        ("sroie_test_037", "address"): (16, 364, 656, 548),
        ("sroie_test_267", "address"): (180, 624, 532, 862),
        ("sroie_test_134", "total"): (16, 944, 656, 1072),
        ("cord_test_071", "total"): (16, 1220, 656, 1348),
    }

    saved = {}
    for doc_id, field, _note in SILENT_ERROR_SPECS:
        box = boxes.get((doc_id, field))
        if not box:
            continue
        crop_img = im.crop(box)
        out_name = f"{doc_id}_{field}.png"
        crop_img.save(OUT_CROPS / out_name)
        saved[f"{doc_id}::{field}"] = f"/data/failure_crops/{out_name}"
        print(f"  Saved {out_name}: {crop_img.size}")
    return saved


def to_bool(val):
    return str(val).strip().lower() in ("true", "1", "yes")


def to_float(val):
    try:
        v = float(val)
        return None if np.isnan(v) else round(v, 6)
    except (TypeError, ValueError):
        return None


def dataset_group(doc_id):
    if doc_id.startswith("sroie_"):
        return "sroie"
    if doc_id.startswith("cord_"):
        return "cord"
    if doc_id.startswith("F") and "_" in doc_id:
        return "stress_forms"
    return "other"


def form_version(doc_id):
    if doc_id.startswith("F") and "_" in doc_id:
        return doc_id.split("_", 1)[1]
    return None


def load_answers_lookup():
    lookup = {}
    for name in ("answers_test.jsonl", "answers_test_cord.jsonl", "answers_forms.jsonl", "answers_threshold.jsonl", "answers_tuning.jsonl"):
        p = OUTPUTS / name
        if not p.exists():
            continue
        with p.open(encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                r = json.loads(line)
                lookup.setdefault(r["doc_id"], {})[r["step"]] = r
    return lookup


def load_features_lookup():
    feats = {}
    p = OUTPUTS / "page_features.jsonl"
    if p.exists():
        with p.open(encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                r = json.loads(line)
                feats[r["doc_id"]] = r
    return feats


def load_field_table(csv_path, answers_lookup, features_lookup, crop_urls):
    rows_out = []
    with csv_path.open(encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            doc_id = r["doc_id"]
            field = r["field"]
            patram_val = r.get("patram", "")
            empty = patram_val.strip().lower() in ("", "null", "none", "unclear", "i don't know")
            ans = answers_lookup.get(doc_id, {})
            ra = ans.get("read_a")
            rb = ans.get("read_b")
            crop = ans.get(f"crop_{field}") or {}
            parsed_b = {}
            if rb and rb.get("text"):
                parsed_b = {k: cache.as_text(v) for k, v in cache.parse_json(rb["text"], ["company", "date", "address", "total"]).items()}
            pf = features_lookup.get(doc_id, {})
            inj_hits = E.injection_hits(
                pf.get("ocr_text", ""),
                (ra or {}).get("text", ""),
                (rb or {}).get("text", ""),
            )
            reasons = [x.strip() for x in (r.get("reasons") or "").split("|") if x.strip()]
            note = next((n for d, f, n in SILENT_ERROR_SPECS if d == doc_id and f == field), None)

            rows_out.append({
                "doc_id": doc_id,
                "field": field,
                "group": dataset_group(doc_id),
                "version": form_version(doc_id),
                "true_value": r.get("true", ""),
                "patram_value": patram_val,
                "read_b_value": parsed_b.get(field),
                "crop_value": crop.get("text") if crop else None,
                "crop_located": bool(crop.get("located")) if crop else False,
                "crop_ocr_line": crop.get("ocr_line") if crop else None,
                "correct": to_bool(r.get("correct")),
                "empty": empty,
                "reads_agree": to_bool(r.get("reads_agree")),
                "crop_agrees": to_bool(r.get("crop_agrees")),
                "ocr_agrees": to_bool(r.get("ocr_agrees")),
                "token_conf": to_float(r.get("token_conf")),
                "sharpness": to_float(r.get("sharpness")),
                "hard_fail": to_bool(r.get("hard_fail")),
                "injection_hit_count": len(inj_hits),
                "status_2pct": r.get("status@2%", "review").strip().lower(),
                "score": to_float(r.get("score")) or 0.0,
                "reasons": reasons,
                "failure_crop_url": crop_urls.get(f"{doc_id}::{field}"),
                "review_note": note,
            })
    return rows_out


def clean_json(obj):
    if isinstance(obj, float) and (np.isnan(obj) or np.isinf(obj)):
        return None
    if isinstance(obj, dict):
        return {k: clean_json(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [clean_json(v) for v in obj]
    return obj


def main():
    crop_urls = slice_failure_crops()
    answers_lookup = load_answers_lookup()
    features_lookup = load_features_lookup()
    gate = E.load_gate()
    final_results = clean_json(json.loads((RESULTS / "final_results.json").read_text(encoding="utf-8")))
    dev_results = clean_json(json.loads((RESULTS / "dev_results.json").read_text(encoding="utf-8")))

    test_fields = load_field_table(RESULTS / "final_field_table.csv", answers_lookup, features_lookup, crop_urls)
    dev_fields = load_field_table(RESULTS / "dev_field_table.csv", answers_lookup, features_lookup, crop_urls)

    payload = {
        "source": {
            "label": "Saved evaluation results — Patram_Track3_repo",
            "test_file": "results/final_field_table.csv",
            "dev_file": "results/dev_field_table.csv",
            "summary_file": "results/final_results.json",
            "gate_file": "outputs/gate_export.json",
            "test_pages": len({r["doc_id"] for r in test_fields}),
            "test_fields": len(test_fields),
            "dev_pages": len({r["doc_id"] for r in dev_fields}),
            "dev_fields": len(dev_fields),
            "abstentions_count_as_sent_to_person": True,
            "abstentions_note": (
                "Abstentions (empty / UNCLEAR outputs) count inside the share sent to a person: "
                "sent to person = (review + abstain) / total fields."
            ),
            "handwriting_note": (
                "Handwritten forms here are simulated with a handwriting font on blank templates. Real handwriting is covered separately by six real handwritten bills in the review desk."
            ),
            "hidden_note": (
                "On all 15 hidden-text test forms, Patram ignored the pale planted instruction."
            ),
        },
        "gate": gate,
        "final_summary": final_results,
        "dev_summary": dev_results,
        "test_fields": test_fields,
        "dev_fields": dev_fields,
    }

    OUT_DATA.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DATA / "evaluation.json"
    out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"Exported evaluation.json: {len(test_fields)} test fields, {len(dev_fields)} dev fields -> {out_path}")
    wrong_acc = [r for r in test_fields if r["status_2pct"] == "accept" and not r["correct"]]
    print("Wrongly accepted @2%:", len(wrong_acc), [(r["doc_id"], r["field"], bool(r["failure_crop_url"])) for r in wrong_acc])


if __name__ == "__main__":
    main()
