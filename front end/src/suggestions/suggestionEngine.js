// Renovision suggestion engine.
//
// A rule-based expert system that runs entirely in the browser. It reads the
// room the user built (room type, size, furniture and positions, wall
// colour), checks it against the knowledge base in roomRules.js and returns:
//
//   - a score out of 100, split into Layout, Function, Comfort and Style
//   - a list of suggestions, each with a reason and (when possible) a
//     concrete action the designer can apply: add, move, rotate, replace,
//     remove a piece or repaint the walls
//   - a "makeover plan": every suggestion applied one after another, which
//     gives a before/after prototype of the improved room
//
// No external service or AI API is used.

import {
  ceilingPieces,
  architecture,
  clearances,
  decorative,
  essentials,
  lowPieces,
  pairs,
  paintPricePerM2,
  palettes,
  roughPrices,
  singletons,
  wallHuggers,
} from './roomRules.js'
import { ideas, storageFor, styles } from './aiKnowledge.js'

export const categoryLabels = {
  layout: 'Layout',
  function: 'Function',
  comfort: 'Comfort',
  style: 'Style',
}

const severityWeight = { high: 25, medium: 12, low: 5 }
const severityOrder = { high: 0, medium: 1, low: 2 }
const categoryOrder = { layout: 0, function: 1, comfort: 2, style: 3 }
const categoryShare = { layout: 0.35, function: 0.3, comfort: 0.2, style: 0.15 }

const wallAngles = { back: 0, left: 90, front: 180, right: 270 }
const wallNames = {
  back: 'back wall',
  left: 'left wall',
  front: 'front wall',
  right: 'right wall',
}

const seats = ['Sofa', 'Armchair', 'Bed', 'Single bed', 'Desk']
const wallDecor = ['Picture frame', 'Wall shelf', 'Wall clock', 'Mirror', 'Whiteboard']
const lights = ['Floor lamp', 'Wall light']
const windows = ['Window', 'Large window']

// Pieces that are meant to sit right next to other furniture, so they are
// not held to the walkway clearance.
const companions = new Set([
  'Nightstand', 'Side table', 'Floor lamp', 'Plant', 'Office chair',
  'Dining chair', 'Bar stool', 'Coffee table', 'Ottoman', 'Laundry basket',
])

// ---------------------------------------------------------------------------
// Geometry helpers. The room is centred on (0, 0): x runs along the length,
// z along the width. A piece at angle 0 faces +z (towards the front wall).

const article = (name) => (/^[aeiou]/i.test(name) ? 'an' : 'a')

const rad = (degrees) => (degrees * Math.PI) / 180

function size(name, ctx) {
  const [w, d, h, color] = ctx.models[name]
  return { w, d, h, color }
}

function front(angle) {
  return { x: Math.sin(rad(angle)), z: Math.cos(rad(angle)) }
}

function side(angle) {
  return { x: Math.cos(rad(angle)), z: -Math.sin(rad(angle)) }
}

function snap90(angle) {
  return (((Math.round(angle / 90) * 90) % 360) + 360) % 360
}

// The wall a floor piece is looking at, and the wall behind it.
function facingWall(angle) {
  return { 0: 'front', 90: 'right', 180: 'back', 270: 'left' }[snap90(angle)]
}

function behindWall(angle) {
  return { 0: 'back', 90: 'left', 180: 'front', 270: 'right' }[snap90(angle)]
}

function footprint(item, ctx) {
  // Ceiling lights take no floor space.
  if (ceilingPieces.has(item.name)) {
    return { minX: item.x, maxX: item.x, minZ: item.z, maxZ: item.z }
  }

  const { w, d } = size(item.name, ctx)
  const c = Math.abs(Math.cos(rad(item.angle)))
  const s = Math.abs(Math.sin(rad(item.angle)))
  const hx = (w * c + d * s) / 2
  const hz = (w * s + d * c) / 2

  return {
    minX: item.x - hx,
    maxX: item.x + hx,
    minZ: item.z - hz,
    maxZ: item.z + hz,
  }
}

function overlapAmount(a, b) {
  return {
    x: Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX),
    z: Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ),
  }
}

function overlaps(a, b, tolerance = 0.01) {
  const o = overlapAmount(a, b)
  return o.x > tolerance && o.z > tolerance
}

function gapBetween(a, b) {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX)
  const dz = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ)
  return Math.hypot(dx, dz)
}

function area(rect) {
  return (rect.maxX - rect.minX) * (rect.maxZ - rect.minZ)
}

function distanceToWalls(rect, room) {
  return Math.min(
    rect.minX + room.length / 2,
    room.length / 2 - rect.maxX,
    rect.minZ + room.width / 2,
    room.width / 2 - rect.maxZ,
  )
}

// The floor area in front of a door or window that should stay clear.
function zoneInFront(item, depth, ctx) {
  const { w } = size(item.name, ctx)
  const n = front(item.angle)
  const t = side(item.angle)
  const cx = item.x + n.x * (depth / 2)
  const cz = item.z + n.z * (depth / 2)
  const hx = Math.abs(t.x) * (w / 2) + Math.abs(n.x) * (depth / 2)
  const hz = Math.abs(t.z) * (w / 2) + Math.abs(n.z) * (depth / 2)

  return { minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz }
}

function along(item) {
  return item.wall === 'back' || item.wall === 'front' ? item.x : item.z
}

function pointOnWall(wall, position, room) {
  switch (wall) {
    case 'back': return { x: position, z: -room.width / 2 }
    case 'front': return { x: position, z: room.width / 2 }
    case 'left': return { x: -room.length / 2, z: position }
    default: return { x: room.length / 2, z: position }
  }
}

function describeSpot(item, ctx, room) {
  if (item.wall) return `on the ${wallNames[item.wall]}`

  const rect = footprint(item, ctx)
  const gaps = {
    left: rect.minX + room.length / 2,
    right: room.length / 2 - rect.maxX,
    back: rect.minZ + room.width / 2,
    front: room.width / 2 - rect.maxZ,
  }
  const [nearest, gap] = Object.entries(gaps).sort((a, b) => a[1] - b[1])[0]

  return gap < 0.3
    ? `against the ${wallNames[nearest]}`
    : 'in the open floor area'
}

function colourDistance(a, b) {
  const rgb = (hex) => {
    const v = parseInt(hex.slice(1), 16)
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
  }
  const [x, y] = [rgb(a), rgb(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

function hexToHsl(hex) {
  const value = parseInt(hex.slice(1), 16)
  const r = ((value >> 16) & 255) / 255
  const g = ((value >> 8) & 255) / 255
  const b = (value & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0
  let s = 0

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)

    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4

    h *= 60
  }

  return { h, s, l }
}

function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))

  return `#${[f(0), f(8), f(4)]
    .map((x) => Math.round(x * 255).toString(16).padStart(2, '0'))
    .join('')}`
}

// ---------------------------------------------------------------------------
// Reading the room.

function describeRoom(state, ctx, insights = {}) {
  const floor = state.pieces.filter((item) => !item.wall && !ceilingPieces.has(item.name))
  const wall = state.pieces.filter((item) => item.wall)
  const doors = wall.filter((item) => item.name === 'Door')
  const windowItems = wall.filter((item) => windows.includes(item.name))

  return {
    insights,
    floor,
    wall,
    doorZones: doors.map((door) => ({
      door,
      rect: zoneInFront(door, clearances.doorSwing, ctx),
    })),
    windowZones: windowItems.map((item) => ({
      window: item,
      rect: zoneInFront(item, clearances.window, ctx),
    })),
    count: (name) => state.pieces.filter((item) => item.name === name).length,
    has: (names) => state.pieces.some((item) => names.includes(item.name)),
    first: (names) => state.pieces.find((item) => names.includes(item.name)),
  }
}

