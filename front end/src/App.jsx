import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Bell,
  Calculator,
  ClipboardList,
  Hammer,
  HardHat,
  Image,
  Layers,
  UserRound,
  UsersRound,
} from 'lucide-react'

import './App.css'
import RoomDesigner from './RoomDesigner.jsx'
import BudgetPlanner from './BudgetPlanner.jsx'
import AuthPage from './AuthPage.jsx'
import AdminPage from './AdminPage.jsx'

const tools = [
  {
    name: 'Design my space',
    Icon: Image,
    available: true,
  },
  {
    name: 'Plan a renovation',
    Icon: Hammer,
    available: true,
  },
  {
    name: 'Estimate cost',
    Icon: Calculator,
    available: true,
  },
  {
    name: 'Find a contractor',
    Icon: HardHat,
    available: false,
  },
]

const steps = [
  {
    title: 'Describe your project',
    description:
      'Choose a room and tell us what you want to change.',
    Icon: ClipboardList,
  },
  {
    title: 'Get a renovation plan',
    description:
      'See the steps in order and the materials you may need.',
    Icon: Layers,
  },
  {
    title: 'Know who can help',
    description:
      'Find out when you might need a painter, plumber, or electrician.',
    Icon: UsersRound,
  },
]

function App() {
  const [page, setPage] = useState(
    () => window.location.hash,
  )

  const [showForm, setShowForm] = useState(false)

  const [room, setRoom] = useState('')
  const [length, setLength] = useState('')
  const [width, setWidth] = useState('')
  const [description, setDescription] = useState('')

  const [plan, setPlan] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const formHeading = useRef(null)

  useEffect(() => {
    function updatePage() {
      setPage(window.location.hash)
    }

    window.addEventListener('hashchange', updatePage)

    return () => {
      window.removeEventListener(
        'hashchange',
        updatePage,
      )
    }
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [page])

  function openProject() {
    setShowForm(true)

    requestAnimationFrame(() => {
      formHeading.current?.focus()
    })
  }

  function openDesigner() {
    window.location.hash = '/design'
  }

  function openBudget() {
    window.location.hash = '/budget'
  }

  function openAccount() {
    window.location.hash = '/account'
  }

  const toolActions = {
    'Design my space': openDesigner,
    'Plan a renovation': openProject,
    'Estimate cost': openBudget,
  }

  async function generateRenovationPlan(event) {
    event.preventDefault()

    setLoading(true)
    setError('')
    setPlan(null)

    try {
      const response = await fetch(
        'http://localhost:5000/api/renovation-plan',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            room,
            length: Number(length),
            width: Number(width),
            description,
          }),
        },
      )

      const data = await response.json()

      if (!response.ok) {
        throw new Error(
          data.error ||
          'Failed to generate renovation plan.',
        )
      }

      setPlan(data)
    } catch (failure) {
      setError(
        failure instanceof TypeError
          ? 'Could not connect to the backend. Check that it is running.'
          : failure.message ||
            'Could not generate the renovation plan.',
      )
    } finally {
      setLoading(false)
    }
  }

  if (page === '#/admin') {
    return <AdminPage />
  }

  if (page === '#/account') {
    return <AuthPage />
  }

  if (page === '#/design') {
    return <RoomDesigner />
  }

  if (page === '#/budget') {
    return <BudgetPlanner />
  }

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="#/">
            <img
              className="brand-logo"
              src="/renovision-logo.jpg"
              alt="Renovision home"
            />
          </a>

          <nav
            className="main-nav"
            aria-label="Main navigation"
          >
            <a href="#/" aria-current="page">
              Home
            </a>

            <button
              type="button"
              onClick={openDesigner}
            >
              Design
            </button>

            <button
              type="button"
              aria-controls="renovation-form"
              aria-expanded={showForm}
              onClick={openProject}
            >
              Renovate
            </button>

            <button type="button" disabled>
              Contractors
            </button>

            <button
              type="button"
              onClick={openBudget}
            >
              Cost Estimator
            </button>
          </nav>

          <div className="header-actions">
            <button
              className="header-icon"
              type="button"
              aria-label="Notifications"
              disabled
            >
              <Bell
                size={22}
                aria-hidden="true"
              />
            </button>

            <button
              className="header-icon profile-icon"
              type="button"
              aria-label="Your account"
              title="Your account"
              onClick={openAccount}
            >
              <UserRound
                size={21}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-inner">
            <div className="hero-copy">
              <h1>
                Plan, design, and renovate your home
              </h1>

              <p>
                From repainting a room to updating
                lighting or plumbing, plan what to do,
                what you’ll need, and who can help.
              </p>

              <button
                className="primary-button start-project"
                type="button"
                aria-controls="renovation-form"
                aria-expanded={showForm}
                onClick={openProject}
              >
                Start your project

                <ArrowRight
                  size={20}
                  aria-hidden="true"
                />
              </button>
            </div>

            <div
              className="tools-panel"
              role="group"
              aria-label="Renovision tools"
            >
              {tools.map(
                ({ name, Icon, available }) => (
                  <button
                    className="tool"
                    key={name}
                    type="button"
                    disabled={!available}
                    onClick={toolActions[name]}
                  >
                    <Icon
                      className="tool-icon"
                      size={34}
                      aria-hidden="true"
                    />

                    <strong>{name}</strong>

                    {!available && (
                      <small>Coming later</small>
                    )}
                  </button>
                ),
              )}
            </div>
          </div>
        </section>

        <section
          className="room-panel"
          id="renovation-form"
          hidden={!showForm}
        >
          <h2
            ref={formHeading}
            tabIndex={-1}
          >
            Tell us about your room
          </h2>

          <form onSubmit={generateRenovationPlan}>
            <div className="room-fields">
              <label>
                Room type

                <select
                  value={room}
                  onChange={(event) =>
                    setRoom(event.target.value)
                  }
                  required
                >
                  <option value="">
                    Choose a room
                  </option>

                  <option>Living room</option>
                  <option>Bedroom</option>
                  <option>Kitchen</option>
                  <option>Bathroom</option>
                  <option>Other</option>
                </select>
              </label>

              <label>
                Length (m)

                <input
                  type="number"
                  min="0.01"
                  step="any"
                  placeholder="4"
                  value={length}
                  onChange={(event) =>
                    setLength(event.target.value)
                  }
                  required
                />
              </label>

              <label>
                Width (m)

                <input
                  type="number"
                  min="0.01"
                  step="any"
                  placeholder="3"
                  value={width}
                  onChange={(event) =>
                    setWidth(event.target.value)
                  }
                  required
                />
              </label>

              <label className="room-description">
                What do you want to change?

                <textarea
                  rows={3}
                  placeholder="Repaint the walls and replace the ceiling light."
                  value={description}
                  onChange={(event) =>
                    setDescription(event.target.value)
                  }
                  required
                />
              </label>
            </div>

            <button
              className="primary-button"
              type="submit"
              disabled={loading}
            >
              {loading
                ? 'Generating your plan...'
                : 'Generate Renovation Plan'}

              {!loading && (
                <ArrowRight
                  size={20}
                  aria-hidden="true"
                />
              )}
            </button>
          </form>

          {error && (
            <p
              role="alert"
              style={{ color: '#a03434' }}
            >
              {error}
            </p>
          )}

          {plan && (
            <div className="renovation-results">
              <h2>Your Renovation Plan</h2>

              <h3>Room</h3>
              <p>{plan.room}</p>

              <h3>Renovation Categories</h3>

              {plan.categories.map((category) => (
                <p key={category}>
                  {category}
                </p>
              ))}

              <h3>Renovation Steps</h3>

              {plan.steps.map((step) => (
                <p key={step.id}>
                  {step.id}. {step.title}
                </p>
              ))}

              <h3>Required Materials</h3>

              {plan.materials.map((material) => (
                <p key={material}>
                  {material}
                </p>
              ))}

              <h3>Recommended Professionals</h3>

              {plan.professionals.map((person) => (
                <p key={person}>
                  {person}
                </p>
              ))}
            </div>
          )}
        </section>

        <section
          className="steps"
          id="how-it-works"
          aria-label="How it works"
        >
          {steps.map(
            ({ title, description, Icon }) => (
              <div
                className="step"
                key={title}
              >
                <Icon
                  className="step-icon"
                  size={32}
                  aria-hidden="true"
                />

                <div>
                  <h2>{title}</h2>
                  <p>{description}</p>
                </div>
              </div>
            ),
          )}
        </section>
      </main>
    </>
  )
}

export default App