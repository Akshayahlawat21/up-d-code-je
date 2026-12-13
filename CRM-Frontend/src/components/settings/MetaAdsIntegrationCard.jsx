import React, { useState, useEffect } from 'react';
import {
  Globe,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Trash2,
  ExternalLink,
  Key,
  ShieldCheck,
  Loader2,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { gatewayApi } from '../../services/api';
import { useCRM } from '../../context/CRMContext';
import ConfirmModal from '../modals/ConfirmModal';

export default function MetaAdsIntegrationCard({ currentUser }) {
  const { fetchSupabaseData } = useCRM();
  const [integrations, setIntegrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState(null);
  const [error, setError] = useState(null);
  const [showManual, setShowManual] = useState(false);
  const [disconnectConfirmPageId, setDisconnectConfirmPageId] = useState(null);

  // Manual token input state
  const [manualPageId, setManualPageId] = useState('');
  const [manualPageName, setManualPageName] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [manualSaving, setManualSaving] = useState(false);

  const role = (currentUser?.role || 'salesperson').toLowerCase();
  const canManage = ['owner', 'admin', 'system_admin', 'director', 'manager', 'sales_manager'].includes(role);

  const fetchIntegrations = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await gatewayApi.getMetaIntegrations();
      const data = res?.data || res;
      if (data && data.integrations) {
        setIntegrations(data.integrations);
      } else {
        setIntegrations([]);
      }
    } catch (err) {
      console.warn('Error fetching Meta integrations:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchIntegrations();
  }, []);

  // 1-Click Facebook OAuth Popup Flow
  const handleConnectOAuth = async () => {
    try {
      setConnecting(true);
      setError(null);
      const urlRes = await gatewayApi.getMetaOAuthUrl();
      const urlData = urlRes?.data || urlRes;
      if (!urlData || !urlData.oauth_url) {
        throw new Error('Could not generate Facebook authorization URL.');
      }

      const width = 600;
      const height = 700;
      const left = window.screen.width / 2 - width / 2;
      const top = window.screen.height / 2 - height / 2;

      const popup = window.open(
        urlData.oauth_url,
        'Facebook Login',
        `toolbar=no, location=no, directories=no, status=no, menubar=no, scrollbars=yes, resizable=yes, copyhistory=no, width=${width}, height=${height}, top=${top}, left=${left}`
      );

      // Listen for OAuth redirect callback from popup
      const checkPopup = setInterval(async () => {
        try {
          if (!popup || popup.closed) {
            clearInterval(checkPopup);
            setConnecting(false);
            return;
          }

          const currentUrl = popup.location.href;
          if (currentUrl && currentUrl.includes('code=')) {
            clearInterval(checkPopup);
            popup.close();

            const urlParams = new URLSearchParams(new URL(currentUrl).search);
            const code = urlParams.get('code');
            if (code) {
              const exchangeRes = await gatewayApi.exchangeMetaOAuthCode(code, urlData.redirect_uri);
              const exData = exchangeRes?.data || exchangeRes;
              if (exData && exData.status === 'connected') {
                await fetchIntegrations();
                if (fetchSupabaseData) await fetchSupabaseData();
              }
            }
            setConnecting(false);
          }
        } catch {
          // Cross-origin restriction until popup redirects back to CRM origin
        }
      }, 500);
    } catch (err) {
      setError(err.message || 'Failed to connect with Facebook.');
      setConnecting(false);
    }
  };

  // Manual Page Connection
  const handleManualConnect = async (e) => {
    e.preventDefault();
    if (!manualPageId.trim() || !manualPageName.trim() || !manualToken.trim()) {
      setError('Please provide Page ID, Page Name, and Page Access Token.');
      return;
    }

    try {
      setManualSaving(true);
      setError(null);
      const res = await gatewayApi.manualConnectMetaPage(
        manualPageId.trim(),
        manualPageName.trim(),
        manualToken.trim()
      );
      const data = res?.data || res;
      if (data && data.status === 'connected') {
        setManualPageId('');
        setManualPageName('');
        setManualToken('');
        setShowManual(false);
        await fetchIntegrations();
        if (fetchSupabaseData) await fetchSupabaseData();
      } else if (res?.error) {
        setError(res.error.message || 'Failed to link Facebook Page.');
      }
    } catch (err) {
      setError(err.message || 'Failed to link Facebook Page.');
    } finally {
      setManualSaving(false);
    }
  };

  // Disconnect Page
  const handleDisconnect = (pageId) => {
    setDisconnectConfirmPageId(pageId);
  };

  const confirmDisconnect = async () => {
    if (!disconnectConfirmPageId) return;
    const pageId = disconnectConfirmPageId;
    setDisconnectConfirmPageId(null);
    try {
      setLoading(true);
      await gatewayApi.disconnectMetaPage(pageId);
      await fetchIntegrations();
    } catch (err) {
      setError(err.message || 'Failed to disconnect page.');
      setLoading(false);
    }
  };

  // On-demand Leads Sync
  const handleSyncLeads = async (pageId) => {
    try {
      setSyncing(true);
      setSyncResult(null);
      setError(null);
      const res = await gatewayApi.syncMetaLeads(pageId);
      const data = res?.data || res;
      setSyncResult({
        count: data.count ?? 0,
        forms: data.forms_scanned ?? 0,
        total: data.total_on_meta ?? 0,
      });
      if (fetchSupabaseData) {
        await fetchSupabaseData();
      }
    } catch (err) {
      setError(err.message || 'Lead sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const isConnected = integrations && integrations.length > 0;

  return (
    <div
      style={{
        border: '1px solid var(--border-default)',
        borderRadius: 12,
        background: 'var(--bg-card)',
        padding: '1.5rem',
        marginBottom: '1.5rem',
        boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.875rem' }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 10,
              background: '#1877F2',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#ffffff',
              fontWeight: 900,
              fontSize: '1.5rem',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              boxShadow: '0 2px 6px rgba(24, 119, 242, 0.3)',
            }}
          >
            f
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <h3 style={{ fontSize: '1.0625rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                Meta Lead Ads (Facebook & Instagram)
              </h3>
              {isConnected ? (
                <span className="badge badge-green" style={{ fontSize: '0.6875rem', padding: '0.15rem 0.5rem' }}>
                  Live Webhook Active
                </span>
              ) : (
                <span className="badge badge-gray" style={{ fontSize: '0.6875rem', padding: '0.15rem 0.5rem' }}>
                  Not Connected
                </span>
              )}
            </div>
            <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', margin: '0.25rem 0 0 0' }}>
              Real-time capture of inbound prospect leads from Facebook & Instagram Instant Forms into CRM.
            </p>
          </div>
        </div>

        {/* Status Indicator */}
        <div style={{ textAlign: 'right' }}>
          {isConnected && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', color: '#10B981', fontSize: '0.75rem', fontWeight: 700 }}>
              <CheckCircle2 size={15} />
              Connected
            </div>
          )}
        </div>
      </div>

      {/* Role Alert for Sales Reps */}
      {!canManage && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.875rem 1rem',
            background: 'rgba(59, 130, 246, 0.08)',
            border: '1px solid rgba(59, 130, 246, 0.2)',
            borderRadius: 8,
            color: 'var(--text-main)',
            fontSize: '0.8125rem',
          }}
        >
          <ShieldCheck size={18} style={{ color: '#3B82F6', flexShrink: 0 }} />
          <span>
            <strong>Workspace Managed:</strong> Connecting or modifying advertising integrations is restricted to Owners and Managers. Leads submitted from active Meta ads will automatically appear in your queue.
          </span>
        </div>
      )}

      {/* Error Notice */}
      {error && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.75rem 1rem',
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.2)',
            borderRadius: 8,
            color: '#EF4444',
            fontSize: '0.8125rem',
            marginBottom: '1rem',
          }}
        >
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Sync Success Notice */}
      {syncResult && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.75rem 1rem',
            background: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.2)',
            borderRadius: 8,
            color: '#10B981',
            fontSize: '0.8125rem',
            marginBottom: '1rem',
          }}
        >
          <CheckCircle2 size={16} />
          <span>
            Sync complete! Ingested <strong>{syncResult.count}</strong> new lead(s) across <strong>{syncResult.forms}</strong> active form(s). Total leads on Meta: {syncResult.total}.
          </span>
        </div>
      )}

      {/* Connected State View */}
      {isConnected && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '1rem' }}>
          {integrations.map((item) => (
            <div
              key={item.id || item.page_id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0.875rem 1rem',
                border: '1px solid var(--border-default)',
                borderRadius: 8,
                background: 'var(--bg-main)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Globe size={16} style={{ color: '#1877F2' }} />
                  <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.875rem' }}>
                    {item.page_name}
                  </span>
                  <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>
                    (Page ID: {item.page_id})
                  </span>
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                  Realtime webhook subscribed • Direct ingestion to workspace
                </div>
              </div>

              {canManage && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <button
                    onClick={() => handleSyncLeads(item.page_id)}
                    disabled={syncing}
                    className="btn btn-secondary"
                    style={{ fontSize: '0.75rem', padding: '0.4rem 0.75rem', display: 'flex', alignItems: 'center', gap: '0.375rem' }}
                    title="Pull missed leads from Meta 90-day archive"
                  >
                    <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
                    {syncing ? 'Syncing...' : 'Sync Missed Leads'}
                  </button>

                  <button
                    onClick={() => handleDisconnect(item.page_id)}
                    disabled={loading}
                    className="btn btn-outline"
                    style={{ fontSize: '0.75rem', padding: '0.4rem 0.625rem', color: '#EF4444', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                    title="Disconnect this page"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Disconnected State / Connect CTA (Owner / Manager Only) */}
      {!isConnected && canManage && (
        <div style={{ marginTop: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            {/* Primary 1-Click Connect Button */}
            <button
              onClick={handleConnectOAuth}
              disabled={connecting}
              className="btn btn-primary"
              style={{
                background: '#1877F2',
                borderColor: '#1877F2',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.55rem 1.125rem',
              }}
            >
              {connecting ? <Loader2 size={16} className="animate-spin" /> : <ExternalLink size={16} />}
              {connecting ? 'Connecting...' : 'Connect with Facebook'}
            </button>

            {/* Direct Setup Toggle */}
            <button
              type="button"
              onClick={() => setShowManual(!showManual)}
              className="btn btn-secondary"
              style={{ fontSize: '0.8125rem', display: 'flex', alignItems: 'center', gap: '0.375rem' }}
            >
              <Key size={14} />
              {showManual ? 'Hide Direct Token Setup' : 'Direct Setup (Page Token)'}
              {showManual ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>

          {/* Manual Connection Form */}
          {showManual && (
            <form
              onSubmit={handleManualConnect}
              style={{
                marginTop: '1rem',
                padding: '1rem',
                border: '1px solid var(--border-default)',
                borderRadius: 8,
                background: 'var(--bg-main)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}
            >
              <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)' }}>
                Direct Page Connection (Instant Setup / Testing)
              </div>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>
                Enter your Facebook Page details and Long-Lived Page Access Token directly.
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
                    Facebook Page ID
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 576519452217111"
                    value={manualPageId}
                    onChange={(e) => setManualPageId(e.target.value)}
                    className="input"
                    style={{ fontSize: '0.8125rem', padding: '0.4rem 0.625rem' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
                    Page Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Acme Official Page"
                    value={manualPageName}
                    onChange={(e) => setManualPageName(e.target.value)}
                    className="input"
                    style={{ fontSize: '0.8125rem', padding: '0.4rem 0.625rem' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
                  Page Access Token (EAAB...)
                </label>
                <input
                  type="password"
                  placeholder="Paste Page Access Token"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  className="input"
                  style={{ fontSize: '0.8125rem', padding: '0.4rem 0.625rem' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.25rem' }}>
                <button
                  type="submit"
                  disabled={manualSaving}
                  className="btn btn-primary"
                  style={{ fontSize: '0.8125rem', padding: '0.4rem 1rem', display: 'flex', alignItems: 'center', gap: '0.375rem' }}
                >
                  {manualSaving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  {manualSaving ? 'Linking Page...' : 'Link Page to Workspace'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* In-UI Confirmation Modal */}
      <ConfirmModal
        isOpen={!!disconnectConfirmPageId}
        title="Disconnect Facebook Page"
        message="Are you sure you want to disconnect this Facebook Page? Leads will no longer auto-sync in real time."
        confirmText="Disconnect Page"
        onConfirm={confirmDisconnect}
        onClose={() => setDisconnectConfirmPageId(null)}
      />
    </div>
  );
}
