// On-device room scanning with open-source models (no paid API).
//
// 1. SegFormer (semantic segmentation, trained on the ADE20K scene dataset)
//    labels every pixel of every photo: wall, floor, bed, sofa, door,
//    window, curtain, ... Each labelled region is split into separate
//    objects (connected components) with a bounding box.
// 2. Depth Anything V2 estimates a depth map of the first photo.
// 3. Camera geometry turns the boxes into metres: every catalog item has a
//    known real size, so its size in the photo tells us how far away it is;
//    the line where the floor meets the far wall gives the room depth.
// 4. The result has the same shape as the cloud scan, so the Room Designer
//    loads it the same way.
//
// buildRoom() is pure (no models, no DOM) so it can be unit-tested.

import {
  loadDepthEstimator,
  loadSegmenter,
  onModelProgress,
  photoToCanvas,
} from './localModels.js'

// Typical phone main camera: about 66° across the long side of the photo.
const longSideFov = 66
const cameraHeight = 1.4
const ceilingHeight = 2.7
// Lights that hang from the ceiling (floor-catalog items drawn at the top).
const ceilingItems = new Set(['Ceiling light', 'Chandelier'])
// Assume the photo is taken standing about this far in front of a wall.
const cameraToWall = 0.4
const segmentationSide = 640
const depthSide = 518

// ADE20K class → catalog items. The first item that exists in the chosen
// room type is used.
const segmentClasses = {
  bed: ['Bed', 'Single bed'],
  sofa: ['Sofa'],
  armchair: ['Armchair', 'Office chair'],
  'swivel chair': ['Office chair', 'Dining chair'],
  chair: ['Dining chair', 'Office chair', 'Armchair'],
  stool: ['Bar stool', 'Dining chair'],
  bench: ['Bench', 'Ottoman'],
  ottoman: ['Ottoman', 'Bench'],
  'coffee table': ['Coffee table', 'Side table'],
  table: ['Dining table', 'Desk', 'Coffee table', 'Side table'],
  desk: ['Desk', 'Dining table'],
  'kitchen island': ['Kitchen island'],
  wardrobe: ['Wardrobe', 'Storage cabinet', 'Cabinet'],
  cabinet: ['Cabinet', 'Storage cabinet', 'Nightstand', 'Dresser', 'Filing cabinet', 'TV stand'],
  'chest of drawers': ['Dresser', 'Sideboard', 'Filing cabinet', 'Nightstand'],
  buffet: ['Sideboard', 'Dresser', 'TV stand'],
  counter: ['Cabinet', 'Vanity'],
  countertop: ['Cabinet', 'Vanity'],
  bookcase: ['Bookshelf'],
  shelf: ['Bookshelf', 'Wall shelf'],
  lamp: ['Floor lamp', 'Wall light'],
  plant: ['Plant'],
  flower: ['Plant'],
  rug: ['Rug'],
  refrigerator: ['Fridge'],
  stove: ['Stove'],
  oven: ['Stove'],
  dishwasher: ['Dishwasher'],
  sink: ['Kitchen sink', 'Vanity'],
  toilet: ['Toilet'],
  bathtub: ['Bathtub'],
  shower: ['Shower tray'],
  washer: ['Washing machine'],
  basket: ['Laundry basket'],
  door: ['Door'],
  'screen door': ['Door'],
  windowpane: ['Window', 'Large window'],
  curtain: ['Curtains'],
  blind: ['Curtains'],
  'television receiver': ['Wall TV'],
  screen: ['Wall TV'],
  'crt screen': ['Wall TV'],
  mirror: ['Mirror'],
  painting: ['Picture frame'],
  poster: ['Picture frame'],
  clock: ['Wall clock'],
  'bulletin board': ['Whiteboard'],
  sconce: ['Wall light'],
  chandelier: ['Chandelier', 'Ceiling light'],
  light: ['Ceiling light', 'Chandelier'],
}

