"""compare_prompts.py - did a company-prompt variant beat the current one on the 60 tuning pages?

    python code/compare_prompts.py outputs/answers_exp_v2.jsonl outputs/answers_exp_v3.jsonl
Baseline = read_a company answers already in outputs/answers_tuning.jsonl.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cache      # noqa: E402
import data as D  # noqa: E402
from matching import is_empty, same  # noqa: E402


def company_hits(path, truth, docs):
    done, ok, miss = cache.load_done(path), 0, []
    for d in docs:
        row = done.get((d, "read_a"))
        v = cache.as_text(cache.parse_json(row["text"], ["company"]).get("company")) if row else None
        good = (not is_empty(v)) and same("company", v, truth[d]["company"])
        ok += good
        if not good:
            miss.append((d, v, truth[d]["company"]))
    return ok, miss


def main():
    truth = D.load_truth()
    docs = [d for d in D.page_sets()["tuning"] if d.startswith("sroie")]
    base = os.path.join(D.ROOT, "outputs", "answers_tuning.jsonl")
    print(f"{'variant':34s}company correct (read_a, {len(docs)} tuning pages)")
    print(f"{'current prompt (v1)':34s}{company_hits(base, truth, docs)[0]}/{len(docs)}")
    for p in sys.argv[1:]:
        ok, miss = company_hits(p, truth, docs)
        print(f"{os.path.basename(p):34s}{ok}/{len(docs)}")
        for d, v, t in miss[:6]:
            print(f"     {d}: read {v!r}  label {t!r}")


if __name__ == "__main__":
    main()
