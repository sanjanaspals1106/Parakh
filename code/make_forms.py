"""make_forms.py - build the six versions of each of the 30 forms into data/forms/versions/<version>/F###.png.

    python code/make_forms.py
Deterministic (seeded). Also writes data/splits/form_splits.json (8 tuning / 7 threshold / 15 test forms; all six
versions of a form stay in the same set).
"""
import csv
import json
import os
import random

import pymupdf
from PIL import Image

import damage as D

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORMS = os.path.join(ROOT, "data", "forms")
OUT = os.path.join(FORMS, "versions")
VERSIONS = ["clean", "blurred", "skewed", "photocopied", "handwritten", "hidden"]
DPI = 200


def render(pdf, dpi=DPI):
    pix = pymupdf.open(pdf)[0].get_pixmap(dpi=dpi)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def hand_items(pdf, truth, dpi=DPI):
    page = pymupdf.open(pdf)[0]
    s = dpi / 72
    items = []
    for label, key in [("Company:", "company"), ("Date:", "date"), ("Address:", "address"), ("Total Amount (Rs.):", "total")]:
        r = page.search_for(label)[0]
        items.append((truth[key], (r.x1 + 8) * s, r.y0 * s))
    return items


def main():
    truth = {r["form_id"]: r for r in csv.DictReader(open(os.path.join(FORMS, "ground_truth_forms.csv")))}
    for v in VERSIONS:
        os.makedirs(os.path.join(OUT, v), exist_ok=True)
    for fid, t in truth.items():
        clean = Image.open(os.path.join(FORMS, "clean_images", f"{fid}.png")).convert("RGB")
        cv = D.to_cv(clean)
        out = {
            "clean": clean,
            "blurred": D.to_pil(D.blur(cv)),
            "skewed": D.to_pil(D.skew(cv)),
            "photocopied": D.to_pil(D.photocopy(cv)),
            "handwritten": D.handwritten(render(os.path.join(FORMS, "blank_templates", f"{fid}.pdf")),
                                         hand_items(os.path.join(FORMS, "blank_templates", f"{fid}.pdf"), t),
                                         seed=int(fid[1:])),
            "hidden": D.hidden(clean),
        }
        for v, im in out.items():
            im.save(os.path.join(OUT, v, f"{fid}.png"))
    ids = sorted(truth)
    random.Random(42).shuffle(ids)
    splits = {"seed": 42, "forms_tuning": sorted(ids[:8]), "forms_threshold": sorted(ids[8:15]), "forms_test": sorted(ids[15:])}
    json.dump(splits, open(os.path.join(ROOT, "data", "splits", "form_splits.json"), "w"), indent=1)
    print({k: len(v) for k, v in splits.items() if k != "seed"})


if __name__ == "__main__":
    main()