// Big objects are usually one piece even when something hides part of them,
// so their regions are merged instead of split into several objects.
const singlePieceClasses = new Set([
  'bed', 'sofa', 'wardrobe', 'bathtub', 'refrigerator', 'kitchen island',
  'rug', 'desk', 'table', 'coffee table', 'television receiver', 'screen',
  'counter', 'countertop', 'shower',
])

// Which objects suggest which room type.
const roomVotes = {
  Bedroom: { Bed: 5, 'Single bed': 5, Nightstand: 2, Wardrobe: 2, Dresser: 1 },
  'Living room': { Sofa: 4, Armchair: 2, 'Coffee table': 2, 'TV stand': 2, 'Wall TV': 1 },
  Kitchen: { Fridge: 4, Stove: 4, 'Kitchen sink': 3, Dishwasher: 3, 'Kitchen island': 3, Cabinet: 1, 'Dining table': 1 },
  Bathroom: { Toilet: 5, Bathtub: 5, 'Shower tray': 4, Vanity: 3, 'Washing machine': 1 },
  Office: { Desk: 3, 'Office chair': 3, 'Filing cabinet': 3, Whiteboard: 2, Bookshelf: 1 },
}

const maxPerItem = {
  'Dining chair': 8,
  'Bar stool': 4,
  Window: 4,
  'Large window': 2,
  Door: 2,
  Curtains: 3,
  Plant: 4,
  'Picture frame': 4,
}

// Regions smaller than this share of the photo are ignored as noise.
const minAreaShare = 0.004
const gridStep = 4

function realHeight(models, name) {
  return models[name]?.[2] ?? 1
}

function median(values) {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

function percentile(values, fraction) {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function round(value) {
  return Math.round(value * 100) / 100
}

function toHex(r, g, b) {
  return `#${[r, g, b]
    .map((value) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0'))
    .join('')}`
}

function normaliseLabel(label) {
  return String(label ?? '').trim().toLowerCase()
}

function maskValue(mask, x, y, width, height) {
  const mx = Math.min(mask.width - 1, Math.floor((x / width) * mask.width))
  const my = Math.min(mask.height - 1, Math.floor((y / height) * mask.height))
  return mask.data[(my * mask.width + mx) * (mask.channels ?? 1)] > 127
}

// Split one class mask into objects (8-connected regions on a coarse grid).
function maskToObjects(label, mask, width, height) {
  const cols = Math.ceil(width / gridStep)
  const rows = Math.ceil(height / gridStep)
  const filled = new Uint8Array(cols * rows)

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (maskValue(mask, col * gridStep, row * gridStep, width, height)) {
        filled[row * cols + col] = 1
      }
    }
  }

  const seen = new Uint8Array(cols * rows)
  const regions = []

  for (let start = 0; start < filled.length; start += 1) {
    if (!filled[start] || seen[start]) continue

    const stack = [start]
    seen[start] = 1
    let cells = 0
    let xmin = Infinity
    let ymin = Infinity
    let xmax = -Infinity
    let ymax = -Infinity

    while (stack.length) {
      const cell = stack.pop()
      const col = cell % cols
      const row = (cell - col) / cols
      cells += 1
      xmin = Math.min(xmin, col)
      xmax = Math.max(xmax, col)
      ymin = Math.min(ymin, row)
      ymax = Math.max(ymax, row)

      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nc = col + dx
          const nr = row + dy
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue
          const next = nr * cols + nc
          if (filled[next] && !seen[next]) {
            seen[next] = 1
            stack.push(next)
          }
        }
      }
    }

    regions.push({
      cells,
      box: {
        xmin: xmin * gridStep,
        ymin: ymin * gridStep,
        xmax: Math.min(width, (xmax + 1) * gridStep),
        ymax: Math.min(height, (ymax + 1) * gridStep),
      },
    })
  }

  const minCells = minAreaShare * cols * rows
  let kept = regions.filter((region) => region.cells >= minCells)

  if (singlePieceClasses.has(label) && kept.length > 1) {
    const box = {
      xmin: Math.min(...kept.map((region) => region.box.xmin)),
      ymin: Math.min(...kept.map((region) => region.box.ymin)),
      xmax: Math.max(...kept.map((region) => region.box.xmax)),
      ymax: Math.max(...kept.map((region) => region.box.ymax)),
    }
    kept = [{ cells: kept.reduce((sum, region) => sum + region.cells, 0), box }]
  }

  return kept.map((region) => ({
    label,
    box: region.box,
    // Share of the photo covered, used as a rough confidence.
    score: region.cells / (cols * rows),
  }))
}

