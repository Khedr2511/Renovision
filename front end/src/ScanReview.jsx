import { useState } from 'react'

// Review step after a scan: the user sees what the AI found on their photos,
// fixes wrong items, removes false ones, adds missed ones and corrects the
// room size before the 3D room is built.

export default function ScanReview({
  scan,
  photos,
  catalogs,
  onConfirm,
  onRescan,
}) {
  const roomTypes = Object.keys(catalogs.floorCatalog)

  const [roomType, setRoomType] = useState(scan.roomType)
  const [length, setLength] = useState(String(scan.room.length))
  const [width, setWidth] = useState(String(scan.room.width))
  const [wallColor, setWallColor] = useState(scan.wallColor)
  const [items, setItems] = useState(() =>
    // Furniture the detector was unsure about (under 40%) starts unticked:
    // in real photos these are often clothes or bags. Doors, windows and
    // other wall items are kept, since they are usually right even when
    // the score is low.
    scan.items.map((item, index) => ({
      ...item,
      key: index,
      keep: Boolean(item.wall) || (item.source?.score ?? 1) >= 0.4,
    })),
  )
  const [hovered, setHovered] = useState(null)
  const [addName, setAddName] = useState('')

  const floorNames = catalogs.floorCatalog[roomType]
  const wallNames = catalogs.wallCatalog[roomType]

  function allowed(item) {
    return item.wall ? wallNames.includes(item.name) : floorNames.includes(item.name)
  }

  function update(key, changes) {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...changes } : item)),
    )
  }

  function addItem() {
    if (!addName) return
    const isWall = wallNames.includes(addName)

    setItems((current) => [
      ...current,
      {
        key: Math.max(-1, ...current.map((item) => item.key)) + 1,
        name: addName,
        wall: isWall ? 'back' : null,
        x: 0,
        y: addName === 'Door' ? 0 : isWall ? 1.2 : 0,
        z: 0,
        angle: 0,
        keep: true,
        added: true,
      },
    ])
    setAddName('')
  }

  const lengthValue = Number(length)
  const widthValue = Number(width)
  const sizeValid = [lengthValue, widthValue].every(
    (value) => Number.isFinite(value) && value >= 1 && value <= 15,
  )

  const kept = items.filter((item) => item.keep && allowed(item))
  const notAllowed = items.filter((item) => item.keep && !allowed(item))

  function confirm() {
    // Positions are scaled if the user changed the room size.
    const sx = lengthValue / scan.room.length
    const sz = widthValue / scan.room.width

    onConfirm({
      ...scan,
      roomType,
      wallColor,
      room: { length: lengthValue, width: widthValue },
      items: kept.map((item) => ({
        name: item.name,
        wall: item.wall,
        x: item.added ? 0 : item.x * sx,
        y: item.y,
        z: item.added ? 0 : item.z * sz,
        angle: item.angle,
      })),
    })
  }

  // Number the items so the boxes on the photos match the list.
  const numbered = items.map((item, index) => ({ ...item, number: index + 1 }))

  return (
    <div className="scan-review">
      <div className="scan-review-heading">
        <div>
          <h3>Check what the AI found</h3>
          <p className="designer-muted">
            Untick anything that is wrong, change an item&apos;s type, add
            what was missed and correct the room size. Then build your 3D room.
          </p>
          {scan.notes && <p className="designer-muted">{scan.notes}</p>}
        </div>
      </div>

      <div className="scan-review-photos">
        {photos.map((photo, photoIndex) => {
          const boxes = numbered.filter((item) => item.source?.photo === photoIndex && item.source.box)

          if (photoIndex > 0 && boxes.length === 0) return null

          return (
            <figure key={photo.preview} className="scan-review-photo">
              <img src={photo.preview} alt={`Room photo ${photoIndex + 1}`} />

              {boxes.map((item) => {
                const [x0, y0, x1, y1] = item.source.box
                return (
                  <span
                    key={item.key}
                    className={[
                      'scan-review-box',
                      item.keep ? '' : 'is-off',
                      hovered === item.key ? 'is-hovered' : '',
                    ].join(' ')}
                    style={{
                      left: `${x0 * 100}%`,
                      top: `${y0 * 100}%`,
                      width: `${(x1 - x0) * 100}%`,
                      height: `${(y1 - y0) * 100}%`,
                    }}
                    onMouseEnter={() => setHovered(item.key)}
                    onMouseLeave={() => setHovered(null)}
                  >
                    <b>{item.number}. {item.name}</b>
                  </span>
                )
              })}
            </figure>
          )
        })}
      </div>

      <div className="scan-review-room">
        <label>
          Room type
          <select value={roomType} onChange={(event) => setRoomType(event.target.value)}>
            {roomTypes.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>

        <label>
          Length (m)
          <input type="number" min="1" max="15" step="0.05" value={length}
            onChange={(event) => setLength(event.target.value)} />
        </label>

        <label>
          Width (m)
          <input type="number" min="1" max="15" step="0.05" value={width}
            onChange={(event) => setWidth(event.target.value)} />
        </label>

        <label>
          Wall colour
          <input type="color" value={wallColor}
            onChange={(event) => setWallColor(event.target.value)} />
        </label>
      </div>

      <ul className="scan-review-items">
        {numbered.map((item) => (
          <li
            key={item.key}
            className={hovered === item.key ? 'is-hovered' : ''}
            onMouseEnter={() => setHovered(item.key)}
            onMouseLeave={() => setHovered(null)}
          >
            <input
              type="checkbox"
              checked={item.keep}
              aria-label={`Keep item ${item.number}`}
              onChange={(event) => update(item.key, { keep: event.target.checked })}
            />

            <span className="scan-review-number">{item.number}</span>

            <select
              value={allowed(item) ? item.name : ''}
              aria-label={`Type of item ${item.number}`}
              onChange={(event) => update(item.key, { name: event.target.value, keep: true })}
            >
              {!allowed(item) && <option value="">{item.name} (not in {roomType})</option>}
              {(item.wall ? wallNames : floorNames).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>

            <small className="designer-muted">
              {item.wall ? `${item.wall} wall` : 'floor'}
              {item.source?.score != null && ` · ${Math.round(item.source.score * 100)}% sure`}
              {item.source?.rough && ' · position approximate'}
              {!item.wall && (item.source?.score ?? 1) < 0.4 && ' · unsure, tick it if it is right'}
              {item.added && ' · added by you'}
            </small>
          </li>
        ))}
      </ul>

      <div className="scan-review-add">
        <select value={addName} onChange={(event) => setAddName(event.target.value)}
          aria-label="Item to add">
          <option value="">Add a missed item…</option>
          <optgroup label="Floor">
            {floorNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </optgroup>
          <optgroup label="Wall, doors and windows">
            {wallNames.map((name) => <option key={`w-${name}`} value={name}>{name}</option>)}
          </optgroup>
        </select>
        <button type="button" onClick={addItem} disabled={!addName}>Add</button>
      </div>

      {notAllowed.length > 0 && (
        <p className="designer-muted">
          {notAllowed.length} item(s) don&apos;t exist in a {roomType} and will be left out
          unless you change their type.
        </p>
      )}

      <div className="room-scan-actions">
        <button
          type="button"
          className="designer-primary"
          onClick={confirm}
          disabled={!sizeValid}
        >
          Build my 3D room ({kept.length} items)
        </button>
        <button type="button" onClick={onRescan}>Scan again</button>
      </div>

      {!sizeValid && (
        <p className="designer-message" role="alert">
          Enter a length and width between 1 and 15 metres.
        </p>
      )}
    </div>
  )
}
