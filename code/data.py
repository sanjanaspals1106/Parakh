"""data.py - page sets and true values.

doc_id naming (shared with run_patram.py):  sroie_train_262, sroie_test_193, cord_test_072, F007_blurred.
True values live in data/truth/truth.json (built once from the public datasets by `python code/data.py build`),
so evaluate.py needs no network and no GPU.
"""
import csv
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPLITS = os.path.join(ROOT, "data", "splits", "page_splits.json")
FORM_SPLITS = os.path.join(ROOT, "data", "splits", "form_splits.json")
TRUTH = os.path.join(ROOT, "data", "truth", "truth.json")
FORMS_CSV = os.path.join(ROOT, "data", "forms", "ground_truth_forms.csv")
VERSIONS = ["clean", "blurred", "skewed", "photocopied", "handwritten", "hidden"]


def page_sets():
    """{'tuning': [...], 'threshold': [...], 'test': [...]} of doc_ids. All six versions of a form share a set."""
    s, f = json.load(open(SPLITS)), json.load(open(FORM_SPLITS))
    forms = lambda key: [f"{fid}_{v}" for fid in f[key] for v in VERSIONS]
    return {
        "tuning": [f"sroie_train_{i:03d}" for i in s["sroie_tuning"]] + forms("forms_tuning"),
        "threshold": [f"sroie_train_{i:03d}" for i in s["sroie_threshold"]] + forms("forms_threshold"),
        "test": [f"sroie_test_{i:03d}" for i in s["sroie_test"]] + [f"cord_test_{i:03d}" for i in s["cord_test"]]
        + forms("forms_test"),
        # v2: 150 SROIE test pages never used in v1 (scored once, with the v2 method)
        "test2": [f"sroie_test_{i:03d}" for i in s.get("sroie_test2", [])],
    }


def damage_type(doc_id):
    if doc_id.startswith("sroie"):
        return "receipt (SROIE)"
    if doc_id.startswith("cord"):
        return "receipt (CORD)"
    return doc_id.split("_", 1)[1]


def fields_for(doc_id):
    return ["total"] if doc_id.startswith("cord") else ["company", "date", "address", "total"]


def load_truth():
    return json.load(open(TRUTH))


def build():
    """One-off: download SROIE / CORD-v2 and save the true values for every page in the fixed lists."""
    from datasets import load_dataset
    s = json.load(open(SPLITS))
    truth = {}
    sroie = load_dataset("jsdnrs/ICDAR2019-SROIE")
    for split, key in [("train", "sroie_tuning"), ("train", "sroie_threshold"), ("test", "sroie_test"),
                       ("test", "sroie_test2")]:
        for i in s.get(key, []):
            e = sroie[split][i]["entities"]
            truth[f"sroie_{split}_{i:03d}"] = {k: e.get(k) for k in ["company", "date", "address", "total"]}
    cord = load_dataset("naver-clova-ix/cord-v2", split="test")
    for i in s["cord_test"]:
        gt = json.loads(cord[i]["ground_truth"])["gt_parse"]
        tot = gt.get("total", {})
        truth[f"cord_test_{i:03d}"] = {"total": (tot.get("total_price") if isinstance(tot, dict) else None)}
    for r in csv.DictReader(open(FORMS_CSV)):
        for v in VERSIONS:
            truth[f"{r['form_id']}_{v}"] = {k: r[k] for k in ["company", "date", "address", "total"]}
    os.makedirs(os.path.dirname(TRUTH), exist_ok=True)
    json.dump(truth, open(TRUTH, "w"), indent=0, ensure_ascii=False)
    print(len(truth), "pages saved to", TRUTH)


if __name__ == "__main__":
    if sys.argv[1:] == ["build"]:
        build()
    else:
        print({k: len(v) for k, v in page_sets().items()})