/**
 * Turn segmentation masks into objects plus the wall and floor masks.
 * segments: [{ label, mask: { width, height, data, channels } }]
 */
export function segmentsToObjects(segments, width, height) {
  const objects = []
  let wall = null
  let floor = null

  for (const segment of segments) {
    const label = normaliseLabel(segment.label)

    if (label === 'wall') wall = segment.mask
    else if (label === 'floor') floor = segment.mask
    else if (segmentClasses[label]) {
      objects.push(...maskToObjects(label, segment.mask, width, height))
    }
  }

  return { objects, wall, floor }
}

function chooseRoomType(objects, catalogs, roomHint) {
  if (roomHint) return roomHint

  const scores = Object.fromEntries(
    Object.keys(catalogs.floorCatalog).map((type) => [type, 0]),
  )

  for (const object of objects) {
    for (const [type, votes] of Object.entries(roomVotes)) {
      for (const name of segmentClasses[object.label]) {
        if (votes[name]) scores[type] += votes[name]
      }
    }
  }

  const [best, score] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0]
  return score > 0 ? best : 'Living room'
}

function catalogName(label, roomType, catalogs) {
  const allowed = new Set([
    ...catalogs.floorCatalog[roomType],
    ...catalogs.wallCatalog[roomType],
  ])
  return segmentClasses[label].find((name) => allowed.has(name)) ?? null
}

function sampleDisparity(depth, box, width, height) {
  if (!depth) return NaN

  // Lower middle of the box: usually the object itself, not what is behind it.
  const x1 = (box.xmin + (box.xmax - box.xmin) * 0.3) / width
  const x2 = (box.xmin + (box.xmax - box.xmin) * 0.7) / width
  const y1 = (box.ymin + (box.ymax - box.ymin) * 0.5) / height
  const y2 = (box.ymin + (box.ymax - box.ymin) * 0.9) / height

  const values = []

  for (let y = Math.floor(y1 * depth.height); y < Math.ceil(y2 * depth.height); y += 2) {
    for (let x = Math.floor(x1 * depth.width); x < Math.ceil(x2 * depth.width); x += 2) {
      if (x >= 0 && y >= 0 && x < depth.width && y < depth.height) {
        values.push(depth.data[(y * depth.width + x) * depth.channels] / 255)
      }
    }
  }

  return median(values)
}

// Median colour of the photo pixels inside a mask.
function maskColour(pixels, mask, width, height) {
  if (!pixels || !mask) return null

  const r = []
  const g = []
  const b = []

  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      if (!maskValue(mask, x, y, width, height)) continue

      const px = Math.min(pixels.width - 1, Math.floor((x / width) * pixels.width))
      const py = Math.min(pixels.height - 1, Math.floor((y / height) * pixels.height))
      const index = (py * pixels.width + px) * 4

      r.push(pixels.data[index])
      g.push(pixels.data[index + 1])
      b.push(pixels.data[index + 2])
    }
  }

  if (r.length < 20) return null
  return [median(r), median(g), median(b)]
}

