# Renovision AI service

Open-source room scanning that runs on your own computer. No API keys, no paid services.

| Step | Model | What it does |
| --- | --- | --- |
| Object detection | [Grounding DINO](https://huggingface.co/IDEA-Research/grounding-dino-base) (`IDEA-Research/grounding-dino-base`) | Finds furniture, doors and windows from text prompts ("bed. sofa. door. window. …") |
| Metric depth | [Depth Anything V2 Metric Indoor](https://huggingface.co/depth-anything/Depth-Anything-V2-Metric-Indoor-Base-hf) | Distance in metres for every pixel, trained on indoor scenes |
| Room geometry | `geometry.py` (NumPy) | Depth → 3D point cloud → RANSAC floor plane → depth-scale correction → wall alignment → room size → 3D position of each object |

Depth-scale correction: monocular metric depth is often 10-40% off, which makes the room look too far away. The scan corrects it with doors, wardrobes and fridges facing the camera (known standard heights) or, without those, with the camera height above the floor (a phone is held at about 1.3-1.6 m). Typing the longest wall in the website overrides both.

Wall alignment: the point cloud is turned about the vertical until the walls line up with the axes, so photos taken from a corner work too.

Detected items include furniture, doors, windows, air conditioners, chandeliers and ceiling lights.

Tests: `.venv/bin/pip install pytest && .venv/bin/python -m pytest tests -s` builds synthetic rooms with known sizes and checks the scan against them.

The camera's field of view is read from the photo's EXIF data (35 mm focal length) when available.

## Run (Mac)

```bash
cd ai-service
./run.sh
```

The first run creates a Python environment and installs PyTorch and Transformers (a few minutes). The first scan downloads the models (about 1.5 GB, cached afterwards). Keep this terminal open while using the website; it listens on http://localhost:8000.

On an Intel Mac the models run on the CPU, so a scan takes about a minute.

Options (environment variables): `AI_DEVICE=cpu` if the Apple GPU gives errors, `DETECTION_THRESHOLD=0.3` to make detection stricter (higher) or find more items (lower).

Debugging a scan: every scan saves `debug/detections.jpg` (green boxes kept, red boxes dropped), `debug/depth.png`, `debug/topdown.png` (the room from above, camera = red dot, walls = blue box, 1 m ticks) and `debug/scan.json` (camera height, depth correction, walls found).

## API

- `GET /health`
- `POST /scan` (multipart): `photos` (1–4 files), `catalogs` (JSON with `floorCatalog`, `wallCatalog`, `models` from the designer), optional `roomType`, `knownLength`. Returns the same `scan` shape as the other engines, plus `source` (photo, box, score) on each item for the review screen.
