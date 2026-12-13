import React, { createContext, useContext, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  initialLeads,
  initialAccounts,
  initialContacts,
  initialDeals,
  initialCampaigns,
  initialTasks
} from '../data/mockData';
import gatewayApi, { getStoredToken, setStoredToken } from '../services/api';
import { analyticsApi } from '../services/analyticsApi';
import { subscribeToTenantChanges, broadcastTenantChange, supabase } from '../services/supabase';

const TRANSCRIPT_ANALYSES_STORAGE_KEY = 'dakini_transcript_analyses_v1';

const CRMContext = createContext();

export function CRMProvider({ children }) {
  const navigate = useNavigate();
  const location = useLocation();

  // Navigation & View State derived from current URL
  const currentTab = useMemo(() => {
    const segment = location.pathname.replace(/^\//, '').split('/')[0];
    if (!segment || segment === 'dashboard') return 'dashboard';
    if (location.pathname.startsWith('/leads/') || segment === 'lead-detail') return 'lead-detail';
    return segment;
  }, [location.pathname]);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isAgentDockOpen, setIsAgentDockOpen] = useState(false);
  const [quickPreviewLead, setQuickPreviewLead] = useState(null);
  const [selectedLead, setSelectedLead] = useState(null);

  // Modals
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isQuickCreateOpen, setIsQuickCreateOpen] = useState(false);
  const [quickCreateType, setQuickCreateType] = useState('lead');
  const [showTypeSelector, setShowTypeSelector] = useState(false);
  const [isConvertModalOpen, setIsConvertModalOpen] = useState(false);
  const [leadToConvert, setLeadToConvert] = useState(null);
  const convertingLeadsRef = useRef(new Set());
  const leadsPageCacheRef = useRef(new Map());
  const accountsPageCacheRef = useRef(new Map());
  const contactsPageCacheRef = useRef(new Map());
  const inFlightLeadsRequestsRef = useRef(new Map());
  const inFlightAccountsRequestsRef = useRef(new Map());
  const inFlightContactsRequestsRef = useRef(new Map());
  const lastLeadsQueryRef = useRef({ page: 1, pageSize: 50, status: null, search: null });
  const initialDataLoadedRef = useRef(false);
  const inFlightSupabaseFetchRef = useRef(null);
  const [totalAccountsCount, setTotalAccountsCount] = useState(0);
  const [totalContactsCount, setTotalContactsCount] = useState(0);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  // Theme State: 'light' | 'dark' with persistence and html attribute sync
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('dakini_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('dakini_theme', theme);
    } catch (e) {
      console.warn('Could not save theme preference:', e);
    }
    document.documentElement.setAttribute('data-theme', theme);
    if (theme === 'dark') {
      document.body.classList.add('dark-mode');
    } else {
      document.body.classList.remove('dark-mode');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Entities Data State — Exclusively populated from live Supabase PostgreSQL via Gateway API
  // NOTE: Hardcoded mock initializers are commented out per user instruction:
  // const [leads, setLeads] = useState(initialLeads);
  // const [accounts, setAccounts] = useState(initialAccounts);
  // const [contacts, setContacts] = useState(initialContacts);
  // const [deals, setDeals] = useState(initialDeals);
  // const [campaigns, setCampaigns] = useState(initialCampaigns);
  // const [tasks, setTasks] = useState(initialTasks);
  const [leads, setLeads] = useState([]);
  const [totalLeadsCount, setTotalLeadsCount] = useState(0);
  const [overallLeadsCount, setOverallLeadsCount] = useState(0);
  const [leadsStatusCounts, setLeadsStatusCounts] = useState({
    all: 0,
    new: 0,
    converted: 0,
    hot: 0,
    myLeads: 0,
  });

  const leadsRef = useRef(leads);
  useEffect(() => {
    leadsRef.current = leads;
  }, [leads]);

  // Transcript analyses stored in browser-local storage
  const [transcriptAnalyses, setTranscriptAnalyses] = useState(() => {
    try {
      const saved = localStorage.getItem(TRANSCRIPT_ANALYSES_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(TRANSCRIPT_ANALYSES_STORAGE_KEY, JSON.stringify(transcriptAnalyses));
    } catch (error) {
      console.warn('Could not save transcript analyses to browser storage:', error);
    }
  }, [transcriptAnalyses]);

  useEffect(() => {
    const syncTranscriptAnalyses = (event) => {
      if (event.key !== TRANSCRIPT_ANALYSES_STORAGE_KEY) return;
      try {
        const parsed = event.newValue ? JSON.parse(event.newValue) : [];
        setTranscriptAnalyses(Array.isArray(parsed) ? parsed : []);
      } catch {
        setTranscriptAnalyses([]);
      }
    };
    window.addEventListener('storage', syncTranscriptAnalyses);
    return () => window.removeEventListener('storage', syncTranscriptAnalyses);
  }, []);
  const [accounts, setAccounts] = useState([]);
  const accountsRef = useRef(accounts);
  useEffect(() => {
    accountsRef.current = accounts;
  }, [accounts]);

  const [contacts, setContacts] = useState([]);
  const contactsRef = useRef(contacts);
  useEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

  const [deals, setDeals] = useState([]);
  const dealsRef = useRef(deals);
  useEffect(() => {
    dealsRef.current = deals;
  }, [deals]);

  const syncRefSetter = (ref, setter) => (updater) => {
    const next = typeof updater === 'function' ? updater(ref.current) : updater;
    ref.current = next;
    setter(next);
    return next;
  };

  const setAccountsSynced = syncRefSetter(accountsRef, setAccounts);
  const setContactsSynced = syncRefSetter(contactsRef, setContacts);
  const setDealsSynced = syncRefSetter(dealsRef, setDeals);
  const setLeadsSynced = syncRefSetter(leadsRef, setLeads);
  const [pipelines, setPipelines] = useState([]);
  const [pipelineStages, setPipelineStages] = useState([]);
  const pipelineStagesRef = useRef(pipelineStages);
  useEffect(() => {
    pipelineStagesRef.current = pipelineStages;
  }, [pipelineStages]);
  const [campaigns, setCampaigns] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [products, setProducts] = useState([]);
  const [emails, setEmails] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [agents, setAgents] = useState([]);
  const [automations, setAutomations] = useState([]);

  // AI Agent Chat State
  const [agentMessages, setAgentMessages] = useState([]);
  const [agentThinking, setAgentThinking] = useState(false);
  const [agentActiveTask, setAgentActiveTask] = useState(null);
  const [assistantContext, setAssistantContext] = useState({});

  const clearAgentMessages = () => setAgentMessages([]);

  // User Authentication State
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const isSignedOut = localStorage.getItem('dakini_signed_out') === 'true';
      if (isSignedOut) return null;
      const stored = localStorage.getItem('dakini_user_profile');
      if (stored) return JSON.parse(stored);
      if (getStoredToken()) {
        return {
          id: "usr_elena",
          name: "Elena Rostova",
          email: "elena.rostova@dakini.ai",
          role: "Sales Director",
          tenant_id: "tenant_enterprise_01"
        };
      }
      return null;
    } catch {
      return null;
    }
  });

  const currentUserRef = useRef(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const [analyticsVersion, setAnalyticsVersion] = useState(0);
  const [analyticsSyncVersion, setAnalyticsSyncVersion] = useState(0);
  const scopedSyncTimerRef = useRef(null);
  const pendingScopedEntitiesRef = useRef(new Set());

  /** Notifies mounted Dashboard views after cache patches; triggers silent sync only for non-row aggregates. */
  const invalidateAnalytics = ({ needsBackgroundSync = false } = {}) => {
    setAnalyticsVersion((v) => v + 1);
    if (needsBackgroundSync) {
      setAnalyticsSyncVersion((v) => v + 1);
    }
  };

  /** Silently reconciles role-scoped records & Dashboard cache with backend when ownership or team scope changes. */
  const syncScopedViewFromBackend = (entityType = 'deal') => {
    pendingScopedEntitiesRef.current.add(entityType);
    if (scopedSyncTimerRef.current) clearTimeout(scopedSyncTimerRef.current);
    scopedSyncTimerRef.current = setTimeout(async () => {
      const entities = Array.from(pendingScopedEntitiesRef.current);
      pendingScopedEntitiesRef.current.clear();
      scopedSyncTimerRef.current = null;
      try {
        const tasks = [analyticsApi.prefetchDefault(true)];
        if (entities.includes('deal')) {
          tasks.push(
            gatewayApi.getDeals().then((res) => {
              if (res?.success && Array.isArray(res.data?.data)) {
                setDealsSynced(res.data.data.map(mapApiDeal));
              }
            })
          );
        }
        if (entities.includes('lead')) {
          tasks.push(fetchLeadsPage(1, 50, 'All', '', true));
        }
        await Promise.allSettled(tasks);
      } finally {
        invalidateAnalytics();
      }
    }, 350);
  };

  /** Emits a tenant-scoped Realtime Broadcast mutation across tabs and devices. */
  const emitTenantMutation = (eventType, entityType, data) => {
    if (['campaign', 'refresh'].includes(entityType)) {
      invalidateAnalytics({ needsBackgroundSync: true });
    } else if (['deal', 'lead', 'task'].includes(entityType)) {
      invalidateAnalytics();
    }
    const activeTenantId = currentUserRef.current?.tenant_id || currentUserRef.current?.organization_id;
    if (activeTenantId) {
      broadcastTenantChange(activeTenantId, eventType, entityType, data);
    }
  };

  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    try {
      const isSignedOut = localStorage.getItem('dakini_signed_out') === 'true';
      if (isSignedOut) return false;
      return !!getStoredToken();
    } catch {
      return false;
    }
  });
  const [isSignInModalOpen, setIsSignInModalOpen] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(() => !!getStoredToken());

  // Reset Ask Dakini chat messages and thinking state when active user changes or signs out
  useEffect(() => {
    setAgentMessages([]);
    setAgentThinking(false);
  }, [currentUser?.id]);

  const mapApiDeal = (d) => {
    const STAGE_NORM = {
      discovery: 'Qualified',
      qualification: 'Qualified',
      qualified: 'Qualified',
      proposal: 'Proposal',
      negotiation: 'Negotiation',
      won: 'Won',
      'closed won': 'Won',
      closed_won: 'Won',
      lost: 'Lost',
      'closed lost': 'Lost',
      closed_lost: 'Lost',
    };
    const rawStage = String(d.stage || d.status || '').toLowerCase().trim().replace(/-/g, '_');
    const normStage = STAGE_NORM[rawStage] || d.stage || d.status || 'Qualified';
    const rawVal = d.value !== undefined && d.value !== null && d.value !== '' ? Number(d.value) : undefined;
    const rawAmt = d.amount !== undefined && d.amount !== null && d.amount !== '' ? Number(d.amount) : undefined;
    const resolvedVal = rawVal !== undefined ? rawVal : (rawAmt !== undefined ? rawAmt : undefined);
    const resolvedAmt = rawAmt !== undefined ? rawAmt : (rawVal !== undefined ? rawVal : undefined);
    return {
      ...d,
      owner: d.owner || currentUser?.name || 'Sales Representative',
      company: d.company || d.account_name || d.accountName || d.name || "—",
      account_id: d.account_id || d.accountId,
      contact_id: d.contact_id || d.contactId,
      value: resolvedVal,
      amount: resolvedAmt,
      stage: normStage,
      pipeline_id: d.pipeline_id || null,
      stage_id: d.stage_id || null,
      display_stage_id: d.display_stage_id || d.stage_id || null,
      display_stage_name: d.display_stage_name || normStage,
      display_probability: d.display_probability ?? d.probability ?? 50,
    };
  };

  const fetchLeadsPage = async (page = 1, pageSize = 50, status = null, search = null, forceRefresh = false) => {
    const numPage = Math.max(1, parseInt(page, 10) || 1);
    const numPageSize = Math.max(1, parseInt(pageSize, 10) || 50);
    lastLeadsQueryRef.current = { page: numPage, pageSize: numPageSize, status, search };
    const cleanSearch = (search || '').trim();
    const cleanStatus = status && status !== 'All' ? status : 'All';
    const cacheKey = `${numPage}_${numPageSize}_${cleanStatus}_${cleanSearch}`;

    // Instant zero-egress return from client-side memory cache
    if (!forceRefresh && leadsPageCacheRef.current.has(cacheKey)) {
      const cached = leadsPageCacheRef.current.get(cacheKey);
      setLeads(cached.leads);
      setTotalLeadsCount(cached.total);
      if (cleanStatus === 'All' && !cleanSearch) {
        setOverallLeadsCount(cached.total);
      }
      return { success: true, leads: cached.leads, total: cached.total, cached: true };
    }

    // In-flight deduplication: if identical query is already pending, return in-flight promise
    if (!forceRefresh && inFlightLeadsRequestsRef.current.has(cacheKey)) {
      return inFlightLeadsRequestsRef.current.get(cacheKey);
    }

    const requestPromise = (async () => {
      setIsLoadingData(true);
      try {
        const skip = (numPage - 1) * numPageSize;
        const params = { skip, limit: numPageSize };
        if (cleanStatus !== 'All') {
          params.status = cleanStatus;
        }
        if (cleanSearch) {
          params.search = cleanSearch;
        }
        const res = await gatewayApi.getLeads(params);
        if (res.success && Array.isArray(res.data?.data)) {
          const returnedTotal = res.data?.total;
          const total = typeof returnedTotal === 'number' ? returnedTotal : (res.data?.data?.length || 0);
          setTotalLeadsCount(total);
          const curUser = currentUserRef.current;
          const curUserId = String(curUser?.id || '').toLowerCase();
          const mapped = res.data.data.map((l) => {
            const leadAssignedTo = String(l.assigned_to || '').toLowerCase();
            const isAssignedToMe = Boolean(leadAssignedTo && curUserId && leadAssignedTo === curUserId);
            const resolvedOwner = l.owner || (isAssignedToMe ? (curUser?.name || 'Assigned Representative') : 'Sales Representative');
            return {
              ...l,
              title: l.title || '',
              website: l.website || null,
              source: l.source || 'Website',
              owner: resolvedOwner,
              company: l.company || l.name,
              score: l.score || 85,
            };
          });
          setLeads(mapped);
          if (cleanStatus === 'All' && !cleanSearch) {
            setOverallLeadsCount(total);
            if (total === 0) {
              setLeadsStatusCounts({ all: 0, new: 0, converted: 0, hot: 0, myLeads: 0 });
            } else if (mapped.length === total) {
              const myName = (curUser?.name || '').toLowerCase();
              const myFirst = myName.split(' ')[0] || '';
              setLeadsStatusCounts({
                all: total,
                new: mapped.filter((l) => l.status === 'New').length,
                converted: mapped.filter((l) => l.status === 'Converted').length,
                hot: mapped.filter((l) => (l.score || 0) >= 90).length,
                myLeads: mapped.filter((l) => {
                  const leadAssigned = String(l.assigned_to || '').toLowerCase();
                  const ownerLower = (l.owner || '').toLowerCase();
                  return (curUserId && leadAssigned === curUserId) || (myName ? (ownerLower.includes(myName) || (myFirst && ownerLower.includes(myFirst))) : false);
                }).length,
              });
            } else {
              setLeadsStatusCounts((prev) => ({ ...prev, all: total }));
            }
          } else if (cleanStatus === 'Converted' && !cleanSearch) {
            setLeadsStatusCounts((prev) => ({ ...prev, converted: total }));
          } else if (cleanStatus === 'New' && !cleanSearch) {
            setLeadsStatusCounts((prev) => ({ ...prev, new: total }));
          }
          leadsPageCacheRef.current.set(cacheKey, { leads: mapped, total });
          return { success: true, leads: mapped, total };
        }
      } catch (err) {
        console.warn('[CRMContext] fetchLeadsPage error:', err);
      } finally {
        setIsLoadingData(false);
        inFlightLeadsRequestsRef.current.delete(cacheKey);
      }
      return { success: false, total: 0 };
    })();

    inFlightLeadsRequestsRef.current.set(cacheKey, requestPromise);
    return requestPromise;
  };

  const fetchSupabaseData = async (forceRefresh = false) => {
    if (!forceRefresh && initialDataLoadedRef.current) {
      console.log('%c[SUPABASE CACHE] ⚡ Serving in-memory cached CRM data (0 egress). Skipping redundant HTTP query.', 'color: #10b981; font-weight: bold;');
      return;
    }
    if (!forceRefresh && inFlightSupabaseFetchRef.current) {
      return inFlightSupabaseFetchRef.current;
    }

    const fetchPromise = (async () => {
      setIsLoadingData(true);
      if (forceRefresh) {
        analyticsApi.clearCache();
      }
      console.log('%c[SUPABASE FETCH] 🚀 Requesting live CRM data from Supabase PostgreSQL via Gateway API...', 'color: #0284c7; font-weight: bold; font-size: 13px;');
      try {
        const [leadsRes, dealsRes, accountsRes, contactsRes, pipelinesRes, productsRes, tasksRes, campaignsRes] = await Promise.allSettled([
          fetchLeadsPage(1, 50, 'All', '', forceRefresh),
          gatewayApi.getDeals(),
          gatewayApi.getAccounts({ limit: 50 }),
          gatewayApi.getContacts({ limit: 50 }),
          gatewayApi.getPipelines(),
          gatewayApi.getProducts(),
          gatewayApi.getTasks(),
          gatewayApi.getCampaigns(),
        ]);

      let loadedLeads = [];
      let loadedDeals = [];
      let loadedAccounts = [];
      let loadedContacts = [];
      let loadedCampaigns = [];
      let loadedTasks = [];
      let loadedProducts = [];

      if (productsRes.status === 'fulfilled' && productsRes.value?.success && Array.isArray(productsRes.value.data?.data)) {
        loadedProducts = productsRes.value.data.data;
        setProducts(loadedProducts);
      }

      if (leadsRes.status === 'fulfilled' && leadsRes.value?.success && Array.isArray(leadsRes.value.leads)) {
        loadedLeads = leadsRes.value.leads;
        if (loadedLeads.length > 0) {
          setSelectedLead((prev) => prev || loadedLeads[0]);
        }
      }

      if (pipelinesRes.status === 'fulfilled' && pipelinesRes.value?.success && Array.isArray(pipelinesRes.value.data?.data)) {
        const fetchedPipelines = pipelinesRes.value.data.data;
        setPipelines(fetchedPipelines);
        const activePipe = fetchedPipelines.find((p) => p.is_default) || fetchedPipelines[0];
        setPipelineStages(activePipe?.stages || []);
      }

      if (dealsRes.status === 'fulfilled' && dealsRes.value?.success && Array.isArray(dealsRes.value.data?.data)) {
        loadedDeals = dealsRes.value.data.data.map(mapApiDeal);
        setDeals(loadedDeals);
      }

      if (accountsRes.status === 'fulfilled' && accountsRes.value?.success && Array.isArray(accountsRes.value.data?.data)) {
        const accTotal = typeof accountsRes.value.data?.total === 'number' ? accountsRes.value.data.total : accountsRes.value.data.data.length;
        setTotalAccountsCount(accTotal);
        loadedAccounts = accountsRes.value.data.data.map((a) => {
          const dynamicArr = Number(a.arr_amount !== undefined ? a.arr_amount : (a.arrAmount || 0));
          const dynamicContacts = a.contacts_count !== undefined ? Number(a.contacts_count) : (a.contactsCount || 0);
          const dynamicDeals = a.deals_count !== undefined ? Number(a.deals_count) : (a.dealsCount || 0);
          return {
            ...a,
            name: a.name || 'Enterprise Account',
            industry: a.industry || 'Logistics & Tech',
            city: (a.address || a.city) ? ((a.address || a.city).charAt(0).toUpperCase() + (a.address || a.city).slice(1)) : 'India',
            website: a.website || '—',
            status: a.status ? a.status.charAt(0).toUpperCase() + a.status.slice(1).toLowerCase() : 'Active',
            contactsCount: dynamicContacts,
            dealsCount: dynamicDeals,
            arr_amount: dynamicArr,
            arr: `$${dynamicArr.toLocaleString()}`,
            healthScore: a.health_score || a.healthScore || 92,
          };
        });
        setAccounts(loadedAccounts);
        accountsPageCacheRef.current.set(`1_50_All_`, { accounts: loadedAccounts, total: accTotal });
      }

      if (contactsRes.status === 'fulfilled' && contactsRes.value?.success && Array.isArray(contactsRes.value.data?.data)) {
        const conTotal = typeof contactsRes.value.data?.total === 'number' ? contactsRes.value.data.total : contactsRes.value.data.data.length;
        setTotalContactsCount(conTotal);
        loadedContacts = contactsRes.value.data.data.map((c) => {
          const fullName = c.name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Enterprise Contact';
          return {
            ...c,
            name: fullName,
            title: c.title || '',
            email: c.email || '—',
            phone: c.phone || '—',
            account: c.account || c.account_name || c.company || 'Enterprise Account',
            account_name: c.account_name || c.account || c.company || 'Enterprise Account',
            account_id: c.account_id || c.accountId,
            industry: c.industry || 'Logistics & Tech',
          };
        });
        setContacts(loadedContacts);
        contactsPageCacheRef.current.set(`1_50__`, { contacts: loadedContacts, total: conTotal });
      }

      if (campaignsRes.status === 'fulfilled' && campaignsRes.value?.success && Array.isArray(campaignsRes.value.data?.data)) {
        loadedCampaigns = campaignsRes.value.data.data.map((c) => ({
          ...c,
          leadsGenerated: c.leads_generated || c.leadsGenerated || 0,
          pipelineValue: c.pipeline_value || c.pipelineValue || 0,
        }));
        setCampaigns(loadedCampaigns);
      }

      if (tasksRes.status === 'fulfilled' && tasksRes.value?.success && Array.isArray(tasksRes.value.data?.data)) {
        loadedTasks = tasksRes.value.data.data.map((t) => ({
          id: t.id,
          title: t.subject || t.title,
          record: t.related_record_name || t.record || t.location || 'General',
          priority: t.priority || 'Medium',
          completed: t.status === 'completed',
          dueDate: t.due_date || 'Upcoming',
          owner: t.owner || currentUser?.name || 'Sales Representative',
        }));
        setTasks(loadedTasks);
      }

      // Display live Supabase data in console with styled table
      console.log(
        `%c[SUPABASE FETCH SUCCESS] ✅ Retrieved ${loadedLeads.length} leads (page 1), ${loadedDeals.length} deals, ${loadedAccounts.length} accounts, ${loadedContacts.length} contacts, ${loadedCampaigns.length} campaigns, ${loadedTasks.length} tasks, ${loadedProducts.length} products from Supabase DB`,
        'color: #059669; font-weight: bold; font-size: 13px;'
      );
      console.table([
        { Entity: 'Leads', Count: loadedLeads.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
        { Entity: 'Deals', Count: loadedDeals.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
        { Entity: 'Accounts', Count: loadedAccounts.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
        { Entity: 'Contacts', Count: loadedContacts.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
        { Entity: 'Campaigns', Count: loadedCampaigns.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
        { Entity: 'Tasks', Count: loadedTasks.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
        { Entity: 'Products', Count: loadedProducts.length, Storage: 'Supabase PostgreSQL', Status: 'Live Active' },
      ]);
      initialDataLoadedRef.current = true;
      // Stagger analytics prefetch after core entity lists to avoid saturating the DB pool on boot;
      // in-flight deduplication in analyticsApi ensures DashboardPage shares any active requests.
      analyticsApi.prefetchDefault(false).catch(() => {});
    } catch (err) {
      console.warn('Error fetching Supabase data:', err);
    } finally {
      setIsLoadingData(false);
      if (inFlightSupabaseFetchRef.current === fetchPromise) {
        inFlightSupabaseFetchRef.current = null;
      }
    }
    })();

    inFlightSupabaseFetchRef.current = fetchPromise;
    return fetchPromise;
  };

  const fetchAccountsPage = async (page = 1, pageSize = 50, status = null, search = null, forceRefresh = false) => {
    const numPage = Math.max(1, parseInt(page, 10) || 1);
    const numPageSize = Math.max(1, parseInt(pageSize, 10) || 50);
    const cleanSearch = (search || '').trim();
    const cleanStatus = status && status !== 'All' ? status : 'All';
    const cacheKey = `${numPage}_${numPageSize}_${cleanStatus}_${cleanSearch}`;

    // Instant zero-egress return from client-side memory cache
    if (!forceRefresh && accountsPageCacheRef.current.has(cacheKey)) {
      const cached = accountsPageCacheRef.current.get(cacheKey);
      setAccounts(cached.accounts);
      setTotalAccountsCount(cached.total);
      return { success: true, accounts: cached.accounts, total: cached.total, cached: true };
    }

    // In-flight deduplication: if identical query is already pending, return in-flight promise
    if (!forceRefresh && inFlightAccountsRequestsRef.current.has(cacheKey)) {
      return inFlightAccountsRequestsRef.current.get(cacheKey);
    }

    const requestPromise = (async () => {
      setIsLoadingData(true);
      try {
        const skip = (numPage - 1) * numPageSize;
        const params = { skip, limit: numPageSize };
        if (cleanStatus !== 'All') {
          params.status = cleanStatus;
        }
        if (cleanSearch) {
          params.search = cleanSearch;
        }
        const res = await gatewayApi.getAccounts(params);
        if (res.success && Array.isArray(res.data?.data)) {
          const returnedTotal = res.data?.total;
          const total = (typeof returnedTotal === 'number' && returnedTotal > 0)
            ? returnedTotal
            : (totalAccountsCount > 0 ? totalAccountsCount : (res.data?.data?.length || 0));
          setTotalAccountsCount(total);
          const mapped = res.data.data.map((a) => {
            const dynamicArr = Number(a.arr_amount !== undefined ? a.arr_amount : (a.arrAmount || 0));
            const dynamicContacts = a.contacts_count !== undefined ? Number(a.contacts_count) : (a.contactsCount || 0);
            const dynamicDeals = a.deals_count !== undefined ? Number(a.deals_count) : (a.dealsCount || 0);
            return {
              ...a,
              name: a.name || 'Enterprise Account',
              industry: a.industry || 'Logistics & Tech',
              city: (a.address || a.city) ? ((a.address || a.city).charAt(0).toUpperCase() + (a.address || a.city).slice(1)) : 'India',
              website: a.website || '—',
              status: a.status ? a.status.charAt(0).toUpperCase() + a.status.slice(1).toLowerCase() : 'Active',
              contactsCount: dynamicContacts,
              dealsCount: dynamicDeals,
              arr_amount: dynamicArr,
              arr: `$${dynamicArr.toLocaleString()}`,
              healthScore: a.health_score || a.healthScore || 92,
            };
          });
          setAccounts(mapped);
          accountsPageCacheRef.current.set(cacheKey, { accounts: mapped, total });
          return { success: true, accounts: mapped, total };
        }
      } catch (err) {
        console.warn('[CRMContext] fetchAccountsPage error:', err);
      } finally {
        setIsLoadingData(false);
        inFlightAccountsRequestsRef.current.delete(cacheKey);
      }
      return { success: false, total: 0 };
    })();

    inFlightAccountsRequestsRef.current.set(cacheKey, requestPromise);
    return requestPromise;
  };

  const fetchContactsPage = async (page = 1, pageSize = 50, search = null, accountId = null, forceRefresh = false) => {
    const numPage = Math.max(1, parseInt(page, 10) || 1);
    const numPageSize = Math.max(1, parseInt(pageSize, 10) || 50);
    const cleanSearch = (search || '').trim();
    const cleanAccountId = accountId || '';
    const cacheKey = `${numPage}_${numPageSize}_${cleanAccountId}_${cleanSearch}`;

    // Instant zero-egress return from client-side memory cache
    if (!forceRefresh && contactsPageCacheRef.current.has(cacheKey)) {
      const cached = contactsPageCacheRef.current.get(cacheKey);
      setContacts(cached.contacts);
      setTotalContactsCount(cached.total);
      return { success: true, contacts: cached.contacts, total: cached.total, cached: true };
    }

    // In-flight deduplication: if identical query is already pending, return in-flight promise
    if (!forceRefresh && inFlightContactsRequestsRef.current.has(cacheKey)) {
      return inFlightContactsRequestsRef.current.get(cacheKey);
    }

    const requestPromise = (async () => {
      setIsLoadingData(true);
      try {
        const skip = (numPage - 1) * numPageSize;
        const params = { skip, limit: numPageSize };
        if (cleanAccountId) {
          params.account_id = cleanAccountId;
        }
        if (cleanSearch) {
          params.search = cleanSearch;
        }
        const res = await gatewayApi.getContacts(params);
        if (res.success && Array.isArray(res.data?.data)) {
          const returnedTotal = res.data?.total;
          const total = (typeof returnedTotal === 'number' && returnedTotal > 0)
            ? returnedTotal
            : (totalContactsCount > 0 ? totalContactsCount : (res.data?.data?.length || 0));
          setTotalContactsCount(total);
          const mapped = res.data.data.map((c) => {
            const fullName = c.name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Enterprise Contact';
            return {
              ...c,
              name: fullName,
              title: c.title || '',
              email: c.email || '—',
              phone: c.phone || '—',
              account: c.account || c.account_name || c.company || 'Enterprise Account',
              account_name: c.account_name || c.account || c.company || 'Enterprise Account',
              account_id: c.account_id || c.accountId,
              industry: c.industry || 'Logistics & Tech',
            };
          });
          setContacts(mapped);
          contactsPageCacheRef.current.set(cacheKey, { contacts: mapped, total });
          return { success: true, contacts: mapped, total };
        }
      } catch (err) {
        console.warn('[CRMContext] fetchContactsPage error:', err);
      } finally {
        setIsLoadingData(false);
        inFlightContactsRequestsRef.current.delete(cacheKey);
      }
      return { success: false, total: 0 };
    })();

    inFlightContactsRequestsRef.current.set(cacheKey, requestPromise);
    return requestPromise;
  };

  const fetchProducts = useCallback(async () => {
    try {
      const res = await gatewayApi.getProducts();
      if (res.success && Array.isArray(res.data?.data)) {
        setProducts(res.data.data);
        return res.data.data;
      }
    } catch (err) {
      console.warn('fetchProducts error:', err);
    }
    return [];
  }, []);

  const addProduct = async (productData) => {
    try {
      const res = await gatewayApi.createProduct(productData);
      if (res.success && res.data?.data) {
        const newProd = res.data.data;
        setProducts((prev) => {
          if (prev.some((p) => p.id === newProd.id)) return prev;
          return [...prev, newProd];
        });
        return { success: true, data: newProd };
      }
      return res;
    } catch (err) {
      console.warn('addProduct error:', err);
      return { success: false, error: err };
    }
  };

  const login = async (email, password, tenantId = 'b4b76cde-a5e0-5ffb-9670-2df601cd5eef') => {
    try {
      localStorage.removeItem('dakini_signed_out');
    } catch (err) {
      console.warn(err);
    }
    const res = await gatewayApi.login(email, password, tenantId);
    if (res.success && res.data?.user) {
      setAgentMessages([]);
      setAgentThinking(false);
      setCurrentUser(res.data.user);
      setIsAuthenticated(true);
      setIsSignInModalOpen(false);
      await fetchSupabaseData(true);
      return { success: true, user: res.data.user };
    } else if (!res.success && !gatewayStatus.connected) {
      // Offline fallback
      const emailLower = email.toLowerCase();
      let role = 'salesperson';
      if (emailLower.includes('elena') || emailLower.includes('admin') || emailLower.includes('owner')) {
        role = 'owner';
      } else if (emailLower.includes('marcus') || emailLower.includes('manager')) {
        role = 'manager';
      }
      const fallbackUser = {
        id: `usr_${email.split('@')[0]}`,
        name: email.split('@')[0].replace('.', ' ').replace(/(^\w|\s\w)/g, (m) => m.toUpperCase()),
        email,
        role: role,
        roles: [role],
        tenant_id: tenantId || "tenant_enterprise_01"
      };
      setStoredToken(`mock_offline_token_${Date.now()}`, fallbackUser);
      setAgentMessages([]);
      setAgentThinking(false);
      setCurrentUser(fallbackUser);
      setIsAuthenticated(true);
      setIsSignInModalOpen(false);
      return { success: true, user: fallbackUser };
    }
    return res;
  };

  const signupOwner = async ({ name, email, password, company_name }) => {
    try {
      localStorage.removeItem('dakini_signed_out');
    } catch (err) {
      console.warn(err);
    }
    const res = await gatewayApi.signupOwner({ name, email, password, company_name });
    if (res.success && res.data?.user) {
      setAgentMessages([]);
      setAgentThinking(false);
      setCurrentUser(res.data.user);
      setIsAuthenticated(true);
      setIsSignInModalOpen(false);
      await fetchSupabaseData(true);
      return { success: true, user: res.data.user };
    }
    return res;
  };

  const logout = () => {
    try {
      localStorage.setItem('dakini_signed_out', 'true');
      localStorage.removeItem(TRANSCRIPT_ANALYSES_STORAGE_KEY);
    } catch (err) {
      console.warn(err);
    }
    initialDataLoadedRef.current = false;
    inFlightSupabaseFetchRef.current = null;
    if (scopedSyncTimerRef.current) {
      clearTimeout(scopedSyncTimerRef.current);
      scopedSyncTimerRef.current = null;
    }
    pendingScopedEntitiesRef.current.clear();
    analyticsApi.clearCache();
    leadsPageCacheRef.current.clear();
    accountsPageCacheRef.current.clear();
    contactsPageCacheRef.current.clear();
    setLeads([]);
    setTotalLeadsCount(0);
    setOverallLeadsCount(0);
    setLeadsStatusCounts({ all: 0, new: 0, converted: 0, hot: 0, myLeads: 0 });
    setDeals([]);
    setAccounts([]);
    setTotalAccountsCount(0);
    setContacts([]);
    setTotalContactsCount(0);
    setTasks([]);
    setCampaigns([]);
    setEmails([]);
    setAgents([]);
    setAnalyticsVersion(0);
    setAnalyticsSyncVersion(0);
    setTranscriptAnalyses([]);
    setAgentMessages([]);
    setAgentThinking(false);
    gatewayApi.logout();
    setCurrentUser(null);
    setIsAuthenticated(false);
    navigate('/login', { replace: true });
  };

  const updateUserProfile = async (updates) => {
    let targetUserId = currentUser?.id;

    setCurrentUser((prev) => {
      const updated = { ...(prev || {}), ...updates };
      targetUserId = targetUserId || updated.id;
      try {
        localStorage.setItem('dakini_user_profile', JSON.stringify(updated));
      } catch (err) {
        console.warn('Could not save user profile:', err);
      }
      return updated;
    });

    if (targetUserId) {
      try {
        const payload = {};
        if (updates.name) payload.name = updates.name;
        if (updates.role_name || updates.role) payload.role_name = updates.role_name || updates.role;
        if (updates.status) payload.status = updates.status;

        await gatewayApi.updateUser(targetUserId, payload);
        console.log(`%c[SUPABASE USER UPDATE] ✅ User ${targetUserId} profile saved to Supabase: '${updates.name}'`, 'color: #059669; font-weight: bold;');
      } catch (err) {
        console.warn('Could not sync user profile to Supabase backend:', err);
      }
    }
  };

  // Layer 2 Gateway Health & Connection State
  const [gatewayStatus, setGatewayStatus] = useState({
    connected: false,
    checking: true,
    details: null,
  });

  // Layer 2 Gateway connection and token initialization
  useEffect(() => {
    let isMounted = true;
    async function initGateway() {
      try {
        const health = await gatewayApi.checkHealth();
        if (health.success && isMounted) {
          setGatewayStatus({
            connected: true,
            checking: false,
            details: health.data,
          });

          // Fetch all live entities from Supabase via Gateway if authenticated
          if (getStoredToken()) {
            await fetchSupabaseData();
            // If token expired during server restart (401 cleared the token), seamlessly re-authenticate
            if (!getStoredToken() && localStorage.getItem('dakini_signed_out') !== 'true') {
              const loginRes = await gatewayApi.login('elena.rostova@dakini.ai', 'dakini_secure_2026', 'b4b76cde-a5e0-5ffb-9670-2df601cd5eef');
              if (loginRes.success && isMounted) {
                setCurrentUser(loginRes.data.user);
                setIsAuthenticated(true);
                await fetchSupabaseData();
              }
            }
          } else if (localStorage.getItem('dakini_signed_out') !== 'true') {
            const loginRes = await gatewayApi.login('elena.rostova@dakini.ai', 'dakini_secure_2026', 'b4b76cde-a5e0-5ffb-9670-2df601cd5eef');
            if (loginRes.success && isMounted) {
              setCurrentUser(loginRes.data.user);
              setIsAuthenticated(true);
              await fetchSupabaseData();
            }
          }

        } else if (isMounted) {
          setGatewayStatus({ connected: false, checking: false, details: null });
        }
      } catch (err) {
        if (isMounted) {
          setGatewayStatus({ connected: false, checking: false, details: null });
        }
      }
    }
    initGateway();
    return () => {
      isMounted = false;
    };
  }, []);

  // Realtime Multi-User WebSocket Synchronization (Replaces 24/7 wasteful polling)
  useEffect(() => {
    const activeTenantId = currentUser?.tenant_id || currentUser?.organization_id;
    if (!isAuthenticated || !activeTenantId) return;

    const unsubscribe = subscribeToTenantChanges({
      tenantId: activeTenantId,
      onLeadChange: (payload) => {
        leadsPageCacheRef.current.clear();
        const { eventType, new: newRow, old: oldRow } = payload;

        const curUser = currentUserRef.current;
        const curUserId = String(curUser?.id || '').toLowerCase();
        const userRole = String(curUser?.role || curUser?.roles?.[0] || 'salesperson').toLowerCase();
        const isOwner = userRole.includes('owner') || userRole.includes('admin') || userRole.includes('director');
        const isManager = userRole.includes('manager');
        const isSalesperson = !isOwner && !isManager;
        const leadAssignedTo = String(newRow?.assigned_to || '').toLowerCase();
        const isAssignedToMe = Boolean(leadAssignedTo && curUserId && leadAssignedTo === curUserId);

        const resolvedOwner = isAssignedToMe
          ? (curUser?.name || 'Assigned Representative')
          : (newRow?.owner || 'Sales Representative');

        if (eventType === 'INSERT' && newRow) {
          const alreadyExists = leadsRef.current.some((l) => String(l.id).toLowerCase() === String(newRow.id).toLowerCase());
          if (isManager && !alreadyExists && leadAssignedTo !== curUserId) {
            syncScopedViewFromBackend('lead');
            return;
          }
          const leadObj = {
            ...newRow,
            title: newRow.title || '',
            website: newRow.website || null,
            source: newRow.source || 'Meta Lead Ads',
            owner: resolvedOwner,
            company: newRow.company || newRow.name,
            score: newRow.score || 85,
          };
          if (!alreadyExists) {
            setLeadsSynced((prev) => [leadObj, ...prev]);
            setTotalLeadsCount((prev) => prev + 1);
            setOverallLeadsCount((prev) => prev + 1);
            analyticsApi.applyLeadChange(null, leadObj, 'INSERT');
          }
          invalidateAnalytics();
          // Prepend to page 1 cache if present
          const p1 = leadsPageCacheRef.current.get('1_50_All_');
          if (p1 && Array.isArray(p1.leads)) {
            if (!p1.leads.some((l) => String(l.id).toLowerCase() === String(newRow.id).toLowerCase())) {
              p1.leads = [leadObj, ...p1.leads];
              p1.total = (p1.total || 0) + 1;
            }
          }
        } else if (eventType === 'UPDATE' && newRow) {
          const prevLead = leadsRef.current.find((l) => String(l.id).toLowerCase() === String(newRow.id).toLowerCase()) || null;
          const ownerChanged = Boolean(
            prevLead
            && newRow.assigned_to !== undefined
            && String(prevLead.assigned_to || '').toLowerCase() !== leadAssignedTo
          );
          if ((isManager && !prevLead) || (isManager && ownerChanged)) {
            syncScopedViewFromBackend('lead');
            return;
          }
          if (!isOwner && !isManager && !prevLead && isAssignedToMe && !newRow.name) {
            syncScopedViewFromBackend('lead');
            return;
          }
          if (newRow.deleted_at) {
            if (prevLead) {
              setLeadsSynced((prev) => prev.filter((l) => String(l.id).toLowerCase() !== String(newRow.id).toLowerCase()));
              setTotalLeadsCount((prev) => Math.max(0, prev - 1));
              setOverallLeadsCount((prev) => Math.max(0, prev - 1));
              analyticsApi.applyLeadChange(prevLead, null, 'DELETE');
            }
            leadsPageCacheRef.current.forEach((cachedVal) => {
              if (Array.isArray(cachedVal.leads)) {
                cachedVal.leads = cachedVal.leads.filter((l) => String(l.id).toLowerCase() !== String(newRow.id).toLowerCase());
                cachedVal.total = Math.max(0, (cachedVal.total || 1) - 1);
              }
            });
          } else {
            let nextLeadForAnalytics = null;
            setLeadsSynced((prev) => {
              const existingIdx = prev.findIndex((l) => String(l.id).toLowerCase() === String(newRow.id).toLowerCase());

              // Filter out if salesperson, and lead is assigned to someone else
              const isAssignedAway = isSalesperson && leadAssignedTo && curUserId && leadAssignedTo !== curUserId;
              if (isAssignedAway) {
                if (existingIdx !== -1) {
                  setTotalLeadsCount((prevCount) => Math.max(0, prevCount - 1));
                  setOverallLeadsCount((prevCount) => Math.max(0, prevCount - 1));
                  return prev.filter((l) => String(l.id).toLowerCase() !== String(newRow.id).toLowerCase());
                }
                return prev;
              }

              if (existingIdx !== -1) {
                const updated = [...prev];
                nextLeadForAnalytics = {
                  ...updated[existingIdx],
                  ...newRow,
                  owner: newRow.owner || updated[existingIdx].owner || resolvedOwner,
                };
                updated[existingIdx] = nextLeadForAnalytics;
                return updated;
              } else if (isOwner || isManager || isAssignedToMe) {
                setTotalLeadsCount((prevCount) => prevCount + 1);
                setOverallLeadsCount((prevCount) => prevCount + 1);
                nextLeadForAnalytics = {
                  ...newRow,
                  title: newRow.title || '',
                  website: newRow.website || null,
                  source: newRow.source || 'Website',
                  owner: resolvedOwner,
                  company: newRow.company || newRow.name,
                  score: newRow.score || 85,
                };
                return [nextLeadForAnalytics, ...prev];
              }
              return prev;
            });
            analyticsApi.applyLeadChange(prevLead, nextLeadForAnalytics, nextLeadForAnalytics ? 'UPDATE' : 'DELETE');

            // Update in-place in any cached pagination pages without destroying cache
            leadsPageCacheRef.current.forEach((cachedVal) => {
              if (Array.isArray(cachedVal.leads)) {
                const cIdx = cachedVal.leads.findIndex((l) => String(l.id).toLowerCase() === String(newRow.id).toLowerCase());
                if (cIdx !== -1) {
                  cachedVal.leads[cIdx] = {
                    ...cachedVal.leads[cIdx],
                    ...newRow,
                    owner: resolvedOwner,
                  };
                }
              }
            });
          }
          invalidateAnalytics();
        } else if (eventType === 'DELETE' && oldRow) {
          const prevLead = leadsRef.current.find((l) => String(l.id).toLowerCase() === String(oldRow.id).toLowerCase()) || null;
          if (prevLead) {
            setLeadsSynced((prev) => prev.filter((l) => String(l.id).toLowerCase() !== String(oldRow.id).toLowerCase()));
            setTotalLeadsCount((prev) => Math.max(0, prev - 1));
            setOverallLeadsCount((prev) => Math.max(0, prev - 1));
            analyticsApi.applyLeadChange(prevLead, null, 'DELETE');
          }
          invalidateAnalytics();
          leadsPageCacheRef.current.forEach((cachedVal) => {
            if (Array.isArray(cachedVal.leads)) {
              cachedVal.leads = cachedVal.leads.filter((l) => String(l.id).toLowerCase() !== String(oldRow.id).toLowerCase());
              cachedVal.total = Math.max(0, (cachedVal.total || 1) - 1);
            }
          });
        }
      },
      onDealChange: (payload) => {
        const { eventType, new: newRow, old: oldRow } = payload;
        const curUser = currentUserRef.current;
        const curUserId = String(curUser?.id || '').toLowerCase();
        const userRole = String(curUser?.role || curUser?.roles?.[0] || 'salesperson').toLowerCase();
        const isOwner = userRole.includes('owner') || userRole.includes('admin') || userRole.includes('director');
        const isManager = userRole.includes('manager');

        if (eventType === 'INSERT' && newRow) {
          const dealOwnerId = String(newRow.owner_id || '').toLowerCase();
          // Non-owners and non-managers only see deals they own or are assigned to
          if (!isOwner && !isManager && dealOwnerId && curUserId && dealOwnerId !== curUserId) {
            return;
          }

          const mapped = mapApiDeal(newRow);
          const alreadyHasReal = dealsRef.current.some((d) => String(d.id).toLowerCase() === String(newRow.id).toLowerCase());
          if (isManager && !alreadyHasReal && dealOwnerId !== curUserId) {
            syncScopedViewFromBackend('deal');
            return;
          }
          if (!alreadyHasReal) {
            const tempMatch = dealsRef.current.find(
              (d) => String(d.id).startsWith('temp-deal-') && d.name === newRow.name
            );
            let insertedDeal = mapped;
            setDealsSynced((prev) => {
              if (prev.some((d) => String(d.id).toLowerCase() === String(newRow.id).toLowerCase())) return prev;
              const tempIdx = prev.findIndex(
                (d) => String(d.id).startsWith('temp-deal-') && d.name === newRow.name
              );
              if (tempIdx !== -1) {
                const updated = [...prev];
                insertedDeal = {
                  ...updated[tempIdx],
                  ...mapped,
                  id: String(newRow.id),
                  stage: mapped.stage,
                  stage_id: mapped.stage_id || newRow.stage_id,
                  display_stage_id: mapped.display_stage_id || mapped.stage_id || newRow.stage_id,
                  display_stage_name: mapped.display_stage_name || mapped.stage,
                  company: updated[tempIdx].company && updated[tempIdx].company !== '—' ? updated[tempIdx].company : mapped.company,
                  owner: updated[tempIdx].owner && updated[tempIdx].owner !== 'Sales Representative' ? updated[tempIdx].owner : mapped.owner,
                };
                updated[tempIdx] = insertedDeal;
                return updated;
              }
              return [mapped, ...prev];
            });
            analyticsApi.applyDealChange(null, insertedDeal, 'INSERT');
          }
          invalidateAnalytics();
        } else if (eventType === 'UPDATE' && newRow) {
          const prevDeal = dealsRef.current.find((d) => String(d.id).toLowerCase() === String(newRow.id).toLowerCase()) || null;
          if (newRow.deleted_at) {
            if (prevDeal) {
              setDealsSynced((prev) => prev.filter((d) => String(d.id).toLowerCase() !== String(newRow.id).toLowerCase()));
              analyticsApi.applyDealChange(prevDeal, null, 'DELETE');
            }
          } else {
            const dealOwnerId = String(newRow.owner_id || '').toLowerCase();
            const ownerChanged = Boolean(
              prevDeal
              && newRow.owner_id !== undefined
              && String(prevDeal.owner_id || '').toLowerCase() !== dealOwnerId
            );
            if ((isManager && !prevDeal) || (isManager && ownerChanged)) {
              syncScopedViewFromBackend('deal');
              return;
            }
            if (!isOwner && !isManager && !prevDeal && dealOwnerId === curUserId && (newRow.amount === undefined || !newRow.stage)) {
              syncScopedViewFromBackend('deal');
              return;
            }
            if (!isOwner && !isManager && dealOwnerId && curUserId && dealOwnerId !== curUserId) {
              if (prevDeal) {
                setDealsSynced((prev) => prev.filter((d) => String(d.id).toLowerCase() !== String(newRow.id).toLowerCase()));
                analyticsApi.applyDealChange(prevDeal, null, 'DELETE');
              }
              invalidateAnalytics();
              return;
            }

            const mapped = mapApiDeal(newRow);
            const liveStages = pipelineStagesRef.current || [];
            const targetCol = liveStages.find(
              (s) => String(s.id).toLowerCase() === String(newRow.stage_id || '').toLowerCase()
            ) || liveStages.find(
              (s) => s.name?.toLowerCase() === String(mapped.stage || '').toLowerCase()
            );
            const resolvedDisplayId = targetCol?.id || mapped.display_stage_id || mapped.stage_id || newRow.stage_id;
            const resolvedDisplayName = targetCol?.name || mapped.display_stage_name || mapped.stage;

            let nextDealForAnalytics = null;
            setDealsSynced((prev) => {
              const existingIdx = prev.findIndex((d) => String(d.id).toLowerCase() === String(newRow.id).toLowerCase());
              if (existingIdx !== -1) {
                const updated = [...prev];
                const existing = updated[existingIdx];
                const finalVal = (mapped.value !== undefined && !isNaN(mapped.value))
                  ? mapped.value
                  : (existing.value !== undefined ? existing.value : (existing.amount ?? 0));
                const finalAmt = (mapped.amount !== undefined && !isNaN(mapped.amount))
                  ? mapped.amount
                  : (existing.amount !== undefined ? existing.amount : (existing.value ?? 0));
                nextDealForAnalytics = {
                  ...existing,
                  ...mapped,
                  stage: mapped.stage,
                  stage_id: mapped.stage_id || newRow.stage_id,
                  display_stage_id: resolvedDisplayId,
                  display_stage_name: resolvedDisplayName,
                  company: existing.company && existing.company !== '—' ? existing.company : mapped.company,
                  owner: existing.owner && existing.owner !== 'Sales Representative' ? existing.owner : (mapped.owner || 'Sales Representative'),
                  value: finalVal,
                  amount: finalAmt,
                };
                updated[existingIdx] = nextDealForAnalytics;
                return updated;
              } else if (isOwner || isManager || (dealOwnerId && curUserId && dealOwnerId === curUserId)) {
                nextDealForAnalytics = {
                  ...mapped,
                  value: mapped.value ?? mapped.amount ?? 0,
                  amount: mapped.amount ?? mapped.value ?? 0,
                  display_stage_id: resolvedDisplayId,
                  display_stage_name: resolvedDisplayName,
                };
                return [nextDealForAnalytics, ...prev];
              }
              return prev;
            });
            if (nextDealForAnalytics) {
              analyticsApi.applyDealChange(prevDeal, nextDealForAnalytics, prevDeal ? 'UPDATE' : 'INSERT');
            }
            if (isOwner && ownerChanged) {
              syncScopedViewFromBackend('deal');
            }
          }
          invalidateAnalytics();
        } else if (eventType === 'DELETE' && oldRow) {
          const prevDeal = dealsRef.current.find((d) => String(d.id).toLowerCase() === String(oldRow.id).toLowerCase()) || null;
          if (prevDeal) {
            setDealsSynced((prev) => prev.filter((d) => String(d.id).toLowerCase() !== String(oldRow.id).toLowerCase()));
            analyticsApi.applyDealChange(prevDeal, null, 'DELETE');
          }
          invalidateAnalytics();
        }
      },
      onTaskChange: (payload) => {
        invalidateAnalytics();
        const { eventType, new: newRow, old: oldRow } = payload;
        const mapTaskRow = (t) => ({
          ...t,
          id: t.id,
          title: t.title || t.subject || 'Follow up',
          record: t.record || t.related_record_name || t.location || 'General',
          priority: t.priority || 'Medium',
          completed: t.completed !== undefined ? Boolean(t.completed) : t.status === 'completed',
          dueDate: t.dueDate || t.due_date || 'Upcoming',
          owner: t.owner || currentUserRef.current?.name || 'Sales Representative',
        });
        if (eventType === 'INSERT' && newRow) {
          const mapped = mapTaskRow(newRow);
          setTasks((prev) => (prev.some((t) => String(t.id).toLowerCase() === String(newRow.id).toLowerCase()) ? prev : [mapped, ...prev]));
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setTasks((prev) => prev.filter((t) => String(t.id).toLowerCase() !== String(newRow.id).toLowerCase()));
          } else {
            const mapped = mapTaskRow(newRow);
            setTasks((prev) => prev.map((t) => (String(t.id).toLowerCase() === String(newRow.id).toLowerCase() ? { ...t, ...mapped } : t)));
          }
        } else if (eventType === 'DELETE' && oldRow) {
          setTasks((prev) => prev.filter((t) => String(t.id).toLowerCase() !== String(oldRow.id).toLowerCase()));
        }
      },
      onAccountChange: (payload) => {
        accountsPageCacheRef.current.clear();
        const { eventType, new: newRow, old: oldRow } = payload;
        const mapAccRow = (a) => {
          const dynamicArr = Number(a.arr_amount !== undefined ? a.arr_amount : (a.arrAmount || 0));
          return {
            ...a,
            name: a.name || 'Enterprise Account',
            industry: a.industry || 'Logistics & Tech',
            city: (a.address || a.city) ? ((a.address || a.city).charAt(0).toUpperCase() + (a.address || a.city).slice(1)) : 'India',
            website: a.website || '—',
            status: a.status ? a.status.charAt(0).toUpperCase() + a.status.slice(1).toLowerCase() : 'Active',
            contactsCount: a.contacts_count !== undefined ? Number(a.contacts_count) : (a.contactsCount || 0),
            dealsCount: a.deals_count !== undefined ? Number(a.deals_count) : (a.dealsCount || 0),
            arr_amount: dynamicArr,
            arr: a.arr || `$${dynamicArr.toLocaleString()}`,
            healthScore: a.health_score || a.healthScore || 92,
          };
        };
        if (eventType === 'INSERT' && newRow) {
          const mapped = mapAccRow(newRow);
          const realId = String(newRow.id).toLowerCase();
          if (!accountsRef.current.some((a) => String(a.id).toLowerCase() === realId)) {
            const tempMatch = accountsRef.current.find(
              (a) => String(a.id).startsWith('temp-acc-') && String(a.name || '').toLowerCase() === String(mapped.name || '').toLowerCase()
            );
            setAccountsSynced((prev) => {
              if (prev.some((a) => String(a.id).toLowerCase() === realId)) return prev;
              if (tempMatch) {
                return prev.map((a) => (a.id === tempMatch.id ? { ...a, ...mapped, id: String(newRow.id) } : a));
              }
              return [mapped, ...prev];
            });
            setTotalAccountsCount((c) => c + 1);
          }
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setAccountsSynced((prev) => prev.filter((a) => String(a.id).toLowerCase() !== String(newRow.id).toLowerCase()));
            setTotalAccountsCount((prev) => Math.max(0, prev - 1));
          } else {
            const mapped = mapAccRow(newRow);
            setAccountsSynced((prev) => prev.map((a) => (String(a.id).toLowerCase() === String(newRow.id).toLowerCase() ? { ...a, ...mapped } : a)));
          }
        } else if (eventType === 'DELETE' && oldRow) {
          const existed = accountsRef.current.some((a) => String(a.id).toLowerCase() === String(oldRow.id).toLowerCase());
          if (existed) {
            setAccountsSynced((prev) => prev.filter((a) => String(a.id).toLowerCase() !== String(oldRow.id).toLowerCase()));
            setTotalAccountsCount((c) => Math.max(0, c - 1));
          }
        }
      },
      onContactChange: (payload) => {
        contactsPageCacheRef.current.clear();
        const { eventType, new: newRow, old: oldRow } = payload;
        const mapConRow = (c) => ({
          ...c,
          name: c.name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Enterprise Contact',
          title: c.title || '',
          email: c.email || '—',
          phone: c.phone || '—',
          account: c.account || c.account_name || c.company || 'Enterprise Account',
          account_name: c.account_name || c.account || c.company || 'Enterprise Account',
          account_id: c.account_id || c.accountId,
          industry: c.industry || 'Logistics & Tech',
        });
        if (eventType === 'INSERT' && newRow) {
          const mapped = mapConRow(newRow);
          const realId = String(newRow.id).toLowerCase();
          if (!contactsRef.current.some((c) => String(c.id).toLowerCase() === realId)) {
            const tempMatch = contactsRef.current.find(
              (c) => String(c.id).startsWith('temp-con-') && String(c.name || '').toLowerCase() === String(mapped.name || '').toLowerCase()
            );
            setContactsSynced((prev) => {
              if (prev.some((c) => String(c.id).toLowerCase() === realId)) return prev;
              if (tempMatch) {
                return prev.map((c) => (c.id === tempMatch.id ? { ...c, ...mapped, id: String(newRow.id) } : c));
              }
              return [mapped, ...prev];
            });
            setTotalContactsCount((cnt) => cnt + 1);
          }
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setContactsSynced((prev) => prev.filter((c) => String(c.id).toLowerCase() !== String(newRow.id).toLowerCase()));
            setTotalContactsCount((prev) => Math.max(0, prev - 1));
          } else {
            const mapped = mapConRow(newRow);
            setContactsSynced((prev) => prev.map((c) => (String(c.id).toLowerCase() === String(newRow.id).toLowerCase() ? { ...c, ...mapped } : c)));
          }
        } else if (eventType === 'DELETE' && oldRow) {
          const existed = contactsRef.current.some((c) => String(c.id).toLowerCase() === String(oldRow.id).toLowerCase());
          if (existed) {
            setContactsSynced((prev) => prev.filter((c) => String(c.id).toLowerCase() !== String(oldRow.id).toLowerCase()));
            setTotalContactsCount((cnt) => Math.max(0, cnt - 1));
          }
        }
      },
      onCampaignChange: (payload) => {
        invalidateAnalytics({ needsBackgroundSync: true });
        const { eventType, new: newRow, old: oldRow } = payload;
        if (eventType === 'INSERT' && newRow) {
          const mapped = {
            ...newRow,
            leadsGenerated: newRow.leads_generated !== undefined ? newRow.leads_generated : (newRow.leadsGenerated || 0),
            pipelineValue: newRow.pipeline_value !== undefined ? newRow.pipeline_value : (newRow.pipelineValue || 0),
          };
          setCampaigns((prev) => (prev.some((c) => String(c.id) === String(newRow.id)) ? prev : [mapped, ...prev]));
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setCampaigns((prev) => prev.filter((c) => String(c.id) !== String(newRow.id)));
          } else {
            const mapped = {
              ...newRow,
              leadsGenerated: newRow.leads_generated !== undefined ? newRow.leads_generated : (newRow.leadsGenerated || 0),
              pipelineValue: newRow.pipeline_value !== undefined ? newRow.pipeline_value : (newRow.pipelineValue || 0),
            };
            setCampaigns((prev) => prev.map((c) => (String(c.id) === String(newRow.id) ? { ...c, ...mapped } : c)));
          }
        } else if (eventType === 'DELETE' && oldRow) {
          setCampaigns((prev) => prev.filter((c) => String(c.id) !== String(oldRow.id)));
        }
      },
      onCallAnalysisChange: (payload) => {
        const { eventType, new: newRow, old: oldRow } = payload;
        if (eventType === 'INSERT' && newRow) {
          setTranscriptAnalyses((prev) => {
            if (prev.some((a) => String(a.id) === String(newRow.id))) return prev;
            const matchedLead = leadsRef.current?.find((l) => String(l.id) === String(newRow.lead_id));
            const mapped = {
              id: String(newRow.id),
              leadId: newRow.lead_id ? String(newRow.lead_id) : '',
              leadName: newRow.lead_name || matchedLead?.name || matchedLead?.company || 'Unknown Lead',
              productName: newRow.product_name || matchedLead?.interested_product || matchedLead?.product || 'Unassigned',
              sentiment: newRow.sentiment || 'neutral',
              callOutcome: newRow.call_outcome || '',
              transcript: newRow.transcript || (typeof newRow.summary === 'object' && newRow.summary?.transcript ? newRow.summary.transcript : ''),
              recordingUrl: newRow.recording_url || null,
              durationSeconds: newRow.duration_seconds || 0,
              outputs: {
                ...(typeof newRow.summary === 'object' ? newRow.summary : {}),
                improvements: newRow.improvements,
              },
              createdAt: newRow.created_at || new Date().toISOString(),
              analyzedBy: newRow.analyzed_by || currentUser?.id,
              analystName: newRow.analyst_name || currentUser?.name || 'Sales Representative',
            };
            return [mapped, ...prev];
          });
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setTranscriptAnalyses((prev) => prev.filter((a) => String(a.id) !== String(newRow.id)));
          } else {
            setTranscriptAnalyses((prev) =>
              prev.map((a) => {
                if (String(a.id) !== String(newRow.id)) return a;
                const matchedLead = leadsRef.current?.find((l) => String(l.id) === String(newRow.lead_id));
                return {
                  ...a,
                  ...newRow,
                  id: String(newRow.id),
                  leadId: newRow.lead_id ? String(newRow.lead_id) : a.leadId,
                  leadName: newRow.lead_name || a.leadName || matchedLead?.name || 'Unknown Lead',
                  productName: newRow.product_name || a.productName || matchedLead?.interested_product || 'Unassigned',
                  sentiment: newRow.sentiment || a.sentiment || 'neutral',
                  callOutcome: newRow.call_outcome !== undefined ? newRow.call_outcome : a.callOutcome,
                  outputs: {
                    ...(typeof newRow.summary === 'object' ? newRow.summary : (a.outputs || {})),
                    improvements: newRow.improvements !== undefined ? newRow.improvements : a.outputs?.improvements,
                  },
                };
              })
            );
          }
        } else if (eventType === 'DELETE' && oldRow) {
          setTranscriptAnalyses((prev) => prev.filter((a) => String(a.id) !== String(oldRow.id)));
        }
      },
      onEmailChange: (payload) => {
        const { eventType, new: newRow, old: oldRow } = payload;
        if (eventType === 'INSERT' && newRow) {
          const formatted = {
            id: String(newRow.id),
            from: newRow.sender_name && newRow.sender_email ? `${newRow.sender_name} <${newRow.sender_email}>` : (newRow.sender_email || newRow.sender_name || 'Unknown'),
            senderName: newRow.sender_name,
            senderEmail: newRow.sender_email,
            to: newRow.recipient_name && newRow.recipient_email ? `${newRow.recipient_name} <${newRow.recipient_email}>` : (newRow.recipient_email || ''),
            recipientName: newRow.recipient_name,
            recipientEmail: newRow.recipient_email,
            subject: newRow.subject,
            date: new Date(newRow.created_at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            snippet: newRow.snippet || (newRow.body ? newRow.body.slice(0, 120) + '...' : ''),
            body: newRow.body,
            unread: Boolean(newRow.unread),
            folder: newRow.folder || 'inbox',
            linkedRecord: newRow.linked_record,
            created_at: newRow.created_at,
          };
          setEmails((prev) => (prev.some((e) => String(e.id) === String(newRow.id)) ? prev : [formatted, ...prev]));
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setEmails((prev) => prev.filter((e) => String(e.id) !== String(newRow.id)));
          } else {
            setEmails((prev) =>
              prev.map((e) => (String(e.id) === String(newRow.id) ? { ...e, unread: newRow.unread, ...newRow } : e))
            );
          }
        } else if (eventType === 'DELETE' && oldRow) {
          setEmails((prev) => prev.filter((e) => String(e.id) !== String(oldRow.id)));
        }
      },
      onAgentChange: (payload) => {
        const { eventType, new: newRow, old: oldRow } = payload;
        if (eventType === 'INSERT' && newRow) {
          setAgents((prev) => (prev.some((a) => String(a.id) === String(newRow.id)) ? prev : [...prev, newRow]));
        } else if (eventType === 'UPDATE' && newRow) {
          if (newRow.deleted_at) {
            setAgents((prev) => prev.filter((a) => String(a.id) !== String(newRow.id)));
          } else {
            setAgents((prev) => prev.map((a) => (String(a.id) === String(newRow.id) ? { ...a, ...newRow } : a)));
          }
        } else if (eventType === 'DELETE' && oldRow) {
          setAgents((prev) => prev.filter((a) => String(a.id) !== String(oldRow.id)));
        }
      },
      onRefresh: (payload) => {
        const entity = payload?.new?.entity;
        if (entity === 'pipelines') {
          refreshPipelines();
        } else if (entity === 'sales_targets') {
          analyticsApi.prefetchDefault(true).then(() => invalidateAnalytics()).catch(() => {
            invalidateAnalytics({ needsBackgroundSync: true });
          });
        } else {
          invalidateAnalytics({ needsBackgroundSync: true });
          fetchSupabaseData(true);
        }
      },
    });

    return () => {
      unsubscribe();
    };
  }, [isAuthenticated, currentUser?.id, currentUser?.tenant_id, currentUser?.organization_id]);

  // Keyboard shortcut listener (Ctrl+K or / for search, C for create, G then L for Leads)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        setIsCommandPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // URL-driven navigation action
  const navigateTo = (destination, payload = null) => {
    let path = destination;
    if (!destination.startsWith('/')) {
      if (destination === 'lead-detail') {
        path = payload?.id ? `/leads/${payload.id}` : '/lead-detail';
      } else {
        path = `/${destination}`;
      }
    }
    if (payload && (destination === 'lead-detail' || destination.startsWith('/leads') || destination.startsWith('lead-detail'))) {
      setSelectedLead(payload);
    }
    navigate(path);
  };

  const setCurrentTab = (tab) => {
    navigateTo(tab);
  };

  const addLead = async (newLead) => {
    const defaultOwner = newLead.owner || currentUser?.name || 'Sales Representative';
    const lead = {
      ...newLead,
      owner: defaultOwner,
      status: newLead.status || 'New',
      score: newLead.score || 75,
      lastContact: 'Just now',
      scoreBreakdown: { websiteDemo: 70, emailEngagement: 60, companyFit: 80, sourceQuality: 75 },
      timeline: [
        {
          id: `t-${Date.now()}`,
          type: 'system',
          title: 'Lead created',
          description: `Created manually and assigned to ${defaultOwner}`,
          time: 'Just now'
        }
      ]
    };

    // Dispatch to Supabase via Layer 2 Gateway first to ensure validation & no duplicate conflicts
    try {
      const res = await gatewayApi.createLead({
        name: lead.name,
        company: lead.company,
        title: lead.title ? lead.title.trim() : null,
        website: lead.website ? lead.website.trim() : null,
        email: lead.email,
        phone: lead.phone,
        industry: lead.industry,
        source: lead.source || 'Website Demo',
        campaign_id: lead.campaign_id || lead.campaignId || null,
        utm_campaign: lead.utm_campaign || null,
        utm_source: lead.utm_source || null,
        utm_medium: lead.utm_medium || null,
        score: lead.score,
        assigned_to: lead.assigned_to,
        product_id: lead.product_id || lead.productId || null,
        interested_product: lead.interested_product || lead.interestedProduct || null,
        allow_separate_inquiry: lead.allow_separate_inquiry || false,
      });

      if (res.success && res.data?.data) {
        const realId = String(res.data.data.id);
        const resolvedOwner = res.data.data.owner || lead.owner;
        const resolvedProductId = res.data.data.product_id || lead.product_id || lead.productId || null;
        const resolvedInterestedProduct = res.data.data.interested_product || lead.interested_product || lead.interestedProduct || null;
        const resolvedTitle = res.data.data.title || lead.title || '';
        const resolvedWebsite = res.data.data.website || lead.website || null;
        console.log(`%c[SUPABASE CREATE] ✅ Lead persisted with UUID: ${realId} (Product: ${resolvedInterestedProduct}, Title: '${resolvedTitle}')`, 'color: #10b981; font-weight: bold;');
        const persistedLead = {
          ...lead,
          id: realId,
          title: resolvedTitle,
          website: resolvedWebsite,
          source: res.data.data.source || lead.source || 'Website',
          owner: resolvedOwner,
          assigned_to: res.data.data.assigned_to || lead.assigned_to || currentUserRef.current?.id || null,
          product_id: resolvedProductId,
          campaign_id: res.data.data.campaign_id || lead.campaign_id || null,
          interested_product: resolvedInterestedProduct,
          organization_id: res.data.data.organization_id,
          dakini_call: res.data.data.dakini_call || null,
        };
        if (resolvedProductId && !products.some((p) => p.id === resolvedProductId)) {
          fetchProducts();
        }
        // Add to state only when server confirms creation (guard against WebSocket INSERT arriving first)
        leadsPageCacheRef.current.clear();
        const alreadyAdded = leadsRef.current.some((l) => String(l.id).toLowerCase() === realId.toLowerCase());
        if (!alreadyAdded) {
          setLeadsSynced((prev) => {
            if (prev.some((l) => String(l.id).toLowerCase() === realId.toLowerCase())) return prev;
            return [persistedLead, ...prev];
          });
          setTotalLeadsCount((c) => c + 1);
          setOverallLeadsCount((c) => c + 1);
          analyticsApi.applyLeadChange(null, persistedLead, 'INSERT');
        }
        emitTenantMutation('INSERT', 'lead', persistedLead);
        return { success: true, data: persistedLead };
      } else {
        const errorMsg =
          res.error?.message ||
          (lead.email
            ? `A lead with email "${lead.email}" already exists in the organization database.`
            : 'Failed to create lead.');
        console.warn('Backend rejected lead creation:', errorMsg);
        return { success: false, error: { ...res.error, message: errorMsg } };
      }
    } catch (err) {
      console.warn('Gateway createLead sync skipped:', err);
      return { success: false, error: { message: err.message || 'Failed to connect to gateway' } };
    }
  };

  const deleteLeads = async (leadIds) => {
    leadsPageCacheRef.current.clear();
    const idsToDelete = new Set(Array.isArray(leadIds) ? leadIds : [leadIds]);
    const deletedLeads = leadsRef.current.filter((l) => idsToDelete.has(l.id));
    // Instant removal on screen
    setLeadsSynced((prev) => prev.filter((l) => !idsToDelete.has(l.id)));
    setTotalLeadsCount((c) => Math.max(0, c - idsToDelete.size));
    setOverallLeadsCount((c) => Math.max(0, c - idsToDelete.size));
    deletedLeads.forEach((l) => analyticsApi.applyLeadChange(l, null, 'DELETE'));
    for (const id of idsToDelete) {
      try {
        await gatewayApi.deleteLead(id);
        emitTenantMutation('DELETE', 'lead', { id });
        console.log(`%c[SUPABASE DELETE] 🗑️ Lead ${id} deleted`, 'color: #ef4444; font-weight: bold;');
      } catch (err) {
        console.warn('Gateway deleteLead sync skipped:', err);
      }
    }
  };

  const deleteLead = (leadId) => {
    deleteLeads([leadId]);
  };

  const assignLeads = async (leadIds, assignee) => {
    const ids = Array.isArray(leadIds) ? leadIds : [leadIds];
    const assigneeId = typeof assignee === 'object' ? assignee.id : assignee;
    const assigneeName = typeof assignee === 'object' ? assignee.name : null;

    try {
      const res = await gatewayApi.assignLeads(ids, assigneeId);
      if (res.success && res.data?.data) {
        const resolvedName = res.data.data.assignee_name || assigneeName;
        const affectedDealIds = new Set((res.data.data.deal_ids || []).map(String));
        console.log(`%c[SUPABASE REASSIGN] 👤 Reassigned ${ids.length} lead(s) to ${resolvedName}`, 'color: #3b82f6; font-weight: bold;');

        // 1. Immediately update leads in React state
        setLeads((prev) =>
          prev.map((l) =>
            ids.includes(l.id)
              ? {
                ...l,
                assigned_to: assigneeId,
                owner: resolvedName,
              }
              : l
          )
        );

        const activeTenantId = currentUserRef.current?.tenant_id || currentUserRef.current?.organization_id;
        if (activeTenantId) {
          ids.forEach((id) => {
            broadcastTenantChange(activeTenantId, 'UPDATE', 'lead', {
              id,
              assigned_to: assigneeId,
              owner: resolvedName,
            });
          });
        }

        // 2. Identify companies and names of reassigned leads
        const reassignedLeads = leads.filter((l) => ids.includes(l.id));
        const reassignedLeadIds = new Set(ids.map(String));
        const reassignedCompanies = new Set(
          reassignedLeads.map((l) => (l.company || '').trim().toLowerCase()).filter(Boolean)
        );
        const reassignedLeadNames = new Set(
          reassignedLeads.map((l) => (l.name || '').trim().toLowerCase()).filter(Boolean)
        );

        // 3. Dynamically update Deals & Opportunities in state immediately without page reload!
        setDealsSynced((prev) =>
          prev.map((d) => {
            const dealId = String(d.id);
            const dealComp = (d.company || '').trim().toLowerCase();
            const dealName = (d.name || '').trim().toLowerCase();

            const isDirectDealMatch = affectedDealIds.has(dealId);
            const isLeadIdMatch = d.lead_id && reassignedLeadIds.has(String(d.lead_id));
            const isCompanyMatch = dealComp && reassignedCompanies.has(dealComp);
            const isNameMatch = dealName && (
              reassignedCompanies.has(dealName) ||
              reassignedLeadNames.has(dealName) ||
              Array.from(reassignedCompanies).some((c) => dealName.includes(c)) ||
              Array.from(reassignedLeadNames).some((n) => dealName.includes(n))
            );

            if (isDirectDealMatch || isLeadIdMatch || isCompanyMatch || isNameMatch) {
              return {
                ...d,
                owner_id: assigneeId,
                owner: resolvedName,
              };
            }
            return d;
          })
        );

        // 4. State updated optimistically and synced across peers via Realtime Broadcast
        affectedDealIds.forEach((dealId) => {
          emitTenantMutation('UPDATE', 'deal', {
            id: dealId,
            owner_id: assigneeId,
            owner: resolvedName,
          });
        });
        syncScopedViewFromBackend('lead');
        if (affectedDealIds.size > 0) {
          syncScopedViewFromBackend('deal');
        }
        leadsPageCacheRef.current.clear();
        console.log(`%c[ASSIGN] ✅ Assigned leads ${ids.join(',')} to ${resolvedName}`, 'color: #10b981;');

        return { success: true, assigneeName: resolvedName };
      } else {
        console.warn('Backend rejected lead assignment:', res.error);
        return { success: false, error: res.error };
      }
    } catch (err) {
      console.warn('Gateway assignLeads failed:', err);
      return { success: false, error: { message: err.message } };
    }
  };

  const addDeal = async (newDeal) => {
    const tempId = `temp-deal-${Date.now()}`;
    const defaultOwner = newDeal.owner || currentUser?.name || 'Sales Representative';
    const dealVal = Number(newDeal.value ?? newDeal.amount ?? 0);
    const deal = {
      ...newDeal,
      id: tempId,
      owner: defaultOwner,
      daysInStage: 0,
      priority: newDeal.priority || 'Medium',
      probability: newDeal.probability || 50,
      value: dealVal,
      amount: dealVal,
    };
    // Instant optimistic render on screen
    setDeals((prev) => [deal, ...prev]);

    // Dispatch to Supabase via Layer 2 Gateway
    try {
      const payload = {
        name: deal.name,
        company: deal.company,
        amount: Number(deal.value || deal.amount || 45000),
        stage: deal.stage || 'Qualified',
        ...(deal.pipeline_id ? { pipeline_id: deal.pipeline_id } : {}),
        ...(deal.stage_id ? { stage_id: deal.stage_id } : {}),
      };
      const res = await gatewayApi.createDeal(payload);
      if (res.success && res.data?.data) {
        const srv = res.data.data;
        const realId = String(srv.id);
        const resolvedOwner = srv.owner || deal.owner;
        console.log(`%c[SUPABASE CREATE] ✅ Deal persisted with UUID: ${realId}`, 'color: #10b981; font-weight: bold;');
        const mappedSrv = mapApiDeal(srv);
        const createdDealData = {
          ...deal,
          ...mappedSrv,
          id: realId,
          owner_id: srv.owner_id || currentUserRef.current?.id || null,
          owner: resolvedOwner,
          company: deal.company && deal.company !== '—' ? deal.company : mappedSrv.company,
          value: Number(mappedSrv.value || dealVal),
          amount: Number(mappedSrv.amount || dealVal),
        };
        const alreadyInserted = dealsRef.current.some((d) => String(d.id) === realId);
        setDealsSynced((prev) => {
          const alreadyHasReal = prev.some((d) => String(d.id) === realId);
          if (alreadyHasReal) {
            return prev.filter((d) => d.id !== tempId);
          }
          return prev.map((d) => (d.id === tempId ? { ...d, ...createdDealData } : d));
        });
        if (!alreadyInserted) {
          analyticsApi.applyDealChange(null, createdDealData, 'INSERT');
        }
        emitTenantMutation('INSERT', 'deal', createdDealData);
        return { success: true, data: createdDealData };
      } else {
        setDeals((prev) => prev.filter((d) => d.id !== tempId));
        console.warn('Backend rejected deal creation:', res.error);
        return { success: false, error: res.error };
      }
    } catch (err) {
      setDeals((prev) => prev.filter((d) => d.id !== tempId));
      console.warn('Gateway createDeal sync skipped:', err);
      return { success: false, error: { message: err.message } };
    }
  };

  const updateDealStage = async (dealId, nextStage, stageId = null) => {
    const targetCol = stageId
      ? pipelineStages.find((s) => String(s.id).toLowerCase() === String(stageId).toLowerCase())
      : pipelineStages.find((s) => s.name?.toLowerCase() === String(nextStage || '').toLowerCase());
    const resolvedCoreStage = targetCol
      ? targetCol.scope === 'personal'
        ? targetCol.parent_base_stage || 'Qualified'
        : targetCol.name
      : nextStage || 'Qualified';
    const coreCol = pipelineStages.find(
      (s) => s.scope === 'org' && s.name?.toLowerCase() === resolvedCoreStage.toLowerCase()
    );
    const resolvedDisplayName = targetCol?.name || nextStage || resolvedCoreStage;
    const resolvedDisplayId = targetCol?.id || stageId || null;

    const resolvedStatus = /won/i.test(resolvedCoreStage)
      ? 'won'
      : (/lost|cancel/i.test(resolvedCoreStage) ? 'lost' : 'open');
    const resolvedCloseDate = resolvedStatus === 'won'
      ? new Date().toISOString().slice(0, 10)
      : undefined;

    const prevDeal = dealsRef.current.find((d) => String(d.id).toLowerCase() === String(dealId).toLowerCase()) || null;
    const optimisticDeal = prevDeal
      ? {
        ...prevDeal,
        stage: resolvedCoreStage,
        status: resolvedStatus,
        ...(resolvedCloseDate ? { close_date: resolvedCloseDate } : {}),
        stage_id: coreCol?.id || (targetCol?.scope === 'org' ? targetCol.id : prevDeal.stage_id),
        display_stage_id: resolvedDisplayId || prevDeal.display_stage_id,
        display_stage_name: resolvedDisplayName,
        display_probability: targetCol?.win_probability ?? prevDeal.display_probability,
        daysInStage: 0,
      }
      : null;

    setDealsSynced((prev) =>
      prev.map((d) => (d.id === dealId ? (optimisticDeal || {
        ...d,
        stage: resolvedCoreStage,
        status: resolvedStatus,
        ...(resolvedCloseDate ? { close_date: resolvedCloseDate } : {}),
        stage_id: coreCol?.id || (targetCol?.scope === 'org' ? targetCol.id : d.stage_id),
        display_stage_id: resolvedDisplayId || d.display_stage_id,
        display_stage_name: resolvedDisplayName,
        display_probability: targetCol?.win_probability ?? d.display_probability,
        daysInStage: 0,
      }) : d))
    );

    if (prevDeal && optimisticDeal) {
      analyticsApi.applyDealChange(prevDeal, optimisticDeal, 'UPDATE');
    }

    const targetDeal = optimisticDeal || prevDeal;
    const dealAmount = targetDeal ? Number(targetDeal.amount ?? targetDeal.value ?? 0) : undefined;
    const dealValue = targetDeal ? Number(targetDeal.value ?? targetDeal.amount ?? 0) : undefined;

    emitTenantMutation('UPDATE', 'deal', {
      id: dealId,
      stage: resolvedCoreStage,
      status: resolvedStatus,
      ...(resolvedCloseDate ? { close_date: resolvedCloseDate } : {}),
      stage_id: coreCol?.id || (targetCol?.scope === 'org' ? targetCol.id : null),
      display_stage_id: resolvedDisplayId,
      display_stage_name: resolvedDisplayName,
      display_probability: targetCol?.win_probability,
      amount: dealAmount,
      value: dealValue,
      name: targetDeal?.name,
      company: targetDeal?.company,
      owner: targetDeal?.owner,
      owner_id: targetDeal?.owner_id || null,
    });

    try {
      const res = await gatewayApi.updateDealStage(dealId, resolvedCoreStage, resolvedDisplayId);
      if (res?.success && res.data?.data) {
        const srv = res.data.data;
        const mappedSrv = mapApiDeal(srv);
        const beforeSrv = dealsRef.current.find((d) => String(d.id).toLowerCase() === String(dealId).toLowerCase()) || null;
        let afterSrv = null;
        setDealsSynced((prev) =>
          prev.map((d) => {
            if (d.id !== dealId) return d;
            afterSrv = {
              ...d,
              ...mappedSrv,
              company: d.company && d.company !== '—' ? d.company : mappedSrv.company,
              owner: d.owner && d.owner !== 'Sales Representative' ? d.owner : mappedSrv.owner,
              display_stage_id: srv.display_stage_id || resolvedDisplayId || d.display_stage_id,
              display_stage_name: srv.display_stage_name || resolvedDisplayName || d.display_stage_name,
              display_probability: srv.display_probability ?? targetCol?.win_probability ?? d.display_probability,
              status: srv.status || d.status,
              value: mappedSrv.value !== undefined ? mappedSrv.value : (d.value ?? d.amount ?? 0),
              amount: mappedSrv.amount !== undefined ? mappedSrv.amount : (d.amount ?? d.value ?? 0),
            };
            return afterSrv;
          })
        );
        if (beforeSrv && afterSrv && analyticsApi.applyDealChange(beforeSrv, afterSrv, 'UPDATE')) {
          invalidateAnalytics();
        }
      }
      console.log(`%c[SUPABASE UPDATE] 📈 Deal ${dealId} stage updated to ${resolvedDisplayName}`, 'color: #3b82f6; font-weight: bold;');
    } catch (err) {
      console.warn('Gateway updateDealStage sync skipped:', err);
    }
  };

  const refreshPipelines = async () => {
    try {
      const res = await gatewayApi.getPipelines();
      if (res?.success && Array.isArray(res.data?.data)) {
        const fetched = res.data.data;
        setPipelines(fetched);
        const activePipe = fetched.find((p) => p.is_default) || fetched[0];
        setPipelineStages(activePipe?.stages || []);
        return activePipe?.stages || [];
      }
    } catch (err) {
      console.warn('Failed to refresh pipelines:', err);
    }
    return pipelineStages;
  };

  const refreshCampaigns = async () => {
    try {
      const res = await gatewayApi.getCampaigns();
      if (res?.success && Array.isArray(res.data?.data)) {
        const loaded = res.data.data.map((c) => ({
          ...c,
          leadsGenerated: c.leads_generated || c.leadsGenerated || 0,
          pipelineValue: c.pipeline_value || c.pipelineValue || 0,
        }));
        setCampaigns(loaded);
        return { success: true, data: loaded };
      }
    } catch (err) {
      console.warn('[CRMContext] refreshCampaigns error:', err);
    }
    return { success: false };
  };

  const refreshCallAnalyses = async () => {
    try {
      const res = await gatewayApi.getCallAnalyses();
      if (res?.success && Array.isArray(res.data?.data)) {
        const loadedCallAnalyses = res.data.data.map((c) => ({
          id: String(c.id),
          leadId: c.lead_id ? String(c.lead_id) : '',
          leadName: c.lead_name || 'Unknown Lead',
          productName: c.product_name || 'Unassigned',
          sentiment: c.sentiment || 'neutral',
          callOutcome: c.call_outcome,
          transcript: c.transcript || c.summary?.transcript || '',
          recordingUrl: c.recording_url || null,
          durationSeconds: c.duration_seconds || 0,
          outputs: {
            ...c.summary,
            improvements: c.improvements,
          },
          createdAt: c.created_at,
          analyzedBy: c.analyzed_by,
          analystName: c.analyst_name,
        }));
        setTranscriptAnalyses(loadedCallAnalyses);
        return { success: true, data: loadedCallAnalyses };
      }
    } catch (err) {
      console.warn('[CRMContext] refreshCallAnalyses error:', err);
    }
    return { success: false };
  };

  const createCustomStage = async (pipelineId, stageData) => {
    try {
      const res = await gatewayApi.createPipelineStage(pipelineId, stageData);
      if (res?.success) {
        await refreshPipelines();
        emitTenantMutation('REFRESH', 'refresh', { entity: 'pipelines' });
        return { success: true, data: res.data?.data };
      }
      return { success: false, error: res?.error };
    } catch (err) {
      return { success: false, error: { message: err.message } };
    }
  };

  const updateCustomStage = async (pipelineId, stageId, stageData) => {
    try {
      const res = await gatewayApi.updatePipelineStage(pipelineId, stageId, stageData);
      if (res?.success) {
        await refreshPipelines();
        emitTenantMutation('REFRESH', 'refresh', { entity: 'pipelines' });
        return { success: true, data: res.data?.data };
      }
      return { success: false, error: res?.error };
    } catch (err) {
      return { success: false, error: { message: err.message } };
    }
  };

  const reorderCustomStages = async (pipelineId, stageIds) => {
    const byId = Object.fromEntries(pipelineStages.map((s) => [s.id, s]));
    const nextStages = stageIds.map((id) => byId[id]).filter(Boolean);
    if (nextStages.length === pipelineStages.length) {
      setPipelineStages(nextStages);
    }
    try {
      const res = await gatewayApi.reorderPipelineStages(pipelineId, stageIds);
      if (res?.success && Array.isArray(res.data?.data)) {
        setPipelineStages(res.data.data);
        return { success: true, data: res.data.data };
      }
      await refreshPipelines();
      return { success: false, error: res?.error };
    } catch (err) {
      await refreshPipelines();
      return { success: false, error: { message: err.message } };
    }
  };

  const deleteCustomStage = async (pipelineId, stageId, reassignTo = null) => {
    try {
      const res = await gatewayApi.deletePipelineStage(pipelineId, stageId, reassignTo);
      if (res?.success) {
        const [, dealsRes] = await Promise.all([refreshPipelines(), gatewayApi.getDeals()]);
        if (dealsRes?.success && Array.isArray(dealsRes.data?.data)) {
          setDeals(dealsRes.data.data.map(mapApiDeal));
        }
        emitTenantMutation('REFRESH', 'refresh', { entity: 'pipelines' });
        return { success: true, data: res.data?.data };
      }
      return { success: false, error: res?.error };
    } catch (err) {
      return { success: false, error: { message: err.message } };
    }
  };

  const deleteDeal = async (dealId) => {
    // 1. Role permission validation
    const userRole = (currentUser?.role || currentUser?.roles?.[0] || 'salesperson').toLowerCase();
    const isOwner = userRole.includes('owner') || userRole.includes('admin') || userRole.includes('director');
    const isManager = userRole.includes('manager');
    const canDelete = isOwner || isManager;

    if (!canDelete) {
      const errorMsg = "You don't have permission to delete deals. Only Owners and Managers are authorized to delete deals from the active pipeline.";
      console.warn('[PERMISSION DENIED]', errorMsg);
      return { success: false, error: { message: errorMsg, code: 'FORBIDDEN' } };
    }

    const previousDeals = dealsRef.current;
    const deletedDeal = previousDeals.find((d) => d.id === dealId) || null;
    // Optimistic removal for authorized users
    setDealsSynced((prev) => prev.filter((d) => d.id !== dealId));

    try {
      const res = await gatewayApi.deleteDeal(dealId);
      if (res && res.success === false) {
        // Roll back if rejected by backend (e.g. manager attempting to delete a deal outside their team)
        setDealsSynced(previousDeals);
        const errMsg = res.error?.message || "You don't have permission to delete this deal.";
        console.warn('Backend rejected deal deletion:', res.error);
        return { success: false, error: { message: errMsg, code: res.error?.code || 'FORBIDDEN' } };
      }
      if (deletedDeal) {
        analyticsApi.applyDealChange(deletedDeal, null, 'DELETE');
      }
      emitTenantMutation('DELETE', 'deal', { id: dealId });
      console.log(`%c[SUPABASE DELETE] 🗑️ Deal ${dealId} deleted`, 'color: #ef4444; font-weight: bold;');
      return { success: true };
    } catch (err) {
      // Roll back on network failure
      setDealsSynced(previousDeals);
      console.warn('Gateway deleteDeal sync failed:', err);
      return { success: false, error: { message: err.message || "Failed to delete deal" } };
    }
  };

  const addContact = async (newContact) => {
    const tempId = `temp-con-${Date.now()}`;
    const contactItem = {
      ...newContact,
      id: tempId,
      lastContact: 'Just now'
    };
    // Instant optimistic render on screen
    setContacts((prev) => [contactItem, ...prev]);

    try {
      const res = await gatewayApi.createContact({
        name: newContact.name,
        first_name: newContact.first_name,
        last_name: newContact.last_name,
        email: newContact.email,
        phone: newContact.phone,
        title: newContact.title,
        account: newContact.account || newContact.company,
        department: newContact.department,
        allow_separate_contact: Boolean(newContact.allow_separate_contact || newContact.allowSeparateContact),
      });
      if (res.success && res.data?.data) {
        const realId = String(res.data.data.id);
        console.log(`%c[SUPABASE CREATE] ✅ Contact persisted with UUID: ${realId}`, 'color: #10b981; font-weight: bold;');
        contactsPageCacheRef.current.clear();
        const alreadyAdded = contactsRef.current.some((c) => String(c.id).toLowerCase() === realId.toLowerCase());
        setContactsSynced((prev) => {
          if (alreadyAdded) return prev.filter((c) => c.id !== tempId);
          return prev.map((c) => (c.id === tempId ? { ...c, id: realId } : c));
        });
        if (!alreadyAdded) {
          setTotalContactsCount((c) => c + 1);
        }
        const createdContact = { ...contactItem, id: realId };
        emitTenantMutation('INSERT', 'contact', createdContact);
        return { success: true, data: createdContact };
      } else {
        console.warn('Backend rejected contact creation:', res.error);
        setContactsSynced((prev) => prev.filter((c) => c.id !== tempId));
      }
    } catch (err) {
      console.warn('Gateway createContact sync skipped:', err);
    }
    return contactItem;
  };

  const deleteContact = async (contactId) => {
    contactsPageCacheRef.current.clear();
    setTotalContactsCount((c) => Math.max(0, c - 1));
    // Instant removal on screen
    setContactsSynced((prev) => prev.filter((c) => c.id !== contactId));
    try {
      const res = await gatewayApi.deleteContact(contactId);
      if (res && res.success === false) {
        console.warn('Backend rejected contact deletion:', res.error);
        fetchSupabaseData();
        return;
      }
      emitTenantMutation('DELETE', 'contact', { id: contactId });
      console.log(`%c[SUPABASE DELETE] 🗑️ Contact ${contactId} deleted`, 'color: #ef4444; font-weight: bold;');
    } catch (err) {
      console.warn('Gateway deleteContact sync skipped:', err);
    }
  };

  const addAccount = async (newAccount) => {
    const tempId = `temp-acc-${Date.now()}`;
    const accItem = {
      ...newAccount,
      id: tempId,
      healthScore: 90,
      contactsCount: 0,
      dealsCount: 0
    };
    // Instant optimistic render on screen
    setAccounts((prev) => [accItem, ...prev]);

    try {
      const res = await gatewayApi.createAccount({
        name: newAccount.name,
        industry: newAccount.industry || 'Logistics & Tech',
        website: newAccount.website,
        phone: newAccount.phone,
        address: newAccount.city || newAccount.address,
        allow_separate_account: Boolean(newAccount.allow_separate_account || newAccount.allowSeparateAccount),
      });
      if (res.success && res.data?.data) {
        const realId = String(res.data.data.id);
        console.log(`%c[SUPABASE CREATE] ✅ Account persisted with UUID: ${realId}`, 'color: #10b981; font-weight: bold;');
        accountsPageCacheRef.current.clear();
        const alreadyAdded = accountsRef.current.some((a) => String(a.id).toLowerCase() === realId.toLowerCase());
        const serverContacts = Number(res.data.data.contacts_count || 0);
        setAccountsSynced((prev) => {
          if (alreadyAdded) return prev.filter((a) => a.id !== tempId);
          return prev.map((a) => (a.id === tempId ? { ...a, id: realId, contactsCount: serverContacts } : a));
        });
        if (!alreadyAdded) {
          setTotalAccountsCount((c) => c + 1);
        }
        const createdAccount = { ...accItem, id: realId, contactsCount: serverContacts };
        emitTenantMutation('INSERT', 'account', createdAccount);
        return { success: true, data: createdAccount };
      } else {
        console.warn('Backend rejected account creation:', res.error);
        setAccountsSynced((prev) => prev.filter((a) => a.id !== tempId));
      }
    } catch (err) {
      console.warn('Gateway createAccount sync skipped:', err);
    }
    return accItem;
  };

  const deleteAccount = async (accountId) => {
    accountsPageCacheRef.current.clear();
    setTotalAccountsCount((c) => Math.max(0, c - 1));
    // Instant removal on screen
    setAccountsSynced((prev) => prev.filter((a) => a.id !== accountId));
    try {
      const res = await gatewayApi.deleteAccount(accountId);
      if (res && res.success === false) {
        console.warn('Backend rejected account deletion:', res.error);
        fetchSupabaseData();
        return;
      }
      emitTenantMutation('DELETE', 'account', { id: accountId });
      console.log(`%c[SUPABASE DELETE] 🗑️ Account ${accountId} deleted`, 'color: #ef4444; font-weight: bold;');
    } catch (err) {
      console.warn('Gateway deleteAccount sync skipped:', err);
    }
  };

  const addTask = async (title, record = 'General', priority = 'Medium') => {
    const normalizedRecord = (record || '').trim() || 'General';
    const tempId = `temp-task-${Date.now()}`;
    const task = {
      id: tempId,
      title,
      time: '5:00 PM',
      dueDate: 'Today',
      record: normalizedRecord,
      owner: currentUser?.name || 'Sales Representative',
      completed: false,
      priority,
      isAiGenerated: false
    };
    // Instant optimistic render on screen
    setTasks((prev) => [task, ...prev]);

    try {
      const matchedAccount = (accountsRef.current || []).find(
        (a) => a.name && a.name.trim().toLowerCase() === normalizedRecord.toLowerCase()
      );
      const payload = {
        subject: title,
        priority: priority.toLowerCase(),
        related_record_name: normalizedRecord,
        record: normalizedRecord,
      };
      if (matchedAccount?.id) {
        payload.account_id = matchedAccount.id;
      }
      const res = await gatewayApi.createTask(payload);
      if (res.success && res.data?.data) {
        const realId = String(res.data.data.id);
        console.log(`%c[SUPABASE CREATE] ✅ Task persisted with UUID: ${realId}`, 'color: #10b981; font-weight: bold;');
        setTasks((prev) =>
          prev.map((t) => (t.id === tempId ? { ...t, id: realId } : t))
        );
        emitTenantMutation('INSERT', 'task', { ...task, id: realId });
      } else {
        console.warn('Backend rejected task creation:', res.error);
      }
    } catch (err) {
      console.warn('Gateway createTask sync skipped:', err);
    }
  };

  const toggleTask = async (taskId) => {
    let nextStatus = 'completed';
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id === taskId) {
          const nextCompleted = !t.completed;
          nextStatus = nextCompleted ? 'completed' : 'scheduled';
          return { ...t, completed: nextCompleted };
        }
        return t;
      })
    );

    try {
      await gatewayApi.updateTaskStatus(taskId, nextStatus);
      emitTenantMutation('UPDATE', 'task', {
        id: taskId,
        status: nextStatus,
        completed: nextStatus === 'completed',
      });
      console.log(`%c[SUPABASE UPDATE] Task ${taskId} status set to '${nextStatus}' in Supabase`, 'color: #059669; font-weight: bold;');
    } catch (err) {
      console.warn('Gateway updateTaskStatus sync error:', err);
    }
  };

  const deleteTask = async (taskId) => {
    // Instant removal on screen
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    try {
      await gatewayApi.deleteTask(taskId);
      emitTenantMutation('DELETE', 'task', { id: taskId });
      console.log(`%c[SUPABASE DELETE] 🗑️ Task ${taskId} deleted`, 'color: #ef4444; font-weight: bold;');
    } catch (err) {
      console.warn('Gateway deleteTask sync skipped:', err);
    }
  };

  // =========================================================================
  // DYNAMIC INBOX STATE MANAGEMENT
  // =========================================================================
  const pendingEmailIdMapRef = useRef(new Map());
  const isUuid = (val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || ''));
  const resolveEmailId = (val) => pendingEmailIdMapRef.current.get(String(val)) || String(val || '');

  const fetchEmails = useCallback(async () => {
    try {
      const res = await gatewayApi.getEmails();
      if (res?.success && Array.isArray(res.data?.data)) {
        setEmails(res.data.data);
        return res.data.data;
      }
    } catch (err) {
      console.warn('Gateway fetchEmails skipped:', err);
    }
    return [];
  }, []);

  const unreadEmailCount = emails.filter((e) => e.unread).length;

  const markEmailAsRead = async (emailId) => {
    const resolvedId = resolveEmailId(emailId);
    setEmails((prev) =>
      prev.map((e) => (String(e.id) === String(emailId) || String(e.id) === resolvedId ? { ...e, unread: false } : e))
    );
    if (!isUuid(resolvedId)) return;
    try {
      await gatewayApi.markEmailRead(resolvedId, false);
      emitTenantMutation('UPDATE', 'email', { id: resolvedId, unread: false });
    } catch (err) {
      console.warn('Gateway markEmailRead error:', err);
    }
  };

  const markEmailAsUnread = async (emailId) => {
    const resolvedId = resolveEmailId(emailId);
    setEmails((prev) =>
      prev.map((e) => (String(e.id) === String(emailId) || String(e.id) === resolvedId ? { ...e, unread: true } : e))
    );
    if (!isUuid(resolvedId)) return;
    try {
      await gatewayApi.markEmailRead(resolvedId, true);
      emitTenantMutation('UPDATE', 'email', { id: resolvedId, unread: true });
    } catch (err) {
      console.warn('Gateway markEmailUnread error:', err);
    }
  };

  const receiveIncomingEmail = async (customEmail = {}) => {
    const samplePool = [
      {
        from: "Aditi Rao <aditi.rao@infosys.com>",
        subject: "Inbound RFP: Enterprise AI Sales Engine (FY27 Rollout)",
        snippet: "Hi, we are evaluating Dakini AI CRM for our 1,200 sales executives across APAC...",
        body: "Hello,\n\nWe recently attended your product showcase on autonomous AI lead enrichment.\n\nOur procurement steering committee would like to schedule a formal RFP kickoff call next Tuesday at 2:00 PM IST.\n\nCould your enterprise solutions team send over your SOC2 Type II audit summary and data residency specs?\n\nBest regards,\nAditi Rao\nVP of Digital Transformation"
      },
      {
        from: "Karan Mehta <karan.m@wipro.com>",
        subject: "Pilot Agreement & Infosec Checklist Approved",
        snippet: "Great news — our security council cleared the cloud architecture review for Dakini AI...",
        body: "Hello,\n\nOur security council cleared the cloud architecture review for Dakini AI.\n\nWe are ready to start onboarding the 50 pilot accounts in our logistics division.\n\nPlease share the dedicated sandbox API keys.\n\nWarm regards,\nKaran Mehta"
      }
    ];

    const pick = samplePool[Math.floor(Math.random() * samplePool.length)];
    const sender = customEmail.from || pick.from;
    const senderName = sender.split('<')[0].trim();
    const senderEmailMatch = sender.match(/<([^>]+)>/);
    const senderEmailAddr = senderEmailMatch ? senderEmailMatch[1].trim() : sender;
    const domainMatch = sender.match(/@([a-zA-Z0-9.-]+)/);
    const company = domainMatch ? domainMatch[1].split('.')[0].toUpperCase() : 'Enterprise Partner';

    const tempId = "email-" + Date.now();
    const newEmail = {
      id: tempId,
      from: sender,
      subject: customEmail.subject || pick.subject,
      date: "Just now",
      snippet: customEmail.snippet || pick.snippet,
      folder: "inbox",
      unread: true,
      linkedRecord: customEmail.linkedRecord || {
        type: "Lead",
        name: senderName,
        company: company
      },
      body: customEmail.body || pick.body,
      ...customEmail
    };

    setEmails((prev) => [newEmail, ...prev]);
    try {
      const res = await gatewayApi.sendEmail({
        to: currentUser?.email || 'sales@dakini.ai',
        recipientName: currentUser?.name || 'Sales Representative',
        senderName,
        senderEmail: senderEmailAddr,
        from: sender,
        subject: newEmail.subject,
        body: newEmail.body,
        folder: 'inbox',
        unread: true,
        linkedRecord: newEmail.linkedRecord,
      });
      const created = res?.data?.data || (res?.data?.id ? res.data : null);
      if (res.success && created?.id) {
        const persistedEmailId = String(created.id);
        pendingEmailIdMapRef.current.set(tempId, persistedEmailId);
        const persistedEmail = { ...newEmail, ...created, id: persistedEmailId };
        setEmails((prev) => prev.map((e) => (e.id === tempId ? persistedEmail : e)));
        emitTenantMutation('INSERT', 'email', {
          id: persistedEmailId,
          sender_name: senderName,
          sender_email: senderEmailAddr,
          recipient_name: currentUser?.name || 'Sales Representative',
          recipient_email: currentUser?.email || 'sales@dakini.ai',
          subject: newEmail.subject,
          snippet: newEmail.snippet,
          body: newEmail.body,
          unread: Boolean(newEmail.unread),
          folder: newEmail.folder || 'inbox',
          linked_record: newEmail.linkedRecord,
          created_at: created.created_at || new Date().toISOString(),
        });
        return persistedEmail;
      }
    } catch (err) {
      console.warn('Gateway receiveIncomingEmail sync error:', err);
    }
    return newEmail;
  };

  const deleteEmail = async (emailId) => {
    const resolvedId = resolveEmailId(emailId);
    setEmails((prev) => prev.filter((e) => String(e.id) !== String(emailId) && String(e.id) !== resolvedId));
    if (!isUuid(resolvedId)) return;
    try {
      await gatewayApi.deleteEmail(resolvedId);
      emitTenantMutation('DELETE', 'email', { id: resolvedId });
    } catch (err) {
      console.warn('Gateway deleteEmail error:', err);
    }
  };

  const approveItem = (id) => {
    setApprovals((prev) => prev.filter((a) => a.id !== id));
  };

  const addCampaign = async (campData) => {
    const budgetVal = Number(campData.budget) || 20000;
    const spentVal = Number(campData.spent) || 0;
    const leadsVal = Number(campData.leadsGenerated) || 0;
    const pipeVal = Number(campData.pipelineValue) || (leadsVal * 2500);
    const roiVal = campData.roi || (spentVal > 0 ? `${Math.round(((pipeVal - spentVal) / spentVal) * 100)}%` : '0%');

    const tempId = `temp-camp-${Date.now()}`;
    const newCampaign = {
      id: tempId,
      name: campData.name || 'New Enterprise Campaign',
      type: (campData.type || '').trim() || 'General',
      status: campData.status || 'Active',
      budget: budgetVal,
      spent: spentVal,
      leadsGenerated: leadsVal,
      pipelineValue: pipeVal,
      roi: roiVal,
      ...campData
    };
    // Instant optimistic render on screen
    setCampaigns((prev) => [newCampaign, ...prev]);

    try {
      const res = await gatewayApi.createCampaign({
        name: newCampaign.name,
        type: newCampaign.type,
        status: newCampaign.status,
        budget: newCampaign.budget,
      });
      if (res.success && res.data?.data) {
        const realId = String(res.data.data.id);
        console.log(`%c[SUPABASE CREATE] ✅ Campaign persisted with UUID: ${realId}`, 'color: #10b981; font-weight: bold;');
        setCampaigns((prev) =>
          prev.map((c) => (c.id === tempId ? { ...c, id: realId, organization_id: res.data.data.organization_id } : c))
        );
        const createdCampaign = { ...newCampaign, id: realId, organization_id: res.data.data.organization_id };
        emitTenantMutation('INSERT', 'campaign', createdCampaign);
        return { success: true, data: createdCampaign };
      } else {
        console.warn('Backend rejected campaign creation:', res.error);
      }
    } catch (err) {
      console.warn('Gateway createCampaign sync skipped:', err);
    }
    return newCampaign;
  };

  const deleteCampaign = async (campId) => {
    // Instant removal on screen
    setCampaigns((prev) => prev.filter((c) => c.id !== campId));
    try {
      const res = await gatewayApi.deleteCampaign(campId);
      emitTenantMutation('DELETE', 'campaign', { id: campId });
      console.log(`%c[SUPABASE DELETE] 🗑️ Campaign ${campId} deleted`, 'color: #ef4444; font-weight: bold;', res);
    } catch (err) {
      console.warn('Gateway deleteCampaign sync skipped:', err);
    }
  };

  const assignCampaignManager = async (campId, managerId, managerName = null) => {
    // Optimistic update
    setCampaigns((prev) =>
      prev.map((c) =>
        c.id === campId
          ? {
            ...c,
            manager_id: managerId || null,
            manager_name: managerName || (managerId ? 'Assigned Manager' : null),
          }
          : c
      )
    );
    try {
      const res = await gatewayApi.assignCampaignManager(campId, managerId);
      if (res?.success && res.data?.data) {
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === campId
              ? {
                ...c,
                manager_id: res.data.data.manager_id,
                manager_name: res.data.data.manager_name,
              }
              : c
          )
        );
        emitTenantMutation('UPDATE', 'campaign', {
          id: campId,
          manager_id: res.data.data.manager_id,
          manager_name: res.data.data.manager_name,
        });
      }
      return res;
    } catch (err) {
      console.warn('Gateway assignCampaignManager failed:', err);
      fetchSupabaseData();
      throw err;
    }
  };


  const addTranscriptAnalysis = async (lead, transcript, outputs, productName = '') => {
    const tempId = `transcript-analysis-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const resolvedProduct = (productName || lead?.interested_product || '').trim() || 'Unassigned';
    const record = {
      id: tempId,
      leadId: String(lead?.id || ''),
      leadName: lead?.name || 'Unknown lead',
      company: lead?.company || '',
      productName: resolvedProduct,
      transcript,
      outputs,
      createdAt: new Date().toISOString(),
      owner: lead?.owner || currentUser?.name || '',
      assigned_to: lead?.assigned_to || currentUser?.id || '',
      analyzedBy: currentUser?.id || '',
    };
    setTranscriptAnalyses((previous) => [record, ...previous]);

    // Persist to Supabase DB via Gateway API
    try {
      const sentiment = outputs?.sentiment || 'neutral';
      const callOutcome = outputs?.call_outcome || outputs?.outcome || null;
      const res = await gatewayApi.ingestCallAndAnalysis({
        raw_text: transcript || 'No raw transcript available',
        lead_id: lead?.id || null,
        subject: `Call with ${lead?.name || 'Lead'}`,
        model_version: outputs?.model_version || 'gemini-2.0-flash',
        sentiment: sentiment,
        call_outcome: callOutcome,
        summary: outputs || {},
        improvements: outputs?.improvements || {},
      });
      if (res?.success && res.data?.data?.id) {
        const persistedId = String(res.data.data.id);
        setTranscriptAnalyses((previous) =>
          previous.map((item) => (item.id === tempId ? { ...item, id: persistedId } : item))
        );
        record.id = persistedId;
        emitTenantMutation('INSERT', 'call_analysis', {
          id: persistedId,
          lead_id: lead?.id || null,
          lead_name: record.leadName,
          product_name: record.productName,
          sentiment,
          call_outcome: callOutcome,
          summary: outputs || {},
          improvements: outputs?.improvements || {},
          analyzed_by: record.analyzedBy,
          analyst_name: currentUserRef.current?.name || 'Sales Representative',
          created_at: record.createdAt,
        });
      }
    } catch (err) {
      console.warn('Could not persist call analysis to DB:', err);
    }

    return record;
  };

  const deleteTranscriptAnalysis = async (analysisId) => {
    // 1. Optimistic removal from React state & localStorage
    setTranscriptAnalyses((previous) =>
      previous.filter((record) => record.id !== analysisId)
    );

    // 2. Persist deletion in Supabase DB via Gateway API
    try {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(analysisId)) {
        const res = await gatewayApi.deleteCallAnalysis(analysisId);
        if (res?.success) {
          emitTenantMutation('DELETE', 'call_analysis', { id: analysisId });
          console.log(`%c[SUPABASE DELETE] 🗑️ Call analysis ${analysisId} deleted from DB`, 'color: #ef4444; font-weight: bold;');
        } else {
          console.warn('Gateway deleteCallAnalysis sync rejected:', res?.error?.message || res?.statusText);
        }
      }
    } catch (err) {
      console.warn('Gateway deleteCallAnalysis sync error:', err);
    }
  };

  const clearTranscriptAnalyses = async (analysesToClear) => {
    const targetRecords = analysesToClear || transcriptAnalyses;
    const targetIds = new Set(targetRecords.map((r) => r.id).filter(Boolean));

    // 1. Optimistic removal from React state & localStorage
    setTranscriptAnalyses((previous) =>
      previous.filter((record) => !targetIds.has(record.id))
    );

    // 2. Persist deletion in Supabase DB for all target IDs
    try {
      const deletePromises = Array.from(targetIds).map(async (id) => {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
          return gatewayApi.deleteCallAnalysis(id).catch((err) => {
            console.warn(`Gateway deleteCallAnalysis failed for ${id}:`, err);
          });
        }
        return Promise.resolve();
      });
      await Promise.all(deletePromises);
      targetIds.forEach((id) => emitTenantMutation('DELETE', 'call_analysis', { id }));
      console.log(`%c[SUPABASE DELETE] 🗑️ All selected call analyses deleted from DB`, 'color: #ef4444; font-weight: bold;');
    } catch (err) {
      console.warn('Gateway clear all analyses sync error:', err);
    }
  };

  const convertLead = async (lead, dealName, dealAmount, createDeal = true, extra = {}) => {
    if (!lead || !lead.id || lead.status === 'Converted') {
      console.warn('Lead is already converted or invalid');
      return;
    }
    if (convertingLeadsRef.current.has(lead.id)) {
      console.warn('Lead conversion already in flight for:', lead.id);
      return;
    }
    convertingLeadsRef.current.add(lead.id);

    // Dynamic converter name based on logged-in user
    const converterName = currentUser?.name || 'Sales Representative';
    const targetCompany = (extra.accountName || lead.company || lead.name || 'Enterprise Account').trim();
    const contactPersonName = (extra.contactName || lead.name || 'Enterprise Contact').trim();
    const contactEmail = (extra.contactEmail || lead.email || '').trim();
    const contactPhone = (lead.phone || '+1 555-010-0000').trim();
    const contactTitle = extra.contactTitle || lead.title || '';
    const website = extra.website || lead.website || '';
    const industryName = lead.industry || 'Logistics & Tech';
    const finalDealName = dealName || `${targetCompany} - Expansion Deal`;
    const finalDealAmount = dealAmount ? Number(dealAmount) : 45000;

    const tempAccId = `temp-acc-${Date.now()}`;
    const tempConId = `temp-con-${Date.now()}`;
    const tempDealId = `temp-deal-${Date.now()}`;

    // 1. Mark lead as converted optimistically so the UI updates immediately
    const prevLeadBeforeConvert = leadsRef.current.find((l) => String(l.id).toLowerCase() === String(lead.id).toLowerCase()) || lead;
    const optimisticConvertedLead = { ...prevLeadBeforeConvert, status: 'Converted' };
    setLeadsSynced((prev) =>
      prev.map((l) => (l.id === lead.id ? optimisticConvertedLead : l))
    );
    analyticsApi.applyLeadChange(prevLeadBeforeConvert, optimisticConvertedLead, 'UPDATE');
    setIsConvertModalOpen(false);

    // 2. Resolve Contact first (check if contact exists by normalized email)
    const normEmail = contactEmail.trim().toLowerCase();
    const existingContact = normEmail
      ? contacts.find((c) => (c.email || '').trim().toLowerCase() === normEmail)
      : null;
    const effectiveConId = existingContact ? existingContact.id : tempConId;

    // 3. Resolve Account (check if account exists by company name)
    const existingAcc = accounts.find((a) => a.name.toLowerCase() === targetCompany.toLowerCase());
    const effectiveAccId = existingAcc ? existingAcc.id : tempAccId;

    if (existingAcc) {
      setAccountsSynced((prev) =>
        prev.map((a) => {
          if (a.id === existingAcc.id) {
            const newArr = (a.arr_amount || 0) + (createDeal ? finalDealAmount : 0);
            return {
              ...a,
              contactsCount: (a.contactsCount || 0) + (existingContact ? 0 : 1),
              dealsCount: (a.dealsCount || 0) + (createDeal ? 1 : 0),
              arr_amount: newArr,
              arr: `$${newArr.toLocaleString()}`,
              website: a.website && a.website !== '—' ? a.website : (website || a.website),
            };
          }
          return a;
        })
      );
    } else {
      const newAcc = {
        id: tempAccId,
        name: targetCompany,
        industry: industryName,
        city: 'New Delhi, India',
        website: website || `${targetCompany.toLowerCase().replace(/[^a-z0-9]/g, '')}.com`,
        status: 'Active',
        contactsCount: 1,
        dealsCount: createDeal ? 1 : 0,
        arr_amount: createDeal ? finalDealAmount : 0,
        arr: `$${(createDeal ? finalDealAmount : 0).toLocaleString()}`,
        healthScore: 92,
      };
      setAccountsSynced((prev) => [newAcc, ...prev]);
    }

    // 4. Optimistically link or add Contact with normalized email deduplication
    if (existingContact) {
      setContactsSynced((prev) =>
        prev.map((c) =>
          c.id === existingContact.id
            ? {
              ...c,
              phone: c.phone && c.phone !== '—' ? c.phone : contactPhone,
              title: c.title && c.title !== 'Decision Maker' ? c.title : contactTitle,
            }
            : c
        )
      );
    } else {
      const nameParts = contactPersonName.split(' ');
      const newContact = {
        id: tempConId,
        name: contactPersonName,
        first_name: nameParts[0],
        last_name: nameParts.slice(1).join(' '),
        account: targetCompany,
        account_id: effectiveAccId,
        email: contactEmail || '—',
        phone: contactPhone || '—',
        title: contactTitle,
        industry: industryName,
        lastContact: 'Just now',
      };
      setContactsSynced((prev) => [newContact, ...prev]);
    }

    // 4. Optimistically add Deal linked to the effective Account and Contact
    if (createDeal) {
      const dealOwner = lead.owner || converterName;
      const nowIso = new Date().toISOString();
      const newDeal = {
        id: tempDealId,
        name: finalDealName,
        company: targetCompany,
        account_id: effectiveAccId,
        contact_id: effectiveConId,
        value: finalDealAmount,
        amount: finalDealAmount,
        stage: 'Qualified',
        owner: dealOwner,
        daysInStage: 0,
        closeDate: nowIso.split('T')[0],
        close_date: nowIso.split('T')[0],
        created_at: nowIso,
        createdAt: nowIso,
        updated_at: nowIso,
        status: 'open',
        priority: 'Medium',
        probability: 50,
      };
      setDealsSynced((prev) => [newDeal, ...prev]);
    }

    try {
      // Dispatch single atomic conversion to Supabase via Gateway
      const res = await gatewayApi.convertLead(lead.id, {
        deal_name: createDeal ? finalDealName : null,
        deal_amount: createDeal ? finalDealAmount : null,
        company_name: targetCompany,
        contact_name: contactPersonName,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        contact_title: contactTitle,
        website: website,
        create_deal: Boolean(createDeal),
      });

      if (res && res.success && res.data) {
        console.log(`%c[SUPABASE CONVERT] ✅ Lead converted successfully:`, 'color: #10b981; font-weight: bold;', res.data);
        const actualData = res.data?.data !== undefined ? res.data.data : res.data;
        const { account_id, contact_id, deal_id, owner } = actualData || {};

        // Reconcile optimistic temp IDs with real Supabase UUIDs
        if (account_id) {
          const realAccId = String(account_id);
          const alreadyHasAcc = accountsRef.current.some((a) => String(a.id).toLowerCase() === realAccId.toLowerCase());
          setAccountsSynced((prev) => {
            if (alreadyHasAcc) return prev.filter((a) => a.id !== tempAccId);
            return prev.map((a) => (a.id === tempAccId ? { ...a, id: realAccId } : a));
          });
          if (!existingAcc && !alreadyHasAcc) {
            setTotalAccountsCount((c) => c + 1);
          }
        }
        if (contact_id && !existingContact) {
          const realConId = String(contact_id);
          const alreadyHasCon = contactsRef.current.some((c) => String(c.id).toLowerCase() === realConId.toLowerCase());
          setContactsSynced((prev) => {
            if (alreadyHasCon) return prev.filter((c) => c.id !== tempConId);
            return prev.map((c) => (c.id === tempConId ? { ...c, id: realConId, account_id: String(account_id || c.account_id) } : c));
          });
          if (!alreadyHasCon) {
            setTotalContactsCount((c) => c + 1);
          }
        }

        const prevLeadState = leadsRef.current.find((l) => String(l.id).toLowerCase() === String(lead.id).toLowerCase()) || optimisticConvertedLead;
        const convertedLead = { ...prevLeadState, status: 'Converted' };
        setLeadsSynced((prev) => prev.map((l) => (l.id === lead.id ? convertedLead : l)));
        analyticsApi.applyLeadChange(prevLeadState, convertedLead, 'UPDATE');
        emitTenantMutation('UPDATE', 'lead', {
          id: lead.id,
          status: 'Converted',
        });
        if (deal_id) {
          const createdDeal = {
            id: String(deal_id),
            name: finalDealName,
            amount: finalDealAmount,
            value: finalDealAmount,
            stage: 'Qualified',
            status: 'open',
            company: targetCompany,
            account_id: String(account_id || ''),
            campaign_id: lead?.campaign_id || null,
            product_id: lead?.product_id || null,
            owner: owner || dealOwner,
            owner_id: lead?.assigned_to || currentUserRef.current?.id || null,
          };
          const alreadyHasDeal = dealsRef.current.some((d) => String(d.id).toLowerCase() === String(deal_id).toLowerCase());
          setDealsSynced((prev) => {
            if (alreadyHasDeal) {
              return prev.filter((d) => d.id !== tempDealId);
            }
            return prev.map((d) => (d.id === tempDealId ? { ...d, ...createdDeal } : d));
          });
          if (!alreadyHasDeal) {
            analyticsApi.applyDealChange(null, createdDeal, 'INSERT');
          }
          emitTenantMutation('INSERT', 'deal', createdDeal);
        }

        leadsPageCacheRef.current.clear();
        return actualData;
      } else {
        console.warn('Gateway convertLead returned non-success:', res?.error);
      }
    } catch (err) {
      console.warn('Gateway convertLead sync skipped:', err);
    } finally {
      convertingLeadsRef.current.delete(lead.id);
    }
  };

  const checkDuplicateDeal = async ({ company, name, account_id, opportunity_reference, product_name }) => {
    try {
      const res = await gatewayApi.checkDuplicateDeal({ company, name, account_id, opportunity_reference, product_name });
      if (res && res.success && res.data) {
        return res.data?.data !== undefined ? res.data.data : res.data;
      }
    } catch (err) {
      console.warn('checkDuplicateDeal skipped:', err);
    }
    // Fallback local check
    if (opportunity_reference && opportunity_reference.trim()) {
      return { is_duplicate_warning: false, is_distinct_opportunity: true };
    }
    const cleanComp = (company || '').toLowerCase().trim();
    if (!cleanComp) return { is_duplicate_warning: false };
    const active = deals.find(
      (d) =>
        ((d.company || d.account || '').toLowerCase().trim() === cleanComp) &&
        !['Won', 'Lost', 'Closed Won', 'Closed Lost'].includes(d.stage) &&
        (d.status === 'open' || !d.status)
    );
    if (active) {
      return {
        is_duplicate_warning: true,
        existing_deal_id: active.id,
        existing_deal_name: active.name,
        existing_stage: active.stage,
        existing_amount: active.amount || active.value,
        existing_owner: active.owner || 'Assigned Rep',
        warning_message: `A similar active Deal '${active.name}' ($${Number(active.amount || active.value || 0).toLocaleString()}, Stage: ${active.stage}) already exists for this account. You may proceed if this is a repeat purchase, renewal, or separate requirement.`,
      };
    }
    return { is_duplicate_warning: false };
  };

  const checkDuplicateLead = async ({ name, email, phone, company, title, interested_product, product_id }) => {
    try {
      const params = {};
      if (name) params.name = name;
      if (email) params.email = email;
      if (phone) params.phone = phone;
      if (company) params.company = company;
      if (title) params.title = title;
      if (interested_product) params.interested_product = interested_product;
      if (product_id) params.product_id = product_id;
      const res = await gatewayApi.checkDuplicateLead(params);
      if (res && res.success && res.data) {
        return res.data?.data !== undefined ? res.data.data : res.data;
      }
    } catch (err) {
      console.warn('checkDuplicateLead skipped:', err);
    }
    // Fallback local check
    const cleanEmail = (email || '').toLowerCase().trim();
    const cleanPhone = (phone || '').trim();
    const cleanName = (name || '').toLowerCase().trim();
    const cleanCompany = (company || '').toLowerCase().trim();
    const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const normNewProd = norm(interested_product);

    const phonesMatch = (p1, p2) => {
      if (!p1 || !p2) return false;
      const d1 = p1.replace(/\D/g, '');
      const d2 = p2.replace(/\D/g, '');
      if (!d1 || !d2) return false;
      if (d1 === d2) return true;
      if (d1.length >= 10 && d2.length >= 10 && d1.slice(-10) === d2.slice(-10)) return true;
      if (d1.length >= 7 && d2.length >= 7 && (d1.endsWith(d2) || d2.endsWith(d1))) return true;
      return false;
    };

    // If name is provided, require contact info (email or phone) + product to match!
    if (cleanName) {
      if ((!cleanEmail && !cleanPhone) || !normNewProd) return { is_duplicate_warning: false };
    }

    const active = leads.find((l) => {
      const matchEmail = cleanEmail && l.email && l.email.toLowerCase().trim() === cleanEmail;
      const matchPhone = cleanPhone && l.phone && phonesMatch(cleanPhone, l.phone);
      const matchContact = matchEmail || matchPhone;
      const matchName = cleanName && l.name && l.name.toLowerCase().trim() === cleanName;
      const matchProd = normNewProd && norm(l.interested_product) === normNewProd;

      if (cleanName) {
        return matchName && matchContact && matchProd && !['Expired', 'Lost', 'Disqualified'].includes(l.status);
      }
      return matchContact && !['Expired', 'Lost', 'Disqualified'].includes(l.status);
    });

    if (active) {
      const activeProdNorm = norm(active.interested_product);
      if (normNewProd && activeProdNorm && normNewProd !== activeProdNorm) {
        return {
          is_duplicate_warning: false,
          is_cross_sell: true,
          notice_message: `Valid Cross-Sell Opportunity: Existing prospect has an active lead for '${active.interested_product}', but this inquiry is for '${interested_product}'. Creating a separate lead is allowed.`,
        };
      }
      return {
        is_duplicate_warning: true,
        existing_lead_id: active.id,
        existing_lead_name: active.name,
        existing_company: active.company,
        existing_status: active.status,
        existing_owner: active.owner || 'Assigned Rep',
        warning_message: `A lead matching '${active.name}' already exists in '${active.status}' status${active.interested_product ? ` for '${active.interested_product}'` : ''} (Owner: ${active.owner || 'Assigned Rep'}). Please confirm if this is a separate inquiry before proceeding.`,
      };
    }
    return { is_duplicate_warning: false };
  };

  const checkDuplicateAccount = async ({ name, phone, industry, location }) => {
    try {
      const params = {};
      if (name) params.name = name;
      if (phone) params.phone = phone;
      if (industry) params.industry = industry;
      if (location) params.location = location;
      const res = await gatewayApi.checkDuplicateAccount(params);
      if (res && res.success && res.data) {
        return res.data?.data !== undefined ? res.data.data : res.data;
      }
    } catch (err) {
      console.warn('checkDuplicateAccount skipped:', err);
    }
    // Fallback local check
    const cleanName = (name || '').toLowerCase().trim();
    const cleanPhone = (phone || '').trim();
    const cleanInd = (industry || '').toLowerCase().trim();
    const cleanLoc = (location || '').toLowerCase().trim();

    const phonesMatch = (p1, p2) => {
      if (!p1 || !p2) return false;
      const d1 = String(p1).replace(/\D/g, '');
      const d2 = String(p2).replace(/\D/g, '');
      if (!d1 || !d2) return false;
      if (d1 === d2) return true;
      if (d1.length >= 10 && d2.length >= 10 && d1.slice(-10) === d2.slice(-10)) return true;
      if (d1.length >= 7 && d2.length >= 7 && (d1.endsWith(d2) || d2.endsWith(d1))) return true;
      return false;
    };

    if (!cleanPhone && (!cleanName || !cleanInd || !cleanLoc)) return { is_duplicate_warning: false };

    const active = (accounts || []).find((a) => {
      if (cleanPhone && a.phone && phonesMatch(cleanPhone, a.phone)) {
        return true;
      }
      if (cleanName && cleanInd && cleanLoc) {
        const aName = (a.name || '').toLowerCase().trim();
        const aInd = (a.industry || '').toLowerCase().trim();
        const aLoc = (a.address || a.city || a.location || 'India').toLowerCase().trim();
        const locMatch = !aLoc || aLoc === cleanLoc || cleanLoc.includes(aLoc) || aLoc.includes(cleanLoc) || (['india', 'in'].includes(cleanLoc) && ['india', 'in', ''].includes(aLoc));
        return aName === cleanName && aInd === cleanInd && locMatch;
      }
      return false;
    });

    if (active) {
      return {
        is_duplicate_warning: true,
        existing_account_id: active.id,
        existing_account_name: active.name,
        existing_phone: active.phone,
        existing_industry: active.industry,
        existing_location: active.address || active.city,
        warning_message: `An account matching '${active.name}' (${active.phone || active.industry}) already exists.`,
      };
    }
    return { is_duplicate_warning: false };
  };

  const checkDuplicateContact = async ({ name, company, email, phone, title }) => {
    try {
      const params = {};
      if (name) params.name = name;
      if (company) params.company = company;
      if (email) params.email = email;
      if (phone) params.phone = phone;
      if (title) params.title = title;
      const res = await gatewayApi.checkDuplicateContact(params);
      if (res && res.success && res.data) {
        return res.data?.data !== undefined ? res.data.data : res.data;
      }
    } catch (err) {
      console.warn('checkDuplicateContact skipped:', err);
    }
    // Fallback local check
    const cleanName = (name || '').toLowerCase().trim();
    const cleanComp = (company || '').toLowerCase().trim();
    const cleanEmail = (email || '').toLowerCase().trim();
    const cleanPhone = (phone || '').trim();
    const cleanTitle = (title || '').toLowerCase().trim();

    const phonesMatch = (p1, p2) => {
      if (!p1 || !p2) return false;
      const d1 = String(p1).replace(/\D/g, '');
      const d2 = String(p2).replace(/\D/g, '');
      if (!d1 || !d2) return false;
      if (d1 === d2) return true;
      if (d1.length >= 10 && d2.length >= 10 && d1.slice(-10) === d2.slice(-10)) return true;
      if (d1.length >= 7 && d2.length >= 7 && (d1.endsWith(d2) || d2.endsWith(d1))) return true;
      return false;
    };

    if (!cleanName || !cleanComp || (!cleanEmail && !cleanPhone)) return { is_duplicate_warning: false };

    const active = (contacts || []).find((c) => {
      const cComp = (c.account || c.company || '').toLowerCase().trim();
      if (cComp !== cleanComp) return false;

      const emailMatch = Boolean(cleanEmail && c.email && c.email.toLowerCase().trim() === cleanEmail);
      const phoneMatch = Boolean(cleanPhone && c.phone && phonesMatch(cleanPhone, c.phone));
      if (!emailMatch && !phoneMatch) return false;

      const cFull = (c.name || `${c.first_name || ''} ${c.last_name || ''}`).toLowerCase().trim();
      const nameMatch = cFull === cleanName || cFull.includes(cleanName) || cleanName.includes(cFull);
      if (!nameMatch) return false;

      if (cleanTitle && c.title) {
        return cleanTitle === c.title.toLowerCase().trim();
      }
      return true;
    });

    if (active) {
      const cName = active.name || `${active.first_name || ''} ${active.last_name || ''}`.trim();
      const channel = active.email || active.phone || '';
      return {
        is_duplicate_warning: true,
        existing_contact_id: active.id,
        existing_contact_name: cName,
        existing_company: active.account || active.company,
        existing_email: active.email,
        existing_phone: active.phone,
        existing_title: active.title,
        warning_message: `A contact matching '${cName}' at '${active.account || active.company}' (${channel}) already exists.`,
      };
    }
    return { is_duplicate_warning: false };
  };

  const cleanupStaleLeads = async (retentionDays = 30) => {
    try {
      const res = await gatewayApi.cleanupStaleLeads(retentionDays);
      if (res && res.success) {
        const deletedIds = new Set((res.data?.deleted_ids || []).map(String));
        if (deletedIds.size > 0) {
          setLeads((prev) => prev.filter((l) => !deletedIds.has(String(l.id))));
        }
        return res.data;
      }
    } catch (err) {
      console.warn('cleanupStaleLeads skipped:', err);
    }
  };

  const sendAgentMessage = async (text) => {
    if (!text.trim() || agentThinking) return;
    const userMsg = { id: `user-${Date.now()}`, sender: "user", text, time: "Just now" };
    setAgentMessages((prev) => [...prev, userMsg]);
    const startTime = Date.now();
    setAgentActiveTask({
      query: text,
      startedAt: startTime,
    });
    setAgentThinking(true);
    try {
      const history = agentMessages
        .slice(-8)
        .filter((message) => message.sender === 'user' || message.sender === 'dakini')
        .map((message) => ({
          role: message.sender === 'user' ? 'user' : 'assistant',
          content: String(message.text || '').slice(0, 2000),
        }));
      const res = await gatewayApi.sendAgentMessage(text, history);
      const elapsedTotalMs = Date.now() - startTime;
      const data = res.data || {};
      const reply = res.success && data.reply
        ? data.reply
        : (res.error?.message || "Dakini could not retrieve CRM data right now. Please try again.");

      const rawToolsUsed = Array.isArray(data.tools_used) ? data.tools_used : [];
      let toolCalls = Array.isArray(data.tool_calls) ? data.tool_calls : [];

      // Fallback synthesis if tools_used exists but tool_calls array wasn't provided
      if (toolCalls.length === 0 && rawToolsUsed.length > 0) {
        toolCalls = rawToolsUsed.map((toolName, idx) => ({
          id: `tool-${idx}-${Date.now()}`,
          name: toolName,
          arguments: {},
          status: 'completed',
          duration_ms: Math.round(elapsedTotalMs / Math.max(1, rawToolsUsed.length)),
          summary: `Executed CRM tool ${toolName}`,
          result_count: null,
        }));
      }

      const steps = Array.isArray(data.steps) && data.steps.length > 0
        ? data.steps
        : [
          {
            id: 'step-plan',
            title: 'Query & security scope validation',
            status: 'completed',
            detail: 'Verified role permissions',
          },
          ...toolCalls.map((tc) => ({
            id: `step-${tc.id || tc.name}`,
            title: `Called tool: ${tc.name}`,
            status: tc.status || 'completed',
            tool: tc.name,
            duration_ms: tc.duration_ms,
            detail: tc.summary || `Completed ${tc.name}`,
            arguments: tc.arguments,
          })),
          {
            id: 'step-synthesis',
            title: 'Response synthesis & grounding',
            status: 'completed',
            detail: 'Formatted CRM analytics with role-scoped boundaries',
          },
        ];

      setAgentMessages((prev) => [...prev, {
        id: `dakini-${Date.now()}`,
        sender: "dakini",
        text: reply,
        time: "Just now",
        error: !res.success,
        toolsUsed: rawToolsUsed,
        toolCalls: toolCalls,
        steps: steps,
        durationMs: elapsedTotalMs,
        dataScope: data.data_scope || 'role_scoped',
      }]);
    } catch (err) {
      setAgentMessages((prev) => [...prev, {
        id: `dakini-error-${Date.now()}`,
        sender: "dakini",
        text: err.message || "Dakini is temporarily unavailable.",
        time: "Just now",
        error: true,
        toolCalls: [],
        steps: [
          {
            id: 'step-error',
            title: 'Agent execution encountered an error',
            status: 'failed',
            detail: err.message || 'Service unavailable',
          }
        ]
      }]);
    } finally {
      setAgentThinking(false);
      setAgentActiveTask(null);
    }
  };

  return (
    <CRMContext.Provider
      value={{
        currentTab,
        setCurrentTab,
        navigateTo,
        sidebarCollapsed,
        setSidebarCollapsed,
        isAgentDockOpen,
        setIsAgentDockOpen,
        quickPreviewLead,
        setQuickPreviewLead,
        selectedLead,
        setSelectedLead,
        isCommandPaletteOpen,
        setIsCommandPaletteOpen,
        isQuickCreateOpen,
        setIsQuickCreateOpen,
        quickCreateType,
        setQuickCreateType,
        showTypeSelector,
        setShowTypeSelector,
        isConvertModalOpen,
        setIsConvertModalOpen,
        leadToConvert,
        setLeadToConvert,
        isNotificationsOpen,
        setIsNotificationsOpen,
        leads,
        setLeads,
        totalLeadsCount,
        overallLeadsCount,
        leadsStatusCounts,
        setLeadsStatusCounts,
        fetchLeadsPage,
        transcriptAnalyses,
        refreshCallAnalyses,
        addTranscriptAnalysis,
        deleteTranscriptAnalysis,
        clearTranscriptAnalyses,
        addLead,
        deleteLeads,
        deleteLead,
        assignLeads,
        convertLead,
        accounts,
        totalAccountsCount,
        fetchAccountsPage,
        addAccount,
        deleteAccount,
        contacts,
        totalContactsCount,
        fetchContactsPage,
        addContact,
        deleteContact,
        deals,
        pipelines,
        pipelineStages,
        refreshPipelines,
        createCustomStage,
        updateCustomStage,
        reorderCustomStages,
        deleteCustomStage,
        addDeal,
        updateDealStage,
        deleteDeal,
        checkDuplicateDeal,
        checkDuplicateLead,
        checkDuplicateAccount,
        checkDuplicateContact,
        cleanupStaleLeads,
        campaigns,
        refreshCampaigns,
        addCampaign,
        deleteCampaign,
        assignCampaignManager,
        tasks,
        addTask,
        toggleTask,
        deleteTask,
        products,
        setProducts,
        fetchProducts,
        addProduct,
        emails,
        fetchEmails,
        unreadEmailCount,
        markEmailAsRead,
        markEmailAsUnread,
        receiveIncomingEmail,
        deleteEmail,
        approvals,
        approveItem,
        agents,
        automations,
        agentMessages,
        agentThinking,
        agentActiveTask,
        clearAgentMessages,
        assistantContext,
        setAssistantContext,
        sendAgentMessage,
        gatewayStatus,
        gatewayApi,
        currentUser,
        setCurrentUser,
        updateUserProfile,
        isAuthenticated,
        isSignInModalOpen,
        setIsSignInModalOpen,
        isLoadingData,
        analyticsVersion,
        analyticsSyncVersion,
        fetchSupabaseData,
        theme,
        setTheme,
        toggleTheme,
        isDarkMode: theme === 'dark',
        login,
        signupOwner,
        logout
      }}
    >
      {children}
    </CRMContext.Provider>
  );
}

export function useCRM() {
  const context = useContext(CRMContext);
  if (!context) {
    throw new Error('useCRM must be used within a CRMProvider');
  }
  return context;
}
