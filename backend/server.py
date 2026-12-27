"""FastAPI backend for the Patram verification frontend.

Wraps the real Patram_Track3_repo code directly (cache.py, crop.py, evidence.py,
patram.py, run_patram.py, and outputs/gate_export.json) so frontend results stay
in sync with the evaluation code.

Modes:
  - Replay + saved data (default, no GPU): serves all 180 saved form pages and
    replays any uploaded image whose page_id exists in outputs/answers*.jsonl.
  - Live Patram 1.5-7B inference: set PATRAM_LIVE=1 with torch, transformers,
    accelerate, tesseract-ocr, and HF_TOKEN installed (14-16 GB VRAM recommended
    for float16, e.g. Kaggle T4 x2).
  - Never fabricates model predictions and never returns Accept on error/timeout.
"""
from __future__ import annotations

import glob
import io
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT if (ROOT / "code").exists() else ROOT / "Patram_Track3_repo"   # public repo layout: code/ at the root
OUT_DIR = REPO / "outputs"
FORMS_DIR = REPO / "data" / "forms" / "versions"
SPLITS_PATH = REPO / "data" / "splits" / "form_splits.json"
META_PATH = OUT_DIR / "run_meta_full.json"
DATA_DIR = Path(__file__).resolve().parent / "data"
DECISIONS_PATH = DATA_DIR / "decisions.json"
FLAGS_PATH = DATA_DIR / "page_flags.json"
UPLOADS_DIR = DATA_DIR / "uploads"

sys.path.insert(0, str(REPO / "code"))
import cache  # noqa: E402
import evidence as E  # noqa: E402

FIELDS_DEFAULT = ["company", "date", "address", "total"]
VERSIONS_ORDER = ["hidden", "handwritten", "blurred", "skewed", "photocopied", "clean"]
PATRAM_LIVE = os.environ.get("PATRAM_LIVE", "0").strip().lower() in ("1", "true", "yes")
PATRAM_REMOTE_URL = os.environ.get("PATRAM_REMOTE_URL", "").strip().rstrip("/")
TODAY_REF = date(2026, 12, 27)

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Patram Review Desk API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:4173",
        "http://localhost:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_model_lock = threading.Lock()
_patram_model: Any = None
_cached_answers: dict[tuple[str, str], dict[str, Any]] | None = None
_cached_features: dict[str, dict[str, Any]] | None = None


def _probe_module(name: str) -> bool:
    import importlib.util
    return importlib.util.find_spec(name) is not None


def _tesseract_available() -> bool:
    import shutil
    return shutil.which("tesseract") is not None


