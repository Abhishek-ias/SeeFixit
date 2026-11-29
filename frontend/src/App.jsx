
import { lazy, Suspense, useEffect, useState } from 'react'
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useNavigate,
} from 'react-router-dom'

import AuthPanel  from './components/AuthPanel'
import ReportForm from './components/ReportForm'
import NotificationBell from './components/NotificationBell'
import AdvisoryBanner from './components/AdvisoryBanner'
import PwaBanner from './components/PwaBanner'
import LivingNeighbourhood from './components/LivingNeighbourhood'
import CivicIssueExplorer from './components/CivicIssueExplorer'

const MyReports = lazy(() => import('./pages/MyReports'))
const IssueDetail = lazy(() => import('./pages/IssueDetail'))
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'))
const AnalyticsDashboard = lazy(() => import('./pages/AnalyticsDashboard'))
const MapView = lazy(() => import('./pages/MapView'))
const PublicTracker = lazy(() => import('./pages/PublicTracker'))

import { authApi } from './services/api'
import { LOCALES } from './i18n/locales'
import './App.css'

const steps = [
  { number: '01', title: 'Report the problem',      description: 'Share a photo, location and description of the civic issue.' },
  { number: '02', title: 'Authorities take action', description: 'The responsible department reviews and works on the issue.' },
  { number: '03', title: 'Track the resolution',    description: 'Follow progress and check the resolution evidence.' },
]

const currentYear = new Date().getFullYear()

