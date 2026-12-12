import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

import { buildDepthMesh, cameraFov } from './depthMesh.js'
import {
  loadDepthEstimator,
  onModelProgress,
  photoToCanvas,
} from './localModels.js'

// Turns one room photo into a 3D relief you can orbit around, using the
// Depth Anything V2 model running in the browser (see localModels.js).

const inputSide = 518

export default function DepthPreview({ file, onClose }) {
  const containerRef = useRef(null)
  const [status, setStatus] = useState('Loading the depth model…')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    let cleanup = () => {}

    async function run() {
      try {
        const stopProgress = onModelProgress((value) => {
          if (!cancelled) setProgress(value)
        })

        const estimator = await loadDepthEstimator()

        if (cancelled) return

        setStatus('Estimating depth from your photo (the first time also downloads the model)…')

        const photo = await photoToCanvas(file, 1600)
        const small = await photoToCanvas(file, inputSide)
        const { depth } = await estimator(
          small.toDataURL('image/jpeg', 0.9),
        ).finally(stopProgress)

        if (cancelled) return

        cleanup = showScene(photo, depth)
        setStatus('')
      } catch (depthError) {
        console.error(depthError)
        if (!cancelled) {
          setError(
            `The 3D photo view could not be created: ${depthError.message}`,
          )
        }
      }
    }

    function showScene(photo, depth) {
      const container = containerRef.current
      const renderer = new THREE.WebGLRenderer({ antialias: true })

      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      container.appendChild(renderer.domElement)

      const scene = new THREE.Scene()
      scene.background = new THREE.Color('#10151d')

      const camera = new THREE.PerspectiveCamera(cameraFov, 1, 0.05, 100)
      camera.position.set(0, 0, 0.6)

      const texture = new THREE.CanvasTexture(photo)
      texture.colorSpace = THREE.SRGBColorSpace

      const mesh = buildDepthMesh(depth, texture, photo.width / photo.height)
      scene.add(mesh)

      const controls = new OrbitControls(camera, renderer.domElement)
      controls.target.set(0, 0, -2.5)
      controls.enableDamping = true
      controls.minAzimuthAngle = -Math.PI / 3
      controls.maxAzimuthAngle = Math.PI / 3
      controls.minPolarAngle = Math.PI / 5
      controls.maxPolarAngle = Math.PI - Math.PI / 5
      controls.update()

      function resize() {
        const { clientWidth, clientHeight } = container
        renderer.setSize(clientWidth, clientHeight)
        camera.aspect = clientWidth / clientHeight
        camera.updateProjectionMatrix()
      }

      const observer = new ResizeObserver(resize)
      observer.observe(container)
      resize()

      renderer.setAnimationLoop(() => {
        controls.update()
        renderer.render(scene, camera)
      })

      return () => {
        renderer.setAnimationLoop(null)
        observer.disconnect()
        controls.dispose()
        mesh.geometry.dispose()
        mesh.material.dispose()
        texture.dispose()
        renderer.dispose()
        renderer.domElement.remove()
      }
    }

    run()

    return () => {
      cancelled = true
      cleanup()
    }
  }, [file])

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="depth-preview"
      role="dialog"
      aria-modal="true"
      aria-label="Photo in 3D"
    >
      <div className="depth-preview-bar">
        <strong>Your photo in 3D</strong>
        <span>Drag to look around · scroll to move closer</span>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="depth-preview-canvas" ref={containerRef}>
        {(status || error) && (
          <p className="depth-preview-status" role="status">
            {error || status}
            {progress !== null && !error && ` ${progress}%`}
          </p>
        )}
      </div>
    </div>
  )
}
