# Photo to 3D room

Users photograph their room and Renovision turns the photos into a 3D model
they can edit. There are two parts.

## 1. AI room scan → editable 3D room

The scan has three AI engines, chosen in the scan form:

- **Renovision AI service (default, open-source, most accurate).** A small
  Python service in `ai-service/` running Grounding DINO (object detection)
  and Depth Anything V2 Metric Indoor (depth in metres) on the user's
  computer. The metric depth becomes a 3D point cloud; a RANSAC fit finds the
  floor plane, the walls give the room size, and each detected object gets a
  real 3D position. See `ai-service/README.md`.

- **Open-source models on this device (default, free).** Runs two Hugging
  Face models (SegFormer and Depth Anything V2) in the browser with transformers.js; no API key and no server
  call. See "On-device scan" below.
- **Cloud AI on the server.** Sends the photos to the backend, which calls
  Gemini or Claude (steps below).

### On-device scan (open-source models)

Implemented in `front end/src/localScan.js` and `front end/src/localModels.js`.

1. **Semantic segmentation – SegFormer-B2 (ADE20K)**
   (`Xenova/segformer-b2-finetuned-ade-512-512`, with SegFormer-B0 as a
   smaller backup). It labels every pixel with one of 150 ADE20K classes
   (wall, floor, bed, sofa, door, windowpane, curtain, …). Each furniture,
   door or window region is split into separate objects (connected
   components) with a bounding box, and mapped to an item in the furniture
   library. The wall and floor regions give the wall colour, the floor
   colour and the line where the floor meets the far wall.
2. **Room type** is chosen by weighted votes of the detected objects (a bed
   votes for Bedroom, a toilet for Bathroom, …) unless the user picked one.
3. **Depth estimation – Depth Anything V2 small**
   (`onnx-community/depth-anything-v2-small`) gives a relative depth map of
   the first photo.
4. **Geometry.** Assuming a phone camera (≈66° field of view, held at 1.4 m),
   the row where the floor meets the far wall gives the room depth, and each
   object's distance comes from its known real size and where it touches the
   floor. When the floor edge isn't visible, the object distances calibrate
   the depth map, which then gives the far wall. The camera's field of view
   at that distance gives the room length. If the user enters the
   longest wall, everything is scaled to it.
5. **Placement.** Objects are placed by projecting their box centre into the
   room; doors, windows and other wall items snap to the nearest wall.
   Objects seen only in the extra photos are added near the front for the
   user to drag into place.
6. **Colours.** The wall and floor colours are the median colours of the
   pixels SegFormer labelled as wall and floor.

Limitations: single-photo layout estimation is approximate (best when the
first photo is taken from one wall straight at the opposite wall); the first
scan downloads the models (cached afterwards) and takes longer on computers
without WebGPU.

### Cloud scan

Flow: **Design my space → Scan my room from photos**. The steps below describe the cloud engine.

1. The user adds 1–4 photos (phone camera or upload). The browser shrinks each
   photo to at most 1568 px before upload.
2. `POST /api/room-scan` (logged-in users only, 30 scans per hour) sends the
   photos to Claude's vision model with a prompt that describes the designer's
   coordinate system and the furniture library.
3. Claude answers with JSON: room type, length and width, wall colour, floor
   material, and each recognised furniture item with its position.
4. The backend validates everything (`sanitizeScan` in `backend/roomScan.js`):
   unknown room types and furniture are dropped, numbers are clamped, and if
   the user typed the real length of the longest wall, the whole room is
   scaled to match it.
5. **Open in 3D designer** loads the result into the existing Room Designer,
   where every wall, colour and item can be edited, moved or removed.

### Setup

```
cd backend
npm install
cp .env.example .env    # then fill in SESSION_SECRET and ANTHROPIC_API_KEY
node server.js
```

| Variable | Meaning |
| --- | --- |
| `AI_PROVIDER` | `claude` (default) or `demo`. `demo` returns a fixed sample bedroom without calling any API, which is handy for presentations without internet. |
| `ANTHROPIC_API_KEY` | Claude API key from https://console.anthropic.com |
| `CLAUDE_MODEL` | Optional. Defaults to `claude-opus-5-5`. |

### Review step

Every engine's result opens a review screen first: the detected items are
drawn as numbered boxes on the photos, and the user can untick wrong items,
change an item's type, add missed ones, and correct the room type, size and
wall colour before the 3D room is built (`front end/src/ScanReview.jsx`).

## 2. Photo in 3D (depth preview)

Each photo has a **View in 3D** button. It runs the Depth Anything V2 (small)
model in the browser with transformers.js (WebGPU when available, otherwise
WebAssembly). The model estimates how far away every pixel is; `depthMesh.js`
pushes each pixel back along its camera ray by that distance and textures the
mesh with the photo, so the user can orbit around their real room. Triangles
across big depth jumps are dropped so objects don't smear into the wall.

The photo never leaves the device. The model (about 25 MB) downloads from
Hugging Face the first time and is cached by the browser after that.

## Files

- `backend/roomScan.js` – scan endpoint, Claude call, prompt, validation
- `front end/src/RoomScan.jsx` / `RoomScan.css` – photo upload and scan UI
- `front end/src/DepthPreview.jsx` – depth model + 3D viewer
- `front end/src/depthMesh.js` – depth map → 3D mesh
- `front end/src/RoomDesigner.jsx` – `applyScan` loads a scan into the editor
