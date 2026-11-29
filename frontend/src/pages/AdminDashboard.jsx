import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { issueApi, adminApi, aiApi, wardApi, commentApi } from '../services/api'
import './AdminDashboard.css'

const STATUS_CONFIG = {
  OPEN:        { label: 'Open',        color: '#f59e0b', bg: '#fffbeb', icon: '🟡' },
  IN_PROGRESS: { label: 'In Progress', color: '#3b82f6', bg: '#eff6ff', icon: '🔵' },
  ON_HOLD:     { label: 'On Hold',     color: '#8b5cf6', bg: '#f5f3ff', icon: '🟣' },
  RESOLVED:    { label: 'Resolved',    color: '#10b981', bg: '#ecfdf5', icon: '🟢' },
  REJECTED:    { label: 'Rejected',    color: '#ef4444', bg: '#fef2f2', icon: '🔴' },
  REOPENED:    { label: 'Reopened',    color: '#f97316', bg: '#fff7ed', icon: '🟠' },
}

const CATEGORIES = [
  { value: '', label: 'All Categories' },
  { value: 'ROAD', label: 'Roads & Potholes' },
  { value: 'SANITATION', label: 'Sanitation' },
  { value: 'WATER', label: 'Water Supply' },
  { value: 'LIGHTING', label: 'Street Lighting' },
]

function getValidNextStatuses(currentStatus) {
  switch (currentStatus) {
    case 'OPEN':
      return [
        { value: 'IN_PROGRESS', label: 'Move to In Progress' },
        { value: 'REJECTED', label: 'Reject Issue' },
      ]
    case 'IN_PROGRESS':
      return [
        { value: 'RESOLVED', label: 'Mark as Resolved' },
        { value: 'ON_HOLD', label: 'Put On Hold' },
        { value: 'REJECTED', label: 'Reject Issue' },
      ]
    case 'ON_HOLD':
      return [
        { value: 'IN_PROGRESS', label: 'Resume to In Progress' },
        { value: 'REJECTED', label: 'Reject Issue' },
      ]
    case 'RESOLVED':
    case 'REJECTED':
      return [
        { value: 'REOPENED', label: 'Reopen Issue' },
      ]
    case 'REOPENED':
      return [
        { value: 'IN_PROGRESS', label: 'Move to In Progress' },
        { value: 'REJECTED', label: 'Reject Issue' },
      ]
    default:
      return []
  }
}

