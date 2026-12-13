import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useCRM } from '../context/CRMContext';
import LoadingSymbol from '../components/common/LoadingSymbol';
import ConfirmModal from '../components/modals/ConfirmModal';
import {
  Users,
  Plus,
  Search,
  Sparkles,
  Trash2,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

function getPageNumbers(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, '...', total];
  if (current >= total - 3) return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
  return [1, '...', current - 1, current, current + 1, '...', total];
}

export default function ContactsPage() {
  const {
    contacts = [],
    totalContactsCount = 0,
    fetchContactsPage,
    accounts = [],
    deleteContact,
    setIsQuickCreateOpen,
    setQuickCreateType,
    setIsAgentDockOpen,
    sendAgentMessage,
    isLoadingData,
    currentUser
  } = useCRM();

  const [searchParams, setSearchParams] = useSearchParams();
  const rawPage = parseInt(searchParams.get('page') || '1', 10);
  const activePage = !isNaN(rawPage) && rawPage > 0 ? rawPage : 1;

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [deleteConfirmContact, setDeleteConfirmContact] = useState(null);
  const tableContainerRef = useRef(null);

  const userRole = (currentUser?.role || currentUser?.roles?.[0] || 'owner').toLowerCase();
  const isOwner = userRole.includes('owner') || userRole.includes('admin') || userRole.includes('director');
  const isManager = userRole.includes('manager');
  const canDeleteContacts = isOwner || isManager;

  // Debounce search input by 250ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  // Fetch page on pagination/search change
  useEffect(() => {
    try {
      sessionStorage.setItem('dakini_contacts_page', String(activePage));
    } catch {}
    if (fetchContactsPage) {
      fetchContactsPage(activePage, 50, debouncedSearch);
    }
  }, [activePage, debouncedSearch]);

  const pageSize = 50;
  const totalCount = totalContactsCount || contacts.length;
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

  const getContactName = (c) => {
    if (!c) return 'Contact';
    if (c.name && typeof c.name === 'string') return c.name;
    const full = `${c.first_name || ''} ${c.last_name || ''}`.trim();
    return full || 'Enterprise Contact';
  };

  const getInitials = (c) => {
    const fullName = getContactName(c);
    const parts = fullName.split(' ').filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return (parts[0] ? parts[0].slice(0, 2) : 'CN').toUpperCase();
  };

  const filteredContacts = (contacts || []).filter((c) => {
    if (!c) return false;
    const nameStr = getContactName(c).toLowerCase();
    const accStr = (c.account || c.company || '').toLowerCase();
    const titleStr = (c.title || '').toLowerCase();
    const q = (search || '').toLowerCase();
    return nameStr.includes(q) || accStr.includes(q) || titleStr.includes(q);
  });

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto', paddingBottom: '2rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Contacts
            </h1>
            <span className="badge badge-blue">{totalCount.toLocaleString()} total</span>
          </div>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
            Buyers and decision makers across your accounts
          </p>
        </div>

        <button
          className="btn btn-primary"
          onClick={() => {
            setQuickCreateType('contact');
            setIsQuickCreateOpen(true);
          }}
        >
          <Plus size={16} />
          <span>Add Contact</span>
        </button>
      </div>

      {/* Tabs Bar */}
      <div className="tab-group" style={{ marginBottom: '1rem' }}>
        <button className="tab-btn active">
          All
          <span className="tab-count-pill">{totalCount.toLocaleString()}</span>
        </button>
      </div>

      {/* Search */}
      <div style={{ marginBottom: '1rem', maxWidth: 420 }}>
        <div className="search-bar-wrapper">
          <Search size={16} className="search-icon-inside" />
          <input
            type="text"
            placeholder="Search contacts by name, company, or title..."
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
      {isLoadingData && (contacts || []).length === 0 ? (
        <LoadingSymbol message="" />
      ) : (
        <div className="crm-table-container" ref={tableContainerRef}>
          <table className="crm-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Account</th>
                <th>Title</th>
                <th>Contact Info</th>
                <th style={{ textAlign: 'right' }}>Outreach Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredContacts.map((contact) => {
                const displayName = getContactName(contact);
                const matchedAccount = accounts.find((a) => (contact.account_id && String(a.id) === String(contact.account_id)) || (contact.account && a.name.toLowerCase() === contact.account.toLowerCase()));
                const displayAccount = matchedAccount ? matchedAccount.name : (contact.account || contact.account_name || contact.company || 'Enterprise Account');
                const displayTitle = contact.title || 'Decision Maker';
                const displayIndustry = contact.industry || matchedAccount?.industry || 'Logistics & Tech';
                const displayEmail = contact.email || '—';
                const displayPhone = contact.phone || '—';

                return (
                  <tr key={contact.id || `con-${displayName}`}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #635496 0%, #544680 100%)',
                            color: '#ffffff',
                            fontSize: '0.8125rem',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {getInitials(contact)}
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{displayName}</div>
                          <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{displayIndustry}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span style={{ fontWeight: 600, color: 'var(--primary)' }}>
                        {displayAccount}
                      </span>
                    </td>
                    <td>
                      <span style={{ fontWeight: 500, color: 'var(--text-body)' }}>
                        {displayTitle}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontSize: '0.8125rem' }}>
                        <div style={{ color: 'var(--text-main)', fontWeight: 600 }}>{displayEmail}</div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{displayPhone}</div>
                      </div>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.4rem' }}>
                        <button
                          type="button"
                          title={canDeleteContacts ? "Delete Contact" : "Permission Denied: Only Owners and Managers can delete contacts"}
                          disabled={!canDeleteContacts}
                          onClick={() => {
                            if (!canDeleteContacts) return;
                            setDeleteConfirmContact({ id: contact.id, name: displayName });
                          }}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: canDeleteContacts ? '#94a3b8' : '#cbd5e1',
                            cursor: canDeleteContacts ? 'pointer' : 'not-allowed',
                            padding: 6,
                            borderRadius: 6,
                            display: 'flex',
                            alignItems: 'center',
                            opacity: canDeleteContacts ? 1 : 0.4
                          }}
                          onMouseEnter={(e) => {
                            if (canDeleteContacts) e.currentTarget.style.color = '#ef4444';
                          }}
                          onMouseLeave={(e) => {
                            if (canDeleteContacts) e.currentTarget.style.color = '#94a3b8';
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setIsAgentDockOpen(true);
                            sendAgentMessage(`Draft an executive outreach pitch for ${displayName} (${displayTitle} at ${displayAccount})`);
                          }}
                        >
                          <Sparkles size={13} />
                          <span>Draft outreach</span>
                        </button>
                      </div>
                    </td>
                  </tr>

                );
              })}
            </tbody>
          </table>

          {filteredContacts.length === 0 && !isLoadingData && (
            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
              <Users size={36} color="var(--text-subtle)" style={{ margin: '0 auto 0.75rem' }} />
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-body)' }}>No contacts found</div>
              <div style={{ fontSize: '0.8125rem', marginTop: 4 }}>Try clearing search or create a new contact</div>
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
              <strong style={{ color: 'var(--text-main)' }}>{totalCount.toLocaleString()}</strong> contacts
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

      {/* In-UI Confirmation Modal */}
      <ConfirmModal
        isOpen={!!deleteConfirmContact}
        title="Delete Contact"
        message={`Are you sure you want to delete contact "${deleteConfirmContact?.name}"?`}
        confirmText="Delete Contact"
        onConfirm={() => {
          if (deleteConfirmContact) {
            deleteContact(deleteConfirmContact.id);
            setDeleteConfirmContact(null);
          }
        }}
        onClose={() => setDeleteConfirmContact(null)}
      />
    </div>
  );
}
