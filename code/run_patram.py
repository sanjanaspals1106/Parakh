"""run_patram.py - run Patram on a set of pages and save every answer to outputs/answers.jsonl.

Works on ANY folder of images and ANY list of field names (judges bring their own documents):

    python code/run_patram.py --images my_docs/ --fields vendor,invoice_date,amount
    python code/run_patram.py --source sroie_tuning                  # fixed page list from page_splits.json
    python code/run_patram.py --source sroie_test --shard 1/2        # first half, for the second Kaggle account

Per page it makes up to 2 + len(fields) calls: read_a, read_b, then one cropped re-read per field.
Calls already in the output file are skipped, so a stopped notebook resumes where it left off.
Needs a GPU (2x T4) unless --backend fake is used (smoke test only).
"""
import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import cache                                    # noqa: E402
import patram as P                              # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_FIELDS = ["company", "date", "address", "total"]
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp")


# ----------------------------------------------------------------------------------------------
# Where the pages come from. doc_id naming is shared with the evaluation code:
#   sroie_train_262, sroie_test_193, cord_test_072, or the file name without extension.
# ----------------------------------------------------------------------------------------------
def doc_id_for(source_name, split, idx):
    return f"{source_name}_{split}_{idx:03d}"


def iter_folder(folder, ids_file=None, auto_rotate=False):
    names = sorted(f for f in os.listdir(folder) if f.lower().endswith(IMAGE_EXT))
    if ids_file:
        keep = {l.strip() for l in open(ids_file) if l.strip()}
        names = [n for n in names if os.path.splitext(n)[0] in keep]
    from PIL import Image

    def load(p):
        im = Image.open(p).convert("RGB")
        if auto_rotate:                 # your own photos only: turn sideways pages upright
            import crop as C
            im, deg = C.auto_rotate(im)
            if deg:
                print(f"  (turned {os.path.basename(p)} by {deg} degrees)")
        return im
    for n in names:
        yield os.path.splitext(n)[0], (lambda p=os.path.join(folder, n): load(p))


def iter_forms(forms_dir):
    """All six versions of every form, doc_id = F007_blurred (the layout make_forms.py writes)."""
    from PIL import Image
    versions = ["clean", "blurred", "skewed", "photocopied", "handwritten", "hidden"]
    fids = sorted(f[:-4] for f in os.listdir(os.path.join(forms_dir, "clean")) if f.endswith(".png"))
    for fid in fids:
        for v in versions:
            yield f"{fid}_{v}", (lambda p=os.path.join(forms_dir, v, fid + ".png"): Image.open(p).convert("RGB"))


def iter_source(source, splits_path):
    """Yield (doc_id, loader) for a named page list. Images are loaded lazily, one at a time."""
    from datasets import load_dataset
    splits = json.load(open(splits_path))
    if source.startswith("sroie_"):
        ds_name, split = "jsdnrs/ICDAR2019-SROIE", ("test" if source in ("sroie_test", "sroie_test2") else "train")
        prefix = "sroie"
    elif source == "cord_test":
        ds_name, split, prefix = "naver-clova-ix/cord-v2", "test", "cord"
    else:
        raise SystemExit(f"unknown source {source}; pick sroie_tuning, sroie_threshold, sroie_test, sroie_test2, cord_test")
    ds = load_dataset(ds_name, split=split)
    for idx in splits[source]:
        yield doc_id_for(prefix, split, idx), (lambda i=idx: ds[i]["image"].convert("RGB"))


# ----------------------------------------------------------------------------------------------
# One page
# ----------------------------------------------------------------------------------------------
def first_value(row, fields):
    """Parsed {field: value} from a read row, or {}."""
    return {k: cache.as_text(v) for k, v in cache.parse_json(row["text"], fields).items()} if row else {}