function isPairedWith(a, b) {
  return (
    companions.has(a) ||
    companions.has(b) ||
    pairs.some(
      (pair) =>
        (pair.anchor === a && pair.partner === b) ||
        (pair.anchor === b && pair.partner === a),
    )
  )
}

// Can a floor piece stand here? Checks the room edges, other furniture,
// door swings and windows.
function isFree(candidate, state, ctx, info, options = {}) {
  const ignore = options.ignoreIds ?? []
  const fitted = ctx.fit({ id: -1, y: 0, wall: null, ...candidate }, state.room)

  if (
    !fitted ||
    Math.abs(fitted.x - candidate.x) > 1e-6 ||
    Math.abs(fitted.z - candidate.z) > 1e-6
  ) {
    return false
  }

  const rect = footprint(candidate, ctx)
  const low = lowPieces.has(candidate.name)
  const { h } = size(candidate.name, ctx)

  for (const other of info.floor) {
    if (ignore.includes(other.id)) continue

    const otherLow = lowPieces.has(other.name)
    if (low !== otherLow) continue

    const otherRect = footprint(other, ctx)
    if (overlaps(rect, otherRect)) return false

    if (
      options.clearance &&
      !low &&
      !isPairedWith(candidate.name, other.name) &&
      !(wallHuggers.has(candidate.name) && wallHuggers.has(other.name)) &&
      gapBetween(rect, otherRect) < options.clearance
    ) {
      return false
    }
  }

  if (low) return true

  if (info.doorZones.some((zone) => overlaps(rect, zone.rect))) return false

  if (
    info.windowZones.some(
      (zone) => h > zone.window.y && overlaps(rect, zone.rect),
    )
  ) {
    return false
  }

  return true
}

// Candidate positions flush against each wall, facing into the room.
function wallCandidates(name, state, ctx, walls) {
  const { w, d } = size(name, ctx)
  const { length: L, width: W } = state.room
  const step = Math.max(0.05, Math.max(L, W) / 80)
  const list = []

  for (const wall of walls) {
    const angle = wallAngles[wall]
    const span = wall === 'back' || wall === 'front' ? L : W
    const offset = (wall === 'back' || wall === 'front' ? W : L) / 2 - d / 2

    for (let t = -span / 2 + w / 2; t <= span / 2 - w / 2 + 1e-9; t += step) {
      if (wall === 'back') list.push({ x: t, z: -offset, angle })
      if (wall === 'front') list.push({ x: t, z: offset, angle })
      if (wall === 'left') list.push({ x: -offset, z: t, angle })
      if (wall === 'right') list.push({ x: offset, z: t, angle })
    }
  }

  return list
}

function gridCandidates(state, angles) {
  const { length: L, width: W } = state.room
  const step = Math.max(0.1, Math.max(L, W) / 50)
  const list = []

  for (let x = -L / 2; x <= L / 2 + 1e-9; x += step) {
    for (let z = -W / 2; z <= W / 2 + 1e-9; z += step) {
      for (const angle of angles) list.push({ x, z, angle })
    }
  }

  return list
}

// Find the best free floor position for a piece.
function findSpot(name, state, ctx, info, options = {}) {
  const walls = options.walls ?? ['back', 'left', 'right', 'front']
  const candidates = options.againstWall
    ? wallCandidates(name, state, ctx, walls)
    : gridCandidates(state, options.angles ?? [0, 90, 180, 270])
  const target = options.near ?? { x: 0, z: 0 }

  const ranked = candidates
    .map((spot) => ({
      ...spot,
      score: Math.hypot(spot.x - target.x, spot.z - target.z),
    }))
    .sort((a, b) => a.score - b.score)

  for (const clearance of options.strict ? [clearances.walkway] : [clearances.walkway, 0]) {
    for (const spot of ranked) {
      const candidate = { name, x: spot.x, z: spot.z, angle: spot.angle }

      if (isFree(candidate, state, ctx, info, { ...options, clearance })) {
        return candidate
      }
    }
  }

  return null
}

// Find a free place on a wall for a wall item (door, window, mirror...).
function findWallSpot(name, state, ctx, info, options = {}) {
  const { w, h } = size(name, ctx)
  const walls = options.walls ?? ['back', 'left', 'right', 'front']
  const baseY = options.y ?? (name === 'Door' ? 0 : 1.4)
  const step = Math.max(0.05, Math.max(state.room.length, state.room.width) / 80)
  const candidates = []

  for (const wall of walls) {
    const span = wall === 'back' || wall === 'front'
      ? state.room.length
      : state.room.width

    for (let t = -span / 2 + w / 2; t <= span / 2 - w / 2 + 1e-9; t += step) {
      const fitted = ctx.fit(
        {
          id: -1,
          name,
          wall,
          x: wall === 'back' || wall === 'front' ? t : 0,
          z: wall === 'left' || wall === 'right' ? t : 0,
          y: baseY,
          angle: wallAngles[wall],
        },
        state.room,
      )

      if (!fitted) continue

      const point = options.near
      const score = point
        ? Math.hypot(fitted.x - point.x, fitted.z - point.z)
        : Math.abs(t)

      candidates.push({ fitted, score })
    }
  }

  candidates.sort((a, b) => a.score - b.score)

  for (const { fitted } of candidates) {
    const start = along(fitted) - w / 2
    const end = along(fitted) + w / 2
    const bottom = fitted.y
    const top = fitted.y + h

    const clashesOnWall = info.wall.some((other) => {
      if (other.wall !== fitted.wall) return false
      if (name === 'Curtains' || other.name === 'Curtains') return false

      const [ow, , oh] = ctx.models[other.name]
      const oStart = along(other) - ow / 2
      const oEnd = along(other) + ow / 2

      return (
        Math.min(end, oEnd) - Math.max(start, oStart) > 0.02 &&
        Math.min(top, other.y + oh) - Math.max(bottom, other.y) > 0.02
      )
    })

    if (clashesOnWall) continue

    // Do not hide a wall item behind tall furniture standing at that wall.
    const strip = zoneInFront(fitted, 0.35, ctx)
    const hidden = info.floor.some((piece) => {
      if (lowPieces.has(piece.name)) return false
      const [, , ph] = ctx.models[piece.name]
      return ph > bottom + 0.05 && overlaps(footprint(piece, ctx), strip)
    })

    if (hidden) continue

    // Keep the wall above a vanity free for its mirror.
    const reserved = name !== 'Mirror' && info.floor.some(
      (piece) =>
        piece.name === 'Vanity' &&
        overlaps(footprint(piece, ctx), strip),
    )

    if (reserved) continue

    if (name === 'Door') {
      const swing = zoneInFront(fitted, clearances.doorSwing, ctx)
      const blocked = info.floor.some(
        (piece) =>
          !lowPieces.has(piece.name) &&
          overlaps(footprint(piece, ctx), swing),
      )
      if (blocked) continue
    }

    return fitted
  }

  return null
}

// ---------------------------------------------------------------------------
// Smart placement for new pieces.

