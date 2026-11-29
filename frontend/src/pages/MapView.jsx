import { useState, useEffect, useRef, useCallback } from 'react'
import { Link } from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { issueApi, publicApi } from '../services/api'
import './MapView.css'

const CATEGORIES = [
  { value: '', label: 'All Categories' },
  { value: 'ROAD', label: '🚧 Roads & Potholes' },
  { value: 'SANITATION', label: '🗑️ Sanitation' },
  { value: 'WATER', label: '💧 Water Supply' },
  { value: 'LIGHTING', label: '💡 Street Lighting' },
]

const STATUS_CONFIG = {
  OPEN:        { label: 'Open',        color: '#f59e0b', bg: '#fffbeb', icon: '🟡' },
  IN_PROGRESS: { label: 'In Progress', color: '#3b82f6', bg: '#eff6ff', icon: '🔵' },
  ON_HOLD:     { label: 'On Hold',     color: '#8b5cf6', bg: '#f5f3ff', icon: '🟣' },
  RESOLVED:    { label: 'Resolved',    color: '#10b981', bg: '#ecfdf5', icon: '🟢' },
  REJECTED:    { label: 'Rejected',    color: '#ef4444', bg: '#fef2f2', icon: '🔴' },
  REOPENED:    { label: 'Reopened',    color: '#f97316', bg: '#fff7ed', icon: '🟠' },
}

const CATEGORY_ICONS = {
  ROAD: '🚧',
  SANITATION: '🗑️',
  WATER: '💧',
  LIGHTING: '💡',
}

function createMarkerIcon(category, status) {
  const icon = CATEGORY_ICONS[category] ?? '📌'
  const cfg = STATUS_CONFIG[status] ?? { color: '#6366f1' }

  return L.divIcon({
    className: 'custom-map-pin-container',
    html: `
      <div class="custom-map-pin" style="border-color: ${cfg.color};">
        <span class="pin-icon">${icon}</span>
        <span class="pin-status-dot" style="background-color: ${cfg.color};"></span>
      </div>
    `,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -32],
  })
}

function createHotspotIcon(hotspot) {
  const riskColor = hotspot.chronicRisk === 'CRITICAL'
    ? '#dc2626'
    : hotspot.chronicRisk === 'HIGH'
      ? '#ea580c'
      : '#d97706'

  return L.divIcon({
    className: 'hotspot-marker-container',
    html: `
      <div class="hotspot-pulse-badge" style="background-color: ${riskColor}; box-shadow: 0 0 0 6px ${riskColor}33;">
        <span class="hotspot-badge-icon">🔥</span>
        <span class="hotspot-badge-count">${hotspot.totalIssues}</span>
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
  })
}

function createCrossAgencyIcon(cluster) {
  const urgency = cluster.jointPriorityScore || 50
  const color = urgency >= 80 ? '#7c3aed' : '#9333ea'

  return L.divIcon({
    className: 'cross-agency-marker-container',
    html: `
      <div class="cross-agency-pulse-badge" style="background-color: ${color}; box-shadow: 0 0 0 6px ${color}33;">
        <span class="cross-agency-badge-icon">⚡</span>
        <span class="cross-agency-badge-count">${cluster.departments?.length || 2}</span>
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
  })
}

