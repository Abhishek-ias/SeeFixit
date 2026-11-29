
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.trim() || '/api';

// Share one refresh request between concurrent callers.
// This prevents duplicate token rotation in React Strict Mode.
let refreshPromise = null;

/**
 * Reusable API request handler.
 */
export async function apiRequest(
  path,
  { method = 'GET', body, token, headers = {}, isFormData = false } = {}
) {
  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  // Don't set Content-Type for FormData — browser sets it with boundary
  if (body !== undefined && !isFormData) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  if (token) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }

  let response;

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders,
      credentials: 'include',
      body: isFormData
        ? body
        : body !== undefined
          ? JSON.stringify(body)
          : undefined,
    });
  } catch {
    throw new Error('Unable to connect to SeeFixit server.');
  }

  const responseData = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      responseData?.message || `Request failed with status ${response.status}`
    );

    error.status = response.status;
    error.data = responseData;

    throw error;
  }

  return responseData;
}

/**
 * Refresh session with concurrent-request protection.
 */
function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = apiRequest('/auth/refresh', {
      method: 'POST',
    }).finally(() => {
      refreshPromise = null;
    });
  }

  return refreshPromise;
}

/**
 * Authentication APIs.
 */
export const authApi = {
  register: (userData) =>
    apiRequest('/auth/register', {
      method: 'POST',
      body: userData,
    }),

  login: (credentials) =>
    apiRequest('/auth/login', {
      method: 'POST',
      body: credentials,
    }),

  googleLogin: (idToken) =>
    apiRequest('/auth/google', {
      method: 'POST',
      body: { idToken },
    }),

  refresh: () => refreshSession(),

  logout: () =>
    apiRequest('/auth/logout', {
      method: 'POST',
    }),
};

/**
 * Citizen report APIs.
 */
export const reportApi = {
  /**
   * Create a report. Sends multipart/form-data so image is included.
   */
  create: (fields, token) => {
    const formData = new FormData();
    formData.append('title', fields.title);
    formData.append('description', fields.description);
    formData.append('category', fields.category);
    formData.append('latitude', String(fields.latitude));
    formData.append('longitude', String(fields.longitude));

    if (fields.image) {
      formData.append('image', fields.image);
    }

    return apiRequest('/reports', {
      method: 'POST',
      body: formData,
      token,
      isFormData: true,
    });
  },

  /**
   * Get the logged-in citizen's reports.
   */
  getMyReports: (token) =>
    apiRequest('/my-reports', { token }),

  /**
   * Get one of the logged-in citizen's reports.
   */
  getMyReport: (id, token) =>
    apiRequest(`/my-reports/${id}`, { token }),

  /**
   * Find nearby open issues for duplicate warning.
   */
  getNearby: ({ lat, lng, category }) => {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });
    if (category) params.set('category', category);
    return apiRequest(`/issues/nearby?${params.toString()}`);
  },
};

/**
 * Public issue APIs.
 */
