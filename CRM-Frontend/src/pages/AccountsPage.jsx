import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useCRM } from '../context/CRMContext';
import { gatewayApi } from '../services/api';
import LoadingSymbol from '../components/common/LoadingSymbol';
import ConfirmModal from '../components/modals/ConfirmModal';
import {
  Building2,
  Plus,
  Search,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Globe,
  Trash2,
  Users,
  Briefcase,
  Mail,
  Phone,
  DollarSign
} from 'lucide-react';

function getPageNumbers(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, '...', total];
  if (current >= total - 3) return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
  return [1, '...', current - 1, current, current + 1, '...', total];
}

export default function AccountsPage() {
  const {
    accounts = [],
    totalAccountsCount = 0,
    fetchAccountsPage,
    contacts = [],
    deals = [],
    deleteAccount,
    navigateTo,
    setIsQuickCreateOpen,
    setQuickCreateType,
    isLoadingData,
    currentUser,
    isAgentDockOpen,
    setIsAgentDockOpen
  } = useCRM();

  const [searchParams, setSearchParams] = useSearchParams();
  const rawPage = parseInt(searchParams.get('page') || '1', 10);
  const activePage = !isNaN(rawPage) && rawPage > 0 ? rawPage : 1;
  const activeTab = searchParams.get('status') || 'All';

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [accountSpecificContacts, setAccountSpecificContacts] = useState([]);
  const [isLoadingAccountContacts, setIsLoadingAccountContacts] = useState(false);
  const [deleteConfirmAccount, setDeleteConfirmAccount] = useState(null);
  const tableContainerRef = useRef(null);

  // Load specific contacts on-demand when an account drawer is opened
  useEffect(() => {
    if (!selectedAccount?.id) {
      setAccountSpecificContacts([]);
      return;
    }
    let isCancelled = false;
    setIsLoadingAccountContacts(true);
    gatewayApi.getContacts({ account_id: selectedAccount.id })
      .then((res) => {
        if (!isCancelled && res?.success && Array.isArray(res.data?.data)) {
          const mapped = res.data.data.map((c) => ({
            ...c,
            name: c.name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Enterprise Contact',
            title: c.title || 'Decision Maker',
            email: c.email || '—',
            phone: c.phone || '—',
          }));
          setAccountSpecificContacts(mapped);
        }
      })
      .catch((err) => console.warn('Error fetching account contacts:', err))
      .finally(() => {
        if (!isCancelled) setIsLoadingAccountContacts(false);
      });

    return () => { isCancelled = true; };
  }, [selectedAccount?.id]);

  const getAccountContacts = (acc) => {
    if (!acc) return [];
    return (contacts || []).filter(
      (c) =>
        (acc.id && c.account_id && String(c.account_id) === String(acc.id)) ||
        (c.account && acc.name && c.account.toLowerCase().trim() === acc.name.toLowerCase().trim())
    );
  };

  const getAccountDeals = (acc) => {
    if (!acc) return [];
    return (deals || []).filter(
      (d) =>
        (acc.id && d.account_id && String(d.account_id) === String(acc.id)) ||
        (d.company && acc.name && d.company.toLowerCase().trim() === acc.name.toLowerCase().trim())
    );
  };

  const userRole = (currentUser?.role || currentUser?.roles?.[0] || 'owner').toLowerCase();
  const isOwner = userRole.includes('owner') || userRole.includes('admin') || userRole.includes('director');

  // Debounce search input by 250ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  // Fetch page on pagination/tab/search change
  useEffect(() => {
    try {
      sessionStorage.setItem('dakini_accounts_page', String(activePage));
    } catch {}
    if (fetchAccountsPage) {
      fetchAccountsPage(activePage, 50, activeTab, debouncedSearch);
    }
  }, [activePage, activeTab, debouncedSearch]);

  const pageSize = 50;
  const totalCount = totalAccountsCount || accounts.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startIdx = totalCount === 0 ? 0 : (activePage - 1) * pageSize + 1;
  const endIdx = Math.min(activePage * pageSize, totalCount);

  const handlePageChange = (newPage) => {
    if (newPage < 1 || newPage > totalPages || newPage === activePage) return;
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('page', String(newPage));
    setSearchParams(nextParams);
  };

  const handleTabChange = (tab) => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('page', '1');
    if (tab === 'All') {
      nextParams.delete('status');
    } else {
      nextParams.set('status', tab);
    }
    setSearchParams(nextParams);
  };

  const filteredAccounts = (accounts || []).filter((acc) => {
    if (!acc) return false;
    const nameStr = (acc.name || '').toLowerCase();
    const indStr = (acc.industry || '').toLowerCase();
    const q = (search || '').toLowerCase();
    const matchSearch = nameStr.includes(q) || indStr.includes(q);

    const statusLower = (acc.status || '').toLowerCase();
    if (activeTab === 'Active') return matchSearch && statusLower === 'active';
    if (activeTab === 'Prospect') return matchSearch && statusLower === 'prospect';
    return matchSearch;
  });

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto', paddingBottom: '2rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Accounts & Companies
            </h1>
            <span className="badge badge-blue">{totalCount.toLocaleString()} total</span>
          </div>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
            Enterprise company profiles, contract ARR, and stakeholder hierarchies
          </p>
        </div>

        <button
          className="btn btn-primary"
          onClick={() => {
            setQuickCreateType('account');
            setIsQuickCreateOpen(true);
          }}
        >
          <Plus size={16} />
          <span>Add Account</span>
        </button>
      </div>

      {/* Tabs Bar */}
      <div className="tab-group" style={{ marginBottom: '1rem' }}>
        {['All', 'Active', 'Prospect'].map((tab) => {
          return (
            <button
              key={tab}
              className={`tab-btn ${activeTab === tab ? 'active' : ''}`}
              onClick={() => handleTabChange(tab)}
            >
              {tab}
            </button>
          );
        })}
      </div>

      {/* Search Bar */}
      <div style={{ marginBottom: '1rem', maxWidth: 420 }}>
        <div className="search-bar-wrapper">
          <Search size={16} className="search-icon-inside" />
          <input
            type="text"
            placeholder="Search accounts by name or industry..."
            className="search-input"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              const nextParams = new URLSearchParams(searchParams);
              nextParams.set('page', '1');
              setSearchParams(nextParams);
            }}
          />
        </div>
      </div>

      {/* Loading state indicator */}
      {isLoadingData && (accounts || []).length === 0 ? (
        <LoadingSymbol message="" />
      ) : (
        <div className="crm-table-container" ref={tableContainerRef}>
          <table className="crm-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Industry</th>
                <th>Website</th>
                <th>Status</th>
                <th>Contacts</th>
                <th>Deals</th>
                <th>Annual ARR</th>
                <th style={{ width: 40 }}></th>
              </tr>
            </thead>
            <tbody>
              {filteredAccounts.map((acc) => {
                const displayName = acc.name || 'Enterprise Account';
                const displayIndustry = acc.industry || 'Logistics & Tech';
                const displayLocation = acc.city || acc.address || 'Global';
                const displayWebsite = acc.website && acc.website !== '—' ? acc.website : null;
                const statusText = (acc.status || 'Active').toLowerCase();
                const isStatusActive = statusText === 'active';

                const accContacts = getAccountContacts(acc);
                const accDeals = getAccountDeals(acc);
                const contactsCount = (acc.contacts_count !== undefined && acc.contacts_count !== null)
                  ? Number(acc.contacts_count)
                  : (acc.contactsCount !== undefined ? Number(acc.contactsCount) : accContacts.length);
                const dealsCount = (acc.deals_count !== undefined && acc.deals_count !== null)
                  ? Number(acc.deals_count)
                  : (acc.dealsCount !== undefined ? Number(acc.dealsCount) : accDeals.length);
                const dealsArrSum = (acc.arr_amount !== undefined && acc.arr_amount !== null)
                  ? Number(acc.arr_amount)
                  : (acc.arrAmount !== undefined ? Number(acc.arrAmount) : accDeals.reduce((sum, d) => sum + Number(d.value || d.amount || 0), 0));
                const arrFormatted = `$${dealsArrSum.toLocaleString()}`;

                return (
                  <tr
                    key={acc.id || `acc-${displayName}`}
                    onClick={() => { setSelectedAccount(acc); if (window.innerWidth < 1280) setIsAgentDockOpen(false); }}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 8,
                            background: 'var(--primary-light)',
                            color: 'var(--primary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                          }}
                        >
                          <Building2 size={18} />
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{displayName}</div>
                          <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{displayLocation}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span style={{ color: 'var(--text-body)', fontWeight: 500 }}>{displayIndustry}</span>
                    </td>
                    <td>
                      {displayWebsite ? (
                        <a
                          href={displayWebsite.startsWith('http') ? displayWebsite : `https://${displayWebsite}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: 'var(--primary)', fontSize: '0.8125rem', display: 'flex', alignItems: 'center', gap: 4 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Globe size={13} />
                          <span>{displayWebsite}</span>
                          <ExternalLink size={12} />
                        </a>
                      ) : (
                        <span style={{ color: 'var(--text-subtle)' }}>—</span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${isStatusActive ? 'badge-green' : 'badge-amber'}`}>
                        <span className="badge-dot" />
                        {isStatusActive ? 'Active' : 'Prospect'}
                      </span>
                    </td>
                    <td>
                      <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{contactsCount}</span>
                    </td>
                    <td>
                      <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{dealsCount}</span>
                    </td>
                    <td>
                      <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{arrFormatted}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.4rem' }}>
                        <button
                          type="button"
                          title={isOwner ? "Delete Account" : "Permission Denied: Only Organization Owners can delete accounts"}
                          disabled={!isOwner}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isOwner) return;
                            setDeleteConfirmAccount({ id: acc.id, name: displayName });
                          }}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: isOwner ? 'var(--text-subtle)' : 'var(--border-strong)',
                            cursor: isOwner ? 'pointer' : 'not-allowed',
                            padding: 4,
                            borderRadius: 4,
                            display: 'flex',
                            alignItems: 'center',
                            opacity: isOwner ? 1 : 0.4
                          }}
                          onMouseEnter={(e) => {
                            if (isOwner) e.currentTarget.style.color = 'var(--danger-text)';
                          }}
                          onMouseLeave={(e) => {
                            if (isOwner) e.currentTarget.style.color = 'var(--text-subtle)';
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                        <ChevronRight size={16} color="var(--text-subtle)" />
                      </div>
                    </td>
                  </tr>

                );
              })}
            </tbody>
          </table>

          {filteredAccounts.length === 0 && !isLoadingData && (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
              <Building2 size={36} color="var(--text-subtle)" style={{ margin: '0 auto 0.75rem' }} />
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-body)' }}>No accounts found</div>
              <div style={{ fontSize: '0.8125rem', marginTop: 4 }}>Try clearing search or launch a new account</div>
            </div>
          )}
        </div>
      )}

      {/* Pagination Dock */}
      {totalCount > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '1rem',
            marginTop: '0.85rem',
            padding: '0.85rem 1.25rem',
            background: 'var(--bg-card)',
            borderRadius: 10,
            border: '1px solid var(--border-default)',
            boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
            <span>
              Showing <strong style={{ color: 'var(--text-main)' }}>{startIdx}</strong> to{' '}
              <strong style={{ color: 'var(--text-main)' }}>{endIdx}</strong> of{' '}
              <strong style={{ color: 'var(--text-main)' }}>{totalCount.toLocaleString()}</strong> accounts
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => handlePageChange(activePage - 1)}
              disabled={activePage <= 1}
              style={{
                padding: '0.35rem 0.65rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.25rem',
                opacity: activePage <= 1 ? 0.4 : 1,
                cursor: activePage <= 1 ? 'not-allowed' : 'pointer',
              }}
            >
              <ChevronLeft size={14} />
              <span>Prev</span>
            </button>

            {getPageNumbers(activePage, totalPages).map((p, idx) =>
              p === '...' ? (
                <span key={`ellipsis-${idx}`} style={{ padding: '0 0.35rem', color: 'var(--text-subtle)' }}>
                  …
                </span>
              ) : (
                <button
                  key={`page-${p}`}
                  onClick={() => handlePageChange(p)}
                  style={{
                    minWidth: 32,
                    height: 32,
                    padding: '0 0.5rem',
                    borderRadius: 6,
                    fontSize: '0.8125rem',
                    fontWeight: activePage === p ? 700 : 500,
                    border: '1px solid',
                    borderColor: activePage === p ? '#635496' : 'var(--border-default)',
                    background: activePage === p ? '#635496' : 'var(--bg-card)',
                    color: activePage === p ? '#ffffff' : 'var(--text-body)',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {p}
                </button>
              )
            )}

            <button
              className="btn btn-secondary btn-sm"
              onClick={() => handlePageChange(activePage + 1)}
              disabled={activePage >= totalPages}
              style={{
                padding: '0.35rem 0.65rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.25rem',
                opacity: activePage >= totalPages ? 0.4 : 1,
                cursor: activePage >= totalPages ? 'not-allowed' : 'pointer',
              }}
            >
              <span>Next</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Account Details Drawer */}
      {selectedAccount && (
        <div
          style={{
            position: 'fixed',
            top: 64,
            right: isAgentDockOpen ? 'min(100vw, clamp(440px, 44vw, 540px))' : 0,
            bottom: 0,
            width: 440,
            maxWidth: 'calc(100vw - 380px)',
            background: 'var(--bg-card)',
            borderLeft: '1px solid var(--border-default)',
            boxShadow: '-4px 0 25px rgba(0,0,0,0.1)',
            zIndex: 45,
            display: 'flex',
            flexDirection: 'column',
            transition: 'right 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
            animation: 'slideLeft 0.2s ease',
          }}
        >
          <div style={{ padding: '1.25rem', borderBottom: '1px solid var(--border-default)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <div style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--primary)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Building2 size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)' }}>
                  {selectedAccount.name || 'Account Details'}
                </h3>
                <span className="badge badge-green">
                  {(selectedAccount.status || 'Active').toUpperCase()}
                </span>
              </div>
            </div>
            <button
              onClick={() => setSelectedAccount(null)}
              style={{ color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem' }}
            >
              ✕
            </button>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {/* Account Health Metric */}
            <div className="crm-card" style={{ background: 'var(--surface-soft)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontSize: '0.8125rem', fontWeight: 600 }}>
                <span>Account Health Score</span>
                <strong style={{ color: 'var(--primary)' }}>{selectedAccount.healthScore || 92}%</strong>
              </div>
              <div style={{ height: 8, background: 'var(--border-default)', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: `${selectedAccount.healthScore || 92}%`, height: '100%', background: 'linear-gradient(90deg, #38bdf8 0%, #635496 100%)', borderRadius: 4 }} />
              </div>
            </div>

            {/* Quick Stats Grid */}
            {(() => {
              const localContacts = getAccountContacts(selectedAccount);
              const drawerContacts = accountSpecificContacts.length > 0 ? accountSpecificContacts : localContacts;
              const drawerDeals = getAccountDeals(selectedAccount);
              const drawerArrSum = (selectedAccount.arr_amount !== undefined && selectedAccount.arr_amount !== null)
                ? Number(selectedAccount.arr_amount)
                : (selectedAccount.arrAmount !== undefined ? Number(selectedAccount.arrAmount) : drawerDeals.reduce((sum, d) => sum + Number(d.value || d.amount || 0), 0));
              const drawerArrFormatted = `$${drawerArrSum.toLocaleString()}`;
              const drawerContactsCount = (selectedAccount.contacts_count !== undefined && selectedAccount.contacts_count !== null)
                ? Number(selectedAccount.contacts_count)
                : (selectedAccount.contactsCount !== undefined ? Number(selectedAccount.contactsCount) : drawerContacts.length);

              return (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                    <div className="crm-card" style={{ padding: '0.85rem' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Contract ARR</span>
                      <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)' }}>{drawerArrFormatted}</div>
                    </div>
                    <div className="crm-card" style={{ padding: '0.85rem' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Key Contacts</span>
                      <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)' }}>{drawerContactsCount} {drawerContactsCount === 1 ? 'Contact' : 'Contacts'}</div>
                    </div>
                  </div>

                  {/* Account Info */}
                  <div className="crm-card">
                    <h4 style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.75rem' }}>
                      Company Metadata
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.8125rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Industry</span>
                        <span style={{ fontWeight: 600 }}>{selectedAccount.industry || 'Logistics & Tech'}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Location</span>
                        <span style={{ fontWeight: 600 }}>{selectedAccount.city || selectedAccount.address || 'Global'}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Website</span>
                        <span style={{ fontWeight: 600, color: 'var(--primary)' }}>{selectedAccount.website || '—'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Associated Contacts */}
                  <div className="crm-card">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <Users size={16} color="var(--primary)" />
                        <h4 style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                          Associated Contacts
                        </h4>
                      </div>
                      <span className="badge badge-blue">{drawerContactsCount}</span>
                    </div>
                    {isLoadingAccountContacts ? (
                      <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', padding: '0.75rem 0', textAlign: 'center' }}>
                        Loading account contacts…
                      </div>
                    ) : drawerContacts.length === 0 ? (
                      <div style={{ fontSize: '0.8125rem', color: 'var(--text-subtle)', fontStyle: 'italic', padding: '0.5rem 0' }}>
                        No contacts linked to this account yet.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                        {drawerContacts.map((c) => (
                          <div
                            key={c.id}
                            style={{
                              padding: '0.6rem 0.75rem',
                              background: 'var(--surface-soft)',
                              borderRadius: 8,
                              border: '1px solid var(--border-default)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.2rem',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.85rem' }}>{c.name}</span>
                              <span style={{ fontSize: '0.75rem', color: 'var(--primary)', fontWeight: 600, background: 'var(--primary-light)', padding: '0.1rem 0.45rem', borderRadius: 4 }}>
                                {c.title || 'Decision Maker'}
                              </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                              {c.email && c.email !== '—' && (
                                <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                  <Mail size={12} /> {c.email}
                                </span>
                              )}
                              {c.phone && c.phone !== '—' && (
                                <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                  <Phone size={12} /> {c.phone}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Related Deals */}
                  <div className="crm-card">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <Briefcase size={16} color="var(--success-text)" />
                        <h4 style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                          Related Deals & Pipeline
                        </h4>
                      </div>
                      <span className="badge badge-green">{drawerDeals.length}</span>
                    </div>
                    {drawerDeals.length === 0 ? (
                      <div style={{ fontSize: '0.8125rem', color: 'var(--text-subtle)', fontStyle: 'italic', padding: '0.5rem 0' }}>
                        No active deals linked to this account yet.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                        {drawerDeals.map((d) => (
                          <div
                            key={d.id}
                            style={{
                              padding: '0.6rem 0.75rem',
                              background: 'var(--surface-soft)',
                              borderRadius: 8,
                              border: '1px solid var(--border-default)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.85rem' }}>{d.name}</div>
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                                Stage: <strong style={{ color: 'var(--text-main)' }}>{d.stage || 'Qualified'}</strong>
                              </div>
                            </div>
                            <div style={{ textAlign: 'right' }}>
                              <div style={{ fontWeight: 800, color: 'var(--success-text)', fontSize: '0.9rem' }}>
                                ${Number(d.value || d.amount || 0).toLocaleString()}
                              </div>
                              {d.owner && (
                                <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{d.owner}</div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>

          <div style={{ padding: '1rem 1.25rem', borderTop: '1px solid var(--border-default)', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            <button
              className="btn btn-outline"
              style={{ color: 'var(--danger-text)', borderColor: 'var(--danger-border)' }}
              onClick={() => {
                if (!selectedAccount) return;
                setDeleteConfirmAccount({ id: selectedAccount.id, name: selectedAccount.name });
              }}
              title="Delete Account"
            >
              <Trash2 size={15} />
              <span>Delete</span>
            </button>
            <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => navigateTo('deals')}>
              View Deals
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setQuickCreateType('deal');
                setIsQuickCreateOpen(true);
              }}
            >
              + Create Deal
            </button>
          </div>

        </div>
      )}

      {/* In-UI Confirmation Modal */}
      <ConfirmModal
        isOpen={!!deleteConfirmAccount}
        title="Delete Account"
        message={`Are you sure you want to delete account "${deleteConfirmAccount?.name}"?`}
        confirmText="Delete Account"
        onConfirm={() => {
          if (deleteConfirmAccount) {
            deleteAccount(deleteConfirmAccount.id);
            if (selectedAccount?.id === deleteConfirmAccount.id) setSelectedAccount(null);
            setDeleteConfirmAccount(null);
          }
        }}
        onClose={() => setDeleteConfirmAccount(null)}
      />
    </div>
  );
}
