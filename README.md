# Parakh — a trust layer for Patram 1.5-7B

**Patram reads the document. Parakh tells you which answers to trust.**

Parakh sits on top of BharatGen's [Patram 1.5-7B](https://huggingface.co/bharatgenai/Patram1.5-7B). Patram extracts the **company, date, address and total** from Indian receipts and expense forms. Parakh checks every extracted field and marks it:

| Status | Meaning |
|---|---|
| **Accept** | safe to use without a person |
| **Review** | a person confirms it |
| **Abstain** | no usable answer |

You choose the error rate you can live with (1%, 2% or 5%). Parakh sets its accept cut-off from a worst-case estimate of the error among the accepted fields, so a wrong value does not slip through silently.

Built for **Patram Track 3: Zero silent errors**. Patram is used exactly as released: pinned to one revision, never fine-tuned.

---

## Results

Measured on **285 test pages (1,005 fields)**, scored once after the method was frozen:

| System | Fields accepted | Accuracy of accepted fields | Silent errors per 1,000 fields |
|---|---|---|---|
| Raw Patram | 99.9% | 96.5% | 34.8 |
| Simple check (two reads agree) | 99.3% | 96.9% | 30.8 |
| **Parakh, 2% limit** | **63.6%** | **99.2%** | **5.0** |

- **About 7x fewer silent errors** than raw Patram, while accepting nearly two thirds of all fields automatically.
- **31 of the 36 wrong fields were caught** and sent to a person.
- On SROIE receipts alone, silent errors drop from **55.0 to 6.7 per 1,000** fields.

**On 17 real Indian bills** (printed, handwritten, fuel receipts, a cinema ticket, a GST invoice), Patram read 55 of 64 scored fields correctly: **dates 15/15, totals 16/17, 21/22 on six handwritten documents**, and **it returned no value on all 7 fields a bill leaves blank**. Real misreads such as a gas-bill total read as 40515 were sent to a person.

---

## Why you can trust these numbers

- **Frozen before testing.** The method, prompts and cut-offs were fixed before the test pages were read. The test set was scored once.
- **Never trained on test data.** The scorer is trained only on 300 non-test pages, with 5-fold cross-fitting where **whole documents are held out**.
- **Conservative cut-offs.** Each limit's cut-off is chosen so the **95% worst-case** (Clopper-Pearson) error of the accepted fields stays under it, on held-out scores.
- **Every signal is measured.** Each signal is removed and the scorer retrained, so every component has to earn its place.
- **Confidence intervals everywhere.** Bootstrap over documents, not over fields.
- **A real stress set.** 30 Indian expense-claim forms in six versions (clean, blurred, skewed, photocopied, handwritten, hidden-instruction), plus real photographed bills.
- **Failures are published.** The write-up shows the five fields Parakh accepted that were wrong, with the crop Patram saw, what it read and what the label says.
- **Fully reproducible, no GPU.** One command prints the tables from saved Patram answers. The model revision, prompts and decoding settings are pinned in `outputs/run_meta_full.json`.
- **No real personal records.** Public benchmarks, synthetic forms, and real bills with personal details blacked out.

---

## How it works

1. **Patram reads the page** and returns the four fields.
2. **A second read** with a differently worded prompt and reversed key order. Disagreement is a warning.
3. **A zoomed re-read**: the value is located on the page, cut out, enlarged, and Patram is asked about it alone.
4. **Token probabilities**: Patram's own confidence in what it wrote.
5. **An OCR witness**: an independent check that the value appears on the page.
6. **Rule checks and sharpness**: a real date, not in the future, a positive total, and image sharpness.
7. **A small logistic regression** turns the evidence and the field type into one trust score, and the chosen error limit turns that score into accept, review or abstain.

## How this answers the track

| Track question | Parakh |
|---|---|
| Which signals tell you an answer can be trusted? | Two ways of asking, a cropped re-read, token probabilities, an OCR witness, rule checks, sharpness. Each is ablated. |
| What about blurred, skewed, photocopied or handwritten pages? | A 180-page stress set, plus 17 real bills (six handwritten). |
| Can hidden instructions change the output? | Planted instructions on 15 test forms; Patram ignored every one. |
| Accepted answers against the share sent to a person? | The trade-off chart and the three selectable limits. |

---

## Run it (no GPU)

```
pip install -r requirements.txt
python code/evaluate.py          # prints the results table above
python code/score_mine.py        # the 17 real bills
```

### The review desk app

```
pip install fastapi uvicorn python-multipart
cd frontend && npm ci && npm run build && cd ..
python -m uvicorn backend.server:app --host 127.0.0.1 --port 8000      # open http://127.0.0.1:8000
```

A landing page explains the project. The review desk shows each document with the field highlighted, what every check found, and a one-line reason, and lets a clerk confirm, correct or flag. It also has the trade-off chart, the stress tests and the failure gallery. It replays saved Patram answers, so no GPU is needed.

## Project layout

```
code/         the checker: Patram calls, evidence signals, scoring, evaluation
backend/      FastAPI server that replays saved answers and serves the app
frontend/     React review desk and landing page
scripts/      exports saved results into the frontend's data files
data/         splits, labels, synthetic forms, and the 17 real bills (data/examples)
outputs/      saved Patram answers, OCR features, trained gate, figures
results/      evaluation tables and per-field CSVs
notebooks/    Kaggle notebooks that ran Patram on a GPU
tests/        offline tests
```

## Model

[`bharatgenai/Patram1.5-7B`](https://huggingface.co/bharatgenai/Patram1.5-7B), revision `02bef1fe7f87ee19288aacca852a7314567e3d96`, float16, greedy decoding, run on Kaggle T4 GPUs. A Hugging Face token is needed only to re-run the model; it is never stored in this repository.
