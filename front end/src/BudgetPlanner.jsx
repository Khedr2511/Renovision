import { useState } from 'react'
import './BudgetPlanner.css'

const egp = new Intl.NumberFormat('en-EG', {
  style: 'currency',
  currency: 'EGP',
})

const categories = ['Materials', 'Labour', 'Other']

function money(piastres) {
  return egp.format(piastres / 100)
}

function validNumber(value, maximum) {
  return (
    value !== '' &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0 &&
    Number(value) <= maximum
  )
}

function subtotal(item) {
  const priceInPiastres = Math.round(Number(item.unitPrice) * 100)
  return Math.round(Number(item.quantity) * priceInPiastres)
}

export default function BudgetPlanner() {
  const [items, setItems] = useState([])
  const [budget, setBudget] = useState('')
  const [contingency, setContingency] = useState('10')

  const itemsValid = items.every(
    (item) =>
      validNumber(item.quantity, 10000) &&
      validNumber(item.unitPrice, 10000000),
  )

  const contingencyValid = validNumber(contingency, 100)
  const budgetValid = budget === '' || validNumber(budget, 1000000000000)
  const calculationsValid = itemsValid && contingencyValid && budgetValid

  const breakdown = categories.map((category) => ({
    category,
    total: items
      .filter((item) => item.category === category)
      .reduce((sum, item) => sum + subtotal(item), 0),
  }))

  const baseTotal = breakdown.reduce((sum, group) => sum + group.total, 0)
  const contingencyAmount = Math.round(
    baseTotal * Number(contingency) / 100,
  )
  const estimatedTotal = baseTotal + contingencyAmount
  const budgetAmount = Math.round(Number(budget) * 100)
  const remaining = budgetAmount - estimatedTotal

  function addItem() {
    setItems((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        name: '',
        category: 'Materials',
        unit: 'item',
        quantity: '1',
        unitPrice: '0',
      },
    ])
  }

  function updateItem(id, field, value) {
    setItems((current) =>
      current.map((item) =>
        item.id === id ? { ...item, [field]: value } : item,
      ),
    )
  }

  function removeItem(id) {
    setItems((current) => current.filter((item) => item.id !== id))
  }

  return (
    <main className="budget-page">
      <a className="budget-back" href="#/">
        ← Back to home
      </a>

      <header className="budget-heading">
        <h1>Renovation budget</h1>
        <p>Plan your expenses using your own prices and contractor quotes.</p>
      </header>

      <div className="budget-layout">
        <div className="budget-editor">
          <section className="budget-card" aria-labelledby="budget-settings">
            <h2 id="budget-settings">Your budget</h2>

            <div className="budget-settings">
              <label>
                Available budget (EGP)
                <input
                  type="number"
                  min="0"
                  max="1000000000000"
                  step="0.01"
                  placeholder="Enter your spending limit"
                  value={budget}
                  aria-invalid={!budgetValid}
                  onChange={(event) => setBudget(event.target.value)}
                />
              </label>

              <label>
                Contingency (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={contingency}
                  aria-invalid={!contingencyValid}
                  onChange={(event) => setContingency(event.target.value)}
                />
              </label>
            </div>

            <p className="budget-hint">
              Contingency is an extra allowance for unexpected costs.
              You can change the default 10%.
            </p>
          </section>

          <section className="budget-card" aria-labelledby="budget-expenses">
            <div className="budget-section-heading">
              <h2 id="budget-expenses">Expenses</h2>

              <button
                type="button"
                className="budget-add"
                onClick={addItem}
              >
                + Add expense
              </button>
            </div>

            {items.length === 0 && (
              <div className="budget-empty">
                <p>
                  Add expenses such as paint, floor tiles, lighting fixtures,
                  or an electrician’s labour.
                </p>
                <button
                  type="button"
                  className="budget-primary"
                  onClick={addItem}
                >
                  Add your first expense
                </button>
              </div>
            )}

            <div className="budget-items">
              {items.map((item, index) => {
                const itemValid =
                  validNumber(item.quantity, 10000) &&
                  validNumber(item.unitPrice, 10000000)

                return (
                  <fieldset className="budget-item" key={item.id}>
                    <legend>
                      {item.name.trim() || `Expense ${index + 1}`}
                    </legend>

                    <div className="budget-item-fields">
                      <label className="budget-item-name">
                        Expense name
                        <input
                          type="text"
                          maxLength={120}
                          value={item.name}
                          placeholder="For example, floor tiles"
                          onChange={(event) =>
                            updateItem(item.id, 'name', event.target.value)
                          }
                        />
                      </label>

                      <label>
                        Category
                        <select
                          value={item.category}
                          onChange={(event) =>
                            updateItem(item.id, 'category', event.target.value)
                          }
                        >
                          {categories.map((category) => (
                            <option key={category}>{category}</option>
                          ))}
                        </select>
                      </label>

                      <label>
                        Unit
                        <select
                          value={item.unit}
                          onChange={(event) =>
                            updateItem(item.id, 'unit', event.target.value)
                          }
                        >
                          <option value="item">Item</option>
                          <option value="m²">m²</option>
                          <option value="metre">Metre</option>
                          <option value="litre">Litre</option>
                          <option value="hour">Hour</option>
                          <option value="day">Day</option>
                          <option value="job">Whole job</option>
                        </select>
                      </label>

                      <label>
                        Quantity
                        <input
                          type="number"
                          min="0"
                          max="10000"
                          step="any"
                          value={item.quantity}
                          aria-invalid={!validNumber(item.quantity, 10000)}
                          onChange={(event) =>
                            updateItem(item.id, 'quantity', event.target.value)
                          }
                        />
                      </label>

                      <label>
                        Price per {item.unit} (EGP)
                        <input
                          type="number"
                          min="0"
                          max="10000000"
                          step="0.01"
                          value={item.unitPrice}
                          aria-invalid={!validNumber(item.unitPrice, 10000000)}
                          onChange={(event) =>
                            updateItem(item.id, 'unitPrice', event.target.value)
                          }
                        />
                      </label>
                    </div>

                    <div className="budget-item-footer">
                      <strong>
                        Subtotal {itemValid ? money(subtotal(item)) : '—'}
                      </strong>

                      <button
                        type="button"
                        className="budget-remove"
                        aria-label={`Remove ${item.name || `expense ${index + 1}`}`}
                        onClick={() => removeItem(item.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </fieldset>
                )
              })}
            </div>
          </section>
        </div>

        <aside className="budget-card budget-summary">
          <h2>Cost breakdown</h2>

          {!calculationsValid && (
            <p className="budget-error" role="alert">
              Enter valid, non-negative amounts in every numeric field.
              Contingency must be between 0 and 100%.
            </p>
          )}

          {calculationsValid && (
            <div aria-live="polite">
              <dl className="budget-totals">
                {breakdown.map(({ category, total }) => (
                  <div key={category}>
                    <dt>{category}</dt>
                    <dd>{money(total)}</dd>
                  </div>
                ))}

                <div className="budget-subtotal">
                  <dt>Subtotal</dt>
                  <dd>{money(baseTotal)}</dd>
                </div>

                <div>
                  <dt>Contingency ({contingency}%)</dt>
                  <dd>{money(contingencyAmount)}</dd>
                </div>

                <div className="budget-grand-total">
                  <dt>Estimated total</dt>
                  <dd>{money(estimatedTotal)}</dd>
                </div>
              </dl>

              {budget === '' ? (
                <p className="budget-hint">
                  Enter your available budget to compare it with your estimate.
                </p>
              ) : (
                <div
                  className={`budget-comparison ${
                    remaining < 0 ? 'budget-over' : 'budget-within'
                  }`}
                >
                  <p>Available budget</p>
                  <strong>{money(budgetAmount)}</strong>

                  <p>
                    {remaining < 0
                      ? 'Over budget'
                      : remaining === 0
                        ? 'Budget fully allocated'
                        : 'Remaining budget'}
                  </p>
                  <strong>{money(Math.abs(remaining))}</strong>
                </div>
              )}
            </div>
          )}

          <p className="budget-hint">
            Amounts are calculated from your entries. Include delivery,
            removal fees, and taxes as separate expenses where needed.
          </p>
        </aside>
      </div>
    </main>
  )
}