function MapView() {
  const mapContainerRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const wardsLayerRef = useRef(null)
  const hotspotsLayerRef = useRef(null)
  const crossAgencyLayerRef = useRef(null)
  const markersLayerRef = useRef(null)
  const markerMapRef = useRef(new Map())

  const [issues, setIssues] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('')
  const [selectedStatus, setSelectedStatus] = useState('')
  const [selectedIssue, setSelectedIssue] = useState(null)

  // Ward GIS Choropleth state
  const [showWards, setShowWards] = useState(true)
  const [wardsGeoJson, setWardsGeoJson] = useState(null)

  // Chronic Hotspots state
  const [showHotspots, setShowHotspots] = useState(false)
  const [hotspots, setHotspots] = useState([])
  const [selectedHotspot, setSelectedHotspot] = useState(null)

  // Cross-Agency Clusters state
  const [showCrossAgency, setShowCrossAgency] = useState(false)
  const [crossAgencyClusters, setCrossAgencyClusters] = useState([])
  const [selectedCrossAgency, setSelectedCrossAgency] = useState(null)

  // Legend toggle
  const [showLegend, setShowLegend] = useState(false)

  const [, setUserLocation] = useState(null)
  const [locating, setLocating] = useState(false)

  // 1. Initialize Leaflet Map Instance
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return

    // Default center (Bangalore coordinates)
    const map = L.map(mapContainerRef.current, {
      center: [12.9716, 77.5946],
      zoom: 13,
      zoomControl: true,
    })

    // OpenStreetMap standard tile layer
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map)

    // Layer hierarchy: Wards (bottom polygon) -> Hotspots/Cross-agency (middle buffers) -> Markers (top pins)
    const wardsGroup = L.featureGroup().addTo(map)
    wardsLayerRef.current = wardsGroup

    const crossAgencyGroup = L.featureGroup().addTo(map)
    crossAgencyLayerRef.current = crossAgencyGroup

    const hotspotsGroup = L.featureGroup().addTo(map)
    hotspotsLayerRef.current = hotspotsGroup

    const markersGroup = L.featureGroup().addTo(map)
    markersLayerRef.current = markersGroup

    mapInstanceRef.current = map

    return () => {
      map.remove()
      mapInstanceRef.current = null
    }
  }, [])

  // 2. Fetch issues based on category and status
  useEffect(() => {
    let active = true

    issueApi.getMapIssues({
      category: selectedCategory || undefined,
      status: selectedStatus || undefined,
    })
      .then((res) => {
        if (!active) return
        setIssues(res?.data ?? [])
        setError('')
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to load map data.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => { active = false }
  }, [selectedCategory, selectedStatus])

  // 3. Fetch Ward GeoJSON
  useEffect(() => {
    let active = true

    publicApi.getWardsGeoJson()
      .then((data) => {
        if (!active) return
        setWardsGeoJson(data)
      })
      .catch((err) => {
        console.error('Failed to load wards GeoJSON:', err.message)
      })

    return () => { active = false }
  }, [])

  // 4. Fetch chronic hotspots
  useEffect(() => {
    let active = true

    issueApi.getHotspots({
      category: selectedCategory || undefined,
      days: 60,
    })
      .then((res) => {
        if (!active) return
        setHotspots(res?.data?.hotspots ?? [])
      })
      .catch(() => {
        if (!active) return
        setHotspots([])
      })

    return () => { active = false }
  }, [selectedCategory])

  // 5. Fetch cross-agency conflict clusters
  useEffect(() => {
    let active = true

    publicApi.getCrossAgencyClusters({ radius: 180, days: 90 })
      .then((res) => {
        if (!active) return
        setCrossAgencyClusters(res?.data?.clusters ?? [])
      })
      .catch(() => {
        if (!active) return
        setCrossAgencyClusters([])
      })

    return () => { active = false }
  }, [])

  // 6. Render Ward Boundary Choropleth Layer
  useEffect(() => {
    const layer = wardsLayerRef.current
    if (!layer) return

    layer.clearLayers()
    if (!showWards || !wardsGeoJson || !wardsGeoJson.features) return

    const geoJsonLayer = L.geoJSON(wardsGeoJson, {
      filter: (feature) => feature?.properties?.wardNumber !== 'WARD-100',
      style: (feature) => {
        const tier = feature?.properties?.healthTier || 'OPTIMAL'
        const colors = {
          OPTIMAL: { stroke: '#059669', fill: '#10b981', fillOpacity: 0.16 },
          NEEDS_ATTENTION: { stroke: '#d97706', fill: '#f59e0b', fillOpacity: 0.22 },
          CRITICAL_BACKLOG: { stroke: '#dc2626', fill: '#ef4444', fillOpacity: 0.28 },
        }[tier] || { stroke: '#059669', fill: '#10b981', fillOpacity: 0.16 }

        return {
          color: colors.stroke,
          weight: 2,
          opacity: 0.9,
          fillColor: colors.fill,
          fillOpacity: colors.fillOpacity,
        }
      },
      onEachFeature: (feature, featureLayer) => {
        const p = feature.properties || {}
        const m = p.metrics || {}

        featureLayer.on({
          mouseover: () => {
            featureLayer.setStyle({
              weight: 3.5,
              color: '#1e293b',
              fillOpacity: 0.35,
            })
            featureLayer.bringToFront()
          },
          mouseout: () => {
            geoJsonLayer.resetStyle(featureLayer)
          },
        })

        const tierBadge = {
          OPTIMAL: '<span class="ward-tier-badge optimal">🟢 Optimal Operations</span>',
          NEEDS_ATTENTION: '<span class="ward-tier-badge attention">🟡 Needs Attention</span>',
          CRITICAL_BACKLOG: '<span class="ward-tier-badge critical">🔴 Critical Backlog</span>',
        }[p.healthTier] || ''

        const popupContent = `
          <div class="ward-choropleth-popup">
            <div class="ward-popup-header">
              <span class="ward-popup-number">${p.wardNumber || 'WARD'}</span>
              ${tierBadge}
            </div>
            <h3 class="ward-popup-title">${p.name || 'Municipal Ward'}</h3>
            <p class="ward-popup-sub">🏛️ ${p.zone || 'Zone'} · 👥 ${(p.population || 0).toLocaleString()} residents</p>

            <div class="ward-metrics-grid">
              <div class="ward-metric-item">
                <span class="metric-val">${m.totalIssues || 0}</span>
                <span class="metric-lbl">Total Reports</span>
              </div>
              <div class="ward-metric-item">
                <span class="metric-val active-val">${m.activeIssues || 0}</span>
                <span class="metric-lbl">Active Backlog</span>
              </div>
              <div class="ward-metric-item">
                <span class="metric-val">${m.resolutionRate ?? 100}%</span>
                <span class="metric-lbl">Resolution Rate</span>
              </div>
              <div class="ward-metric-item">
                <span class="metric-val escalated-val">${m.escalatedIssues || 0}</span>
                <span class="metric-lbl">Escalated</span>
              </div>
            </div>

            <div class="ward-popup-footer">
              <span>👍 ${m.totalUpvotes || 0} community upvotes</span>
              <a href="/track?tab=ward" class="ward-popup-link">Explore Ward Feed ↗</a>
            </div>
          </div>
        `
        featureLayer.bindPopup(popupContent, { maxWidth: 320, className: 'custom-leaflet-popup' })
      },
    })

    layer.addLayer(geoJsonLayer)
  }, [showWards, wardsGeoJson])

  // 7. Render and synchronize markers whenever issues change
  useEffect(() => {
    const map = mapInstanceRef.current
    const layer = markersLayerRef.current
    if (!map || !layer) return

    layer.clearLayers()
    markerMapRef.current.clear()

    if (issues.length === 0) return

    const bounds = []

    issues.forEach((issue) => {
      if (!Number.isFinite(issue.latitude) || !Number.isFinite(issue.longitude)) return

      const latLng = [issue.latitude, issue.longitude]
      bounds.push(latLng)

      const statusCfg = STATUS_CONFIG[issue.status] ?? { label: issue.status, color: '#6366f1', bg: '#eff6ff' }
      const marker = L.marker(latLng, {
        icon: createMarkerIcon(issue.category, issue.status),
      })

      const popupContent = `
        <div class="map-popup-card">
          <div class="map-popup-header">
            <span class="popup-category">${issue.category}</span>
            <span class="popup-status" style="color: ${statusCfg.color}; background: ${statusCfg.bg};">
              ${statusCfg.label}
            </span>
          </div>
          <h4 class="popup-title">${issue.title}</h4>
          <div class="popup-meta">
            <span>🏛️ ${issue.department_name || 'Department'}</span>
            <span>👥 ${issue.report_count} report${issue.report_count !== 1 ? 's' : ''}</span>
            ${issue.upvote_count > 0 ? `<span>· 👍 ${issue.upvote_count}</span>` : ''}
          </div>
          <div class="popup-coords">
            📍 ${issue.latitude.toFixed(5)}, ${issue.longitude.toFixed(5)}
          </div>
          <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #f1f5f9; text-align: right;">
            <a href="/track/${issue.id}" style="color: #4f46e5; font-size: 11px; font-weight: 600; text-decoration: none;">Track & Corroborate ↗</a>
          </div>
        </div>
      `

      marker.bindPopup(popupContent, { maxWidth: 280, className: 'custom-leaflet-popup' })
      marker.on('click', () => setSelectedIssue(issue))

      marker.addTo(layer)
      markerMapRef.current.set(issue.id, marker)
    })

    // Auto-fit viewport bounds if issues are loaded and bounds exist
    if (bounds.length > 0 && !selectedHotspot && !selectedCrossAgency) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 })
    }
  }, [issues, selectedHotspot, selectedCrossAgency])

  // 8. Render Chronic Hotspot Clusters Layer
  useEffect(() => {
    const layer = hotspotsLayerRef.current
    if (!layer) return

    layer.clearLayers()
    if (!showHotspots || hotspots.length === 0) return

    hotspots.forEach((h) => {
      const riskColor = h.chronicRisk === 'CRITICAL'
        ? '#dc2626'
        : h.chronicRisk === 'HIGH'
          ? '#ea580c'
          : '#d97706'

      const circle = L.circle([h.center.latitude, h.center.longitude], {
        radius: Math.min(Number(h.radiusMeters) || 250, 500),
        color: riskColor,
        fillColor: riskColor,
        fillOpacity: 0.14,
        weight: 2,
        dashArray: '5, 5',
      })

      const marker = L.marker([h.center.latitude, h.center.longitude], {
        icon: createHotspotIcon(h),
      })

      const popupContent = `
        <div class="hotspot-popup-card">
          <div class="hotspot-popup-tag" style="background: ${riskColor}; color: #ffffff;">
            🔥 ${h.chronicRisk} CHRONIC ZONE
          </div>
          <h4 class="hotspot-popup-title">${h.primaryCategory} Problem Cluster</h4>
          <p class="hotspot-popup-stats">
            <strong>${h.totalIssues}</strong> complaints (${h.openIssues} active) in ~${h.radiusMeters}m radius
          </p>
          <div class="hotspot-rec-box">
            <div class="hotspot-rec-heading">Municipal Recommendation:</div>
            <p class="hotspot-rec-text">${h.recommendation}</p>
          </div>
        </div>
      `

      marker.bindPopup(popupContent, { maxWidth: 300, className: 'custom-leaflet-popup' })
      circle.bindPopup(popupContent, { maxWidth: 300, className: 'custom-leaflet-popup' })

      marker.on('click', () => {
        setSelectedHotspot(h)
        setSelectedCrossAgency(null)
      })
      circle.on('click', () => {
        setSelectedHotspot(h)
        setSelectedCrossAgency(null)
      })

      circle.addTo(layer)
      marker.addTo(layer)
    })
  }, [showHotspots, hotspots])

  // 9. Render Cross-Agency Conflict Clusters Layer
  useEffect(() => {
    const layer = crossAgencyLayerRef.current
    if (!layer) return

    layer.clearLayers()
    if (!showCrossAgency || crossAgencyClusters.length === 0) return

    crossAgencyClusters.forEach((c) => {
      const circle = L.circle([c.center.latitude, c.center.longitude], {
        radius: c.radiusMeters,
        color: '#7c3aed',
        fillColor: '#8b5cf6',
        fillOpacity: 0.18,
        weight: 2,
        dashArray: '6, 6',
      })

      const marker = L.marker([c.center.latitude, c.center.longitude], {
        icon: createCrossAgencyIcon(c),
      })

      const deptTags = c.departments
        ? c.departments.map((d) => `<span class="cross-dept-tag">🏛️ ${d.name}</span>`).join('')
        : ''

      const popupContent = `
        <div class="cross-agency-popup-card">
          <div class="cross-agency-popup-header">
            <span class="cross-agency-badge">⚡ MULTI-AGENCY CONFLICT</span>
            <span class="cross-agency-urgency">Urgency ${c.jointPriorityScore || 50}/100</span>
          </div>
          <h4 class="cross-agency-title">Inter-Agency Infrastructure Conflict</h4>
          <div class="cross-agency-depts">
            ${deptTags}
          </div>
          <p class="cross-agency-directive">
            <strong>Joint Engineering Directive:</strong> ${c.directive || 'Multi-department joint intervention required.'}
          </p>
          <div class="cross-agency-stats">
            <span>📍 <strong>${c.totalIssues}</strong> co-located defect${c.totalIssues !== 1 ? 's' : ''} in ~${c.radiusMeters}m radius</span>
          </div>
        </div>
      `

      marker.bindPopup(popupContent, { maxWidth: 340, className: 'custom-leaflet-popup' })
      circle.bindPopup(popupContent, { maxWidth: 340, className: 'custom-leaflet-popup' })

      marker.on('click', () => {
        setSelectedCrossAgency(c)
        setSelectedHotspot(null)
      })
      circle.on('click', () => {
        setSelectedCrossAgency(c)
        setSelectedHotspot(null)
      })

      circle.addTo(layer)
      marker.addTo(layer)
    })
  }, [showCrossAgency, crossAgencyClusters])

  // Zoom into specific issue
  const handleSelectIssue = useCallback((issue) => {
    setSelectedIssue(issue)
    const map = mapInstanceRef.current
    const marker = markerMapRef.current.get(issue.id)
    if (map && marker) {
      map.setView([issue.latitude, issue.longitude], 16, { animate: true })
      marker.openPopup()
    }
  }, [])

  // User "Locate Me" GPS button
  function handleLocateMe() {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.')
      return
    }

    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude
        const lng = pos.coords.longitude
        setUserLocation({ lat, lng })
        setLocating(false)

        const map = mapInstanceRef.current
        if (map) {
          map.setView([lat, lng], 15, { animate: true })
          L.circleMarker([lat, lng], {
            radius: 9,
            fillColor: '#3b82f6',
            color: '#ffffff',
            weight: 3,
            opacity: 1,
            fillOpacity: 0.9,
          }).addTo(map).bindPopup('<strong>📍 Your current location</strong>').openPopup()
        }
      },
      (err) => {
        alert(err.message || 'Unable to retrieve your location.')
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 8000 }
    )
  }

  const displayedIssues = selectedHotspot
    ? issues.filter((i) => selectedHotspot.issues.some((hi) => hi.id === i.id))
    : selectedCrossAgency
      ? issues.filter((i) => selectedCrossAgency.issues.some((ci) => ci.id === i.id))
      : issues

  return (
    <div className="map-view-page">
      {/* ── Top Floating Filter Bar ── */}
      <div className="map-controls-header">
        <div className="map-title-badge">
          <span className="live-pulse"></span>
          <strong>CIVIC GIS MAP</strong>
          <span className="issue-counter">({issues.length} defects)</span>
        </div>

        <div className="map-filter-group">
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="map-filter-select"
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>

          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="map-filter-select"
          >
            <option value="">All Statuses</option>
            {Object.entries(STATUS_CONFIG).map(([k, cfg]) => (
              <option key={k} value={k}>{cfg.icon} {cfg.label}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowWards((prev) => !prev)}
            className={`map-toggle-btn wards-btn ${showWards ? 'active' : ''}`}
            title="Toggle municipal ward boundaries"
          >
            🌐 Wards ({wardsGeoJson?.features?.filter((f) => f?.properties?.wardNumber !== 'WARD-100').length || 0})
          </button>

          <button
            type="button"
            onClick={() => setShowHotspots((prev) => !prev)}
            className={`map-hotspots-toggle ${showHotspots ? 'active' : ''}`}
            title="Toggle chronic hotspot clusters"
          >
            🔥 Chronic ({hotspots.length})
          </button>

          <button
            type="button"
            onClick={() => setShowCrossAgency((prev) => !prev)}
            className={`map-toggle-btn cross-agency-btn ${showCrossAgency ? 'active' : ''}`}
            title="Toggle cross-agency conflict hotspots"
          >
            ⚡ Inter-Agency ({crossAgencyClusters.length})
          </button>

          <button
            type="button"
            onClick={() => setShowLegend((prev) => !prev)}
            className={`map-toggle-btn legend-btn ${showLegend ? 'active' : ''}`}
            title="Toggle Map Legend"
          >
            🗺️ Legend
          </button>

          <button
            type="button"
            onClick={handleLocateMe}
            className="map-locate-btn"
            disabled={locating}
            title="Locate my position"
          >
            {locating ? 'Locating…' : '🎯 Locate Me'}
          </button>
        </div>
      </div>

      {error && (
        <div className="map-error-bar" role="alert">
          <span>{error}</span>
        </div>
      )}

      {/* ── Main Map Canvas & Side Drawer ── */}
      <div className="map-canvas-wrapper">
        <div ref={mapContainerRef} className="leaflet-map-canvas" />

        {/* ── Floating Map Legend ── */}
        {showLegend && (
          <div className="map-floating-legend">
            <div className="legend-header">
              <h4>Municipal GIS Legend</h4>
              <button
                type="button"
                className="legend-close-btn"
                onClick={() => setShowLegend(false)}
              >
                ✕
              </button>
            </div>
            <div className="legend-content">
              <div className="legend-section">
                <span className="legend-sec-title">🏛️ Ward Health Tiers</span>
                <div className="legend-item">
                  <span className="legend-color-box tier-optimal"></span>
                  <span>Optimal (&lt;8 active, &lt;2 escalated)</span>
                </div>
                <div className="legend-item">
                  <span className="legend-color-box tier-attention"></span>
                  <span>Needs Attention (8–14 active)</span>
                </div>
                <div className="legend-item">
                  <span className="legend-color-box tier-critical"></span>
                  <span>Critical Backlog (15+ active / 2+ esc)</span>
                </div>
              </div>

              <div className="legend-section">
                <span className="legend-sec-title">📍 Spatial Clusters</span>
                <div className="legend-item">
                  <span className="legend-badge-icon">🔥</span>
                  <span>Chronic Category Hotspot (300m)</span>
                </div>
                <div className="legend-item">
                  <span className="legend-badge-icon">⚡</span>
                  <span>Cross-Agency Conflict (180m buffer)</span>
                </div>
              </div>

              <div className="legend-section">
                <span className="legend-sec-title">📌 Status Color Codes</span>
                <div className="legend-grid">
                  <span className="status-dot-label">🟡 Open</span>
                  <span className="status-dot-label">🔵 In Progress</span>
                  <span className="status-dot-label">🟣 On Hold</span>
                  <span className="status-dot-label">🟢 Resolved</span>
                  <span className="status-dot-label">🟠 Reopened</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Collapsible Side Drawer ── */}
        <aside className="map-side-drawer">
          <div className="drawer-header">
            <h3>Nearby Civic Issues</h3>
            <span>{displayedIssues.length} pins</span>
          </div>

          {selectedHotspot && (
            <div className="hotspot-filter-banner">
              <div className="hotspot-filter-info">
                <strong>🔥 Chronic: {selectedHotspot.primaryCategory}</strong>
                <span>({selectedHotspot.totalIssues} recurring issues)</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedHotspot(null)}
                className="clear-hotspot-filter-btn"
                title="Reset cluster filter"
              >
                ✕ Clear
              </button>
            </div>
          )}

          {selectedCrossAgency && (
            <div className="cross-agency-filter-banner">
              <div className="cross-agency-filter-info">
                <strong>⚡ Joint Intervention Required</strong>
                <span>({selectedCrossAgency.departments.map((d) => d.name).join(' & ')})</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCrossAgency(null)}
                className="clear-hotspot-filter-btn"
                title="Reset conflict filter"
              >
                ✕ Clear
              </button>
            </div>
          )}

          {loading ? (
            <div className="drawer-loading">
              <div className="spinner" />
              <p>Loading spatial points…</p>
            </div>
          ) : displayedIssues.length === 0 ? (
            <div className="drawer-empty">
              <p>No civic issues match your current filters.</p>
            </div>
          ) : (
            <div className="drawer-list">
              {displayedIssues.map((issue) => {
                const statusCfg = STATUS_CONFIG[issue.status] ?? { label: issue.status, color: '#6366f1', bg: '#eff6ff' }
                const isSelected = selectedIssue?.id === issue.id

                return (
                  <article
                    key={issue.id}
                    className={`drawer-card ${isSelected ? 'active-card' : ''}`}
                    onClick={() => handleSelectIssue(issue)}
                  >
                    <div className="drawer-card-top">
                      <span className="drawer-card-icon">{CATEGORY_ICONS[issue.category] ?? '📌'}</span>
                      <div className="drawer-card-headings">
                        <h4>{issue.title}</h4>
                        <span className="drawer-card-dept">{issue.department_name}</span>
                      </div>
                      <span
                        className="status-pill"
                        style={{ color: statusCfg.color, background: statusCfg.bg, borderColor: statusCfg.color }}
                      >
                        {statusCfg.label}
                      </span>
                    </div>

                    <div className="drawer-card-footer">
                      <span>👥 {issue.report_count} report{issue.report_count !== 1 ? 's' : ''}{issue.upvote_count > 0 ? ` · 👍 ${issue.upvote_count}` : ''}</span>
                      <Link to={`/track/${issue.id}`} className="drawer-card-link" onClick={(e) => e.stopPropagation()}>Track ↗</Link>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

export default MapView
