"""Turn a metric depth map and object boxes into a room layout.

Pure NumPy so it can be tested without the AI models.

Coordinates
-----------
Camera: x right, y up, z forward (metres), from the metric depth map.
Room (Renovision designer): centred on (0, 0); x along "length", z along
"width"; the back wall is at z = -width / 2, the camera stands near the
front wall looking towards the back wall (-z).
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


@dataclass
class RoomBox:
    left: float
    right: float
    back: float      # distance from the camera to the back wall
    camera_height: float

    @property
    def length(self) -> float:
        return self.right - self.left

    @property
    def width(self) -> float:
        return self.back + CAMERA_TO_FRONT_WALL


def estimate_room(aligned: np.ndarray, camera_height: float) -> RoomBox:
    """Room extents from the aligned point cloud (x right, y height, z forward)."""
    wall_band = aligned[(aligned[:, 1] > 0.15) & (aligned[:, 1] < 2.3)]
    if len(wall_band) < 50:
        wall_band = aligned

    # The walls are the farthest surfaces; percentiles ignore stray points
    # (for example the view through a window).
    back = float(np.percentile(wall_band[:, 2], 96))
    left = float(np.percentile(wall_band[:, 0], 1))
    right = float(np.percentile(wall_band[:, 0], 99))

    return RoomBox(
        left=min(left, -0.8),
        right=max(right, 0.8),
        back=float(np.clip(back, 1.5, 12)),
        camera_height=camera_height,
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


def place_object(name, box, is_wall_item, aligned, pixels, room: RoomBox,
                 item_size):
    """Room position of one detected object, or None if it has no depth."""
    points = box_points(aligned, pixels, box, 1.0 if is_wall_item else 0.65)
    # Ignore floor and wall points that leaked into the box.
    if not is_wall_item:
        points = points[points[:, 1] > 0.05]
    if len(points) < 5:
        return None

    width_x, depth_z, height = item_size
    x = float(np.median(points[:, 0]))
    # The visible front surface plus half the object's depth ≈ its centre.
    front = float(np.percentile(points[:, 2], 25))
    distance = front + (0 if is_wall_item else depth_z / 2)

    centre_x = (room.left + room.right) / 2
    camera_z = room.width / 2 - CAMERA_TO_FRONT_WALL
    room_x = x - centre_x
    room_z = camera_z - distance

    if is_wall_item:
        gaps = {
            "back": abs(distance - room.back),
            "left": abs(x - room.left),
            "right": abs(x - room.right),
        }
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
    if room_x < -room.length / 2 + 0.7:
        angle = 90
    elif room_x > room.length / 2 - 0.7:
        angle = 270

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


def to_hex(colour) -> str:
    return "#" + "".join(f"{int(np.clip(c, 0, 255)):02x}" for c in colour)
