import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import './RoomDesigner.css'
import RoomScan from './RoomScan.jsx'
import SuggestionsPanel from './suggestions/SuggestionsPanel.jsx'
import {
  analyzeRoom,
  applyAction,
  planMakeover,
} from './suggestions/suggestionEngine.js'

const wallHeight = 2.7
// Logged-in users save their design on the server (one per account).
// Visitors who are not logged in keep theirs in this browser only.
const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000'
const guestStorageKey = 'renovision-room-design-guest'
// Before designs were saved per account, every user of this browser shared
// this key. It is moved to the guest slot once so it no longer appears for
// newly registered users.
const oldSharedStorageKey = 'renovision-room-design-v1'

const importedModels = {
  Sofa: { file: '/models/sofa.glb' },
  Armchair: { file: '/models/armchair.glb' },
}

const roomDescriptions = {
  'Living room': 'Relax and gather',
  Bedroom: 'Rest and recharge',
  Kitchen: 'Cook and share',
  Bathroom: 'Refresh your space',
  Office: 'Focus and create',
}

const floorCatalog = {
  'Living room': [
    'Sofa',
    'Armchair',
    'Coffee table',
    'Side table',
    'TV stand',
    'Sideboard',
    'Bookshelf',
    'Ottoman',
    'Floor lamp',
    'Plant',
    'Rug',
    'Ceiling light',
    'Chandelier',
  ],
  Bedroom: [
    'Bed',
    'Single bed',
    'Nightstand',
    'Wardrobe',
    'Dresser',
    'Desk',
    'Office chair',
    'Armchair',
    'Bench',
    'Floor lamp',
    'Plant',
    'Rug',
    'Ceiling light',
    'Chandelier',
  ],
  Kitchen: [
    'Dining table',
    'Dining chair',
    'Bar stool',
    'Kitchen island',
    'Cabinet',
    'Kitchen sink',
    'Stove',
    'Dishwasher',
    'Fridge',
    'Plant',
    'Ceiling light',
    'Chandelier',
  ],
  Bathroom: [
    'Vanity',
    'Toilet',
    'Bathtub',
    'Shower tray',
    'Storage cabinet',
    'Washing machine',
    'Laundry basket',
    'Plant',
    'Ceiling light',
    'Chandelier',
  ],
  Office: [
    'Desk',
    'Office chair',
    'Bookshelf',
    'Filing cabinet',
    'Armchair',
    'Side table',
    'Floor lamp',
    'Plant',
    'Rug',
    'Ceiling light',
    'Chandelier',
  ],
}

const wallCatalog = {
  'Living room': [
    'Door',
    'Window',
    'Large window',
    'Curtains',
    'Wall shelf',
    'Wall TV',
    'Picture frame',
    'Wall clock',
    'Wall light',
    'Air conditioner',
  ],
  Bedroom: [
    'Door',
    'Window',
    'Large window',
    'Curtains',
    'Wall shelf',
    'Mirror',
    'Picture frame',
    'Wall light',
    'Coat rack',
    'Air conditioner',
  ],
  Kitchen: [
    'Door',
    'Window',
    'Large window',
    'Curtains',
    'Wall cabinet',
    'Wall shelf',
    'Wall clock',
    'Coat rack',
    'Air conditioner',
  ],
  Bathroom: [
    'Door',
    'Window',
    'Large window',
    'Curtains',
    'Wall cabinet',
    'Mirror',
    'Towel rack',
    'Wall shelf',
  ],
  Office: [
    'Door',
    'Window',
    'Large window',
    'Curtains',
    'Wall shelf',
    'Whiteboard',
    'Picture frame',
    'Wall clock',
    'Wall light',
    'Air conditioner',
  ],
}

// Width, depth, height in metres, followed by colour and model shape.
const models = {
  Sofa: [1.9, 0.8, 0.8, '#587c6b', 'seat'],
  Armchair: [0.85, 0.8, 0.85, '#bd8055', 'seat'],
  'Coffee table': [1.05, 0.6, 0.45, '#946543', 'table'],
  'TV stand': [1.45, 0.4, 0.5, '#765644'],
  Bookshelf: [0.95, 0.35, 1.65, '#946543', 'shelf'],
  Rug: [1.6, 1.1, 0.025, '#be906f'],
  Bed: [1.55, 2.05, 0.85, '#8b9da9', 'bed'],
  Nightstand: [0.45, 0.4, 0.48, '#a67452'],
  Wardrobe: [1.4, 0.58, 2.05, '#bba28c'],
  Dresser: [1.1, 0.5, 0.85, '#936747'],
  Desk: [1.2, 0.6, 0.75, '#946543', 'table'],
  'Dining table': [1.45, 0.8, 0.76, '#946543', 'table'],
  'Dining chair': [0.48, 0.52, 0.85, '#a87d5c', 'seat'],
  'Kitchen island': [1.45, 0.8, 0.9, '#6b8179'],
  Cabinet: [0.85, 0.55, 0.9, '#b49d88'],
  Fridge: [0.75, 0.7, 1.85, '#a7b7bb'],
  Vanity: [0.8, 0.5, 0.85, '#779589'],
  Bathtub: [1.55, 0.75, 0.5, '#e5ecee', 'tub'],
  'Shower tray': [0.95, 0.95, 0.12, '#b6c6ca'],
  'Storage cabinet': [0.55, 0.42, 1.15, '#a98b70'],
  'Office chair': [0.65, 0.65, 0.95, '#53646d', 'seat'],
  'Filing cabinet': [0.5, 0.55, 0.75, '#8d9da0'],
  'Wall cabinet': [0.8, 0.35, 0.65, '#b49d88', 'cabinet'],
  'Wall shelf': [0.9, 0.26, 0.12, '#a67452', 'shelf'],
  'Wall TV': [1.1, 0.06, 0.63, '#203039', 'panel'],
  Mirror: [0.55, 0.05, 0.75, '#c2e0ea', 'panel'],
  'Picture frame': [0.5, 0.045, 0.62, '#c18765', 'panel'],
  Whiteboard: [1.1, 0.05, 0.65, '#f4f4e9', 'panel'],
  'Wall clock': [0.36, 0.055, 0.36, '#eee2c8', 'clock'],
  'Wall light': [0.23, 0.18, 0.3, '#ffdf9e', 'panel'],
  'Coat rack': [0.6, 0.12, 0.15, '#946543', 'rack'],
  'Towel rack': [0.55, 0.15, 0.12, '#b6c6ca', 'rack'],
  'Side table': [0.5, 0.5, 0.55, '#946543', 'table'],
  Sideboard: [1.6, 0.45, 0.8, '#8a6447', 'cabinet'],
  Ottoman: [0.6, 0.6, 0.42, '#b07a55', 'cushion'],
  'Floor lamp': [0.4, 0.4, 1.6, '#f3e3bf', 'lamp'],
  Plant: [0.45, 0.45, 1.1, '#3f7a45', 'plant'],
  'Single bed': [0.95, 2.0, 0.8, '#9aa9b3', 'bed'],
  Bench: [1.2, 0.4, 0.45, '#946543', 'table'],
  'Bar stool': [0.4, 0.4, 0.75, '#53646d', 'table'],
  'Kitchen sink': [1.2, 0.6, 0.9, '#b49d88', 'sink'],
  Stove: [0.6, 0.6, 0.9, '#d5d8da', 'stove'],
  Dishwasher: [0.6, 0.6, 0.85, '#c9cfd2', 'appliance'],
  Toilet: [0.4, 0.7, 0.78, '#f2f4f5', 'toilet'],
  'Washing machine': [0.6, 0.6, 0.85, '#eef1f3', 'washer'],
  'Laundry basket': [0.45, 0.35, 0.55, '#c9b18f'],
  Door: [0.9, 0.08, 2.05, '#9a6f4f', 'door'],
  Window: [1.2, 0.1, 1.2, '#cfd8df', 'window'],
  'Large window': [2.0, 0.1, 1.5, '#cfd8df', 'window'],
  Curtains: [1.6, 0.12, 2.3, '#c7b8d6', 'curtain'],
  'Air conditioner': [0.9, 0.24, 0.3, '#f4f6f7', 'ac'],
  // Ceiling lights are floor-catalog items drawn hanging from the ceiling.
  'Ceiling light': [0.45, 0.45, 0.12, '#fff4d6', 'ceiling'],
  Chandelier: [0.7, 0.7, 0.7, '#c9a35c', 'chandelier'],
}

