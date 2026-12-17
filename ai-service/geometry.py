"""Turn a metric depth map and object boxes into a room layout.

Pure NumPy so it can be tested without the AI models.

Coordinates
-----------
Camera: x right, y up, z forward (metres), from the metric depth map.
Wall-aligned: the floor frame turned about the vertical so the walls run
along x and z (see wall_yaw); the camera is at x = z = 0.
Room (Renovision designer): centred on (0, 0); x along "length", z along
"width"; the back wall (the one the camera faces) is at z = -width / 2.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

WALL_HEIGHT = 2.7
CAMERA_TO_FRONT_WALL = 0.4
GRID_STEP = 4


@dataclass
class Camera:
    focal: float
    cx: float
    cy: float


def camera_from_fov(width: int, height: int, long_side_fov_deg: float) -> Camera:
    focal = (max(width, height) / 2) / math.tan(math.radians(long_side_fov_deg) / 2)
    return Camera(focal=focal, cx=width / 2, cy=height / 2)


def back_project(depth: np.ndarray, camera: Camera, step: int = GRID_STEP):
    """Return (points N×3, pixel coords N×2) on a coarse grid."""
    h, w = depth.shape
    vs, us = np.mgrid[0:h:step, 0:w:step]
    d = depth[vs, us]
    valid = np.isfinite(d) & (d > 0.1) & (d < 20)
    us, vs, d = us[valid], vs[valid], d[valid]
    x = (us - camera.cx) * d / camera.focal
    y = -(vs - camera.cy) * d / camera.focal
    points = np.stack([x, y, d], axis=1)
    return points, np.stack([us, vs], axis=1)


def _ransac_horizontal_plane(candidates, iterations, tolerance, rng):
    best_count, best = 0, None

    for _ in range(iterations):
        sample = candidates[rng.choice(len(candidates), 3, replace=False)]
        normal = np.cross(sample[1] - sample[0], sample[2] - sample[0])
        length = np.linalg.norm(normal)
        if length < 1e-6:
            continue
        normal /= length
        if normal[1] < 0:
            normal = -normal
        # The floor is roughly horizontal: phones are held roughly level.
        if normal[1] < 0.75:
            continue
        d = -normal @ sample[0]
        # The camera must be above the floor (0.5 to 2.5 m).
        if not 0.5 < d < 2.5:
            continue
        count = int((np.abs(candidates @ normal + d) < tolerance).sum())
        if count > best_count:
            best_count, best = count, (normal, d)

    return best_count, best


def fit_floor(points: np.ndarray, pixels: np.ndarray, image_height: int,
              iterations: int = 300, tolerance: float = 0.04, seed: int = 0):
    """RANSAC plane fit for the floor among points in the lower image.

    Table tops and bed tops are horizontal too, so after finding the
    biggest horizontal plane we keep looking for a lower one with enough
    support: the floor is the lowest horizontal surface.

    Returns (normal pointing up, d) for the plane normal·p + d = 0, or None.
    """
    candidates = points[pixels[:, 1] > image_height * 0.4]
    if len(candidates) < 50:
        return None

    rng = np.random.default_rng(seed)
    best_count, best = _ransac_horizontal_plane(candidates, iterations, tolerance, rng)
    if best is None:
        return None

    for _ in range(3):
        normal, d = best
        below = candidates[candidates @ normal + d < -0.15]
        if len(below) < max(50, best_count * 0.1):
            break
        count, lower = _ransac_horizontal_plane(below, iterations, tolerance, rng)
        if lower is None or count < best_count * 0.1:
            break
        best_count, best = count, lower

    # Refine with least squares on the inliers.
    normal, d = best
    inliers = candidates[np.abs(candidates @ normal + d) < tolerance]
    centre = inliers.mean(axis=0)
    _, _, vt = np.linalg.svd(inliers - centre)
    refined = vt[-1]
    if refined[1] < 0:
        refined = -refined
    return refined, float(-refined @ centre)


def floor_frame(floor):
    """Axes of a frame standing on the floor, facing the camera's direction."""
    if floor is None:
        normal, d = np.array([0.0, 1.0, 0.0]), 1.4
    else:
        normal, d = floor
    forward = np.array([0.0, 0.0, 1.0])
    forward = forward - (forward @ normal) * normal
    forward /= np.linalg.norm(forward)
    right = np.cross(normal, forward)
    return right, normal, forward, d