function partnerSpots(anchor, partner, ctx) {
  const a = size(anchor.name, ctx)
  const p = size(partner, ctx)
  const n = front(anchor.angle)
  const t = side(anchor.angle)
  const at = (alongSide, alongFront, angle) => ({
    name: partner,
    x: anchor.x + t.x * alongSide + n.x * alongFront,
    z: anchor.z + t.z * alongSide + n.z * alongFront,
    angle: (((angle % 360) + 360) % 360),
  })

  switch (partner) {
    case 'Nightstand': {
      const sideOffset = a.w / 2 + p.w / 2 + 0.03
      const headOffset = -(a.d / 2 - p.d / 2)
      return [
        at(-sideOffset, headOffset, anchor.angle),
        at(sideOffset, headOffset, anchor.angle),
      ]
    }

    case 'Office chair':
      return [at(0, a.d / 2 + p.d / 2 + 0.05, anchor.angle + 180)]

    case 'Coffee table':
      return [at(0, a.d / 2 + 0.45 + p.d / 2, anchor.angle)]

    case 'Dining chair':
    case 'Bar stool': {
      const outward = a.d / 2 + p.d / 2 + 0.03
      const spread = a.w >= 1.3 ? a.w / 4 : 0
      const spots = []
      for (const s of spread ? [-spread, spread] : [0]) {
        spots.push(at(s, outward, anchor.angle + 180))
        spots.push(at(s, -outward, anchor.angle))
      }
      const endOffset = a.w / 2 + p.d / 2 + 0.03
      spots.push(at(endOffset, 0, anchor.angle + 270))
      spots.push(at(-endOffset, 0, anchor.angle + 90))
      return spots
    }

    default:
      return []
  }
}

function partnersNear(anchor, state, ctx) {
  const names = pairs
    .filter((pair) => pair.anchor === anchor.name && pair.partner !== 'Mirror')
    .map((pair) => pair.partner)
  if (names.length === 0) return []

  const zone = footprint(anchor, ctx)
  const grown = {
    minX: zone.minX - 1,
    maxX: zone.maxX + 1,
    minZ: zone.minZ - 1,
    maxZ: zone.maxZ + 1,
  }

  return state.pieces.filter(
    (item) =>
      !item.wall &&
      names.includes(item.name) &&
      overlaps(footprint(item, ctx), grown, 0),
  )
}

function countNear(anchor, partner, state, ctx) {
  const zone = footprint(anchor, ctx)
  const grown = {
    minX: zone.minX - 1,
    maxX: zone.maxX + 1,
    minZ: zone.minZ - 1,
    maxZ: zone.maxZ + 1,
  }

  return state.pieces.filter(
    (item) =>
      item.name === partner &&
      item.id !== anchor.id &&
      overlaps(footprint(item, ctx), grown, 0),
  ).length
}

// A TV stand goes on the wall the sofa faces, or 2.5 m in front of the
// sofa in big rooms where that wall is too far away to watch from.
function placeTvStand(sofa, state, ctx, info, ignoreIds = []) {
  const wall = facingWall(sofa.angle)
  const onWall = pointOnWall(wall, along({ ...sofa, wall }), state.room)
  const distance = Math.hypot(onWall.x - sofa.x, onWall.z - sofa.z)

  if (distance <= 3.5) {
    const spot = findSpot('TV stand', state, ctx, info, {
      againstWall: true,
      walls: [wall],
      near: onWall,
      ignoreIds,
    })
    if (spot) return spot
  }

  const n = front(sofa.angle)
  return findSpot('TV stand', state, ctx, info, {
    near: { x: sofa.x + n.x * 2.5, z: sofa.z + n.z * 2.5 },
    angles: [(sofa.angle + 180) % 360],
    ignoreIds,
  })
}

function placeNew(name, state, ctx, info) {
  const isWallItem = !Object.values(ctx.floorCatalog).flat().includes(name)
  const sofa = info.first(['Sofa'])

  // Wall items
  if (isWallItem) {
    if (name === 'Wall TV' && sofa) {
      const wall = facingWall(sofa.angle)
      return findWallSpot(name, state, ctx, info, {
        walls: [wall],
        near: { x: sofa.x, z: sofa.z },
        y: 1.1,
      })
    }

    if (name === 'Mirror') {
      const vanity = info.first(['Vanity'])
      if (vanity) {
        return (
          findWallSpot(name, state, ctx, info, {
            walls: [behindWall(vanity.angle)],
            near: { x: vanity.x, z: vanity.z },
            y: 1.15,
          }) ??
          findWallSpot(name, state, ctx, info, {
            near: { x: vanity.x, z: vanity.z },
            y: 1.15,
          })
        )
      }
    }

    if (name === 'Picture frame') {
      const focus = info.first(['Sofa', 'Bed', 'Single bed', 'Desk'])
      if (focus) {
        const spot = findWallSpot(name, state, ctx, info, {
          walls: [behindWall(focus.angle)],
          near: { x: focus.x, z: focus.z },
          y: Math.max(1.3, size(focus.name, ctx).h + 0.3),
        })
        if (spot) return spot
      }
    }

    if (name === 'Wall light') {
      const focus = info.first(['Bed', 'Single bed', 'Sofa', 'Desk'])
      if (focus) {
        const spot = findWallSpot(name, state, ctx, info, {
          walls: [behindWall(focus.angle)],
          near: { x: focus.x, z: focus.z },
          y: 1.5,
        })
        if (spot) return spot
      }
    }

    const defaultY = {
      Door: 0,
      Window: 0.9,
      'Large window': 0.7,
      Curtains: 0.25,
      'Towel rack': 1.1,
      'Wall cabinet': 1.5,
    }

    return findWallSpot(name, state, ctx, info, {
      y: defaultY[name] ?? 1.4,
    })
  }

  // Floor items
  if (name === 'TV stand' && sofa) return placeTvStand(sofa, state, ctx, info)

  if (name === 'Floor lamp') {
    const focus = info.first(seats)
    if (focus) {
      const { w } = size(focus.name, ctx)
      const t = side(focus.angle)
      return findSpot(name, state, ctx, info, {
        near: { x: focus.x + t.x * (w / 2 + 0.3), z: focus.z + t.z * (w / 2 + 0.3) },
        angles: [focus.angle],
      })
    }
  }

  if (name === 'Plant') {
    const light = info.windowZones[0]?.window
    const { length: L, width: W } = state.room
    const corners = [
      { x: -L / 2, z: -W / 2 }, { x: L / 2, z: -W / 2 },
      { x: -L / 2, z: W / 2 }, { x: L / 2, z: W / 2 },
    ]
    const target = light
      ? corners.sort(
          (a, b) =>
            Math.hypot(a.x - light.x, a.z - light.z) -
            Math.hypot(b.x - light.x, b.z - light.z),
        )[0]
      : corners[1]
    return findSpot(name, state, ctx, info, { near: target, angles: [0] })
  }

  if (name === 'Rug') {
    const focus = info.first(['Sofa', 'Bed', 'Single bed', 'Dining table', 'Desk', 'Armchair'])
    if (!focus) return findSpot(name, state, ctx, info, { angles: [0, 90] })

    const { d } = size(focus.name, ctx)
    const n = front(focus.angle)
    const reach = focus.name.includes('Bed') ? d * 0.3 : d / 2 + 0.5
    return findSpot(name, state, ctx, info, {
      near: { x: focus.x + n.x * reach, z: focus.z + n.z * reach },
      angles: [snap90(focus.angle)],
    })
  }

  if (wallHuggers.has(name)) {
    return findSpot(name, state, ctx, info, { againstWall: true })
  }

  return findSpot(name, state, ctx, info, { angles: [0, 90] })
}

