# Patram Review Desk Backend

This FastAPI backend connects the React Review Desk directly to `Patram_Track3_repo/code/` (`cache.py`, `crop.py`, `evidence.py`, `patram.py`, `run_patram.py`, and `outputs/gate_export.json`).

## Run locally (replay + saved data mode, no GPU needed)

```powershell
python -m uvicorn backend.server:app --host 127.0.0.1 --port 8000
```

Then start the frontend (it proxies `/api/*` to `http://127.0.0.1:8000`):

```powershell
npm --prefix frontend run dev
```

In replay mode:
- All 180 saved forms are served live from `Patram_Track3_repo/`.
- Uploading an image with a saved `page_id` (e.g. `F005_hidden`, `sroie_test_134`, `cord_test_071`) runs `evidence.py` + `gate_export.json` against the real saved Patram 1.5-7B outputs immediately.
- Clerk decisions and page flags persist in `backend/data/decisions.json` and `backend/data/page_flags.json` separately from model answers.
- Uploading an unknown receipt without a live GPU model returns HTTP `503` listing the missing requirements — it never fabricates answers and never returns `Accept`.

## Connect live Patram 1.5-7B inference

`bharatgenai/Patram1.5-7B` needs **~14–16 GB VRAM** in `float16` (the repo uses Kaggle T4 × 2). A 6 GB laptop GPU cannot run full `float16` without quantization.

### Option A — Remote GPU server (recommended: Kaggle T4 × 2)

1. On Kaggle (GPU T4 × 2, Internet on, `HF_TOKEN` secret set), install dependencies:
   ```bash
   pip install fastapi uvicorn python-multipart rapidfuzz python-dateutil pytesseract pillow opencv-python-headless scikit-learn scipy "transformers==4.57.6" accelerate einops "pillow<13" "huggingface-hub>=0.34,<1.0"
   apt-get install -y tesseract-ocr
   ```
2. Run the backend with live mode enabled:
   ```bash
   PATRAM_LIVE=1 HF_TOKEN=... uvicorn backend.server:app --host 0.0.0.0 --port 8000
   ```
3. Expose port `8000` with a tunnel and set `PATRAM_REMOTE_URL` when starting your local backend:
   ```powershell
   $env:PATRAM_REMOTE_URL="https://<your-tunnel-url>"
   python -m uvicorn backend.server:app --host 127.0.0.1 --port 8000
   ```
   Every receipt uploaded in the Review Desk UI now runs through the real Patram 1.5-7B model, Tesseract OCR locator, cropped re-reads, and calibrated `gate_export.json` thresholds.

### Option B — Local live mode (requires >= 14–16 GB VRAM for float16)

```powershell
pip install torch transformers==4.57.6 accelerate einops pytesseract opencv-python-headless "huggingface-hub>=0.34,<1.0"
# Install Tesseract OCR binary and ensure `tesseract` is on PATH
$env:HF_TOKEN="hf_..."
$env:PATRAM_LIVE="1"
python -m uvicorn backend.server:app --host 127.0.0.1 --port 8000
```
