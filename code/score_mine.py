"""score_mine.py - the 17 real Indian bills (data/examples): what Patram read, what is true, what the checker decided.

    python code/score_mine.py          # no GPU; prints the table, writes results/mine_fields.csv and results/mine_summary.md

Rules (written before any answer was seen):
  * truth null            -> the bill leaves the field blank / does not print it; correct = Patram returns no value
  * truth ILLEGIBLE / AMBIGUOUS -> excluded from scoring (shown, with what Patram returned, as a risk)
  * otherwise             -> the same matching as the benchmark (matching.same)
The checker is the frozen gate in outputs/gate_export.json (trained on the non-test benchmark pages only).
These bills are a case study, not a calibration set: 17 documents are too few to estimate an error rate.
"""
import csv
import json
import os
import sys
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cache                      # noqa: E402
import data as D                  # noqa: E402
import evidence as E              # noqa: E402
from matching import is_empty, same  # noqa: E402

TODAY = date(2026, 12, 27)        # the day the bills were collected
FIELDS = ["company", "date", "address", "total"]
LIMITS = {"1%": "0.01", "2%": "0.02", "5%": "0.05"}
EX = os.path.join(D.ROOT, "data", "examples")
OUT = os.path.join(D.ROOT, "outputs")


def main():
    truth = {k: v for k, v in json.load(open(os.path.join(EX, "truth_mine.json"))).items() if not k.startswith("_")}
    done = cache.load_done(os.path.join(OUT, "answers_mine.jsonl"))
    feats = {r["doc_id"]: r for r in map(json.loads, open(os.path.join(OUT, "page_features.jsonl")))}
    gate = E.load_gate()
    rows = []
    for doc in sorted(truth):
        st = {s: r for (d, s), r in done.items() if d == doc}
        f = feats.get(doc, {})
        for e in E.field_evidence(doc, st, FIELDS, ocr_text=f.get("ocr_text", ""), today=TODAY, sharp=f.get("sharpness")):
            t = truth[doc][e["field"]]
            if t in ("ILLEGIBLE", "AMBIGUOUS"):
                kind, ok = "excluded", None
            elif t is None:
                kind, ok = "blank", is_empty(e["value"])
            else:
                kind, ok = "value", (not is_empty(e["value"])) and same(e["field"], e["value"], t)
            dec = {k: E.decide(e, gate, lim)[0] for k, lim in LIMITS.items()}
            rows.append({"doc": doc, "field": e["field"], "kind": kind, "truth": t, "patram": e["value"], "correct": ok,
                         **{f"@{k}": v for k, v in dec.items()}, "reasons": " | ".join(e["reasons"])})
    scored = [r for r in rows if r["correct"] is not None]
    wrong = [r for r in scored if not r["correct"]]
    print(f"{len(truth)} documents, {len(rows)} fields; scored {len(scored)}; excluded {len(rows)-len(scored)}")
    print(f"Raw Patram: {len(scored)-len(wrong)}/{len(scored)} correct ({100*(len(scored)-len(wrong))/len(scored):.0f}%)")
    summary = [f"| limit | accepted | accepted and wrong | sent to a person |", "|---|---|---|---|"]
    for k in LIMITS:
        acc = [r for r in scored if r[f"@{k}"] == "accept"]
        bad = [r for r in acc if not r["correct"]]
        print(f"checker @ {k}: accepted {len(acc)}/{len(scored)}, accepted-and-wrong {len(bad)}, to a person {len(scored)-len(acc)}")
        summary.append(f"| {k} | {len(acc)} / {len(scored)} | {len(bad)} | {len(scored)-len(acc)} |")
    print("\nwrong fields (raw Patram):")
    for r in wrong:
        print(f"  {r['doc']:26s} {r['field']:8s} read {str(r['patram'])[:34]!r:38s} truth {str(r['truth'])[:34]!r:38s} -> @2% {r['@2%']}")
    print("\nexcluded fields (what Patram returned):")
    for r in rows:
        if r["correct"] is None:
            print(f"  {r['doc']:26s} {r['field']:8s} {r['truth']:10s} read {str(r['patram'])[:40]!r} -> @2% {r['@2%']}")
    with open(os.path.join(D.ROOT, "results", "mine_fields.csv"), "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    open(os.path.join(D.ROOT, "results", "mine_summary.md"), "w").write("\n".join(summary) + "\n")


if __name__ == "__main__":
    main()
