"""evaluate.py - one command, no GPU: score three systems on the final test pages from the saved Patram answers.

    python code/evaluate.py             # final numbers (train on tuning, cut-offs on threshold, report on test)
    python code/evaluate.py --dev       # tuning + threshold only; never touches the test pages
    python code/evaluate.py --dry-run   # splits the tuning pages three ways, only to check the code runs

Needs: outputs/answers*.jsonl (Patram answers), outputs/page_features.jsonl (OCR text + sharpness per page; made by
precompute_pages.py), data/truth/truth.json. Systems compared on identical pages:
  1 Raw Patram    accept every non-empty answer
  2 Simple check  accept when read_a and read_b agree
  3 Full system   logistic score over (reads agree, crop agrees, OCR agrees, token confidence, sharpness) + hard checks
"""
import argparse
import csv
import glob
import json
import os
import re
import sys
from datetime import date

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cache                       # noqa: E402
import data as D                   # noqa: E402
import evidence as E               # noqa: E402
import gate as G                   # noqa: E402
from matching import is_empty, same  # noqa: E402

TODAY = date(2026, 12, 26)         # fixed so "date is in the future" gives the same answer on every machine
LIMITS = [0.01, 0.02, 0.05]
LEAD = 0.02                        # the limit we lead with (1% usually accepts too little to support)
OUT = os.path.join(D.ROOT, "outputs")


def canon_cord(v):
    """CORD writes amounts like '17,500', '22.000', 'Rp 38.000', '165000.00'. Reduce to integer rupiah digits."""
    v = re.sub(r"[^0-9.,]", "", str(v))
    v = re.sub(r"[.,]00$", "", v)
    return re.sub(r"[.,]", "", v)


def is_correct(doc_id, field, value, truth):
    if is_empty(value):
        return False
    if doc_id.startswith("cord"):
        return canon_cord(value) == canon_cord(truth) or same(field, value, truth)
    return same(field, value, truth)


def load_answers():
    by = {}
    for p in sorted(glob.glob(os.path.join(OUT, "answers*.jsonl"))):
        if p.endswith("answers_tuning_smoke.jsonl"):
            continue
        for (doc, step), row in cache.load_done(p).items():
            by.setdefault(doc, {})[step] = row
    return by


def load_features():
    p = os.path.join(OUT, "page_features.jsonl")
    return {r["doc_id"]: r for r in map(json.loads, open(p))} if os.path.exists(p) else {}


def build_rows(doc_ids, answers, truth, feats):
    rows, missing = [], []
    for d in doc_ids:
        if d not in answers or "read_a" not in answers[d]:
            missing.append(d)
            continue
        f = feats.get(d, {})
        fields = [x for x in D.fields_for(d) if truth.get(d, {}).get(x) not in (None, "")]
        for e in E.field_evidence(d, answers[d], fields, ocr_text=f.get("ocr_text", ""), today=TODAY,
                                  sharp=f.get("sharpness")):
            e["correct"] = is_correct(d, e["field"], e["value"], truth[d][e["field"]])
            e["damage"] = D.damage_type(d)
            rows.append(e)
    return rows, missing


def fit_pool(pool, signals, C, use_hard=True):
    """Final model on all pool pages; cut-offs from out-of-fold scores of those same pages."""
    oof = G.cross_fit(pool, signals, C)
    keep = [i for i, r in enumerate(pool) if not r["empty"] and (not use_hard or not r["hard_fail"])]
    ok = np.array([pool[i]["correct"] for i in keep])
    cut = {lim: G.pick_threshold(oof[keep], ok, lim) for lim in LIMITS}
    return G.train(pool, signals, C), cut, oof


def systems(rows, model, thr, signals=G.SIGNALS, use_hard=True, oof=None):
    """Statuses for the three systems on the same rows. oof = held-out scores to use instead of the model (dev only)."""
    raw = ["abstain" if r["empty"] else "accept" for r in rows]
    simple = ["abstain" if r["empty"] else ("accept" if r["reads_agree"] else "review") for r in rows]
    sc = oof if oof is not None else G.scores(model, rows, signals)
    full = {lim: [G.decide(r, s, thr[lim], use_hard) for r, s in zip(rows, sc)] for lim in thr}
    return raw, simple, full, sc


def bootstrap(rows, status, B=1000, seed=0):
    """95% range for the three headline numbers by resampling whole documents."""
    docs = sorted({r["doc_id"] for r in rows})
    agg = {d: np.zeros(3) for d in docs}                 # fields, accepted, wrong-accepted
    for r, s in zip(rows, status):
        a = np.array([1, s == "accept", (s == "accept") and not r["correct"]], dtype=float)
        agg[r["doc_id"]] += a
    M = np.array([agg[d] for d in docs])
    rng, out = np.random.default_rng(seed), []
    for _ in range(B):
        t = M[rng.integers(0, len(docs), len(docs))].sum(0)
        out.append([t[1] / t[0], 1 - t[2] / t[1] if t[1] else np.nan, 1000 * t[2] / t[0]])
    lo, hi = np.nanpercentile(out, [2.5, 97.5], axis=0)
    return lo, hi