def to_floor_frame(points: np.ndarray, frame):
    right, up, forward, d = frame
    return np.stack([points @ right, points @ up + d, points @ forward], axis=1)


# ---------------------------------------------------------------------------
# Depth scale


REFERENCE_HEIGHTS = {"Door": 2.05, "Wardrobe": 2.05, "Fridge": 1.85}
TYPICAL_CAMERA_HEIGHT = 1.45      # phone held at chest or eye height
# Outside this range the depth is more likely wrong than the camera height.
CAMERA_HEIGHT_RANGE = (0.9, 1.65)


def depth_scale(camera_height, reference_ratios):
    """Correction factor for the metric depth.

    Monocular "metric" depth is often 10-40% off in a real room, which puts
    everything too far away (or too close). Two cues fix the scale:
    1. Tall objects with a standard height (doors, wardrobes, fridges):
       their measured height should match the real one.
    2. The camera height above the floor: people hold a phone at about
       1.3-1.6 m, so a floor measured 2.2 m below the camera means the
       depth is about 1.5x too large. A camera that seems higher than
       1.65 m is brought back to a typical 1.45 m.
    Returns the factor to multiply all distances by.
    """
    if reference_ratios:
        scale = float(np.median(reference_ratios))
    elif camera_height is not None:
        low, high = CAMERA_HEIGHT_RANGE
        if camera_height > high:
            scale = TYPICAL_CAMERA_HEIGHT / camera_height
        elif camera_height < low:
            scale = low / camera_height
        else:
            scale = 1.0
    else:
        scale = 1.0
    return float(np.clip(scale, 0.35, 1.8))


def reference_ratio(name, box, aligned, pixels, camera: Camera, frame):
    """Real height / measured height for a tall standard object, or None.

    Doors sit flush with the wall, so the 3D points can't tell where a door
    ends and the wall begins. Instead we measure the box: the top and bottom
    pixel rows are turned into camera rays and cut at the object's distance.
    This is only accurate when the object faces the camera (a door on the
    far wall), so objects seen at a steep angle are skipped.
    """
    real = REFERENCE_HEIGHTS.get(name)
    if real is None:
        return None
    x0, y0, x1, y1 = box
    inside = (
        (pixels[:, 0] >= x0) & (pixels[:, 0] <= x1)
        & (pixels[:, 1] >= y0) & (pixels[:, 1] <= y1)
        & (aligned[:, 1] > 0.3) & (aligned[:, 1] < 1.8)
    )
    if inside.sum() < 30:
        return None
    pts, px = aligned[inside], pixels[inside]
    horizontal = np.hypot(pts[:, 0], pts[:, 2])

    # Facing the camera: the left and right sides are about as far away.
    quarter = (x1 - x0) / 4
    left = horizontal[px[:, 0] < x0 + quarter]
    right = horizontal[px[:, 0] > x1 - quarter]
    if len(left) < 5 or len(right) < 5:
        return None
    if abs(np.median(left) - np.median(right)) > 0.12 * np.median(horizontal):
        return None
    distance = float(np.median(horizontal))
    u = (x0 + x1) / 2

    right_axis, up, forward, _ = frame

    def elevation(v):
        ray = np.array([(u - camera.cx) / camera.focal, -(v - camera.cy) / camera.focal, 1.0])
        return (ray @ up) / math.hypot(ray @ right_axis, ray @ forward)

    measured = distance * (elevation(y0) - elevation(y1))
    if measured < 0.8:
        return None
    return real / measured


