"""Renovision AI service: open-source room scanning on your own computer.

Models (downloaded once from Hugging Face, then cached):
- Grounding DINO (IDEA-Research/grounding-dino-base): open-vocabulary object
  detection; finds furniture, doors and windows from text prompts.
- Depth Anything V2 Metric Indoor (depth-anything/Depth-Anything-V2-Metric-
  Indoor-Base-hf): depth in metres for every pixel, trained on indoor scenes.

Pipeline for the first photo:
  metric depth → 3D point cloud → RANSAC floor plane → room box (walls)
  → each detected object's 3D position → designer coordinates.
Objects seen only in the other photos are added for the user to place.

Run with ./run.sh, then the website calls POST http://localhost:8000/scan.
"""

from __future__ import annotations

import asyncio
import io
import json
import math
import os
import threading
import traceback

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from PIL import ExifTags, Image, ImageOps

import geometry

DETECTOR_ID = os.environ.get("DETECTOR_MODEL", "IDEA-Research/grounding-dino-base")
DEPTH_ID = os.environ.get(
    "DEPTH_MODEL", "depth-anything/Depth-Anything-V2-Metric-Indoor-Base-hf"
)
DETECTION_THRESHOLD = float(os.environ.get("DETECTION_THRESHOLD", "0.3"))
MAX_SIDE = 1024
DEFAULT_FOCAL_35MM = 26  # typical phone main camera (about 69° wide)

# Text prompt → catalog items (first one that exists in the room type).
PROMPTS = {
    "bed": ["Bed", "Single bed"],
    "sofa": ["Sofa"],
    "armchair": ["Armchair"],
    "office chair": ["Office chair", "Dining chair"],
    "chair": ["Dining chair", "Office chair", "Armchair"],
    "bar stool": ["Bar stool", "Dining chair"],
    "bench": ["Bench", "Ottoman"],
    "ottoman": ["Ottoman", "Bench"],
    "coffee table": ["Coffee table", "Side table"],
    "side table": ["Side table", "Nightstand"],
    "nightstand": ["Nightstand", "Side table"],
    "dining table": ["Dining table", "Desk", "Coffee table"],
    "desk": ["Desk", "Dining table"],
    "tv stand": ["TV stand", "Sideboard", "Dresser"],
    "sideboard": ["Sideboard", "Dresser", "TV stand"],
    "dresser": ["Dresser", "Sideboard", "Filing cabinet"],
    "wardrobe": ["Wardrobe", "Storage cabinet", "Cabinet"],
    "bookshelf": ["Bookshelf"],
    "cabinet": ["Cabinet", "Storage cabinet", "Filing cabinet"],
    "kitchen island": ["Kitchen island"],
    "refrigerator": ["Fridge"],
    "stove": ["Stove"],
    "dishwasher": ["Dishwasher"],
    "kitchen sink": ["Kitchen sink"],
    "bathroom sink": ["Vanity", "Kitchen sink"],
    "toilet": ["Toilet"],
    "bathtub": ["Bathtub"],
    "shower": ["Shower tray"],
    "washing machine": ["Washing machine"],
    "laundry basket": ["Laundry basket"],
    "floor lamp": ["Floor lamp"],
    "potted plant": ["Plant"],
    "rug": ["Rug"],
    "door": ["Door"],
    "window": ["Window", "Large window"],
    "curtains": ["Curtains"],
    "television": ["Wall TV"],
    "mirror": ["Mirror"],
    "picture frame": ["Picture frame"],
    "wall clock": ["Wall clock"],
    "whiteboard": ["Whiteboard"],
    "wall shelf": ["Wall shelf"],
    "wall lamp": ["Wall light"],
}

ROOM_VOTES = {
    "Bedroom": {"Bed": 5, "Single bed": 5, "Nightstand": 2, "Wardrobe": 2, "Dresser": 1},
    "Living room": {"Sofa": 4, "Armchair": 2, "Coffee table": 2, "TV stand": 2, "Wall TV": 1},
    "Kitchen": {"Fridge": 4, "Stove": 4, "Kitchen sink": 3, "Dishwasher": 3, "Kitchen island": 3},
    "Bathroom": {"Toilet": 5, "Bathtub": 5, "Shower tray": 4, "Vanity": 3},
    "Office": {"Desk": 3, "Office chair": 3, "Filing cabinet": 3, "Whiteboard": 2},
}

