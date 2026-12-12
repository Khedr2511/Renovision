import { useState } from 'react'
import { categoryLabels } from './suggestionEngine.js'
import AiPreferences from './AiPreferences.jsx'
import './SuggestionsPanel.css'

const egp = new Intl.NumberFormat('en-EG', {
  style: 'currency',
  currency: 'EGP',
  maximumFractionDigits: 0,
})

const sourceLabels = {
  clip: 'AI · image model',
  minilm: 'AI · language model',
  preference: 'Your style',
}

const severityLabels = {
  high: 'Important',
  medium: 'Recommended',
  low: 'Nice to have',
}

function scoreWord(score) {
  if (score >= 90) return 'Excellent'
  if (score >= 75) return 'Good'
  if (score >= 55) return 'Fair'
  return 'Needs work'
}

export default function SuggestionsPanel({
  analysis,
  plan,
  insights,
  onInsightsChange,
  canUndo,
  wallColor,
  onApply,
  onPreview,
  onKeepPlan,
  onUndo,
  onShow,
  onPaint,
}) {
  const [filter, setFilter] = useState('all')
  const { score, categories, suggestions, palette } = analysis

  const visible = filter === 'all'
    ? suggestions
    : suggestions.filter((s) => s.category === filter)

  const actionable = suggestions.filter((s) => s.action).length

  return (
    <section
      className="suggestions"
      aria-labelledby="suggestions-heading"
    >
      <div className="suggestions-top">
        <div className="suggestions-intro">
          <h2 id="suggestions-heading">AI room suggestions</h2>
          <p>
            Our design assistant combines a rule-based layout engine
            (space, clearances, essentials, lighting and colour) with AI
            models that understand your room photo and your preferences.
            Everything runs in your browser, so nothing is sent anywhere.
          </p>

          <div className="suggestions-buttons">
            <button
              type="button"
              className="designer-primary"
              onClick={onPreview}
              disabled={actionable === 0 || Boolean(plan)}
            >
              Preview improved room
            </button>

            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
            >
              Undo last change
            </button>
          </div>
        </div>

        <div className="suggestions-score">
          <div
            className="suggestions-ring"
            style={{ '--score': score }}
            role="img"
            aria-label={`Room score ${score} out of 100`}
          >
            <strong>{score}</strong>
            <span>/ 100</span>
          </div>

          <div>
            <p className="suggestions-score-word">{scoreWord(score)}</p>

            <ul className="suggestions-bars">
              {Object.entries(categoryLabels).map(([key, label]) => (
                <li key={key}>
                  <span>{label}</span>
                  <span className="suggestions-bar">
                    <span style={{ width: `${categories[key]}%` }} />
                  </span>
                  <span>{categories[key]}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <AiPreferences
        insights={insights}
        onChange={onInsightsChange}
      />

      {plan && (
        <div className="suggestions-plan" role="status">
          <div className="suggestions-plan-head">
            <div>
              <h3>Renovation plan preview</h3>
              <p>
                Score {plan.beforeScore} → {plan.afterScore} ·{' '}
                {plan.steps.length} changes · estimated cost{' '}
                {egp.format(plan.cost)}
              </p>
            </div>

            <div className="suggestions-buttons">
              <button
                type="button"
                className="designer-primary"
                onClick={onKeepPlan}
              >
                Keep these changes
              </button>
              <button type="button" onClick={onUndo}>
                Back to my room
              </button>
            </div>
          </div>

          <ol>
            {plan.steps.map((step, index) => (
              <li key={index}>
                <strong>{step.title}</strong>
                {step.cost > 0 && (
                  <span> · ≈ {egp.format(step.cost)}</span>
                )}
                <small>
                  {step.change && <b>{step.change}. </b>}
                  {step.detail}
                </small>
              </li>
            ))}
          </ol>

          <p className="suggestions-note">
            Prices are rough mid-range estimates in Egyptian pounds for
            planning only.
          </p>
        </div>
      )}

      <div
        className="suggestions-filters"
        role="group"
        aria-label="Filter suggestions"
      >
        {['all', ...Object.keys(categoryLabels)].map((key) => {
          const count = key === 'all'
            ? suggestions.length
            : suggestions.filter((s) => s.category === key).length

          return (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {key === 'all' ? 'All' : categoryLabels[key]} ({count})
            </button>
          )
        })}
      </div>

      {visible.length === 0 ? (
        <p className="suggestions-empty">
          {suggestions.length === 0
            ? 'Great job! We have no suggestions for this room.'
            : 'No suggestions in this category.'}
        </p>
      ) : (
        <ul className="suggestions-list">
          {visible.map((s) => (
            <li
              key={s.id}
              className={`suggestion suggestion-${s.severity}`}
            >
              <div className="suggestion-tags">
                <span className="suggestion-severity">
                  {severityLabels[s.severity]}
                </span>
                {s.source && (
                  <span className="suggestion-ai">
                    {sourceLabels[s.source]}
                  </span>
                )}
                <span>{categoryLabels[s.category]}</span>
                {s.cost > 0 && <span>≈ {egp.format(s.cost)}</span>}
              </div>

              <h3>{s.title}</h3>
              <p>{s.detail}</p>

              {s.color && (
                <p className="suggestion-colours">
                  <span
                    style={{ background: wallColor }}
                    title="Current colour"
                  />
                  →
                  <span
                    style={{ background: s.color }}
                    title="Suggested colour"
                  />
                </p>
              )}

              <div className="suggestion-actions">
                {s.action && (
                  <button
                    type="button"
                    className="designer-primary"
                    onClick={() => onApply(s)}
                  >
                    {s.actionLabel ?? 'Apply'}
                  </button>
                )}

                {s.targetId && (
                  <button
                    type="button"
                    onClick={() => onShow(s.targetId)}
                  >
                    Show
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {palette && (
        <div className="suggestions-palette">
          <h3>
            Recommended wall colours
            {insights.style ? ` · ${insights.style}` : ''}
          </h3>
          <p>{palette.note}</p>

          <div>
            {palette.colors.map((color) => (
              <button
                key={color.hex}
                type="button"
                aria-pressed={
                  wallColor.toLowerCase() === color.hex.toLowerCase()
                }
                onClick={() => onPaint(color.hex)}
              >
                <span style={{ background: color.hex }} />
                {color.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