// ── Inner app (has access to useNavigate) ───────────
function AppInner() {
  const navigate  = useNavigate()

  const [authOpen,     setAuthOpen]     = useState(false)
  const [session,      setSession]      = useState(null)
  const [authLoading,  setAuthLoading]  = useState(true)
  const [notice,       setNotice]       = useState('')
  const [reportOpen,   setReportOpen]   = useState(false)
  const [reportPrefill, setReportPrefill] = useState({ category: 'ROAD', title: '' })
  const [pendingReportAfterAuth, setPendingReportAfterAuth] = useState(false)

  // Language state (en, hi, kn)
  const [lang, setLang] = useState(() => localStorage.getItem('seefixit_lang') || 'en')

  function handleLangChange(newLang) {
    setLang(newLang)
    localStorage.setItem('seefixit_lang', newLang)
  }

  const t = LOCALES[lang] || LOCALES.en

  // Auto-dismiss notice
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(id)
  }, [notice])

  // Restore session on mount
  useEffect(() => {
    let active = true

    async function restoreSession() {
      try {
        const response = await authApi.refresh()
        if (!active) return
        const { token, user } = response?.data ?? {}
        if (token && user) setSession({ token, user })
        else setSession(null)
      } catch (error) {
        if (!active) return
        if (error.status !== 401) {
          console.error('Session restoration failed:', error)
          setNotice('Unable to verify your saved session. Please check your connection.')
        }
        setSession(null)
      } finally {
        if (active) setAuthLoading(false)
      }
    }

    restoreSession()
    return () => { active = false }
  }, [])

  function openAuth() {
    setNotice('')
    setAuthOpen(true)
  }

  function handleLogin(newSession) {
    setSession(newSession)
    setAuthOpen(false)
    setNotice(`Welcome, ${newSession.user.name}!`)
    if (pendingReportAfterAuth) {
      setPendingReportAfterAuth(false)
      setReportOpen(true)
    }
  }

  async function handleLogout() {
    try {
      await authApi.logout()
      setSession(null)
      setNotice('You have been logged out.')
      navigate('/')
    } catch (error) {
      setNotice(error.message || 'Unable to log out. Please try again.')
    }
  }

  function handleReportClick() {
    if (authLoading) return
    setReportPrefill({ category: 'ROAD', title: '' })
    if (!session) {
      setPendingReportAfterAuth(true)
      openAuth()
      return
    }
    setNotice('')
    setReportOpen(true)
  }

  function handleExplorerReport({ category, title }) {
    if (authLoading) return
    setReportPrefill({ category: category || 'ROAD', title: title || '' })
    if (!session) {
      setPendingReportAfterAuth(true)
      openAuth()
      return
    }
    setNotice('')
    setReportOpen(true)
  }

  function handleAuthRequired() {
    setNotice('Please log in to continue.')
    openAuth()
  }

  return (
    <div className="app">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <PwaBanner session={session} />
      {/* ── Navbar ── */}
      <header className="navbar">
        <Link className="brand" to="/">
          <span className="brand-mark">SF</span>
          <span>See<span className="brand-highlight">Fixit</span></span>
        </Link>

        <nav className="nav-links">
          <Link to="/map" className="nav-dashboard-link">
            {t.nav.map} 🗺️
          </Link>
          <Link to="/track" className="nav-dashboard-link">
            {t.nav.track} 🔍
          </Link>
          <a href="/#categories">Categories</a>
          <a href="/#how-it-works">How it works</a>
          <a href="/#about">About</a>
          {session && (
            <Link to="/my-reports" className="nav-dashboard-link">
              {t.nav.myReports}
            </Link>
          )}
          {session?.user?.role === 'ADMIN' && (
            <Link to="/admin" className="nav-admin-link">
              {t.nav.admin} 🏛️
            </Link>
          )}
          {session?.user?.role === 'ADMIN' && (
            <Link to="/analytics" className="nav-admin-link">
              📊 Analytics
            </Link>
          )}
        </nav>

        {/* Multilingual Selector */}
        <div className="nav-lang-picker">
          <select
            value={lang}
            onChange={(e) => handleLangChange(e.target.value)}
            className="lang-select"
            aria-label="Language selector"
          >
            <option value="en">English</option>
            <option value="hi">हिंदी (Hindi)</option>
            <option value="kn">ಕನ್ನಡ (Kannada)</option>
          </select>
        </div>

        {authLoading ? (
          <button className="nav-login" disabled>Checking session…</button>
        ) : session ? (
          <div className="nav-user">
            <NotificationBell token={session.token} />
            <span className="nav-username">{session.user.name}</span>
            <button className="nav-login" onClick={handleLogout}>{t.nav.signOut}</button>
          </div>
        ) : (
          <button className="nav-login" onClick={openAuth}>{t.nav.signIn}</button>
        )}
      </header>

      {/* ── Municipal Public Advisories & Emergency Broadcasts ── */}
      <AdvisoryBanner />

      {/* ── Routes ── */}
      <main id="main-content">
        <Suspense fallback={<div className="route-loading" role="status">Loading view…</div>}>
          <Routes>
          {/* Home page */}
          <Route
            path="/"
            element={
              <>
                {/* Hero */}
                <section className="hero">
                  <div className="hero-content">
                    <span className="eyebrow">YOUR CITY. YOUR VOICE. YOUR IMPACT.</span>

                    <h1>
                      See a problem?
                      <br />
                      <span>Let's fix it together.</span>
                    </h1>

                    <p>
                      Report civic issues in your neighbourhood, help authorities
                      take action and make your community a better place to live.
                    </p>

                    <div className="hero-actions">
                      <button
                        className="button-primary"
                        onClick={handleReportClick}
                        disabled={authLoading}
                      >
                        Report a civic issue <span>{'→'}</span>
                      </button>

                      <Link to="/map" className="button-secondary">
                        Explore live map 🗺️
                      </Link>
                    </div>

                    {session && (
                      <div className="hero-dashboard-link">
                        <Link to="/my-reports" className="button-secondary">
                          📋 View my reports
                        </Link>
                      </div>
                    )}

                    <div className="hero-note">
                      <span className="status-dot" />
                      Building cleaner, safer and better communities.
                    </div>
                  </div>

                  <LivingNeighbourhood />
                </section>

                {/* Interactive Civic Issue Explorer */}
                <CivicIssueExplorer onReportIssue={handleExplorerReport} />

                {/* How it works */}
                <section className="how-it-works section" id="how-it-works">
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">SIMPLE. TRANSPARENT. ACCOUNTABLE.</span>
                      <h2>How SeeFixit works</h2>
                    </div>
                  </div>

                  <div className="steps-grid">
                    {steps.map((step) => (
                      <article className="step-card" key={step.number}>
                        <span className="step-number">{step.number}</span>
                        <h3>{step.title}</h3>
                        <p>{step.description}</p>
                      </article>
                    ))}
                  </div>
                </section>

                {/* Closing */}
                <section className="closing-banner" id="about">
                  <span className="eyebrow">CHANGE STARTS WITH YOU</span>
                  <h2>Better neighbourhoods begin with better reporting.</h2>
                  <p>Together, we can make civic problems visible and encourage action.</p>
                  <a href="#categories" className="button-light">Explore civic issues →</a>
                </section>
              </>
            }
          />

          {/* Interactive GIS Civic Map */}
          <Route
            path="/map"
            element={<MapView />}
          />

          {/* Citizen dashboard */}
          <Route
            path="/my-reports"
            element={
              <MyReports
                token={session?.token}
                onAuthRequired={handleAuthRequired}
              />
            }
          />

          {/* Authority / Admin portal */}
          <Route
            path="/admin"
            element={
              <AdminDashboard
                token={session?.token}
                user={session?.user}
                onAuthRequired={handleAuthRequired}
              />
            }
          />

          {/* Analytics Dashboard (Day 111) */}
          <Route
            path="/analytics"
            element={
              <AnalyticsDashboard
                token={session?.token}
                onAuthRequired={handleAuthRequired}
              />
            }
          />

          {/* Report detail */}
          <Route
            path="/my-reports/:id"
            element={
              <IssueDetail
                token={session?.token}
                onAuthRequired={handleAuthRequired}
              />
            }
          />

          {/* Public Complaint Tracker */}
          <Route
            path="/track"
            element={
              <PublicTracker
                token={session?.token}
                onAuthRequired={handleAuthRequired}
              />
            }
          />
          <Route
            path="/track/:id"
            element={
              <PublicTracker
                token={session?.token}
                onAuthRequired={handleAuthRequired}
              />
            }
          />

          {/* 404 */}
          <Route
            path="*"
            element={
              <div className="not-found">
                <h2>404 — Page not found</h2>
                <Link to="/" className="button-primary">Go home</Link>
              </div>
            }
          />
          </Routes>
        </Suspense>
      </main>

      {/* Footer */}
      <footer className="footer">
        <Link className="brand" to="/">
          <span className="brand-mark">SF</span>
          <span>See<span className="brand-highlight">Fixit</span></span>
        </Link>
        <p>Making communities better, one report at a time.</p>
        <span>© {currentYear} SeeFixit</span>
      </footer>

      {/* Notice banner */}
      {notice && (
        <div className="app-notice" role="status" aria-live="polite">
          <span>{notice}</span>
          <button
            type="button"
            className="app-notice-dismiss"
            onClick={() => setNotice('')}
            aria-label="Dismiss notification"
          >
            &times;
          </button>
        </div>
      )}

      {/* Auth modal */}
      {authOpen && (
        <AuthPanel
          onLogin={handleLogin}
          onClose={() => setAuthOpen(false)}
        />
      )}

      {/* Report form modal */}
      {reportOpen && (
        <ReportForm
          token={session?.token}
          initialCategory={reportPrefill.category}
          initialTitle={reportPrefill.title}
          onClose={() => setReportOpen(false)}
          onReportCreated={(report) => {
            setReportOpen(false)
            setNotice(`Report #${report.id} submitted successfully.`)
            navigate('/my-reports')
          }}
        />
      )}
    </div>
  )
}

// ── Root with BrowserRouter ──────────────────────────
function App() {
  return (
    <BrowserRouter>
      <AppInner />
    </BrowserRouter>
  )
}

export default App
