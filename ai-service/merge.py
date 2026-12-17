"""Combine the rooms measured from several photos into one room.

Each photo is measured on its own (its own 3D room box and item positions),
but we don't know where the person stood for each photo. Rooms are
rectangles, so photo 2's room can only be turned by 0, 90, 180 or 270
degrees compared with photo 1. We try all four turns (plus a small shift)
and keep the one where the items seen in both photos (the bed, the AC, a
window...) land on top of each other and the room sizes agree. Items that
only photo 2 saw are then added at their turned position.

When the photos share no items, the turn can't be known; those items are
put against a free part of a wall instead of on top of other furniture.

Pure Python, no models, so it is easy to test.
"""

from __future__ import annotations

import math

WALL_TO_ANGLE = {"back": 0, "left": 90, "front": 180, "right": 270}
WINDOWS = ("Window", "Large window")


def rotate(x, z, degrees):
    a = math.radians(degrees)
    return x * math.cos(a) + z * math.sin(a), -x * math.sin(a) + z * math.cos(a)


def nearest_wall(x, z, length, width):
    gaps = {
        "back": abs(z + width / 2), "front": abs(width / 2 - z),
        "left": abs(x + length / 2), "right": abs(length / 2 - x),
    }
    return min(gaps, key=gaps.get)


def turned(items, degrees, shift):
    out = []
    for item in items:
        x, z = rotate(item["x"], item["z"], degrees)
        out.append({**item, "x": x + shift[0], "z": z + shift[1],
                    "angle": (item.get("angle", 0) + degrees) % 360})
    return out


def match_cost(base, moved):
    """Lower is better: how far each moved item is from the same item in
    the base photo, and how many items line up."""
    cost, matches = 0.0, 0
    for item in moved:
        same = [b for b in base if b["name"] == item["name"]]
        if not same:
            continue
        d = min(math.hypot(b["x"] - item["x"], b["z"] - item["z"]) for b in same)
        cost += min(d, 1.5)
        matches += d < 0.7
    return cost - matches, matches


def align(base, base_room, other, other_room):
    """Best (turn in degrees, shift, number of matching items)."""
    shared = {i["name"] for i in base} & {i["name"] for i in other}
    best = None
    for k in range(4):
        degrees = 90 * k
        length, width = (other_room if k % 2 == 0 else other_room[::-1])
        size_cost = abs(length - base_room[0]) + abs(width - base_room[1])
        spun = turned(other, degrees, (0.0, 0.0))
        shifts = [(0.0, 0.0)] + [
            (b["x"] - s["x"], b["z"] - s["z"])
            for b in base for s in spun
            if b["name"] == s["name"] and b["name"] in shared
        ]
        for shift in shifts:
            if math.hypot(*shift) > 1.5:
                continue
            cost, matches = match_cost(base, turned(other, degrees, shift))
            total = cost + 0.5 * size_cost + 0.2 * math.hypot(*shift)
            if best is None or total < best[0]:
                best = (total, degrees, shift, matches)
    return best[1], best[2], best[3]


def footprint(item, sizes):
    w, d = sizes[item["name"]][:2]
    if item.get("angle", 0) % 180 == 90:
        w, d = d, w
    return item["x"] - w / 2, item["x"] + w / 2, item["z"] - d / 2, item["z"] + d / 2


def overlaps(a, b, gap=0.05):
    return a[0] < b[1] + gap and b[0] < a[1] + gap and a[2] < b[3] + gap and b[2] < a[3] + gap


def inside(rect, length, width):
    return rect[0] >= -length / 2 and rect[1] <= length / 2 and rect[2] >= -width / 2 and rect[3] <= width / 2


def free_spot(item, placed, sizes, length, width, ceiling=frozenset()):
    """Move a floor item to the nearest spot that overlaps nothing and is
    inside the room. Searches outward in 25 cm steps."""
    others = [footprint(p, sizes) for p in placed
              if not p.get("wall") and p["name"] not in ceiling and p is not item]
    for radius in [0] + [0.25 * r for r in range(1, 17)]:
        steps = 1 if radius == 0 else max(8, int(radius * 16))
        for s in range(steps):
            a = 2 * math.pi * s / steps
            trial = {**item, "x": item["x"] + radius * math.cos(a), "z": item["z"] + radius * math.sin(a)}
            # Back against the nearest wall, facing into the room.
            rect = footprint(trial, sizes)
            if inside(rect, length, width) and not any(overlaps(rect, o) for o in others):
                return trial
    return item


