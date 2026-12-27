"""gate.py - turn evidence into one score, choose cut-offs for the error limits, decide accept / review / abstain.

Train the score and choose cut-offs only on rows that are neither empty nor failed a hard check.
"""
import numpy as np
from scipy.stats import beta
from sklearn.linear_model import LogisticRegression

BASE = ["reads_agree", "crop_agrees", "ocr_agrees", "token_conf", "sharpness"]
FIELD_TYPE = ["is_company", "is_address", "is_date"]   # one-hot of the field; total is the baseline
SIGNALS = BASE + FIELD_TYPE


def value(r, s):
    """Signal value for one evidence row. Field type signals come from the field name."""
    return float(r["field"] == s[3:]) if s.startswith("is_") else float(r[s])


def matrix(rows, signals=SIGNALS):
    return np.array([[value(r, s) for s in signals] for r in rows])


def usable(rows):
    return [r for r in rows if not r["empty"] and not r["hard_fail"]]


def train(rows, signals=SIGNALS, C=1.0):
    rows = usable(rows)
    return LogisticRegression(max_iter=1000, C=C).fit(matrix(rows, signals), [bool(r["correct"]) for r in rows])


def scores(model, rows, signals=SIGNALS):
    return model.predict_proba(matrix(rows, signals))[:, 1] if rows else np.array([])


def worst_case_error(wrong, n):
    """95% upper limit on the true error rate (Clopper-Pearson, one-sided)."""
    return 1.0 if n == 0 or wrong == n else float(beta.ppf(0.95, wrong + 1, n - wrong))


def pick_threshold(sc, correct, target):
    """Lowest cut-off whose worst-case error stays under the target. 1.01 means accept nothing."""
    best = 1.01
    for t in np.linspace(0.99, 0.0, 100):
        keep = sc >= t
        if worst_case_error(int((~correct[keep]).sum()), int(keep.sum())) <= target:
            best = t
    return float(best)


def decide(row, score, threshold, use_hard=True):
    if row["empty"]:
        return "abstain"
    if (use_hard and row["hard_fail"]) or score < threshold:
        return "review"
    return "accept"


def report(status, correct):
    status, correct = np.array(status), np.asarray(correct, dtype=bool)
    acc = status == "accept"
    wrong = int((acc & ~correct).sum())
    n = max(len(correct), 1)
    return {"fields": len(correct), "accepted": int(acc.sum()), "accepted_share": acc.sum() / n,
            "accuracy_among_accepted": 1 - wrong / acc.sum() if acc.sum() else float("nan"),
            "silent_errors_per_1000": 1000 * wrong / n, "sent_to_person": 1 - acc.sum() / n}


def doc_group(doc_id):
    """All six versions of a form stay in the same fold."""
    return doc_id.split("_")[0] if doc_id.startswith("F") and "_" in doc_id else doc_id


def cross_fit(rows, signals=SIGNALS, C=1.0, folds=5, seed=0):
    """Out-of-fold scores: every page is scored by a model that never saw it (folds are whole documents)."""
    groups = sorted({doc_group(r["doc_id"]) for r in rows})
    np.random.RandomState(seed).shuffle(groups)
    fold = {g: i % folds for i, g in enumerate(groups)}
    f = np.array([fold[doc_group(r["doc_id"])] for r in rows])
    sc = np.zeros(len(rows))
    for k in range(folds):
        tr = [r for r, ff in zip(rows, f) if ff != k]
        te = [i for i in range(len(rows)) if f[i] == k]
        sc[te] = scores(train(tr, signals, C), [rows[i] for i in te], signals)
    return sc


def choose_C(rows, signals=SIGNALS, grid=(0.3, 1.0, 3.0, 10.0)):
    """Regularisation strength with the lowest out-of-fold log-loss (usable rows only)."""
    from sklearn.metrics import log_loss
    u = [r for r in rows if not r["empty"] and not r["hard_fail"]]
    y = [bool(r["correct"]) for r in u]
    return min(grid, key=lambda C: log_loss(y, np.clip(cross_fit(u, signals, C), 1e-6, 1 - 1e-6)))
