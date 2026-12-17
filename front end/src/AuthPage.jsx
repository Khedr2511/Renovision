import { useEffect, useState } from 'react'
import './AuthPage.css'

const apiUrl = (
  import.meta.env.VITE_API_URL || 'http://localhost:5000'
).replace(/\/$/, '')

async function authRequest(path, options = {}) {
  const response = await fetch(`${apiUrl}/api/auth${path}`, {
    ...options,
    credentials: 'include',
  })

  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    const error = new Error(
      data.error || 'The request could not be completed.',
    )

    error.status = response.status
    throw error
  }

  return data
}

export default function AuthPage({ onAuthChange }) {
  const [mode, setMode] = useState('login')
  const [user, setUser] = useState(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')

  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    authRequest('/me', { signal: controller.signal })
      .then((data) => {
        setUser(data.user)
      })
      .catch((failure) => {
        if (controller.signal.aborted) return

        if (failure.status === 401) {
          setUser(null)
        } else {
          setError(
            'Could not check your account. Make sure the backend is running.',
          )
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setChecking(false)
        }
      })

    return () => controller.abort()
  }, [retry])

  function changeMode(nextMode) {
    setMode(nextMode)
    setError('')
    setMessage('')
    setPassword('')
    setConfirmation('')
  }

  async function submitForm(event) {
    event.preventDefault()

    setError('')
    setMessage('')

    if (mode === 'register' && password !== confirmation) {
      setError('The passwords do not match.')
      return
    }

    setBusy(true)

    try {
      const data = await authRequest(`/${mode}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
        }),
      })

      setPassword('')
      setConfirmation('')

      if (mode === 'register') {
        setMode('login')
        setMessage(
          'Account created. Log in with your email and password.',
        )
      } else {
        setUser(data.user)
        onAuthChange?.()
      }
    } catch (failure) {
      setError(
        failure instanceof TypeError
          ? 'Could not connect to the backend. Check that it is running.'
          : failure.message,
      )
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    setBusy(true)
    setError('')
    setMessage('')

    try {
      await authRequest('/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: '{}',
      })

      setUser(null)
      onAuthChange?.()
      setMode('login')
      setPassword('')
      setConfirmation('')
      setMessage('You have logged out.')
    } catch (failure) {
      setError(
        failure instanceof TypeError
          ? 'Could not connect to the backend. Try logging out again.'
          : failure.message,
      )
    } finally {
      setBusy(false)
    }
  }

  function checkAgain() {
    setError('')
    setChecking(true)
    setRetry((current) => current + 1)
  }

  return (
    <main className="auth-page">
      <a className="auth-home" href="#/">
        ← Back to home
      </a>

      <section
        className="auth-card"
        aria-labelledby="account-heading"
      >
        <img
          className="auth-logo"
          src="/renovision-logo.jpg"
          alt="Renovision"
        />

        {checking ? (
          <>
            <h1 id="account-heading">Your account</h1>
            <p role="status">Checking your login…</p>
          </>
        ) : user ? (
          <>
            <h1 id="account-heading">
              Welcome, {user.name}
            </h1>

            <p className="auth-intro">
              You are signed in to Renovision.
            </p>

            <dl className="auth-details">
              <div>
                <dt>Name</dt>
                <dd>{user.name}</dd>
              </div>

              <div>
                <dt>Email</dt>
                <dd>{user.email}</dd>
              </div>

              <div>
                <dt>Account type</dt>
                <dd>
                  {user.role === 'admin'
                    ? 'Administrator'
                    : 'User'}
                </dd>
              </div>
            </dl>

            <a className="auth-button" href="#/">
              Continue to Renovision
            </a>

            <button
              className="auth-secondary"
              type="button"
              disabled={busy}
              onClick={logout}
            >
              {busy ? 'Logging out…' : 'Log out'}
            </button>
          </>
        ) : (
          <>
            <h1 id="account-heading">
              {mode === 'login'
                ? 'Welcome back'
                : 'Create your account'}
            </h1>

            <p className="auth-intro">
              {mode === 'login'
                ? 'Log in to your Renovision account.'
                : 'Get started with Renovision.'}
            </p>

            <div
              className="auth-tabs"
              role="group"
              aria-label="Account action"
            >
              <button
                type="button"
                aria-pressed={mode === 'login'}
                disabled={busy}
                onClick={() => changeMode('login')}
              >
                Log in
              </button>

              <button
                type="button"
                aria-pressed={mode === 'register'}
                disabled={busy}
                onClick={() => changeMode('register')}
              >
                Register
              </button>
            </div>

            <form onSubmit={submitForm}>
              <fieldset
                className="auth-fields"
                disabled={busy}
              >
                <legend className="auth-sr-only">
                  Account details
                </legend>

                {mode === 'register' && (
                  <label>
                    Full name
                    <input
                      type="text"
                      autoComplete="name"
                      maxLength={100}
                      value={name}
                      onChange={(event) =>
                        setName(event.target.value)
                      }
                      required
                    />
                  </label>
                )}

                <label>
                  Email address
                  <input
                    type="email"
                    autoComplete="username"
                    maxLength={254}
                    value={email}
                    onChange={(event) =>
                      setEmail(event.target.value)
                    }
                    required
                  />
                </label>

                <label>
                  Password
                  <input
                    type="password"
                    autoComplete={
                      mode === 'login'
                        ? 'current-password'
                        : 'new-password'
                    }
                    minLength={
                      mode === 'register' ? 12 : undefined
                    }
                    value={password}
                    onChange={(event) =>
                      setPassword(event.target.value)
                    }
                    required
                  />
                </label>

                {mode === 'register' && (
                  <>
                    <p className="auth-hint">
                      Use at least 12 characters.
                    </p>

                    <label>
                      Confirm password
                      <input
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        value={confirmation}
                        onChange={(event) =>
                          setConfirmation(event.target.value)
                        }
                        required
                      />
                    </label>
                  </>
                )}

                <button
                  className="auth-button"
                  type="submit"
                >
                  {busy
                    ? 'Please wait…'
                    : mode === 'login'
                      ? 'Log in'
                      : 'Create account'}
                </button>
              </fieldset>
            </form>
          </>
        )}

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}

        {error && !checking && !user && (
          <button
            className="auth-retry"
            type="button"
            disabled={busy}
            onClick={checkAgain}
          >
            Check connection again
          </button>
        )}

        {message && (
          <p className="auth-message" role="status">
            {message}
          </p>
        )}
      </section>
    </main>
  )
}