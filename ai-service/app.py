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
import merge

DETECTOR_ID = os.environ.get("DETECTOR_MODEL", "IDEA-Research/grounding-dino-base")
DEPTH_ID = os.environ.get(
    "DEPTH_MODEL", "depth-anything/Depth-Anything-V2-Metric-Indoor-Base-hf"
)
DETECTION_THRESHOLD = float(os.environ.get("DETECTION_THRESHOLD", "0.3"))
DEBUG_DIR = os.environ.get("DEBUG_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "debug"))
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
    "air conditioner": ["Air conditioner"],
    "chandelier": ["Chandelier", "Ceiling light"],
    "ceiling light": ["Ceiling light", "Chandelier"],
    "pendant lamp": ["Ceiling light", "Chandelier"],
    "lampshade": ["Ceiling light", "Chandelier"],
    "bedside table": ["Nightstand", "Side table"],
    "wall mirror": ["Mirror"],
    "vanity mirror": ["Mirror"],
    "dressing table": ["Dresser", "Desk"],
}

# Things that are often in a room but are not furniture. They are detected
# too, so that a bag or a pile of clothes is labelled as what it is (and then
# dropped) instead of being forced into the closest furniture prompt.
DISTRACTORS = [
    "bag", "backpack", "handbag", "suitcase", "clothes", "pile of clothes",
    "jacket", "pillow", "blanket", "towel", "person", "cardboard box", "toy",
    "shoes", "bottle", "laptop", "fan", "trash can",
]

# Some prompts produce many false positives; they need a higher score.
MIN_SCORE = {
    "chair": 0.45, "office chair": 0.45, "armchair": 0.42, "bar stool": 0.45,
    "bench": 0.45, "ottoman": 0.45, "side table": 0.4, "laundry basket": 0.45,
    "potted plant": 0.4, "rug": 0.42, "cabinet": 0.4, "shower": 0.42,
    "desk": 0.35, "dressing table": 0.35,
}

# Plausible room sizes (longest side, metres). A scan beyond this means the
# depth went wrong (often the view through a window).
ROOM_LIMITS = {
    "Bedroom": (2.2, 7.0, 4.2), "Office": (2.0, 8.0, 4.0), "Bathroom": (1.4, 5.0, 2.8),
    "Kitchen": (1.8, 8.0, 3.8), "Living room": (2.5, 10.0, 5.5),
}  # (minimum, maximum, typical)

# Items that hang from the ceiling (in the designer they are floor-catalog
# items drawn at the top of the room).
CEILING_ITEMS = {"Chandelier", "Ceiling light"}

ROOM_VOTES = {
    "Bedroom": {"Bed": 5, "Single bed": 5, "Nightstand": 2, "Wardrobe": 2, "Dresser": 1},
    "Living room": {"Sofa": 4, "Armchair": 2, "Coffee table": 2, "TV stand": 2, "Wall TV": 1},
    "Kitchen": {"Fridge": 4, "Stove": 4, "Kitchen sink": 3, "Dishwasher": 3, "Kitchen island": 3},
    "Bathroom": {"Toilet": 5, "Bathtub": 5, "Shower tray": 4, "Vanity": 3},
    "Office": {"Desk": 3, "Office chair": 3, "Filing cabinet": 3, "Whiteboard": 2},
}

MAX_PER_ITEM = {"Dining chair": 8, "Bar stool": 4, "Window": 4, "Plant": 4, "Picture frame": 4,
                "Ceiling light": 6}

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


LAST_DETECTIONS = []   # every raw detection of the last photo, for debugging


def detect(image: Image.Image):
    """Grounding DINO with the prompts in a few groups (its text limit is
    256 tokens), written as "bed. sofa. armchair." like in the paper."""
    import torch

    loaded = models()
    processor, model, dev = loaded["processor"], loaded["detector"], loaded["device"]
    prompts = list(PROMPTS) + DISTRACTORS
    detections = []

    for start in range(0, len(prompts), 24):
        text = ". ".join(prompts[start:start + 24]) + "."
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

    return filter_detections(detections)