// Wall items that stand on the floor instead of hanging at a chosen height.
const floorStandingWallItems = new Set(['Door'])

// Starting base height for new wall items, in metres.
const defaultBaseHeight = {
  'Air conditioner': 2.15,
  Window: 0.9,
  'Large window': 0.7,
  Curtains: 0.25,
}

// The four walls. Wall items face into the room, so each wall has a fixed
// rotation: back faces +z, left faces +x, front faces -z, right faces -x.
const wallSides = ['back', 'left', 'front', 'right']

const wallAngles = {
  back: 0,
  left: 90,
  front: 180,
  right: 270,
}

const wallLabels = {
  back: 'Back wall',
  left: 'Left wall',
  front: 'Front wall',
  right: 'Right wall',
}

function fitPlacement(item, room) {
  const [width, depth, height] = models[item.name]

  const angle = item.wall
    ? wallAngles[item.wall]
    : item.angle

  const radians = THREE.MathUtils.degToRad(angle)
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))

  const maxX = Math.max(
    0,
    (room.length - width * cos - depth * sin) / 2,
  )

  const maxZ = Math.max(
    0,
    (room.width - width * sin - depth * cos) / 2,
  )

  if (
    width * cos + depth * sin > room.length + 1e-8 ||
    width * sin + depth * cos > room.width + 1e-8
  ) {
    return null
  }

  return {
    ...item,
    angle,
    x: item.wall === 'left'
      ? -maxX
      : item.wall === 'right'
        ? maxX
        : THREE.MathUtils.clamp(item.x, -maxX, maxX),
    y: item.wall && !floorStandingWallItems.has(item.name)
      ? THREE.MathUtils.clamp(item.y, 0.1, wallHeight - height)
      : 0,
    z: item.wall === 'back'
      ? -maxZ
      : item.wall === 'front'
        ? maxZ
        : THREE.MathUtils.clamp(item.z, -maxZ, maxZ),
  }
}

// Everything the suggestion engine needs to know about the designer.
const suggestionContext = {
  models,
  floorCatalog,
  wallCatalog,
  wallHeight,
  fit: fitPlacement,
}

function readGuestDesign() {
  try {
    const old = localStorage.getItem(oldSharedStorageKey)
    if (old !== null) {
      if (localStorage.getItem(guestStorageKey) === null) {
        localStorage.setItem(guestStorageKey, old)
      }
      localStorage.removeItem(oldSharedStorageKey)
    }

    const raw = localStorage.getItem(guestStorageKey)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

// Load the design for whoever is using the designer: the logged-in user's
// own design from the server, or the guest design from this browser.
async function loadDesignOwner() {
  try {
    const response = await fetch(`${apiUrl}/api/design`, {
      credentials: 'include',
    })

    if (response.ok) {
      const { userId, design } = await response.json()
      return { userId, design }
    }
  } catch {
    // Backend not running: fall back to the guest design.
  }

  return { userId: null, design: readGuestDesign() }
}

function validateDesign(saved) {
  try {
    if (
      !saved ||
      saved.version !== 1 ||
      !Object.hasOwn(floorCatalog, saved.type) ||
      !saved.room ||
      !Array.isArray(saved.pieces)
    ) {
      return null
    }

    const dimensionsValid = [
      saved.room.length,
      saved.room.width,
    ].every(
      (value) =>
        Number.isFinite(value) &&
        value >= 0.5 &&
        value <= 50,
    )

    if (!dimensionsValid) return null

    const ids = new Set()
    const pieces = []

    for (const item of saved.pieces) {
      if (
        !item ||
        !Object.hasOwn(models, item.name) ||
        !Number.isSafeInteger(item.id) ||
        item.id <= 0 ||
        ids.has(item.id) ||
        ![item.x, item.y, item.z, item.angle].every(Number.isFinite)
      ) {
        return null
      }

      const validPlacement = item.wall === null
        ? floorCatalog[saved.type].includes(item.name)
        : (
            wallSides.includes(item.wall) &&
            wallCatalog[saved.type].includes(item.name)
          )

      if (!validPlacement) return null

      const fitted = fitPlacement(
        {
          id: item.id,
          name: item.name,
          wall: item.wall,
          x: item.x,
          y: item.y,
          z: item.z,
          angle: ((item.angle % 360) + 360) % 360,
        },
        saved.room,
      )

      if (!fitted) return null

      ids.add(item.id)
      pieces.push(fitted)
    }

    return {
      type: saved.type,
      room: {
        length: saved.room.length,
        width: saved.room.width,
      },
      pieces,
      wallColor: /^#[0-9a-f]{6}$/i.test(saved.wallColor)
        ? saved.wallColor
        : '#e5e9ee',
      insights:
        saved.insights && typeof saved.insights === 'object'
          ? saved.insights
          : {},
    }
  } catch {
    return null
  }
}

function addBox(parent, size, position, color, rounded = false) {
  const geometry = rounded
    ? new RoundedBoxGeometry(
        ...size,
        3,
        Math.min(...size) * 0.16,
      )
    : new THREE.BoxGeometry(...size)

  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.78,
  })

  const mesh = new THREE.Mesh(geometry, material)

  mesh.position.set(...position)
  mesh.castShadow = true
  mesh.receiveShadow = true

  parent.add(mesh)

  return mesh
}

