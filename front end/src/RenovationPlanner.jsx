import { useState } from 'react'
import { ArrowRight, ClipboardList, Hammer, Ruler, UsersRound, Image } from 'lucide-react'
import './RenovationPlanner.css'

const roomTypes = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Office', 'Other']

export default function RenovationPlanner() {
  const [room, setRoom] = useState('')
  const [length, setLength] = useState('')
  const [width, setWidth] = useState('')
  const [condition, setCondition] = useState('')
  const [style, setStyle] = useState('')
  const [budget, setBudget] = useState('')
  const [description, setDescription] = useState('')
  const [plan, setPlan] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [concepts, setConcepts] = useState([])
  const [imageLoading, setImageLoading] = useState(false)

  async function generatePlan(event) {
    event.preventDefault()
    if (loading || imageLoading) return
    setLoading(true)
    setError('')
    setPlan(null)
    setConcepts([])
    try {
      const response = await fetch('http://localhost:5000/api/renovation-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room, length: Number(length), width: Number(width), description: description.trim(), condition: condition.trim(), style, budget }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not generate a renovation plan.')
      setPlan(data)
    } catch (failure) {
      setError(failure instanceof TypeError
        ? 'Could not connect to the backend. Check that it is running.'
        : failure.message || 'Could not generate a renovation plan.')
    } finally {
      setLoading(false)
    }
  }

  async function generateImages() {
    if (imageLoading || !plan || plan.source !== 'ai') return
    const prompts = (plan.conceptPrompts || []).slice(0, 2)
    if (!prompts.length) return
    setImageLoading(true)
    try {
      for (let i = 0; i < prompts.length; i += 1) {
        if (concepts[i]?.image) continue
        setConcepts(previous => {
          const next = [...previous]
          next[i] = { loading: true }
          return next
        })
        try {
          const response = await fetch('http://localhost:5000/api/renovation-concept', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: `${plan.room}. ${prompts[i]}` }),
          })
          const data = await response.json()
          if (!response.ok || !data.image) throw new Error(data.error || 'Could not generate the image.')
          setConcepts(previous => {
            const next = [...previous]
            next[i] = { image: data.image }
            return next
          })
        } catch (failure) {
          setConcepts(previous => {
            const next = [...previous]
            next[i] = { error: failure instanceof TypeError ? 'Could not connect to the backend.' : failure.message || 'Could not generate the image.' }
            return next
          })
        }
      }
    } finally {
      setImageLoading(false)
    }
  }

  return (
    <main className="renovation-page">
      <header className="renovation-heading">
        <a href="#/" className="renovation-back">← Back to home</a>
        <h1>Plan a renovation</h1>
        <p>Describe your room, what needs fixing and what you would like to change.</p>
      </header>
      <div className="renovation-layout">
        <section className="renovation-card" aria-labelledby="renovation-details">
          <h2 id="renovation-details">Project details</h2>
          <form className="renovation-form" onSubmit={generatePlan}>
            <label>Room type
              <select required value={room} onChange={(event) => setRoom(event.target.value)}>
                <option value="">Choose a room</option>
                {roomTypes.map((type) => <option key={type}>{type}</option>)}
              </select>
            </label>
            <div className="renovation-dimensions">
              <label>Length (m)
                <input required type="number" min="0.01" step="any" placeholder="4" value={length} onChange={(event) => setLength(event.target.value)} />
              </label>
              <label>Width (m)
                <input required type="number" min="0.01" step="any" placeholder="3" value={width} onChange={(event) => setWidth(event.target.value)} />
              </label>
            </div>
            {Number(length) > 0 && Number(width) > 0 && <p className="renovation-area"><Ruler size={17} /> Floor area: {(Number(length) * Number(width)).toLocaleString(undefined, { maximumFractionDigits: 2 })} m²</p>}
            <label>Current room condition (optional)
              <textarea rows={3} maxLength={1000} placeholder="Describe existing problems, worn surfaces or other conditions." value={condition} onChange={(event) => setCondition(event.target.value)} />
            </label>
            <label>Desired renovation changes
              <textarea required rows={5} maxLength={2000} placeholder="Describe the problems in your room and what you want to change. For example, repaint the walls, repair cracks and replace the ceiling light." value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <label>Preferred style (optional)
              <select value={style} onChange={(event) => setStyle(event.target.value)}>
                <option value="">No preference</option>
                {['Modern', 'Minimalist', 'Contemporary', 'Classic', 'Industrial', 'Scandinavian'].map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Budget (EGP, optional)
              <input type="number" min="0" step="any" placeholder="20000" value={budget} onChange={(event) => setBudget(event.target.value)} />
            </label>
            <button className="renovation-submit" type="submit" disabled={loading || imageLoading}>
              {loading ? 'Generating your plan…' : 'Generate renovation plan'}
              {!loading && <ArrowRight size={19} aria-hidden="true" />}
            </button>
            {error && <p className="renovation-error" role="alert">{error}</p>}
          </form>
        </section>
        <section className="renovation-card renovation-output" aria-labelledby="renovation-output" aria-busy={loading}>
          <h2 id="renovation-output">Your renovation plan</h2>
          {!plan ? (
            <div className="renovation-empty" role="status">
              <ClipboardList size={40} strokeWidth={1.4} aria-hidden="true" />
              <h3>{loading ? 'Preparing your plan' : 'Your plan will appear here'}</h3>
              <p>{loading ? 'Please wait.' : 'Enter your project details to see recommended steps, materials and professionals.'}</p>
            </div>
          ) : (
            <div className="renovation-plan" aria-live="polite">
              <p className="renovation-room-name">{plan.room}</p>
              <p className={plan.source === 'ai' ? 'renovation-ai-status' : 'renovation-fallback'} role="status">
                {plan.source === 'ai' ? `AI-generated · ${plan.model}` : 'Rule-based backup plan — ' + (plan.fallbackReason || 'AI not connected yet.')}
              </p>
              <ul className="renovation-tags">{plan.categories.map((category) => <li key={category}>{category}</li>)}</ul>
              {plan.recommendations?.length > 0 && <>
                <h3>Personalized recommendations</h3>
                <div className="renovation-recommendations">
                  {plan.recommendations.map((item, i) => <article key={i}>
                    <span className="renovation-priority">{item.priority} priority</span>
                    <strong>{item.title}</strong>
                    <p>{item.reason}</p>
                  </article>)}
                </div>
              </>}
              <h3><ClipboardList size={19} /> Renovation steps</h3>
              <ol className="renovation-step-list">{plan.steps.map((step) => <li key={step.id}>{step.title}</li>)}</ol>
              <h3><Hammer size={19} /> Required materials</h3>
              {plan.materials.length ? <ul>{plan.materials.map((item) => <li key={item}>{item}</li>)}</ul> : <p>No materials identified yet.</p>}
              <h3><UsersRound size={19} /> Recommended professionals</h3>
              {plan.professionals.length ? <ul>{plan.professionals.map((item) => <li key={item}>{item}</li>)}</ul> : <p>Confirm the project requirements with a suitable professional.</p>}
              {plan.alternatives?.length > 0 && <>
                <h3>Alternative solutions</h3>
                <ul>{plan.alternatives.map(item => <li key={item}>{item}</li>)}</ul>
              </>}
              {plan.source === 'ai' && (
                <section className="renovation-concepts" aria-labelledby="renovation-concept-title">
                  <h3 id="renovation-concept-title"><Image size={19} /> Renovation concept images</h3>
                  <p>Visual examples of the proposed finished room, not exact reconstructions.</p>
                  {plan.conceptPrompts?.length ? (
                    <>
                      <div className="renovation-concept-grid">
                        {plan.conceptPrompts.slice(0, 2).map((_, index) => {
                          const concept = concepts[index]
                          return (
                            <figure className="renovation-concept" key={index}>
                              {concept?.image ? <img src={concept.image} alt={`Generated renovation concept ${index + 1} for the ${plan.room}`} /> :
                                <div className="renovation-concept-placeholder" role="status">
                                  <Image size={28} aria-hidden="true" />
                                  <span>{concept?.loading ? 'Generating image…' : concept?.error || 'Not generated yet'}</span>
                                </div>}
                              <figcaption>Concept {index + 1}{concept?.image && <small>AI-generated · FLUX.2 Klein 4B</small>}</figcaption>
                            </figure>
                          )
                        })}
                      </div>
                      {!plan.conceptPrompts.slice(0, 2).every((_, i) => concepts[i]?.image) && (
                        <button type="button" className="renovation-submit renovation-image-button" onClick={generateImages} disabled={imageLoading || loading}>
                          {imageLoading ? 'Generating renovation concepts…' : concepts.some(item => item?.error) ? 'Retry missing images' : 'Generate concept images'}
                        </button>
                      )}
                    </>
                  ) : <p>No visual concepts were included in this plan. Generate a new plan to try again.</p>}
                </section>
              )}
              <p className="renovation-note">Planning guidance only. Have qualified professionals assess structural, plumbing and electrical work.</p>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