MAX_PER_ITEM = {"Dining chair": 8, "Bar stool": 4, "Window": 4, "Plant": 4, "Picture frame": 4}

app = FastAPI(title="Renovision AI service")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get(
        "CLIENT_ORIGINS",
        "http://localhost:5173,http://localhost:5174,http://localhost:5175",
    ).split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

_models = {}
_lock = threading.Lock()
_load_error = None


@app.on_event("startup")  # noqa: deprecated alias still supported
def preload_models():
    """Start loading (and on the first run, downloading) the models as soon as
    the service starts, so the first scan doesn't have to wait as long."""

    def load():
        global _load_error
        try:
            print("Loading AI models (the first time this downloads about 1.3 GB)...", flush=True)
            models()
            print(f"AI models ready on {_models['device']}.", flush=True)
        except Exception as error:  # noqa: BLE001
            _load_error = f"{type(error).__name__}: {error}"
            traceback.print_exc()

    threading.Thread(target=load, daemon=True).start()


def device():
    import torch

    if os.environ.get("AI_DEVICE"):
        return os.environ["AI_DEVICE"]  # e.g. "cpu" if the GPU causes errors
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def models():
    """Load both models once (first call downloads them)."""
    with _lock:
        if not _models:
            from transformers import (
                AutoModelForZeroShotObjectDetection,
                AutoProcessor,
                pipeline,
            )

            dev = device()
            _models["processor"] = AutoProcessor.from_pretrained(DETECTOR_ID)
            _models["detector"] = (
                AutoModelForZeroShotObjectDetection.from_pretrained(DETECTOR_ID).to(dev).eval()
            )
            _models["depth"] = pipeline("depth-estimation", model=DEPTH_ID, device=dev)
            _models["device"] = dev
    return _models


# ---------------------------------------------------------------------------
# Model steps


def load_photo(data: bytes):
    image = Image.open(io.BytesIO(data))
    focal_35 = None
    try:
        exif = image.getexif().get_ifd(ExifTags.IFD.Exif)
        focal_35 = exif.get(ExifTags.Base.FocalLengthIn35mmFilm)
    except Exception:  # noqa: BLE001 - photos without EXIF are fine
        pass

    image = ImageOps.exif_transpose(image).convert("RGB")
    scale = min(1.0, MAX_SIDE / max(image.size))
    if scale < 1:
        image = image.resize((round(image.width * scale), round(image.height * scale)))

    focal_35 = float(focal_35) if focal_35 else DEFAULT_FOCAL_35MM
    # Field of view across the long side, from the 35 mm equivalent focal length.
    fov = math.degrees(2 * math.atan(36 / (2 * focal_35)))
    return image, fov


def detect(image: Image.Image):
    """Grounding DINO with the prompts in a few groups (its text limit is
    256 tokens), written as "bed. sofa. armchair." like in the paper."""
    import torch

    loaded = models()
    processor, model, dev = loaded["processor"], loaded["detector"], loaded["device"]
    prompts = list(PROMPTS)
    detections = []

    for start in range(0, len(prompts), 22):
        text = ". ".join(prompts[start:start + 22]) + "."
        inputs = processor(images=image, text=text, return_tensors="pt").to(dev)
        with torch.no_grad():
            outputs = model(**inputs)
        result = processor.post_process_grounded_object_detection(
            outputs,
            inputs.input_ids,
            threshold=DETECTION_THRESHOLD,
            text_threshold=0.25,
            target_sizes=[(image.height, image.width)],
        )[0]
        labels = result.get("text_labels") or result.get("labels")
        for score, label, box in zip(result["scores"], labels, result["boxes"]):
            prompt = match_prompt(str(label))
            if prompt:
                detections.append({
                    "prompt": prompt,
                    "score": float(score),
                    "box": [float(value) for value in box.tolist()],
                })

    return suppress_duplicates(detections)


def match_prompt(label: str):
    """Grounding DINO sometimes returns merged phrases; find the prompt."""
    label = label.strip().lower().rstrip(".")
    if label in PROMPTS:
        return label
    matches = [prompt for prompt in PROMPTS if prompt in label]
    return max(matches, key=len) if matches else None