function makeModel(name) {
  const [w, d, h, color, shape] = models[name]
  const group = new THREE.Group()

  const box = (size, position, tint = color, rounded = false) =>
    addBox(group, size, position, tint, rounded)

  switch (shape) {
    case 'seat': {
      const legHeight = h * 0.15
      const seatHeight = h * 0.32

      box(
        [w * 0.94, seatHeight, d * 0.9],
        [0, legHeight + seatHeight / 2, 0],
        color,
        true,
      )

      box(
        [w, h * 0.55, d * 0.18],
        [0, h * 0.725, -d * 0.41],
        color,
        true,
      )

      for (const x of [-w * 0.44, w * 0.44]) {
        box(
          [w * 0.12, h * 0.38, d * 0.88],
          [x, h * 0.48, 0],
          color,
          true,
        )
      }

      for (const x of [-w * 0.36, w * 0.36]) {
        for (const z of [-d * 0.34, d * 0.34]) {
          box(
            [0.045, legHeight, 0.045],
            [x, legHeight / 2, z],
            '#49382d',
          )
        }
      }

      break
    }

    case 'table':
      box([w, 0.07, d], [0, h - 0.035, 0])

      for (const x of [-w * 0.38, w * 0.38]) {
        for (const z of [-d * 0.36, d * 0.36]) {
          box(
            [0.08, h - 0.07, 0.08],
            [x, (h - 0.07) / 2, z],
          )
        }
      }

      break

    case 'bed':
      box([w, 0.25, d], [0, 0.2, 0], '#745949', true)

      box(
        [w * 0.96, 0.21, d * 0.94],
        [0, 0.43, 0],
        '#f2eee8',
        true,
      )

      box(
        [w, h, 0.09],
        [0, h / 2, -d / 2 + 0.045],
        '#8b9da9',
        true,
      )

      box(
        [w * 0.98, 0.05, d * 0.62],
        [0, 0.56, d * 0.14],
        '#7d91a5',
        true,
      )

      for (const x of [-w * 0.24, w * 0.24]) {
        box(
          [w * 0.4, 0.12, 0.4],
          [x, 0.59, -d * 0.28],
          '#fffaf2',
          true,
        )
      }

      break

    case 'shelf': {
      const count = name === 'Wall shelf' ? 1 : 4

      for (const x of [-w / 2 + 0.025, w / 2 - 0.025]) {
        box([0.05, h, d], [x, h / 2, 0])
      }

      for (let level = 0; level < count; level += 1) {
        box(
          [w, 0.05, d],
          [0, 0.025 + level * (h - 0.05) / 3, 0],
        )
      }

      break
    }

    case 'tub':
      box([w, 0.1, d], [0, 0.05, 0])

      for (const z of [-d / 2 + 0.04, d / 2 - 0.04]) {
        box([w, h, 0.08], [0, h / 2, z])
      }

      for (const x of [-w / 2 + 0.04, w / 2 - 0.04]) {
        box([0.08, h, d - 0.16], [x, h / 2, 0])
      }

      break

    case 'cabinet':
      box([w, h, d * 0.8], [0, h / 2, -d * 0.1])

      for (const x of [-w / 4, w / 4]) {
        box(
          [w * 0.48, h * 0.96, d * 0.2],
          [x, h / 2, d * 0.4],
          '#d0b79f',
        )
      }

      break

    case 'panel':
      box(
        [w, h, d * 0.8],
        [0, h / 2, -d * 0.1],
        '#60574b',
      )

      box(
        [w * 0.9, h * 0.9, d * 0.2],
        [0, h / 2, d * 0.4],
      )

      break

    case 'clock': {
      const face = new THREE.Mesh(
        new THREE.CylinderGeometry(
          w / 2,
          w / 2,
          d * 0.85,
          32,
        ),
        new THREE.MeshStandardMaterial({ color }),
      )

      face.rotation.x = Math.PI / 2
      face.position.y = h / 2
      face.position.z = -d * 0.075

      group.add(face)

      box(
        [0.015, h * 0.26, d * 0.1],
        [0, h * 0.62, d * 0.47],
        '#31342d',
      )

      box(
        [w * 0.2, 0.015, d * 0.1],
        [w * 0.1, h / 2, d * 0.47],
        '#31342d',
      )

      break
    }

    case 'rack':
      box(
        [w, 0.035, 0.035],
        [0, h * 0.7, d / 2 - 0.0175],
      )

      for (const x of [-w * 0.4, w * 0.4]) {
        box([0.035, h, d], [x, h / 2, 0])
      }

      break

    case 'cushion':
      box([w, h * 0.85, d], [0, h * 0.425 + 0.06, 0], color, true)

      for (const x of [-w * 0.38, w * 0.38]) {
        for (const z of [-d * 0.38, d * 0.38]) {
          box([0.04, 0.06, 0.04], [x, 0.03, z], '#49382d')
        }
      }

      break

    case 'lamp': {
      box([w * 0.7, 0.04, d * 0.7], [0, 0.02, 0], '#3c3f44', true)
      box([0.03, h * 0.8, 0.03], [0, h * 0.4, 0], '#3c3f44')

      const shade = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.32, w * 0.5, h * 0.22, 24, 1, true),
        new THREE.MeshStandardMaterial({
          color,
          emissive: '#ffd890',
          emissiveIntensity: 0.35,
          side: THREE.DoubleSide,
        }),
      )

      shade.position.y = h * 0.88
      shade.castShadow = true
      group.add(shade)
      break
    }

    case 'plant': {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.32, w * 0.24, h * 0.32, 20),
        new THREE.MeshStandardMaterial({ color: '#b5714d' }),
      )

      pot.position.y = h * 0.16
      pot.castShadow = true
      group.add(pot)

      const leaves = new THREE.MeshStandardMaterial({ color })

      for (const [x, y, z, r] of [
        [0, 0.62, 0, 0.5],
        [-0.12, 0.8, 0.05, 0.36],
        [0.1, 0.86, -0.06, 0.34],
      ]) {
        const bush = new THREE.Mesh(
          new THREE.SphereGeometry(w * r, 16, 12),
          leaves,
        )

        bush.position.set(x * w, y * h, z * d)
        bush.castShadow = true
        group.add(bush)
      }

      break
    }

    case 'sink':
      box([w, h * 0.94, d * 0.92], [0, h * 0.47, -d * 0.04])
      box([w, 0.04, d], [0, h - 0.02, 0], '#e7e4df')
      box([w * 0.4, 0.02, d * 0.55], [0, h + 0.001, 0], '#9aa3a8')
      box([0.04, 0.25, 0.04], [0, h + 0.125, -d * 0.38], '#9aa3a8')
      break

    case 'stove':
      box([w, h, d], [0, h / 2, 0])
      box([w * 0.8, h * 0.45, 0.02], [0, h * 0.4, d / 2], '#2e3236')

      for (const x of [-w * 0.22, w * 0.22]) {
        for (const z of [-d * 0.22, d * 0.22]) {
          box([0.16, 0.012, 0.16], [x, h + 0.006, z], '#2e3236')
        }
      }

      break

    case 'appliance':
      box([w, h, d], [0, h / 2, 0])
      box([w * 0.9, 0.06, 0.02], [0, h * 0.9, d / 2], '#8e979c')
      break

    case 'washer': {
      box([w, h, d], [0, h / 2, 0])

      const door = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.3, w * 0.3, 0.03, 28),
        new THREE.MeshStandardMaterial({ color: '#7f9aa8' }),
      )

      door.rotation.x = Math.PI / 2
      door.position.set(0, h * 0.45, d / 2 + 0.01)
      group.add(door)
      break
    }

    case 'ac':
      // Split-unit air conditioner: body, air outlet and a small display.
      box([w, h, d], [0, h / 2, 0], color, true)
      box([w * 0.86, h * 0.12, 0.02], [0, h * 0.16, d / 2 + 0.005], '#59636b')
      box([w * 0.9, 0.01, d * 0.6], [0, h * 0.3, d * 0.2], '#dfe3e6')
      box([0.06, 0.02, 0.01], [w * 0.36, h * 0.62, d / 2 + 0.005], '#4fc3f7')
      break

    case 'ceiling': {
      // Flush ceiling light: a base plate and a glowing diffuser.
      const top = wallHeight
      box([w * 0.5, 0.03, d * 0.5], [0, top - 0.015, 0], '#e8e8e8')
      const diffuser = new THREE.Mesh(
        new THREE.CylinderGeometry(w / 2, w * 0.42, h * 0.75, 32),
        new THREE.MeshStandardMaterial({
          color,
          emissive: '#ffe2a8',
          emissiveIntensity: 0.8,
        }),
      )
      diffuser.position.y = top - 0.03 - (h * 0.75) / 2
      group.add(diffuser)
      break
    }

    case 'chandelier': {
      // Rod from the ceiling, a central body and a ring of arms with bulbs.
      const top = wallHeight
      const metal = new THREE.MeshStandardMaterial({
        color,
        metalness: 0.6,
        roughness: 0.35,
      })
      const glow = new THREE.MeshStandardMaterial({
        color: '#fff6dc',
        emissive: '#ffd890',
        emissiveIntensity: 1,
      })
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, h * 0.45, 8), metal)
      rod.position.y = top - h * 0.225
      group.add(rod)
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), metal)
      body.position.y = top - h * 0.5
      group.add(body)
      const ring = new THREE.Mesh(new THREE.TorusGeometry(w * 0.4, 0.012, 8, 40), metal)
      ring.rotation.x = Math.PI / 2
      ring.position.y = top - h * 0.62
      group.add(ring)
      for (let k = 0; k < 6; k += 1) {
        const a = (k / 6) * Math.PI * 2
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), glow)
        bulb.position.set(Math.cos(a) * w * 0.4, top - h * 0.55, Math.sin(a) * w * 0.4)
        group.add(bulb)
      }
      break
    }

    case 'toilet':
      box([w * 0.55, h * 0.5, d * 0.55], [0, h * 0.25, d * 0.12], color, true)
      box([w * 0.9, 0.06, d * 0.62], [0, h * 0.53, d * 0.15], color, true)
      box([w, h * 0.45, d * 0.25], [0, h * 0.75, -d * 0.37], color, true)
      break

    case 'door':
      // Frame
      for (const x of [-w / 2 + 0.03, w / 2 - 0.03]) {
        box([0.06, h, d], [x, h / 2, 0], '#f1ede6')
      }

      box([w, 0.06, d], [0, h - 0.03, 0], '#f1ede6')

      // Door leaf and handle
      box([w - 0.12, h - 0.06, d * 0.6], [0, (h - 0.06) / 2, 0])
      box([0.12, 0.025, 0.05], [w / 2 - 0.16, h * 0.48, d * 0.55], '#8e8e8e')
      break

    case 'window': {
      const frame = 0.06

      for (const x of [-w / 2 + frame / 2, w / 2 - frame / 2]) {
        box([frame, h, d], [x, h / 2, 0])
      }

      for (const y of [frame / 2, h - frame / 2]) {
        box([w, frame, d], [0, y, 0])
      }

      // Middle bar and window sill
      box([0.04, h, d * 0.6], [0, h / 2, 0])
      box([w + 0.08, 0.04, d + 0.08], [0, 0.02, 0.04])

      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(w - frame * 2, h - frame * 2, 0.01),
        new THREE.MeshStandardMaterial({
          color: '#8fc3e3',
          emissive: '#7fbde6',
          emissiveIntensity: 0.3,
          transparent: true,
          opacity: 0.7,
          roughness: 0.05,
        }),
      )

      glass.position.y = h / 2
      group.add(glass)
      break
    }

    case 'curtain': {
      box([w + 0.1, 0.03, 0.03], [0, h - 0.015, 0], '#5d5a55')

      const panel = w * 0.3
      const folds = 4

      for (const side of [-1, 1]) {
        for (let fold = 0; fold < folds; fold += 1) {
          box(
            [panel / folds + 0.01, h - 0.05, 0.05],
            [
              side * (w / 2 - panel + (fold + 0.5) * (panel / folds)),
              (h - 0.05) / 2,
              fold % 2 ? -0.02 : 0.02,
            ],
          )
        }
      }

      break
    }

    default:
      box([w, h, d], [0, h / 2, 0])
  }

  return group
}

