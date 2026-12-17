"""Tests for the photo-to-3D geometry.

Run:  cd ai-service && .venv/bin/python -m pytest tests -s

Each test builds a synthetic room with known walls and furniture, renders the
exact depth map a perfect depth model would give (optionally scaled wrong and
noisy, like a real model), turns the furniture into detector boxes, and runs
the real scan code (app.run_scan + geometry.py). It then compares the room
size and every item's position with the truth.
"""
import io
import json
import math
import os
import sys

import numpy as np
import pytest
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import app  # noqa: E402
import merge  # noqa: E402
import tempfile  # noqa: E402

app.DEBUG_DIR = tempfile.mkdtemp()

CAT = json.load(open(os.path.join(HERE, "catalogs.json")))
W, H = 1024, 768
FOV = math.degrees(2 * math.atan(36 / (2 * 26)))  # what the app assumes without EXIF
F = (W / 2) / math.tan(math.radians(FOV) / 2)

PROMPT = {"Bed": "bed", "Nightstand": "nightstand", "Wardrobe": "wardrobe", "Window": "window",
          "Door": "door", "Air conditioner": "air conditioner", "Chandelier": "chandelier",
          "Ceiling light": "ceiling light", "Desk": "desk"}

ROOM = dict(left=-2.3, right=1.7, front=-0.4, back=4.0, ceil=2.7)   # 4.0 x 4.4 m

BED = {"Bed": ([-0.6, 0, 1.95], [0.95, 0.85, 4.0])}
TABLE = {"Nightstand": ([-1.2, 0, 2.0], [-0.75, 0.48, 2.4])}
WINDOW = {"Window": ([-0.4, 1.0, 3.99], [0.6, 2.2, 4.0])}
DOOR = {"Door": ([0.75, 0, 3.98], [1.65, 2.05, 4.0])}       # on the far wall
SIDE_DOOR = {"Door": ([1.69, 0, 2.2], [1.7, 2.05, 3.1])}
AC = {"Air conditioner": ([-0.45, 2.1, 3.76], [0.45, 2.4, 4.0])}
CHANDELIER = {"Chandelier": ([-0.65, 2.0, 2.2], [0.05, 2.7, 2.9])}


def rotation(yaw_deg, pitch_deg):
    p, y = math.radians(pitch_deg), math.radians(yaw_deg)
    pitch = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    yaw = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    return yaw @ pitch          # camera → world


def render(room, cam, objects, R):
    us, vs = np.meshgrid(np.arange(W) + .5, np.arange(H) + .5)
    d = np.stack([(us - W / 2) / F, -(vs - H / 2) / F, np.ones_like(us)], -1)
    dw = d @ R.T
    o = np.array(cam, float)
    t = np.full(us.shape, np.inf)
    label = np.zeros(us.shape, int)

    def plane(axis, value, lab):
        nonlocal t
        with np.errstate(divide="ignore", invalid="ignore"):
            tt = (value - o[axis]) / dw[..., axis]
        ok = (tt > 0) & (tt < t)
        t = np.where(ok, tt, t)
        label[ok] = lab

    plane(1, 0.0, 1)
    plane(1, room["ceil"], 2)
    for axis, key in ((0, "left"), (0, "right"), (2, "back"), (2, "front")):
        plane(axis, room[key], 3)
    for k, (lo, hi) in enumerate(objects.values()):
        lo, hi = np.array(lo), np.array(hi)
        with np.errstate(divide="ignore", invalid="ignore"):
            t1, t2 = (lo - o) / dw, (hi - o) / dw
        near = np.nanmax(np.minimum(t1, t2), -1)
        far = np.nanmin(np.maximum(t1, t2), -1)
        ok = (near <= far) & (near > 0) & (near < t)
        t = np.where(ok, near, t)
        label[ok] = 10 + k
    return (t * d[..., 2]).astype(np.float32), label   # planar depth, like the model


def detector_box(lo, hi, R, o, label, index):
    pts = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
    c = (pts - o) @ R
    if (c[:, 2] < 0.2).any():
        return None
    u = W / 2 + F * c[:, 0] / c[:, 2]
    v = H / 2 - F * c[:, 1] / c[:, 2]
    box = [max(0, u.min()), max(0, v.min()), min(W, u.max()), min(H, v.max())]
    if box[2] - box[0] < 8 or box[3] - box[1] < 8:
        return None
    x0, y0, x1, y1 = map(int, box)
    if (label[y0:y1, x0:x1] == 10 + index).mean() < 0.25:
        return None          # mostly hidden: a real detector would miss it
    return box


