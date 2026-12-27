"""Export real saved Patram Track 3 form evidence and images for the frontend Review Desk.

Uses Patram_Track3_repo/code/evidence.py, cache.py, and outputs/gate_export.json directly
so scores, statuses, reasons, bounding boxes, and OCR checks match the Python evaluation.
Zero scores or documents are invented.
"""
import json
import os
import shutil
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = ROOT if os.path.isdir(os.path.join(ROOT, "code")) else os.path.join(ROOT, "Patram_Track3_repo")
OUT_PUBLIC = os.path.join(ROOT, "frontend", "public", "data")
OUT_PAGES = os.path.join(OUT_PUBLIC, "pages")

sys.path.insert(0, os.path.join(REPO, "code"))
import cache          # noqa: E402
import evidence as E  # noqa: E402
from PIL import Image # noqa: E402

FIELDS = ["company", "date", "address", "total"]
VERSIONS_ORDER = ["hidden", "handwritten", "blurred", "skewed", "photocopied", "clean"]
TODAY = date(2026, 12, 27)


def load_splits():
    raw = json.load(open(os.path.join(REPO, "data", "splits", "form_splits.json"), encoding="utf-8"))
    mapping = {}
    for split_name in ("forms_tuning", "forms_threshold", "forms_test"):
        label = split_name.replace("forms_", "")
        for fid in raw.get(split_name, []):
            mapping[fid] = label
    return mapping