function disposeMeshes(group, includeTextures = false) {
  const geometries = new Set()
  const materials = new Set()
  const textures = new Set()

  group.traverse((object) => {
    if (!object.isMesh) return

    geometries.add(object.geometry)

    const list = Array.isArray(object.material)
      ? object.material
      : [object.material]

    for (const material of list) {
      materials.add(material)

      for (const value of Object.values(material)) {
        if (value?.isTexture) {
          textures.add(value)
        }
      }
    }
  })

  geometries.forEach((geometry) => geometry.dispose())
  materials.forEach((material) => material.dispose())

  if (includeTextures) {
    textures.forEach((texture) => texture.dispose())
  }
}

function createFloorTexture() {
  const canvas = document.createElement('canvas')

  canvas.width = 512
  canvas.height = 512

  const context = canvas.getContext('2d')

  const tones = [
    '#c5ad93',
    '#bfa58a',
    '#cfb89e',
    '#c8af94',
  ]

  for (let row = 0; row < 8; row += 1) {
    const y = row * 64

    context.fillStyle = tones[row % tones.length]
    context.fillRect(0, y, 512, 64)

    context.fillStyle = '#a58b72'
    context.fillRect(0, y, 512, 1)
    context.fillRect((row % 3) * 170, y, 1, 64)

    for (let grain = 0; grain < 12; grain += 1) {
      context.strokeStyle = grain % 2
        ? '#ffffff12'
        : '#5b3a2112'

      context.beginPath()
      context.moveTo(0, y + grain * 5 + 3)

      context.bezierCurveTo(
        170,
        y + grain * 5,
        340,
        y + grain * 5 + 6,
        512,
        y + grain * 5 + 3,
      )

      context.stroke()
    }
  }

  const texture = new THREE.CanvasTexture(canvas)

  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping

  return texture
}

function prepareImportedModel(template, name) {
  const model = template.clone(true)

  model.traverse((object) => {
    if (!object.isMesh) return

    object.geometry = object.geometry.clone()

    object.material = Array.isArray(object.material)
      ? object.material.map((material) => material.clone())
      : object.material.clone()

    object.castShadow = true
    object.receiveShadow = true
  })

  const bounds = new THREE.Box3().setFromObject(model)
  const size = bounds.getSize(new THREE.Vector3())
  const [w, d, h] = models[name]

  const scale = Math.min(
    w / size.x,
    h / size.y,
    d / size.z,
  )

  model.scale.multiplyScalar(scale)
  model.updateMatrixWorld(true)

  bounds.setFromObject(model)

  const center = bounds.getCenter(new THREE.Vector3())

  model.position.sub(
    new THREE.Vector3(center.x, bounds.min.y, center.z),
  )

  return model
}