def filter_detections(detections):
    """Drop weak and duplicate boxes, then the non-furniture ones."""
    LAST_DETECTIONS.clear()
    LAST_DETECTIONS.extend(detections)
    strong = [d for d in detections if d["score"] >= MIN_SCORE.get(d["prompt"], DETECTION_THRESHOLD)]
    kept = suppress_duplicates(strong)
    for det in detections:
        det["kept"] = any(det is k for k in kept) and det["prompt"] not in DISTRACTORS
    return [d for d in kept if d["prompt"] not in DISTRACTORS]


def match_prompt(label: str):
    """Grounding DINO sometimes returns merged phrases; find the prompt."""
    label = label.strip().lower().rstrip(".")
    known = list(PROMPTS) + DISTRACTORS
    if label in known:
        return label
    matches = [prompt for prompt in known if prompt in label]
    return max(matches, key=len) if matches else None


def iou(a, b):
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x1 - x0) * max(0, y1 - y0)
    area = lambda r: (r[2] - r[0]) * (r[3] - r[1])  # noqa: E731
    return inter / max(1e-6, area(a) + area(b) - inter)


# Pairs that really do overlap in a photo (curtains hang over windows).
CAN_OVERLAP = [{"window", "curtains"}, {"bed", "pillow"}, {"bed", "blanket"}]


def suppress_duplicates(detections):
    """One box per object. Distractors (bag, clothes...) get a small head
    start, so a bag that also looks a bit like a chair stays a bag."""
    def rank(det):
        return det["score"] * (1.15 if det["prompt"] in DISTRACTORS else 1.0)

    kept = []
    for det in sorted(detections, key=lambda d: -rank(d)):
        if all(
            iou(det["box"], other["box"]) < 0.5
            or {det["prompt"], other["prompt"]} in CAN_OVERLAP
            for other in kept
        ):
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


def measure_photo(image, fov, detections, depth, room_type, catalogs, index, allow_size_fix):
    """Measure one photo on its own: its room box and every detected item
    in designer coordinates (centred on that photo's room)."""
    wall_items = set(catalogs["wallCatalog"][room_type])
    sizes = catalogs["models"]
    camera = geometry.camera_from_fov(image.width, image.height, fov)
    points, pixels = geometry.back_project(depth, camera)
    floor = geometry.fit_floor(points, pixels, image.height)
    frame = geometry.floor_frame(floor)
    aligned = geometry.to_floor_frame(points, frame)

    named = []
    for det in detections:
        name = catalog_name(det["prompt"], room_type, catalogs)
        if name and name in sizes:
            named.append((name, det))

    # Fix the depth model's scale with doors/wardrobes and the camera height.
    ratios = [r for r in (geometry.reference_ratio(n, d["box"], aligned, pixels, camera, frame) for n, d in named) if r]
    depth_fix = geometry.depth_scale(frame[3] if floor else None, ratios)
    aligned = aligned * depth_fix

    # Turn the room so the walls line up with the axes (photos from a corner).
    yaw = geometry.wall_yaw(aligned)
    aligned = geometry.rotate_yaw(aligned, yaw)
    room = geometry.estimate_room(aligned, frame[3] * depth_fix)

    # Sanity limit: a bedroom is not 12 m long. If the depth still went wrong,
    # bring the room back to a typical size for its type (the user can type
    # the real wall length for an exact size).
    minimum, maximum, typical = ROOM_LIMITS.get(room_type, (2.0, 10.0, 4.5))
    size_fix = 1.0
    longest = max(room.length, room.width)
    if allow_size_fix and not minimum <= longest <= maximum:
        size_fix = typical / longest
        aligned = aligned * size_fix
        room = geometry.estimate_room(aligned, room.camera_height * size_fix)

    items, counts = [], {}
    camera_x, camera_z = room.to_designer(0.0, 0.0)
    for name, det in named:
        kind = "ceiling" if name in CEILING_ITEMS else "wall" if name in wall_items else "floor"
        item = geometry.place_object(name, det["box"], kind, aligned, pixels, room, sizes[name][:3])
        if item is None:
            continue
        if name == "Window" and "Large window" in wall_items:
            x0, _, x1, _ = det["box"]
            distance = math.hypot(item["x"] - camera_x, item["z"] - camera_z)
            if (x1 - x0) * max(distance, 0.5) / camera.focal > 1.6:
                item["name"] = "Large window"
        counts[item["name"]] = counts.get(item["name"], 0) + 1
        if counts[item["name"]] > MAX_PER_ITEM.get(item["name"], 3):
            continue
        item["source"] = {"photo": index, "box": normalise(det["box"], image), "score": round(det["score"], 2)}
        items.append(item)

    return {
        "room": room, "items": items, "aligned": aligned, "pixels": pixels,
        "floor": floor, "depth_fix": depth_fix, "ratios": ratios, "yaw": yaw,
        "size_fix": size_fix, "longest": longest,
    }