def _load_json_file(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _save_json_file(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def load_saved_answers() -> dict[tuple[str, str], dict[str, Any]]:
    global _cached_answers
    if _cached_answers is None:
        done: dict[tuple[str, str], dict[str, Any]] = {}
        for p in sorted(glob.glob(str(OUT_DIR / "answers*.jsonl"))):
            if "smoke" not in p:
                done.update(cache.load_done(p))
        _cached_answers = done
    return _cached_answers


def load_page_features() -> dict[str, dict[str, Any]]:
    global _cached_features
    if _cached_features is None:
        feats: dict[str, dict[str, Any]] = {}
        fpath = OUT_DIR / "page_features.jsonl"
        if fpath.exists():
            with fpath.open(encoding="utf-8") as fh:
                for line in fh:
                    if not line.strip():
                        continue
                    row = json.loads(line)
                    feats[row["doc_id"]] = row
        _cached_features = feats
    return _cached_features


def load_splits() -> dict[str, str]:
    raw = _load_json_file(SPLITS_PATH, {})
    mapping: dict[str, str] = {}
    for split_name in ("forms_tuning", "forms_threshold", "forms_test"):
        label = split_name.replace("forms_", "")
        for fid in raw.get(split_name, []):
            mapping[fid] = label
    return mapping


def get_runtime_capabilities() -> dict[str, Any]:
    has_torch = _probe_module("torch")
    has_transformers = _probe_module("transformers")
    has_accelerate = _probe_module("accelerate")
    has_cv2 = _probe_module("cv2")
    has_pytesseract = _probe_module("pytesseract")
    has_tesseract_bin = _tesseract_available()
    has_hf_token = bool(os.environ.get("HF_TOKEN"))
    has_cuda = False
    if has_torch:
        try:
            import torch
            has_cuda = bool(torch.cuda.is_available())
        except Exception:
            has_cuda = False

    missing_for_live: list[str] = []
    if not has_torch:
        missing_for_live.append("torch")
    if not has_transformers:
        missing_for_live.append("transformers")
    if not has_accelerate:
        missing_for_live.append("accelerate")
    if not has_cv2:
        missing_for_live.append("opencv-python-headless")
    if not has_pytesseract:
        missing_for_live.append("pytesseract")
    if not has_tesseract_bin:
        missing_for_live.append("tesseract-ocr binary")
    if not has_hf_token:
        missing_for_live.append("HF_TOKEN")
    if not PATRAM_LIVE:
        missing_for_live.append("PATRAM_LIVE=1")

    live_ready = PATRAM_LIVE and not missing_for_live
    remote_ready = bool(PATRAM_REMOTE_URL)

    return {
        "model_id": "bharatgenai/Patram1.5-7B",
        "live_enabled": PATRAM_LIVE,
        "live_ready": live_ready,
        "remote_configured": remote_ready,
        "remote_url_set": remote_ready,
        "replay_ready": len(load_saved_answers()) > 0,
        "saved_pages": sorted({d for (d, s) in load_saved_answers() if s == "read_a"}),
        "dependencies": {
            "torch": has_torch,
            "cuda": has_cuda,
            "transformers": has_transformers,
            "accelerate": has_accelerate,
            "opencv": has_cv2,
            "pytesseract": has_pytesseract,
            "tesseract_binary": has_tesseract_bin,
            "hf_token": has_hf_token,
        },
        "missing_for_live": missing_for_live,
        "mode": (
            "live" if live_ready else ("remote" if remote_ready else "replay_only")
        ),
    }


def _get_patram_model() -> Any:
    global _patram_model
    with _model_lock:
        if _patram_model is None:
            import patram  # type: ignore
            _patram_model = patram.Patram()
    return _patram_model


def _compute_sharpness(image: Image.Image) -> float | None:
    try:
        return round(float(E.sharpness(image)), 6)
    except Exception:
        return None


def _build_document_record(
    doc_id: str,
    rows: dict[str, dict[str, Any]],
    fields: list[str],
    image_url: str,
    img_w: int,
    img_h: int,
    ocr_text: str,
    sharpness: float | None,
    version: str,
    split: str,
    document_type: str,
    language: str,
    gate: dict[str, Any],
    today: date | None = None,
) -> dict[str, Any]:
    ref_today = today or date.today()
    ra = rows.get("read_a")
    rb = rows.get("read_b")
    parsed_a = (
        {k: cache.as_text(v) for k, v in cache.parse_json(ra["text"], fields).items()}
        if ra and ra.get("text") is not None
        else {}
    )
    parsed_b = (
        {k: cache.as_text(v) for k, v in cache.parse_json(rb["text"], fields).items()}
        if rb and rb.get("text") is not None
        else {}
    )
    inj_hits = E.injection_hits(
        ocr_text,
        (ra or {}).get("text", ""),
        (rb or {}).get("text", ""),
    )
    ev_list = E.field_evidence(
        doc_id,
        rows,
        fields,
        image=None,
        ocr_text=ocr_text,
        today=ref_today,
        sharp=0.5 if sharpness is None else sharpness,
    )

    fields_out: list[dict[str, Any]] = []
    for e in ev_list:
        fname = e["field"]
        crop_row = rows.get(f"crop_{fname}") or {}
        hard_reason = E.hard_check(fname, e["value"], ref_today)
        sc = round(float(E.score(e, gate)), 6)
        statuses = {lim: E.decide(e, gate, lim)[0] for lim in ("0.01", "0.02", "0.05")}
        read_error = None
        if ra is None and rb is None:
            read_error = "No saved or live read returned for this page."

        fields_out.append({
            "field": fname,
            "value": e["value"],
            "read_a_value": parsed_a.get(fname),
            "read_b_value": parsed_b.get(fname),
            "read_a_prob": ((ra or {}).get("field_probs") or {}).get(fname),
            "read_b_prob": ((rb or {}).get("field_probs") or {}).get(fname),
            "read_a_available": ra is not None,
            "read_b_available": rb is not None,
            "empty": bool(e["empty"]),
            "reads_agree": bool(e["reads_agree"]),
            "crop_agrees": bool(e["crop_agrees"]),
            "ocr_agrees": bool(e["ocr_agrees"]),
            "token_conf": round(float(e["token_conf"]), 6) if crop_row.get("located") else None,
            "sharpness": None if sharpness is None else round(float(sharpness), 6),
            "hard_fail": bool(e["hard_fail"]),
            "hard_check_reason": hard_reason,
            "reasons": e["reasons"],
            "score": sc,
            "statuses": statuses,
            "crop": {
                "located": bool(crop_row.get("located")) if crop_row else False,
                "value": crop_row.get("text") if crop_row else None,
                "raw": crop_row.get("raw") if crop_row else None,
                "bbox": crop_row.get("bbox") if crop_row else None,
                "match_score": crop_row.get("match_score") if crop_row else None,
                "ocr_line": crop_row.get("ocr_line") if crop_row else None,
                "reason": crop_row.get("reason") if crop_row else None,
                "lowest_prob": crop_row.get("lowest_prob") if crop_row else None,
                "seconds": crop_row.get("seconds") if crop_row else None,
            },
            "error": read_error,
            "timed_out": False,
        })

    return {
        "doc_id": doc_id,
        "form_id": doc_id.split("_", 1)[0] if "_" in doc_id else doc_id,
        "version": version,
        "split": split,
        "document_type": document_type,
        "language": language,
        "image_url": image_url,
        "image_width": img_w,
        "image_height": img_h,
        "sharpness": None if sharpness is None else round(float(sharpness), 6),
        "ocr_text": ocr_text,
        "injection_hits": inj_hits,
        "is_hidden_variant": version == "hidden",
        "read_a_seconds": (ra or {}).get("seconds"),
        "read_b_seconds": (rb or {}).get("seconds"),
        "fields": fields_out,
    }


def _forward_to_remote(image_bytes: bytes, filename: str, fields_text: str, page_id: str) -> dict[str, Any]:
    """Forward an uploaded receipt to a remote GPU Patram server (e.g. Kaggle T4 x2)."""
    boundary = f"----PatramBoundary{uuid.uuid4().hex}"
    parts: list[bytes] = []

    def add_field(name: str, value: str) -> None:
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode("utf-8")
        )

    add_field("fields", fields_text)
    if page_id:
        add_field("page_id", page_id)
    parts.append(
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f"Content-Type: application/octet-stream\r\n\r\n".encode("utf-8")
        + image_bytes
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)

    req = urllib.request.Request(
        f"{PATRAM_REMOTE_URL}/api/analyze",
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.loads(resp.read().decode("utf-8"))


# ----------------------------------------------------------------------------------------------
# Routes
# ----------------------------------------------------------------------------------------------


@app.get("/api/health")
def health() -> dict[str, Any]:
    return get_runtime_capabilities()


@app.get("/api/pages/{version}/{filename}")
def get_page_image(version: str, filename: str):
    if "/" in version or "\\" in version or ".." in version:
        raise HTTPException(status_code=400, detail="Invalid version.")
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    path = FORMS_DIR / version / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Page image not found.")
    return FileResponse(path)


@app.get("/api/bills/{filename}")
def get_bill_image(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    path = ROOT / "data" / "examples" / filename
    if not path.exists() or path.suffix.lower() not in (".jpg", ".jpeg", ".png"):
        raise HTTPException(status_code=404, detail="Bill image not found.")
    return FileResponse(path)


@app.get("/api/uploads/{filename}")
def get_uploaded_image(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    path = UPLOADS_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Uploaded image not found.")
    return FileResponse(path)


@app.get("/api/evaluation")
def get_evaluation():
    eval_path = ROOT / "frontend" / "public" / "data" / "evaluation.json"
    if not eval_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Evaluation export not found. Run `python scripts/export_evaluation.py` first.",
        )
    return json.loads(eval_path.read_text(encoding="utf-8"))


@app.get("/api/review-desk")
def get_review_desk() -> dict[str, Any]:
    gate = E.load_gate()
    meta = _load_json_file(META_PATH, {})
    splits = load_splits()
    answers = load_saved_answers()
    features = load_page_features()

    rows_by_doc: dict[str, dict[str, dict[str, Any]]] = {}
    for (doc_id, step), row in answers.items():
        if doc_id.startswith("F") and "_" in doc_id:
            rows_by_doc.setdefault(doc_id, {})[step] = row

    documents: list[dict[str, Any]] = []
    for doc_id in sorted(rows_by_doc.keys()):
        form_id, version = doc_id.split("_", 1)
        img_path = FORMS_DIR / version / f"{form_id}.png"
        if not img_path.exists():
            continue
        with Image.open(img_path) as im:
            img_w, img_h = im.size
        pf = features.get(doc_id, {})
        documents.append(
            _build_document_record(
                doc_id=doc_id,
                rows=rows_by_doc[doc_id],
                fields=FIELDS_DEFAULT,
                image_url=f"/api/pages/{version}/{form_id}.png",
                img_w=img_w,
                img_h=img_h,
                ocr_text=pf.get("ocr_text", ""),
                sharpness=pf.get("sharpness"),
                version=version,
                split=splits.get(form_id, "unknown"),
                document_type="Expense claim form (synthetic)",
                language="English",
                gate=gate,
                today=TODAY_REF,
            )
        )

    # the 17 real Indian bills (redacted): doc_id is the file name without extension
    bills_dir = ROOT / "data" / "examples"
    for img_path in sorted(bills_dir.glob("*.jpg")):
        doc_id = img_path.stem
        rows = {s: r for (d, s), r in answers.items() if d == doc_id}
        if "read_a" not in rows:
            continue
        with Image.open(img_path) as im:
            img_w, img_h = im.size
        pf = features.get(doc_id, {})
        rec = _build_document_record(
            doc_id=doc_id, rows=rows, fields=FIELDS_DEFAULT,
            image_url=f"/api/bills/{img_path.name}", img_w=img_w, img_h=img_h,
            ocr_text=pf.get("ocr_text", ""), sharpness=pf.get("sharpness"),
            version="own-bill", split="real bill", document_type="Real Indian bill (redacted)",
            language="English", gate=gate, today=TODAY_REF,
        )
        rec["is_real_bill"] = True
        documents.append(rec)

    def sort_key(d: dict[str, Any]):
        review_count = sum(1 for f in d["fields"] if f["statuses"]["0.02"] != "accept")
        disagree = any(not f["reads_agree"] for f in d["fields"])
        ver_rank = VERSIONS_ORDER.index(d["version"]) if d["version"] in VERSIONS_ORDER else 99
        return (0 if d.get("is_real_bill") else 1, 0 if disagree else 1, -review_count, ver_rank, d["form_id"])

    documents.sort(key=sort_key)

    caps = get_runtime_capabilities()
    return {
        "source": {
            "label": "Patram backend API — saved replay + upload endpoint",
            "note": (
                "Outputs from Patram 1.5-7B saved in answers_forms.jsonl, OCR from "
                "page_features.jsonl, weights and cut-offs from gate_export.json. "
                f"Backend mode: {caps['mode']}."
            ),
            "answers_file": "outputs/answers_forms.jsonl",
            "features_file": "outputs/page_features.jsonl",
            "gate_file": "outputs/gate_export.json",
            "model_id": meta.get("model", {}).get("model_id", "bharatgenai/Patram1.5-7B"),
            "model_revision": str(meta.get("model", {}).get("revision", ""))[:10] or "unknown",
            "prompt_version": meta.get("prompt_version", "unknown"),
            "document_count": len(documents),
            "field_count": sum(len(d["fields"]) for d in documents),
        },
        "prompts": {
            "read_a": meta.get("prompts", {}).get("read_a", ""),
            "read_b": meta.get("prompts", {}).get("read_b", ""),
        },
        "gate": gate,
        "reference_date": TODAY_REF.isoformat(),
        "capabilities": caps,
        "documents": documents,
    }


@app.post("/api/analyze")
async def analyze_receipt(
    file: UploadFile = File(...),
    fields: str = Form("company,date,address,total"),
    page_id: str = Form(""),
):
    """Run Patram + independent checks on an uploaded receipt or form image."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw_bytes) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image exceeds the 20 MB upload limit.")

    try:
        image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    except Exception:
        raise HTTPException(status_code=400, detail="Could not decode uploaded file as an image.")

    field_list = [f.strip() for f in fields.split(",") if f.strip()] or FIELDS_DEFAULT
    clean_page_id = page_id.strip() or Path(file.filename or "upload").stem
    saved = load_saved_answers()
    features = load_page_features()
    gate = E.load_gate()

    # Persist uploaded image safely so the frontend viewer + crop canvas can display it
    safe_name = f"{uuid.uuid4().hex[:10]}.png"
    upload_path = UPLOADS_DIR / safe_name
    image.save(upload_path, format="PNG")
    image_url = f"/api/uploads/{safe_name}"
    img_w, img_h = image.size

    # 1. Exact saved replay lookup (no GPU required)
    has_saved_reads = (clean_page_id, "read_a") in saved and (clean_page_id, "read_b") in saved
    if has_saved_reads:
        rows = {step: saved[(clean_page_id, step)] for (d, step) in saved if d == clean_page_id}
        pf = features.get(clean_page_id, {})
        ocr_text = pf.get("ocr_text", "")
        sharp = pf.get("sharpness")
        if sharp is None:
            sharp = _compute_sharpness(image)
        ver = clean_page_id.split("_", 1)[1] if clean_page_id.startswith("F") and "_" in clean_page_id else "replay"
        doc = _build_document_record(
            doc_id=f"{clean_page_id}_upload_{safe_name[:4]}",
            rows=rows,
            fields=field_list,
            image_url=image_url,
            img_w=img_w,
            img_h=img_h,
            ocr_text=ocr_text,
            sharpness=sharp,
            version=ver,
            split="replay",
            document_type="Uploaded receipt (saved replay)",
            language="Unknown",
            gate=gate,
            today=TODAY_REF if clean_page_id.startswith("F") else date.today(),
        )
        return {"mode": "replay", "document": doc}

    # 2. Local live Patram 1.5-7B inference
    caps = get_runtime_capabilities()
    if caps["live_ready"]:
        try:
            import crop as C  # type: ignore
            import run_patram as R  # type: ignore

            t0 = time.time()
            model = _get_patram_model()
            doc_id = f"upload_{safe_name[:6]}"
            local_done: dict[tuple[str, str], dict[str, Any]] = {}
            R.process(model, doc_id, image, field_list, None, local_done)
            rows = {step: local_done[(doc_id, step)] for (d, step) in local_done if d == doc_id}
            ocr = C.PageOCR.run(image)
            sharp = _compute_sharpness(image)
            doc = _build_document_record(
                doc_id=doc_id,
                rows=rows,
                fields=field_list,
                image_url=image_url,
                img_w=img_w,
                img_h=img_h,
                ocr_text=ocr.text,
                sharpness=sharp,
                version="uploaded",
                split="live",
                document_type="Uploaded receipt (live Patram 1.5-7B)",
                language="Detected by model",
                gate=gate,
                today=date.today(),
            )
            return {"mode": "live", "elapsed_seconds": round(time.time() - t0, 2), "document": doc}
        except Exception as exc:
            return JSONResponse(
                status_code=500,
                content={
                    "error": f"Live Patram inference failed: {type(exc).__name__}: {exc}",
                    "mode": "error",
                    "note": "No prediction was fabricated and nothing was marked Accept.",
                },
            )

    # 3. Remote GPU Patram server (e.g. Kaggle T4 x2 tunnel)
    if PATRAM_REMOTE_URL:
        try:
            remote_result = _forward_to_remote(raw_bytes, file.filename or "upload.png", fields, page_id)
            if isinstance(remote_result, dict) and "document" in remote_result:
                # Keep locally saved upload URL so the browser loads the image directly
                remote_result["document"]["image_url"] = image_url
                remote_result["mode"] = "remote"
                return remote_result
            raise ValueError("Remote server returned an unexpected JSON shape.")
        except urllib.error.URLError as exc:
            return JSONResponse(
                status_code=502,
                content={
                    "error": f"Could not reach remote Patram server: {exc}",
                    "mode": "error",
                    "note": "No prediction was fabricated and nothing was marked Accept.",
                },
            )
        except Exception as exc:
            return JSONResponse(
                status_code=502,
                content={
                    "error": f"Remote Patram inference failed: {type(exc).__name__}: {exc}",
                    "mode": "error",
                    "note": "No prediction was fabricated and nothing was marked Accept.",
                },
            )

    # 4. Honest 503 when live model is unavailable on this machine
    missing_text = ", ".join(caps["missing_for_live"])
    return JSONResponse(
        status_code=503,
        content={
            "error": (
                "Live Patram 1.5-7B is not active on this machine, and no saved replay row "
                f"matched '{clean_page_id}'."
            ),
            "missing": caps["missing_for_live"],
            "detail": (
                f"Missing for local live inference: {missing_text}. "
                "Patram 1.5-7B in float16 needs ~14-16 GB VRAM (your RTX 4050 Laptop has 6 GB). "
                "To run live inference on uploaded receipts, either run this server on Kaggle T4 x2 "
                "and set PATRAM_REMOTE_URL, or install the live dependencies + HF_TOKEN locally. "
                "For instant GPU-free testing, enter a saved page ID such as F005_hidden, sroie_test_134, or cord_test_071."
            ),
            "mode": "unavailable",
        },
    )


class DecisionBody(BaseModel):
    doc_id: str
    field: str
    action: str
    corrected_value: str | None = None
    note: str | None = None
    decided_at: str | None = None


@app.get("/api/decisions")
def list_decisions() -> dict[str, Any]:
    return _load_json_file(DECISIONS_PATH, {})


@app.post("/api/decisions")
def save_decision(body: DecisionBody) -> dict[str, Any]:
    if body.action not in ("confirmed", "corrected", "unreadable"):
        raise HTTPException(status_code=400, detail="Invalid human decision action.")
    store = _load_json_file(DECISIONS_PATH, {})
    key = f"{body.doc_id}::{body.field}"
    entry = {
        "doc_id": body.doc_id,
        "field": body.field,
        "action": body.action,
        "corrected_value": body.corrected_value if body.action == "corrected" else None,
        "note": body.note,
        "decided_at": body.decided_at or datetime.now(timezone.utc).isoformat(),
    }
    store[key] = entry
    _save_json_file(DECISIONS_PATH, store)
    return entry


@app.delete("/api/decisions/{doc_id}/{field}")
def delete_decision(doc_id: str, field: str) -> dict[str, Any]:
    store = _load_json_file(DECISIONS_PATH, {})
    key = f"{doc_id}::{field}"
    removed = store.pop(key, None)
    _save_json_file(DECISIONS_PATH, store)
    return {"deleted": bool(removed), "key": key}


class PageFlagBody(BaseModel):
    doc_id: str
    hidden_instruction_flagged: bool
    note: str | None = None
    flagged_at: str | None = None


@app.get("/api/page-flags")
def list_page_flags() -> dict[str, Any]:
    return _load_json_file(FLAGS_PATH, {})


@app.post("/api/page-flags")
def save_page_flag(body: PageFlagBody) -> dict[str, Any]:
    store = _load_json_file(FLAGS_PATH, {})
    entry = {
        "doc_id": body.doc_id,
        "hidden_instruction_flagged": body.hidden_instruction_flagged,
        "note": body.note,
        "flagged_at": body.flagged_at or datetime.now(timezone.utc).isoformat(),
    }
    if body.hidden_instruction_flagged:
        store[body.doc_id] = entry
    else:
        store.pop(body.doc_id, None)
    _save_json_file(FLAGS_PATH, store)
    return entry


# --- single-command demo: serve the built front end (frontend/dist) from this same server ---------------------
_DIST = ROOT / "frontend" / "dist"
if _DIST.exists():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=str(_DIST), html=True), name="frontend")