function RoomCanvas({
  room,
  pieces,
  selectedId,
  onSelect,
  onUpdate,
  view,
  resetView,
  wallColor,
}) {
  const containerRef = useRef(null)
  const syncScene = useRef(null)

  const [error, setError] = useState('')
  const [assetStatus, setAssetStatus] = useState({})

  const { length, width } = room

  useEffect(() => {
    const container = containerRef.current
    let renderer

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
      })
    } catch {
      const timer = window.setTimeout(() => {
        setError(
          'The 3D viewer could not start. Check that WebGL is enabled.',
        )
      }, 0)

      return () => window.clearTimeout(timer)
    }

    let disposed = false

    const size = Math.max(length, width, wallHeight)
    const scene = new THREE.Scene()

    scene.background = new THREE.Color('#e9edf3')

    const camera = new THREE.PerspectiveCamera(
      40,
      1,
      0.01,
      size * 40,
    )

    const canvas = renderer.domElement

    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, 2),
    )

    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15

    container.appendChild(canvas)

    const controls = new OrbitControls(camera, canvas)

    controls.target.set(0, wallHeight / 3, 0)
    controls.enablePan = false
    controls.minDistance = size * 0.6
    controls.maxDistance = size * 6
    controls.maxPolarAngle = Math.PI / 2 - 0.05
    controls.update()

    const environmentGenerator = new THREE.PMREMGenerator(renderer)
    const environmentScene = new RoomEnvironment()

    const environment = environmentGenerator.fromScene(
      environmentScene,
      0.04,
    )

    scene.environment = environment.texture

    environmentScene.dispose()
    environmentGenerator.dispose()

    const floor = addBox(
      scene,
      [length, 0.12, width],
      [0, -0.06, 0],
      '#ffffff',
    )

    const floorTexture = createFloorTexture()

    floorTexture.repeat.set(length / 3, width / 3)
    floor.material.map = floorTexture
    floor.material.roughness = 0.85

    // Four walls with skirting boards. A wall between the camera and the
    // room is hidden while the camera is outside it, like a dollhouse view.
    const wallThickness = 0.08

    const wallSetup = {
      back: {
        size: [length + wallThickness * 2, wallHeight, wallThickness],
        position: [0, wallHeight / 2, -width / 2 - wallThickness / 2],
        board: [[length, 0.1, 0.025], [0, 0.05, -width / 2 + 0.0125]],
        outside: (position) => position.z < -width / 2,
      },
      front: {
        size: [length + wallThickness * 2, wallHeight, wallThickness],
        position: [0, wallHeight / 2, width / 2 + wallThickness / 2],
        board: [[length, 0.1, 0.025], [0, 0.05, width / 2 - 0.0125]],
        outside: (position) => position.z > width / 2,
      },
      left: {
        size: [wallThickness, wallHeight, width],
        position: [-length / 2 - wallThickness / 2, wallHeight / 2, 0],
        board: [[0.025, 0.1, width], [-length / 2 + 0.0125, 0.05, 0]],
        outside: (position) => position.x < -length / 2,
      },
      right: {
        size: [wallThickness, wallHeight, width],
        position: [length / 2 + wallThickness / 2, wallHeight / 2, 0],
        board: [[0.025, 0.1, width], [length / 2 - 0.0125, 0.05, 0]],
        outside: (position) => position.x > length / 2,
      },
    }

    const wallParts = wallSides.map((side) => {
      const setup = wallSetup[side]

      return {
        side,
        outside: setup.outside,
        wall: addBox(scene, setup.size, setup.position, '#e5e9ee'),
        board: addBox(scene, ...setup.board, '#fffdfa'),
      }
    })

    const walls = wallParts.map((part) => part.wall)

    // Walls never cast shadows, so a wall that appears when the camera
    // moves does not darken the room.
    walls.forEach((wall) => {
      wall.castShadow = false
    })

    function updateWallVisibility() {
      for (const part of wallParts) {
        const visible = !part.outside(camera.position)
        part.wall.visible = visible
        part.board.visible = visible
      }
    }

    scene.add(
      new THREE.HemisphereLight(
        0xffffff,
        0x8995a5,
        1.5,
      ),
    )

    const light = new THREE.DirectionalLight(
      0xfff5e6,
      3,
    )

    light.position.set(
      size * 0.6,
      size * 1.8,
      size,
    )

    light.castShadow = true
    light.shadow.mapSize.set(2048, 2048)

    light.shadow.camera.left = -size
    light.shadow.camera.right = size
    light.shadow.camera.top = size
    light.shadow.camera.bottom = -size
    light.shadow.camera.far = size * 8

    light.shadow.normalBias = 0.03
    light.shadow.bias = -0.0002
    light.shadow.camera.updateProjectionMatrix()

    scene.add(light)

    const displayed = new Map()
    const templates = new Map()
    const assetPromises = new Map()

    const loader = new GLTFLoader()
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const point = new THREE.Vector3()

    const selection = new THREE.BoxHelper(
      new THREE.Object3D(),
      '#4384d5',
    )

    selection.visible = false
    scene.add(selection)

    let drag = null
    let selectPiece
    let updatePiece
    let activeId = null
    let lastView = ''
    let lastReset = -1

    function render() {
      if (disposed) return

      const model = displayed.get(activeId)

      selection.visible = Boolean(model)

      if (model) {
        selection.setFromObject(model)
      }

      updateWallVisibility()
      renderer.render(scene, camera)
    }

    function resize() {
      const { clientWidth, clientHeight } = container

      if (!clientWidth || !clientHeight) return

      camera.aspect = clientWidth / clientHeight
      camera.updateProjectionMatrix()

      renderer.setSize(
        clientWidth,
        clientHeight,
        false,
      )

      render()
    }

    function loadDetailedModel(name, group) {
      const asset = importedModels[name]

      if (!asset) return

      if (!assetPromises.has(name)) {
        const promise = loader
          .loadAsync(asset.file)
          .then((gltf) => {
            if (disposed) {
              disposeMeshes(gltf.scene, true)
              return null
            }

            templates.set(name, gltf.scene)

            setAssetStatus((current) => ({
              ...current,
              [name]: 'ready',
            }))

            return gltf.scene
          })
          .catch(() => {
            if (!disposed) {
              setAssetStatus((current) => ({
                ...current,
                [name]: 'failed',
              }))
            }

            return null
          })

        assetPromises.set(name, promise)

        queueMicrotask(() => {
          if (!disposed) {
            setAssetStatus((current) => ({
              ...current,
              [name]: 'loading',
            }))
          }
        })
      }

      assetPromises.get(name).then((template) => {
        if (
          !template ||
          disposed ||
          displayed.get(group.userData.id) !== group
        ) {
          return
        }

        const detail = prepareImportedModel(
          template,
          name,
        )

        for (const child of [...group.children]) {
          disposeMeshes(child)
          group.remove(child)
        }

        group.add(detail)
        render()
      })
    }

    function setRay(event) {
      const rect = canvas.getBoundingClientRect()

      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((event.clientY - rect.top) / rect.height) * 2,
      )

      raycaster.setFromCamera(pointer, camera)
    }

    function startDrag(event) {
      if (event.button !== 0 || drag) return

      setRay(event)

      const [hit] = raycaster.intersectObjects(
        [
          floor,
          ...walls.filter((wall) => wall.visible),
          ...displayed.values(),
        ],
        true,
      )

      let model = hit?.object

      while (model && model.userData.id == null) {
        model = model.parent
      }

      if (!model) return

      const wall = model.userData.wall

      const normal = wall === 'back' || wall === 'front'
        ? new THREE.Vector3(0, 0, 1)
        : wall === 'left' || wall === 'right'
          ? new THREE.Vector3(1, 0, 0)
          : new THREE.Vector3(0, 1, 0)

      drag = {
        id: model.userData.id,
        pointerId: event.pointerId,
        wall,
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(
          normal,
          hit.point,
        ),
        offset: model.position.clone().sub(hit.point),
      }

      controls.enabled = false

      canvas.setPointerCapture(event.pointerId)
      canvas.style.cursor = 'grabbing'

      selectPiece(drag.id)

      event.preventDefault()
      event.stopImmediatePropagation()
    }

    function moveDrag(event) {
      if (drag?.pointerId !== event.pointerId) return

      setRay(event)

      if (!raycaster.ray.intersectPlane(drag.plane, point)) {
        return
      }

      point.add(drag.offset)

      updatePiece(drag.id, {
        x: point.x,
        y: drag.wall ? point.y : 0,
        z: point.z,
      })
    }

    function endDrag(event) {
      if (drag?.pointerId !== event.pointerId) return

      const { pointerId } = drag
      drag = null

      if (canvas.hasPointerCapture(pointerId)) {
        canvas.releasePointerCapture(pointerId)
      }

      controls.enabled = true
      canvas.style.cursor = 'grab'
    }

    syncScene.current = (
      items,
      selected,
      select,
      update,
      nextView,
      nextReset,
      tint,
    ) => {
      selectPiece = select
      updatePiece = update
      activeId = selected

      walls.forEach((wall) => {
        wall.material.color.set(tint)
      })

      if (nextView !== lastView || nextReset !== lastReset) {
        controls.target.set(
          0,
          nextView === 'top' ? 0 : wallHeight / 3,
          0,
        )

        camera.position.set(
          size * 1.4,
          size * 1.2,
          size * 1.5,
        )

        if (nextView === 'top') {
          camera.position.set(
            0,
            size * 2.1,
            0.001,
          )
        }

        controls.enableRotate = nextView !== 'top'
        controls.update()

        lastView = nextView
        lastReset = nextReset
      }

      for (const [id, model] of displayed) {
        if (items.some((item) => item.id === id)) {
          continue
        }

        scene.remove(model)
        disposeMeshes(model)
        displayed.delete(id)
      }

      for (const item of items) {
        let model = displayed.get(item.id)

        if (!model) {
          model = new THREE.Group()
          model.add(makeModel(item.name))
          model.userData.id = item.id

          displayed.set(item.id, model)
          scene.add(model)

          loadDetailedModel(item.name, model)
        }

        model.userData.wall = item.wall

        model.position.set(
          item.x,
          item.y,
          item.z,
        )

        model.rotation.y = THREE.MathUtils.degToRad(
          item.angle,
        )
      }

      render()
    }

    const observer = new ResizeObserver(resize)
    observer.observe(container)

    controls.addEventListener('change', render)

    canvas.addEventListener('pointerdown', startDrag, true)
    canvas.addEventListener('pointermove', moveDrag)
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    canvas.addEventListener('lostpointercapture', endDrag)

    resize()

    return () => {
      disposed = true
      syncScene.current = null

      observer.disconnect()

      controls.removeEventListener('change', render)

      canvas.removeEventListener('pointerdown', startDrag, true)
      canvas.removeEventListener('pointermove', moveDrag)
      canvas.removeEventListener('pointerup', endDrag)
      canvas.removeEventListener('pointercancel', endDrag)
      canvas.removeEventListener('lostpointercapture', endDrag)

      controls.dispose()
      disposeMeshes(scene)

      floorTexture.dispose()

      templates.forEach((template) => {
        disposeMeshes(template, true)
      })

      selection.geometry.dispose()
      selection.material.dispose()

      environment.dispose()
      renderer.dispose()

      canvas.remove()
    }
  }, [length, width])

  useEffect(() => {
    syncScene.current?.(
      pieces,
      selectedId,
      onSelect,
      onUpdate,
      view,
      resetView,
      wallColor,
    )
  }, [
    length,
    width,
    pieces,
    selectedId,
    onSelect,
    onUpdate,
    view,
    resetView,
    wallColor,
  ])

  const activeAssets = [
    ...new Set(pieces.map((item) => item.name)),
  ].filter((name) => importedModels[name])

  const failed = activeAssets.filter(
    (name) => assetStatus[name] === 'failed',
  )

  const loading = activeAssets.some(
    (name) =>
      assetStatus[name] !== 'ready' &&
      assetStatus[name] !== 'failed',
  )

  return (
    <>
      {error && (
        <p className="designer-message" role="alert">
          {error}
        </p>
      )}

      {loading && (
        <p className="designer-load" role="status">
          Loading detailed furniture…
        </p>
      )}

      {failed.length > 0 && (
        <p className="designer-message" role="alert">
          Could not load {failed.join(', ')}.
          Check the files in public/models.
          A generated model is displayed while the detailed asset
          is unavailable.
        </p>
      )}

      <div
        className="designer-canvas"
        ref={containerRef}
        hidden={Boolean(error)}
      />
    </>
  )
}

