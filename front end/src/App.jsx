import { useEffect, useState } from 'react'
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
import RenovationPlanner from './RenovationPlanner.jsx'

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
  const [accountUser, setAccountUser] = useState(null)
  const [authVersion, setAuthVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const api = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '')

    fetch(`${api}/api/auth/me`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) {
          setAccountUser(data?.user || null)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setAccountUser(null)
      })

    return () => controller.abort()
  }, [authVersion])
  const [page, setPage] = useState(
    () => window.location.hash,
  )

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
    window.location.hash = '/renovate'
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
            <a href="#/" aria-current={(page === '' || page === '#/') ? 'page' : undefined}>
              Home
            </a>

            <button
              type="button"
              onClick={openDesigner}
            >
              Design
            </button>

            <a href="#/renovate" aria-current={page === '#/renovate' ? 'page' : undefined}>
              Renovate
            </a>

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
              className={`header-icon profile-icon ${accountUser ? 'named-profile' : ''}`}
              type="button"
              aria-label="Your account"
              title={accountUser?.name || 'Your account'}
              onClick={openAccount}
            >
              {accountUser && <span>{accountUser.name}</span>}
              <UserRound
                size={21}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </header>

      {page === '#/admin' ? <AdminPage /> :
       page === '#/account' ? <AuthPage onAuthChange={() => setAuthVersion(v => v + 1)} /> :
       page === '#/design' ? <RoomDesigner /> :
       page === '#/budget' ? <BudgetPlanner /> :
       page === '#/renovate' ? <RenovationPlanner /> : (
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
      )}
    </>
  )
}

export default App