def main():
    os.makedirs(OUT_PAGES, exist_ok=True)
    gate = E.load_gate()
    meta = json.load(open(os.path.join(REPO, "outputs", "run_meta_full.json"), encoding="utf-8"))
    splits = load_splits()

    rows_by_doc = {}
    answers_path = os.path.join(REPO, "outputs", "answers_forms.jsonl")
    with open(answers_path, encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            r = json.loads(line)
            rows_by_doc.setdefault(r["doc_id"], {})[r["step"]] = r

    mine_path = os.path.join(REPO, "outputs", "answers_mine.jsonl")
    mine_ids = set()
    if os.path.exists(mine_path):
        for line in open(mine_path, encoding="utf-8"):
            if line.strip():
                r = json.loads(line)
                rows_by_doc.setdefault(r["doc_id"], {})[r["step"]] = r
                mine_ids.add(r["doc_id"])

    features_by_doc = {}
    features_path = os.path.join(REPO, "outputs", "page_features.jsonl")
    with open(features_path, encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            r = json.loads(line)
            features_by_doc[r["doc_id"]] = r

    documents = []
    for doc_id in sorted(rows_by_doc.keys()):
        is_bill = doc_id in mine_ids
        if is_bill:
            form_id, version = doc_id, "own-bill"
            src_img = os.path.join(REPO, "data", "examples", f"{doc_id}.jpg")
        else:
            if "_" not in doc_id:
                continue
            form_id, version = doc_id.split("_", 1)[0], doc_id.split("_", 1)[1]
            src_img = os.path.join(REPO, "data", "forms", "versions", version, f"{form_id}.png")
        if not os.path.exists(src_img):
            continue
        ext = os.path.splitext(src_img)[1]

        dest_dir = os.path.join(OUT_PAGES, version)
        os.makedirs(dest_dir, exist_ok=True)
        dest_img = os.path.join(dest_dir, f"{form_id}{ext}")
        if not os.path.exists(dest_img):
            shutil.copy2(src_img, dest_img)

        with Image.open(src_img) as im:
            img_w, img_h = im.size

        rows = rows_by_doc[doc_id]
        pf = features_by_doc.get(doc_id, {})
        ocr_text = pf.get("ocr_text", "")
        sharp = pf.get("sharpness")

        ra = rows.get("read_a")
        rb = rows.get("read_b")
        parsed_a = {k: cache.as_text(v) for k, v in cache.parse_json(ra["text"], FIELDS).items()} if ra and ra.get("text") is not None else {}
        parsed_b = {k: cache.as_text(v) for k, v in cache.parse_json(rb["text"], FIELDS).items()} if rb and rb.get("text") is not None else {}
        inj_hits = E.injection_hits(
            ocr_text,
            (ra or {}).get("text", ""),
            (rb or {}).get("text", ""),
        )

        ev_list = E.field_evidence(
            doc_id,
            rows,
            FIELDS,
            image=None,
            ocr_text=ocr_text,
            today=TODAY,
            sharp=0.5 if sharp is None else sharp,
        )

        fields_out = []
        for e in ev_list:
            fname = e["field"]
            crop_row = rows.get(f"crop_{fname}") or {}
            hard_reason = E.hard_check(fname, e["value"], TODAY)
            sc = round(float(E.score(e, gate)), 6)
            statuses = {}
            for lim in ("0.01", "0.02", "0.05"):
                st, _ = E.decide(e, gate, lim)
                statuses[lim] = st

            fields_out.append({
                "field": fname,
                "value": e["value"],
                "read_a_value": parsed_a.get(fname),
                "read_b_value": parsed_b.get(fname),
                "read_a_prob": ((ra or {}).get("field_probs") or {}).get(fname),
                "read_b_prob": ((rb or {}).get("field_probs") or {}).get(fname),
                "read_a_available": ra is not None,
                "read_b_available": rb is not None,
                "empty": bool(e["empty"]),
                "reads_agree": bool(e["reads_agree"]),
                "crop_agrees": bool(e["crop_agrees"]),
                "ocr_agrees": bool(e["ocr_agrees"]),
                "token_conf": round(float(e["token_conf"]), 6) if crop_row.get("located") else None,
                "sharpness": None if sharp is None else round(float(sharp), 6),
                "hard_fail": bool(e["hard_fail"]),
                "hard_check_reason": hard_reason,
                "reasons": e["reasons"],
                "score": sc,
                "statuses": statuses,
                "crop": {
                    "located": bool(crop_row.get("located")) if crop_row else False,
                    "value": crop_row.get("text") if crop_row else None,
                    "raw": crop_row.get("raw") if crop_row else None,
                    "bbox": crop_row.get("bbox") if crop_row else None,
                    "match_score": crop_row.get("match_score") if crop_row else None,
                    "ocr_line": crop_row.get("ocr_line") if crop_row else None,
                    "reason": crop_row.get("reason") if crop_row else None,
                    "lowest_prob": crop_row.get("lowest_prob") if crop_row else None,
                    "seconds": crop_row.get("seconds") if crop_row else None,
                },
                "error": None,
                "timed_out": False,
            })

        documents.append({
            "doc_id": doc_id,
            "form_id": form_id,
            "version": version,
            "split": "real bill" if is_bill else splits.get(form_id, "unknown"),
            "document_type": "Real Indian bill (redacted)" if is_bill else "Expense claim form (synthetic)",
            "language": "English",
            "image_url": f"/data/pages/{version}/{form_id}{ext}",
            "image_width": img_w,
            "image_height": img_h,
            "sharpness": None if sharp is None else round(float(sharp), 6),
            "ocr_text": ocr_text,
            "injection_hits": inj_hits,
            "is_hidden_variant": version == "hidden",
            "is_real_bill": is_bill,
            "read_a_seconds": (ra or {}).get("seconds"),
            "read_b_seconds": (rb or {}).get("seconds"),
            "fields": fields_out,
        })

    # Sort so interesting review cases (e.g. F005_hidden) appear first in queue
    def sort_key(d):
        review_count = sum(1 for f in d["fields"] if f["statuses"]["0.02"] != "accept")
        disagree = any(not f["reads_agree"] for f in d["fields"])
        ver_rank = VERSIONS_ORDER.index(d["version"]) if d["version"] in VERSIONS_ORDER else 99
        return (0 if d.get('is_real_bill') else 1, 0 if disagree else 1, -review_count, ver_rank, d["form_id"])

    documents.sort(key=sort_key)

    payload = {
        "source": {
            "label": "Saved replay data — Patram_Track3_repo",
            "note": (
                "Outputs from Patram 1.5-7B saved in answers_forms.jsonl, OCR from "
                "page_features.jsonl, weights and cut-offs from gate_export.json. "
                "17 real Indian bills (redacted) plus 30 synthetic Indian expense-claim pages in 6 stress-test versions "
                "(handwriting is simulated). Zero scores or documents are invented."
            ),
            "answers_file": "outputs/answers_forms.jsonl",
            "features_file": "outputs/page_features.jsonl",
            "gate_file": "outputs/gate_export.json",
            "model_id": meta["model"]["model_id"],
            "model_revision": meta["model"]["revision"][:10],
            "prompt_version": meta["prompt_version"],
            "document_count": len(documents),
            "field_count": sum(len(d["fields"]) for d in documents),
        },
        "prompts": {
            "read_a": meta["prompts"]["read_a"],
            "read_b": meta["prompts"]["read_b"],
        },
        "gate": gate,
        "reference_date": TODAY.isoformat(),
        "documents": documents,
    }

    out_json = os.path.join(OUT_PUBLIC, "review_desk.json")
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False)
    print(f"Exported {len(documents)} documents ({payload['source']['field_count']} fields) to {out_json}")
    print("First 5 docs:", [(d["doc_id"], [f["statuses"]["0.02"] for f in d["fields"]]) for d in documents[:5]])


if __name__ == "__main__":
    main()
