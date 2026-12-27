"""app.py - Gradio demo: upload a page, pick an error limit, see every field with status, reason and crop.

    python code/app.py                 # needs the GPU for live reads
    python code/app.py --replay-only   # no GPU: only pages whose answers are already in outputs/answers_*.jsonl

Moving the error limit re-decides instantly from the saved evidence (Patram is not called again).
"""
import argparse
import glob
import html
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import cache                      # noqa: E402
import crop as C                  # noqa: E402
import evidence as E              # noqa: E402
import run_patram as R            # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "outputs")
FORMS = os.path.join(ROOT, "data", "forms", "versions")
LIMITS = {"1% errors": "0.01", "2% errors": "0.02", "5% errors": "0.05"}
COLOUR = {"accept": "#1b8a3a", "review": "#c77d00", "abstain": "#b3261e"}

_model = None


def saved_answers():
    """All saved Patram answers (threshold, forms, test, CORD, tuning), keyed by (doc_id, step)."""
    done = {}
    for p in sorted(glob.glob(os.path.join(OUT, "answers*.jsonl"))):
        if "smoke" not in p:
            done.update(cache.load_done(p))
    return done


def saved_forms():
    """Form pages that have saved answers and an image in the repo: 'F007_blurred' -> image path."""
    done, out = saved_answers(), {}
    for (d, s) in done:
        if s == "read_a" and d.startswith("F") and "_" in d:
            fid, ver = d.split("_", 1)
            path = os.path.join(FORMS, ver, fid + ".png")
            if os.path.exists(path):
                out[d] = path
    return dict(sorted(out.items()))


def saved_examples():
    """Your own receipts: any image in data/examples/ whose answers are in outputs/answers_mine*.jsonl."""
    done, out = saved_answers(), {}
    for path in sorted(glob.glob(os.path.join(ROOT, "data", "examples", "*"))):
        name = os.path.splitext(os.path.basename(path))[0]
        if path.lower().endswith((".png", ".jpg", ".jpeg")) and (name, "read_a") in done:
            out["mine: " + name] = (name, path)
    return out


def get_model(replay_only):
    global _model
    if _model is None and not replay_only:
        import patram
        _model = patram.Patram()
    return _model


def analyse(image, field_text, page_id, replay_only):
    """Run (or replay) Patram on one page. Returns (evidence list, ocr, crops)."""
    fields = [f.strip() for f in (field_text or "").split(",") if f.strip()] or R.DEFAULT_FIELDS
    done = saved_answers()
    doc_id = (page_id or "").strip() or "upload"
    have = all((doc_id, s) in done for s in ["read_a", "read_b"] + [f"crop_{f}" for f in fields])
    if not have:
        model = get_model(replay_only)
        if model is None:
            raise gr_error(f"No saved answers for '{doc_id}' and live Patram is off (--replay-only).")
        R.process(model, doc_id, image, fields, None, done)      # not written to answers.jsonl
    rows = {s: done[(doc_id, s)] for (d, s) in list(done) if d == doc_id}
    ocr = C.PageOCR.run(image)
    ev = E.field_evidence(doc_id, rows, fields, image=image, ocr_text=ocr.text)
    return ev, ocr


def gr_error(msg):
    import gradio as gr
    return gr.Error(msg)


def render(ev, limit_label, gate):
    limit = LIMITS[limit_label]
    rows_html, crops = [], []
    n_acc = 0
    for e in ev:
        status, s = E.decide(e, gate, limit)
        n_acc += status == "accept"
        why = "<br>".join(html.escape(r) for r in e["reasons"])
        if not why:
            cut = gate["thresholds"][limit]
            why = ("all checks agree" if status == "accept" else
                   f"checks agree, but the score is below the {limit_label[:-7]} cut-off ({cut:.2f}): "
                   f"this kind of field is wrong more often, so a person should confirm")
        rows_html.append(
            f"<tr><td><b>{html.escape(e['field'])}</b></td><td>{html.escape(str(e['value']))}</td>"
            f"<td style='color:white;background:{COLOUR[status]};text-align:center'>{status.upper()}</td>"
            f"<td>{s:.2f}</td><td>{why}</td></tr>")
    note = "" if gate.get("calibrated") else (
        "<p style='color:#b3261e'><b>Uncalibrated demo weights.</b> The frozen model and thresholds from the "
        "evaluation have not been exported yet (outputs/gate_export.json).</p>")
    table = ("<table border=1 cellpadding=6 style='border-collapse:collapse;width:100%'>"
             "<tr><th>field</th><th>value</th><th>status</th><th>score</th><th>why</th></tr>"
             + "".join(rows_html) + "</table>")
    return f"{note}<p>{n_acc} of {len(ev)} fields accepted at a {limit_label[:-7]} error limit.</p>{table}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--replay-only", action="store_true")
    ap.add_argument("--share", action="store_true")
    args = ap.parse_args()
    import gradio as gr

    gate = E.load_gate()

    def run(image, fields, page_id, limit):
        if image is None:
            raise gr.Error("Upload a page first.")
        pid_ = (page_id or "").strip()
        if not pid_.startswith(("sroie_", "cord_", "F0")):       # your own photo: turn it upright first
            import crop as C
            image, _ = C.auto_rotate(image)
        ev, ocr = analyse(image, fields, page_id, args.replay_only)
        crops = []
        for e in ev:
            if e["crop_bbox"]:
                x0, y0, x1, y1 = e["crop_bbox"]
                crops.append((image.crop((x0, y0, x1, y1)), f"{e['field']}: crop re-read {e['crop_value']!r}"))
        return render(ev, limit, gate), crops, ev

    def relimit(ev, limit):
        return render(ev, limit, gate) if ev else ""

    with gr.Blocks(title="Patram checker") as demo:
        gr.Markdown("# Patram checker\nPatram reads the page; independent checks decide whether to trust each "
                    "field: **accept**, **review** or **abstain**. Pick the error rate you can tolerate.")
        with gr.Row():
            with gr.Column():
                img = gr.Image(type="pil", label="Document page")
                fields = gr.Textbox("company,date,address,total", label="Fields to extract (comma-separated)")
                forms = saved_forms()
                mine = saved_examples()
                ex = gr.Dropdown(list(mine) + list(forms), value=None,
                                 label="Or pick a saved example: your own receipts, or a form (no GPU needed)")
                pid = gr.Textbox(label="Saved page id (filled by the example; or type e.g. sroie_test_134 and upload that page)")
                limit = gr.Radio(list(LIMITS), value="2% errors", label="Tolerable error rate")
                btn = gr.Button("Check page", variant="primary")
            with gr.Column():
                out = gr.HTML()
                gal = gr.Gallery(label="Zoomed crops Patram re-read", columns=2)
        def pick(name):
            if not name:
                return None, ""
            from PIL import Image
            if name in mine:
                doc, path = mine[name]
                return Image.open(path).convert("RGB"), doc          # run() turns it upright, as the Kaggle run did
            return Image.open(forms[name]).convert("RGB"), name
        ex.change(pick, [ex], [img, pid])
        state = gr.State([])
        btn.click(run, [img, fields, pid, limit], [out, gal, state])
        limit.change(relimit, [state, limit], out)
    demo.launch(share=args.share)


if __name__ == "__main__":
    main()
