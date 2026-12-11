# Photo to 3D room

Users photograph their room and Renovision turns the photos into a 3D model
they can edit. There are two parts.

## 1. AI room scan → editable 3D room

Flow: **Design my space → Scan my room from photos**.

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