# ---------------------------------------------------------------------------
# Wall directions


def wall_yaw(aligned: np.ndarray) -> float:
    """Rotation (radians, about the vertical) that lines the walls up with
    the x and z axes.

    Indoor walls meet at right angles, so when the point cloud is turned to
    the right angle, the wall points pile up in a few sharp peaks along x and
    z. We try every angle in 1-degree steps and keep the sharpest (lowest
    entropy) histograms. This handles photos taken from a corner or at an
    angle, not only straight at a wall.
    """
    band = aligned[(aligned[:, 1] > 0.3) & (aligned[:, 1] < 2.3)
                   & (np.hypot(aligned[:, 0], aligned[:, 2]) < 9)]   # not the view outside
    if len(band) < 200:
        return 0.0
    if len(band) > 20000:
        band = band[np.random.default_rng(0).choice(len(band), 20000, replace=False)]
    xz = band[:, [0, 2]]

    def entropy(values):
        bins = np.arange(values.min() - 0.05, values.max() + 0.1, 0.05)
        counts, _ = np.histogram(values, bins=bins)
        p = counts[counts > 0] / len(values)
        return float(-(p * np.log(p)).sum())

    best, best_score = 0.0, np.inf
    for degrees in np.arange(-45, 45, 1.0):
        a = math.radians(degrees)
        c, s = math.cos(a), math.sin(a)
        x = xz[:, 0] * c - xz[:, 1] * s
        z = xz[:, 0] * s + xz[:, 1] * c
        score = entropy(x) + entropy(z)
        if score < best_score:
            best, best_score = a, score
    return best


def rotate_yaw(points: np.ndarray, yaw: float) -> np.ndarray:
    c, s = math.cos(yaw), math.sin(yaw)
    out = points.copy()
    out[:, 0] = points[:, 0] * c - points[:, 2] * s
    out[:, 2] = points[:, 0] * s + points[:, 2] * c
    return out


# ---------------------------------------------------------------------------
# Room box


@dataclass
class RoomBox:
    """Walls in the wall-aligned frame; the camera is at (0, 0)."""
    left: float
    right: float
    near: float
    far: float
    camera_height: float
    seen: dict

    @property
    def length(self) -> float:
        return self.right - self.left

    @property
    def width(self) -> float:
        return self.far - self.near

    def to_designer(self, x, z):
        """Wall-aligned frame → designer (centred, back wall at -width/2)."""
        return x - (self.left + self.right) / 2, -(z - (self.near + self.far) / 2)

    def walls(self, x, z):
        """Distance from (x, z) to each wall, by designer wall name."""
        return {
            "back": abs(self.far - z),
            "front": abs(z - self.near),
            "left": abs(x - self.left),
            "right": abs(self.right - x),
        }


def _side(values, heights, sign):
    """Position of the wall on one side, and whether a wall was really seen.

    The wall is the outermost *dense* surface on that side. Two things are
    ignored on purpose:
    - the view through a window (the street or a building 10+ m away), which
      would otherwise make the room huge: a real wall also has points high
      up (2.2-2.6 m, above window heads), the outside view does not;
    - a few stray points far away (depth noise at edges).
    """
    keep = values * sign > 0.3
    side, side_h = values[keep] * sign, heights[keep]
    if len(side) < 30:
        return None, False

    side = np.minimum(side, 20)
    bins = np.arange(0.3, side.max() + 0.1, 0.05)
    if len(bins) < 3:
        return float(np.median(side)) * sign, False
    counts, edges = np.histogram(side, bins=bins)
    smooth = np.convolve(counts, [1, 2, 1], mode="same") / 4
    peak = smooth.max()

    for index in np.argsort(-edges[:-1]):          # outermost first
        if smooth[index] < max(0.2 * peak, 15):
            continue
        lo, hi = edges[index] - 0.05, edges[index + 1] + 0.05
        on_wall = (side >= lo) & (side <= hi)
        high = (side_h[on_wall] > 2.15).mean() if on_wall.any() else 0
        low = (side_h[on_wall] < 0.8).mean() if on_wall.any() else 0
        # A wall reaches above the window heads or below the window sills.
        if high >= 0.04 or low >= 0.1 or smooth[index] >= 0.6 * peak:
            return float(np.median(side[on_wall])) * sign, True

    return float(np.percentile(side, 90)) * sign, False


