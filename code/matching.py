
import re
from dateutil import parser
from rapidfuzz import fuzz

EMPTY = {
    "", "null", "none", "unclear",
    "i don't know"
}

def is_empty(v):
    return v is None or str(v).strip().lower() in EMPTY

def norm(field, v):

    if is_empty(v):
        return None

    v = str(v).strip()

    if field == "total":
        nums = re.findall(r"\d+(?:\.\d+)?", v.replace(",", ""))
        return f"{float(nums[-1]):.2f}" if nums else None

    if field == "date":
        try:
            return parser.parse(v, dayfirst=True).date().isoformat()
        except (ValueError, OverflowError):
            return v.lower()

    return re.sub(r"[^a-z0-9]+", " ", v.lower()).strip()


def same(field, a, b):

    a = norm(field, a)
    b = norm(field, b)

    if a is None or b is None:
        return False

    if field == "address":
        return fuzz.ratio(a, b) >= 95

    return a == b
