import * as THREE from 'three'

export const cameraFov = 60
const meshSegments = 220

// Build a textured mesh by pushing every photo pixel back along its camera
// ray by its estimated depth. Triangles that span a big depth jump (the edge
// of a sofa in front of a wall) are left out so objects do not smear together.
export function buildDepthMesh(depthImage, texture, aspect) {
  const { width: dw, height: dh, data, channels } = depthImage

  const cols = Math.min(meshSegments, dw - 1)
  const rows = Math.max(2, Math.round(cols / aspect))

  const tanY = Math.tan(THREE.MathUtils.degToRad(cameraFov / 2))
  const tanX = tanY * aspect

  // Depth Anything gives relative inverse depth (disparity): bright = close.
  // Disparity is proportional to 1 / distance, so we map it back with
  // 1 / distance instead of a straight line. The old linear mapping pushed
  // everything in the middle of the room much too far back. A typical room
  // photo spans about 0.8 m (nearest) to 6 m (far wall).
  const nearest = 0.8
  const farthest = 6

  const positions = new Float32Array((cols + 1) * (rows + 1) * 3)
  const uvs = new Float32Array((cols + 1) * (rows + 1) * 2)
  const distances = new Float32Array((cols + 1) * (rows + 1))

  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      const u = col / cols
      const v = row / rows

      const px = Math.min(dw - 1, Math.round(u * (dw - 1)))
      const py = Math.min(dh - 1, Math.round(v * (dh - 1)))

      const closeness = data[(py * dw + px) * channels] / 255
      const distance =
        1 / (closeness / nearest + (1 - closeness) / farthest)

      const index = row * (cols + 1) + col

      positions[index * 3] = (u * 2 - 1) * tanX * distance
      positions[index * 3 + 1] = (1 - v * 2) * tanY * distance
      positions[index * 3 + 2] = -distance

      uvs[index * 2] = u
      uvs[index * 2 + 1] = 1 - v

      distances[index] = distance
    }
  }

  const indices = []
  const maxJump = 0.12

  function smooth(a, b, c) {
    const low = Math.min(distances[a], distances[b], distances[c])
    const high = Math.max(distances[a], distances[b], distances[c])
    return (high - low) / low < maxJump
  }

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const a = row * (cols + 1) + col
      const b = a + 1
      const c = a + cols + 1
      const d = c + 1

      if (smooth(a, c, b)) indices.push(a, c, b)
      if (smooth(b, c, d)) indices.push(b, c, d)
    }
  }

  const geometry = new THREE.BufferGeometry()

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(indices)

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.DoubleSide,
  })

  return new THREE.Mesh(geometry, material)
}
