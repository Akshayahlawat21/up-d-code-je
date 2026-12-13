const ANALYTICS_BASE_URL = (import.meta.env.VITE_ANALYTICS_BASE_URL || '/v1/analytics').replace(/\/$/, '');
const GATEWAY_MODE = true;
const DIRECT_MODE = false;

const _analyticsCache = new Map();
const _inFlightRequests = new Map();
const _sessionWonDay = new Map();

export function clearAnalyticsCache() {
  _analyticsCache.clear();
  _inFlightRequests.clear();
  _sessionWonDay.clear();
}

function isCacheFresh(path) {
  return _analyticsCache.has(path);
}

function getFreshCached(path) {
  const entry = _analyticsCache.get(path);
  return entry ? entry.data : null;
}

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('dakini_user_profile') || 'null');
  } catch {
    return null;
  }
}

function requestHeaders() {
  const headers = { Accept: 'application/json' };

  if (GATEWAY_MODE) {
    let token = null;
    try { token = localStorage.getItem('dakini_access_token'); } catch { /* private browsing */ }
    if (!token) {
      throw new Error('Please sign in again before opening analytics. The gateway requires a valid access token.');
    }
    headers.Authorization = `Bearer ${token}`;
    // Do not send a client-selected tenant in gateway mode. Layer 2 derives
    // the tenant from its verified JWT and forwards that trusted context.
    return headers;
  }

  const tenantId = import.meta.env.VITE_TENANT_ID || readStoredUser()?.tenant_id || readStoredUser()?.organization_id;
  if (!tenantId) {
    throw new Error('Analytics is not configured: set VITE_TENANT_ID to the existing organization UUID or slug, or sign in with a stored tenant profile.');
  }
  // Direct mode is intended for local development only. The Layer 9 service
  // must not be exposed directly to untrusted clients in deployed environments.
  headers['X-Tenant-Id'] = tenantId;
  const storedUser = readStoredUser();
  if (storedUser?.id) headers['X-User-Id'] = String(storedUser.id);
  if (storedUser?.role || storedUser?.roles) {
    const r = Array.isArray(storedUser.roles) ? storedUser.roles.join(',') : String(storedUser.role);
    headers['X-User-Roles'] = r;
  }
  try {
    const token = localStorage.getItem('dakini_access_token');
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch { /* local storage unavailable */ }
  return headers;
}

function reportPath(path) {
  const clean = String(path).replace(/^\/?(v1\/)?(reports\/)?/, '');
  return `/reports/${clean}`;
}

async function analyticsRequest(path, bypassCache = false) {
  if (!bypassCache && _analyticsCache.has(path)) {
    return _analyticsCache.get(path).data;
  }

  if (!bypassCache && _inFlightRequests.has(path)) {
    return _inFlightRequests.get(path);
  }

  const requestPromise = (async () => {
    const response = await fetch(`${ANALYTICS_BASE_URL}${path}`, {
      method: 'GET',
      headers: requestHeaders(),
      credentials: 'same-origin'
    });
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? await response.json().catch(() => ({}))
      : await response.text().catch(() => '');
    if (!response.ok) {
      const detail = typeof payload?.detail === 'string'
        ? payload.detail
        : payload?.error?.message || `Analytics request failed (${response.status})`;
      throw new Error(detail);
    }
    _analyticsCache.set(path, { timestamp: Date.now(), data: payload });
    return payload;
  })();

  _inFlightRequests.set(path, requestPromise);

  try {
    return await requestPromise;
  } finally {
    if (_inFlightRequests.get(path) === requestPromise) {
      _inFlightRequests.delete(path);
    }
  }
}

function buildQuery(params = {}) {
  const parts = [];
  for (const [key, val] of Object.entries(params)) {
    if (val != null && val !== '' && val !== 'all') {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`);
    }
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

function canonicalStage(stage, status) {
  const raw = String(stage || status || '').trim();
  const norm = raw.toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (['won', 'closed won'].includes(norm)) return 'Won';
  if (['lost', 'closed lost', 'cancelled', 'canceled'].includes(norm)) return 'Lost';
  if (norm.includes('negotiat')) return 'Negotiation';
  if (norm.includes('proposal') || norm.includes('quote')) return 'Proposal';
  if (['qualified', 'qualification', 'discovery', 'prospecting', 'new', 'open'].includes(norm)) return 'Qualified';
  return raw || 'Unspecified';
}

function stageWeight(stageName, probability) {
  if (stageName === 'Won' || stageName === 'Lost') return 0;
  if (stageName === 'Negotiation') return 0.85;
  if (stageName === 'Proposal') return 0.75;
  if (stageName === 'Qualified') return 0.5;
  if (stageName === 'Discovery') return 0.4;
  const prob = Number(probability);
  return Number.isFinite(prob) ? Math.max(0, Math.min(1, prob / 100)) : 0.5;
}

function dealMatchesFilters(deal, campaignId, productId) {
  if (!deal) return false;
  if (campaignId) {
    const cid = String(campaignId);
    const matchesCid = String(deal.campaign_id || '') === cid
      || (Array.isArray(deal.campaign_ids) && deal.campaign_ids.map(String).includes(cid));
    if (!matchesCid) return false;
  }
  if (productId) {
    const pid = String(productId);
    const matchesPid = String(deal.product_id || '') === pid
      || (Array.isArray(deal.product_ids) && deal.product_ids.map(String).includes(pid));
    if (!matchesPid) return false;
  }
  return true;
}

function toIsoDay(rawDate, fallbackToday = false) {
  if (!rawDate) return fallbackToday ? new Date().toISOString().slice(0, 10) : null;
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return fallbackToday ? new Date().toISOString().slice(0, 10) : null;
  return parsed.toISOString().slice(0, 10);
}

function isDayInRange(day, startDate, endDate) {
  if (!day) return true;
  if (startDate && day < String(startDate).slice(0, 10)) return false;
  if (endDate && day > String(endDate).slice(0, 10)) return false;
  return true;
}

function summarizeDeal(deal, campaignId, productId, wasAlreadyWon = false) {
  if (!deal || !dealMatchesFilters(deal, campaignId, productId)) {
    return { active: false, isOpen: false, isWon: false, stage: null, amount: 0, weighted: 0, day: null, createdDay: null, currency: 'USD', ownerId: '', ownerName: '' };
  }
  const stage = canonicalStage(deal.stage, deal.status);
  const amount = Number(deal.amount ?? deal.value ?? 0) || 0;
  const isWon = stage === 'Won';
  const isLost = stage === 'Lost' || stage.toLowerCase() === 'closed';
  const isOpen = !isWon && !isLost;
  const weighted = isOpen ? amount * stageWeight(stage, deal.display_probability ?? deal.probability) : 0;
  const dealId = deal.id ? String(deal.id).toLowerCase() : '';
  const explicitDay = toIsoDay(deal.close_date || deal.closed_at, false);
  const createdDay = toIsoDay(deal.created_at || deal.createdAt, true);
  let day;
  if (isWon && !wasAlreadyWon) {
    day = explicitDay || toIsoDay(new Date().toISOString(), true);
    if (dealId) _sessionWonDay.set(dealId, day);
  } else if (isWon && wasAlreadyWon) {
    day = (dealId && _sessionWonDay.get(dealId)) || explicitDay || createdDay;
  } else {
    day = explicitDay || createdDay;
  }
  return {
    active: true,
    isOpen,
    isWon,
    stage,
    amount,
    weighted,
    day,
    createdDay,
    currency: String(deal.currency || 'USD'),
    ownerId: String(deal.owner_id || ''),
    ownerName: String(deal.owner || '').toLowerCase(),
  };
}

function applyDealChangeToCache(prevDeal, nextDeal, eventType = 'UPDATE') {
  if (_analyticsCache.size === 0) return false;
  const now = Date.now();
  let updatedAny = false;
  const effectiveNext = eventType === 'DELETE' ? null : nextDeal;
  const effectivePrev = eventType === 'INSERT' ? null : prevDeal;

  for (const [path, entry] of _analyticsCache.entries()) {
    if (!entry?.data) continue;
    const [basePath, qs = ''] = path.split('?');
    const params = new URLSearchParams(qs);
    const campaignId = params.get('campaign_id');
    const productId = params.get('product_id');

    const prevWasWon = effectivePrev ? canonicalStage(effectivePrev.stage, effectivePrev.status) === 'Won' : false;
    const prevSum = summarizeDeal(effectivePrev, campaignId, productId, true);
    const nextSum = summarizeDeal(effectiveNext, campaignId, productId, prevWasWon);

    if (!prevSum.active && !nextSum.active) continue;

    if (basePath === '/reports/overview') {
      const ov = entry.data;
      const prevOpenInPeriod = prevSum.isOpen && isDayInRange(prevSum.createdDay, ov.start_date, ov.end_date);
      const nextOpenInPeriod = nextSum.isOpen && isDayInRange(nextSum.createdDay, ov.start_date, ov.end_date);
      const openDeltaCount = (nextOpenInPeriod ? 1 : 0) - (prevOpenInPeriod ? 1 : 0);
      const openDeltaVal = (nextOpenInPeriod ? nextSum.amount : 0) - (prevOpenInPeriod ? prevSum.amount : 0);
      const weightedDelta = (nextOpenInPeriod ? nextSum.weighted : 0) - (prevOpenInPeriod ? prevSum.weighted : 0);

      const prevWonInPeriod = prevSum.isWon && isDayInRange(prevSum.day, ov.start_date, ov.end_date);
      const nextWonInPeriod = nextSum.isWon && isDayInRange(nextSum.day, ov.start_date, ov.end_date);
      const wonDeltaCount = (nextWonInPeriod ? 1 : 0) - (prevWonInPeriod ? 1 : 0);
      const wonDeltaVal = (nextWonInPeriod ? nextSum.amount : 0) - (prevWonInPeriod ? prevSum.amount : 0);

      if (!openDeltaCount && !openDeltaVal && !weightedDelta && !wonDeltaCount && !wonDeltaVal) continue;

      const byCurr = { ...(ov.closed_won_revenue_by_currency || {}) };
      if (prevWonInPeriod) {
        byCurr[prevSum.currency] = Math.max(0, (Number(byCurr[prevSum.currency]) || 0) - prevSum.amount);
        if (byCurr[prevSum.currency] === 0 && Object.keys(byCurr).length > 1) delete byCurr[prevSum.currency];
      }
      if (nextWonInPeriod) {
        byCurr[nextSum.currency] = (Number(byCurr[nextSum.currency]) || 0) + nextSum.amount;
      }
      const currencies = Object.keys(byCurr).filter((c) => byCurr[c] > 0 || byCurr[c] === 0);
      const nextClosedWon = currencies.length <= 1
        ? (currencies.length === 1 ? byCurr[currencies[0]] : Math.max(0, (Number(ov.closed_won_revenue) || 0) + wonDeltaVal))
        : null;

      entry.data = {
        ...ov,
        open_opportunities: Math.max(0, (Number(ov.open_opportunities) || 0) + openDeltaCount),
        open_pipeline_value: Math.max(0, (Number(ov.open_pipeline_value) || 0) + openDeltaVal),
        weighted_pipeline_value: Math.max(0, (Number(ov.weighted_pipeline_value) || 0) + weightedDelta),
        deals_won: Math.max(0, (Number(ov.deals_won) || 0) + wonDeltaCount),
        closed_won_revenue: nextClosedWon,
        closed_won_revenue_by_currency: byCurr,
      };
      entry.timestamp = now;
      updatedAny = true;
    } else if (basePath === '/reports/pipeline-by-stage' && Array.isArray(entry.data.data)) {
      if (prevSum.stage === nextSum.stage && prevSum.amount === nextSum.amount) continue;
      const stageMap = new Map(entry.data.data.map((row) => [row.stage, { ...row }]));
      if (prevSum.active && prevSum.stage) {
        const cur = stageMap.get(prevSum.stage);
        if (cur) {
          cur.opportunity_count = Math.max(0, (Number(cur.opportunity_count) || 0) - 1);
          cur.value = Math.max(0, (Number(cur.value) || 0) - prevSum.amount);
          cur.weighted_value = Math.max(0, (Number(cur.weighted_value) || 0) - prevSum.weighted);
        }
      }
      if (nextSum.active && nextSum.stage) {
        const cur = stageMap.get(nextSum.stage) || {
          stage: nextSum.stage,
          opportunity_count: 0,
          value: 0,
          weighted_value: 0,
        };
        cur.opportunity_count = (Number(cur.opportunity_count) || 0) + 1;
        cur.value = (Number(cur.value) || 0) + nextSum.amount;
        cur.weighted_value = (Number(cur.weighted_value) || 0) + nextSum.weighted;
        stageMap.set(nextSum.stage, cur);
      }
      entry.data = { ...entry.data, data: Array.from(stageMap.values()) };
      entry.timestamp = now;
      updatedAny = true;
    } else if (basePath === '/reports/revenue-trend' && Array.isArray(entry.data.data)) {
      const prevMonth = prevSum.isWon && prevSum.day ? prevSum.day.slice(0, 7) : null;
      const nextMonth = nextSum.isWon && nextSum.day ? nextSum.day.slice(0, 7) : null;
      if (prevMonth === nextMonth && prevSum.isWon === nextSum.isWon && prevSum.amount === nextSum.amount) continue;
      let changed = false;
      const nextRows = entry.data.data.map((row) => {
        const rowYm = String(row.month || '').slice(0, 7);
        let rev = Number(row.revenue) || 0;
        let won = Number(row.deals_won) || 0;
        if (prevMonth && rowYm === prevMonth) {
          rev = Math.max(0, rev - prevSum.amount);
          won = Math.max(0, won - 1);
          changed = true;
        }
        if (nextMonth && rowYm === nextMonth) {
          rev += nextSum.amount;
          won += 1;
          changed = true;
        }
        return { ...row, revenue: Math.round(rev * 100) / 100, deals_won: won };
      });
      if (changed) {
        entry.data = { ...entry.data, data: nextRows };
        entry.timestamp = now;
        updatedAny = true;
      }
    } else if (basePath === '/reports/target-pace' && Array.isArray(entry.data.data)) {
      const tp = entry.data;
      const prevWonInPeriod = prevSum.isWon && isDayInRange(prevSum.day, tp.start_date, tp.end_date);
      const nextWonInPeriod = nextSum.isWon && isDayInRange(nextSum.day, tp.start_date, tp.end_date);
      if (!prevWonInPeriod && !nextWonInPeriod) continue;
      const nextRows = tp.data.map((row) => {
        let actual = Number(row.actual_revenue) || 0;
        if (prevWonInPeriod && String(row.currency || 'USD') === prevSum.currency) {
          actual = Math.max(0, actual - prevSum.amount);
        }
        if (nextWonInPeriod && String(row.currency || 'USD') === nextSum.currency) {
          actual += nextSum.amount;
        }
        const target = Number(row.target_amount) || 0;
        const attainment = target ? Math.round((actual * 10000) / target) / 100 : row.attainment_percent;
        const expectedToDate = Number(row.expected_revenue_to_date) || 0;
        return {
          ...row,
          actual_revenue: actual,
          attainment_percent: attainment,
          ahead_or_behind: Math.round((actual - expectedToDate) * 100) / 100,
        };
      });
      entry.data = { ...tp, data: nextRows };
      entry.timestamp = now;
      updatedAny = true;
    } else if (basePath === '/reports/quota-leaderboard' && Array.isArray(entry.data.data)) {
      const ql = entry.data;
      const prevWonInPeriod = prevSum.isWon && isDayInRange(prevSum.day, ql.start_date, ql.end_date);
      const nextWonInPeriod = nextSum.isWon && isDayInRange(nextSum.day, ql.start_date, ql.end_date);
      let changed = false;
      const nextRows = ql.data.map((rep) => {
        const repId = String(rep.user_id || '');
        const repName = String(rep.name || '').toLowerCase();
        const matchesPrev = prevSum.active && ((prevSum.ownerId && repId === prevSum.ownerId) || (!prevSum.ownerId && prevSum.ownerName && repName === prevSum.ownerName));
        const matchesNext = nextSum.active && ((nextSum.ownerId && repId === nextSum.ownerId) || (!nextSum.ownerId && nextSum.ownerName && repName === nextSum.ownerName));
        if (!matchesPrev && !matchesNext) return rep;
        let wonRev = Number(rep.won_revenue) || 0;
        let wonCnt = Number(rep.deals_won) || 0;
        let openPipe = Number(rep.open_pipeline_value) || 0;
        if (matchesPrev) {
          if (prevSum.isOpen) openPipe = Math.max(0, openPipe - prevSum.amount);
          if (prevWonInPeriod && String(rep.currency || 'USD') === prevSum.currency) {
            wonRev = Math.max(0, wonRev - prevSum.amount);
            wonCnt = Math.max(0, wonCnt - 1);
          }
          changed = true;
        }
        if (matchesNext) {
          if (nextSum.isOpen) openPipe += nextSum.amount;
          if (nextWonInPeriod && String(rep.currency || 'USD') === nextSum.currency) {
            wonRev += nextSum.amount;
            wonCnt += 1;
          }
          changed = true;
        }
        const target = Number(rep.target_amount) || 0;
        return {
          ...rep,
          won_revenue: wonRev,
          deals_won: wonCnt,
          open_pipeline_value: openPipe,
          attainment_percent: target ? Math.round((wonRev * 10000) / target) / 100 : rep.attainment_percent,
        };
      });
      if (changed) {
        entry.data = { ...ql, data: nextRows };
        entry.timestamp = now;
        updatedAny = true;
      }
    }
  }
  return updatedAny;
}

function applyLeadChangeToCache(prevLead, nextLead, eventType = 'UPDATE') {
  if (_analyticsCache.size === 0) return false;
  const now = Date.now();
  let updatedAny = false;
  const effectivePrev = eventType === 'INSERT' ? null : prevLead;
  const effectiveNext = eventType === 'DELETE' ? null : nextLead;

  for (const [path, entry] of _analyticsCache.entries()) {
    if (!entry?.data) continue;
    const [basePath, qs = ''] = path.split('?');
    if (basePath !== '/reports/overview') continue;
    const params = new URLSearchParams(qs);
    const campaignId = params.get('campaign_id');
    const productId = params.get('product_id');

    const matchesLead = (lead) => {
      if (!lead) return false;
      if (campaignId && String(lead.campaign_id || '') !== String(campaignId)) return false;
      if (productId && String(lead.product_id || '') !== String(productId)) return false;
      return isDayInRange(toIsoDay(lead.created_at || lead.createdAt, true), entry.data.start_date, entry.data.end_date);
    };

    const prevIn = matchesLead(effectivePrev);
    const nextIn = matchesLead(effectiveNext);
    const prevConv = prevIn && String(effectivePrev?.status || '').toLowerCase() === 'converted';
    const nextConv = nextIn && String(effectiveNext?.status || '').toLowerCase() === 'converted';
    const leadDelta = (nextIn ? 1 : 0) - (prevIn ? 1 : 0);
    const convDelta = (nextConv ? 1 : 0) - (prevConv ? 1 : 0);
    if (!leadDelta && !convDelta) continue;

    const totalLeads = Math.max(0, (Number(entry.data.total_leads) || 0) + leadDelta);
    const convertedLeads = Math.max(0, (Number(entry.data.converted_leads) || 0) + convDelta);
    entry.data = {
      ...entry.data,
      total_leads: totalLeads,
      converted_leads: convertedLeads,
      lead_conversion_rate_percent: totalLeads ? Math.round((convertedLeads * 10000) / totalLeads) / 100 : 0,
    };
    entry.timestamp = now;
    updatedAny = true;
  }
  return updatedAny;
}

export const analyticsApi = {
  clearCache: clearAnalyticsCache,
  applyDealChange: applyDealChangeToCache,
  applyLeadChange: applyLeadChangeToCache,
  getOverview: (period = 'month', bypass = false, campaignId = null, productId = null) =>
    analyticsRequest(`${reportPath('overview')}${buildQuery({ period, campaign_id: campaignId, product_id: productId })}`, bypass),
  getRevenueTrend: (months = 6, bypass = false, campaignId = null, productId = null) =>
    analyticsRequest(`${reportPath('revenue-trend')}${buildQuery({ months, campaign_id: campaignId, product_id: productId })}`, bypass),
  getPipelineByStage: (bypass = false, campaignId = null, productId = null) =>
    analyticsRequest(`${reportPath('pipeline-by-stage')}${buildQuery({ campaign_id: campaignId, product_id: productId })}`, bypass),
  getLeadSources: (period = 'last_30_days', bypass = false, campaignId = null, productId = null) =>
    analyticsRequest(`${reportPath('lead-sources')}${buildQuery({ period, campaign_id: campaignId, product_id: productId })}`, bypass),
  getConversionFunnel: (period = 'last_30_days', bypass = false, campaignId = null, productId = null) =>
    analyticsRequest(`${reportPath('conversion-funnel')}${buildQuery({ period, campaign_id: campaignId, product_id: productId })}`, bypass),
  getActivityPerformance: (period = 'last_30_days', bypass = false) =>
    analyticsRequest(`${reportPath('activity-performance')}${buildQuery({ period })}`, bypass),
  getQuotaLeaderboard: (period = 'month', bypass = false) =>
    analyticsRequest(`${reportPath('quota-leaderboard')}${buildQuery({ period })}`, bypass),
  getTargetPace: (period = 'quarter', bypass = false) =>
    analyticsRequest(`${reportPath('target-pace')}${buildQuery({ period })}`, bypass),
  hasDashboardCache: (period = 'month', campaignId = 'all', productId = 'all') => (
    isCacheFresh(`${reportPath('overview')}${buildQuery({ period, campaign_id: campaignId, product_id: productId })}`)
  ),
  getDashboardCache: (period = 'month', campaignId = 'all', productId = 'all') => {
    const overview = getFreshCached(`${reportPath('overview')}${buildQuery({ period, campaign_id: campaignId, product_id: productId })}`);
    if (!overview) return null;
    const revenue = getFreshCached(`${reportPath('revenue-trend')}${buildQuery({ months: 6, campaign_id: campaignId, product_id: productId })}`);
    const pipeline = getFreshCached(`${reportPath('pipeline-by-stage')}${buildQuery({ campaign_id: campaignId, product_id: productId })}`);
    const team = getFreshCached(`${reportPath('quota-leaderboard')}${buildQuery({ period })}`);
    const targetPace = getFreshCached(`${reportPath('target-pace')}${buildQuery({ period })}`);
    return {
      overview,
      revenue: Array.isArray(revenue?.data) ? revenue.data : [],
      pipeline: Array.isArray(pipeline?.data) ? pipeline.data : [],
      team: Array.isArray(team?.data) ? team.data : [],
      targetPace: Array.isArray(targetPace?.data) ? targetPace.data : [],
    };
  },
  prefetchDefault: (bypass = false) => Promise.allSettled([
    analyticsApi.getOverview('month', bypass, 'all', 'all'),
    analyticsApi.getRevenueTrend(6, bypass, 'all', 'all'),
    analyticsApi.getPipelineByStage(bypass, 'all', 'all'),
    analyticsApi.getQuotaLeaderboard('month', bypass),
    analyticsApi.getTargetPace('month', bypass),
  ]),
  async downloadCsv(report, period = 'month', months = 6) {
    const response = await fetch(
      `${ANALYTICS_BASE_URL}${reportPath('export.csv')}?report=${encodeURIComponent(report)}&period=${encodeURIComponent(period)}&months=${months}`,
      { method: 'GET', headers: requestHeaders(), credentials: 'same-origin' }
    );
    if (!response.ok) {
      const contentType = response.headers.get('content-type') || '';
      const payload = contentType.includes('application/json') ? await response.json().catch(() => ({})) : {};
      throw new Error(typeof payload.detail === 'string' ? payload.detail : payload.error?.message || `CSV export failed (${response.status})`);
    }
    return response.blob();
  }
};