def fmt(rep, ci=None):
    s = (f"{rep['accepted_share']*100:5.1f}%  {rep['accuracy_among_accepted']*100:5.1f}%  "
         f"{rep['silent_errors_per_1000']:6.1f}  {rep['sent_to_person']*100:5.1f}%  (n={rep['fields']})")
    if ci:
        lo, hi = ci
        s += f"   95% range: accepted {lo[0]*100:.0f}-{hi[0]*100:.0f}%, accuracy {lo[1]*100:.0f}-{hi[1]*100:.0f}%, " \
             f"silent {lo[2]:.1f}-{hi[2]:.1f}"
    return s


HEAD = "  accepted  accuracy  silent/1000  to person"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dev", action="store_true", help="never read the test pages")
    ap.add_argument("--on", default="test", choices=["test", "test2"],
                    help="which final pages to report on: test (used in v1) or test2 (150 fresh SROIE pages)")
    ap.add_argument("--dry-run", action="store_true", help="split tuning pages 3 ways just to test the code")
    args = ap.parse_args()

    truth, answers, feats = D.load_truth(), load_answers(), load_features()
    sets = D.page_sets()
    if args.dry_run:
        docs = sorted(d for d in sets["tuning"] if d in answers)
        sets = {"tuning": docs[0::3], "threshold": docs[1::3], "test": docs[2::3]}
        print("*** DRY RUN: tuning pages split three ways to exercise the code. NOT results. ***\n")
    results = {}
    tune, miss_t = build_rows(sets["tuning"], answers, truth, feats)
    thr, miss_h = build_rows(sets["threshold"], answers, truth, feats)
    test_key = args.on
    test, miss_x = ([], []) if args.dev else build_rows(sets[test_key], answers, truth, feats)
    print(f"pages with saved answers: tuning {len({r['doc_id'] for r in tune})}/{len(sets['tuning'])}, "
          f"threshold {len({r['doc_id'] for r in thr})}/{len(sets['threshold'])}, "
          f"test {'(not read: --dev)' if args.dev else str(len({r['doc_id'] for r in test})) + '/' + str(len(sets[test_key]))}")
    if not tune or not thr:
        sys.exit("Need answers for tuning and threshold pages first (run_patram.py).")
    if not feats:
        print("WARNING: outputs/page_features.jsonl missing -> OCR witness is off for every field.")

    # Train on every non-test page, but never let a page score itself: 5 folds of whole documents.
    pool = tune + thr
    C = G.choose_C(pool)
    model, thr_cut, oof = fit_pool(pool, G.SIGNALS, C)
    print(f"\nscore = logistic regression, regularisation C={C} (chosen by held-out log-loss), trained on {len({r['doc_id'] for r in pool})} non-test pages")
    print("score weights:", dict(zip(G.SIGNALS, np.round(model.coef_[0], 2))), "intercept", round(float(model.intercept_[0]), 2))
    print("cut-offs (conservative 95% worst case, chosen on held-out scores; 1.01 = accepts nothing):",
          {f"{int(l*100)}%": round(t, 2) for l, t in thr_cut.items()})
    if args.dev:
        report_rows, name = pool, "HELD-OUT FOLDS of the non-test pages (dev)"
    else:
        report_rows, name = test, ("DRY-RUN pages (not results)" if args.dry_run else
                                   ("FRESH TEST SET 2 (150 SROIE pages never used before)" if test_key == "test2" else "FINAL TEST pages"))
    if not report_rows:
        sys.exit("No test answers yet.")

    raw, simple, full, sc = systems(report_rows, model, thr_cut, oof=oof if args.dev else None)
    correct = np.array([r["correct"] for r in report_rows])
    print(f"\n===== {name}: {len({r['doc_id'] for r in report_rows})} pages, {len(report_rows)} fields =====")
    print(f"{'system':34s}{HEAD}")
    table = {"Raw Patram": raw, "Simple check (reads agree)": simple}
    for lim in LIMITS:
        table[f"Full system @ {int(lim*100)}% limit"] = full[lim]
    for nm, st in table.items():
        rep = G.report(st, correct)
        ci = bootstrap(report_rows, st) if nm.startswith(("Full", "Simple", "Raw")) else None
        print(f"{nm:34s}{fmt(rep, ci)}")
        results[nm] = rep

    groups = sorted({r["damage"] for r in report_rows})
    print(f"\n--- per page type (Full system @ {int(LEAD*100)}% limit | Raw | Simple) ---")
    print(f"{'type':25s}{HEAD}")
    for g in groups:
        idx = [i for i, r in enumerate(report_rows) if r["damage"] == g]
        c = correct[idx]
        for nm, st in [("full", full[LEAD]), ("raw", raw), ("simple", simple)]:
            rep = G.report([st[i] for i in idx], c)
            print(f"{g[:18]:18s}{nm:7s}{fmt(rep)}")

    print(f"\n--- signal-removal test @ {int(LEAD*100)}% limit (retrained without each signal) ---")
    print(f"{'variant':34s}{HEAD}")
    variants = [("all signals + hard checks", G.SIGNALS, True)]
    variants += [(f"without {s}", [x for x in G.SIGNALS if x != s], True) for s in G.BASE]
    variants += [("without field type", G.BASE, True), ("without hard checks", G.SIGNALS, False)]
    for nm, sig, hard in variants:
        m, cut, o = fit_pool(pool, sig, C, hard)
        sc_v = o if args.dev else G.scores(m, report_rows, sig)
        st = [G.decide(r, s, cut[LEAD], hard) for r, s in zip(report_rows, sc_v)]
        rep = G.report(st, correct)
        print(f"{nm:34s}{fmt(rep)}")
        results["removal: " + nm] = rep

    os.makedirs(os.path.join(D.ROOT, "results"), exist_ok=True)
    tag = "dryrun" if args.dry_run else ("dev" if args.dev else ("final_test2" if args.on == "test2" else "final"))
    json.dump({k: {a: float(b) for a, b in v.items()} for k, v in results.items()},
              open(os.path.join(D.ROOT, "results", f"{tag}_results.json"), "w"), indent=1)
    with open(os.path.join(D.ROOT, "results", f"{tag}_field_table.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["doc_id", "field", "true", "patram", "correct", "reads_agree", "crop_agrees", "ocr_agrees",
                    "token_conf", "sharpness", "hard_fail", "status@2%", "score", "reasons"])
        for r, s, p in zip(report_rows, full[LEAD], sc):
            w.writerow([r["doc_id"], r["field"], truth[r["doc_id"]][r["field"]], r["value"], r["correct"],
                        r["reads_agree"], r["crop_agrees"], r["ocr_agrees"], round(r["token_conf"], 3),
                        round(r["sharpness"], 3), r["hard_fail"], s, round(float(p), 3), " | ".join(r["reasons"])])
    chart(report_rows, model, thr_cut, raw, simple, correct, tag)
    print(f"\nsaved results/{tag}_results.json, results/{tag}_field_table.csv, outputs/tradeoff_{tag}.png")