// ---------------------------------------------------------------------------
// The rules. Each one pushes suggestions onto the list.

function addAction(placed) {
  return placed
    ? {
        kind: 'add',
        name: placed.name,
        wall: placed.wall ?? null,
        x: placed.x,
        y: placed.y ?? 0,
        z: placed.z,
        angle: placed.angle,
      }
    : null
}

function ruleArchitecture(state, ctx, info, out) {
  architecture.forEach((rule, index) => {
    if (info.has(rule.anyOf)) return

    const placed = placeNew(rule.anyOf[0], state, ctx, info)
    out.push({
      id: `architecture:${rule.anyOf[0]}`,
      category: index === 0 ? 'layout' : 'comfort',
      severity: 'medium',
      title: `Add ${article(rule.anyOf[0])} ${rule.anyOf[0].toLowerCase()}`,
      detail: rule.why,
      action: addAction(placed),
      actionLabel: placed ? `Add ${describeSpot(placed, ctx, state.room)}` : null,
    })
  })
}

function ruleEssentials(state, ctx, info, out) {
  const roomArea = state.room.length * state.room.width

  for (const rule of essentials[state.type] ?? []) {
    if (rule.minArea && roomArea < rule.minArea) continue
    if (info.has(rule.anyOf)) continue

    // A partner of a piece already in the room (e.g. an office chair for
    // the desk) is suggested by the pairs rule, right next to its anchor.
    const coveredByPair = pairs.some(
      (pair) => rule.anyOf.includes(pair.partner) && info.has([pair.anchor]),
    )
    if (coveredByPair) continue

    let options = rule.anyOf
    if (options.includes('Single bed') && roomArea < 9) {
      options = ['Single bed', 'Bed']
    }

    let placed = null
    for (const name of options) {
      placed = placeNew(name, state, ctx, info)
      if (placed) break
    }

    const isLight = rule.anyOf.some((name) => lights.includes(name))
    const name = placed?.name ?? options[0]

    out.push({
      id: `essential:${rule.anyOf.join('|')}`,
      category: isLight ? 'comfort' : 'function',
      severity: isLight || rule.minArea ? 'medium' : 'high',
      title: `Add ${article(name)} ${name.toLowerCase()}`,
      detail: placed
        ? rule.why
        : `${rule.why} There is no free space for it right now, so clear some floor first.`,
      action: addAction(placed),
      actionLabel: placed ? `Add ${describeSpot(placed, ctx, state.room)}` : null,
    })
  }
}

function essentialFor(type, name) {
  return (essentials[type] ?? []).some((rule) => rule.anyOf.includes(name))
}

function rulePairs(state, ctx, info, out) {
  for (const pair of pairs) {
    const anchor = info.first([pair.anchor])
    if (!anchor) continue

    const have = countNear(anchor, pair.partner, state, ctx)
    if (have >= pair.count) continue

    // A partner that is in the room but not next to its anchor gets moved
    // there instead of buying a new one.
    const stray = state.pieces.find(
      (item) =>
        item.name === pair.partner &&
        !state.pieces.some(
          (other) =>
            other.name === pair.anchor &&
            countNear(other, pair.partner, { pieces: [item] }, ctx) > 0,
        ),
    )
    const lookup = stray
      ? {
          ...info,
          floor: info.floor.filter((item) => item.id !== stray.id),
          wall: info.wall.filter((item) => item.id !== stray.id),
        }
      : info

    const placed = pair.partner === 'Mirror'
      ? placeNew('Mirror', state, ctx, lookup)
      : partnerSpots(anchor, pair.partner, ctx).find((spot) =>
          isFree(spot, state, ctx, lookup),
        ) ?? null

    // Only nag about a partner we can actually fit, unless none is there.
    if (!placed && have > 0) continue

    if (stray && placed) {
      out.push({
        id: `pairmove:${anchor.id}:${stray.id}`,
        category: 'comfort',
        severity: 'medium',
        title: `Move the ${pair.partner.toLowerCase()} ${pair.partner === 'Mirror' ? 'above' : 'next to'} the ${pair.anchor.toLowerCase()}`,
        detail: pair.why,
        action: {
          kind: 'move',
          id: stray.id,
          x: placed.x,
          z: placed.z,
          angle: placed.angle,
          ...(placed.wall ? { wall: placed.wall, y: placed.y } : {}),
        },
        actionLabel: 'Move it',
        targetId: stray.id,
      })
      continue
    }

    out.push({
      id: `pair:${anchor.id}:${pair.partner}:${have}`,
      category: essentialFor(state.type, pair.partner) ? 'function' : 'comfort',
      severity: have > 0 ? 'low' : essentialFor(state.type, pair.partner) ? 'high' : 'medium',
      title: `Add ${article(pair.partner)} ${pair.partner.toLowerCase()} ${pair.partner === 'Mirror' ? 'above' : 'by'} the ${pair.anchor.toLowerCase()}` +
        (pair.count > 1 ? ` (${have} of ${pair.count})` : ''),
      detail: placed
        ? pair.why
        : `${pair.why} There is not enough space around the ${pair.anchor.toLowerCase()} yet.`,
      action: addAction(placed),
      actionLabel: placed ? 'Add it' : null,
      targetId: anchor.id,
    })
  }
}

function ruleDuplicates(state, ctx, info, out) {
  for (const name of singletons) {
    const copies = state.pieces.filter((item) => item.name === name)
    if (copies.length < 2) continue

    const extra = copies[copies.length - 1]
    out.push({
      id: `duplicate:${extra.id}`,
      category: 'function',
      severity: 'medium',
      title: `Remove the extra ${name.toLowerCase()}`,
      detail: `This room has ${copies.length}. One is usually enough and frees up space.`,
      action: { kind: 'remove', id: extra.id },
      actionLabel: 'Remove one',
      targetId: extra.id,
    })
  }
}

// Move a piece to the nearest good free spot. Partners that belong to it
// (chairs at a desk, nightstands by a bed) are carried along.
function moveAction(item, state, ctx, info, extra = {}) {
  const carried = partnersNear(item, state, ctx).map((p) => p.id)
  const spot = findSpot(item.name, state, ctx, info, {
    near: { x: item.x, z: item.z },
    angles: [item.angle, (item.angle + 90) % 360, (item.angle + 180) % 360, (item.angle + 270) % 360],
    againstWall: wallHuggers.has(item.name),
    ...extra,
    ignoreIds: [item.id, ...carried, ...(extra.ignoreIds ?? [])],
  })

  return spot
    ? { kind: 'move', id: item.id, x: spot.x, z: spot.z, angle: spot.angle, carry: carried }
    : null
}

function ruleCollisions(state, ctx, info, out) {
  const solid = info.floor.filter((item) => !lowPieces.has(item.name))
  const reported = new Set()

  for (let i = 0; i < solid.length; i += 1) {
    for (let j = i + 1; j < solid.length; j += 1) {
      const a = solid[i]
      const b = solid[j]
      if (reported.has(a.id) || reported.has(b.id)) continue
      if (!overlaps(footprint(a, ctx), footprint(b, ctx), 0.03)) continue

      const mover = area(footprint(a, ctx)) < area(footprint(b, ctx)) ? a : b
      const other = mover === a ? b : a
      const action = moveAction(mover, state, ctx, info)
      reported.add(mover.id)

      out.push({
        id: `overlap:${mover.id}:${other.id}`,
        category: 'layout',
        severity: 'high',
        title: `${mover.name} overlaps the ${other.name.toLowerCase()}`,
        detail: 'Two pieces cannot stand in the same place. Move one so both can be used.',
        action,
        actionLabel: action ? 'Move it to a free spot' : null,
        targetId: mover.id,
      })
    }
  }
}

