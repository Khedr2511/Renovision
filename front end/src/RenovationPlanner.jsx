import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, ClipboardList, Hammer, Ruler, UsersRound, Image } from 'lucide-react'
import './RenovationPlanner.css'

const api = 'http://localhost:5000/api'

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

  const [savedPlans, setSavedPlans] = useState([])
  const [signedIn, setSignedIn] = useState(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [renameId, setRenameId] = useState(null)
  const [renameTitle, setRenameTitle] = useState('')

  const loadSavedPlans = useCallback(async () => {
    try {
      const response = await fetch(api + '/renovation-plans', { credentials: 'include' })
      if (response.status === 401) {
        setSignedIn(false)
        setSavedPlans([])
        return
      }
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not load saved plans.')
      setSignedIn(true)
      setSavedPlans(data.plans)
      setHistoryError('')
    } catch (error) {
      setHistoryError(error.message || 'Could not load saved plans.')
    }
  }, [])

  useEffect(() => { loadSavedPlans() }, [loadSavedPlans])

  async function openSavedPlan(id) {
    if (loading || imageLoading || historyBusy) return
    setHistoryBusy(true)
    setHistoryError('')
    try {
      const response = await fetch(api + '/renovation-plans/' + encodeURIComponent(id), { credentials: 'include' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not open the plan.')
      const input = data.input
      setRoom(input.room)
      setLength(String(input.length))
      setWidth(String(input.width))
      setCondition(input.condition || '')
      setDescription(input.description)
      setStyle(input.style || '')
      setBudget(input.budget == null ? '' : String(input.budget))
      setPlan(data.plan)
      const restored = []
      for (const image of data.images) restored[image.index] = { image: image.image, saved: true }
      setConcepts(restored)
      setError('')
    } catch (error) {
      setHistoryError(error.message || 'Could not open the plan.')
    } finally { setHistoryBusy(false) }
  }

  async function changeSavedPlan(id, method, title) {
    if (loading || imageLoading || historyBusy) return
    setHistoryBusy(true)
    setHistoryError('')
    try {
      const response = await fetch(api + '/renovation-plans/' + encodeURIComponent(id), {
        credentials: 'include', method,
        ...(method === 'PATCH' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) } : {}),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not update the plan.')
      if (method === 'DELETE' && plan?.planId === id) {
        setPlan(null)
        setConcepts([])
      } else if (method === 'PATCH' && plan?.planId === id) {
        setPlan(previous => ({ ...previous, title: data.title }))
      }
      setRenameId(null)
      await loadSavedPlans()
    } catch (error) {
      setHistoryError(error.message || 'Could not update the plan.')
    } finally { setHistoryBusy(false) }
  }


  async function generatePlan(event) {
    event.preventDefault()
    if (loading || imageLoading || historyBusy) return
    setLoading(true)
    setError('')
    setPlan(null)
    setConcepts([])
    try {
      const response = await fetch(api + '/renovation-plan', {
        credentials: 'include',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room, length: Number(length), width: Number(width), description: description.trim(), condition: condition.trim(), style, budget }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not generate a renovation plan.')
      setPlan(data)
      if (data.saved) await loadSavedPlans()
    } catch (failure) {
      setError(failure instanceof TypeError
        ? 'Could not connect to the backend. Check that it is running.'
        : failure.message || 'Could not generate a renovation plan.')
    } finally {
      setLoading(false)
    }
  }

  async function generateImages() {
    if (imageLoading || historyBusy || !plan || plan.source !== 'ai') return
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
          const response = await fetch(api + '/renovation-concept', {
            credentials: 'include',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(plan.planId ? { planId: plan.planId, index: i } : { prompt: `${plan.room}. ${prompts[i]}` }),
          })
          const data = await response.json()
          if (!response.ok || !data.image) throw new Error(data.error || 'Could not generate the image.')
          setConcepts(previous => {
            const next = [...previous]
            next[i] = { image: data.image, saved: data.saved }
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
      if (plan.saved) await loadSavedPlans()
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
      <section className="renovation-card renovation-history" aria-labelledby="renovation-history-heading">
        <div className="renovation-history-head">
          <div>
            <h2 id="renovation-history-heading">My Renovation Plans</h2>
            <p>{signedIn === true ? `${savedPlans.length} saved plan${savedPlans.length === 1 ? '' : 's'}` : signedIn === false ? 'Log in to automatically save your plans and concept images.' : 'Checking your saved plans…'}</p>
          </div>
          {signedIn === false ? <a className="renovation-history-action" href="#/account">Log in</a> :
            <button type="button" className="renovation-history-action" onClick={() => { setHistoryOpen(!historyOpen); if (!historyOpen) loadSavedPlans() }} aria-expanded={historyOpen}>{historyOpen ? 'Hide plans' : 'View saved plans'}</button>}
        </div>
        {historyError && <p className="renovation-error" role="alert">{historyError}</p>}
        {historyOpen && signedIn === true && (
          <div className="renovation-history-list">
            {!savedPlans.length && <p>No saved plans yet. Generate a renovation plan to save it automatically.</p>}
            {savedPlans.map(item => (
              <article key={item.id} className="renovation-history-item">
                <div>
                  {renameId === item.id ? (
                    <form className="renovation-rename" onSubmit={event => { event.preventDefault(); changeSavedPlan(item.id, 'PATCH', renameTitle) }}>
                      <input aria-label="Plan name" maxLength={100} required value={renameTitle} onChange={event => setRenameTitle(event.target.value)} />
                      <button disabled={historyBusy || loading || imageLoading} type="submit">Save name</button>
                      <button type="button" onClick={() => setRenameId(null)}>Cancel</button>
                    </form>
                  ) : <strong>{item.title}</strong>}
                  <small>{item.room} · {item.imageCount} saved image{item.imageCount === 1 ? '' : 's'} · {item.createdAt.slice(0, 10)}</small>
                </div>
                <div className="renovation-history-buttons">
                  <button type="button" disabled={loading || imageLoading || historyBusy} onClick={() => openSavedPlan(item.id)}>Open</button>
                  <button type="button" disabled={loading || imageLoading || historyBusy} onClick={() => { setRenameTitle(item.title); setRenameId(item.id) }}>Rename</button>
                  <button type="button" disabled={loading || imageLoading || historyBusy} onClick={() => { if (window.confirm('Delete this saved plan and its images?')) changeSavedPlan(item.id, 'DELETE') }}>Delete</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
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
            <button className="renovation-submit" type="submit" disabled={loading || imageLoading || historyBusy}>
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
              <p className="renovation-room-name">{plan.title || plan.room}</p>
              <p className={plan.saved ? 'renovation-save-status' : 'renovation-fallback'} role="status">{plan.saved ? 'Saved to your account' : plan.saveError || 'Not saved — log in before generating a plan to save it.'}</p>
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
                              <figcaption>Concept {index + 1}{concept?.image && <small>AI-generated · FLUX.2 Klein 4B{concept.saved ? ' · Saved' : ''}</small>}</figcaption>
                            </figure>
                          )
                        })}
                      </div>
                      {!plan.conceptPrompts.slice(0, 2).every((_, i) => concepts[i]?.image) && (
                        <button type="button" className="renovation-submit renovation-image-button" onClick={generateImages} disabled={imageLoading || loading || historyBusy}>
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