def process(model, doc_id, image, fields, out_path, done, steps=("read_a", "read_b", "crop"),
            log=print):
    """Run all steps for one page. Returns the new rows (already saved to out_path if out_path)."""
    import crop as C
    rows, prompt_ver = [], P.prompt_version(tuple(fields))

    def record(step, text, low, extra=None):
        row = {"doc_id": doc_id, "step": step, "text": text, "lowest_prob": low,
               "prompt_version": prompt_ver}
        row.update(extra or {})
        rows.append(row)
        done[(doc_id, step)] = row
        if out_path:
            cache.save(out_path, row)
        return row

    for step in ("read_a", "read_b"):
        if step in steps and (doc_id, step) not in done:
            t = time.time()
            text, low, per_field = model.ask(image, P.build_prompt(step, fields), P.max_tokens(step))
            record(step, text, low, {"field_probs": per_field, "seconds": round(time.time() - t, 2)})

    if "crop" in steps:
        a = first_value(done.get((doc_id, "read_a")), fields)
        b = first_value(done.get((doc_id, "read_b")), fields)
        todo = [f for f in fields if (doc_id, f"crop_{f}") not in done]
        ocr = C.PageOCR.run(image) if todo else None
        for f in todo:
            step = f"crop_{f}"
            value = a.get(f)
            from matching import is_empty
            if is_empty(value):
                value = b.get(f)
            if is_empty(value):   # nothing to look for: an empty answer is already a warning
                record(step, "", 0.0, {"located": False, "reason": "no value to locate", "seconds": 0})
                continue
            res = C.crop_value(image, value, f, ocr=ocr)
            if res is None:       # could not find the value on the page: treated as not agreeing
                record(step, "", 0.0, {"located": False, "reason": "value not found by OCR",
                                       "searched_for": value, "seconds": 0})
                continue
            t = time.time()
            text, low, _ = model.ask(res.image, P.build_prompt(step, fields), P.max_tokens(step))
            raw = cache.parse_value(text)
            if f == "total":      # the crop was transcribed as a line; keep the number nearest read_a's value
                text = cache.closest_number(text, value)
            else:
                text = raw
            record(step, text, low,
                   {"raw": raw, "located": True, "bbox": list(res.bbox), "match_score": round(res.score, 1),
                    "searched_for": value, "ocr_line": res.line_text,
                    "seconds": round(time.time() - t, 2)})
    return rows


def write_meta(path, model, fields):
    meta = {"model": model.meta(), "prompt_version": P.prompt_version(tuple(fields)),
            "fields": fields, "prompts": {s: P.build_prompt(s, fields) for s in ("read_a", "read_b")}
            | {"crop_example": P.build_prompt("crop_" + fields[0], fields)},
            "max_new_tokens": {"read": 320, "crop": 48, "crop_address": 120}}
    with open(path, "w") as f:
        json.dump(meta, f, indent=2)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--images", help="folder of images (doc_id = file name without extension)")
    src.add_argument("--source", help="sroie_tuning | sroie_threshold | sroie_test | sroie_test2 | cord_test")
    src.add_argument("--forms-dir", help="folder made by make_forms.py (has clean/, blurred/, ... subfolders)")
    ap.add_argument("--auto-rotate", action="store_true", help="with --images: turn sideways photos upright first")
    ap.add_argument("--ids-file", help="with --images: text file of doc_ids to keep, one per line")
    ap.add_argument("--fields", default=",".join(DEFAULT_FIELDS), help="comma-separated field names")
    ap.add_argument("--out", default=os.path.join(ROOT, "outputs", "answers.jsonl"))
    ap.add_argument("--splits", default=os.path.join(ROOT, "data", "splits", "page_splits.json"))
    ap.add_argument("--shard", default="0/1", help="k/n: do pages k, k+n, k+2n... (split between two accounts)")
    ap.add_argument("--steps", default="read_a,read_b,crop", help="subset of read_a,read_b,crop")
    ap.add_argument("--limit", type=int, default=0, help="stop after this many pages (0 = all)")
    ap.add_argument("--backend", default="patram", choices=["patram", "fake"])
    args = ap.parse_args()

    fields = [f.strip() for f in args.fields.split(",") if f.strip()]
    k, n = map(int, args.shard.split("/"))
    steps = tuple(args.steps.split(","))
    if args.images:
        pages = iter_folder(args.images, args.ids_file, args.auto_rotate)
    elif args.forms_dir:
        pages = iter_forms(args.forms_dir)
    else:
        pages = iter_source(args.source, args.splits)

    model = P.Patram() if args.backend == "patram" else P.FakePatram()
    done = cache.load_done(args.out)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    write_meta(os.path.join(os.path.dirname(os.path.abspath(args.out)), "run_meta.json"), model, fields)

    count, t0, errors = 0, time.time(), []
    for i, (doc_id, load) in enumerate(pages):
        if i % n != k:
            continue
        if args.limit and count >= args.limit:
            break
        want = [s for s in ("read_a", "read_b") if s in steps]
        want += [f"crop_{f}" for f in fields] if "crop" in steps else []
        if all((doc_id, s) in done for s in want):
            continue
        try:
            process(model, doc_id, load(), fields, args.out, done, steps)
        except Exception as e:      # one bad page must not stop an overnight job
            errors.append({"doc_id": doc_id, "error": f"{type(e).__name__}: {e}"})
            print(f"[{doc_id}] FAILED: {errors[-1]['error']}")
            with open(os.path.join(os.path.dirname(os.path.abspath(args.out)), "errors.jsonl"), "a") as f:
                f.write(json.dumps(errors[-1]) + "\n")
            try:
                import torch
                torch.cuda.empty_cache()
            except Exception:
                pass
            continue
        count += 1
        print(f"[{count}] {doc_id} done  ({(time.time() - t0) / count:.1f}s/page)", flush=True)
    print(f"finished: {count} pages, {len(errors)} failed (re-run the same command to retry them)")


if __name__ == "__main__":
    main()