function ruleDoorsAndWindows(state, ctx, info, out) {
  for (const item of info.floor) {
    if (lowPieces.has(item.name)) continue
    const rect = footprint(item, ctx)
    const { h } = size(item.name, ctx)

    if (info.doorZones.some((zone) => overlaps(rect, zone.rect))) {
      const action = moveAction(item, state, ctx, info)
      out.push({
        id: `door:${item.id}`,
        category: 'layout',
        severity: 'high',
        title: `${item.name} blocks the door`,
        detail: `Keep about ${clearances.doorSwing} m free in front of a door so it can open fully and people can walk in.`,
        action,
        actionLabel: action ? 'Move it away from the door' : null,
        targetId: item.id,
      })
      continue
    }

    const blocking = info.windowZones.find(
      (zone) => h > zone.window.y && overlaps(rect, zone.rect),
    )

    if (blocking) {
      const action = moveAction(item, state, ctx, info)
      out.push({
        id: `window:${item.id}`,
        category: 'comfort',
        severity: 'medium',
        title: `${item.name} blocks daylight`,
        detail: `It is taller than the window sill (${blocking.window.y.toFixed(2)} m) and stands right in front of the window. Daylight makes a room feel bigger and fresher.`,
        action,
        actionLabel: action ? 'Move it away from the window' : null,
        targetId: item.id,
      })
    }
  }
}

function ruleAgainstWall(state, ctx, info, out) {
  const shouldTouch = ['Bed', 'Single bed', 'Wardrobe', 'Dresser', 'Bookshelf', 'Fridge', 'Kitchen sink', 'Stove', 'Toilet', 'Vanity', 'Bathtub', 'Shower tray']

  for (const item of info.floor) {
    if (!shouldTouch.includes(item.name)) continue

    const distance = distanceToWalls(footprint(item, ctx), state.room)
    if (distance <= clearances.wallTouch) continue

    const action = moveAction(item, state, ctx, info, { againstWall: true })
    const plumbing = ['Kitchen sink', 'Toilet', 'Vanity', 'Bathtub', 'Shower tray'].includes(item.name)

    out.push({
      id: `wall:${item.id}`,
      category: 'layout',
      severity: 'medium',
      title: `Put the ${item.name.toLowerCase()} against a wall`,
      detail: plumbing
        ? 'Water and drain pipes run in the walls, so this needs to stand against one.'
        : `It is ${distance.toFixed(2)} m from the nearest wall. Tall or large pieces look and work better against a wall, which also frees the middle of the room.`,
      action,
      actionLabel: action ? `Move ${describeSpot({ ...item, ...action }, ctx, state.room)}` : null,
      targetId: item.id,
    })
  }
}

function ruleWalkways(state, ctx, info, out) {
  const solid = info.floor.filter((item) => !lowPieces.has(item.name))
  let reported = 0

  for (let i = 0; i < solid.length && reported < 2; i += 1) {
    for (let j = i + 1; j < solid.length && reported < 2; j += 1) {
      const a = solid[i]
      const b = solid[j]
      if (isPairedWith(a.name, b.name)) continue
      if (wallHuggers.has(a.name) && wallHuggers.has(b.name)) continue

      const ra = footprint(a, ctx)
      const rb = footprint(b, ctx)
      const gap = gapBetween(ra, rb)
      if (gap <= 0.02 || gap >= clearances.walkway) continue

      const mover = area(ra) < area(rb) ? a : b
      const other = mover === a ? b : a
      const action = moveAction(mover, state, ctx, info, { strict: true })
      reported += 1

      out.push({
        id: `walkway:${mover.id}:${other.id}`,
        category: 'layout',
        severity: 'low',
        title: `Tight gap between the ${mover.name.toLowerCase()} and ${other.name.toLowerCase()}`,
        detail: `Only ${(gap * 100).toFixed(0)} cm between them. A comfortable walkway is at least ${clearances.walkway * 100} cm.`,
        action,
        actionLabel: action ? 'Make room' : null,
        targetId: mover.id,
      })
    }
  }
}

function ruleSize(state, ctx, info, out) {
  const roomArea = state.room.length * state.room.width
  const used = info.floor
    .filter((item) => !lowPieces.has(item.name))
    .reduce((sum, item) => sum + area(footprint(item, ctx)), 0)
  const ratio = used / roomArea

  if (ratio > 0.42) {
    const victim = decorative
      .map((name) => [...info.floor].reverse().find((item) => item.name === name))
      .find(Boolean)

    out.push({
      id: `crowded:${Math.round(ratio * 100)}`,
      category: 'layout',
      severity: ratio > 0.55 ? 'high' : 'medium',
      title: 'The room is crowded',
      detail: `Furniture covers ${Math.round(ratio * 100)}% of the floor. Rooms feel comfortable at around 30–40%.` +
        (victim ? ` The ${victim.name.toLowerCase()} is the easiest piece to do without.` : ''),
      action: victim ? { kind: 'remove', id: victim.id } : null,
      actionLabel: victim ? `Remove the ${victim.name.toLowerCase()}` : null,
      targetId: victim?.id,
    })
  }

  const bed = info.floor.find((item) => item.name === 'Bed')
  if (bed && roomArea < 7.5) {
    const swapped = { ...bed, name: 'Single bed' }
    const fits = isFree(swapped, state, ctx, info, { ignoreIds: [bed.id] })
    out.push({
      id: `bedsize:${bed.id}`,
      category: 'layout',
      severity: 'medium',
      title: 'Use a single bed in this small room',
      detail: `The room is ${roomArea.toFixed(1)} m². A double bed takes up most of it; a single bed leaves space to move and for storage.`,
      action: fits ? { kind: 'replace', id: bed.id, name: 'Single bed' } : null,
      actionLabel: fits ? 'Swap for a single bed' : null,
      targetId: bed.id,
    })
  }
}

function ruleFocus(state, ctx, info, out) {
  const sofa = info.first(['Sofa'])
  const tv = info.first(['TV stand', 'Wall TV'])
  if (!sofa || !tv) return

  const dx = tv.x - sofa.x
  const dz = tv.z - sofa.z
  const distance = Math.hypot(dx, dz)
  if (distance < 0.01) return

  const n = front(sofa.angle)
  const facing = (n.x * dx + n.z * dz) / distance

  if (facing < 0.6) {
    const angle = (((Math.round((Math.atan2(dx, dz) * 180) / Math.PI / 15) * 15) % 360) + 360) % 360
    const rotated = { ...sofa, angle }
    const free = isFree(rotated, state, ctx, info, { ignoreIds: [sofa.id] })
    let action = free
      ? { kind: 'move', id: sofa.id, x: sofa.x, z: sofa.z, angle }
      : null
    let actionLabel = free ? `Rotate the sofa to ${angle}°` : null

    // If the sofa cannot turn, move the TV in front of the sofa instead.
    if (!action && tv.name === 'TV stand') {
      const spot = placeTvStand(sofa, state, ctx, info, [tv.id])
      if (spot) {
        action = { kind: 'move', id: tv.id, x: spot.x, z: spot.z, angle: spot.angle }
        actionLabel = 'Move the TV in front of the sofa'
      }
    } else if (!action) {
      const spot = findWallSpot('Wall TV', state, ctx, {
        ...info,
        wall: info.wall.filter((item) => item.id !== tv.id),
      }, {
        walls: [facingWall(sofa.angle)],
        near: { x: sofa.x, z: sofa.z },
        y: 1.1,
      })
      if (spot) {
        action = { kind: 'move', id: tv.id, x: spot.x, z: spot.z, angle: spot.angle, wall: spot.wall, y: spot.y }
        actionLabel = 'Move the TV in front of the sofa'
      }
    }

    out.push({
      id: `focus:${sofa.id}:${tv.id}`,
      category: 'comfort',
      severity: 'medium',
      title: 'Face the sofa towards the TV',
      detail: 'The sofa is not facing the TV, so watching means twisting your neck.',
      action,
      actionLabel,
      targetId: sofa.id,
    })
  } else if (distance < 1.5) {
    out.push({
      id: `tvdistance:${sofa.id}`,
      category: 'comfort',
      severity: 'low',
      title: 'The sofa is very close to the TV',
      detail: `They are ${distance.toFixed(1)} m apart. Around 2–3 m is more comfortable for the eyes.`,
      action: null,
      targetId: sofa.id,
    })
  }
}

