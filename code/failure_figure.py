"""failure_figure.py - the silent errors on the test pages, with the region Patram was shown.

    python code/failure_figure.py        # writes outputs/failures_test.png (needs network once for the public datasets)
Reads results/final_field_table.csv and outputs/answers_test*.jsonl; draws the located crop for each wrong field
that the full system accepted at the 2% limit.
"""
import csv
import glob
import json
import os
import sys
import textwrap

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import data as D  # noqa: E402

ROOT = D.ROOT


def main():
    from datasets import load_dataset
    rows = [r for r in csv.DictReader(open(os.path.join(ROOT, "results", "final_field_table.csv")))
            if r["correct"] != "True" and r["status@2%"] == "accept"]
    crops = {}
    for p in glob.glob(os.path.join(ROOT, "outputs", "answers_test*.jsonl")):
        for l in open(p):
            r = json.loads(l)
            if r["step"].startswith("crop_"):
                crops[(r["doc_id"], r["step"][5:])] = r
    ds = {"sroie": load_dataset("jsdnrs/ICDAR2019-SROIE", split="test"),
          "cord": load_dataset("naver-clova-ix/cord-v2", split="test")}
    fig, axes = plt.subplots(len(rows), 2, figsize=(11, 2.6 * len(rows)), gridspec_kw={"width_ratios": [1.4, 1]})
    for ax_row, r in zip(axes, rows):
        kind, idx = r["doc_id"].split("_")[0], int(r["doc_id"].split("_")[-1])
        img = ds[kind][idx]["image"].convert("RGB")
        c = crops.get((r["doc_id"], r["field"]), {})
        if c.get("located") and c.get("bbox"):
            x0, y0, x1, y1 = c["bbox"]
            img = img.crop((x0, y0, x1, y1))
        ax_row[0].imshow(img); ax_row[0].axis("off")
        ax_row[0].set_title(f"{r['doc_id']}  ({r['field']}): region Patram was shown" if c.get("located")
                            else f"{r['doc_id']}  ({r['field']}): whole page (value not located)", fontsize=9, loc="left")
        t = (f"Patram read:\n{textwrap.fill(r['patram'], 48)}\n\nLabel says:\n{textwrap.fill(r['true'], 48)}\n\n"
             f"score {r['score']}  ->  accepted (all checks agreed)")
        ax_row[1].text(0, 1, t, va="top", fontsize=9, family="monospace"); ax_row[1].axis("off")
    fig.suptitle("The 5 wrong fields the full system accepted at the 2% limit (test pages)", fontsize=11)
    fig.tight_layout()
    out = os.path.join(ROOT, "outputs", "failures_test.png")
    fig.savefig(out, dpi=110)
    print("saved", out, len(rows), "fields")
    # one-row version for the 2-page write-up
    fig, axes = plt.subplots(1, len(rows), figsize=(11, 2.3))
    for ax, r in zip(axes, rows):
        kind, idx = r["doc_id"].split("_")[0], int(r["doc_id"].split("_")[-1])
        img = ds[kind][idx]["image"].convert("RGB")
        c = crops.get((r["doc_id"], r["field"]), {})
        if c.get("located") and c.get("bbox"):
            img = img.crop(tuple(c["bbox"]))
        ax.imshow(img); ax.axis("off")
        ax.set_title(f"{r['doc_id']} {r['field']}", fontsize=8)
        ax.text(0.5, -0.04, f"read: {textwrap.shorten(r['patram'], 26)}\nlabel: {textwrap.shorten(r['true'], 26)}",
                transform=ax.transAxes, ha="center", va="top", fontsize=7, family="monospace")
    fig.tight_layout()
    out2 = os.path.join(ROOT, "outputs", "failures_test_compact.png")
    fig.savefig(out2, dpi=140)
    print("saved", out2)


if __name__ == "__main__":
    main()