def iou(a, b):
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x1 - x0) * max(0, y1 - y0)
    area = lambda r: (r[2] - r[0]) * (r[3] - r[1])  # noqa: E731
    return inter / max(1e-6, area(a) + area(b) - inter)


def suppress_duplicates(detections):
    kept = []
    for det in sorted(detections, key=lambda d: -d["score"]):
        if all(iou(det["box"], other["box"]) < 0.6 for other in kept):
            kept.append(det)
    return kept


def metric_depth(image: Image.Image) -> np.ndarray:
    result = models()["depth"](image)
    depth = result["predicted_depth"]
    depth = depth.squeeze().detach().float().cpu().numpy()
    if depth.shape != (image.height, image.width):
        depth = np.array(
            Image.fromarray(depth, mode="F").resize(image.size, Image.BILINEAR)
        )
    return depth


# ---------------------------------------------------------------------------
# Room building


def choose_room_type(names, catalogs, hint):
    if hint in catalogs["floorCatalog"]:
        return hint
    scores = {room: 0.0 for room in catalogs["floorCatalog"]}
    for name in names:
        for room, votes in ROOM_VOTES.items():
            if room in scores:
                scores[room] += votes.get(name, 0)
    best = max(scores, key=scores.get)
    return best if scores[best] > 0 else "Living room"


def catalog_name(prompt, room_type, catalogs):
    allowed = set(catalogs["floorCatalog"][room_type]) | set(catalogs["wallCatalog"][room_type])
    return next((name for name in PROMPTS[prompt] if name in allowed), None)


def build_scan(photos, catalogs, room_hint, known_length):
    """photos: list of (image, fov, detections, depth or None)."""
    all_candidates = [
        name for _, _, dets, _ in photos for det in dets for name in PROMPTS[det["prompt"]][:1]
    ]
    room_type = choose_room_type(all_candidates, catalogs, room_hint)
    wall_items = set(catalogs["wallCatalog"][room_type])
    sizes = catalogs["models"]

    image, fov, detections, depth = photos[0]
    rgb = np.asarray(image)
    camera = geometry.camera_from_fov(image.width, image.height, fov)
    points, pixels = geometry.back_project(depth, camera)
    floor = geometry.fit_floor(points, pixels, image.height)
    frame = geometry.floor_frame(floor)
    aligned = geometry.to_floor_frame(points, frame)
    room = geometry.estimate_room(aligned, frame[3])

    scale = 1.0
    if known_length:
        scale = known_length / max(room.length, room.width)

    items, review, counts = [], [], {}

    def add(item, source):
        counts[item["name"]] = counts.get(item["name"], 0) + 1
        if counts[item["name"]] > MAX_PER_ITEM.get(item["name"], 3):
            return
        for key in ("x", "z"):
            item[key] = round(item[key] * scale, 2)
        item["source"] = source
        items.append(item)

    first_counts = {}
    for det in detections:
        name = catalog_name(det["prompt"], room_type, catalogs)
        if not name or name not in sizes:
            continue
        first_counts[name] = first_counts.get(name, 0) + 1
        item = geometry.place_object(
            name, det["box"], name in wall_items, aligned, pixels, room, sizes[name][:3]
        )
        if item is None:
            continue
        if name == "Window" and "Large window" in wall_items:
            x0, _, x1, _ = det["box"]
            distance = room.width / 2 - geometry.CAMERA_TO_FRONT_WALL - item["z"]
            if (x1 - x0) * max(distance, 0.5) / camera.focal > 1.6:
                item["name"] = "Large window"
        add(item, {"photo": 0, "box": normalise(det["box"], image), "score": round(det["score"], 2)})

    # Objects that only appear in the other photos.
    extra = {}
    for index, (other, _, dets, _) in enumerate(photos[1:], start=1):
        seen = {}
        for det in dets:
            name = catalog_name(det["prompt"], room_type, catalogs)
            if name and name in sizes:
                seen.setdefault(name, []).append(det)
        for name, found in seen.items():
            missing = len(found) - first_counts.get(name, 0)
            if missing > len(extra.get(name, [])):
                extra[name] = [
                    {"photo": index, "box": normalise(det["box"], other), "score": round(det["score"], 2)}
                    for det in found[:missing]
                ]

    length, width = room.length * scale, room.width * scale
    slot = 0
    for name, sources in extra.items():
        for source in sources:
            x = ((slot % 3) - 1) * length * 0.25 / scale
            slot += 1
            if name in wall_items:
                item = {"name": name, "wall": "front", "x": x, "y": 0 if name == "Door" else 1.0, "z": 0, "angle": 0}
            else:
                item = {"name": name, "wall": None, "x": x, "y": 0, "z": (width / 2 - 0.8) / scale, "angle": 180}
            add(item, {**source, "rough": True})

    # Colours: wall = surfaces near the back wall; floor = the floor plane.
    near_back = (np.abs(aligned[:, 2] - room.back) < 0.25) & (aligned[:, 1] > 0.3) & (aligned[:, 1] < 2.0)
    on_floor = np.abs(aligned[:, 1]) < 0.03
    wall_colour = geometry.median_colour(rgb, pixels, near_back)
    floor_colour = geometry.median_colour(rgb, pixels, on_floor)

    notes = [
        f"Measured on your computer with Grounding DINO and Depth Anything V2 (metric indoor).",
        f"Camera about {room.camera_height:.1f} m above the floor." if floor else
        "The floor was not clearly visible, so the camera height was assumed.",
    ]
    if known_length:
        notes.append("Room size is scaled to the wall length you entered.")
    if slot:
        notes.append(f"{slot} item(s) seen only in your other photos were placed near the front; drag them into place.")

    return {
        "roomType": room_type,
        "room": {"length": round(float(np.clip(length, 1.5, 15)), 2),
                 "width": round(float(np.clip(width, 1.5, 15)), 2)},
        "wallColor": geometry.to_hex(wall_colour) if wall_colour is not None else "#e5e9ee",
        "floorMaterial": f"floor colour {geometry.to_hex(floor_colour)}" if floor_colour is not None else "",
        "confidence": "high" if floor and len(items) >= 3 else "medium" if floor else "low",
        "notes": " ".join(notes),
        "items": items,
    }