function AdminDashboard({ token, user, onAuthRequired }) {
  const [stats, setStats] = useState(null)
  const [officers, setOfficers] = useState([])
  const [departments, setDepartments] = useState([])
  const [wards, setWards] = useState([])
  const [hotspots, setHotspots] = useState([])

  const [issues, setIssues] = useState([])
  const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Filters
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [wardId, setWardId] = useState('')
  const [assignedToMeOnly, setAssignedToMeOnly] = useState(false)
  const [escalatedOnly, setEscalatedOnly] = useState(false)
  const [escalationScanning, setEscalationScanning] = useState(false)

  // View state: 'issues' | 'analytics'
  const [activeView, setActiveView] = useState('issues')
  const [analyticsData, setAnalyticsData] = useState(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(false)

  // System health & telemetry state
  const [systemMetrics, setSystemMetrics] = useState(null)
  const [metricsLoading, setMetricsLoading] = useState(false)

  // Disaster recovery state
  const [drOverview, setDrOverview] = useState(null)
  const [drLoading, setDrLoading] = useState(false)

  // Pilot launchpad state
  const [pilotSummary, setPilotSummary] = useState(null)
  const [pilotChecklist, setPilotChecklist] = useState(null)
  const [pilotCalibration, setPilotCalibration] = useState(null)
  const [pilotLoading, setPilotLoading] = useState(false)
  const [officerForm, setOfficerForm] = useState({
    name: '',
    email: '',
    departmentName: 'Road Department',
    memberRole: 'OFFICER',
  })
  const [provisioningOfficer, setProvisioningOfficer] = useState(false)
  const [importingGeoJson, setImportingGeoJson] = useState(false)
  const [geoJsonResult, setGeoJsonResult] = useState(null)

  // Diagnostic Drill State (Day 109)
  const [diagnosticReport, setDiagnosticReport] = useState(null)
  const [diagnosticLoading, setDiagnosticLoading] = useState(false)
  const [pilotSeeding, setPilotSeeding] = useState(false)

  // Workload saturation and cross-agency state
  const [workloadData, setWorkloadData] = useState(null)
  const [crossAgencyData, setCrossAgencyData] = useState(null)
  const [escalationPolicy, setEscalationPolicy] = useState(null)

  // Predictive SLA breach forecast state
  const [slaForecast, setSlaForecast] = useState(null)

  // Contractor quality index & fleet performance state
  const [contractorScorecard, setContractorScorecard] = useState(null)
  const [contractorLoading, setContractorLoading] = useState(false)
  const [contractorsList, setContractorsList] = useState([])
  const [crewContractorId, setCrewContractorId] = useState('')
  const [crewNameInput, setCrewNameInput] = useState('')
  const [crewNotesInput, setCrewNotesInput] = useState('')
  const [crewCostInput, setCrewCostInput] = useState('')
  const [crewSubmitting, setCrewSubmitting] = useState(false)

  // Webhooks management state
  const [webhooks, setWebhooks] = useState([])
  const [webhooksLoading, setWebhooksLoading] = useState(false)
  const [newWebhookName, setNewWebhookName] = useState('')
  const [newWebhookUrl, setNewWebhookUrl] = useState('')
  const [webhookSubmitting, setWebhookSubmitting] = useState(false)

  // Advisories management state
  const [advisories, setAdvisories] = useState([])
  const [advisoriesLoading, setAdvisoriesLoading] = useState(false)
  const [newAdvTitle, setNewAdvTitle] = useState('')
  const [newAdvMessage, setNewAdvMessage] = useState('')
  const [newAdvSeverity, setNewAdvSeverity] = useState('INFO')
  const [newAdvWardId, setNewAdvWardId] = useState('')
  const [newAdvCategory, setNewAdvCategory] = useState('GENERAL')
  const [newAdvExpiresHours, setNewAdvExpiresHours] = useState('48')
  const [advSubmitting, setAdvSubmitting] = useState(false)

  // Selected issue for triage / detail modal
  const [selectedIssueId, setSelectedIssueId] = useState(null)
  const [issueDetails, setIssueDetails] = useState(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [remediationAudit, setRemediationAudit] = useState(null)
  const [auditVerifying, setAuditVerifying] = useState(false)

  // Status transition form in modal
  const [targetStatus, setTargetStatus] = useState('')
  const [statusNote, setStatusNote] = useState('')
  const [statusSubmitting, setStatusSubmitting] = useState(false)

  // Assignment form in modal
  const [targetOfficerId, setTargetOfficerId] = useState('')
  const [assignmentNotes, setAssignmentNotes] = useState('')
  const [assignmentSubmitting, setAssignmentSubmitting] = useState(false)

  // Evidence upload form in modal
  const [evidenceImage, setEvidenceImage] = useState('')
  const [evidenceDesc, setEvidenceDesc] = useState('')
  const [evidenceSubmitting, setEvidenceSubmitting] = useState(false)

  // Official comment response form in modal
  const [adminComment, setAdminComment] = useState('')
  const [commentSubmitting, setCommentSubmitting] = useState(false)

  // Verify authentication
  useEffect(() => {
    if (!token) {
      onAuthRequired?.()
    }
  }, [token, onAuthRequired])

  // Load static lists (stats, officers, departments, wards, hotspots)
  useEffect(() => {
    if (!token || user?.role !== 'ADMIN') return

    adminApi.getStats(token)
      .then((res) => setStats(res?.data))
      .catch((err) => console.error('Failed to load stats:', err))

    adminApi.getOfficers(token)
      .then((res) => setOfficers(res?.data ?? []))
      .catch((err) => console.error('Failed to load officers:', err))

    adminApi.getDepartments()
      .then((res) => setDepartments(res?.data ?? []))
      .catch((err) => console.error('Failed to load departments:', err))

    wardApi.getAll()
      .then((res) => setWards(res?.data ?? []))
      .catch((err) => console.error('Failed to load wards:', err))

    issueApi.getHotspots({ days: 60, minIssues: 2 })
      .then((res) => setHotspots(res?.data?.hotspots ?? []))
      .catch((err) => console.error('Failed to load hotspots:', err))

    adminApi.getContractors({}, token)
      .then((res) => setContractorsList(res?.data?.contractors ?? []))
      .catch((err) => console.error('Failed to load contractors:', err))
  }, [token, user])

  // Helper to re-fetch issues (e.g. for pagination or after status change)
  const fetchIssues = useCallback(async (page = 1) => {
    if (!token || user?.role !== 'ADMIN') return

    setLoading(true)
    setError('')

    try {
      const res = await issueApi.getAll({
        page,
        limit: 15,
        search: search.trim() || undefined,
        category: category || undefined,
        status: status || undefined,
        department_id: departmentId || undefined,
        ward_id: wardId || undefined,
        assigned_to: assignedToMeOnly ? user?.id : undefined,
        is_escalated: escalatedOnly ? true : undefined,
        sortBy: 'id',
        order: 'desc',
      })

      const data = res?.data ?? {}
      setIssues(data.issues ?? [])
      setPagination(data.pagination ?? { page: 1, limit: 15, total: 0, totalPages: 1 })
    } catch (err) {
      setError(err.message || 'Failed to fetch issues.')
    } finally {
      setLoading(false)
    }
  }, [token, user, search, category, status, departmentId, wardId, assignedToMeOnly, escalatedOnly])

  const handleScanSla = async () => {
    setEscalationScanning(true)
    setError('')
    try {
      const res = await adminApi.scanSla(token)
      setNotice(`⚡ SLA Scan Completed: ${res?.data?.newlyEscalatedCount || 0} issues newly escalated out of ${res?.data?.totalScanned || 0} overdue tickets checked.`)
      fetchIssues(1)
      adminApi.getStats(token).then((r) => setStats(r?.data))
    } catch (err) {
      setError(err.message || 'Failed to execute SLA escalation scan.')
    } finally {
      setEscalationScanning(false)
    }
  }

  // Load issues when filter parameters change
  useEffect(() => {
    let active = true
    if (!token || user?.role !== 'ADMIN') return

    issueApi.getAll({
      page: 1,
      limit: 15,
      search: search.trim() || undefined,
      category: category || undefined,
      status: status || undefined,
      department_id: departmentId || undefined,
      sortBy: 'id',
      order: 'desc',
    })
      .then((res) => {
        if (!active) return
        const data = res?.data ?? {}
        setIssues(data.issues ?? [])
        setPagination(data.pagination ?? { page: 1, limit: 15, total: 0, totalPages: 1 })
        setError('')
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to fetch issues.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    loadSlaForecast()

    return () => { active = false }
  }, [token, user, search, category, status, departmentId, loadSlaForecast])

  // Load predictive SLA breach forecast
  const loadSlaForecast = useCallback(async () => {
    if (!token) return
    try {
      const res = await adminApi.getSlaForecast({ horizonHours: 12 }, token)
      if (res?.data) setSlaForecast(res.data)
    } catch (err) {
      console.error('Failed to load SLA forecast:', err)
    }
  }, [token])

  // Load municipal analytics & scoreboard
  const loadAnalytics = useCallback(async () => {
    if (!token) return
    setAnalyticsLoading(true)
    try {
      const res = await adminApi.getAnalytics(token)
      if (res?.data) {
        setAnalyticsData(res.data)
      }
      loadSlaForecast()
    } catch (err) {
      setError(err.message || 'Failed to load municipal analytics.')
    } finally {
      setAnalyticsLoading(false)
    }
  }, [token, loadSlaForecast])

  // Load municipal webhooks
  const loadWebhooks = useCallback(async () => {
    if (!token) return
    setWebhooksLoading(true)
    try {
      const res = await adminApi.getWebhooks(token)
      if (res?.data) setWebhooks(res.data)
    } catch (err) {
      setError(err.message || 'Failed to load webhooks.')
    } finally {
      setWebhooksLoading(false)
    }
  }, [token])

  // Load municipal platform health & telemetry metrics
  const loadSystemMetrics = useCallback(async () => {
    if (!token) return
    setMetricsLoading(true)
    try {
      const res = await adminApi.getSystemMetrics(token)
      if (res?.data) setSystemMetrics(res.data)
    } catch (err) {
      console.error('Failed to load system metrics:', err)
    } finally {
      setMetricsLoading(false)
    }
  }, [token])

  // Load disaster recovery status overview
  const loadDrOverview = useCallback(async () => {
    if (!token) return
    setDrLoading(true)
    try {
      const res = await adminApi.getBackups(token)
      if (res?.data) {
        setDrOverview(res.data.overview)
      }
    } catch (err) {
      console.error('Failed to load DR overview:', err)
    } finally {
      setDrLoading(false)
    }
  }, [token])

  // Trigger manual disaster recovery database snapshot
  async function handleTriggerBackup() {
    setDrLoading(true)
    try {
      const res = await adminApi.createBackup(token)
      setNotice(`✅ Backup snapshot created: ${res?.data?.filename || 'Snapshot stored'}`)
      await loadDrOverview()
    } catch (err) {
      alert(err.message || 'Failed to create backup snapshot.')
    } finally {
      setDrLoading(false)
    }
  }

  // Load pilot operational summary, readiness checklist & calibration telemetry
  const loadPilotSummary = useCallback(async () => {
    if (!token) return
    setPilotLoading(true)
    try {
      const [sumRes, chkRes, calRes] = await Promise.allSettled([
        adminApi.getPilotSummary(token),
        adminApi.getPilotChecklist(token),
        adminApi.getPilotCalibration(token),
      ])
      if (sumRes.status === 'fulfilled' && sumRes.value?.data) setPilotSummary(sumRes.value.data)
      if (chkRes.status === 'fulfilled' && chkRes.value?.data) setPilotChecklist(chkRes.value.data)
      if (calRes.status === 'fulfilled' && calRes.value?.data) setPilotCalibration(calRes.value.data)
    } catch (err) {
      console.error('Failed to load pilot summary:', err)
    } finally {
      setPilotLoading(false)
    }
  }, [token])

  // Bulk-provision a pilot department officer (Day 114/115)
  async function handleProvisionOfficer(e) {
    e.preventDefault()
    if (!token) return
    setProvisioningOfficer(true)
    try {
      const res = await adminApi.provisionPilotOfficers([officerForm], token)
      const data = res?.data
      setNotice(
        `Officer provisioned (${data?.provisionedCount || 0} created, ${data?.updatedCount || 0} updated).`
      )
      setOfficerForm({ name: '', email: '', departmentName: 'Road Department', memberRole: 'OFFICER' })
      await loadPilotSummary()
    } catch (err) {
      setError(err.message || 'Failed to provision pilot officer.')
    } finally {
      setProvisioningOfficer(false)
    }
  }

  // Upload and import municipal ward GeoJSON boundaries (Day 113/115)
  async function handleImportWardGeoJson(e) {
    const file = e.target.files?.[0]
    if (!file || !token) return
    setImportingGeoJson(true)
    setGeoJsonResult(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const res = await adminApi.importWardsGeoJson(parsed, token)
      setGeoJsonResult(res?.data || null)
      setNotice(
        `Ward GeoJSON imported: ${res?.data?.importedCount || 0} new, ${res?.data?.updatedCount || 0} updated.`
      )
      await loadPilotSummary()
    } catch (err) {
      setError(err.message || 'Invalid GeoJSON file or import failed.')
    } finally {
      setImportingGeoJson(false)
      e.target.value = ''
    }
  }

  // Trigger pilot ward re-seeding
  async function handleSeedPilot(force = false) {
    if (force && !window.confirm('Are you sure you want to re-seed the pilot ward? Existing pilot issues will be purged.')) {
      return
    }
    setPilotSeeding(true)
    try {
      const res = await adminApi.seedPilot({ force }, token)
      setNotice(res?.data?.message || 'Pilot scenarios initialized successfully.')
      await loadPilotSummary()
    } catch (err) {
      alert(err.message || 'Failed to seed pilot ward.')
    } finally {
      setPilotSeeding(false)
    }
  }

  // Generate and print official pilot sign-off certificate
  async function handlePrintPilotReport() {
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || '/api'
      const res = await fetch(`${baseUrl}/admin/pilot/report`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      })
      if (!res.ok) throw new Error('Failed to load pilot sign-off certificate')
      const html = await res.text()
      const printWin = window.open('', '_blank')
      if (printWin) {
        printWin.document.open()
        printWin.document.write(html)
        printWin.document.close()
      }
    } catch (err) {
      alert(err.message || 'Error generating pilot certificate')
    }
  }

  // Load department workload saturation and cross-agency conflict clusters
  const loadWorkloadAndCrossAgency = useCallback(async () => {
    if (!token) return
    try {
      const [wlRes, caRes, epRes] = await Promise.all([
        adminApi.getDepartmentWorkload(token),
        adminApi.getCrossAgencyClusters({}, token),
        adminApi.getEscalationPolicy(token)
      ])
      if (wlRes?.data) setWorkloadData(wlRes.data)
      if (caRes?.data) setCrossAgencyData(caRes.data)
      if (epRes?.data) setEscalationPolicy(epRes.data)
    } catch (err) {
      console.error('Failed to load workload or cross-agency telemetry:', err)
    }
  }, [token])

  // Load contractor quality scorecard and contractor directory
  const loadContractorData = useCallback(async () => {
    if (!token) return
    setContractorLoading(true)
    try {
      const [scRes, cListRes] = await Promise.all([
        adminApi.getContractorScorecard({}, token),
        adminApi.getContractors({}, token)
      ])
      if (scRes?.data) setContractorScorecard(scRes.data)
      if (cListRes?.data?.contractors) setContractorsList(cListRes.data.contractors)
    } catch (err) {
      console.error('Failed to load contractor scorecard:', err)
    } finally {
      setContractorLoading(false)
    }
  }, [token])

  // Dispatch field crew or contractor to an issue
  async function handleAssignCrewSubmit(e) {
    e.preventDefault()
    if (!selectedIssueId) return
    setCrewSubmitting(true)
    try {
      const res = await adminApi.assignCrew(selectedIssueId, {
        contractorId: crewContractorId ? Number(crewContractorId) : null,
        crewName: crewNameInput.trim() || undefined,
        remediationNotes: crewNotesInput.trim() || undefined,
        estimatedCost: crewCostInput ? Number(crewCostInput) : undefined
      }, token)
      setNotice(`👷 Field crew dispatched to Issue #${selectedIssueId}: ${res?.data?.assignedCrewName || 'Assigned'}`)
      setCrewContractorId('')
      setCrewNameInput('')
      setCrewNotesInput('')
      setCrewCostInput('')
      await loadIssueDetails(selectedIssueId)
      fetchIssues(pagination.page)
    } catch (err) {
      alert(err.message || 'Failed to dispatch field crew.')
    } finally {
      setCrewSubmitting(false)
    }
  }

  // Reassign grievance to department supervisor
  async function handleReassignSupervisor(issueId) {
    if (!window.confirm('Transfer this grievance to the Department Supervisory Engineer? Priority will be elevated.')) {
      return
    }
    try {
      const res = await adminApi.reassignToSupervisor(issueId, { reason: 'Manual supervisory transfer from control room' }, token)
      setNotice(`⚡ Grievance #${issueId} transferred to supervisor: ${res?.data?.supervisor?.name || 'Assigned'}`)
      await loadIssueDetails(issueId)
      fetchIssues(pagination.page)
    } catch (err) {
      alert(err.message || 'Failed to reassign to supervisor.')
    }
  }

  // Adjudicate Citizen Resolution Dispute
  async function handleAdjudicateDispute(issueId, decision) {
    const promptText = decision === 'REOPEN'
      ? 'Enter directive / instructions for second-pass remediation crew:'
      : 'Enter official municipal justification for upholding resolution:'
    const defaultText = decision === 'REOPEN'
      ? 'Reopened for secondary field verification and remediation.'
      : 'Inspected and confirmed resolved according to municipal engineering standards.'
    const justification = window.prompt(promptText, defaultText)
    if (justification === null) return

    try {
      await adminApi.adjudicateDispute(issueId, { decision, justification }, token)
      setNotice(`⚖️ Grievance #${issueId} dispute adjudicated: ${decision === 'REOPEN' ? 'Reopened for secondary crew' : 'Resolution upheld'}`)
      await loadIssueDetails(issueId)
      fetchIssues(pagination.page)
    } catch (err) {
      alert(err.message || 'Failed to adjudicate dispute.')
    }
  }

  // Handle Ward GeoJSON GIS Export
  async function handleExportWardsGeoJson() {
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || '/api'
      const res = await fetch(`${baseUrl}/public/wards/geojson`)
      if (!res.ok) throw new Error('Ward GeoJSON export failed')
      const blob = await res.blob()
      const downloadUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = downloadUrl
      a.download = `seefixit_wards_${new Date().toISOString().slice(0, 10)}.geojson`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setNotice('Municipal Ward Boundary GeoJSON exported successfully.')
    } catch (err) {
      setError(err.message || 'Failed to export Ward GeoJSON.')
    }
  }

  // Handle Executive Dossier Launch & Print (Day 109)
  async function handleOpenExecutiveDossier() {
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || '/api'
      const res = await fetch(`${baseUrl}/admin/export/executive-dossier`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) throw new Error('Failed to generate Executive Dossier.')
      const htmlText = await res.text()
      const printWindow = window.open('', '_blank')
      if (printWindow) {
        printWindow.document.write(htmlText)
        printWindow.document.close()
      } else {
        const blob = new Blob([htmlText], { type: 'text/html' })
        const url = URL.createObjectURL(blob)
        window.open(url, '_blank')
      }
      setNotice('Municipal Executive Audit Dossier generated successfully.')
    } catch (err) {
      setError(err.message || 'Failed to open Executive Dossier.')
    }
  }

  // Handle System Diagnostic Drill (Day 109)
  async function handleRunDiagnosticDrill() {
    if (!token) return
    setDiagnosticLoading(true)
    try {
      const res = await adminApi.runDiagnosticsDrill(token)
      if (res?.data) {
        setDiagnosticReport(res.data)
        setNotice(`🩺 System diagnostic drill completed: ${res.data.overallStatus}`)
      }
    } catch (err) {
      setError(err.message || 'Diagnostic drill failed.')
    } finally {
      setDiagnosticLoading(false)
    }
  }

  // Print official field dispatch work order
  async function handlePrintWorkOrder(issueId) {
    if (!issueId) return
    try {
      const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || '/api'
      const res = await fetch(`${baseUrl}/issues/${issueId}/work-order`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      })
      if (!res.ok) throw new Error('Failed to generate work order document')
      const html = await res.text()
      const printWin = window.open('', '_blank')
      if (printWin) {
        printWin.document.open()
        printWin.document.write(html)
        printWin.document.close()
      }
    } catch (err) {
      alert(err.message || 'Error generating work order')
    }
  }

  // Regulatory archival evaluation & execution
  async function handleArchiveCheck(dryRun = true) {
    try {
      const res = await adminApi.archiveResolved({ retentionDays: 180, dryRun }, token)
      if (dryRun) {
        if (res?.data?.eligibleForArchivalCount === 0) {
          alert('Archival Evaluation: No resolved complaints exceed the 180-day retention threshold.')
        } else {
          if (window.confirm(`Found ${res.data.eligibleForArchivalCount} resolved complaints older than 180 days. Proceed with regulatory archival?`)) {
            await handleArchiveCheck(false)
          }
        }
      } else {
        setNotice(res?.data?.message || 'Archival policy completed.')
        await loadAnalytics()
        await loadSystemMetrics()
      }
    } catch (err) {
      alert(err.message || 'Archival operation failed.')
    }
  }

  async function handleRegisterWebhook(e) {
    e.preventDefault()
    if (!newWebhookName.trim() || !newWebhookUrl.trim()) return
    setWebhookSubmitting(true)
    try {
      await adminApi.registerWebhook({
        name: newWebhookName.trim(),
        targetUrl: newWebhookUrl.trim(),
      }, token)
      setNewWebhookName('')
      setNewWebhookUrl('')
      setNotice('Municipal webhook registered successfully.')
      await loadWebhooks()
    } catch (err) {
      alert(err.message || 'Failed to register webhook.')
    } finally {
      setWebhookSubmitting(false)
    }
  }

  async function handleDeleteWebhook(id) {
    if (!window.confirm('Are you sure you want to delete this municipal webhook?')) return
    try {
      await adminApi.deleteWebhook(id, token)
      setNotice('Webhook deleted.')
      await loadWebhooks()
    } catch (err) {
      alert(err.message || 'Failed to delete webhook.')
    }
  }

  async function handleTestWebhook(id) {
    try {
      await adminApi.testWebhook(id, token)
      setNotice('Test ping dispatched. Check recipient server logs.')
      await loadWebhooks()
    } catch (err) {
      alert(err.message || 'Failed to dispatch test ping.')
    }
  }

  // Load municipal advisories
  const loadAdvisories = useCallback(async () => {
    if (!token) return
    setAdvisoriesLoading(true)
    try {
      const res = await adminApi.getAdvisories({ limit: 50 }, token)
      if (res?.data) setAdvisories(res.data)
    } catch (err) {
      setError(err.message || 'Failed to load advisories.')
    } finally {
      setAdvisoriesLoading(false)
    }
  }, [token])

  async function handleCreateAdvisory(e) {
    e.preventDefault()
    if (!newAdvTitle.trim() || !newAdvMessage.trim()) return
    setAdvSubmitting(true)
    try {
      const expiresAt = newAdvExpiresHours
        ? new Date(Date.now() + Number(newAdvExpiresHours) * 3600 * 1000).toISOString()
        : null

      await adminApi.createAdvisory({
        title: newAdvTitle.trim(),
        message: newAdvMessage.trim(),
        severity: newAdvSeverity,
        wardId: newAdvWardId ? Number(newAdvWardId) : null,
        category: newAdvCategory,
        expiresAt
      }, token)

      setNewAdvTitle('')
      setNewAdvMessage('')
      setNotice('Municipal advisory broadcasted successfully.')
      await loadAdvisories()
    } catch (err) {
      alert(err.message || 'Failed to publish advisory.')
    } finally {
      setAdvSubmitting(false)
    }
  }

  async function handleDeactivateAdvisory(id) {
    if (!window.confirm('Are you sure you want to deactivate and revoke this public advisory?')) return
    try {
      await adminApi.deactivateAdvisory(id, token)
      setNotice('Advisory revoked.')
      await loadAdvisories()
    } catch (err) {
      alert(err.message || 'Failed to deactivate advisory.')
    }
  }

  // Load selected issue detail for modal
  const loadIssueDetails = useCallback(async (id) => {
    if (!id || !token) return
    setDetailsLoading(true)
    try {
      const [res, auditRes] = await Promise.all([
        issueApi.getById(id, token),
        issueApi.getRemediationAudit(id, token).catch(() => null)
      ])
      setIssueDetails(res?.data)
      setRemediationAudit(auditRes?.data || null)
      const valid = getValidNextStatuses(res?.data?.issue?.status)
      setTargetStatus(valid[0]?.value || '')
      setStatusNote('')
      setTargetOfficerId(officers[0]?.id || '')
      setAssignmentNotes('')
      setEvidenceImage('')
      setEvidenceDesc('')
    } catch (err) {
      setError(err.message || 'Failed to load issue details.')
      setSelectedIssueId(null)
    } finally {
      setDetailsLoading(false)
    }
  }, [token, officers])

  function handleOpenTriage(issueId) {
    setSelectedIssueId(issueId)
    loadIssueDetails(issueId)
  }

  function handleCloseTriage() {
    setSelectedIssueId(null)
    setIssueDetails(null)
    setRemediationAudit(null)
  }

  // Handle Senior Inspector Remediation Sign-off
  async function handleVerifyRemediation(issueId, approved) {
    const promptText = approved
      ? 'Enter inspector verification notes / quality approval comments:'
      : 'Enter rejection reason / defect remediation deficiency directives:'
    const defaultText = approved
      ? 'Before-and-after photographic evidence formally inspected and compliant with municipal quality standards.'
      : 'Remediation work does not meet municipal durability specifications; defect persists.'
    const auditNotes = window.prompt(promptText, defaultText)
    if (auditNotes === null) return

    setAuditVerifying(true)
    try {
      await adminApi.verifyRemediation(issueId, { approved, auditNotes }, token)
      setNotice(`🔍 Remediation evidence ${approved ? 'approved' : 'rejected'} for Issue #${issueId}.`)
      await loadIssueDetails(issueId)
      fetchIssues(pagination.page)
    } catch (err) {
      alert(err.message || 'Failed to record remediation verification.')
    } finally {
      setAuditVerifying(false)
    }
  }

  // Handle Status Update
  async function handleStatusSubmit(e) {
    e.preventDefault()
    if (!targetStatus || !selectedIssueId) return

    setStatusSubmitting(true)
    setNotice('')

    try {
      await adminApi.updateStatus(selectedIssueId, {
        status: targetStatus,
        note: statusNote.trim() || undefined,
      }, token)

      setNotice(`Issue #${selectedIssueId} status updated to ${targetStatus}.`)
      await loadIssueDetails(selectedIssueId)
      fetchIssues(pagination.page)
      // refresh stats
      adminApi.getStats(token).then((res) => setStats(res?.data))
    } catch (err) {
      alert(err.message || 'Failed to update status.')
    } finally {
      setStatusSubmitting(false)
    }
  }

  // Handle Officer Assignment
  async function handleAssignmentSubmit(e) {
    e.preventDefault()
    if (!targetOfficerId || !selectedIssueId) return

    setAssignmentSubmitting(true)

    try {
      await adminApi.assignIssue(selectedIssueId, {
        assigned_to: Number(targetOfficerId),
        notes: assignmentNotes.trim() || undefined,
      }, token)

      setNotice(`Issue #${selectedIssueId} assigned successfully.`)
      await loadIssueDetails(selectedIssueId)
      fetchIssues(pagination.page)
    } catch (err) {
      alert(err.message || 'Failed to assign issue.')
    } finally {
      setAssignmentSubmitting(false)
    }
  }

  // Handle Evidence Upload
  async function handleEvidenceSubmit(e) {
    e.preventDefault()
    if (!evidenceImage.trim() || !selectedIssueId) return

    setEvidenceSubmitting(true)

    try {
      await adminApi.uploadEvidence(selectedIssueId, {
        image: evidenceImage.trim(),
        description: evidenceDesc.trim() || undefined,
      }, token)

      setNotice(`Resolution evidence added to Issue #${selectedIssueId}.`)
      setEvidenceImage('')
      setEvidenceDesc('')
      await loadIssueDetails(selectedIssueId)
    } catch (err) {
      alert(err.message || 'Failed to upload evidence.')
    } finally {
      setEvidenceSubmitting(false)
    }
  }

  // Handle AI Feedback submission
  async function handleAiFeedback(isAccurate) {
    if (!issueDetails?.aiAssessment?.id) return

    try {
      await aiApi.submitFeedback(selectedIssueId, {
        assessment_id: issueDetails.aiAssessment.id,
        is_accurate: isAccurate,
        feedback_notes: isAccurate ? 'Officer verified AI prediction as accurate.' : 'Officer flagged AI classification as inaccurate.'
      }, token)

      setNotice('AI evaluation feedback recorded.')
      loadIssueDetails(selectedIssueId)
    } catch (err) {
      alert(err.message || 'Failed to submit feedback.')
    }
  }

  // Handle Admin Official Comment Submission
  async function handleAdminCommentSubmit(e) {
    e.preventDefault()
    if (!adminComment.trim() || !selectedIssueId) return

    setCommentSubmitting(true)
    try {
      await commentApi.create(selectedIssueId, {
        comment: adminComment.trim()
      }, token)

      setNotice(`Official update posted to Issue #${selectedIssueId}.`)
      setAdminComment('')
      await loadIssueDetails(selectedIssueId)
    } catch (err) {
      alert(err.message || 'Failed to post official response.')
    } finally {
      setCommentSubmitting(false)
    }
  }

  // Handle CSV Export
  async function handleExportCsv() {
    try {
      const queryParams = new URLSearchParams()
      if (category) queryParams.append('category', category)
      if (status) queryParams.append('status', status)
      if (departmentId) queryParams.append('department_id', departmentId)

      const res = await fetch(`/api/admin/export/csv?${queryParams.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) throw new Error('Export failed')
      const blob = await res.blob()
      const downloadUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = downloadUrl
      a.download = `seefixit_export_${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setNotice('CSV data exported successfully.')
    } catch (err) {
      setError(err.message || 'Failed to export CSV.')
    }
  }

  // Handle GeoJSON GIS Export
  async function handleExportGeoJson() {
    try {
      const queryParams = new URLSearchParams()
      if (category) queryParams.append('category', category)
      if (status) queryParams.append('status', status)
      if (departmentId) queryParams.append('department_id', departmentId)

      const res = await fetch(`/api/admin/export/geojson?${queryParams.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) throw new Error('Export failed')
      const blob = await res.blob()
      const downloadUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = downloadUrl
      a.download = `seefixit_gis_${new Date().toISOString().slice(0, 10)}.geojson`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setNotice('GeoJSON GIS data exported successfully.')
    } catch (err) {
      setError(err.message || 'Failed to export GeoJSON.')
    }
  }

  if (user && user.role !== 'ADMIN') {
    return (
      <div className="admin-container">
        <div className="admin-error-banner">
          <h2>🔒 Access Restricted</h2>
          <p>You must be an administrator or municipal officer to access this management dashboard.</p>
          <Link to="/" className="button-primary">Return to Home</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="admin-container">
      {/* ── Title & Refresh ── */}
      <div className="admin-header">
        <div>
          <span className="admin-badge">MUNICIPAL OPERATIONS</span>
          <h1>Authority Management Portal</h1>
          <p>Triage, assign, track SLA, and verify civic issue resolution.</p>
        </div>
        <div className="admin-header-actions">
          <button
            onClick={handleScanSla}
            className="admin-escalate-btn"
            disabled={escalationScanning}
            title="Scan active issues and trigger formal supervisory escalations for breached SLAs"
          >
            {escalationScanning ? 'Scanning…' : '⚡ Escalate Overdue SLAs'}
          </button>
          <button
            onClick={() => { fetchIssues(pagination.page); adminApi.getStats(token).then(r => setStats(r?.data)) }}
            className="admin-refresh-btn"
          >
            🔄 Refresh Data
          </button>
        </div>
      </div>

      {notice && (
        <div className="admin-notice-bar" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice('')}>&times;</button>
        </div>
      )}

      {error && (
        <div className="admin-error-bar" role="alert">
          <span>{error}</span>
        </div>
      )}

      {/* ── Operations Stats Cards ── */}
      {stats?.totals && (
        <div className="stats-grid">
          <div className="stat-card">
            <span className="stat-label">Total Civic Issues</span>
            <span className="stat-number">{stats.totals.total_issues ?? 0}</span>
            <span className="stat-sub">{stats.totals.total_reports ?? 0} citizen reports</span>
          </div>
          <div className="stat-card stat-card-active">
            <span className="stat-label">Active / Pending</span>
            <span className="stat-number">{stats.totals.active_issues ?? 0}</span>
            <span className="stat-sub">Requires department action</span>
          </div>
          <div className="stat-card stat-card-resolved">
            <span className="stat-label">Resolved Issues</span>
            <span className="stat-number">{stats.totals.resolved_issues ?? 0}</span>
            <span className="stat-sub">Verified resolutions</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Active Officers</span>
            <span className="stat-number">{stats.totals.total_officers ?? 0}</span>
            <span className="stat-sub">Across {departments.length} departments</span>
          </div>
        </div>
      )}

      {/* ── SLA & Municipal Insights Bar ── */}
      {stats?.slaMetrics && (
        <div className="sla-insights-bar">
          <div className="sla-metric-pill">
            <span className="sla-pill-label">⚡ Active On-Schedule:</span>
            <strong className="sla-pill-value">{stats.slaMetrics.on_schedule ?? 0}</strong>
          </div>
          <div className="sla-metric-pill overdue-pill">
            <span className="sla-pill-label">🚨 Overdue Issues:</span>
            <strong className="sla-pill-value">{stats.slaMetrics.currently_overdue ?? 0} breached</strong>
          </div>
          <div className="sla-metric-pill">
            <span className="sla-pill-label">⏱️ Avg Resolution:</span>
            <strong className="sla-pill-value">
              {stats.slaMetrics.avg_resolution_hours ? `${stats.slaMetrics.avg_resolution_hours}h` : 'N/A'}
            </strong>
          </div>
          <div className="sla-metric-pill rating-pill">
            <span className="sla-pill-label">⭐ Citizen Rating:</span>
            <strong className="sla-pill-value">
              {stats.citizenSatisfaction?.average_rating ? `${stats.citizenSatisfaction.average_rating} / 5` : 'No reviews yet'}
            </strong>
          </div>
        </div>
      )}

      {/* ── Chronic Hotspots Alert Bar ── */}
      {hotspots.length > 0 && (
        <div className="chronic-hotspots-alert-bar">
          <div className="hotspots-alert-content">
            <div className="hotspots-alert-title">
              <span className="hotspot-badge-pulse">🔥</span>
              <strong>Systemic Failure Alerts: {hotspots.length} chronic hotspot{hotspots.length !== 1 ? 's' : ''} detected</strong>
            </div>
            <div className="hotspots-summary-chips">
              {hotspots.slice(0, 4).map((h) => (
                <div key={h.id} className={`hotspot-chip hotspot-chip-${h.chronicRisk.toLowerCase()}`}>
                  <span className="chip-cat">{h.primaryCategory}</span>
                  <span className="chip-count">{h.totalIssues} issues ({h.openIssues} open)</span>
                  <span className="chip-risk">{h.chronicRisk}</span>
                </div>
              ))}
            </div>
          </div>
          <Link to="/map" className="hotspots-map-link">
            Explore On Map 🗺️
          </Link>
        </div>
      )}

      {/* ── Operational Scope Tabs (All Complaints vs My Tasks vs Escalated) ── */}
      <div className="work-order-scope-tabs">
        <button
          type="button"
          className={`scope-tab ${!assignedToMeOnly && !escalatedOnly && activeView === 'issues' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('issues')
            setAssignedToMeOnly(false)
            setEscalatedOnly(false)
          }}
        >
          🌐 City-Wide Issues ({pagination.total})
        </button>
        <button
          type="button"
          className={`scope-tab ${assignedToMeOnly && activeView === 'issues' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('issues')
            setAssignedToMeOnly(true)
            setEscalatedOnly(false)
          }}
        >
          🎯 My Assigned Tasks
        </button>
        <button
          type="button"
          className={`scope-tab scope-tab-escalated ${escalatedOnly && activeView === 'issues' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('issues')
            setEscalatedOnly(true)
            setAssignedToMeOnly(false)
          }}
        >
          🚨 Escalated Grievances
        </button>
        <button
          type="button"
          className={`scope-tab scope-tab-analytics ${activeView === 'analytics' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('analytics')
            loadAnalytics()
            loadSystemMetrics()
            loadDrOverview()
            loadWorkloadAndCrossAgency()
          }}
        >
          📊 Ward & Dept Scoreboard
        </button>
        <button
          type="button"
          className={`scope-tab scope-tab-webhooks ${activeView === 'webhooks' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('webhooks')
            loadWebhooks()
          }}
        >
          🔌 Outbound Webhooks
        </button>
        <button
          type="button"
          className={`scope-tab scope-tab-advisories ${activeView === 'advisories' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('advisories')
            loadAdvisories()
          }}
        >
          📢 City Advisories
        </button>
        <button
          type="button"
          className={`scope-tab scope-tab-pilot ${activeView === 'pilot' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('pilot')
            loadPilotSummary()
          }}
        >
          🚀 Pilot Launchpad
        </button>
        <button
          type="button"
          className={`scope-tab scope-tab-contractors ${activeView === 'contractors' ? 'active' : ''}`}
          onClick={() => {
            setActiveView('contractors')
            loadContractorData()
          }}
        >
          🏗️ Contractor Scorecard
        </button>
      </div>

      {activeView === 'analytics' ? (
        <div className="analytics-view-container">
          {/* Header & Export Actions */}
          <div className="analytics-header-actions">
            <div>
              <h3>🏛️ Municipal Scoreboard & Operational Analytics</h3>
              <p>Cross-departmental SLA compliance, ward resolution rankings, and safety threat metrics.</p>
            </div>
            <div className="export-btn-group">
              <a
                href={`${import.meta.env.VITE_API_BASE_URL?.trim() || '/api'}/admin/export/csv`}
                target="_blank"
                rel="noreferrer"
                className="export-btn export-csv"
                title="Download full civic database in Open311 CSV format"
              >
                📥 Export CSV
              </a>
              <a
                href={`${import.meta.env.VITE_API_BASE_URL?.trim() || '/api'}/admin/export/geojson`}
                target="_blank"
                rel="noreferrer"
                className="export-btn export-geojson"
                title="Download spatial points in GeoJSON format"
              >
                🗺️ Export GeoJSON
              </a>
              <button
                type="button"
                className="export-btn refresh-btn"
                onClick={() => {
                  loadAnalytics()
                  loadSystemMetrics()
                  loadDrOverview()
                  loadWorkloadAndCrossAgency()
                }}
                disabled={analyticsLoading || metricsLoading}
              >
                {analyticsLoading || metricsLoading ? 'Refreshing…' : '🔄 Refresh Scoreboard'}
              </button>
            </div>
          </div>

          {analyticsLoading ? (
            <div className="table-loading">
              <div className="spinner" />
              <p>Aggregating municipal telemetry…</p>
            </div>
          ) : analyticsData ? (
            <div className="analytics-sections-stack">
              {/* 1. Ward Performance Scoreboard */}
              <div className="analytics-section-card">
                <div className="section-card-header">
                  <h4>🏛️ Municipal Ward Performance Scoreboard</h4>
                  <span>Ranked across city administrative zones</span>
                </div>
                <div className="admin-table-container">
                  <table className="admin-table scoreboard-table">
                    <thead>
                      <tr>
                        <th>Ward Code</th>
                        <th>Ward Name</th>
                        <th>Zone</th>
                        <th>Total</th>
                        <th>Active</th>
                        <th>Resolved</th>
                        <th>Escalated</th>
                        <th>MTTR (Hrs)</th>
                        <th>Endorsements</th>
                        <th>Resolution Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analyticsData.wardScoreboard?.map((w) => (
                        <tr key={w.ward_id}>
                          <td><strong>{w.ward_number}</strong></td>
                          <td>{w.ward_name}</td>
                          <td><span className="zone-pill">{w.zone_name}</span></td>
                          <td>{w.total_issues}</td>
                          <td><span className="active-count">{w.active_issues}</span></td>
                          <td><span className="resolved-count">{w.resolved_issues}</span></td>
                          <td>
                            {w.escalated_issues > 0 ? (
                              <span className="escalated-pill">⚡ {w.escalated_issues}</span>
                            ) : (
                              <span className="clean-pill">0</span>
                            )}
                          </td>
                          <td>{w.avg_resolution_hours ? `${w.avg_resolution_hours}h` : '—'}</td>
                          <td>👍 {w.total_upvotes || 0}</td>
                          <td>
                            <div className="resolution-rate-cell">
                              <span>{w.resolution_rate_percent || 0}%</span>
                              <div className="rate-bar-track">
                                <div
                                  className="rate-bar-fill"
                                  style={{ width: `${Math.min(100, w.resolution_rate_percent || 0)}%` }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 2. Department MTTR & SLA Compliance */}
              <div className="analytics-section-card">
                <div className="section-card-header">
                  <h4>⚡ Department SLA Compliance & Mean Time To Resolve (MTTR)</h4>
                </div>
                <div className="admin-table-container">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Department</th>
                        <th>Total Handled</th>
                        <th>Resolved Within SLA</th>
                        <th>SLA Breached</th>
                        <th>Currently Overdue</th>
                        <th>Avg Resolution (MTTR)</th>
                        <th>SLA Compliance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analyticsData.departments?.map((d) => {
                        const compliance = d.resolved_count > 0
                          ? Math.round((d.resolved_within_sla / d.resolved_count) * 100)
                          : 100
                        return (
                          <tr key={d.department_id}>
                            <td><strong>{d.department_name}</strong></td>
                            <td>{d.total_issues}</td>
                            <td><span className="resolved-count">{d.resolved_within_sla}</span></td>
                            <td><span className="breached-count">{d.resolved_breached_sla}</span></td>
                            <td>
                              {d.overdue_active > 0 ? (
                                <span className="escalated-pill">⚠️ {d.overdue_active}</span>
                              ) : (
                                <span className="clean-pill">0</span>
                              )}
                            </td>
                            <td>{d.avg_resolution_hours ? `${d.avg_resolution_hours} hrs` : 'N/A'}</td>
                            <td>
                              <span className={`compliance-tag ${compliance >= 80 ? 'good' : compliance >= 60 ? 'fair' : 'poor'}`}>
                                {compliance}% SLA Met
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 2b. Predictive SLA Breach Horizon Forecaster */}
              {slaForecast && (
                <div className="analytics-section-card forecast-horizon-card">
                  <div className="section-card-header">
                    <h4>⏱️ Predictive SLA Breach Horizon Forecaster (Next {slaForecast.forecastHorizonHours || 12} Hours)</h4>
                    <span>Proactive early-warning telemetry before breach fines and citizen escalation</span>
                  </div>
                  <div className="forecast-summary-bar">
                    <div className="forecast-stat-chip chip-at-risk">
                      <span className="chip-number">{slaForecast.summary?.atRiskCount || 0}</span>
                      <span className="chip-label">Imminent Breach (&lt;12h)</span>
                    </div>
                    <div className="forecast-stat-chip chip-breached">
                      <span className="chip-number">{slaForecast.summary?.alreadyBreachedCount || 0}</span>
                      <span className="chip-label">Already Overdue</span>
                    </div>
                    <div className="forecast-stat-chip chip-safe">
                      <span className="chip-number">{slaForecast.summary?.safeCount || 0}</span>
                      <span className="chip-label">Safe Horizon</span>
                    </div>
                  </div>

                  {slaForecast.atRiskIssues?.length > 0 && (
                    <div className="admin-table-container forecast-table-container">
                      <table className="admin-table forecast-table">
                        <thead>
                          <tr>
                            <th>Grievance ID</th>
                            <th>Title</th>
                            <th>Department</th>
                            <th>Ward</th>
                            <th>Priority</th>
                            <th>Hours Left</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {slaForecast.atRiskIssues.slice(0, 10).map((issue) => (
                            <tr key={issue.id}>
                              <td><strong>#{issue.id}</strong></td>
                              <td>{issue.title}</td>
                              <td>{issue.department_name}</td>
                              <td>{issue.ward_name || 'N/A'}</td>
                              <td>
                                <span className={`priority-tag ${Number(issue.priority_score) >= 70 ? 'high' : 'medium'}`}>
                                  {issue.priority_score}/100
                                </span>
                              </td>
                              <td>
                                <span className="countdown-pill-warning">
                                  ⏳ {issue.hoursRemaining}h remaining
                                </span>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="btn-inspect-forecast"
                                  onClick={() => setSelectedIssueId(issue.id)}
                                >
                                  Inspect &amp; Dispatch
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 3. Safety Hazards & Citizen Trust Grid */}
              <div className="analytics-dual-grid">
                {analyticsData.hazards && (
                  <div className="analytics-card-mini">
                    <h4>⚠️ Critical Safety Threat Matrix</h4>
                    <div className="hazard-stat-row">
                      <span>Total Identified Hazards:</span>
                      <strong>{analyticsData.hazards.total_hazards || 0}</strong>
                    </div>
                    <div className="hazard-stat-row">
                      <span>Active Unresolved Hazards:</span>
                      <strong className="text-danger">{analyticsData.hazards.active_hazards || 0}</strong>
                    </div>
                    <div className="hazard-breakdown">
                      <span className="hazard-chip">⚡ Electrical: {analyticsData.hazards.electrical_hazards || 0}</span>
                      <span className="hazard-chip">🚧 Road Collapse: {analyticsData.hazards.structural_hazards || 0}</span>
                      <span className="hazard-chip">☣️ Public Health: {analyticsData.hazards.health_hazards || 0}</span>
                    </div>
                  </div>
                )}

                {analyticsData.satisfaction && (
                  <div className="analytics-card-mini">
                    <h4>⭐ Citizen Trust & Satisfaction Index</h4>
                    <div className="csat-score-header">
                      <span className="csat-number">{analyticsData.satisfaction.average_rating || '5.0'}</span>
                      <div className="csat-meta">
                        <span className="csat-stars">{'★'.repeat(Math.round(Number(analyticsData.satisfaction.average_rating) || 5))}</span>
                        <span className="csat-total">Based on {analyticsData.satisfaction.total_reviews || 0} citizen reviews</span>
                      </div>
                    </div>
                    <div className="csat-breakdown-bars">
                      <div className="csat-bar-row">
                        <span>5 Stars:</span>
                        <span>{analyticsData.satisfaction.five_star || 0}</span>
                      </div>
                      <div className="csat-bar-row">
                        <span>4 Stars:</span>
                        <span>{analyticsData.satisfaction.four_star || 0}</span>
                      </div>
                      <div className="csat-bar-row">
                        <span>3 Stars:</span>
                        <span>{analyticsData.satisfaction.three_star || 0}</span>
                      </div>
                      <div className="csat-bar-row">
                        <span>≤ 2 Stars (Disputed):</span>
                        <span className="text-danger">{analyticsData.satisfaction.low_star || 0}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 3b. Department Capacity & Workload Saturation Engine */}
              {workloadData && (
                <div className="analytics-section-card workload-saturation-card">
                  <div className="section-card-header">
                    <h4>🏗️ Municipal Workload Saturation & Capacity Telemetry</h4>
                    <span>Real-time queue depth, resolution velocity, and contractor team allocation</span>
                  </div>

                  <div className="workload-summary-grid">
                    <div className="workload-summary-tile">
                      <span className="workload-tile-val">{workloadData.summary?.totalActiveBacklog || 0}</span>
                      <span className="workload-tile-lbl">Active System Backlog</span>
                    </div>
                    <div className="workload-summary-tile">
                      <span className="workload-tile-val">{workloadData.summary?.systemThroughputPerDay || 0} / day</span>
                      <span className="workload-tile-lbl">System Resolution Velocity</span>
                    </div>
                    <div className="workload-summary-tile">
                      <span className="workload-tile-val">{workloadData.summary?.averageCapacitySaturation || 0}%</span>
                      <span className="workload-tile-lbl">Average Team Saturation</span>
                    </div>
                    <div className="workload-summary-tile highlight">
                      <span className="workload-tile-val">{workloadData.summary?.mostPressuredDepartment || 'Optimal'}</span>
                      <span className="workload-tile-lbl">Most Pressured Division</span>
                    </div>
                  </div>

                  <div className="admin-table-container">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Department</th>
                          <th>Active Backlog</th>
                          <th>Escalated</th>
                          <th>Capacity Saturation</th>
                          <th>Velocity</th>
                          <th>Est. Clear Time</th>
                          <th>Operational Directive</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workloadData.departments?.map((dept) => (
                          <tr key={dept.departmentId}>
                            <td><strong>{dept.departmentName}</strong></td>
                            <td><span className="badge badge-info">{dept.activeBacklog} active</span></td>
                            <td>
                              {dept.escalatedCount > 0 ? (
                                <span className="escalated-pill">🚨 {dept.escalatedCount}</span>
                              ) : (
                                <span className="clean-pill">0</span>
                              )}
                            </td>
                            <td style={{ minWidth: '150px' }}>
                              <div className="saturation-bar-track">
                                <div
                                  className={`saturation-bar-fill fill-${dept.riskTier.toLowerCase()}`}
                                  style={{ width: `${dept.saturationPercentage}%` }}
                                />
                              </div>
                              <span className={`saturation-pct-label text-${dept.riskTier.toLowerCase()}`}>
                                {dept.saturationPercentage}% ({dept.riskTier})
                              </span>
                            </td>
                            <td>{dept.velocityPerDay} / day</td>
                            <td><strong>{dept.estDaysToClear} days</strong></td>
                            <td>
                              <span className="directive-note">{dept.recommendation}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="escalation-policy-bar">
                    <div className="policy-info">
                      <strong>⚙️ Statutory SLA Escalation Policy:</strong>{' '}
                      <span>Level 1: {escalationPolicy?.level1ThresholdMultiplier || 1.0}× SLA</span> &bull;{' '}
                      <span>Level 2 (Critical): {escalationPolicy?.level2ThresholdMultiplier || 2.0}× SLA</span> &bull;{' '}
                      <span>Auto-Reassign to Supervisor: <span className="badge badge-success">{escalationPolicy?.autoReassignOnLevel2 ? 'ACTIVE' : 'DISABLED'}</span></span> &bull;{' '}
                      <span>Priority Boost: +{escalationPolicy?.priorityScoreBoost || 10}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* 3c. Multi-Agency Infrastructure Conflict Clusters */}
              {crossAgencyData && crossAgencyData.clusters?.length > 0 && (
                <div className="analytics-section-card cross-agency-card">
                  <div className="section-card-header">
                    <h4>🌐 Multi-Agency Chronic Infrastructure Conflicts ({crossAgencyData.totalClusters} Detected)</h4>
                    <span>Spatial intersection of co-located defect clusters across distinct departments requiring joint remediation</span>
                  </div>

                  <div className="cross-agency-clusters-grid">
                    {crossAgencyData.clusters.map((cluster) => (
                      <div key={cluster.id} className="cross-agency-cluster-tile">
                        <div className="cluster-header">
                          <span className="badge badge-danger">⚡ Joint Priority: {cluster.jointPriorityScore}/100</span>
                          <span className="cluster-radius">Within {cluster.radiusMeters}m radius</span>
                        </div>
                        <div className="cluster-depts-involved">
                          <strong>Agencies Involved:</strong>{' '}
                          {cluster.departments.map((d) => (
                            <span key={d.id} className="cluster-dept-tag">{d.name}</span>
                          ))}
                        </div>
                        <div className="cluster-directive">
                          <strong>Coordinated Directive:</strong> {cluster.directive}
                        </div>
                        <div className="cluster-issues-preview">
                          {cluster.issues.map((iss) => (
                            <div key={iss.id} className="cluster-issue-row">
                              <span>#{iss.id} {iss.categoryIcon} {iss.title.slice(0, 50)}…</span>
                              <span className={`status-badge status-${iss.status.toLowerCase()}`}>{iss.status}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 4. Municipal System Health & Resource Monitor */}
              <div className="system-monitor-card">
                <div className="section-card-header">
                  <h4>🖥️ Municipal Platform Telemetry & Data Retention</h4>
                  <span>Resource consumption, connection telemetry & archival compliance</span>
                </div>
                {systemMetrics ? (
                  <>
                    <div className="metrics-tiles-grid">
                      <div className="metric-tile">
                        <div className="metric-tile-label">Node Process Memory</div>
                        <div className="metric-tile-value">{systemMetrics.process?.memory?.heapUsedMB} MB</div>
                        <div className="metric-tile-sub">Heap Total: {systemMetrics.process?.memory?.heapTotalMB} MB | RSS: {systemMetrics.process?.memory?.rssMB} MB</div>
                      </div>
                      <div className="metric-tile">
                        <div className="metric-tile-label">Database Pool Status</div>
                        <div className="metric-tile-value">{systemMetrics.database?.pool?.idleCount} Idle / {systemMetrics.database?.pool?.totalCount} Total</div>
                        <div className="metric-tile-sub">Engine: {systemMetrics.database?.version || 'PostgreSQL'}</div>
                      </div>
                      <div className="metric-tile">
                        <div className="metric-tile-label">System-Wide Records</div>
                        <div className="metric-tile-value">{systemMetrics.entityCounts?.activeIssues} Active</div>
                        <div className="metric-tile-sub">{systemMetrics.entityCounts?.archivedIssues || 0} Archived | {systemMetrics.entityCounts?.totalReports || 0} Reports</div>
                      </div>
                      <div className="metric-tile">
                        <div className="metric-tile-label">SLA Compliance Rate</div>
                        <div className="metric-tile-value">{systemMetrics.performance?.slaCompliancePercentage}%</div>
                        <div className="metric-tile-sub">{systemMetrics.performance?.resolvedWithinSla} of {systemMetrics.performance?.totalResolvedIssues} resolved within SLA</div>
                      </div>
                    </div>
                    <div className="archival-action-bar">
                      <div className="archival-info">
                        <strong>Regulatory Data Retention Policy:</strong> Resolving records older than 180 days are securely archived out of high-velocity operational feeds while maintaining permanent audit logs.
                      </div>
                      <button
                        type="button"
                        className="btn-archive-evaluate"
                        onClick={() => handleArchiveCheck(true)}
                      >
                        📦 Evaluate 180-Day Regulatory Archival
                      </button>
                    </div>
                    <div className="dr-readiness-bar">
                      <div className="dr-info">
                        <strong>Disaster Recovery Status:</strong>{' '}
                        <span className="badge badge-success">Optimal & Protected</span> &bull;{' '}
                        <span>{drOverview?.totalSnapshots || 0} Snapshot(s) Available</span>
                        {drOverview?.latestSnapshot && (
                          <span className="dr-checksum-tag">
                            SHA-256: {drOverview.latestSnapshot.checksumSha256?.slice(0, 16)}…
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn-trigger-backup"
                        onClick={handleTriggerBackup}
                        disabled={drLoading}
                      >
                        💾 Trigger Database Snapshot
                      </button>
                    </div>

                    {/* Day 109: System Diagnostic Drill Bar */}
                    <div className="diagnostic-drill-bar">
                      <div className="dr-info">
                        <strong>Subsystem Diagnostic Status:</strong>{' '}
                        {diagnosticReport ? (
                          <span className={`badge ${diagnosticReport.overallStatus === 'OPERATIONAL_GRADE_A' ? 'badge-success' : 'badge-warning'}`}>
                            {diagnosticReport.overallStatus} ({diagnosticReport.totalDurationMs}ms)
                          </span>
                        ) : (
                          <span className="badge badge-secondary">Ready to evaluate</span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn-run-diagnostics"
                        onClick={handleRunDiagnosticDrill}
                        disabled={diagnosticLoading}
                      >
                        {diagnosticLoading ? '🩺 Probing Subsystems…' : '🩺 Run System Diagnostic Drill'}
                      </button>
                    </div>

                    {diagnosticReport && diagnosticReport.checks && (
                      <div className="diagnostic-checks-grid">
                        {Object.entries(diagnosticReport.checks).map(([key, check]) => (
                          <div key={key} className={`diagnostic-check-card status-${(check.status || 'healthy').toLowerCase()}`}>
                            <div className="diagnostic-check-header">
                              <span className="diagnostic-check-name">{check.name}</span>
                              <span className={`diagnostic-pill pill-${(check.status || 'healthy').toLowerCase()}`}>
                                {check.status} {check.latencyMs !== undefined ? `(${check.latencyMs}ms)` : ''}
                              </span>
                            </div>
                            {check.details && (
                              <div className="diagnostic-check-details">
                                {Object.entries(check.details).map(([dKey, dVal]) => (
                                  <span key={dKey}><strong>{dKey}:</strong> {String(dVal)} </span>
                                ))}
                              </div>
                            )}
                            {check.error && (
                              <div className="diagnostic-check-error">⚠️ {check.error}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="admin-empty">Telemetry metrics loading or unavailable.</p>
                )}
              </div>
            </div>
          ) : (
            <p className="admin-empty">No municipal analytics data available.</p>
          )}
        </div>
      ) : activeView === 'webhooks' ? (
        <div className="webhooks-view-container">
          <div className="analytics-header-actions">
            <div>
              <h3>🔌 Municipal Outbound Webhook Integration Hub</h3>
              <p>Real-time event broadcasting to third-party city dashboards, SCADA monitoring, and emergency response teams.</p>
            </div>
            <button
              type="button"
              className="refresh-analytics-btn"
              onClick={loadWebhooks}
              disabled={webhooksLoading}
            >
              {webhooksLoading ? 'Refreshing…' : '🔄 Refresh Webhooks'}
            </button>
          </div>

          {/* Webhook Registration Form */}
          <div className="webhook-register-card">
            <h4>➕ Register New Outbound Integration Endpoint</h4>
            <p>Subscribed to: <code>ISSUE_CREATED</code>, <code>ISSUE_ESCALATED</code>, <code>ISSUE_RESOLVED</code> with HMAC-SHA256 signature.</p>
            <form onSubmit={handleRegisterWebhook} className="webhook-form-inline">
              <div className="webhook-form-field">
                <label htmlFor="webhook-name">Integration Name</label>
                <input
                  id="webhook-name"
                  type="text"
                  placeholder="e.g., PWD Central Dispatcher"
                  value={newWebhookName}
                  onChange={(e) => setNewWebhookName(e.target.value)}
                  required
                />
              </div>
              <div className="webhook-form-field">
                <label htmlFor="webhook-url">Target Endpoint URL (HTTPS)</label>
                <input
                  id="webhook-url"
                  type="url"
                  placeholder="https://api.pwd.gov.in/webhooks/seefixit"
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                  required
                />
              </div>
              <button
                type="submit"
                className="webhook-submit-btn"
                disabled={webhookSubmitting}
              >
                {webhookSubmitting ? 'Registering…' : '➕ Register Webhook'}
              </button>
            </form>
          </div>

          {/* Webhooks List Table */}
          <div className="webhooks-table-container">
            <h4>📡 Registered Integration Endpoints ({webhooks.length})</h4>
            {webhooks.length === 0 ? (
              <p className="admin-empty">No municipal webhooks registered yet. Add an endpoint above to begin broadcasting live events.</p>
            ) : (
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Integration Name</th>
                    <th>Target URL</th>
                    <th>Subscribed Events</th>
                    <th>Deliveries</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {webhooks.map((wh) => (
                    <tr key={wh.id}>
                      <td><strong>{wh.name}</strong></td>
                      <td><code>{wh.target_url}</code></td>
                      <td>
                        <span className="badge badge-info">
                          {Array.isArray(wh.events) ? wh.events.join(', ') : 'All Events'}
                        </span>
                      </td>
                      <td>
                        <span>{wh.successful_deliveries || 0} / {wh.total_deliveries || 0} ok</span>
                      </td>
                      <td>
                        <span className="badge badge-success">Active</span>
                      </td>
                      <td>
                        <div className="webhook-action-btn-group">
                          <button
                            type="button"
                            className="webhook-test-btn"
                            onClick={() => handleTestWebhook(wh.id)}
                            title="Send live HMAC-signed test event"
                          >
                            ⚡ Test Ping
                          </button>
                          <button
                            type="button"
                            className="webhook-delete-btn"
                            onClick={() => handleDeleteWebhook(wh.id)}
                            title="Remove integration"
                          >
                            🗑️ Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : activeView === 'advisories' ? (
        <div className="advisories-view-container">
          <div className="analytics-header-actions">
            <div>
              <h3>📢 Municipal Public Advisory & Emergency Broadcast Center</h3>
              <p>Issue live citizen advisories, severe weather warnings, water supply shutdowns, and road diversion bulletins.</p>
            </div>
            <button
              type="button"
              className="refresh-analytics-btn"
              onClick={loadAdvisories}
              disabled={advisoriesLoading}
            >
              {advisoriesLoading ? 'Refreshing…' : '🔄 Refresh Advisories'}
            </button>
          </div>

          {/* Broadcast Form */}
          <div className="advisory-publish-card">
            <h4>➕ Broadcast New Public Civic Advisory</h4>
            <form onSubmit={handleCreateAdvisory} className="advisory-form-grid">
              <div className="advisory-form-field">
                <label htmlFor="adv-title">Advisory Headline / Title</label>
                <input
                  id="adv-title"
                  type="text"
                  placeholder="e.g. Major Water Pipeline Maintenance in Koramangala"
                  value={newAdvTitle}
                  onChange={(e) => setNewAdvTitle(e.target.value)}
                  required
                />
              </div>

              <div className="advisory-form-row-3">
                <div className="advisory-form-field">
                  <label htmlFor="adv-severity">Urgency Severity</label>
                  <select
                    id="adv-severity"
                    value={newAdvSeverity}
                    onChange={(e) => setNewAdvSeverity(e.target.value)}
                  >
                    <option value="INFO">ℹ️ General Municipal Notice</option>
                    <option value="WARNING">⚠️ Warning / Disruption Alert</option>
                    <option value="EMERGENCY">🚨 Critical Emergency Advisory</option>
                  </select>
                </div>

                <div className="advisory-form-field">
                  <label htmlFor="adv-ward">Target Jurisdiction</label>
                  <select
                    id="adv-ward"
                    value={newAdvWardId}
                    onChange={(e) => setNewAdvWardId(e.target.value)}
                  >
                    <option value="">🌐 City-Wide (All Citizens)</option>
                    {wards.map((w) => (
                      <option key={w.id} value={w.id}>{w.ward_number}: {w.name}</option>
                    ))}
                  </select>
                </div>

                <div className="advisory-form-field">
                  <label htmlFor="adv-expires">Broadcast Validity</label>
                  <select
                    id="adv-expires"
                    value={newAdvExpiresHours}
                    onChange={(e) => setNewAdvExpiresHours(e.target.value)}
                  >
                    <option value="12">12 Hours</option>
                    <option value="24">24 Hours (1 Day)</option>
                    <option value="48">48 Hours (2 Days)</option>
                    <option value="72">72 Hours (3 Days)</option>
                    <option value="168">7 Days</option>
                    <option value="">Permanent / Until Revoked</option>
                  </select>
                </div>

                <div className="advisory-form-field">
                  <label htmlFor="adv-category">Advisory Category</label>
                  <select
                    id="adv-category"
                    value={newAdvCategory}
                    onChange={(e) => setNewAdvCategory(e.target.value)}
                  >
                    <option value="GENERAL">General Notice</option>
                    <option value="WEATHER">Monsoon / Severe Weather</option>
                    <option value="WATER">Water Supply &amp; Leakage</option>
                    <option value="ROAD">Roadways &amp; Closures</option>
                    <option value="LIGHTING">Power &amp; Street Lighting</option>
                    <option value="SANITATION">Public Sanitation</option>
                  </select>
                </div>
              </div>

              <div className="advisory-form-field">
                <label htmlFor="adv-message">Detailed Citizen Bulletin</label>
                <textarea
                  id="adv-message"
                  rows={3}
                  placeholder="Provide precise details, affected streets, emergency hotlines, and expected restoration timeline."
                  value={newAdvMessage}
                  onChange={(e) => setNewAdvMessage(e.target.value)}
                  required
                />
              </div>

              <button
                type="submit"
                className="advisory-publish-btn"
                disabled={advSubmitting}
              >
                {advSubmitting ? 'Broadcasting…' : '📢 Broadcast Public Advisory'}
              </button>
            </form>
          </div>

          {/* Advisories Table */}
          <div className="advisories-table-container">
            <h4>📡 Active & Archived Bulletins ({advisories.length})</h4>
            {advisories.length === 0 ? (
              <p className="admin-empty">No municipal advisories published yet.</p>
            ) : (
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Headline</th>
                    <th>Jurisdiction</th>
                    <th>Expires</th>
                    <th>Status</th>
                    <th>Published By</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {advisories.map((adv) => (
                    <tr key={adv.id}>
                      <td>
                        <span className={`advisory-tag severity-${adv.severity.toLowerCase()}`}>
                          {adv.severity === 'EMERGENCY' ? '🚨 Emergency' : adv.severity === 'WARNING' ? '⚠️ Warning' : 'ℹ️ Info'}
                        </span>
                      </td>
                      <td>
                        <strong>{adv.title}</strong>
                        <div className="advisory-msg-preview">{adv.message.slice(0, 100)}{adv.message.length > 100 ? '…' : ''}</div>
                      </td>
                      <td>{adv.ward_name ? `${adv.ward_number} - ${adv.ward_name}` : '🌐 City-Wide'}</td>
                      <td>{adv.expires_at ? new Date(adv.expires_at).toLocaleDateString() : 'Permanent'}</td>
                      <td>
                        <span className={`badge ${adv.is_active ? 'badge-success' : 'badge-secondary'}`}>
                          {adv.is_active ? 'Active Broadcast' : 'Revoked / Expired'}
                        </span>
                      </td>
                      <td>{adv.created_by_name || 'Admin'}</td>
                      <td>
                        {adv.is_active && (
                          <button
                            type="button"
                            className="btn-revoke-advisory"
                            onClick={() => handleDeactivateAdvisory(adv.id)}
                            title="Deactivate and revoke broadcast"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : activeView === 'pilot' ? (
        <div className="pilot-view-container">
          <div className="analytics-header-actions">
            <div>
              <h3>🚀 Municipal Pilot Launchpad & Governance Sign-off</h3>
              <p>Operational readiness scorecard and field deployment validation for <strong>{pilotSummary?.ward?.number}: {pilotSummary?.ward?.name} ({pilotSummary?.ward?.zone})</strong>.</p>
            </div>
            <div className="scoreboard-export-group">
              <button
                type="button"
                className="export-btn"
                onClick={handlePrintPilotReport}
              >
                🖨️ Official Sign-off Certificate
              </button>
              <button
                type="button"
                className="export-btn refresh-btn"
                onClick={() => handleSeedPilot(true)}
                disabled={pilotSeeding}
              >
                {pilotSeeding ? 'Deploying…' : '🔄 Reseed Pilot Scenarios'}
              </button>
              <button
                type="button"
                className="export-btn refresh-btn"
                onClick={loadPilotSummary}
                disabled={pilotLoading}
              >
                {pilotLoading ? 'Refreshing…' : '🔄 Refresh Data'}
              </button>
            </div>
          </div>

          {/* Pilot KPI Tiles */}
          <div className="metrics-tiles-grid" style={{ marginBottom: '1.5rem' }}>
            <div className="metric-tile">
              <div className="metric-tile-label">Target Jurisdiction</div>
              <div className="metric-tile-value">{pilotSummary?.ward?.name || 'Koramangala'}</div>
              <div className="metric-tile-sub">{pilotSummary?.ward?.number} &bull; {pilotSummary?.ward?.zone}</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile-label">SLA Compliance Rate</div>
              <div className="metric-tile-value">{pilotSummary?.metrics?.slaCompliancePct ?? 100}%</div>
              <div className="metric-tile-sub">{pilotSummary?.metrics?.resolvedCount || 0} of {pilotSummary?.metrics?.totalIssues || 0} defects remediated</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile-label">Citizen Endorsements</div>
              <div className="metric-tile-value">👍 {pilotSummary?.metrics?.totalUpvotes || 0}</div>
              <div className="metric-tile-sub">{pilotSummary?.metrics?.avgCitizenRating || 5.0} ★ Satisfaction Avg</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile-label">Governance Readiness</div>
              <div className="metric-tile-value">{pilotSummary?.governance?.readinessScore || 95} / 100</div>
              <div className="metric-tile-sub"><span className="badge badge-success">Production Ready</span></div>
            </div>
          </div>

          {/* Pilot Scenarios Table */}
          <div className="pilot-scenarios-card">
            <h4>📋 Deployed Defect Scenarios & Verification Audit</h4>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Grievance Headline</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Corroboration</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pilotSummary?.scenarios?.map((sc) => (
                  <tr key={sc.id}>
                    <td><strong>#{sc.id}</strong></td>
                    <td>{sc.title}</td>
                    <td>{sc.categoryIcon} {sc.category}</td>
                    <td>
                      <span className={`status-badge status-${sc.status.toLowerCase()}`}>
                        {sc.status}
                      </span>
                    </td>
                    <td><strong>{sc.priorityScore}</strong>/100</td>
                    <td>👍 {sc.upvoteCount}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-manage"
                        onClick={() => handleOpenTriage(sc.id)}
                      >
                        Manage ⚙️
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pilot Readiness Checklist & Calibration Telemetry (Day 114/115) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1rem', marginTop: '1.25rem' }}>
            <div className="pilot-scenarios-card" style={{ marginTop: 0 }}>
              <h4>
                ✅ Pilot Readiness Checklist{' '}
                {pilotChecklist && (
                  <span className={`badge ${pilotChecklist.isPilotReady ? 'badge-success' : 'badge-warning'}`}>
                    {pilotChecklist.readinessPercent}% ({pilotChecklist.passedGates}/{pilotChecklist.totalGates})
                  </span>
                )}
              </h4>
              <ul style={{ listStyle: 'none', padding: 0, margin: '0.75rem 0 0', display: 'grid', gap: '0.5rem' }}>
                {(pilotChecklist?.checks || []).map((chk) => (
                  <li key={chk.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.88rem' }}>
                    <span>{chk.passed ? '🟢' : '🟡'} {chk.label}</span>
                    <strong>{chk.value}</strong>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pilot-scenarios-card" style={{ marginTop: 0 }}>
              <h4>📐 Pilot Calibration Telemetry</h4>
              <div className="metrics-tiles-grid" style={{ marginTop: '0.75rem', gridTemplateColumns: 'repeat(2, 1fr)' }}>
                <div className="metric-tile">
                  <div className="metric-tile-label">AI Accuracy</div>
                  <div className="metric-tile-value">{pilotCalibration?.aiAccuracy?.accuracyPercent ?? 100}%</div>
                  <div className="metric-tile-sub">{pilotCalibration?.aiAccuracy?.totalFeedback || 0} audits</div>
                </div>
                <div className="metric-tile">
                  <div className="metric-tile-label">Duplicate Recall</div>
                  <div className="metric-tile-value">{pilotCalibration?.duplicateConsolidation?.consolidationRatePercent ?? 0}%</div>
                  <div className="metric-tile-sub">{pilotCalibration?.duplicateConsolidation?.consolidatedReports || 0} merged</div>
                </div>
                <div className="metric-tile">
                  <div className="metric-tile-label">SLA Adherence</div>
                  <div className="metric-tile-value">{pilotCalibration?.slaAdherence?.adherencePercent ?? 100}%</div>
                  <div className="metric-tile-sub">{pilotCalibration?.slaAdherence?.withinSla || 0} on time</div>
                </div>
                <div className="metric-tile">
                  <div className="metric-tile-label">Ward Coverage</div>
                  <div className="metric-tile-value">{pilotCalibration?.wardCoverage?.coveragePercent ?? 100}%</div>
                  <div className="metric-tile-sub">{pilotCalibration?.wardCoverage?.mappedToSpecificWard || 0} mapped</div>
                </div>
              </div>
            </div>
          </div>

          {/* Officer Provisioning & GeoJSON Ward Boundary Importer (Day 113-115) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1rem', marginTop: '1.25rem' }}>
            <div className="pilot-scenarios-card" style={{ marginTop: 0 }}>
              <h4>👮 Provision Department Officer</h4>
              <form onSubmit={handleProvisionOfficer} style={{ display: 'grid', gap: '0.6rem', marginTop: '0.75rem' }}>
                <input
                  type="text"
                  required
                  placeholder="Officer full name"
                  value={officerForm.name}
                  onChange={(e) => setOfficerForm({ ...officerForm, name: e.target.value })}
                />
                <input
                  type="email"
                  required
                  placeholder="officer@municipality.gov"
                  value={officerForm.email}
                  onChange={(e) => setOfficerForm({ ...officerForm, email: e.target.value })}
                />
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <select
                    value={officerForm.departmentName}
                    onChange={(e) => setOfficerForm({ ...officerForm, departmentName: e.target.value })}
                    style={{ flex: 1 }}
                  >
                    <option value="Road Department">Road Department</option>
                    <option value="Sanitation Department">Sanitation Department</option>
                    <option value="Water Department">Water Department</option>
                    <option value="Street Lighting Department">Street Lighting Department</option>
                  </select>
                  <select
                    value={officerForm.memberRole}
                    onChange={(e) => setOfficerForm({ ...officerForm, memberRole: e.target.value })}
                  >
                    <option value="OFFICER">OFFICER</option>
                    <option value="HEAD">HEAD</option>
                  </select>
                </div>
                <button type="submit" className="export-btn" disabled={provisioningOfficer}>
                  {provisioningOfficer ? 'Provisioning…' : '➕ Provision Officer'}
                </button>
              </form>
            </div>

            <div className="pilot-scenarios-card" style={{ marginTop: 0 }}>
              <h4>🗺️ Import Ward Boundaries (GeoJSON)</h4>
              <p style={{ fontSize: '0.85rem', margin: '0.5rem 0 0.75rem', opacity: 0.85 }}>
                Upload an RFC 7946 GeoJSON <code>FeatureCollection</code> (Polygon / MultiPolygon) to upsert wards and re-assign unmapped grievances.
              </p>
              <label className="export-btn" style={{ display: 'inline-block', cursor: 'pointer' }}>
                {importingGeoJson ? 'Importing GeoJSON…' : '📂 Upload .geojson / .json'}
                <input
                  type="file"
                  accept=".geojson,.json,application/geo+json,application/json"
                  onChange={handleImportWardGeoJson}
                  disabled={importingGeoJson}
                  style={{ display: 'none' }}
                />
              </label>
              {geoJsonResult && (
                <p style={{ fontSize: '0.84rem', marginTop: '0.75rem' }}>
                  Imported: <strong>{geoJsonResult.importedCount}</strong> &bull; Updated:{' '}
                  <strong>{geoJsonResult.updatedCount}</strong> &bull; Re-assigned:{' '}
                  <strong>{geoJsonResult.reassignedIssuesCount}</strong>
                </p>
              )}
            </div>
          </div>
        </div>
      ) : activeView === 'contractors' ? (
        <div className="contractors-view-container">
          <div className="analytics-header-actions">
            <div>
              <h3>🏗️ Municipal Contractor & Field Crew Performance Scorecard</h3>
              <p>Fleet quality index, First-Time-Fix Rate (FTFR), citizen dispute rework rates, and automated statutory audit holds.</p>
            </div>
            <div className="scoreboard-export-group">
              <button
                type="button"
                className="export-btn refresh-btn"
                onClick={loadContractorData}
                disabled={contractorLoading}
              >
                {contractorLoading ? 'Refreshing…' : '🔄 Refresh Scorecard'}
              </button>
            </div>
          </div>

          {/* Fleet Overview KPI Tiles */}
          <div className="metrics-tiles-grid" style={{ marginBottom: '1.5rem' }}>
            <div className="metric-tile">
              <div className="metric-tile-label">Registered Contractors</div>
              <div className="metric-tile-value">{contractorScorecard?.fleetOverview?.totalContractors || 0}</div>
              <div className="metric-tile-sub">Active fleet providers</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile-label">Active Field Jobs</div>
              <div className="metric-tile-value">{contractorScorecard?.fleetOverview?.totalActiveWorkOrders || 0}</div>
              <div className="metric-tile-sub">Work orders in progress</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile-label">Fleet First-Time-Fix Rate</div>
              <div className="metric-tile-value" style={{ color: (contractorScorecard?.fleetOverview?.fleetFirstTimeFixRate || 100) >= 80 ? '#059669' : '#dc2626' }}>
                {contractorScorecard?.fleetOverview?.fleetFirstTimeFixRate ?? 100}%
              </div>
              <div className="metric-tile-sub">Work orders resolved without dispute</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile-label">Invoice Audit Holds</div>
              <div className="metric-tile-value" style={{ color: (contractorScorecard?.fleetOverview?.contractorsOnAuditHold || 0) > 0 ? '#dc2626' : '#059669' }}>
                {contractorScorecard?.fleetOverview?.contractorsOnAuditHold || 0}
              </div>
              <div className="metric-tile-sub">Flagged for excessive rework</div>
            </div>
          </div>

          {/* Contractors Ranking Table */}
          <div className="analytics-table-card">
            <h4>🏢 Registered Agency Performance Directory</h4>
            {(!contractorScorecard?.contractors || contractorScorecard.contractors.length === 0) ? (
              <p className="admin-empty">No contractor data registered yet.</p>
            ) : (
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Agency & Code</th>
                    <th>Department</th>
                    <th>Tier</th>
                    <th>Active / Capacity</th>
                    <th>Completed</th>
                    <th>Dispute / Rework Rate</th>
                    <th>First-Time-Fix</th>
                    <th>CSAT Rating</th>
                    <th>Quality Grade</th>
                    <th>Invoice Status</th>
                  </tr>
                </thead>
                <tbody>
                  {contractorScorecard.contractors.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.name}</strong>
                        <div style={{ fontSize: '0.78rem', color: '#6b7280' }}>
                          Code: <code>{c.agencyCode}</code> {c.contact?.person && `· Contact: ${c.contact.person} (${c.contact.phone || 'N/A'})`}
                        </div>
                      </td>
                      <td>{c.department?.name || 'Multi-Agency'}</td>
                      <td>
                        <span className={`tier-badge tier-${c.tier?.toLowerCase()}`}>
                          {c.tier?.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td>
                        <strong>{c.metrics?.activeWorkOrders}</strong> / {c.metrics?.maxCapacity}
                        <div style={{ fontSize: '0.72rem', color: '#6b7280' }}>
                          {c.metrics?.capacityUtilization}% capacity
                        </div>
                      </td>
                      <td>{c.metrics?.completedWorkOrders}</td>
                      <td>
                        <span style={{ color: c.metrics?.reworkRate > 15 ? '#dc2626' : '#059669', fontWeight: 600 }}>
                          {c.metrics?.reworkRate}% ({c.metrics?.disputedCount} disputes)
                        </span>
                      </td>
                      <td>
                        <strong style={{ color: c.metrics?.firstTimeFixRate >= 80 ? '#059669' : '#d97706' }}>
                          {c.metrics?.firstTimeFixRate}%
                        </strong>
                      </td>
                      <td>
                        {c.metrics?.avgCitizenRating ? (
                          <span>⭐ {c.metrics.avgCitizenRating} / 5</span>
                        ) : (
                          <span style={{ color: '#9ca3af' }}>No ratings</span>
                        )}
                      </td>
                      <td>
                        <span className={`grade-pill grade-${c.performanceGrade?.slice(0, 1).toLowerCase()}`}>
                          {c.performanceGrade}
                        </span>
                      </td>
                      <td>
                        {c.auditStatus === 'AUDIT_HOLD_EXCESSIVE_REWORK' ? (
                          <span className="audit-hold-badge" title="Citizen dispute rate exceeds 15%. Invoice clearance suspended.">
                            🚨 AUDIT HOLD
                          </span>
                        ) : (
                          <span className="audit-cleared-badge">
                            ✅ Cleared
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Proactive SLA Breach Forecast Banner */}
          {slaForecast && slaForecast.summary?.atRiskCount > 0 && (
            <div className="sla-forecast-banner">
              <div className="forecast-banner-left">
                <span className="forecast-pulse-icon">⚠️</span>
                <div>
                  <strong>Proactive SLA Breach Risk Alert:</strong>{' '}
                  <span>
                    {slaForecast.summary.atRiskCount} active grievance(s) approaching SLA deadline within {slaForecast.forecastHorizonHours || 12}h.
                    {slaForecast.summary.alreadyBreachedCount > 0 && ` (${slaForecast.summary.alreadyBreachedCount} already breached).`}
                  </span>
                </div>
              </div>
              <div className="forecast-banner-actions">
                <button
                  type="button"
                  className="btn-filter-at-risk"
                  onClick={() => {
                    setEscalatedOnly(true)
                    setActiveView('issues')
                  }}
                >
                  🚨 Focus Urgent Grievances
                </button>
                <button
                  type="button"
                  className="btn-view-forecast-breakdown"
                  onClick={() => {
                    setActiveView('analytics')
                    loadAnalytics()
                    loadSystemMetrics()
                    loadSlaForecast()
                    loadDrOverview()
                    loadWorkloadAndCrossAgency()
                  }}
                >
                  📊 View SLA Forecast
                </button>
              </div>
            </div>
          )}

          {/* ── Filter Bar ── */}
          <div className="admin-filter-bar">
        <div className="filter-item filter-search">
          <label htmlFor="search-input">Search Title</label>
          <input
            id="search-input"
            type="text"
            placeholder="Search keywords…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="filter-item">
          <label htmlFor="category-select">Category</label>
          <select
            id="category-select"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </div>

        <div className="filter-item">
          <label htmlFor="status-select">Status</label>
          <select
            id="status-select"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All Statuses</option>
            {Object.entries(STATUS_CONFIG).map(([k, cfg]) => (
              <option key={k} value={k}>{cfg.icon} {cfg.label}</option>
            ))}
          </select>
        </div>

        <div className="filter-item">
          <label htmlFor="dept-select">Department</label>
          <select
            id="dept-select"
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>

        <div className="filter-item">
          <label htmlFor="ward-select">Municipal Ward</label>
          <select
            id="ward-select"
            value={wardId}
            onChange={(e) => setWardId(e.target.value)}
          >
            <option value="">All Wards & Zones</option>
            {wards.map((w) => (
              <option key={w.id} value={w.id}>
                {w.ward_number} — {w.name}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-item filter-export-group">
          <label>Data Export</label>
          <div className="export-btn-group">
            <button
              type="button"
              className="export-action-btn"
              onClick={handleExportCsv}
              title="Export filtered complaints as CSV"
            >
              CSV 📊
            </button>
            <button
              type="button"
              className="export-action-btn"
              onClick={handleExportGeoJson}
              title="Export filtered complaints as GeoJSON for GIS software"
            >
              GIS 🗺️
            </button>
            <button
              type="button"
              className="export-action-btn"
              onClick={handleExportWardsGeoJson}
              title="Export municipal ward boundary GeoJSON"
            >
              Wards 🌐
            </button>
            <button
              type="button"
              className="export-action-btn export-dossier-btn"
              onClick={handleOpenExecutiveDossier}
              title="Generate printable official Executive Municipal Audit Dossier"
            >
              Dossier 📜
            </button>
          </div>
        </div>
      </div>

      {/* ── Issues Table ── */}
      <div className="issues-table-container">
        {loading ? (
          <div className="admin-loading">
            <div className="spinner" />
            <p>Loading civic issues…</p>
          </div>
        ) : issues.length === 0 ? (
          <div className="admin-empty">
            <p>No civic issues match your current filters.</p>
          </div>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Issue Details</th>
                <th>Category</th>
                <th>Department</th>
                <th>Assigned Officer</th>
                <th>Status</th>
                <th>SLA Timer</th>
                <th>Reports</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((issue) => {
                const statusCfg = STATUS_CONFIG[issue.status] ?? { label: issue.status, color: '#666', bg: '#f4f4f4', icon: '⚪' }
                return (
                  <tr key={issue.issue_id}>
                    <td className="cell-id">#{issue.issue_id}</td>
                    <td className="cell-title">
                      <strong>{issue.issue_title}</strong>
                      <div className="cell-sub-info">
                        <span className="ward-pill" title={`${issue.ward_name || 'General Jurisdiction'} (${issue.zone_name || 'Metropolitan'})`}>
                          🏛️ {issue.ward_number || 'WARD-100'}
                        </span>
                        <span className="cell-coords">📍 {Number(issue.latitude).toFixed(4)}, {Number(issue.longitude).toFixed(4)}</span>
                      </div>
                    </td>
                    <td><span className="category-pill">{issue.category_icon ? `${issue.category_icon} ` : ''}{issue.category}</span></td>
                    <td>{issue.department_name || '—'}</td>
                    <td>
                      {issue.assigned_to_name ? (
                        <span className="officer-pill">👤 {issue.assigned_to_name}</span>
                      ) : (
                        <span className="unassigned-pill">Unassigned</span>
                      )}
                    </td>
                    <td>
                      <span
                        className="status-pill"
                        style={{ color: statusCfg.color, background: statusCfg.bg, borderColor: statusCfg.color }}
                      >
                        {statusCfg.icon} {statusCfg.label}
                      </span>
                    </td>
                    <td>
                      {issue.sla_status === 'WITHIN_SLA' && (
                        <span className="sla-badge-pill within-sla" title={`${issue.sla_hours_remaining} hours remaining`}>
                          🟢 {issue.sla_hours_remaining}h left
                        </span>
                      )}
                      {issue.sla_status === 'OVERDUE' && (
                        <span className="sla-badge-pill overdue" title={`Overdue by ${Math.abs(issue.sla_hours_remaining)} hours`}>
                          🔴 Overdue {Math.abs(issue.sla_hours_remaining)}h
                        </span>
                      )}
                      {issue.sla_status === 'SLA_MET' && (
                        <span className="sla-badge-pill sla-met" title="Resolved within target SLA">
                          ✅ Met SLA
                        </span>
                      )}
                      {issue.sla_status === 'SLA_BREACHED' && (
                        <span className="sla-badge-pill sla-breached" title="Resolution exceeded target SLA">
                          ⚠️ Breached
                        </span>
                      )}
                      {issue.is_escalated && (
                        <span
                          className={`sla-badge-pill ${Number(issue.escalation_level) >= 2 ? 'critical-escalated' : 'overdue'}`}
                          title={`Formally escalated to supervisory authorities (Level ${issue.escalation_level || 1})`}
                        >
                          🚨 {Number(issue.escalation_level) >= 2 ? 'L2 Critical' : 'L1 Escalated'}
                        </span>
                      )}
                      {!issue.sla_status && <span className="sla-badge-pill">72h SLA</span>}
                    </td>
                    <td>
                      <span className="reports-counter">{issue.report_count}</span>
                    </td>
                    <td>
                      <button
                        className="triage-btn"
                        onClick={() => handleOpenTriage(issue.issue_id)}
                      >
                        Manage ⚙️
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="admin-pagination">
            <button
              disabled={pagination.page <= 1}
              onClick={() => fetchIssues(pagination.page - 1)}
            >
              Previous
            </button>
            <span>Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)</span>
            <button
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => fetchIssues(pagination.page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
      </>
      )}

      {/* ── Triage / Issue Management Modal ── */}
      {selectedIssueId && (
        <div className="admin-modal-backdrop" onClick={handleCloseTriage}>
          <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Issue #{selectedIssueId} — Operations & Workflow</h2>
              <button className="modal-close" onClick={handleCloseTriage}>&times;</button>
            </div>

            {detailsLoading ? (
              <div className="modal-loading">
                <div className="spinner" />
                <p>Loading issue details…</p>
              </div>
            ) : issueDetails ? (
              <div className="modal-body">
                {/* SLA Escalation Warning Banner */}
                {issueDetails.issue.is_escalated && (
                  <div className="modal-escalation-alert">
                    <span className="modal-escalation-icon">🚨</span>
                    <div className="modal-escalation-text">
                      <strong>SUPERVISORY SLA ESCALATION (Level {issueDetails.issue.escalation_level || 1})</strong>
                      <p>This grievance breached target resolution time and has been formally escalated to departmental oversight authorities.</p>
                    </div>
                  </div>
                )}

                {/* Citizen Resolution Appeal / Dispute Alert */}
                {issueDetails.issue.is_disputed && (
                  <div className="modal-dispute-alert">
                    <div className="modal-dispute-header">
                      <span className="modal-dispute-icon">⚖️</span>
                      <div className="modal-dispute-text">
                        <strong>CITIZEN RESOLUTION APPEAL / DISPUTE ACTIVE</strong>
                        <p>Citizen dissatisfied with resolution: <em>"{issueDetails.issue.dispute_reason || 'Resolution unsatisfactory or defect persists'}"</em></p>
                        {issueDetails.issue.disputed_at && (
                          <small>Appealed on {new Date(issueDetails.issue.disputed_at).toLocaleString()}</small>
                        )}
                      </div>
                    </div>
                    <div className="modal-dispute-actions">
                      <button
                        type="button"
                        className="btn-adjudicate-reopen"
                        onClick={() => handleAdjudicateDispute(issueDetails.issue.issue_id || issueDetails.issue.id, 'REOPEN')}
                        title="Reopen issue for second-pass remediation with increased priority"
                      >
                        🔄 Reopen for Second-Pass Remediation
                      </button>
                      <button
                        type="button"
                        className="btn-adjudicate-uphold"
                        onClick={() => handleAdjudicateDispute(issueDetails.issue.issue_id || issueDetails.issue.id, 'UPHOLD')}
                        title="Uphold municipal resolution with justification"
                      >
                        ✅ Uphold Resolution with Justification
                      </button>
                    </div>
                  </div>
                )}

                {/* Issue Header Info */}
                <div className="modal-summary-card">
                  <h3>{issueDetails.issue.issue_title}</h3>
                  <div className="modal-summary-grid">
                    <div><strong>Category:</strong> {issueDetails.issue.category}</div>
                    <div><strong>Department:</strong> {issueDetails.issue.department_name}</div>
                    <div>
                      <strong>Municipal Ward:</strong>{' '}
                      {issueDetails.issue.ward_number
                        ? `${issueDetails.issue.ward_number} — ${issueDetails.issue.ward_name} (${issueDetails.issue.zone_name})`
                        : 'WARD-100 — General Jurisdiction'}
                    </div>
                    <div>
                      <strong>Status:</strong>{' '}
                      <span style={{ color: STATUS_CONFIG[issueDetails.issue.status]?.color }}>
                        {STATUS_CONFIG[issueDetails.issue.status]?.icon} {STATUS_CONFIG[issueDetails.issue.status]?.label}
                      </span>
                    </div>
                    {issueDetails.issue.assigned_crew_name && (
                      <div style={{ gridColumn: '1 / -1', background: '#f8fafc', padding: '0.4rem 0.6rem', borderRadius: '4px', border: '1px solid #e2e8f0', fontSize: '0.82rem' }}>
                        <strong>👷 Assigned Field Crew:</strong> {issueDetails.issue.assigned_crew_name}
                        {issueDetails.issue.contractor_name && ` · Agency: ${issueDetails.issue.contractor_name} (${issueDetails.issue.contractor_agency_code})`}
                        {issueDetails.issue.remediation_notes && ` — "${issueDetails.issue.remediation_notes}"`}
                        {issueDetails.issue.remediation_cost && ` · Est. Cost: ₹${Number(issueDetails.issue.remediation_cost).toLocaleString()}`}
                      </div>
                    )}
                    <div>
                      <strong>Coordinates:</strong>{' '}
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${issueDetails.issue.latitude}&mlon=${issueDetails.issue.longitude}&zoom=17`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {Number(issueDetails.issue.latitude).toFixed(5)}, {Number(issueDetails.issue.longitude).toFixed(5)} ↗
                      </a>
                      {' · '}
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${issueDetails.issue.latitude},${issueDetails.issue.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="modal-directions-link"
                      >
                        🧭 Get Directions
                      </a>
                      {' · '}
                      <button
                        type="button"
                        className="modal-directions-link btn-print-wo-inline"
                        onClick={() => handlePrintWorkOrder(issueDetails.issue.issue_id || issueDetails.issue.id)}
                        title="Generate official printable field crew work order"
                      >
                        🖨️ Dispatch Work Order
                      </button>
                      {' · '}
                      <button
                        type="button"
                        className="modal-directions-link btn-supervisory-reassign-inline"
                        onClick={() => handleReassignSupervisor(issueDetails.issue.issue_id || issueDetails.issue.id)}
                        title="Reassign to senior department supervisory engineer"
                      >
                        ⚡ Reassign to Supervisor
                      </button>
                    </div>
                  </div>
                </div>

                {/* AI Assessment Triage Card */}
                {issueDetails.aiAssessment && (
                  <div className="modal-ai-card">
                    <div className="ai-card-top">
                      <div className="ai-card-title">
                        <span>🤖</span>
                        <h4>AI Triage & Hazard Assessment</h4>
                        <span className="ai-badge-model">{issueDetails.aiAssessment.model_provider}</span>
                      </div>
                      <div className="ai-card-scores">
                        <span className="ai-confidence-pill">
                          {(issueDetails.aiAssessment.category_confidence * 100).toFixed(0)}% Confidence
                        </span>
                        <span className={`ai-severity-pill severity-${issueDetails.aiAssessment.predicted_severity.toLowerCase()}`}>
                          Severity: {issueDetails.aiAssessment.predicted_severity} ({issueDetails.aiAssessment.severity_score}/100)
                        </span>
                      </div>
                    </div>

                    <div className="ai-card-body">
                      <p className="ai-summary-text"><strong>Summary:</strong> {issueDetails.aiAssessment.summary}</p>
                      <p className="ai-action-text"><strong>Suggested Action:</strong> {issueDetails.aiAssessment.suggested_action}</p>
                      {issueDetails.aiAssessment.safety_hazard_detected && (
                        <div className="ai-hazard-alert">
                          ⚠️ <strong>Safety Hazard Flagged:</strong> {issueDetails.aiAssessment.hazard_type ? issueDetails.aiAssessment.hazard_type.replace(/_/g, ' ') : 'General Hazard'}
                        </div>
                      )}
                    </div>

                    <div className="ai-feedback-bar">
                      <span className="ai-feedback-label">Officer Audit Verification:</span>
                      {issueDetails.aiAssessment.is_accurate !== null && issueDetails.aiAssessment.is_accurate !== undefined ? (
                        <span className="ai-verified-tag">
                          {issueDetails.aiAssessment.is_accurate ? '✅ Verified Accurate by Officer' : '⚠️ Flagged Inaccurate by Officer'}
                        </span>
                      ) : (
                        <div className="ai-feedback-actions">
                          <button
                            type="button"
                            className="feedback-btn feedback-accurate"
                            onClick={() => handleAiFeedback(true)}
                          >
                            👍 Accurate
                          </button>
                          <button
                            type="button"
                            className="feedback-btn feedback-inaccurate"
                            onClick={() => handleAiFeedback(false)}
                          >
                            👎 Inaccurate
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* AI Resolution Verification Card */}
                {issueDetails.resolutionVerification && (
                  <div className="modal-ai-verification-card">
                    <div className="verif-card-header">
                      <div className="verif-title-group">
                        <span>🤖</span>
                        <h4>AI Resolution Evidence Audit</h4>
                      </div>
                      <span className={`verif-badge ${issueDetails.resolutionVerification.is_likely_resolved ? 'verified' : 'unverified'}`}>
                        {issueDetails.resolutionVerification.is_likely_resolved ? '✅ Resolution Authenticated' : '⚠️ Unconfirmed Resolution'} ({(issueDetails.resolutionVerification.verification_score * 100).toFixed(0)}% Score)
                      </span>
                    </div>
                    <p className="verif-notes">"{issueDetails.resolutionVerification.verification_notes}"</p>
                  </div>
                )}

                {/* AI Incident Executive Briefing */}
                {issueDetails.executiveBriefing && (
                  <div className="modal-executive-briefing-card">
                    <div className="briefing-card-header">
                      <div className="briefing-title-group">
                        <span>📋</span>
                        <h4>Incident Executive Briefing</h4>
                      </div>
                      <button
                        type="button"
                        className="copy-briefing-btn"
                        onClick={() => {
                          const text = `${issueDetails.executiveBriefing.headline}\n${issueDetails.executiveBriefing.summary}\nRisk: ${issueDetails.executiveBriefing.riskAnalysis}\nProtocol: ${issueDetails.executiveBriefing.recommendedProtocol}`;
                          navigator.clipboard?.writeText(text);
                          alert('Executive Briefing copied to clipboard for dispatch!');
                        }}
                      >
                        📋 Copy for Radio / Dispatch
                      </button>
                    </div>
                    <p className="briefing-headline">{issueDetails.executiveBriefing.headline}</p>
                    <p className="briefing-summary">{issueDetails.executiveBriefing.summary}</p>
                    <div className="briefing-risk-row">
                      <strong>Risk Assessment:</strong> <span>{issueDetails.executiveBriefing.riskAnalysis}</span>
                    </div>
                    <div className="briefing-protocol-row">
                      <strong>Action Protocol:</strong> <span>{issueDetails.executiveBriefing.recommendedProtocol}</span>
                    </div>
                  </div>
                )}

                {/* Before & After Remediation Visual Audit & Inspector Sign-off */}
                {remediationAudit && (remediationAudit.auditTimeline.beforePhotos.length > 0 || remediationAudit.auditTimeline.afterPhotos.length > 0) && (
                  <div className="modal-remediation-audit-card">
                    <div className="audit-card-top">
                      <div className="audit-card-title">
                        <span>📸</span>
                        <h4>Before-and-After Remediation Visual Audit</h4>
                        <span className={`audit-verdict-tag verdict-${remediationAudit.auditTimeline.auditVerdict.toLowerCase()}`}>
                          {remediationAudit.auditTimeline.verdictLabel}
                        </span>
                      </div>
                      {remediationAudit.issue.turnaroundHours !== null && (
                        <div className="audit-tat-pill">
                          ⏱️ Turnaround: {remediationAudit.issue.turnaroundHours} hrs
                        </div>
                      )}
                    </div>

                    <div className="modal-comparison-grid">
                      {/* Before: Reported Defect */}
                      <div className="modal-photo-col">
                        <div className="modal-photo-badge badge-before">1. BEFORE (Reported Defect)</div>
                        {remediationAudit.auditTimeline.beforePhotos[0] ? (
                          <div className="modal-img-frame">
                            <img
                              src={remediationAudit.auditTimeline.beforePhotos[0].imageUrl}
                              alt="Before remediation"
                              className="modal-comparison-img"
                            />
                            <small>Reported on: {new Date(remediationAudit.auditTimeline.beforePhotos[0].timestamp).toLocaleDateString()}</small>
                          </div>
                        ) : (
                          <div className="modal-no-img">No initial photo available</div>
                        )}
                      </div>

                      {/* After: Remediation Work */}
                      <div className="modal-photo-col">
                        <div className="modal-photo-badge badge-after">2. AFTER (Resolution Evidence)</div>
                        {remediationAudit.auditTimeline.afterPhotos[0] ? (
                          <div className="modal-img-frame">
                            <img
                              src={remediationAudit.auditTimeline.afterPhotos[0].imageUrl}
                              alt="After remediation"
                              className="modal-comparison-img"
                            />
                            <small>Uploaded by: {remediationAudit.auditTimeline.afterPhotos[0].uploadedBy || 'Field Crew'}</small>
                            {remediationAudit.auditTimeline.afterPhotos[0].description && (
                              <p className="evidence-caption">"{remediationAudit.auditTimeline.afterPhotos[0].description}"</p>
                            )}
                          </div>
                        ) : (
                          <div className="modal-no-img">Awaiting resolution photographic evidence</div>
                        )}
                      </div>

                      {/* Dispute Proof (If active) */}
                      {remediationAudit.auditTimeline.disputePhotos.length > 0 && (
                        <div className="modal-photo-col modal-photo-dispute">
                          <div className="modal-photo-badge badge-dispute">3. CITIZEN DISPUTE PROOF</div>
                          <div className="modal-img-frame">
                            <img
                              src={remediationAudit.auditTimeline.disputePhotos[0].imageUrl}
                              alt="Citizen dispute proof"
                              className="modal-comparison-img"
                            />
                            <small>Appealed on: {new Date(remediationAudit.auditTimeline.disputePhotos[0].timestamp).toLocaleDateString()}</small>
                            <p className="evidence-caption dispute-caption">"{remediationAudit.auditTimeline.disputePhotos[0].description}"</p>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Inspector Sign-off Action Bar */}
                    <div className="modal-audit-verification-bar">
                      {remediationAudit.auditTimeline.beforeAfterVerified ? (
                        <div className="audit-verified-badge">
                          ✅ <strong>Formally Inspected & Approved</strong> by {remediationAudit.auditTimeline.verifiedBy || 'Municipal Engineer'} on {new Date(remediationAudit.auditTimeline.verifiedAt).toLocaleDateString()}
                        </div>
                      ) : (
                        <div className="audit-action-group">
                          <span className="audit-prompt-label">Inspector Quality Sign-off:</span>
                          <button
                            type="button"
                            className="btn-audit-approve"
                            onClick={() => handleVerifyRemediation(issueDetails.issue.issue_id || issueDetails.issue.id, true)}
                            disabled={auditVerifying}
                          >
                            {auditVerifying ? 'Verifying…' : '✅ Approve Remediation Evidence'}
                          </button>
                          <button
                            type="button"
                            className="btn-audit-reject"
                            onClick={() => handleVerifyRemediation(issueDetails.issue.issue_id || issueDetails.issue.id, false)}
                            disabled={auditVerifying}
                          >
                            {auditVerifying ? 'Verifying…' : '⚠️ Reject & Flag Deficiency'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Grid of Workflows: Status Transition + Assignment */}
                <div className="modal-workflow-grid">
                  {/* Status Transition Panel */}
                  <div className="workflow-panel">
                    <h4>🔄 Change Status</h4>
                    {getValidNextStatuses(issueDetails.issue.status).length === 0 ? (
                      <p className="no-actions-note">No valid status transitions available from current state.</p>
                    ) : (
                      <form onSubmit={handleStatusSubmit}>
                        <div className="form-group">
                          <label>New Status</label>
                          <select
                            value={targetStatus}
                            onChange={(e) => setTargetStatus(e.target.value)}
                            required
                          >
                            {getValidNextStatuses(issueDetails.issue.status).map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </div>

                        <div className="form-group">
                          <label>Action Note / Reason</label>
                          <textarea
                            rows={2}
                            placeholder="Reason for change, field findings, or resolution notes…"
                            value={statusNote}
                            onChange={(e) => setStatusNote(e.target.value)}
                          />
                        </div>

                        <button
                          type="submit"
                          className="button-primary workflow-btn"
                          disabled={statusSubmitting}
                        >
                          {statusSubmitting ? 'Updating…' : 'Apply Status Update'}
                        </button>
                      </form>
                    )}
                  </div>

                  {/* Assignment Panel */}
                  <div className="workflow-panel">
                    <h4>👤 Assign Responsible Officer</h4>
                    <form onSubmit={handleAssignmentSubmit}>
                      <div className="form-group">
                        <label>Select Officer</label>
                        <select
                          value={targetOfficerId}
                          onChange={(e) => setTargetOfficerId(e.target.value)}
                          required
                        >
                          <option value="">Select an officer…</option>
                          {officers.map((o) => (
                            <option key={o.id} value={o.id}>{o.name} ({o.email})</option>
                          ))}
                        </select>
                      </div>

                      <div className="form-group">
                        <label>Assignment Instructions</label>
                        <textarea
                          rows={2}
                          placeholder="Specific instructions or SLA deadline for the officer…"
                          value={assignmentNotes}
                          onChange={(e) => setAssignmentNotes(e.target.value)}
                        />
                      </div>

                      <button
                        type="submit"
                        className="button-secondary workflow-btn"
                        disabled={assignmentSubmitting}
                      >
                        {assignmentSubmitting ? 'Assigning…' : 'Assign Issue'}
                      </button>
                    </form>
                  </div>

                  {/* Field Crew & Contractor Dispatch Panel */}
                  <div className="workflow-panel">
                    <h4>🏗️ Dispatch Field Crew / Contractor</h4>
                    {issueDetails.issue.assigned_crew_name ? (
                      <div className="current-crew-badge">
                        <span>Current Assigned Crew: <strong>{issueDetails.issue.assigned_crew_name}</strong></span>
                        {issueDetails.issue.contractor_name && (
                          <div>Agency: <em>{issueDetails.issue.contractor_name} ({issueDetails.issue.contractor_agency_code})</em></div>
                        )}
                        {issueDetails.issue.remediation_notes && (
                          <p>Directive: "{issueDetails.issue.remediation_notes}"</p>
                        )}
                      </div>
                    ) : null}

                    <form onSubmit={handleAssignCrewSubmit}>
                      <div className="form-group">
                        <label>Contractor / Agency</label>
                        <select
                          value={crewContractorId}
                          onChange={(e) => setCrewContractorId(e.target.value)}
                        >
                          <option value="">-- Internal Municipal Crew / Direct Squad --</option>
                          {contractorsList.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.agency_code}) — {c.tier?.replace(/_/g, ' ')} {c.active_work_orders > 0 ? `[Active: ${c.active_work_orders}]` : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="form-group">
                        <label>Squad / Crew Identifier</label>
                        <input
                          type="text"
                          placeholder="e.g. Quick Paving Squad #2 / Jetting Machine #4"
                          value={crewNameInput}
                          onChange={(e) => setCrewNameInput(e.target.value)}
                        />
                      </div>

                      <div className="form-group">
                        <label>Remediation Directive</label>
                        <input
                          type="text"
                          placeholder="e.g. Hot-mix asphalt compaction, water line clamp replacement"
                          value={crewNotesInput}
                          onChange={(e) => setCrewNotesInput(e.target.value)}
                        />
                      </div>

                      <div className="form-group">
                        <label>Estimated Cost (₹)</label>
                        <input
                          type="number"
                          placeholder="e.g. 15000"
                          value={crewCostInput}
                          onChange={(e) => setCrewCostInput(e.target.value)}
                        />
                      </div>

                      <button
                        type="submit"
                        className="button-secondary workflow-btn"
                        disabled={crewSubmitting}
                      >
                        {crewSubmitting ? 'Dispatching…' : '🚀 Dispatch Field Crew'}
                      </button>
                    </form>
                  </div>
                </div>

                {/* Evidence Upload Panel (Mandatory before RESOLVED) */}
                <div className="workflow-panel evidence-panel">
                  <h4>📸 Upload Resolution Evidence (Required to Resolve)</h4>
                  <p className="panel-helper">
                    Department officers must record photographic or document evidence before marking an issue RESOLVED.
                  </p>
                  <form onSubmit={handleEvidenceSubmit} className="evidence-form">
                    <div className="form-row">
                      <div className="form-group flex-2">
                        <label>Evidence Image URL</label>
                        <input
                          type="url"
                          placeholder="https://…/resolution-photo.jpg"
                          value={evidenceImage}
                          onChange={(e) => setEvidenceImage(e.target.value)}
                          required
                        />
                      </div>
                      <div className="form-group flex-3">
                        <label>Work Description</label>
                        <input
                          type="text"
                          placeholder="e.g. Pothole filled and road leveled on Nov 19."
                          value={evidenceDesc}
                          onChange={(e) => setEvidenceDesc(e.target.value)}
                        />
                      </div>
                      <button
                        type="submit"
                        className="button-primary evidence-submit-btn"
                        disabled={evidenceSubmitting}
                      >
                        {evidenceSubmitting ? 'Uploading…' : 'Upload Evidence'}
                      </button>
                    </div>
                  </form>
                </div>

                {/* Recorded Evidence Gallery */}
                {issueDetails.evidence?.length > 0 && (
                  <div className="modal-section">
                    <h4>Verified Evidence Records ({issueDetails.evidence.length})</h4>
                    <div className="evidence-gallery">
                      {issueDetails.evidence.map((ev) => (
                        <div key={ev.id} className="evidence-card">
                          <img src={ev.image} alt="Resolution Evidence" />
                          <div className="evidence-card-info">
                            <strong>{ev.description || 'No description provided'}</strong>
                            <span>By {ev.uploaded_by_name} · {new Date(ev.created_at).toLocaleDateString()}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Community Discussion & Official Response Stream */}
                <div className="modal-section discussion-section">
                  <h4>💬 Community Discussion & Official Updates ({issueDetails.comments?.length || 0})</h4>
                  <div className="modal-comments-stream">
                    {(!issueDetails.comments || issueDetails.comments.length === 0) ? (
                      <p className="no-actions-note">No public comments or officer updates recorded yet.</p>
                    ) : (
                      issueDetails.comments.map((cm) => (
                        <div key={cm.id} className={`modal-comment-item ${cm.is_official_response ? 'official' : ''}`}>
                          <div className="modal-comment-header">
                            <span className="modal-comment-author">
                              {cm.is_official_response ? '🏛️ Official Response: ' : '👤 '}
                              <strong>{cm.author_name}</strong> ({cm.author_role})
                            </span>
                            <span className="modal-comment-time">
                              {new Date(cm.created_at).toLocaleString()}
                            </span>
                          </div>
                          <p className="modal-comment-body">{cm.comment}</p>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Quick Official Response Form */}
                  <form onSubmit={handleAdminCommentSubmit} className="admin-quick-comment-form">
                    <label htmlFor="admin-official-comment">Post Official Field Update to Stakeholders</label>
                    <textarea
                      id="admin-official-comment"
                      rows={2}
                      placeholder="Add public progress update, contractor ETA, or clarification for citizens…"
                      value={adminComment}
                      onChange={(e) => setAdminComment(e.target.value)}
                      maxLength={1500}
                      required
                    />
                    <button
                      type="submit"
                      className="button-primary"
                      disabled={commentSubmitting || !adminComment.trim()}
                    >
                      {commentSubmitting ? 'Posting…' : '📢 Post Official Response'}
                    </button>
                  </form>
                </div>

                {/* Status Timeline & Audit Trail */}
                <div className="modal-section">
                  <h4>Audit History & Status Log</h4>
                  <ul className="audit-timeline">
                    {issueDetails.history?.map((h) => (
                      <li key={h.id} className="audit-item">
                        <span className="audit-dot" />
                        <div>
                          <strong>
                            Status: <span style={{ color: STATUS_CONFIG[h.status]?.color }}>{h.status}</span>
                          </strong>
                          <span className="audit-meta">
                            By {h.changed_by_name} on {new Date(h.changed_at).toLocaleString()}
                          </span>
                          {h.note && <p className="audit-note">"{h.note}"</p>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

export default AdminDashboard