def estimate_room(aligned: np.ndarray, camera_height: float) -> RoomBox:
    """Room extents from the wall-aligned point cloud (x, y height, z)."""
    band = aligned[(aligned[:, 1] > 0.15) & (aligned[:, 1] < 2.6)]
    if len(band) < 50:
        band = aligned

    edges, seen = {}, {}
    for name, axis, sign in (("left", 0, -1), ("right", 0, 1), ("near", 2, -1), ("far", 2, 1)):
        edges[name], seen[name] = _side(band[:, axis], band[:, 1], sign)

    # Walls that are behind the camera or out of view: assume the camera
    # stands about 40 cm from them (the scan tip says to stand at a wall).
    left = edges["left"] if edges["left"] is not None else -CAMERA_TO_FRONT_WALL
    right = edges["right"] if edges["right"] is not None else CAMERA_TO_FRONT_WALL
    near = edges["near"] if edges["near"] is not None else -CAMERA_TO_FRONT_WALL
    far = edges["far"] if edges["far"] is not None else 1.5
    if not seen["near"]:
        near = min(near, -CAMERA_TO_FRONT_WALL)

    return RoomBox(
        left=min(left, -0.4), right=max(right, 0.4),
        near=min(near, -0.3), far=float(np.clip(far, 1.0, 12)),
        camera_height=camera_height, seen=seen,
    )


def box_points(aligned, pixels, box, lower_part=0.65):
    """Aligned points inside the lower part of an image box."""
    x0, y0, x1, y1 = box
    top = y0 + (y1 - y0) * (1 - lower_part)
    inside = (
        (pixels[:, 0] >= x0) & (pixels[:, 0] <= x1)
        & (pixels[:, 1] >= top) & (pixels[:, 1] <= y1)
    )
    return aligned[inside]


def place_object(name, box, kind, aligned, pixels, room: RoomBox, item_size):
    """Designer position of one detected object, or None if it has no depth.

    kind: "floor", "wall" or "ceiling".
    """
    width_x, depth_z, height = item_size

    if kind == "ceiling":
        x0, y0, x1, y1 = box
        points = box_points(aligned, pixels, (x0, y0, x1, y0 + (y1 - y0) * 0.6), 1.0)
        points = points[points[:, 1] > 1.6] if (points[:, 1] > 1.6).sum() >= 5 else points
    elif kind == "wall":
        points = box_points(aligned, pixels, box, 1.0)
    else:
        points = box_points(aligned, pixels, box, 0.65)
        points = points[points[:, 1] > 0.05]       # floor that leaked into the box
        # Something in front (a bed in front of a dresser) can cover the
        # bottom of the box. The top of the box is always the object itself,
        # so keep only points about as far away as the top part.
        x0, y0, x1, y1 = box
        top = box_points(aligned, pixels, (x0, y0, x1, y0 + (y1 - y0) * 0.3), 1.0)
        top = top[top[:, 1] > 0.05]
        if len(points) >= 5 and len(top) >= 5:
            reference = float(np.median(np.hypot(top[:, 0], top[:, 2])))
            distance = np.hypot(points[:, 0], points[:, 2])
            near = np.abs(distance - reference) < max(0.6, depth_z, width_x * 0.6)
            if near.sum() >= 5:
                points = points[near]
    if len(points) < 5:
        return None

    xz = points[:, [0, 2]]
    centre = np.median(xz, axis=0)
    ray = centre / max(np.linalg.norm(centre), 1e-6)

    if kind == "floor":
        # The visible front surface plus half the object's depth ≈ its centre.
        along = xz @ ray
        front = float(np.percentile(along, 25))
        side = centre - (centre @ ray) * ray
        centre = side + ray * (front + depth_z / 2)

    x, z = float(centre[0]), float(centre[1])
    x = float(np.clip(x, room.left, room.right))
    z = float(np.clip(z, room.near, room.far))
    room_x, room_z = room.to_designer(x, z)

    if kind == "wall":
        gaps = room.walls(x, z)
        gaps.pop("front")  # the camera is in front; that wall is not in view
        wall = min(gaps, key=gaps.get)
        bottom = float(np.percentile(points[:, 1], 5))
        return {
            "name": name,
            "wall": wall,
            "x": round(room_x, 2),
            "y": 0.0 if name == "Door" else round(float(np.clip(bottom, 0.1, 2.4)), 2),
            "z": round(room_z, 2),
            "angle": 0,
        }

    angle = 0
    if kind == "floor":
        gaps = room.walls(x, z)
        nearest = min(gaps, key=gaps.get)
        if gaps[nearest] < max(width_x, depth_z) / 2 + 0.5:
            # Back against the nearest wall, facing into the room.
            angle = {"back": 0, "left": 90, "front": 180, "right": 270}[nearest]

    return {
        "name": name,
        "wall": None,
        "x": round(room_x, 2),
        "y": 0.0,
        "z": round(room_z, 2),
        "angle": angle,
    }


