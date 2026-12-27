"""smoke_test.py - FIRST thing to run on the GPU. Checks the three things not yet proven on Kaggle:
loading, the answer text, and token probabilities; then times five calls.

    python code/smoke_test.py path/to/receipt.jpg
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image                      # noqa: E402

import cache                               # noqa: E402
import patram as P                         # noqa: E402

fields = ["company", "date", "address", "total"]
image = Image.open(sys.argv[1]).convert("RGB")
t = time.time()
model = P.Patram()
print(f"loaded in {time.time() - t:.0f}s  meta={model.meta()}")
times = []
for i in range(5):
    t = time.time()
    text, low, per_field = model.ask(image, P.build_prompt("read_a", fields), P.max_tokens("read_a"))
    times.append(time.time() - t)
    if i == 0:
        print("RAW:", repr(text))
        print("PARSED:", cache.parse_json(text, fields))
        print("lowest_prob:", low, "(None means scores were unavailable: tell Claude)")
        print("per-field probs:", per_field, "(empty = per-field mapping failed; global value still usable)")
print(f"seconds per call: {[round(x, 1) for x in times]}  mean {sum(times) / len(times):.1f}")