def build_scan(photos, catalogs, room_hint, known_length):
    """photos: list of (image, fov, detections, depth)."""
    all_candidates = [
        name for _, _, dets, _ in photos for det in dets for name in PROMPTS[det["prompt"]][:1]
    ]
    room_type = choose_room_type(all_candidates, catalogs, room_hint)
    wall_items = set(catalogs["wallCatalog"][room_type])
    sizes = catalogs["models"]

    image, fov, detections, depth = photos[0]
    rgb = np.asarray(image)
    first = measure_photo(image, fov, detections, depth, room_type, catalogs, 0, not known_length)
    room, aligned, pixels, floor = first["room"], first["aligned"], first["pixels"], first["floor"]
    depth_fix, ratios, yaw, size_fix, longest = (
        first["depth_fix"], first["ratios"], first["yaw"], first["size_fix"], first["longest"])

    # The other photos: measure each, then turn it to fit photo 1.
    others = []
    for index, (other, other_fov, other_dets, other_depth) in enumerate(photos[1:], start=1):
        if other_depth is None:
            continue
        measured = measure_photo(other, other_fov, other_dets, other_depth, room_type, catalogs, index, True)
        others.append((measured["items"], (measured["room"].length, measured["room"].width)))

    merged, merge_notes = merge.merge(
        first["items"], (room.length, room.width), others, sizes, wall_items, CEILING_ITEMS)

    scale = 1.0
    if known_length:
        scale = known_length / max(room.length, room.width)
    length, width = room.length * scale, room.width * scale

    items = []
    for item in merged:
        for key in ("x", "z"):
            item[key] = round(item[key] * scale, 2)
        items.append(item)

    # Colours: the most common colour on the walls (above the furniture and
    # outside every detected object) and on the floor.
    boxes = [d["box"] for d in detections]
    wall_points = geometry.wall_mask(aligned, pixels, room, boxes)
    if wall_points.sum() < 50:
        wall_points = ((aligned[:, 1] > 1.4) & (aligned[:, 1] < 2.4)
                       & ~geometry.in_boxes(pixels, boxes))
    on_floor = (np.abs(aligned[:, 1]) < 0.04) & ~geometry.in_boxes(pixels, boxes)
    wall_colour = geometry.dominant_colour(rgb, pixels, wall_points)
    floor_colour = geometry.dominant_colour(rgb, pixels, on_floor)

    notes = [
        f"Measured on your computer with Grounding DINO and Depth Anything V2 (metric indoor).",
        f"Camera about {room.camera_height:.1f} m above the floor"
        + (f"; depth corrected by {depth_fix:.2f}x." if abs(depth_fix - 1) > 0.02 else ".") if floor else
        "The floor was not clearly visible, so the camera height was assumed.",
    ]
    if known_length:
        notes.append("Room size is scaled to the wall length you entered.")
    elif size_fix != 1.0:
        notes.append(f"The measured room ({longest:.1f} m) was not realistic for a {room_type.lower()}, "
                     "so it was scaled to a typical size. Enter your longest wall for the real size.")
    else:
        notes.append("Tip: enter your longest wall for an exact room size.")
    notes.extend(merge_notes)

    confidence = "high" if floor and len(items) >= 3 else "medium" if floor else "low"
    if size_fix != 1.0:
        confidence = "low"

    save_debug(image, depth, aligned, pixels, room, {
        "fov": round(fov, 1),
        "floorFound": floor is not None,
        "cameraHeight": round(float(room.camera_height), 2),
        "depthFix": round(depth_fix, 3),
        "referenceRatios": [round(r, 3) for r in ratios],
        "sizeFix": round(size_fix, 3),
        "yawDegrees": round(math.degrees(yaw), 1),
        "walls": {"left": room.left, "right": room.right, "near": room.near, "far": room.far},
        "wallsSeen": room.seen,
        "wallColour": geometry.to_hex(wall_colour) if wall_colour is not None else None,
        "wallColourPoints": int(wall_points.sum()),
    })

    return {
        "roomType": room_type,
        "room": {"length": round(float(np.clip(length, 1.5, 15)), 2),
                 "width": round(float(np.clip(width, 1.5, 15)), 2)},
        "wallColor": geometry.to_hex(wall_colour) if wall_colour is not None else "#e5e9ee",
        "floorMaterial": f"floor colour {geometry.to_hex(floor_colour)}" if floor_colour is not None else "",
        "confidence": confidence,
        "notes": " ".join(notes),
        "items": items,
    }