def median_colour(image: np.ndarray, pixels: np.ndarray, mask: np.ndarray):
    chosen = pixels[mask]
    if len(chosen) < 20:
        return None
    colours = image[chosen[:, 1], chosen[:, 0], :3]
    return np.median(colours, axis=0)


def dominant_colour(image: np.ndarray, pixels: np.ndarray, mask: np.ndarray):
    """The most common colour among the chosen pixels.

    A median per channel mixes colours (pink wall + brown wardrobe = brown);
    instead we group pixels into coarse colour cells and average the
    biggest group.
    """
    chosen = pixels[mask]
    if len(chosen) < 20:
        return None
    colours = image[chosen[:, 1], chosen[:, 0], :3].astype(float)
    cells = (colours // 24).astype(int)
    keys = cells[:, 0] * 10000 + cells[:, 1] * 100 + cells[:, 2]
    values, counts = np.unique(keys, return_counts=True)
    best = values[np.argmax(counts)]
    # Include the neighbouring cells so shading on the wall is averaged in.
    centre = np.array([best // 10000, (best // 100) % 100, best % 100])
    near = np.abs(cells - centre).max(axis=1) <= 1
    return colours[near].mean(axis=0)


def wall_mask(aligned, pixels, room: "RoomBox", boxes, low=1.0, high=2.5, tolerance=0.15):
    """Points on any wall that was seen, between low and high (metres),
    outside every detected object's box."""
    x, y, z = aligned[:, 0], aligned[:, 1], aligned[:, 2]
    on_wall = np.zeros(len(aligned), bool)
    for name, value, coord in (("left", room.left, x), ("right", room.right, x), ("far", room.far, z)):
        if room.seen.get(name):
            on_wall |= np.abs(coord - value) < tolerance
    on_wall &= (y > low) & (y < high)
    return on_wall & ~in_boxes(pixels, boxes)


def in_boxes(pixels, boxes):
    inside = np.zeros(len(pixels), bool)
    for x0, y0, x1, y1 in boxes:
        inside |= (
            (pixels[:, 0] >= x0) & (pixels[:, 0] <= x1)
            & (pixels[:, 1] >= y0) & (pixels[:, 1] <= y1)
        )
    return inside


def to_hex(colour) -> str:
    return "#" + "".join(f"{int(np.clip(c, 0, 255)):02x}" for c in colour)