def scan(objects, *, cam=(0.3, 1.4, 0.0), yaw=0, pitch=10, depth_scale=1.0, noise=0.0,
         known=None, room=ROOM):
    R = rotation(yaw, pitch)
    depth, label = render(room, cam, objects, R)
    rng = np.random.default_rng(1)
    depth = depth * depth_scale * (1 + noise * rng.standard_normal(depth.shape)).astype(np.float32)

    dets = []
    for k, (name, (lo, hi)) in enumerate(objects.items()):
        box = detector_box(lo, hi, R, np.array(cam), label, k)
        if box:
            dets.append({"prompt": PROMPT[name], "score": .8, "box": box})

    app.detect = lambda image: dets
    app.metric_depth = lambda image: depth
    buf = io.BytesIO()
    Image.fromarray((label * 20 % 255).astype(np.uint8)).convert("RGB").save(buf, "JPEG")
    return app.run_scan([buf.getvalue()], CAT, "Bedroom", known)["scan"], {d["prompt"] for d in dets}


def compare(result, objects, room=ROOM, label=""):
    """Room size error and per-item position error (m). The scan may call any
    wall "back", so we try the four 90° turns and keep the best match."""
    true_len, true_wid = room["right"] - room["left"], room["back"] - room["front"]
    cx, cz = (room["left"] + room["right"]) / 2, (room["front"] + room["back"]) / 2
    truth = {n: ((lo[0] + hi[0]) / 2 - cx, -((lo[2] + hi[2]) / 2 - cz)) for n, (lo, hi) in objects.items()}

    best = None
    for k in range(4):
        a = math.radians(90 * k)
        errors = {}
        for item in result["items"]:
            if item["name"] not in truth:
                continue
            tx, tz = truth[item["name"]]
            rx, rz = tx * math.cos(a) - tz * math.sin(a), tx * math.sin(a) + tz * math.cos(a)
            errors[item["name"]] = math.hypot(item["x"] - rx, item["z"] - rz)
        total = sum(errors.values())
        if best is None or total < best[0]:
            best = (total, errors)

    got = sorted([result["room"]["length"], result["room"]["width"]])
    want = sorted([true_len, true_wid])
    size_error = max(abs(g - w) for g, w in zip(got, want))
    print(f"\n{label}: room {got[0]:.2f} x {got[1]:.2f} (true {want[0]:.2f} x {want[1]:.2f}); "
          + ", ".join(f"{n} {e:.2f} m" for n, e in best[1].items()) + f" | {result['notes'][-60:]}")
    return size_error, best[1]


SCENE = {**BED, **TABLE, **WINDOW}


@pytest.mark.parametrize("pitch", [0, 10, 25])
def test_photo_from_wall(pitch):
    result, _ = scan(SCENE, pitch=pitch)
    size, errors = compare(result, SCENE, label=f"pitch {pitch}")
    assert size < 0.15 and len(errors) == 3 and max(errors.values()) < 0.35


def test_low_camera():
    result, _ = scan(SCENE, cam=(0.3, 1.0, 0.0))
    size, errors = compare(result, SCENE, label="camera 1.0 m")
    assert size < 0.15 and max(errors.values()) < 0.35


@pytest.mark.parametrize("too_far", [1.3, 1.5])
def test_depth_too_far_fixed_by_door(too_far):
    scene = {**SCENE, **DOOR}
    result, _ = scan(scene, depth_scale=too_far, noise=.03)
    size, errors = compare(result, scene, label=f"depth x{too_far} + door")
    assert size < 0.3 and max(errors.values()) < 0.45


def test_side_door_does_not_break_scale():
    scene = {**SCENE, **SIDE_DOOR}
    result, _ = scan(scene, depth_scale=1.15, noise=.03)
    size, errors = compare(result, scene, label="depth x1.15 + door on side wall")
    assert size < 0.8 and max(errors.values()) < 0.5