def wall_position(item):
    """Position along the item's wall."""
    return item["x"] if item["wall"] in ("back", "front") else item["z"]


def snap_to_wall(item, wall, along, length, width):
    out = {**item, "wall": wall, "angle": 0}
    if wall in ("back", "front"):
        out["x"], out["z"] = along, (-width / 2 if wall == "back" else width / 2)
    else:
        out["z"], out["x"] = along, (-length / 2 if wall == "left" else length / 2)
    return out


def certainty(item):
    source = item.get("source", {})
    return (0 if source.get("rough") else 2) + (1 if source.get("photo", 0) == 0 else 0) + source.get("score", 0)


def pair_curtains(items, length, width):
    """Curtains hang at a window: put each pair on the same wall, centred on
    each other. The less certain of the two moves to the other one."""
    windows = [i for i in items if i["name"] in WINDOWS]
    for curtain in [i for i in items if i["name"] == "Curtains"]:
        if not windows:
            break
        window = min(windows, key=lambda w: math.hypot(w["x"] - curtain["x"], w["z"] - curtain["z"]))
        if window["wall"] == curtain["wall"] and abs(wall_position(window) - wall_position(curtain)) < 0.8:
            continue
        lead, follow = (window, curtain) if certainty(window) >= certainty(curtain) else (curtain, window)
        moved = snap_to_wall(follow, lead["wall"], wall_position(lead), length, width)
        follow.update({k: moved[k] for k in ("wall", "x", "z", "angle")})
    return items


def merge(base, base_room, others, sizes, wall_items, ceiling_items):
    """base: items of photo 1 (designer coords). others: list of
    (items, (length, width)) for the other photos, in their own coords.
    Returns (items, notes)."""
    length, width = base_room
    items = [dict(i) for i in base]
    notes = []

    for index, (other, other_room) in enumerate(others, start=1):
        if not other:
            continue
        degrees, shift, matches = align(base, base_room, other, other_room)
        known_turn = matches > 0
        for item in turned(other, degrees, shift):
            same = [b for b in items if b["name"] == item["name"]]
            if known_turn and any(math.hypot(b["x"] - item["x"], b["z"] - item["z"]) < 1.0 for b in same):
                continue          # the same object, already seen in photo 1
            if not known_turn and len(same) >= sum(1 for o in other if o["name"] == item["name"]):
                continue          # can't tell; assume it is the one we have
            source = {**item.get("source", {}), "photo": index}
            if not known_turn:
                source["rough"] = True
            item["source"] = source
            item["x"] = max(-length / 2, min(length / 2, item["x"]))
            item["z"] = max(-width / 2, min(width / 2, item["z"]))
            if item["name"] in wall_items:
                wall = nearest_wall(item["x"], item["z"], length, width)
                item = snap_to_wall(item, wall, item["x"] if wall in ("back", "front") else item["z"], length, width)
                item["y"] = item.get("y", 1.0)
            elif item["name"] not in ceiling_items:
                item = free_spot(item, items, sizes, length, width, ceiling_items)
            items.append(item)
        if known_turn:
            notes.append(f"Photo {index + 1} was matched to photo 1 using {matches} item(s) seen in both.")
        else:
            notes.append(f"Photo {index + 1} shares no items with photo 1, so its new items were "
                         "placed in free spots; drag them into place.")

    items = pair_curtains(items, length, width)
    return pair_mirror(items, sizes, length, width), notes


def pair_mirror(items, sizes, length, width):
    """A mirror over a dresser or vanity: hang it on that piece's wall,
    centred above it. (Mirrors show a reflection, so the depth model sees
    the room *behind* the mirror and puts it too far away.)"""
    stands = [i for i in items if i["name"] in ("Dresser", "Vanity", "Desk") and not i.get("wall")]
    for mirror in [i for i in items if i["name"] == "Mirror"]:
        if not stands:
            break
        stand = min(stands, key=lambda s: math.hypot(s["x"] - mirror["x"], s["z"] - mirror["z"]))
        wall = nearest_wall(stand["x"], stand["z"], length, width)
        along = stand["x"] if wall in ("back", "front") else stand["z"]
        moved = snap_to_wall(mirror, wall, along, length, width)
        moved["y"] = round(sizes[stand["name"]][2] + 0.15, 2)
        mirror.update({k: moved[k] for k in ("wall", "x", "z", "y", "angle")})
    return items