def normalise(box, image):
    x0, y0, x1, y1 = box
    return [round(x0 / image.width, 4), round(y0 / image.height, 4),
            round(x1 / image.width, 4), round(y1 / image.height, 4)]


# ---------------------------------------------------------------------------
# HTTP API


@app.get("/")
@app.get("/health")
def health():
    return {
        "ok": True,
        "modelsLoaded": bool(_models),
        "loadError": _load_error,
        "detector": DETECTOR_ID,
        "depth": DEPTH_ID,
    }


@app.post("/scan")
async def scan(
    photos: list[UploadFile] = File(...),
    catalogs: str = Form(...),
    roomType: str = Form(""),
    knownLength: str = Form(""),
):
    if not 1 <= len(photos) <= 4:
        raise HTTPException(400, "Send 1 to 4 photos.")

    try:
        catalog_data = json.loads(catalogs)
        assert {"floorCatalog", "wallCatalog", "models"} <= catalog_data.keys()
    except Exception as error:  # noqa: BLE001
        raise HTTPException(400, "Invalid furniture catalog.") from error

    try:
        known = float(knownLength) if knownLength else None
    except ValueError:
        known = None
    if known is not None and not 1 <= known <= 15:
        known = None

    datas = [await upload.read() for upload in photos]

    try:
        # Run the models in a worker thread so /health keeps answering.
        return await asyncio.to_thread(run_scan, datas, catalog_data, roomType, known)
    except HTTPException:
        raise
    except Exception as error:  # noqa: BLE001
        # Return the error as JSON (with CORS headers) so the website can show
        # it; an unhandled crash would look like "could not reach the service".
        traceback.print_exc()
        return JSONResponse(
            status_code=500,
            content={"detail": f"The AI service failed: {type(error).__name__}: {error}"},
        )


def run_scan(datas, catalog_data, roomType, known):
    loaded = []
    for index, data in enumerate(datas):
        if len(data) > 25 * 1024 * 1024:
            raise HTTPException(400, "Each photo must be under 25 MB.")
        try:
            image, fov = load_photo(data)
        except Exception as error:  # noqa: BLE001
            raise HTTPException(400, f"Photo {index + 1} could not be read.") from error
        detections = detect(image)
        depth = metric_depth(image) if index == 0 else None
        loaded.append((image, fov, detections, depth))

    return {"scan": build_scan(loaded, catalog_data, roomType or None, known), "provider": "local-ai-service"}
