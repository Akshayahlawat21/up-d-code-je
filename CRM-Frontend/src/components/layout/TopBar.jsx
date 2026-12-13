import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCRM } from '../../context/CRMContext';
import { useDialer } from '../../context/CallContext';
import {
  Search,
  Sparkles,
  Plus,
  Bell,
  ChevronDown,
  User,
  ShieldCheck,
  LogOut,
  ExternalLink,
  Database,
  Loader2,
  RefreshCw,
  Sun,
  Moon,
  Phone
} from 'lucide-react';

export default function TopBar() {
  const { openDialer, callState } = useDialer();
  const isCallActive = callState !== 'idle' && callState !== 'completed' && callState !== 'failed';
  const {
    isAgentDockOpen,
    setIsAgentDockOpen,
    setIsCommandPaletteOpen,
    setIsQuickCreateOpen,
    setQuickCreateType,
    approvals,
    isNotificationsOpen,
    setIsNotificationsOpen,
    navigateTo,
    gatewayStatus,
    currentUser,
    isAuthenticated,
    isLoadingData,
    fetchSupabaseData,
    logout,
    setIsSignInModalOpen,
    theme,
    toggleTheme
  } = useCRM();

  const navigate = useNavigate();
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isNewMenuOpen, setIsNewMenuOpen] = useState(false);

  return (
    <header className="crm-topbar">
      {/* Search Bar / Command Palette Trigger */}
      <div className="topbar-left">
        <button
          className="topbar-search-trigger"
          onClick={() => setIsCommandPaletteOpen(true)}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <Search size={17} />
            <span>Search records, accounts, or ask Dakini...</span>
          </div>
        </button>
      </div>

      {/* TopBar Actions */}
      <div className="topbar-actions">
        {/* Loading Spinner Icon (only shown while fetching) */}
        {isLoadingData && (
          <div
            id="global-loading-spinner"
            title="Loading data..."
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 32,
              height: 32,
              color: '#635496',
            }}
          >
            <Loader2 size={18} className="animate-spin" />
          </div>
        )}

        {/* + Ask Dakini Sparkle Button */}
        <button
          className="btn btn-sparkle"
          onClick={() => setIsAgentDockOpen(true)}
        >
          <Sparkles size={16} />
          <span>Ask Dakini</span>
        </button>

        {/* Global Phone Dialer Button */}
        <button
          className="btn btn-secondary"
          onClick={() => openDialer()}
          title="Open Outbound Phone Dialer"
          style={{
            position: 'relative',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.45rem',
            background: isCallActive ? 'var(--success-bg)' : undefined,
            color: isCallActive ? 'var(--success)' : undefined,
            borderColor: isCallActive ? 'var(--success)' : undefined,
          }}
        >
          <Phone size={15} />
          <span>Dialer</span>
          {isCallActive && (
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: 'var(--success)',
              }}
              className="animate-ping"
            />
          )}
        </button>

        {/* + New Record Menu */}
        <div style={{ position: 'relative' }}>
          <button
            className="btn btn-secondary"
            onClick={() => setIsNewMenuOpen(!isNewMenuOpen)}
          >
            <Plus size={16} />
            <span>New</span>
            <ChevronDown size={14} />
          </button>

          {isNewMenuOpen && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 6px)',
                right: 0,
                width: 180,
                background: 'var(--bg-card)',
                border: '1px solid var(--border-default)',
                borderRadius: 10,
                boxShadow: 'var(--shadow-lg)',
                padding: '0.4rem',
                zIndex: 100
              }}
              onMouseLeave={() => setIsNewMenuOpen(false)}
            >
              {[
                { type: 'lead', label: 'New Lead' },
                { type: 'deal', label: 'New Deal' },
                { type: 'account', label: 'New Account' },
                { type: 'contact', label: 'New Contact' },
                { type: 'task', label: 'New Task' },
                { type: 'campaign', label: 'New Campaign' }
              ].map((opt) => (
                <button
                  key={opt.type}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '0.5rem 0.75rem',
                    borderRadius: 6,
                    fontSize: '0.8125rem',
                    fontWeight: 600,
                    color: 'var(--text-main)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem'
                  }}
                  className="nav-item"
                  onClick={() => {
                    setQuickCreateType(opt.type);
                    setIsQuickCreateOpen(true);
                    setIsNewMenuOpen(false);
                  }}
                >
                  <Plus size={14} color="var(--primary)" />
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Theme Toggle Button (Light / Dark) */}
        <button
          className="topbar-action-icon"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label="Toggle theme"
          style={{ transition: 'all 0.2s ease' }}
        >
          {theme === 'dark' ? (
            <Sun size={19} color="#f59e0b" />
          ) : (
            <Moon size={19} color="#64748b" />
          )}
        </button>

        {/* Notifications Bell */}
        <div style={{ position: 'relative' }}>
          <button
            className="topbar-action-icon"
            onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
            title="Notifications & Agent Approvals"
          >
            <Bell size={19} />
            {approvals.length > 0 && <span className="topbar-notif-dot" />}
          </button>
        </div>

        {/* User Profile Pill or Sign In Button */}
        {isAuthenticated && currentUser ? (
          <div style={{ position: 'relative' }}>
            <div
              className="topbar-avatar-pill"
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            >
              <div className="avatar-circle">
                {(currentUser.name || 'User')
                  .split(' ')
                  .map((n) => n[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase()}
              </div>
              <div style={{ textAlign: 'left', paddingRight: '0.25rem' }}>
                <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)', lineHeight: 1.2 }}>
                  {currentUser.name || 'User'}
                </div>
                <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>
                  {currentUser.role || 'Sales Representative'}
                </div>
              </div>
              <ChevronDown size={14} color="var(--text-muted)" />
            </div>

            {isUserMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  right: 0,
                  width: 220,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 12,
                  boxShadow: 'var(--shadow-lg)',
                  padding: '0.5rem',
                  zIndex: 100
                }}
                onMouseLeave={() => setIsUserMenuOpen(false)}
              >
                <div style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid var(--border-default)' }}>
                  <div style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    {currentUser.name || 'User'}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {currentUser.email || 'user@dakini.ai'}
                  </div>
                </div>
                <button
                  className="nav-item"
                  style={{ width: '100%', padding: '0.55rem 0.75rem', fontSize: '0.8125rem' }}
                  onClick={() => {
                    navigateTo('settings');
                    setIsUserMenuOpen(false);
                  }}
                >
                  <User size={15} />
                  User Preferences
                </button>
                <button
                  className="nav-item"
                  style={{ width: '100%', padding: '0.55rem 0.75rem', fontSize: '0.8125rem' }}
                  onClick={toggleTheme}
                >
                  {theme === 'dark' ? <Sun size={15} color="#f59e0b" /> : <Moon size={15} />}
                  <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
                </button>
                <button
                  className="nav-item"
                  style={{ width: '100%', padding: '0.55rem 0.75rem', fontSize: '0.8125rem' }}
                  onClick={() => {
                    navigateTo('agents');
                    setIsUserMenuOpen(false);
                  }}
                >
                  <ShieldCheck size={15} />
                  Agent Permissions
                </button>
                <div style={{ borderTop: '1px solid var(--border-default)', margin: '0.35rem 0' }} />
                <button
                  className="nav-item"
                  style={{ width: '100%', padding: '0.55rem 0.75rem', fontSize: '0.8125rem', color: 'var(--danger-text)' }}
                  onClick={() => {
                    logout();
                    setIsUserMenuOpen(false);
                  }}
                >
                  <LogOut size={15} />
                  Sign Out
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            className="btn btn-primary"
            style={{
              padding: '0.45rem 1rem',
              fontSize: '0.8125rem',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              borderRadius: 'var(--radius-full)',
              boxShadow: '0 2px 8px rgba(37, 99, 235, 0.25)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
            onClick={() => setIsSignInModalOpen(true)}
          >
            <User size={15} />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}
