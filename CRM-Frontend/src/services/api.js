/**
 * Dakini CRM — Layer 2 Gateway Client Service
 * Connects React frontend directly to the Layer 2 Python FastAPI Gateway.
 */

// Base URL configured via environment or default relative /v1 via Vite proxy / reverse proxy
export const GATEWAY_BASE_URL =
  import.meta.env.VITE_GATEWAY_URL || '/v1';

// Derived root URL for load balancer / gateway health check
export const GATEWAY_ROOT_URL =
  GATEWAY_BASE_URL.startsWith('http')
    ? GATEWAY_BASE_URL.replace(/\/v1\/?$/, '')
    : '';

const TOKEN_KEY = 'dakini_access_token';
const USER_KEY = 'dakini_user_profile';

/**
 * Helper to get or generate correlation ID for frontend tracing
 */
export function generateCorrelationId() {
  return `req_fe_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Token management helpers
 */
export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token, user = null) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
      if (user) {
        localStorage.setItem(USER_KEY, JSON.stringify(user));
      }
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  } catch (err) {
    console.warn('LocalStorage access error:', err);
  }
}

/**
 * Universal fetch wrapper for Layer 2 API Gateway requests.
 * Automatically injects Correlation IDs, Bearer tokens, and handles E8 error envelopes.
 */
export async function gatewayFetch(endpoint, options = {}) {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${GATEWAY_BASE_URL}${cleanEndpoint}`;
  const correlationId = options.correlationId || generateCorrelationId();

  const headers = {
    'Content-Type': 'application/json',
    'X-Correlation-ID': correlationId,
    ...(options.headers || {}),
  };

  // Allow browser to set boundary automatically for multipart file uploads
  if (options.body instanceof FormData) {
    delete headers['Content-Type'];
  }

  const token = getStoredToken();
  if (token && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers,
    });

    const responseCorrelationId =
      response.headers.get('X-Correlation-ID') || correlationId;

    let responseData = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      responseData = await response.json();
    } else {
      responseData = await response.text();
    }

    if (!response.ok) {
      // Handle E8 normalized error schema or FastAPI detail schema
      let errorPayload;
      if (typeof responseData === 'object' && responseData?.error) {
        errorPayload = responseData.error;
      } else if (typeof responseData === 'object' && responseData?.detail) {
        const detailMessage = typeof responseData.detail === 'string'
          ? responseData.detail
          : JSON.stringify(responseData.detail);
        errorPayload = {
          code: 'HTTP_' + response.status,
          message: detailMessage,
          detail: responseData.detail,
          correlation_id: responseCorrelationId,
        };
      } else {
        errorPayload = {
          code: 'HTTP_' + response.status,
          message:
            (typeof responseData === 'object' && responseData?.message) ||
            (typeof responseData === 'string' && responseData.trim()) ||
            response.statusText ||
            'Gateway request failed',
          correlation_id: responseCorrelationId,
        };
      }

      // If token expired, clear invalid token
      if (response.status === 401) {
        setStoredToken(null);
      }

      return {
        success: false,
        status: response.status,
        error: errorPayload,
        correlationId: responseCorrelationId,
      };
    }

    return {
      success: true,
      status: response.status,
      data: responseData,
      correlationId: responseCorrelationId,
    };
  } catch (err) {
    return {
      success: false,
      status: 0,
      error: {
        code: 'GATEWAY_CONNECTION_ERROR',
        message: err.message || 'Could not connect to Layer 2 Gateway',
        correlation_id: correlationId,
      },
      correlationId,
    };
  }
}

/**
 * Gateway API methods
 */
