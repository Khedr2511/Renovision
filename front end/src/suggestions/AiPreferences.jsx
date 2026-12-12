import { useState } from 'react'
import { styles } from './aiKnowledge.js'
import { analyzePhoto, matchIdeas, modelInfo } from './aiModels.js'

// "Design preferences": the user picks or detects a style and describes
// what they want. The two Hugging Face models in aiModels.js turn that
// into insights the suggestion engine uses.

const percent = (value) => `${Math.round(value * 100)}%`

export default function AiPreferences({ insights, onChange }) {
  const [busy, setBusy] = useState('')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(insights.request ?? '')

  async function run(label, task) {
    setBusy(label)
    setProgress(null)
    setError('')
    try {
      await task()
    } catch (problem) {
      console.error(problem)
      setError(
        'The AI model could not run. Check your internet connection for the first download and try again.',
      )
    } finally {
      setBusy('')
      setProgress(null)
    }
  }

  function detectFromPhoto(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    run('Looking at your photo…', async () => {
      const result = await analyzePhoto(file, setProgress)
      onChange({
        ...insights,
        style: result.style,
        styleSource: 'photo',
        photo: {
          styles: result.styles.slice(0, 3),
          lighting: result.lighting,
          clutter: result.clutter,
        },
        lighting: result.lighting,
        clutter: result.clutter,
      })
    })
  }

  function findIdeas(event) {
    event.preventDefault()
    const text = request.trim()
    if (!text) return

    run('Reading your request…', async () => {
      const ranked = await matchIdeas(text, setProgress)
      onChange({ ...insights, request: text, ideas: ranked.slice(0, 5) })
    })
  }

  return (
    <div className="ai-preferences">
      <div className="ai-preferences-head">
        <h3>Your design preferences</h3>
        <p>
          Tell the assistant what you like. Two open-source AI models from
          Hugging Face run in your browser: {modelInfo.vision.name} reads
          your room photo and {modelInfo.text.name} understands your words.
          The first use downloads them once ({modelInfo.vision.size} and{' '}
          {modelInfo.text.size}).
        </p>
      </div>

      <div className="ai-preferences-grid">
        <div className="ai-card">
          <h4>1. Style</h4>

          <label>
            Target style
            <select
              value={insights.style ?? ''}
              onChange={(event) =>
                onChange({
                  ...insights,
                  style: event.target.value || undefined,
                  styleSource: event.target.value ? 'choice' : undefined,
                })
              }
            >
              <option value="">No preference</option>
              {Object.keys(styles).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>

          <label className="ai-file">
            <span>Detect it from a photo of your room</span>
            <input
              type="file"
              accept="image/*"
              onChange={detectFromPhoto}
              disabled={Boolean(busy)}
            />
          </label>

          {insights.photo && (
            <div className="ai-result">
              <p>
                <strong>Image model result</strong> ({modelInfo.vision.name})
              </p>
              <ul>
                {insights.photo.styles.map((item) => (
                  <li key={item.name}>
                    <span>{item.name}</span>
                    <span className="ai-meter">
                      <span style={{ width: percent(item.score) }} />
                    </span>
                    <span>{percent(item.score)}</span>
                  </li>
                ))}
              </ul>
              <p>
                Lighting: {insights.photo.lighting.value} (
                {percent(insights.photo.lighting.confidence)}) · Clutter:{' '}
                {insights.photo.clutter.value} (
                {percent(insights.photo.clutter.confidence)})
              </p>
            </div>
          )}
        </div>

        <form className="ai-card" onSubmit={findIdeas}>
          <h4>2. What do you want from this room?</h4>

          <label>
            Describe it in your own words
            <textarea
              rows="3"
              value={request}
              maxLength={300}
              placeholder="e.g. I work from home and need a quiet place to focus, and I love plants"
              onChange={(event) => setRequest(event.target.value)}
            />
          </label>

          <button
            type="submit"
            disabled={Boolean(busy) || !request.trim()}
          >
            Find ideas
          </button>

          {insights.ideas && (
            <div className="ai-result">
              <p>
                <strong>Closest ideas</strong> ({modelInfo.text.name})
              </p>
              <ul>
                {insights.ideas.slice(0, 3).map((item) => (
                  <li key={item.id}>
                    <span>{item.id.replaceAll('-', ' ')}</span>
                    <span className="ai-meter">
                      <span style={{ width: percent(Math.max(0, item.similarity)) }} />
                    </span>
                    <span>{percent(Math.max(0, item.similarity))}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>
      </div>

      {busy && (
        <p className="ai-status" role="status">
          {busy}
          {progress !== null && progress < 100 && ` Downloading model ${progress}%`}
        </p>
      )}

      {error && <p className="ai-error" role="alert">{error}</p>}

      {(insights.style || insights.ideas) && (
        <button
          type="button"
          className="designer-text-button"
          onClick={() => {
            setRequest('')
            onChange({})
          }}
        >
          Clear preferences
        </button>
      )}
    </div>
  )
}
