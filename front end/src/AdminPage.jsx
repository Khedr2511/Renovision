import { useEffect, useState } from 'react'
import './AdminPage.css'

const apiUrl = (
  import.meta.env.VITE_API_URL || 'http://localhost:5000'
).replace(/\/$/, '')

export default function AdminPage() {
  const [users, setUsers] = useState([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function loadUsers() {
      try {
        const response = await fetch(
          `${apiUrl}/api/admin/users`,
          {
            credentials: 'include',
            signal: controller.signal,
          },
        )

        if (controller.signal.aborted) return

        if (response.status === 401) {
          setStatus('login')
          return
        }

        if (response.status === 403) {
          setStatus('forbidden')
          return
        }

        const data = await response.json().catch(() => ({}))

        if (controller.signal.aborted) return

        if (!response.ok) {
          throw new Error(
            data.error || 'Could not load accounts.',
          )
        }

        if (!Array.isArray(data.users)) {
          throw new Error(
            'The backend returned an unexpected response.',
          )
        }

        setUsers(data.users)
        setStatus('ready')
      } catch (failure) {
        if (controller.signal.aborted) return

        setError(
          failure instanceof TypeError
            ? 'Could not connect to the backend. Check that it is running.'
            : failure.message,
        )

        setStatus('error')
      }
    }

    loadUsers()

    return () => controller.abort()
  }, [retry])

  function refreshUsers() {
    setError('')
    setStatus('loading')
    setRetry((current) => current + 1)
  }

  const query = search.trim().toLowerCase()

  const filteredUsers = users.filter((user) =>
    `${user.name} ${user.email} ${user.role}`
      .toLowerCase()
      .includes(query),
  )

  return (
    <main className="admin-page">
      <a className="admin-back" href="#/account">
        ← Back to account
      </a>

      <header className="admin-heading">
        <div>
          <h1>Admin dashboard</h1>
          <p>
            View registered accounts and their access roles.
          </p>
        </div>

        <button
          type="button"
          className="admin-refresh"
          disabled={status === 'loading'}
          onClick={refreshUsers}
        >
          {status === 'loading'
            ? 'Loading…'
            : 'Refresh accounts'}
        </button>
      </header>

      <section
        className="admin-card"
        aria-labelledby="registered-users-heading"
      >
        <h2 id="registered-users-heading">
          Registered users
        </h2>

        {status === 'loading' && (
          <p role="status">Loading accounts…</p>
        )}

        {status === 'login' && (
          <p>
            Please <a href="#/account">log in</a> with
            an administrator account.
          </p>
        )}

        {status === 'forbidden' && (
          <p role="alert">
            Administrator access is required. Your current
            account has user access.
          </p>
        )}

        {status === 'error' && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}

        {status === 'ready' && (
          <>
            <label className="admin-search">
              Search accounts

              <input
                type="search"
                placeholder="Search by name, email, or role"
                value={search}
                onChange={(event) =>
                  setSearch(event.target.value)
                }
              />
            </label>

            <p className="admin-caption">
              Showing {filteredUsers.length} of {users.length}
              {' '}loaded accounts. This list contains the
              latest 100 accounts at most.
            </p>

            {filteredUsers.length === 0 ? (
              <p>No matching accounts.</p>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Email</th>
                      <th scope="col">Role</th>
                      <th scope="col">Created (UTC)</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredUsers.map((user) => (
                      <tr key={user.id}>
                        <td>{user.name}</td>
                        <td>{user.email}</td>
                        <td>
                          {user.role === 'admin'
                            ? 'Administrator'
                            : 'User'}
                        </td>
                        <td>{user.created_at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  )
}