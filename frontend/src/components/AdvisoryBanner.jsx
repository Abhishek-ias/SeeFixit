import { useState, useEffect } from 'react'
import { advisoryApi } from '../services/api'
import './AdvisoryBanner.css'

export default function AdvisoryBanner() {
  const [advisories, setAdvisories] = useState([])
  const [dismissedIds, setDismissedIds] = useState(() => {
    try {
      const stored = sessionStorage.getItem('seefixit_dismissed_advisories')
      return stored ? JSON.parse(stored) : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    let active = true
    async function loadActiveAdvisories() {
      try {
        const res = await advisoryApi.getActive()
        if (active && res?.data && Array.isArray(res.data)) {
          setAdvisories(res.data)
        }
      } catch {
        // Non-blocking
      }
    }

    loadActiveAdvisories()
    const interval = setInterval(loadActiveAdvisories, 60000) // check every 60s
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [])

  function handleDismiss(id) {
    const next = [...dismissedIds, id]
    setDismissedIds(next)
    try {
      sessionStorage.setItem('seefixit_dismissed_advisories', JSON.stringify(next))
    } catch {
      // Ignored
    }
  }

  const visibleAdvisories = advisories.filter((a) => !dismissedIds.includes(a.id))
  if (visibleAdvisories.length === 0) return null

  // Show highest priority advisory first
  const current = visibleAdvisories[0]
  const isEmergency = current.severity === 'EMERGENCY'
  const isWarning = current.severity === 'WARNING'

  return (
    <div className={`advisory-banner-bar ${isEmergency ? 'emergency' : isWarning ? 'warning' : 'info'}`}>
      <div className="advisory-banner-inner">
        <div className="advisory-badge-group">
          <span className="advisory-pulse-icon">
            {isEmergency ? '🚨' : isWarning ? '⚠️' : '📢'}
          </span>
          <span className="advisory-severity-tag">
            {isEmergency ? 'CRITICAL EMERGENCY ADVISORY' : isWarning ? 'CIVIC WEATHER & UTILITY ALERT' : 'MUNICIPAL NOTICE'}
          </span>
          {current.ward_name && (
            <span className="advisory-ward-tag">📍 {current.ward_name}</span>
          )}
          {current.category && (
            <span className="advisory-cat-tag">🏷️ {current.category}</span>
          )}
        </div>

        <div className="advisory-content">
          <strong>{current.title}:</strong> <span>{current.message}</span>
        </div>

        <button
          type="button"
          className="advisory-dismiss-btn"
          onClick={() => handleDismiss(current.id)}
          title="Dismiss this advisory"
          aria-label="Dismiss advisory"
        >
          &times;
        </button>
      </div>
    </div>
  )
}
