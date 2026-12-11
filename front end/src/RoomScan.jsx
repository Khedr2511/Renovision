import { lazy, Suspense, useEffect, useRef, useState } from 'react'

import './RoomScan.css'

const DepthPreview = lazy(() => import('./DepthPreview.jsx'))

const apiUrl =
  import.meta.env.VITE_API_URL || 'http://localhost:5000'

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
  onUseScan,
  onCancel,
}) {
  const [photos, setPhotos] = useState([])
  const [roomHint, setRoomHint] = useState('')
  const [knownLength, setKnownLength] = useState('')
  const [status, setStatus] = useState('idle')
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
      setError(
        scanError instanceof TypeError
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
          The AI is measuring the room and finding furniture.
          This usually takes 10 to 40 seconds.
        </p>
      )}

      {error && (
        <p className="designer-message" role="alert">
          {error}
        </p>
      )}

      {scan && (
        <div className="room-scan-result" role="status">
          <div className="room-scan-summary">
            <h3>
              {scan.roomType} · {scan.room.length} ×{' '}
              {scan.room.width} m
            </h3>

            <p>
              <span
                className="room-scan-swatch"
                style={{ background: scan.wallColor }}
                aria-hidden="true"
              />
              Walls {scan.wallColor}
              {scan.floorMaterial && ` · Floor: ${scan.floorMaterial}`}
              {' · '}
              {scan.confidence} confidence
            </p>

            {scan.notes && (
              <p className="designer-muted">{scan.notes}</p>
            )}

            <p>
              <strong>Found {scan.items.length} items:</strong>{' '}
              {scan.items.length > 0
                ? scan.items.map((item) => item.name).join(', ')
                : 'none that match our furniture library'}
            </p>
          </div>

          <div className="room-scan-actions">
            <button
              type="button"
              className="designer-primary"
              onClick={() => onUseScan(scan)}
            >
              Open in 3D designer
            </button>

            <button
              type="button"
              onClick={startScan}
            >
              Scan again
            </button>
          </div>
        </div>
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