def chart(rows, model, thr_cut, raw, simple, correct, tag):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    sc = G.scores(model, rows)
    xs, ys = [], []
    for t in np.linspace(0, 1, 101):
        st = [G.decide(r, s, t) for r, s in zip(rows, sc)]
        rep = G.report(st, correct)
        if rep["accepted"]:
            xs.append(rep["sent_to_person"] * 100)
            ys.append(rep["accuracy_among_accepted"] * 100)
    fig, ax = plt.subplots(figsize=(6.5, 4.5))
    ax.plot(xs, ys, color="#1f5fbf", label="Full system (sweep of cut-off)")
    for nm, st, c, m in [("Raw Patram", raw, "#b3261e", "s"), ("Simple check", simple, "#c77d00", "^")]:
        rep = G.report(st, correct)
        ax.scatter(rep["sent_to_person"] * 100, rep["accuracy_among_accepted"] * 100, color=c, marker=m, s=70, label=nm, zorder=3)
    for lim, t in thr_cut.items():
        if t <= 1:
            rep = G.report([G.decide(r, s, t) for r, s in zip(rows, sc)], correct)
            if rep["accepted"]:
                ax.scatter(rep["sent_to_person"] * 100, rep["accuracy_among_accepted"] * 100, color="#1b8a3a", s=70, zorder=3)
                ax.annotate(f"{int(lim*100)}% limit", (rep["sent_to_person"] * 100, rep["accuracy_among_accepted"] * 100),
                            textcoords="offset points", xytext=(6, -12), fontsize=8)
    ax.set_xlabel("Fields sent to a person (%)")
    ax.set_ylabel("Accuracy among accepted fields (%)")
    ax.set_title("Trade-off: " + ("DRY RUN" if tag == "dryrun" else "test pages" if tag == "final" else "threshold pages"))
    ax.grid(alpha=.3)
    ax.legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, f"tradeoff_{tag}.png"), dpi=150)


if __name__ == "__main__":
    main()