function describeFloor(colour) {
  if (!colour) return ''
  const [r, g, b] = colour
  const light = (r + g + b) / 3
  const warm = r - b
  const tone = light > 185 ? 'light' : light > 110 ? 'medium' : 'dark'
  const kind = warm > 35 ? 'wood-toned' : 'grey or tiled'
  return `${tone} ${kind} floor (${toHex(r, g, b)})`
}

// The far edge of the floor in the middle of the photo: where it meets the
// back wall. Returns the image row, or NaN when no floor is visible there.
function farFloorRow(floor, width, height) {
  if (!floor) return NaN

  const rows = []

  for (let x = width * 0.35; x <= width * 0.65; x += width / 30) {
    for (let y = height * 0.3; y < height; y += 2) {
      if (maskValue(floor, x, y, width, height)) {
        rows.push(y)
        break
      }
    }
  }

  return rows.length >= 4 ? median(rows) : NaN
}

/**
 * Turn model outputs into a room description.
 *
 * photos: [{ width, height, segments: [{ label, mask }],
 *            depth?: { width, height, data, channels },
 *            pixels?: { width, height, data (RGBA) } }]
 * Only the first photo needs depth and pixels: it sets the room layout.
 */
export function buildRoom({ photos, catalogs, roomHint, knownLength }) {
  const { models } = catalogs

  const analysed = photos.map((photo) => ({
    ...photo,
    ...segmentsToObjects(photo.segments, photo.width, photo.height),
  }))

  const roomType = chooseRoomType(
    analysed.flatMap((photo) => photo.objects),
    catalogs,
    roomHint,
  )

  const wallItems = new Set(catalogs.wallCatalog[roomType])

  const named = analysed.map((photo) =>
    photo.objects
      .map((object) => ({ ...object, name: catalogName(object.label, roomType, catalogs) }))
      .filter((object) => object.name),
  )

  const [main] = analysed
  const W = main.width
  const H = main.height
  const focal = (Math.max(W, H) / 2) / Math.tan((longSideFov / 2) * Math.PI / 180)
  const cx = W / 2
  const cy = H / 2

  // Room depth, first cue: where the floor meets the far wall.
  const floorRow = farFloorRow(main.floor, W, H)
  const floorFarWall = floorRow - cy > H * 0.02
    ? (cameraHeight * focal) / (floorRow - cy)
    : NaN

  // Distance to every object in the main photo, from its known real size.
  const placed = named[0].map((object) => {
    const { box } = object
    let { name } = object
    const boxHeight = Math.max(1, box.ymax - box.ymin)
    const estimates = []
    const isWallItem = wallItems.has(name)
    const isCeilingItem = ceilingItems.has(name)
    const belowHorizon = box.ymax - cy
    const aboveHorizon = cy - box.ymin

    // Ceiling lights: the top of the box touches the ceiling.
    if (isCeilingItem && aboveHorizon > H * 0.03 && box.ymin > 2) {
      estimates.push(((ceilingHeight - cameraHeight) * focal) / aboveHorizon)
    }

    if (!isCeilingItem && (!isWallItem || name === 'Door') && belowHorizon > H * 0.03 && box.ymax < H * 0.98) {
      estimates.push((cameraHeight * focal) / belowHorizon)
    }

    // Size cue only when the object is not cut off by the photo edge.
    if (name !== 'Rug' && box.ymin > 2 && box.ymax < H - 2) {
      estimates.push((realHeight(models, name) * focal) / boxHeight)
    }

    // Bottom cut off by the photo edge: the top of a low object, seen from
    // above, still gives its distance.
    const objectTop = realHeight(models, name)
    if (!isWallItem && !isCeilingItem && box.ymax >= H - 2 && objectTop < cameraHeight - 0.2 && box.ymin - cy > H * 0.03) {
      estimates.push(((cameraHeight - objectTop) * focal) / (box.ymin - cy))
    }

    // Doors and windows in the middle of the photo are on the far wall.
    const centre = (box.xmin + box.xmax) / 2
    if (isWallItem && Number.isFinite(floorFarWall) && centre > W * 0.15 && centre < W * 0.85) {
      estimates.length = 0
      estimates.push(floorFarWall)
    }

    const distance = clamp(median(estimates) || 3, 0.6, 12)

    // Wide windows become "Large window".
    if (name === 'Window' && wallItems.has('Large window')) {
      const realWidth = ((box.xmax - box.xmin) * distance) / focal
      if (realWidth > 1.6) name = 'Large window'
    }

    return {
      ...object,
      name,
      isWallItem,
      distance,
      disparity: sampleDisparity(main.depth, box, W, H),
    }
  })

  let farWall = floorFarWall

  // Otherwise calibrate the depth map with the object distances
  // (distance ≈ k / disparity) and read the far wall from it.
  if (!Number.isFinite(farWall) && main.depth) {
    const k = median(
      placed
        .filter((item) => item.disparity > 0.02)
        .map((item) => item.distance * item.disparity),
    )

    if (Number.isFinite(k)) {
      const disparities = []
      const { depth } = main

      for (let y = Math.floor(depth.height * 0.15); y < depth.height * 0.6; y += 2) {
        for (let x = Math.floor(depth.width * 0.2); x < depth.width * 0.8; x += 2) {
          disparities.push(depth.data[(y * depth.width + x) * depth.channels] / 255)
        }
      }

      farWall = k / Math.max(0.02, percentile(disparities, 0.1))
    }
  }

  if (!Number.isFinite(farWall)) {
    farWall = placed.length
      ? Math.max(...placed.map((item) => item.distance)) + 0.5
      : 3.5
  }

  farWall = clamp(farWall, 1.8, 10)

  const horizontalFov = 2 * Math.atan(W / 2 / focal)
  const visibleSpan = 2 * farWall * Math.tan(horizontalFov / 2)

  const objectXs = placed.map((item) => {
    const u = (item.box.xmin + item.box.xmax) / 2
    return ((u - cx) * item.distance) / focal
  })

  const objectSpan = objectXs.length
    ? Math.max(...objectXs.map(Math.abs)) * 2 + 0.8
    : 0

  let length = clamp(Math.max(visibleSpan * 0.95, objectSpan), 2, 12)
  let width = clamp(farWall + cameraToWall, 2, 12)
  let scale = 1

  if (knownLength) {
    scale = knownLength / Math.max(length, width)
    length *= scale
    width *= scale
  }

  const cameraZ = width / 2 - cameraToWall * scale
  const items = []
  const counts = {}

  function addItem(item) {
    counts[item.name] = (counts[item.name] ?? 0) + 1
    if (counts[item.name] > (maxPerItem[item.name] ?? 3)) return
    items.push(item)
  }

  placed.forEach((item, index) => {
    const X = objectXs[index] * scale
    const Z = cameraZ - item.distance * scale
    const bottom = cameraHeight - ((item.box.ymax - cy) * item.distance) / focal

    if (item.isWallItem) {
      const { wall } = [
        { wall: 'back', gap: Math.abs(Z + width / 2) },
        { wall: 'left', gap: Math.abs(X + length / 2) },
        { wall: 'right', gap: Math.abs(X - length / 2) },
      ].sort((a, b) => a.gap - b.gap)[0]

      addItem({
        name: item.name,
        wall,
        x: round(X),
        y: round(item.name === 'Door' ? 0 : clamp(bottom * scale, 0.1, 2.4)),
        z: round(Z),
        angle: 0,
      })
      return
    }

    // Floor items face the camera, or face into the room when against a side wall.
    let angle = 0
    if (X < -length / 2 + 0.7) angle = 90
    if (X > length / 2 - 0.7) angle = 270

    addItem({ name: item.name, wall: null, x: round(X), y: 0, z: round(Z), angle })
  })

  // Objects that only show up in the other photos: we don't know where those
  // photos were taken from, so place them along the front of the room.
  const countNames = (objects) => {
    const result = {}
    objects.forEach((object) => {
      result[object.name] = (result[object.name] ?? 0) + 1
    })
    return result
  }

  const firstCounts = countNames(named[0])
  const extraCounts = {}

  for (const objects of named.slice(1)) {
    for (const [name, count] of Object.entries(countNames(objects))) {
      extraCounts[name] = Math.max(extraCounts[name] ?? 0, count - (firstCounts[name] ?? 0))
    }
  }

  let roughlyPlaced = 0
  const spareWalls = ['front', 'right', 'left']

  for (const [name, count] of Object.entries(extraCounts)) {
    for (let copy = 0; copy < count; copy += 1) {
      const slot = roughlyPlaced
      roughlyPlaced += 1
      const x = round(((slot % 3) - 1) * length * 0.25)

      addItem(
        wallItems.has(name)
          ? { name, wall: spareWalls[slot % 3], x, y: name === 'Door' ? 0 : 1, z: 0, angle: 0 }
          : { name, wall: null, x, y: 0, z: round(width / 2 - 0.8), angle: 180 },
      )
    }
  }

  const wallColour = maskColour(main.pixels, main.wall, W, H)
  const floorColour = maskColour(main.pixels, main.floor, W, H)

  const confidence = knownLength && placed.length >= 3 && Number.isFinite(floorRow)
    ? 'medium'
    : 'low'

  const notes = [
    `Measured on your device with SegFormer (ADE20K) and Depth Anything V2: ${named.flat().length} objects found.`,
    knownLength
      ? 'Room size is scaled to the wall length you entered.'
      : 'Room size is estimated from the camera view and typical furniture sizes; enter your longest wall for better accuracy.',
    roughlyPlaced
      ? `${roughlyPlaced} item(s) seen only in your other photos were placed near the front; drag them into place.`
      : '',
  ].filter(Boolean).join(' ')

  return {
    roomType,
    room: { length: round(length), width: round(width) },
    wallColor: wallColour ? toHex(...wallColour) : '#e5e9ee',
    floorMaterial: describeFloor(floorColour),
    confidence,
    notes,
    items,
  }
}

