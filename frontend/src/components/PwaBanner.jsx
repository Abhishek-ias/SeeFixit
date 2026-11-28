import { useState, useEffect } from 'react'
import { registerServiceWorker, activatePendingUpdate, subscribeToPushNotifications, getPwaCapabilities } from '../services/pwaManager'
import { getQueuedReportCount } from '../services/offlineQueue'
import './PwaBanner.css'

/**
 * PwaBanner – Day 107: PWA lifecycle management UI
 * Handles:
 *  1. PWA Install (A2HS) prompt
 *  2. SW Update available banner ("New version ready – reload to update")
 *  3. Offline queue badge (shows count of queued reports)
 *  4. Online/offline indicator
 *  5. Push notification opt-in
 *  6. Synced report toast notification
 */
function PwaBanner({ session }) {
  const [installPrompt, setInstallPrompt]       = useState(null)
  const [showInstallBanner, setShowInstallBanner] = useState(false)
  const [updateReady, setUpdateReady]            = useState(false)
  const [swRegistration, setSwRegistration]      = useState(null)
  const [isOnline, setIsOnline]                  = useState(navigator.onLine)
  const [queuedCount, setQueuedCount]            = useState(0)
  const [syncedToast, setSyncedToast]            = useState(null)
  const [pushEnabled, setPushEnabled]            = useState(false)
  const [pushLoading, setPushLoading]            = useState(false)
  const [capabilities]                           = useState(() => getPwaCapabilities())

  // ── Capture the native install prompt event ──────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      e.preventDefault()
      setInstallPrompt(e)
      // Only show if not already installed (not in standalone mode)
      if (!window.matchMedia('(display-mode: standalone)').matches) {
        setShowInstallBanner(true)
      }
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  // ── Register Service Worker ───────────────────────────────────────────────
  useEffect(() => {
    registerServiceWorker({
      onUpdate: (reg) => {
        setSwRegistration(reg)
        setUpdateReady(true)
      },
      onSynced: ({ title }) => {
        setSyncedToast(`✅ Synced: "${title}" was submitted successfully!`)
        setTimeout(() => setSyncedToast(null), 5000)
      },
    }).then((reg) => {
      if (reg) setSwRegistration(reg)
    })
  }, [])

  // ── Online/Offline status tracking ───────────────────────────────────────
  useEffect(() => {
    const goOnline  = () => setIsOnline(true)
    const goOffline = () => setIsOnline(false)
    window.addEventListener('online',  goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online',  goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  // ── Queue count polling (refresh every 10s) ───────────────────────────────
  useEffect(() => {
    if (!capabilities.indexedDb) return

    function refresh() {
      getQueuedReportCount()
        .then((count) => setQueuedCount(count))
        .catch(() => {})
    }

    refresh()
    const id = setInterval(refresh, 10000)
    return () => clearInterval(id)
  }, [capabilities.indexedDb])

  // ── Handle A2HS install click ─────────────────────────────────────────────
  async function handleInstall() {
    if (!installPrompt) return
    installPrompt.prompt()
    const { outcome } = await installPrompt.userChoice
    if (outcome === 'accepted') {
      setShowInstallBanner(false)
      setInstallPrompt(null)
    }
  }

  // ── Handle SW update reload ───────────────────────────────────────────────
  function handleUpdate() {
    activatePendingUpdate(swRegistration)
  }

  // ── Handle Push notification opt-in ──────────────────────────────────────
  async function handleEnablePush() {
    if (!swRegistration || !session?.token) return
    setPushLoading(true)
    try {
      const sub = await subscribeToPushNotifications(swRegistration)
      if (!sub) {
        setPushLoading(false)
        return
      }

      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        credentials: 'include',
        body: JSON.stringify(sub.toJSON()),
      })

      setPushEnabled(true)
    } catch {
      // non-fatal
    } finally {
      setPushLoading(false)
    }
  }

  const showOfflineBar = !isOnline
  const showQueueBadge = queuedCount > 0

  return (
    <>
      {/* ── Offline status bar ─────────────────────────────────────────── */}
      {showOfflineBar && (
        <div className="pwa-offline-bar" role="status">
          <span>📶</span>
          <span>
            You are offline.{' '}
            {showQueueBadge
              ? `${queuedCount} report${queuedCount !== 1 ? 's' : ''} will sync when you reconnect.`
              : 'Some features may be limited.'}
          </span>
        </div>
      )}

      {/* ── Queued reports badge (online mode reminder) ─────────────────── */}
      {isOnline && showQueueBadge && (
        <div className="pwa-queue-bar" role="status">
          <span>⏳</span>
          <span>
            <strong>{queuedCount}</strong> offline report{queuedCount !== 1 ? 's' : ''} pending sync…
          </span>
        </div>
      )}

      {/* ── Synced toast ───────────────────────────────────────────────── */}
      {syncedToast && (
        <div className="pwa-synced-toast" role="alert">
          {syncedToast}
        </div>
      )}

      {/* ── SW Update banner ───────────────────────────────────────────── */}
      {updateReady && (
        <div className="pwa-update-banner" role="alert">
          <div className="pwa-update-content">
            <span>🆕 A new version of SeeFixit is available.</span>
            <button
              type="button"
              className="pwa-update-btn"
              onClick={handleUpdate}
            >
              Update Now ↻
            </button>
            <button
              type="button"
              className="pwa-update-dismiss"
              onClick={() => setUpdateReady(false)}
              aria-label="Dismiss update"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ── Install (A2HS) banner ──────────────────────────────────────── */}
      {showInstallBanner && (
        <div className="pwa-install-banner">
          <div className="pwa-install-icon">🏛️</div>
          <div className="pwa-install-text">
            <strong>Install SeeFixit</strong>
            <span>Add to your home screen for offline access and instant reporting.</span>
          </div>
          <div className="pwa-install-actions">
            <button
              type="button"
              className="pwa-install-btn"
              onClick={handleInstall}
            >
              Install App
            </button>
            <button
              type="button"
              className="pwa-install-dismiss"
              onClick={() => setShowInstallBanner(false)}
              aria-label="Dismiss install prompt"
            >
              Not now
            </button>
          </div>
        </div>
      )}

      {/* ── Push notification opt-in (shown to logged-in users who haven't enabled it) ── */}
      {session && capabilities.pushNotifications && !pushEnabled && (
        <div className="pwa-push-cta" role="complementary">
          <span>🔔 Get alerts when your complaints are resolved.</span>
          <button
            type="button"
            className="pwa-push-btn"
            onClick={handleEnablePush}
            disabled={pushLoading}
          >
            {pushLoading ? 'Enabling…' : 'Enable Notifications'}
          </button>
        </div>
      )}
    </>
  )
}

export default PwaBanner