function ruleKitchenTriangle(state, ctx, info, out) {
  if (state.type !== 'Kitchen') return
  const fridge = info.first(['Fridge'])
  const stove = info.first(['Stove'])
  const sink = info.first(['Kitchen sink'])
  if (!fridge || !stove || !sink) return

  const leg = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
  const legs = [
    [fridge, sink, leg(fridge, sink)],
    [sink, stove, leg(sink, stove)],
    [stove, fridge, leg(stove, fridge)],
  ]
  const total = legs.reduce((sum, [, , value]) => sum + value, 0)
  const longest = [...legs].sort((a, b) => b[2] - a[2])[0]

  if (total <= 7.9 && longest[2] <= 2.7) return

  // Move the piece that is furthest from the other two.
  const pieces = [fridge, stove, sink]
  const far = pieces
    .map((p) => [p, pieces.filter((q) => q !== p).reduce((s, q) => s + leg(p, q), 0)])
    .sort((a, b) => b[1] - a[1])[0][0]
  const others = pieces.filter((p) => p !== far)
  const centre = {
    x: (others[0].x + others[1].x) / 2,
    z: (others[0].z + others[1].z) / 2,
  }
  const spot = findSpot(far.name, state, ctx, info, {
    againstWall: true,
    near: centre,
    ignoreIds: [far.id],
  })

  out.push({
    id: `triangle:${far.id}:${Math.round(total * 10)}`,
    category: 'function',
    severity: 'medium',
    title: 'Shorten the kitchen work triangle',
    detail: `The fridge, sink and stove are ${total.toFixed(1)} m apart in total. Keeping the triangle under about 7.9 m, with no side over 2.7 m, saves a lot of walking while cooking.`,
    action: spot ? { kind: 'move', id: far.id, x: spot.x, z: spot.z, angle: spot.angle } : null,
    actionLabel: spot ? `Move the ${far.name.toLowerCase()} closer` : null,
    targetId: far.id,
  })
}

function ruleDeskLight(state, ctx, info, out) {
  const desk = info.first(['Desk'])
  const window = info.windowZones[0]?.window
  if (!desk || !window) return

  const distance = Math.hypot(desk.x - window.x, desk.z - window.z)
  if (distance <= 2) return

  const spot = findSpot('Desk', state, ctx, info, {
    againstWall: true,
    walls: [window.wall],
    near: { x: window.x, z: window.z },
    ignoreIds: [desk.id, ...partnersNear(desk, state, ctx).map((p) => p.id)],
  })

  out.push({
    id: `desklight:${desk.id}`,
    category: 'comfort',
    severity: 'low',
    title: 'Move the desk closer to the window',
    detail: `The desk is ${distance.toFixed(1)} m from the window. Daylight on your desk reduces eye strain and saves electricity.`,
    action: spot
      ? {
          kind: 'move',
          id: desk.id,
          x: spot.x,
          z: spot.z,
          angle: spot.angle,
          carry: partnersNear(desk, state, ctx).map((p) => p.id),
        }
      : null,
    actionLabel: spot ? 'Move to the window' : null,
    targetId: desk.id,
  })
}

function ruleDecor(state, ctx, info, out) {
  // A minimalist room should not be filled with decoration.
  if (info.insights.style === 'Minimalist') return

  const roomArea = state.room.length * state.room.width
  const lounge = ['Living room', 'Bedroom', 'Office'].includes(state.type)

  const suggestAdd = (id, name, category, title, detail) => {
    // The style rule already suggests this piece with a style reason.
    if (styles[info.insights.style]?.pieces.includes(name)) return
    const placed = placeNew(name, state, ctx, info)
    if (!placed) return
    out.push({
      id,
      category,
      severity: 'low',
      title,
      detail,
      action: addAction(placed),
      actionLabel: `Add ${describeSpot(placed, ctx, state.room)}`,
    })
  }

  if (roomArea >= 6 && !info.has(['Plant']) && state.type !== 'Bathroom') {
    suggestAdd('decor:plant', 'Plant', 'style', 'Add a plant',
      'Plants add colour and life, and look best near natural light.')
  }

  if (lounge && roomArea >= 9 && !info.has(['Rug'])) {
    suggestAdd('decor:rug', 'Rug', 'style', 'Add a rug',
      'A rug under the main seating or bed ties the furniture together and softens the room.')
  }

  if (lounge && !info.has(wallDecor) && info.has(['Sofa', 'Bed', 'Single bed', 'Desk'])) {
    suggestAdd('decor:art', 'Picture frame', 'style', 'Hang art above the main piece',
      'Empty walls feel unfinished. A picture centred above the sofa, bed or desk gives the room a focal point.')
  }

  if (['Living room', 'Bedroom'].includes(state.type) && !info.has(['Curtains'])) {
    const window = info.windowZones[0]?.window
    if (window) {
      out.push({
        id: 'decor:curtains',
        category: 'comfort',
        severity: 'low',
        title: 'Add curtains to the window',
        detail: state.type === 'Bedroom'
          ? 'Curtains block early morning light for better sleep and add privacy.'
          : 'Curtains soften the room, add privacy and control glare on the TV.',
        action: {
          kind: 'add',
          name: 'Curtains',
          wall: window.wall,
          x: window.x,
          y: 0.25,
          z: window.z,
          angle: window.angle,
        },
        actionLabel: 'Add curtains',
      })
    }
  }
}