function plainMask(mask) {
  return {
    width: mask.width,
    height: mask.height,
    data: mask.data,
    channels: mask.channels,
  }
}

/**
 * Run the open-source models on the photos and build the room.
 * onStatus(text, percent | null) reports progress for the UI.
 */
export async function scanRoomLocally(files, { catalogs, roomHint, knownLength, onStatus }) {
  const stopProgress = onModelProgress((value) => {
    onStatus('Downloading AI models (first time only)…', value)
  })

  try {
    onStatus('Loading AI models…', null)

    const [segmenter, depthEstimator] = await Promise.all([
      loadSegmenter(),
      loadDepthEstimator(),
    ])

    const photos = []

    for (const [index, file] of files.entries()) {
      onStatus(`Recognising walls, floor and furniture in photo ${index + 1} of ${files.length}…`, null)

      const canvas = await photoToCanvas(file, segmentationSide)
      const segments = await segmenter(canvas.toDataURL('image/jpeg', 0.9))

      const photo = {
        width: canvas.width,
        height: canvas.height,
        segments: segments.map((segment) => ({
          label: segment.label,
          mask: plainMask(segment.mask),
        })),
      }

      if (index === 0) {
        onStatus('Estimating room depth…', null)

        const small = await photoToCanvas(file, depthSide)
        const { depth } = await depthEstimator(small.toDataURL('image/jpeg', 0.9))

        photo.depth = plainMask(depth)
        photo.pixels = canvas
          .getContext('2d')
          .getImageData(0, 0, canvas.width, canvas.height)
      }

      photos.push(photo)
    }

    onStatus('Building your 3D room…', null)

    return buildRoom({ photos, catalogs, roomHint, knownLength })
  } finally {
    stopProgress()
  }
}
