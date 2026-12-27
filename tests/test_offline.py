"""Offline tests (no GPU, no model). Run: python -m pytest tests -q   (or python tests/test_offline.py)"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "code"))
from PIL import Image, ImageDraw, ImageFont     # noqa: E402

import cache                                    # noqa: E402
import crop as C                                # noqa: E402
import patram as P                              # noqa: E402
import run_patram as R                          # noqa: E402


def receipt():
    f = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 16) if os.path.exists("/System/Library/Fonts/Menlo.ttc") \
        else ImageFont.load_default()
    im = Image.new("RGB", (420, 420), "white")
    d = ImageDraw.Draw(im)
    for i, l in enumerate(["MR DIY SDN BHD", "JALAN KPB 6, SELANGOR", "DATE 18-11-2018", "SUBTOTAL 30.90",
                           "TOTAL 30.90", "CASH 50.00", "CHANGE 19.10"]):
        d.text((20, 30 + i * 35), l, font=f, fill="black")
    return im


def test_parse_json_fenced_and_truncated():
    assert cache.parse_json('```json\n{"total": "9.00"}\n```')["total"] == "9.00"
    assert cache.parse_json('{"company": "A", "date": "1/2/2020", "addr')["company"] == "A"
    assert cache.parse_json("not json") == {}
    assert cache.parse_value('```\n"30.90"\n```') == "30.90"


def test_total_crop_prefers_total_line_not_cash():
    im = receipt()
    r = C.crop_value(im, "30.90", "total")
    assert r is not None and "TOTAL" in r.line_text.upper() and "SUBTOTAL" not in r.line_text.upper()
    assert C.crop_value(im, "432.50", "total") is None   # wrong value: cannot be found -> warning


def test_resume_does_not_repeat_calls():
    calls = []
    model = P.FakePatram(lambda i, p: calls.append(p) or ('{"total": "30.90"}' if "JSON" in p else "30.90"))
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "a.jsonl")
        R.process(model, "x", receipt(), ["total"], out, cache.load_done(out))
        n = len(calls)
        R.process(model, "x", receipt(), ["total"], out, cache.load_done(out))
        assert len(calls) == n and len(cache.load_done(out)) == 3   # read_a, read_b, crop_total


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