export const gatewayApi = {
  /**
   * E2: Check health of Layer 2 Gateway and upstream backend
   */
  async checkHealth() {
    try {
      const cid = generateCorrelationId();
      let res = await fetch(`${GATEWAY_BASE_URL}/health`, {
        headers: { 'X-Correlation-ID': cid },
      });
      if (!res.ok) {
        res = await fetch(`${GATEWAY_ROOT_URL || ''}/health`, {
          headers: { 'X-Correlation-ID': cid },
        });
      }
      if (res.ok) {
        const data = await res.json();
        return { success: true, data };
      }
      return { success: false, status: res.status };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  /**
   * E4: Authenticate and obtain JWT
   */
  async login(email = 'elena.rostova@dakini.ai', password = 'password123', tenantId = 'tenant_enterprise_01') {
    const res = await gatewayFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, tenant_id: tenantId }),
    });

    if (res.success && res.data?.access_token) {
      setStoredToken(res.data.access_token, res.data.user);
    }
    return res;
  },

  /**
   * E4: Public Workspace Owner Sign-Up
   */
  async signupOwner({ name, email, password, company_name }) {
    const res = await gatewayFetch('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name,
        email,
        password,
        company_name,
      }),
    });

    if (res.success && res.data?.access_token) {
      setStoredToken(res.data.access_token, res.data.user);
    }
    return res;
  },

  logout() {
    setStoredToken(null);
  },

  /**
   * E3: Leads resource
   */
  async getLeads(params = {}) {
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([_, v]) => v !== undefined && v !== null && v !== '')
    );
    const query = new URLSearchParams(cleanParams).toString();
    const endpoint = query ? `/leads?${query}` : '/leads';
    return gatewayFetch(endpoint, { method: 'GET' });
  },

  async createLead(leadData) {
    return gatewayFetch('/leads', {
      method: 'POST',
      body: JSON.stringify(leadData),
    });
  },

  async deleteLead(leadId) {
    return gatewayFetch(`/leads/${leadId}`, { method: 'DELETE' });
  },

  async convertLead(leadId, convertData = {}) {
    return gatewayFetch(`/leads/${leadId}/convert`, {
      method: 'POST',
      body: JSON.stringify(convertData),
    });
  },

  async checkDuplicateLead(params = {}) {
    const query = new URLSearchParams(params).toString();
    return gatewayFetch(`/leads/check-duplicate?${query}`, { method: 'GET' });
  },

  async assignLeads(leadIds, assigneeId) {
    return gatewayFetch('/leads/assign', {
      method: 'POST',
      body: JSON.stringify({
        lead_ids: Array.isArray(leadIds) ? leadIds : [leadIds],
        assignee_id: assigneeId,
      }),
    });
  },

  async assignLead(leadId, assigneeId) {
    return gatewayFetch(`/leads/${leadId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ assignee_id: assigneeId }),
    });
  },

  async bulkImportLeads(file) {
    const formData = new FormData();
    formData.append('file', file);
    return gatewayFetch('/leads/bulk-import', {
      method: 'POST',
      body: formData,
    });
  },

  async getLeadImportHistory() {
    return gatewayFetch('/leads/imports', {
      method: 'GET',
    });
  },

  async allowImportDuplicates(batchId, { rowNumbers = [], allowAll = false } = {}) {
    return gatewayFetch(`/leads/imports/${batchId}/allow-duplicates`, {
      method: 'POST',
      body: JSON.stringify({
        row_numbers: rowNumbers,
        allow_all: allowAll,
      }),
    });
  },

  /**
   * E3: Deals & Dynamic Pipelines resource
   */
  async getPipelines() {
    return gatewayFetch('/pipelines', { method: 'GET' });
  },

  async createPipelineStage(pipelineId, stageData) {
    return gatewayFetch(`/pipelines/${pipelineId}/stages`, {
      method: 'POST',
      body: JSON.stringify(stageData),
    });
  },

  async updatePipelineStage(pipelineId, stageId, stageData) {
    return gatewayFetch(`/pipelines/${pipelineId}/stages/${stageId}`, {
      method: 'PUT',
      body: JSON.stringify(stageData),
    });
  },

  async reorderPipelineStages(pipelineId, stageIds) {
    return gatewayFetch(`/pipelines/${pipelineId}/stages/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ stage_ids: stageIds }),
    });
  },

  async deletePipelineStage(pipelineId, stageId, reassignTo = null) {
    const query = reassignTo ? `?reassign_to=${encodeURIComponent(reassignTo)}` : '';
    return gatewayFetch(`/pipelines/${pipelineId}/stages/${stageId}${query}`, {
      method: 'DELETE',
    });
  },

  async getDeals() {
    return gatewayFetch('/deals', { method: 'GET' });
  },

  async createDeal(dealData) {
    return gatewayFetch('/deals', {
      method: 'POST',
      body: JSON.stringify(dealData),
    });
  },

  async updateDealStage(dealId, stage, stageId = null) {
    const payload = stageId ? { stage_id: stageId, ...(stage ? { stage } : {}) } : { stage };
    return gatewayFetch(`/deals/${dealId}/stage`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteDeal(dealId) {
    return gatewayFetch(`/deals/${dealId}`, { method: 'DELETE' });
  },

  async checkDuplicateDeal(params = {}) {
    const query = new URLSearchParams(params).toString();
    return gatewayFetch(`/deals/check-duplicate?${query}`, { method: 'GET' });
  },

  async cleanupStaleLeads(retentionDays = 30) {
    return gatewayFetch(`/leads/cleanup-stale?retention_days=${retentionDays}`, { method: 'POST' });
  },

  async deleteTask(taskId) {
    return gatewayFetch(`/tasks/${taskId}`, { method: 'DELETE' });
  },

  /**
   * Products resource (Live Supabase DB)
   */
  async getProducts() {
    return gatewayFetch('/products', { method: 'GET' });
  },

  async createProduct(productData) {
    return gatewayFetch('/products', {
      method: 'POST',
      body: JSON.stringify(productData),
    });
  },

  /**
   * Accounts resource (Live Supabase DB)
   */
  async getAccounts(params = {}) {
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([_, v]) => v !== undefined && v !== null && v !== '')
    );
    const query = new URLSearchParams(cleanParams).toString();
    const endpoint = query ? `/accounts?${query}` : '/accounts';
    return gatewayFetch(endpoint, { method: 'GET' });
  },

  async createAccount(accountData) {
    return gatewayFetch('/accounts', {
      method: 'POST',
      body: JSON.stringify(accountData),
    });
  },

  async deleteAccount(accountId) {
    return gatewayFetch(`/accounts/${accountId}`, { method: 'DELETE' });
  },

  async checkDuplicateAccount(params = {}) {
    const query = new URLSearchParams(params).toString();
    return gatewayFetch(`/accounts/check-duplicate?${query}`, { method: 'GET' });
  },

  /**
   * Contacts resource (Live Supabase DB)
   */
  async getContacts(params = {}) {
    const cleanParams = Object.fromEntries(
      Object.entries(params).filter(([_, v]) => v !== undefined && v !== null && v !== '')
    );
    const query = new URLSearchParams(cleanParams).toString();
    const endpoint = query ? `/contacts?${query}` : '/contacts';
    return gatewayFetch(endpoint, { method: 'GET' });
  },

  async createContact(contactData) {
    return gatewayFetch('/contacts', {
      method: 'POST',
      body: JSON.stringify(contactData),
    });
  },

  async deleteContact(contactId) {
    return gatewayFetch(`/contacts/${contactId}`, { method: 'DELETE' });
  },

  async checkDuplicateContact(params = {}) {
    const query = new URLSearchParams(params).toString();
    return gatewayFetch(`/contacts/check-duplicate?${query}`, { method: 'GET' });
  },


  /**
   * Campaigns resource (Live Supabase DB)
   */
  async getCampaigns() {
    return gatewayFetch('/campaigns?limit=1000', { method: 'GET' });
  },

  async getCampaignLeads(campaignId) {
    return gatewayFetch(`/campaigns/${campaignId}/leads`, { method: 'GET' });
  },

  async createCampaign(campaignData) {
    return gatewayFetch('/campaigns', {
      method: 'POST',
      body: JSON.stringify(campaignData),
    });
  },

  async deleteCampaign(campaignId) {
    return gatewayFetch(`/campaigns/${campaignId}`, { method: 'DELETE' });
  },

  async assignCampaignManager(campaignId, managerId) {
    return gatewayFetch(`/campaigns/${campaignId}/assign-manager`, {
      method: 'PATCH',
      body: JSON.stringify({ manager_id: managerId }),
    });
  },

  /**
   * Tasks resource (Live Supabase DB)
   */
  async getTasks() {
    return gatewayFetch('/tasks', { method: 'GET' });
  },

  async createTask(taskData) {
    return gatewayFetch('/tasks', {
      method: 'POST',
      body: JSON.stringify(taskData),
    });
  },

  async updateTaskStatus(taskId, status) {
    return gatewayFetch('/tasks/' + taskId + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  /**
   * Calendar resource (Live Supabase DB)
   */
  async getCalendarEvents(status = 'all', scope = 'personal') {
    const params = new URLSearchParams();
    if (status && status !== 'all') params.append('status', status);
    if (scope) params.append('scope', scope);
    const query = params.toString() ? `?${params.toString()}` : '';
    return gatewayFetch(`/calendar${query}`, { method: 'GET' });
  },

  async createCalendarEvent(eventData) {
    return gatewayFetch('/calendar', {
      method: 'POST',
      body: JSON.stringify(eventData),
    });
  },

  async updateCalendarEventStatus(eventId, status) {
    return gatewayFetch(`/calendar/${eventId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  async deleteCalendarEvent(eventId) {
    return gatewayFetch(`/calendar/${eventId}`, { method: 'DELETE' });
  },

  /**
   * Teams resource
   */
  async getTeams(status = 'active') {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return gatewayFetch(`/teams${query}`, { method: 'GET' });
  },

  async createTeam(teamData) {
    return gatewayFetch('/teams', {
      method: 'POST',
      body: JSON.stringify(teamData),
    });
  },

  async getTeam(teamId) {
    return gatewayFetch(`/teams/${teamId}`, { method: 'GET' });
  },

  async updateTeam(teamId, teamData) {
    return gatewayFetch(`/teams/${teamId}`, {
      method: 'PATCH',
      body: JSON.stringify(teamData),
    });
  },

  async deactivateTeam(teamId) {
    return gatewayFetch(`/teams/${teamId}/deactivate`, { method: 'POST' });
  },

  async addTeamMember(teamId, userId) {
    return gatewayFetch(`/teams/${teamId}/members`, {
      method: 'POST',
      body: JSON.stringify({ user_id: userId }),
    });
  },

  async removeTeamMember(teamId, userId) {
    return gatewayFetch(`/teams/${teamId}/members/${userId}`, { method: 'DELETE' });
  },

  async transferTeamMember(teamId, userId, targetTeamId) {
    return gatewayFetch(`/teams/${teamId}/members/${userId}/transfer`, {
      method: 'POST',
      body: JSON.stringify({ target_team_id: targetTeamId }),
    });
  },

  /**
   * Users resource
   */
  async getUsers(params = {}) {
    const searchParams = new URLSearchParams();
    if (params.skip !== undefined) searchParams.set('skip', params.skip);
    if (params.limit !== undefined) searchParams.set('limit', params.limit);
    if (params.team_id) searchParams.set('team_id', params.team_id);
    if (params.role) searchParams.set('role', params.role);
    if (params.status) searchParams.set('status', params.status);
    const qs = searchParams.toString();
    return gatewayFetch(`/users${qs ? `?${qs}` : ''}`, { method: 'GET' });
  },

  async createUser(userData) {
    return gatewayFetch('/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  },

  async getUser(userId) {
    return gatewayFetch(`/users/${userId}`, { method: 'GET' });
  },

  async updateUser(userId, userData) {
    return gatewayFetch(`/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(userData),
    });
  },

  async resetUserPassword(userId) {
    return gatewayFetch(`/users/${userId}/reset-password`, { method: 'POST' });
  },

  async deactivateUser(userId) {
    return gatewayFetch(`/users/${userId}/deactivate`, { method: 'POST' });
  },

  async reactivateUser(userId) {
    return gatewayFetch(`/users/${userId}/reactivate`, { method: 'POST' });
  },

  async changePassword(oldPassword, newPassword) {
    return gatewayFetch('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
    });
  },

  /**
   * E3 & E5: Copilot AI Assistant
   */

  /**
   * Calls & AI Transcripts resource (Live Supabase DB)
   */
  async getCallAnalyses(params = {}) {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/calls/analysis?${query}` : '/calls/analysis';
    return gatewayFetch(endpoint, { method: 'GET' });
  },

  async getCallAnalysis(analysisId) {
    return gatewayFetch(`/calls/analysis/${analysisId}`, { method: 'GET' });
  },

  async deleteCallAnalysis(analysisId) {
    return gatewayFetch(`/calls/analysis/${analysisId}`, { method: 'DELETE' });
  },

  async createCallTranscript(data) {
    return gatewayFetch('/calls/transcripts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async createCallAnalysis(data) {
    return gatewayFetch('/calls/analysis', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async ingestCallAndAnalysis(data) {
    return gatewayFetch('/calls/ingest', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getCallMetrics(params = {}) {
    const query = new URLSearchParams(params).toString();
    const endpoint = query ? `/calls/metrics?${query}` : '/calls/metrics';
    return gatewayFetch(endpoint, { method: 'GET' });
  },

  async sendAgentMessage(message, history = []) {
    return gatewayFetch('/agent', {
      method: 'POST',
      body: JSON.stringify({ message, history }),
      headers: { 'X-Mock-Fallback': 'false' },
    });
  },

  /**
   * Meta Ads Lead Ingestion & OAuth Integration
   */
  async getMetaIntegrations() {
    return gatewayFetch('/meta-ads/integrations', { method: 'GET' });
  },

  async getMetaOAuthUrl() {
    return gatewayFetch('/meta-ads/oauth/url', { method: 'GET' });
  },

  async exchangeMetaOAuthCode(code, redirectUri) {
    return gatewayFetch('/meta-ads/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ code, redirect_uri: redirectUri }),
    });
  },

  async manualConnectMetaPage(pageId, pageName, pageAccessToken) {
    return gatewayFetch('/meta-ads/manual-connect', {
      method: 'POST',
      body: JSON.stringify({
        page_id: pageId,
        page_name: pageName,
        page_access_token: pageAccessToken,
      }),
    });
  },

  async disconnectMetaPage(pageId) {
    return gatewayFetch(`/meta-ads/integrations/${pageId}`, {
      method: 'DELETE',
    });
  },

  async syncMetaLeads(pageId = null) {
    const qs = pageId ? `?page_id=${encodeURIComponent(pageId)}` : '';
    return gatewayFetch(`/meta-ads/sync${qs}`, {
      method: 'POST',
    });
  },

  /**
   * Real Database Inbox & Communication
   */
  async getEmails(folder = null) {
    const qs = folder ? `?folder=${encodeURIComponent(folder)}` : '';
    return gatewayFetch(`/inbox${qs}`, { method: 'GET' });
  },

  async sendEmail(emailData) {
    return gatewayFetch('/inbox', {
      method: 'POST',
      body: JSON.stringify(emailData),
    });
  },

  async markEmailRead(emailId, unread = false) {
    return gatewayFetch(`/inbox/${emailId}/read`, {
      method: 'PATCH',
      body: JSON.stringify({ unread }),
    });
  },

  async deleteEmail(emailId) {
    return gatewayFetch(`/inbox/${emailId}`, {
      method: 'DELETE',
    });
  },

  /**
   * Autonomous AI Worker Agents & Approvals
   */
  async getAgents() {
    return gatewayFetch('/agents', { method: 'GET' });
  },

  async createAgent(agentData) {
    return gatewayFetch('/agents', {
      method: 'POST',
      body: JSON.stringify(agentData),
    });
  },

  async updateAgent(agentId, updates) {
    return gatewayFetch(`/agents/${agentId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async getApprovals() {
    return gatewayFetch('/approvals', { method: 'GET' });
  },

  async resolveApproval(approvalId, action) {
    return gatewayFetch(`/approvals/${approvalId}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  /**
   * Automations
   */
  async getAutomations() {
    return gatewayFetch('/automations', { method: 'GET' });
  },

  async createAutomation(autoData) {
    return gatewayFetch('/automations', {
      method: 'POST',
      body: JSON.stringify(autoData),
    });
  },

  async updateAutomation(autoId, updates) {
    return gatewayFetch(`/automations/${autoId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async deleteAutomation(autoId) {
    return gatewayFetch(`/automations/${autoId}`, {
      method: 'DELETE',
    });
  },
};

export default gatewayApi;

