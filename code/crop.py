"""crop.py - find a value on the page with OCR, cut it out, enlarge it.

Used for the cropped re-read: Patram is asked again about only that small zoomed area. If the value
cannot be located, that is itself a warning (the caller records located=False, token_conf=0).

Only Tesseract is used to find positions. Never use SROIE's ground-truth word boxes here: judges'
own documents will not have them.
"""
import re
from dataclasses import dataclass, field

from PIL import Image, ImageOps
from rapidfuzz import fuzz

try:
    import pytesseract
except ImportError:  # keeps the module importable where OCR is not installed
    pytesseract = None

MIN_SCORE = 60            # same cut-off as the game plan
UPSCALE = 2               # receipts are small; Tesseract is much better at 2x
TOTAL_WORDS = ("total", "amount", "payable", "due", "grand", "nett", "net", "inclusive", "incl")
NOT_TOTAL = ("subtotal", "sub total", "change", "cash", "tender", "gst", "tax", "qty", "quantity",
             "discount", "rounding", "item")


@dataclass
class Word:
    text: str
    x0: int
    y0: int
    x1: int
    y1: int
    line: tuple


@dataclass
class CropResult:
    image: Image.Image
    bbox: tuple
    score: float
    line_text: str


@dataclass
class PageOCR:
    """OCR of one page, computed once and shared by all four fields (and the OCR witness)."""
    image: Image.Image
    words: list = field(default_factory=list)
    text: str = ""

    @classmethod
    def run(cls, image, psm=6):
        if pytesseract is None:
            raise RuntimeError("pytesseract is not installed")
        gray = ImageOps.autocontrast(image.convert("L"))
        big = gray.resize((gray.width * UPSCALE, gray.height * UPSCALE), Image.LANCZOS)
        cfg = f"--psm {psm}"
        d = pytesseract.image_to_data(big, config=cfg, output_type=pytesseract.Output.DICT)
        words = []
        for i, t in enumerate(d["text"]):
            if not t.strip() or float(d["conf"][i]) < 0:
                continue
            x0, y0 = d["left"][i] // UPSCALE, d["top"][i] // UPSCALE
            words.append(Word(t.strip(), x0, y0, x0 + d["width"][i] // UPSCALE, y0 + d["height"][i] // UPSCALE,
                              (d["block_num"][i], d["par_num"][i], d["line_num"][i])))
        text = pytesseract.image_to_string(big, config=cfg)
        return cls(image=image, words=words, text=text)

    def line_text(self, ids):
        keys = {self.words[i].line for i in ids}
        return " ".join(w.text for w in self.words if w.line in keys)


def _norm(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()


def _digits(s):
    return re.sub(r"[^0-9.]", "", str(s).replace(",", ""))


def _number(s):
    m = re.findall(r"\d+(?:\.\d+)?", str(s).replace(",", ""))
    return m[-1] if m else None


def _total_candidates(ocr, value):
    """Words that hold the same amount as `value`, or nearly (a near miss is worth re-reading)."""
    want = _number(value)
    if want is None:
        return []
    out = []
    for i, w in enumerate(ocr.words):
        got = _number(w.text)
        if got is None:
            continue
        score = 100.0 if _digits(got) == _digits(want) else fuzz.ratio(_digits(got), _digits(want))
        if score >= 70:
            out.append((i, score))
    return out


def _pick_total(ocr, cands):
    """Prefer an exact amount on a line saying total/payable; avoid cash, change, tax lines."""
    def rank(c):
        i, score = c
        line = ocr.line_text([i]).lower()
        bad = any(k in line for k in NOT_TOTAL)          # "subtotal" must not count as "total"
        stripped = line.replace("subtotal", "").replace("sub total", "")
        good = any(k in stripped for k in TOTAL_WORDS)
        return (score, good and not bad, not bad, good, ocr.words[i].y0)   # later on the page wins ties
    return max(cands, key=rank) if cands else None


def locate(ocr, value, field_name):
    """Return (word_ids, score) for the best place `value` appears, or (None, 0)."""
    if value is None or not str(value).strip():
        return None, 0
    if field_name == "total":
        pick = _pick_total(ocr, _total_candidates(ocr, value))
        return ([pick[0]], pick[1]) if pick else (None, 0)

    target = _norm(value)
    n = max(1, len(target.split()))
    best, hit = 0, None
    for size in sorted({max(1, n - 1), n, n + 1}):
        for s in range(0, len(ocr.words) - size + 1):
            ids = list(range(s, s + size))
            cand = _norm(" ".join(ocr.words[i].text for i in ids))
            score = fuzz.ratio(cand, target)
            if score > best:
                best, hit = score, ids
    return (hit, best) if best >= MIN_SCORE else (None, 0)


def crop_value(image, value, field_name="", ocr=None, pad=0.6, zoom=3, max_side=1800):
    """Find `value` with OCR and return a CropResult with an enlarged crop, or None.

    The total is cropped as a full-width strip so the label (TOTAL / AMOUNT DUE) stays in view
    and Patram reads the right row, not the cash or change row.
    """
    ocr = ocr or PageOCR.run(image)
    ids, score = locate(ocr, value, field_name)
    if not ids:
        return None
    hit = [ocr.words[i] for i in ids]
    x0, y0 = min(w.x0 for w in hit), min(w.y0 for w in hit)
    x1, y1 = max(w.x1 for w in hit), max(w.y1 for w in hit)
    p = int((y1 - y0) * pad) + 8
    if field_name == "total":
        left, right = 0, image.width
    else:
        left, right = max(0, x0 - 4 * p), min(image.width, x1 + 4 * p)
    box = (left, max(0, y0 - p), right, min(image.height, y1 + p))
    if field_name == "total":      # very thin strips make Patram hallucinate: give it some height
        need = int(0.2 * image.width)
        top, bottom = box[1], box[3]
        if bottom - top < need:
            extra = need - (bottom - top)
            box = (left, max(0, top - extra // 2), right, min(image.height, bottom + extra - extra // 2))
    crop = image.convert("RGB").crop(box)
    z = min(zoom, max_side / max(crop.size))
    z = max(z, 1.0)
    crop = crop.resize((int(crop.width * z), int(crop.height * z)), Image.LANCZOS)
    return CropResult(image=crop, bbox=box, score=float(score), line_text=ocr.line_text(ids))


def auto_rotate(image):
    """Turn a sideways or upside-down photo upright: OCR the four rotations, keep the one that reads the most words.

    Only used for your own photos (run_patram.py --images --auto-rotate, and demo uploads). The benchmark pages
    are never rotated, so the frozen results are unchanged. Returns (image, degrees_turned_counter_clockwise)."""
    import pytesseract
    small = image.copy()
    small.thumbnail((1100, 1100))
    best, best_deg = -1.0, 0
    for deg in (0, 90, 180, 270):
        try:
            d = pytesseract.image_to_data(small.rotate(deg, expand=True), config="--psm 6",
                                          output_type=pytesseract.Output.DICT)
        except Exception:
            continue
        score = sum(float(c) for w, c in zip(d["text"], d["conf"])
                    if len(w.strip()) >= 3 and w.strip().isalpha() and float(c) > 50)
        if score > best:
            best, best_deg = score, deg
    if best_deg and best > 0:
        return image.rotate(best_deg, expand=True), best_deg
    return image, 0