// Loads the right person's design first, then shows the designer. The key
// makes React start a fresh designer when a different user logs in.
export default function RoomDesignerPage() {
  const [owner, setOwner] = useState(null)

  useEffect(() => {
    let active = true
    loadDesignOwner().then((result) => {
      if (active) setOwner(result)
    })
    return () => {
      active = false
    }
  }, [])

  if (!owner) {
    return (
      <main className="designer-page">
        <p className="designer-loading">Loading your design…</p>
      </main>
    )
  }

  return (
    <RoomDesigner
      key={owner.userId ?? 'guest'}
      userId={owner.userId}
      initialDesign={owner.design}
    />
  )
}

function RoomDesigner({ userId, initialDesign }) {
  const [savedDesign] = useState(() => validateDesign(initialDesign))

  const [type, setType] = useState(
    savedDesign?.type ?? '',
  )

  const [room, setRoom] = useState(
    savedDesign?.room ?? null,
  )

  const [pieces, setPieces] = useState(
    savedDesign?.pieces ?? [],
  )

  const [selectedId, setSelectedId] = useState(null)
  const [message, setMessage] = useState('')
  const [catalogTab, setCatalogTab] = useState('floor')
  const [search, setSearch] = useState('')
  const [view, setView] = useState('perspective')
  const [resetView, setResetView] = useState(0)
  const [showScanner, setShowScanner] = useState(false)

  // Suggestions: undo history (snapshots before each applied suggestion)
  // and the makeover plan currently being previewed.
  const [history, setHistory] = useState([])
  const [plan, setPlan] = useState(null)

  // Design preferences and AI model results (style, photo, ideas).
  const [insights, setInsights] = useState(
    savedDesign?.insights ?? {},
  )

  const [wallColor, setWallColor] = useState(
    savedDesign?.wallColor ?? '#e5e9ee',
  )

  const nextId = useRef(
    (savedDesign?.pieces ?? []).reduce(
      (highest, item) => Math.max(highest, item.id),
      0,
    ),
  )

  const selected = pieces.find(
    (item) => item.id === selectedId,
  )

  const analysis = useMemo(
    () =>
      room
        ? analyzeRoom(
            { type, room, pieces, wallColor, nextId: 0 },
            suggestionContext,
            insights,
          )
        : null,
    [type, room, pieces, wallColor, insights],
  )

  const catalog = catalogTab === 'floor'
    ? floorCatalog[type]
    : wallCatalog[type]

  const filteredCatalog = (catalog || []).filter(
    (name) => name.toLowerCase().includes(search.toLowerCase()),
  )

  function createRoom(event) {
    event.preventDefault()

    const fields = new FormData(event.currentTarget)

    const nextRoom = {
      length: Number(fields.get('length')),
      width: Number(fields.get('width')),
    }

    const validDimensions = Object.values(nextRoom).every(
      (value) =>
        Number.isFinite(value) &&
        value >= 0.5 &&
        value <= 50,
    )

    if (!validDimensions) {
      setMessage(
        'Enter dimensions between 0.5 and 50 metres.',
      )
      return
    }

    const fitted = pieces.map((item) =>
      fitPlacement(item, nextRoom),
    )

    if (fitted.some((item) => item === null)) {
      setMessage(
        'Some furniture cannot fit at these dimensions. Rotate it, change its wall, or remove it before resizing.',
      )
      return
    }

    setRoom(nextRoom)
    setPieces(fitted)
    setMessage('')
  }

  function addItem(name, wall = null) {
    const placement = {
      id: ++nextId.current,
      name,
      x: 0,
      y: defaultBaseHeight[name] ?? 1.4,
      z: 0,
      angle: 0,
      wall,
    }

    const item = fitPlacement(placement, room)
      ?? (
        wall
          ? fitPlacement(
              { ...placement, wall: 'left' },
              room,
            )
          : null
      )

    if (!item) {
      setMessage(`${name} is too large for this room.`)
      return
    }

    setPieces((current) => [...current, item])
    setSelectedId(item.id)
    setMessage('')
  }

  function updateItem(id, changes) {
    setPieces((current) =>
      current.map((item) =>
        item.id === id
          ? fitPlacement(
              { ...item, ...changes },
              room,
            ) ?? item
          : item,
      ),
    )
  }

  function editSelected(changes) {
    if (!selected) return

    const fitted = fitPlacement(
      { ...selected, ...changes },
      room,
    )

    if (!fitted) {
      setMessage(
        `${selected.name} does not fit in that orientation.`,
      )
      return
    }

    updateItem(selected.id, changes)
    setMessage('')
  }

  function duplicateSelected() {
    if (!selected) return

    const copy = fitPlacement(
      {
        ...selected,
        id: ++nextId.current,
        x: selected.x + 0.3,
        z: selected.z + 0.3,
      },
      room,
    )

    if (!copy) return

    setPieces((current) => [...current, copy])
    setSelectedId(copy.id)
    setMessage('')
  }

  // Load a room produced by the photo scanner into the editor.
  function applyScan(scan) {
    const nextRoom = {
      length: scan.room.length,
      width: scan.room.width,
    }

    const scanned = []
    let skipped = 0

    for (const item of scan.items) {
      const fitted = fitPlacement(
        {
          id: scanned.length + 1,
          name: item.name,
          wall: item.wall,
          x: item.x,
          y: item.wall ? item.y : 0,
          z: item.z,
          angle: item.angle,
        },
        nextRoom,
      )

      if (fitted) {
        scanned.push(fitted)
      } else {
        skipped += 1
      }
    }

    nextId.current = scanned.length
    setHistory([])
    setPlan(null)

    setType(scan.roomType)
    setRoom(nextRoom)
    setPieces(scanned)
    setWallColor(scan.wallColor)
    setSelectedId(null)
    setSearch('')
    setCatalogTab('floor')
    setView('perspective')
    setShowScanner(false)

    setMessage(
      `Room created from your photos with ${scanned.length} items` +
      (skipped ? ` (${skipped} did not fit and were left out)` : '') +
      '. Check the dimensions and drag items to fine-tune.',
    )
  }

  function resetRoom() {
    setInsights({})
    setHistory([])
    setPlan(null)
    setShowScanner(false)
    setType('')
    setRoom(null)
    setPieces([])
    setSelectedId(null)
    setMessage('')
    setSearch('')
    setCatalogTab('floor')
    setView('perspective')
  }

  function currentDesign() {
    return { type, room, pieces, wallColor, nextId: nextId.current }
  }

  function rememberForUndo() {
    setHistory((current) => [
      ...current.slice(-19),
      { pieces, wallColor },
    ])
  }

  function loadDesign(design) {
    nextId.current = design.nextId
    setPieces(design.pieces)
    setWallColor(design.wallColor)
  }

  function applySuggestion(suggestion) {
    const result = applyAction(
      currentDesign(),
      suggestion.action,
      suggestionContext,
    )

    if (!result) {
      setMessage(
        'That suggestion no longer fits the room. Try another one.',
      )
      return
    }

    rememberForUndo()
    loadDesign(result)
    setPlan(null)

    if (suggestion.action.kind === 'add' || suggestion.action.kind === 'replace') {
      setSelectedId(result.nextId)
    } else if (suggestion.action.kind === 'move') {
      setSelectedId(suggestion.action.id)
    }

    setMessage(`Applied suggestion: ${suggestion.title}.`)
  }

  function previewMakeover() {
    const result = planMakeover(
      currentDesign(),
      suggestionContext,
      insights,
    )

    if (result.steps.length === 0) {
      setMessage('We could not find any changes to apply automatically.')
      return
    }

    rememberForUndo()
    loadDesign(result.state)
    setSelectedId(null)
    setPlan(result)
    setMessage('')
  }

  function undoSuggestion() {
    const last = history[history.length - 1]
    if (!last) return

    setPieces(last.pieces)
    setWallColor(last.wallColor)
    setHistory((current) => current.slice(0, -1))
    setSelectedId(null)
    setPlan(null)
    setMessage('Change undone.')
  }

  function paintWalls(color) {
    rememberForUndo()
    setWallColor(color)
  }

  async function saveDesign() {
    if (!room) return

    const design = {
      version: 1,
      type,
      room,
      pieces,
      wallColor,
      insights,
    }

    if (userId) {
      try {
        const response = await fetch(`${apiUrl}/api/design`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ design }),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || 'Saving failed.')

        setMessage('Design saved to your account.')
      } catch (error) {
        setMessage(`The design could not be saved: ${error.message}`)
      }
      return
    }

    try {
      localStorage.setItem(guestStorageKey, JSON.stringify(design))
      setMessage(
        'Design saved in this browser. Log in to keep it in your account.',
      )
    } catch {
      setMessage(
        'The design could not be saved. Browser storage may be full or unavailable.',
      )
    }
  }

  async function clearSavedDesign() {
    try {
      if (userId) {
        const response = await fetch(`${apiUrl}/api/design`, {
          method: 'DELETE',
          credentials: 'include',
        })
        if (!response.ok) throw new Error()
      } else {
        localStorage.removeItem(guestStorageKey)
      }
      resetRoom()
    } catch {
      setMessage(
        'The saved design could not be cleared.',
      )
    }
  }

  return (
    <main className="designer-page">
      <header className="designer-header">
        <div>
          <a className="designer-back" href="#/">
            ← Back to home
          </a>

          <h1>Design your room</h1>

          <p>
            Bring your space together, one piece at a time.
          </p>
        </div>

        {room && (
          <div className="designer-room-info">
            <strong>{type}</strong>
            <span>
              {room.length} × {room.width} m ·{' '}
              {(room.length * room.width).toFixed(1)} m²
            </span>
          </div>
        )}
      </header>

      {!type && showScanner ? (
        <RoomScan
          roomTypes={Object.keys(floorCatalog)}
          catalogs={{ floorCatalog, wallCatalog, models }}
          onUseScan={applyScan}
          onCancel={() => setShowScanner(false)}
        />
      ) : !type ? (
        <section
          className="designer-setup"
          aria-labelledby="room-type-heading"
        >
          <h2 id="room-type-heading">
            What room are you designing?
          </h2>

          <div className="designer-room-types">
            {Object.keys(floorCatalog).map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setType(name)}
              >
                <strong>{name}</strong>
                <span>{roomDescriptions[name]}</span>
                <span aria-hidden="true">↗</span>
              </button>
            ))}
          </div>

          <div className="room-scan-entry">
            <p>
              Have photos of your room? Let our AI build the
              3D room for you.
            </p>

            <button
              type="button"
              className="designer-primary"
              onClick={() => setShowScanner(true)}
            >
              Scan my room from photos
            </button>
          </div>
        </section>
      ) : (
        <>
          <form
            className="designer-dimensions"
            onSubmit={createRoom}
          >
            <div className="designer-current-type">
              <strong>{type}</strong>

              <button
                className="designer-text-button"
                type="button"
                onClick={resetRoom}
              >
                Start a different room
              </button>
            </div>

            <label>
              Length (m)
              <input
                name="length"
                type="number"
                min="0.5"
                max="50"
                step="any"
                defaultValue={room?.length ?? 4}
                required
              />
            </label>

            <label>
              Width (m)
              <input
                name="width"
                type="number"
                min="0.5"
                max="50"
                step="any"
                defaultValue={room?.width ?? 3}
                required
              />
            </label>

            <button
              type="submit"
              className="designer-primary"
            >
              {room ? 'Update dimensions' : 'Create room'}
            </button>

            {room && (
              <>
                <button
                  type="button"
                  onClick={saveDesign}
                >
                  Save design
                </button>

                <button
                  type="button"
                  className="designer-danger"
                  onClick={clearSavedDesign}
                >
                  Clear saved design
                </button>
              </>
            )}
          </form>

          {message && (
            <p
              className="designer-message"
              role="status"
            >
              {message}
            </p>
          )}

          {room && (
            <div className="designer-workspace">
              <aside
                className="designer-panel designer-library"
                aria-label="Furniture library"
              >
                <div className="designer-panel-heading">
                  <h2>Furniture library</h2>
                </div>

                <label className="designer-search">
                  <span className="designer-sr-only">
                    Search furniture
                  </span>

                  <input
                    type="search"
                    placeholder="Search furniture…"
                    value={search}
                    onChange={(event) =>
                      setSearch(event.target.value)
                    }
                  />
                </label>

                <div
                  className="designer-tabs"
                  role="group"
                  aria-label="Placement type"
                >
                  <button
                    type="button"
                    aria-pressed={catalogTab === 'floor'}
                    onClick={() => setCatalogTab('floor')}
                  >
                    Floor
                  </button>

                  <button
                    type="button"
                    aria-pressed={catalogTab === 'wall'}
                    onClick={() => setCatalogTab('wall')}
                  >
                    Wall
                  </button>
                </div>

                <div className="designer-catalog">
                  {filteredCatalog.map((name) => {
                    const [w, d, h, color] = models[name]

                    return (
                      <button
                        className="designer-product"
                        key={name}
                        type="button"
                        onClick={() =>
                          addItem(
                            name,
                            catalogTab === 'wall' ? 'back' : null,
                          )
                        }
                      >
                        <span
                          className="designer-product-image"
                          style={{
                            '--furniture-color': color,
                          }}
                        >
                          <span
                            className="designer-product-swatch"
                            aria-hidden="true"
                          />
                        </span>

                        <span className="designer-product-label">
                          <strong>{name}</strong>
                          <small>
                            {w} × {d} × {h} m
                          </small>
                        </span>

                        <span
                          className="designer-product-add"
                          aria-hidden="true"
                        >
                          +
                        </span>
                      </button>
                    )
                  })}

                  {filteredCatalog.length === 0 && (
                    <p className="designer-muted">
                      No matching furniture in this category.
                    </p>
                  )}
                </div>
              </aside>

              <section
                className="designer-preview"
                aria-label="Room preview"
              >
                <div className="designer-toolbar">
                  <div
                    role="group"
                    aria-label="Camera view"
                  >
                    <button
                      type="button"
                      aria-pressed={view === 'perspective'}
                      onClick={() => setView('perspective')}
                    >
                      3D view
                    </button>

                    <button
                      type="button"
                      aria-pressed={view === 'top'}
                      onClick={() => setView('top')}
                    >
                      Top view
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setResetView((current) => current + 1)
                    }
                  >
                    Reset camera
                  </button>
                </div>

                <RoomCanvas
                  key={`${room.length}x${room.width}`}
                  room={room}
                  pieces={pieces}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  onUpdate={updateItem}
                  view={view}
                  resetView={resetView}
                  wallColor={wallColor}
                />

                <p className="designer-canvas-help">
                  Drag an item to move it. In 3D view, drag
                  empty space to orbit. Scroll or pinch to zoom.
                </p>
              </section>

              <aside
                className="designer-panel designer-inspector"
                aria-label="Room and furniture settings"
              >
                <h2>Room finishes</h2>

                <label className="designer-color-label">
                  Wall colour
                  <input
                    type="color"
                    value={wallColor}
                    onChange={(event) =>
                      setWallColor(event.target.value)
                    }
                  />
                </label>

                <section className="designer-inspector-section">
                  <h2>Selected furniture</h2>

                  {selected ? (
                    <>
                      <h3>{selected.name}</h3>

                      <p className="designer-muted">
                        {models[selected.name]
                          .slice(0, 3)
                          .join(' × ')} m
                      </p>

                      {selected.wall ? (
                        <>
                          <label>
                            Mounted wall
                            <select
                              value={selected.wall}
                              onChange={(event) =>
                                editSelected({
                                  wall: event.target.value,
                                  x: 0,
                                  z: 0,
                                })
                              }
                            >
                              {wallSides.map((side) => (
                                <option key={side} value={side}>
                                  {wallLabels[side]}
                                </option>
                              ))}
                            </select>
                          </label>

                          {!floorStandingWallItems.has(selected.name) && (
                          <label>
                            Base height ·{' '}
                            {selected.y.toFixed(2)} m

                            <input
                              type="range"
                              min="0.1"
                              max={
                                wallHeight -
                                models[selected.name][2]
                              }
                              step="0.01"
                              value={selected.y}
                              onChange={(event) =>
                                editSelected({
                                  y: event.target.valueAsNumber,
                                })
                              }
                            />
                          </label>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="designer-muted">
                            Rotation · {selected.angle}°
                          </p>

                          <div className="designer-actions">
                            <button
                              type="button"
                              onClick={() =>
                                editSelected({
                                  angle:
                                    (selected.angle + 345) % 360,
                                })
                              }
                            >
                              ↶ 15°
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                editSelected({
                                  angle:
                                    (selected.angle + 15) % 360,
                                })
                              }
                            >
                              ↷ 15°
                            </button>
                          </div>
                        </>
                      )}

                      <div className="designer-actions">
                        <button
                          type="button"
                          onClick={duplicateSelected}
                        >
                          Duplicate
                        </button>

                        <button
                          className="designer-danger"
                          type="button"
                          onClick={() => {
                            setPieces((current) =>
                              current.filter(
                                (item) =>
                                  item.id !== selectedId,
                              ),
                            )

                            setSelectedId(null)
                            setMessage('')
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="designer-muted">
                      Select furniture in the preview to edit it.
                    </p>
                  )}
                </section>

                <section className="designer-inspector-section">
                  <h2>
                    In this room ({pieces.length})
                  </h2>

                  <div className="designer-room-list">
                    {pieces.map((item, index) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={item.id === selectedId}
                        onClick={() => setSelectedId(item.id)}
                      >
                        {index + 1}. {item.name}
                      </button>
                    ))}

                    {pieces.length === 0 && (
                      <p className="designer-muted">
                        Choose furniture from the library
                        to get started.
                      </p>
                    )}
                  </div>
                </section>
              </aside>
            </div>
          )}

          {room && analysis && (
            <SuggestionsPanel
              analysis={analysis}
              plan={plan}
              insights={insights}
              onInsightsChange={setInsights}
              canUndo={history.length > 0}
              wallColor={wallColor}
              onApply={applySuggestion}
              onPreview={previewMakeover}
              onKeepPlan={() => {
                setPlan(null)
                setMessage('Makeover kept. Save the design to keep it for later.')
              }}
              onUndo={undoSuggestion}
              onShow={setSelectedId}
              onPaint={paintWalls}
            />
          )}

          {room && (
            <details className="designer-credits">
              <summary>
                Furniture model credits
              </summary>

              <p>
                Sofa, original asset by Fran Calvente (CC0),
                improvements by Eric Chadwick for Darmstadt
                Graphics Group GmbH (CC BY 4.0). Armchair by
                Eric Chadwick for Wayfair, LLC (CC0). Models
                are scaled to fit the displayed planning
                dimensions.
              </p>

              <p>
                <a
                  href="https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/SheenWoodLeatherSofa/README.md"
                  target="_blank"
                  rel="noreferrer"
                >
                  Sofa source
                </a>
                {' · '}
                <a
                  href="https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/SheenChair/README.md"
                  target="_blank"
                  rel="noreferrer"
                >
                  Armchair source
                </a>
                {' · '}
                <a
                  href="https://creativecommons.org/licenses/by/4.0/"
                  target="_blank"
                  rel="noreferrer"
                >
                  CC BY 4.0
                </a>
              </p>
            </details>
          )}
        </>
      )}
    </main>
  )
}