function ruleColour(state, ctx, info, out) {
  if (!/^#[0-9a-f]{6}$/i.test(state.wallColor)) return
  const style = styles[info.insights.style]
  const palette = style
    ? { note: style.note, colors: style.palette }
    : palettes[state.type]
  if (!palette) return

  const { h, s, l } = hexToHsl(state.wallColor)
  const roomArea = state.room.length * state.room.width
  const add = (id, severity, title, detail, color) => {
    out.push({
      id,
      category: 'style',
      severity,
      title,
      detail,
      action: { kind: 'wallColor', color },
      actionLabel: 'Repaint',
      color,
      ...(id === 'colour:style'
        ? { source: info.insights.styleSource === 'photo' ? 'clip' : 'preference' }
        : {}),
    })
  }

  if (l < 0.4 && roomArea < 14) {
    add('colour:dark', 'medium', 'Use a lighter wall colour',
      `Dark walls make a ${roomArea.toFixed(0)} m² room feel smaller. ${palette.note}`,
      palette.colors[0].hex)
    return
  }

  if (state.type === 'Bedroom' && s > 0.35 && (h < 40 || h > 330)) {
    add('colour:bedroom', 'low', 'Choose a calmer bedroom colour',
      `Red and orange tones are energising, which is not ideal for sleep. ${palette.note}`,
      palette.colors[0].hex)
    return
  }

  if (s > 0.55 && l > 0.25 && l < 0.8) {
    add('colour:strong', 'low', 'Tone down the wall colour',
      'Very saturated walls can feel tiring. A softer version of the same colour keeps the character but feels calmer.',
      hslToHex(h, 0.22, 0.84))
    return
  }

  if (style) {
    const near = palette.colors.some(
      (color) => colourDistance(color.hex, state.wallColor) < 60,
    )
    if (!near) {
      add('colour:style', 'low', `Use ${article(info.insights.style)} ${info.insights.style.toLowerCase()} wall colour`,
        `${style.note} "${palette.colors[0].name}" fits that look.`,
        palette.colors[0].hex)
    }
    return
  }

  const furniture = info.floor.filter((item) => !lowPieces.has(item.name))
  const usingPalette = palette.colors.some(
    (color) => color.hex.toLowerCase() === state.wallColor.toLowerCase(),
  )
  const lounge = ['Living room', 'Bedroom', 'Office'].includes(state.type)

  if (lounge && !usingPalette && furniture.length >= 2) {
    const average = furniture.reduce(
      (sum, item) => sum + hexToHsl(size(item.name, ctx).color).l,
      0,
    ) / furniture.length

    if (Math.abs(average - l) < 0.12) {
      const best = [...palette.colors].sort(
        (a, b) =>
          Math.abs(hexToHsl(b.hex).l - average) -
          Math.abs(hexToHsl(a.hex).l - average),
      )[0]
      add('colour:contrast', 'low', 'Add contrast between walls and furniture',
        'The furniture is a similar brightness to the walls, so it blends in. A wall colour with more contrast makes the pieces stand out.',
        best.hex)
    }
  }
}

// ---------------------------------------------------------------------------
// Rules driven by the AI models (see aiModels.js). They only run once the
// user has given a photo, picked a style or described what they want.

function allowed(name, state, ctx) {
  return (
    (ctx.floorCatalog[state.type] ?? []).includes(name) ||
    (ctx.wallCatalog[state.type] ?? []).includes(name)
  )
}

function coverage(state, ctx, info) {
  return info.floor
    .filter((item) => !lowPieces.has(item.name))
    .reduce((sum, item) => sum + area(footprint(item, ctx)), 0) /
    (state.room.length * state.room.width)
}

function leastNeeded(info) {
  return decorative
    .map((name) => [...info.floor].reverse().find((item) => item.name === name))
    .find(Boolean)
}

// Add several pieces in a row, placing each one around the ones before it.
function planAdditions(names, state, ctx) {
  let current = state
  const actions = []
  const added = []

  for (const name of names) {
    const info = describeRoom(current, ctx)
    const placed = placeNew(name, current, ctx, info)
    const action = addAction(placed)
    const next = action && applyAction(current, action, ctx)
    if (!next) continue
    actions.push(action)
    added.push(name)
    current = next
  }

  return { actions, added, state: current }
}

function ruleStyle(state, ctx, info, out) {
  const name = info.insights.style
  const style = styles[name]
  if (!style) return

  const source = info.insights.styleSource === 'photo' ? 'clip' : 'preference'
  const missing = style.pieces
    .filter((piece, index, list) => list.indexOf(piece) === index)
    .filter((piece) => allowed(piece, state, ctx) && !info.has([piece]))

  let shown = 0
  for (const piece of missing) {
    if (shown >= 2) break
    const placed = placeNew(piece, state, ctx, info)
    if (!placed) continue
    shown += 1
    out.push({
      id: `style:${name}:${piece}`,
      category: 'style',
      severity: 'low',
      source,
      title: `Add ${article(piece)} ${piece.toLowerCase()} for ${article(name)} ${name.toLowerCase()} look`,
      detail: style.note,
      action: addAction(placed),
      actionLabel: `Add ${describeSpot(placed, ctx, state.room)}`,
    })
  }

  if (style.maxCoverage) {
    const ratio = coverage(state, ctx, info)
    const victim = leastNeeded(info)
    if (ratio > style.maxCoverage && victim) {
      out.push({
        id: `style:${name}:declutter:${victim.id}`,
        category: 'style',
        severity: 'low',
        source,
        title: `Remove the ${victim.name.toLowerCase()} for ${article(name)} ${name.toLowerCase()} look`,
        detail: `${style.note} Furniture covers ${Math.round(ratio * 100)}% of the floor; aim for under ${style.maxCoverage * 100}%.`,
        action: { kind: 'remove', id: victim.id },
        actionLabel: 'Remove it',
        targetId: victim.id,
      })
    }
  }
}

function rulePhoto(state, ctx, info, out) {
  const { lighting, clutter } = info.insights

  if (lighting?.value === 'dim' && lighting.confidence > 0.55) {
    const lightCount = state.pieces.filter((p) => lights.includes(p.name)).length
    const piece = ['Floor lamp', 'Wall light'].find(
      (option) => allowed(option, state, ctx),
    )
    if (piece && lightCount < 2) {
      const placed = placeNew(piece, state, ctx, info)
      out.push({
        id: `photo:dim:${lightCount}`,
        category: 'comfort',
        severity: 'medium',
        source: 'clip',
        title: 'Your photo looks dark: add more light',
        detail: `The image model rated your photo as dimly lit (${Math.round(lighting.confidence * 100)}% confident). Layered lighting and lighter walls make a room feel bigger and more welcoming.`,
        action: addAction(placed),
        actionLabel: placed ? `Add a ${piece.toLowerCase()}` : null,
      })
    }
  }

  const storageCount = state.pieces.filter(
    (p) => (storageFor[state.type] ?? []).includes(p.name),
  ).length

  if (
    clutter?.value === 'cluttered' &&
    clutter.confidence > 0.55 &&
    storageCount < 2
  ) {
    const piece = (storageFor[state.type] ?? []).find(
      (option) => allowed(option, state, ctx) && !info.has([option]),
    )
    const placed = piece ? placeNew(piece, state, ctx, info) : null
    if (placed) {
      out.push({
        id: 'photo:clutter',
        category: 'function',
        severity: 'medium',
        source: 'clip',
        title: `Your photo looks cluttered: add ${article(piece)} ${piece.toLowerCase()}`,
        detail: `The image model rated your photo as cluttered (${Math.round(clutter.confidence * 100)}% confident). Closed storage hides everyday things and makes the room calmer.`,
        action: addAction(placed),
        actionLabel: `Add ${describeSpot(placed, ctx, state.room)}`,
      })
    }
  }
}

function ruleIdeas(state, ctx, info, out) {
  const matches = info.insights.ideas ?? []
  if (matches.length === 0) return

  // Keep the close matches; always keep the best one if it is related.
  const chosen = matches
    .filter((m, index) => m.similarity >= 0.35 || (index === 0 && m.similarity >= 0.2))
    .slice(0, 3)

  for (const match of chosen) {
    const idea = ideas.find((item) => item.id === match.id)
    if (!idea) continue

    // Pieces the idea needs that the room does not have yet.
    const seen = {}
    let wanted = idea.pieces.filter((piece) => {
      if (!allowed(piece, state, ctx)) return false
      seen[piece] = (seen[piece] ?? 0) + 1
      return seen[piece] > info.count(piece)
    })
    if (idea.limit) wanted = wanted.slice(0, idea.limit)

    const plan = planAdditions(wanted, state, ctx)
    const actions = [...plan.actions]
    const changes = plan.added.map((piece) => piece.toLowerCase())

    if (idea.declutter && coverage(state, ctx, info) > 0.3) {
      const victim = leastNeeded(info)
      if (victim) {
        actions.unshift({ kind: 'remove', id: victim.id })
        changes.unshift(`remove the ${victim.name.toLowerCase()}`)
      }
    }

    if (idea.color && colourDistance(idea.color, state.wallColor) > 30) {
      actions.push({ kind: 'wallColor', color: idea.color })
      changes.push('repaint the walls')
    }

    if (actions.length === 0) continue

    out.push({
      id: `idea:${idea.id}`,
      category: idea.category,
      severity: match.similarity >= 0.45 ? 'medium' : 'low',
      source: 'minilm',
      title: idea.title,
      detail: `Matches what you asked for (${Math.round(match.similarity * 100)}% similar in meaning). Plan: ${changes.join(', ')}.`,
      action: actions.length === 1 ? actions[0] : { kind: 'batch', actions },
      actionLabel: 'Apply this idea',
      color: idea.color && actions.some((a) => a.kind === 'wallColor') ? idea.color : undefined,
    })
  }
}

const rules = [
  ruleCollisions,
  ruleDoorsAndWindows,
  ruleArchitecture,
  ruleEssentials,
  ruleDuplicates,
  ruleSize,
  ruleAgainstWall,
  rulePairs,
  ruleFocus,
  ruleKitchenTriangle,
  ruleDeskLight,
  ruleWalkways,
  ruleDecor,
  ruleColour,
  ruleStyle,
  rulePhoto,
  ruleIdeas,
]

// ---------------------------------------------------------------------------
// Public API

export function actionCost(action, state, ctx) {
  if (!action) return 0
  if (action.kind === 'batch') {
    return action.actions.reduce(
      (sum, step) => sum + actionCost(step, state, ctx),
      0,
    )
  }
  if (action.kind === 'add' || action.kind === 'replace') {
    return roughPrices[action.name] ?? 0
  }
  if (action.kind === 'wallColor') {
    const wallArea = 2 * (state.room.length + state.room.width) * ctx.wallHeight
    return Math.round(wallArea * paintPricePerM2)
  }
  return 0
}

export function analyzeRoom(state, ctx, insights = {}) {
  const info = describeRoom(state, ctx, insights)
  let suggestions = []

  for (const rule of rules) rule(state, ctx, info, suggestions)

  // Never suggest a piece the designer does not offer for this room type.
  suggestions = suggestions.map((s) =>
    s.action &&
    (s.action.kind === 'add' || s.action.kind === 'replace') &&
    !allowed(s.action.name, state, ctx)
      ? { ...s, action: null, actionLabel: null }
      : s,
  )

  suggestions.sort(
    (a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      categoryOrder[a.category] - categoryOrder[b.category],
  )

  for (const suggestion of suggestions) {
    suggestion.cost = actionCost(suggestion.action, state, ctx)
  }

  const categories = {}
  for (const key of Object.keys(categoryLabels)) {
    const penalty = suggestions
      .filter((s) => s.category === key)
      .reduce((sum, s) => sum + severityWeight[s.severity], 0)
    categories[key] = Math.max(0, 100 - penalty)
  }

  const score = Math.round(
    Object.entries(categoryShare).reduce(
      (sum, [key, share]) => sum + categories[key] * share,
      0,
    ),
  )

  return {
    score,
    categories,
    suggestions,
    palette: styles[insights.style]
      ? {
          note: styles[insights.style].note,
          colors: styles[insights.style].palette,
        }
      : palettes[state.type] ?? null,
  }
}

// Apply one action to a design state and return the new state, or null if
// the action no longer fits.
export function applyAction(state, action, ctx) {
  const pieces = state.pieces

  switch (action.kind) {
    case 'add': {
      const id = state.nextId + 1
      const item = ctx.fit(
        {
          id,
          name: action.name,
          wall: action.wall,
          x: action.x,
          y: action.y,
          z: action.z,
          angle: action.angle,
        },
        state.room,
      )
      return item ? { ...state, pieces: [...pieces, item], nextId: id } : null
    }

    case 'move': {
      const item = pieces.find((p) => p.id === action.id)
      if (!item) return null
      const moved = ctx.fit(
        {
          ...item,
          x: action.x,
          z: action.z,
          angle: action.angle,
          ...(action.wall ? { wall: action.wall, y: action.y } : {}),
        },
        state.room,
      )
      if (!moved) return null

      // Carry partner pieces: keep their position relative to the anchor.
      const turn = rad(moved.angle - item.angle)
      const carried = new Map()
      for (const id of action.carry ?? []) {
        const partner = pieces.find((p) => p.id === id)
        if (!partner) continue
        const dx = partner.x - item.x
        const dz = partner.z - item.z
        const placed = ctx.fit(
          {
            ...partner,
            x: moved.x + dx * Math.cos(turn) + dz * Math.sin(turn),
            z: moved.z - dx * Math.sin(turn) + dz * Math.cos(turn),
            angle: (((partner.angle + moved.angle - item.angle) % 360) + 360) % 360,
          },
          state.room,
        )
        if (placed) carried.set(id, placed)
      }

      return {
        ...state,
        pieces: pieces.map((p) =>
          p.id === item.id ? moved : carried.get(p.id) ?? p,
        ),
      }
    }

    case 'remove':
      return pieces.some((p) => p.id === action.id)
        ? { ...state, pieces: pieces.filter((p) => p.id !== action.id) }
        : null

    case 'replace': {
      const item = pieces.find((p) => p.id === action.id)
      if (!item) return null
      const id = state.nextId + 1
      const swapped = ctx.fit({ ...item, id, name: action.name }, state.room)
      return swapped
        ? {
            ...state,
            pieces: pieces.map((p) => (p.id === item.id ? swapped : p)),
            nextId: id,
          }
        : null
    }

    case 'wallColor':
      return { ...state, wallColor: action.color }

    case 'batch': {
      let current = state
      for (const step of action.actions) {
        current = applyAction(current, step, ctx) ?? current
      }
      return current === state ? null : current
    }

    default:
      return null
  }
}

// Apply suggestions one by one (re-analysing after each step) to build an
// improved version of the room: the "makeover" prototype and its plan.
export function planMakeover(state, ctx, insights = {}, maxSteps = 30) {
  const before = analyzeRoom(state, ctx, insights)
  const tried = new Set()
  const steps = []
  let current = state

  for (let i = 0; i < maxSteps; i += 1) {
    const { suggestions } = analyzeRoom(current, ctx, insights)
    const next = suggestions.find((s) => s.action && !tried.has(s.id))
    if (!next) break

    tried.add(next.id)
    const result = applyAction(current, next.action, ctx)
    if (!result) continue

    steps.push({
      title: next.title,
      change: next.actionLabel,
      category: next.category,
      source: next.source,
      detail: next.detail,
      cost: next.cost,
    })
    current = result
  }

  const after = analyzeRoom(current, ctx, insights)

  return {
    state: current,
    steps,
    beforeScore: before.score,
    afterScore: after.score,
    cost: steps.reduce((sum, step) => sum + step.cost, 0),
  }
}