export const issueApi = {
  getAll: (params = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/issues${query ? `?${query}` : ''}`);
  },

  getById: (id, token) =>
    apiRequest(`/issues/${id}`, { token }),

  getHistory: (id, token) =>
    apiRequest(`/issues/${id}/history`, { token }),

  getEvidence: (id, token) =>
    apiRequest(`/issues/${id}/evidence`, { token }),

  getRemediationAudit: (id, token) =>
    apiRequest(`/issues/${id}/remediation-audit`, { token }),

  getMapIssues: (params = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/issues/map${query ? `?${query}` : ''}`);
  },

  getHotspots: (params = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/issues/hotspots${query ? `?${query}` : ''}`);
  },

  toggleUpvote: (id, token) =>
    apiRequest(`/issues/${id}/upvote`, {
      method: 'POST',
      token,
    }),

  getUpvoteStatus: (id, token) =>
    apiRequest(`/issues/${id}/upvote-status`, { token }),

  getBriefing: (id, token) =>
    apiRequest(`/issues/${id}/briefing`, { token }),
};

/**
 * Authority / Admin APIs.
 */
export const adminApi = {
  getStats: (token) =>
    apiRequest('/admin/stats', { token }),

  getOfficers: (token) =>
    apiRequest('/admin/officers', { token }),

  getDepartments: () =>
    apiRequest('/departments'),

  assignIssue: (issueId, { assigned_to, notes }, token) =>
    apiRequest(`/issues/${issueId}/assign`, {
      method: 'POST',
      body: { assigned_to, notes },
      token,
    }),

  updateStatus: (issueId, { status, note }, token) =>
    apiRequest(`/issues/${issueId}/status`, {
      method: 'PATCH',
      body: { status, note },
      token,
    }),

  uploadEvidence: (issueId, { image, description }, token) =>
    apiRequest(`/issues/${issueId}/evidence`, {
      method: 'POST',
      body: { image, description },
      token,
    }),

  getAnalytics: (token) =>
    apiRequest('/admin/analytics', { token }),

  scanSla: (token) =>
    apiRequest('/admin/sla/scan', {
      method: 'POST',
      token,
    }),

  getEscalations: (token) =>
    apiRequest('/admin/sla/escalations', { token }),

  getWebhooks: (token) =>
    apiRequest('/admin/webhooks', { token }),

  registerWebhook: (webhookData, token) =>
    apiRequest('/admin/webhooks', {
      method: 'POST',
      body: webhookData,
      token,
    }),

  deleteWebhook: (id, token) =>
    apiRequest(`/admin/webhooks/${id}`, {
      method: 'DELETE',
      token,
    }),

  testWebhook: (id, token) =>
    apiRequest(`/admin/webhooks/${id}/test`, {
      method: 'POST',
      token,
    }),

  getSystemMetrics: (token) =>
    apiRequest('/admin/system/metrics', { token }),

  archiveResolved: ({ retentionDays = 180, dryRun = false } = {}, token) =>
    apiRequest('/admin/system/archive', {
      method: 'POST',
      body: { retentionDays, dryRun },
      token,
    }),

  getSlaForecast: ({ horizonHours = 12 } = {}, token) =>
    apiRequest(`/admin/sla/forecast?horizonHours=${encodeURIComponent(horizonHours)}`, { token }),

  getWorkOrderData: (id, token) =>
    apiRequest(`/issues/${id}/work-order?format=json`, { token }),

  getAdvisories: ({ limit = 50, offset = 0 } = {}, token) => {
    const params = new URLSearchParams()
    if (limit) params.set('limit', limit)
    if (offset) params.set('offset', offset)
    const qs = params.toString() ? `?${params.toString()}` : ''
    return apiRequest(`/admin/advisories${qs}`, { token })
  },

  createAdvisory: (data, token) =>
    apiRequest('/admin/advisories', {
      method: 'POST',
      body: data,
      token,
    }),

  deactivateAdvisory: (id, token) =>
    apiRequest(`/admin/advisories/${id}/deactivate`, {
      method: 'PATCH',
      token,
    }),

  getSmsDispatches: (token) =>
    apiRequest('/admin/sms/dispatches', { token }),

  sendTestSms: (data, token) =>
    apiRequest('/admin/sms/test', {
      method: 'POST',
      body: data,
      token,
    }),

  getBackups: (token) =>
    apiRequest('/admin/system/backups', { token }),

  createBackup: (token) =>
    apiRequest('/admin/system/backups', {
      method: 'POST',
      token,
    }),

  verifyBackup: (filename, token) =>
    apiRequest(`/admin/system/backups/${encodeURIComponent(filename)}/verify`, { token }),

  getPilotSummary: (token) =>
    apiRequest('/admin/pilot/summary', { token }),

  seedPilot: (data, token) =>
    apiRequest('/admin/pilot/seed', {
      method: 'POST',
      body: data,
      token,
    }),

  getCrossAgencyClusters: (params = {}, token) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/admin/gis/cross-agency-clusters${query ? `?${query}` : ''}`, { token });
  },

  getDepartmentWorkload: (token) =>
    apiRequest('/admin/departments/workload', { token }),

  flagJointAction: (issueId, data, token) =>
    apiRequest(`/admin/issues/${issueId}/joint-action`, {
      method: 'POST',
      body: data,
      token,
    }),

  getEscalationPolicy: (token) =>
    apiRequest('/admin/system/escalation-policy', { token }),

  updateEscalationPolicy: (rules, token) =>
    apiRequest('/admin/system/escalation-policy', {
      method: 'PATCH',
      body: rules,
      token,
    }),

  reassignToSupervisor: (issueId, data = {}, token) =>
    apiRequest(`/admin/issues/${issueId}/supervisory-reassign`, {
      method: 'POST',
      body: data,
      token,
    }),

  getDisputedIssues: (params = {}, token) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/admin/issues/disputed${query ? `?${query}` : ''}`, { token });
  },

  adjudicateDispute: (issueId, data, token) =>
    apiRequest(`/admin/issues/${issueId}/adjudicate-dispute`, {
      method: 'POST',
      body: data,
      token,
    }),

  getContractors: (params = {}, token) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/admin/contractors${query ? `?${query}` : ''}`, { token });
  },

  getContractorScorecard: (params = {}, token) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/admin/contractors/scorecard${query ? `?${query}` : ''}`, { token });
  },

  createContractor: (data, token) =>
    apiRequest('/admin/contractors', {
      method: 'POST',
      body: data,
      token,
    }),

  assignCrew: (issueId, data, token) =>
    apiRequest(`/admin/issues/${issueId}/assign-crew`, {
      method: 'POST',
      body: data,
      token,
    }),

  verifyRemediation: (issueId, data, token) =>
    apiRequest(`/admin/issues/${issueId}/verify-remediation`, {
      method: 'POST',
      body: data,
      token,
    }),

  runDiagnosticsDrill: (token) =>
    apiRequest('/admin/diagnostics/drill', { token }),

  getExecutiveDossierData: (token) =>
    apiRequest('/admin/export/executive-dossier/data', { token }),

  importWardsGeoJson: (featureCollection, token, { reassign = true } = {}) =>
    apiRequest(`/admin/wards/import-geojson?reassign=${reassign ? 'true' : 'false'}`, {
      method: 'POST',
      body: featureCollection,
      token,
    }),

  provisionPilotOfficers: (officers, token) =>
    apiRequest('/admin/pilot/officers/provision', {
      method: 'POST',
      body: { officers },
      token,
    }),

  getPilotCalibration: (token) =>
    apiRequest('/admin/pilot/calibration', { token }),

  getPilotChecklist: (token) =>
    apiRequest('/admin/pilot/checklist', { token }),
};

/**
 * Public Municipal Advisories API.
 */
export const advisoryApi = {
  getActive: ({ wardId, category } = {}) => {
    const params = new URLSearchParams()
    if (wardId) params.set('wardId', wardId)
    if (category) params.set('category', category)
    const qs = params.toString() ? `?${params.toString()}` : ''
    return apiRequest(`/advisories/active${qs}`)
  },
};

/**
 * AI Intelligence & Triage APIs.
 */
export const aiApi = {
  analyze: (title, description) =>
    apiRequest('/ai/analyze', {
      method: 'POST',
      body: { title, description },
    }),

  precheck: ({ title, description, latitude, longitude }) =>
    apiRequest('/reports/ai-precheck', {
      method: 'POST',
      body: { title, description, latitude, longitude },
    }),

  submitFeedback: (issueId, feedbackData, token) =>
    apiRequest(`/issues/${issueId}/ai-feedback`, {
      method: 'POST',
      body: feedbackData,
      token,
    }),

  translate: ({ text, targetLang, sourceLang }) =>
    apiRequest('/ai/translate', {
      method: 'POST',
      body: { text, targetLang, sourceLang },
    }),

  spamCheck: ({ title, description, latitude, longitude }, token) =>
    apiRequest('/ai/spam-check', {
      method: 'POST',
      body: { title, description, latitude, longitude },
      token,
    }),
};

/**
 * Citizen resolution feedback and reopening APIs.
 */
export const feedbackApi = {
  submit: (issueId, { rating, comment, is_satisfied }, token) =>
    apiRequest(`/issues/${issueId}/feedback`, {
      method: 'POST',
      body: { rating, comment, is_satisfied },
      token,
    }),

  getByIssue: (issueId, token) =>
    apiRequest(`/issues/${issueId}/feedback`, { token }),

  reopen: (issueId, { reason, evidenceUrl }, token) =>
    apiRequest(`/issues/${issueId}/reopen`, {
      method: 'POST',
      body: { reason, evidenceUrl },
      token,
    }),
};

/**
 * Community Discussion & Issue Comments APIs.
 */
export const commentApi = {
  getByIssue: (issueId) =>
    apiRequest(`/issues/${issueId}/comments`),

  create: (issueId, { comment }, token) =>
    apiRequest(`/issues/${issueId}/comments`, {
      method: 'POST',
      body: { comment },
      token,
    }),
};

/**
 * In-app Notification APIs.
 */
export const notificationApi = {
  getAll: ({ limit = 20, offset = 0 } = {}, token) =>
    apiRequest(`/notifications?limit=${limit}&offset=${offset}`, { token }),

  markRead: (id, token) =>
    apiRequest(`/notifications/${id}/read`, {
      method: 'PATCH',
      token,
    }),

  markAllRead: (token) =>
    apiRequest('/notifications/read-all', {
      method: 'PATCH',
      token,
    }),
};

/**
 * Configurable Categories & SLA APIs.
 */
export const categoryApi = {
  getAll: (includeAll = false) =>
    apiRequest(`/categories${includeAll ? '?all=true' : ''}`),

  create: (categoryData, token) =>
    apiRequest('/admin/categories', {
      method: 'POST',
      body: categoryData,
      token,
    }),

  update: (code, fields, token) =>
    apiRequest(`/admin/categories/${code}`, {
      method: 'PATCH',
      body: fields,
      token,
    }),
};

/**
 * Public Transparency & Issue Tracking API.
 */
export const publicApi = {
  getIssueTracking: (id) =>
    apiRequest(`/public/issues/${id}`),

  getWardsGeoJson: () =>
    apiRequest('/public/wards/geojson'),

  getCrossAgencyClusters: (params = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/public/gis/cross-agency-clusters${query ? `?${query}` : ''}`);
  },

  getVapidPublicKey: () =>
    apiRequest('/push/vapid-public-key'),
};