def test_depth_too_far_fixed_by_camera_height():
    result, _ = scan(SCENE, depth_scale=1.4, noise=.03)
    size, errors = compare(result, SCENE, label="depth x1.4, no door")
    assert size < 0.35 and max(errors.values()) < 0.5


def test_known_wall_length():
    result, _ = scan(SCENE, depth_scale=1.15, noise=.03, known=4.4)
    size, errors = compare(result, SCENE, label="depth x1.15 + typed wall length")
    assert size < 0.15 and max(errors.values()) < 0.4


@pytest.mark.parametrize("yaw", [-40, -25, 30])
def test_photo_from_corner(yaw):
    # Standing 40 cm from two walls and aiming across the room.
    cam = (1.3, 1.45, 0.0) if yaw < 0 else (-1.9, 1.45, 0.0)
    scene = {**BED, **WINDOW, **AC}
    result, seen = scan(scene, cam=cam, yaw=yaw, pitch=12)
    size, errors = compare(result, scene, label=f"corner photo, yaw {yaw}")
    assert size < 0.35 and errors and max(errors.values()) < 0.5


def test_air_conditioner_and_chandelier():
    scene = {**BED, **AC, **CHANDELIER}
    result, _ = scan(scene, pitch=5)
    size, errors = compare(result, scene, label="AC + chandelier")
    by_name = {i["name"]: i for i in result["items"]}
    assert by_name["Air conditioner"]["wall"] == "back"
    assert 1.9 < by_name["Air conditioner"]["y"] < 2.3
    assert by_name["Chandelier"]["wall"] is None
    assert max(errors.values()) < 0.35


def test_photo_from_middle_of_room():
    # Walls behind the camera are assumed 40 cm away, so this is rough.
    result, _ = scan(SCENE, cam=(0.3, 1.4, 1.6))
    size, _ = compare(result, SCENE, label="camera in middle of room")
    assert size < 0.5


def test_view_through_window_does_not_make_room_huge():
    # The window shows the street 15 m away (like a real photo).
    scene = {**SCENE}
    R = rotation(0, 10)
    cam = (0.3, 1.4, 0.0)
    depth, label = render(ROOM, cam, scene, R)
    box = detector_box(*WINDOW["Window"], R, np.array(cam), label, list(scene).index("Window"))
    x0, y0, x1, y1 = map(int, box)
    original = render
    def outdoor(room, cam_, objects, R_):
        d, lab = original(room, cam_, objects, R_)
        d[y0 + 3:y1 - 3, x0 + 3:x1 - 3] = 15.0
        return d, lab
    globals()["render"] = outdoor
    try:
        result, _ = scan(scene)
    finally:
        globals()["render"] = original
    size, errors = compare(result, scene, label="window view 15 m away")
    assert size < 0.2


def test_unrealistic_room_is_scaled_down():
    result, _ = scan(SCENE, depth_scale=6)   # far beyond the camera-height fix
    longest = max(result["room"]["length"], result["room"]["width"])
    print("\nscaled:", result["room"], result["confidence"])
    assert longest <= 7.0 and result["confidence"] == "low"


def test_wall_colour_ignores_furniture():
    rgb = np.zeros((40, 40, 3), np.uint8)
    rgb[:, :] = (232, 196, 200)            # pink wall
    rgb[:, :18] = (120, 80, 50)            # brown wardrobe covering 45%
    rgb[:5, :] = (250, 250, 250)           # ceiling strip
    ys, xs = np.mgrid[0:40, 0:40]
    pixels = np.stack([xs.ravel(), ys.ravel()], 1)
    colour = app.geometry.dominant_colour(rgb, pixels, np.ones(len(pixels), bool))
    assert colour[0] > 200 and colour[1] > 170          # pink, not brown


def test_bag_is_not_an_office_chair():
    dets = [
        {"prompt": "office chair", "score": 0.41, "box": [100, 300, 200, 420]},   # weak chair
        {"prompt": "bag", "score": 0.38, "box": [102, 305, 198, 418]},
        {"prompt": "chair", "score": 0.47, "box": [400, 300, 480, 420]},
        {"prompt": "backpack", "score": 0.45, "box": [405, 302, 478, 421]},     # bag wins
        {"prompt": "bed", "score": 0.6, "box": [500, 300, 900, 600]},
        {"prompt": "window", "score": 0.5, "box": [300, 50, 450, 250]},
        {"prompt": "curtains", "score": 0.45, "box": [290, 40, 460, 300]},       # may overlap
    ]
    kept = {d["prompt"] for d in app.filter_detections(dets)}
    assert kept == {"bed", "window", "curtains"}


