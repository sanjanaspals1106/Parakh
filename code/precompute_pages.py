"""precompute_pages.py - OCR text and sharpness for every page, saved to outputs/page_features.jsonl.

evaluate.py needs these for the OCR witness and the sharpness signal, but must run without images or a GPU. Run once
(needs Tesseract and the public datasets); the small output file is committed. Resumes if stopped.

    python code/precompute_pages.py
"""
import json
import os

import crop as C
import data as D
import evidence as E

OUT = os.path.join(D.ROOT, "outputs", "page_features.jsonl")


def images():
    from datasets import load_dataset
    from PIL import Image
    sroie, cord = load_dataset("jsdnrs/ICDAR2019-SROIE"), load_dataset("naver-clova-ix/cord-v2", split="test")
    for ids in D.page_sets().values():
        for d in ids:
            if d.startswith("sroie"):
                _, split, i = d.split("_")
                yield d, (lambda s=split, i=int(i): sroie[s][i]["image"].convert("RGB"))
            elif d.startswith("cord"):
                yield d, (lambda i=int(d.split("_")[-1]): cord[i]["image"].convert("RGB"))
            else:
                fid, v = d.split("_")
                yield d, (lambda p=os.path.join(D.ROOT, "data", "forms", "versions", v, fid + ".png"): Image.open(p).convert("RGB"))


def example_images():
    """Your own bills in data/examples/ (doc_id = file name without extension)."""
    from PIL import Image
    import glob
    for path in sorted(glob.glob(os.path.join(D.ROOT, "data", "examples", "*.jpg"))):
        yield os.path.splitext(os.path.basename(path))[0], (lambda p=path: Image.open(p).convert("RGB"))


def main():
    done = set()
    if os.path.exists(OUT):
        done = {json.loads(l)["doc_id"] for l in open(OUT) if l.strip()}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    n = 0
    with open(OUT, "a") as f:
        import itertools
        for doc_id, load in itertools.chain(images(), example_images()):
            if doc_id in done:
                continue
            im = load()
            f.write(json.dumps({"doc_id": doc_id, "ocr_text": C.PageOCR.run(im).text,
                                "sharpness": E.sharpness(im)}) + "\n")
            f.flush()
            n += 1
            if n % 25 == 0:
                print(n, "pages", flush=True)
    print("done:", n, "new pages")


if __name__ == "__main__":
    main()