/**
 * Municipal Administrative Wards & Zones APIs.
 */
export const wardApi = {
  getAll: () =>
    apiRequest('/wards'),

  getGeoJson: () =>
    apiRequest('/public/wards/geojson'),

  getAnalytics: (wardId) =>
    apiRequest(`/wards/${wardId}/analytics`),

  getIssues: (wardId, params = {}) => {
    const query = new URLSearchParams(
      Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
      )
    ).toString();
    return apiRequest(`/wards/${wardId}/issues${query ? `?${query}` : ''}`);
  },
};

/**
 * Web Push Notification Subscriptions & Municipal Broadcasts (Day 107).
 */
export const pushApi = {
  subscribe: (sub, token) =>
    apiRequest('/push/subscribe', { method: 'POST', body: sub, token }),

  unsubscribe: (endpoint, token) =>
    apiRequest('/push/subscribe', { method: 'DELETE', body: { endpoint }, token }),

  getSubscriptions: (token) =>
    apiRequest('/push/subscriptions', { token }),

  broadcast: (data, token) =>
    apiRequest('/admin/push/broadcast', { method: 'POST', body: data, token }),

  notifyUser: (userId, data, token) =>
    apiRequest(`/admin/push/notify/${userId}`, { method: 'POST', body: data, token }),
};