def save_debug(image, depth, aligned, pixels, room, stats):
    """Save pictures of what the models saw, in ai-service/debug/:
    detections.jpg (every box, kept in green, dropped in red), depth.png,
    topdown.png (the room from above with the walls found) and scan.json.
    Never fails the scan."""
    try:
        from PIL import ImageDraw

        os.makedirs(DEBUG_DIR, exist_ok=True)

        boxes = image.copy()
        draw = ImageDraw.Draw(boxes)
        for det in LAST_DETECTIONS:
            colour = (40, 200, 60) if det.get("kept") else (230, 50, 50)
            draw.rectangle(det["box"], outline=colour, width=3)
            draw.text((det["box"][0] + 4, det["box"][1] + 4),
                      f'{det["prompt"]} {det["score"]:.2f}', fill=colour)
        boxes.save(os.path.join(DEBUG_DIR, "detections.jpg"), quality=90)

        d = np.clip(depth, 0, 10) / 10
        Image.fromarray((255 * (1 - d)).astype(np.uint8)).save(os.path.join(DEBUG_DIR, "depth.png"))

        size, scale = 600, 40   # 40 px per metre, camera in the middle
        top = Image.new("RGB", (size, size), "white")
        draw = ImageDraw.Draw(top)
        to_px = lambda x, z: (size / 2 + x * scale, size / 2 - z * scale)  # noqa: E731
        sample = aligned[(aligned[:, 1] > 0.15) & (aligned[:, 1] < 2.6)][::3]
        for x, _, z in sample:
            px, pz = to_px(x, z)
            if 0 <= px < size and 0 <= pz < size:
                top.putpixel((int(px), int(pz)), (120, 120, 120))
        draw.rectangle([*to_px(room.left, room.far), *to_px(room.right, room.near)],
                       outline=(30, 90, 220), width=2)
        draw.ellipse([size / 2 - 4, size / 2 - 4, size / 2 + 4, size / 2 + 4], fill=(230, 50, 50))
        draw.text((6, 6), f"room {room.length:.2f} x {room.width:.2f} m (grid 1 m)", fill=(0, 0, 0))
        for m in range(-7, 8):
            for value in (size / 2 + m * scale,):
                draw.line([(value, 0), (value, 4)], fill=(0, 0, 0))
                draw.line([(0, value), (4, value)], fill=(0, 0, 0))
        top.save(os.path.join(DEBUG_DIR, "topdown.png"))

        with open(os.path.join(DEBUG_DIR, "scan.json"), "w") as file:
            json.dump({**stats, "detections": LAST_DETECTIONS}, file, indent=2, default=float)
    except Exception:  # noqa: BLE001
        traceback.print_exc()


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
        if index == 0:
            first_photo_detections = list(LAST_DETECTIONS)
        depth = metric_depth(image)
        loaded.append((image, fov, detections, depth))

    # The debug pictures show the first photo, which the room is measured from.
    LAST_DETECTIONS[:] = first_photo_detections

    return {"scan": build_scan(loaded, catalog_data, roomType or None, known), "provider": "local-ai-service"}
