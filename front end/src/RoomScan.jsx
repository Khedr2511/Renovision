import { lazy, Suspense, useEffect, useRef, useState } from 'react'

import './RoomScan.css'
import ScanReview from './ScanReview.jsx'

const DepthPreview = lazy(() => import('./DepthPreview.jsx'))

const apiUrl =
  import.meta.env.VITE_API_URL || 'http://localhost:5000'

// The Python AI service in the ai-service folder (open-source models).
const aiServiceUrl =
  import.meta.env.VITE_AI_SERVICE_URL || 'http://127.0.0.1:8000'

const maxPhotos = 4
const maxPhotoSide = 1568

// Shrink a photo in the browser before upload: faster scans, smaller requests.
async function resizePhoto(file) {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  })

  const scale = Math.min(
    1,
    maxPhotoSide / Math.max(bitmap.width, bitmap.height),
  )

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)

  canvas
    .getContext('2d')
    .drawImage(bitmap, 0, 0, canvas.width, canvas.height)

  bitmap.close()

  return canvas.toDataURL('image/jpeg', 0.85)
}

export default function RoomScan({
  roomTypes,
  catalogs,
  onUseScan,
  onCancel,
}) {
  const [photos, setPhotos] = useState([])
  const [roomHint, setRoomHint] = useState('')
  const [knownLength, setKnownLength] = useState('')
  const [status, setStatus] = useState('idle')
  const [engine, setEngine] = useState('service')
  const [progressText, setProgressText] = useState('')
  const [error, setError] = useState('')
  const [scan, setScan] = useState(null)
  const [depthPhoto, setDepthPhoto] = useState(null)

  // Free the photo preview URLs when the scanner closes.
  const photosRef = useRef(photos)

  useEffect(() => {
    photosRef.current = photos
  }, [photos])

  useEffect(() => () => {
    photosRef.current.forEach((photo) =>
      URL.revokeObjectURL(photo.preview),
    )
  }, [])

  function addPhotos(event) {
    const files = [...event.target.files]
      .filter((file) => file.type.startsWith('image/'))

    event.target.value = ''

    if (files.length === 0) return

    const space = maxPhotos - photos.length

    setError(
      files.length > space
        ? `You can add up to ${maxPhotos} photos.`
        : '',
    )

    setPhotos([
      ...photos,
      ...files.slice(0, space).map((file) => ({
        file,
        preview: URL.createObjectURL(file),
      })),
    ])

    setScan(null)
  }

  function removePhoto(index) {
    URL.revokeObjectURL(photos[index].preview)
    setPhotos(
      photos.filter((_, position) => position !== index),
    )
    setScan(null)
  }

  async function startScan() {
    if (photos.length === 0) return

    setStatus('scanning')
    setError('')
    setScan(null)

    try {
      if (engine === 'service') {
        setProgressText(
          'The AI service is finding furniture and measuring depth. The first scan also downloads the models, which can take a few minutes.',
        )

        // Check the service is running before sending the photos.
        let health
        try {
          health = await fetch(`${aiServiceUrl}/health`).then((res) => res.json())
        } catch {
          throw new Error(
            `Could not reach the Renovision AI service at ${aiServiceUrl}. Start it in a terminal with: cd ai-service && bash run.sh`,
          )
        }

        if (health.loadError) {
          throw new Error(
            `The AI service could not load its models: ${health.loadError}. See its terminal for details.`,
          )
        }

        if (!health.modelsLoaded) {
          setProgressText(
            'The AI service is still downloading or loading its models (first time only, about 1.3 GB). The scan starts as soon as they are ready; you can watch progress in its terminal.',
          )
        }

        const form = new FormData()
        photos.forEach((photo) => form.append('photos', photo.file))
        form.append('catalogs', JSON.stringify(catalogs))
        form.append('roomType', roomHint)
        form.append('knownLength', knownLength)

        let response
        try {
          response = await fetch(`${aiServiceUrl}/scan`, {
            method: 'POST',
            body: form,
          })
        } catch {
          throw new Error(
            'The AI service stopped answering during the scan. Check its terminal window for an error message.',
          )
        }

        const data = await response.json().catch(() => ({}))

        if (!response.ok) {
          throw new Error(
            typeof data.detail === 'string'
              ? data.detail
              : `The AI service failed (error ${response.status}). Check its terminal for details.`,
          )
        }

        setScan(data.scan)
        setStatus('done')
        return
      }

      if (engine === 'local') {
        // Open-source models running in the browser (see localScan.js).
        const { scanRoomLocally } = await import('./localScan.js')

        const result = await scanRoomLocally(
          photos.map((photo) => photo.file),
          {
            catalogs,
            roomHint: roomHint || null,
            knownLength: knownLength ? Number(knownLength) : null,
            onStatus: (text, percent) =>
              setProgressText(
                percent == null ? text : `${text} ${percent}%`,
              ),
          },
        )

        setScan(result)
        setStatus('done')
        return
      }

      setProgressText(
        'The AI is measuring the room and finding furniture. This usually takes 10 to 40 seconds.',
      )

      const encoded = await Promise.all(
        photos.map((photo) => resizePhoto(photo.file)),
      )

      const response = await fetch(`${apiUrl}/api/room-scan`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          photos: encoded,
          roomType: roomHint || undefined,
          knownLength: knownLength
            ? Number(knownLength)
            : undefined,
        }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? 'Please log in to scan your room.'
            : data.error || 'The scan failed. Please try again.',
        )
      }

      setScan(data.scan)
      setStatus('done')
    } catch (scanError) {
      console.error(scanError)
      setError(
        engine === 'service'
          ? scanError.message
          : engine === 'local'
          ? `The on-device scan failed: ${scanError.message}`
          : scanError instanceof TypeError
            ? 'Could not reach the Renovision server. Is the backend running?'
            : scanError.message,
      )
      setStatus('idle')
    }
  }

  const scanning = status === 'scanning'

  return (
    <section
      className="designer-setup room-scan"
      aria-labelledby="room-scan-heading"
    >
      <div className="room-scan-heading">
        <div>
          <h2 id="room-scan-heading">
            Scan your room from photos
          </h2>
          <p>
            Take 1 to {maxPhotos} photos from different corners
            so most walls and furniture are visible. Our AI
            turns them into a 3D room you can edit.
          </p>
        </div>

        <button
          type="button"
          className="designer-text-button"
          onClick={onCancel}
        >
          ← Choose a room type instead
        </button>
      </div>

      <div className="room-scan-photos">
        {photos.map((photo, index) => (
          <figure key={photo.preview}>
            <img
              src={photo.preview}
              alt={`Room photo ${index + 1}`}
            />

            <figcaption>
              <button
                type="button"
                onClick={() => setDepthPhoto(photo.file)}
              >
                View in 3D
              </button>

              <button
                type="button"
                aria-label={`Remove photo ${index + 1}`}
                onClick={() => removePhoto(index)}
                disabled={scanning}
              >
                ✕
              </button>
            </figcaption>
          </figure>
        ))}

        {photos.length < maxPhotos && (
          <label className="room-scan-add">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              multiple
              onChange={addPhotos}
              disabled={scanning}
            />
            <span aria-hidden="true">+</span>
            <strong>
              {photos.length === 0
                ? 'Take or upload photos'
                : 'Add another photo'}
            </strong>
          </label>
        )}
      </div>

      <div className="room-scan-options">
        <label>
          AI engine
          <select
            value={engine}
            onChange={(event) => setEngine(event.target.value)}
            disabled={scanning}
          >
            <option value="service">
              Renovision AI service (open-source, most accurate)
            </option>
            <option value="local">
              In-browser models (quick, less accurate)
            </option>
            <option value="cloud">
              Cloud AI on the server (Claude)
            </option>
          </select>
        </label>

        <label>
          Room type (optional)
          <select
            value={roomHint}
            onChange={(event) => setRoomHint(event.target.value)}
            disabled={scanning}
          >
            <option value="">Let the AI decide</option>
            {roomTypes.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Longest wall, if you measured it (m)
          <input
            type="number"
            min="1"
            max="15"
            step="0.01"
            placeholder="e.g. 4.2"
            value={knownLength}
            onChange={(event) => setKnownLength(event.target.value)}
            disabled={scanning}
          />
        </label>

        <button
          type="button"
          className="designer-primary"
          onClick={startScan}
          disabled={photos.length === 0 || scanning}
        >
          {scanning ? 'Scanning your room…' : 'Scan my room'}
        </button>
      </div>

      {scanning && (
        <p className="designer-muted" role="status">
          {progressText}
        </p>
      )}

      {engine !== 'cloud' && !scanning && !scan && (
        <p className="designer-muted">
          Tip: the room is measured from the first photo. Use the normal 1x
          camera (not 0.5x ultra-wide), hold the phone level at chest height,
          stand in a corner and aim across the room so the floor and the far
          walls are visible. Entering the longest wall above gives the most
          accurate size.
        </p>
      )}

      {error && (
        <p className="designer-message" role="alert">
          {error}
        </p>
      )}

      {scan && (
        <ScanReview
          key={JSON.stringify(scan.room) + scan.items.length}
          scan={scan}
          photos={photos}
          catalogs={catalogs}
          onConfirm={onUseScan}
          onRescan={startScan}
        />
      )}

      {depthPhoto && (
        <Suspense
          fallback={
            <p className="designer-muted">Loading 3D viewer…</p>
          }
        >
          <DepthPreview
            file={depthPhoto}
            onClose={() => setDepthPhoto(null)}
          />
        </Suspense>
      )}
    </section>
  )
}