PROMPT.update({"Dresser": "dresser", "Mirror": "mirror", "Curtains": "curtains"})


def scan_photos(objects, cameras, known=None, room=ROOM):
    """Several photos of one scene: cameras = [(position, yaw, pitch), ...]."""
    renders = []
    for cam, yaw, pitch in cameras:
        R = rotation(yaw, pitch)
        depth, label = render(room, cam, objects, R)
        dets = []
        for k, (name, (lo, hi)) in enumerate(objects.items()):
            box = detector_box(lo, hi, R, np.array(cam), label, k)
            if box:
                dets.append({"prompt": PROMPT[name], "score": .8, "box": box})
        renders.append((depth, dets))

    calls = {"detect": 0, "depth": 0}

    def fake_detect(image):
        calls["detect"] += 1
        return renders[calls["detect"] - 1][1]

    def fake_depth(image):
        calls["depth"] += 1
        return renders[calls["depth"] - 1][0]

    app.detect, app.metric_depth = fake_detect, fake_depth
    datas = []
    for depth, _ in renders:
        buf = io.BytesIO()
        Image.fromarray(np.zeros((H, W, 3), np.uint8)).save(buf, "JPEG")
        datas.append(buf.getvalue())
    seen = [{d["prompt"] for d in dets} for _, dets in renders]
    return app.run_scan(datas, CAT, "Bedroom", known)["scan"], seen


# A bedroom like the one in the user's photos: bed on the far wall with the
# AC above it, curtains and a window on the left wall, and a dresser with a
# mirror on the front wall (behind the first photo's camera).
BEDROOM = {
    "Bed": ([-0.6, 0, 1.95], [0.95, 0.85, 4.0]),
    "Air conditioner": ([-0.3, 2.1, 3.76], [0.6, 2.4, 4.0]),
    "Curtains": ([-2.3, 0.3, 1.0], [-2.18, 2.5, 1.6]),
    "Window": ([-2.3, 0.9, 1.65], [-2.28, 2.1, 2.6]),
    "Dresser": ([-1.6, 0, -0.4], [-0.5, 0.85, 0.1]),
    "Mirror": ([-1.35, 1.0, -0.4], [-0.75, 1.75, -0.36]),
}


def test_second_photo_items_land_in_the_right_place():
    cameras = [((1.3, 1.45, 0.0), -35, 8),       # photo 1: front-right corner
               ((1.3, 1.45, 3.6), -145, 8)]      # photo 2: back-right corner
    result, seen = scan_photos(BEDROOM, cameras)
    print("\nseen per photo:", seen)
    size, errors = compare(result, BEDROOM, label="two photos")
    by_name = {i["name"]: i for i in result["items"]}
    assert "Dresser" in by_name and errors["Dresser"] < 0.6
    assert by_name["Curtains"]["wall"] == by_name["Window"]["wall"]
    assert by_name["Mirror"]["wall"] == merge.nearest_wall(
        by_name["Dresser"]["x"], by_name["Dresser"]["z"], result["room"]["length"], result["room"]["width"])
    # Nothing from photo 2 overlaps the bed.
    bed = merge.footprint(by_name["Bed"], CAT["models"])
    assert not merge.overlaps(merge.footprint(by_name["Dresser"], CAT["models"]), bed, gap=0)


def test_photos_with_nothing_in_common_do_not_pile_up():
    # Photo 2 sees only the dresser: it can't be matched, so the dresser
    # goes to a free spot instead of on top of the bed.
    scene = {"Bed": BEDROOM["Bed"], "Dresser": BEDROOM["Dresser"]}
    cameras = [((1.3, 1.45, 0.0), -35, 8), ((0.5, 1.45, 3.0), 180, 10)]
    result, seen = scan_photos(scene, cameras)
    by_name = {i["name"]: i for i in result["items"]}
    print("\nseen:", seen, by_name.get("Dresser"))
    if "Dresser" in by_name:
        bed = merge.footprint(by_name["Bed"], CAT["models"])
        assert not merge.overlaps(merge.footprint(by_name["Dresser"], CAT["models"]), bed, gap=0)
