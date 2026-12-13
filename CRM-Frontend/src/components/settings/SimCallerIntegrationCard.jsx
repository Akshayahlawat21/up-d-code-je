import React, { useEffect, useState } from 'react';
import {
  PhoneCall,
  Plus,
  RefreshCw,
  Trash2,
  Pause,
  Play,
  Key,
  Copy,
  Check,
  AlertCircle,
  ShieldCheck,
  Loader2
} from 'lucide-react';
import {
  listSimCallerIntegrations,
  createSimCallerIntegration,
  updateSimCallerIntegration,
  deleteSimCallerIntegration
} from '../../services/integrationsApi';
import ConfirmModal from '../modals/ConfirmModal';

export default function SimCallerIntegrationCard({ currentUser }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [mappings, setMappings] = useState([]);
  const [crmOrgId, setCrmOrgId] = useState('');
  const [webhookPath, setWebhookPath] = useState('/v1/webhooks/sim-caller');
  const [publicWebhookUrl, setPublicWebhookUrl] = useState(null);

  const [extOrgId, setExtOrgId] = useState('');
  const [extOrgName, setExtOrgName] = useState('');
  const [tokenMode, setTokenMode] = useState('shared'); // 'shared' | 'generate' | 'custom'
  const [customToken, setCustomToken] = useState('');
  const [revealedToken, setRevealedToken] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const role = (currentUser?.role || 'salesperson').toLowerCase();
  const canManage = ['owner', 'admin', 'system_admin', 'director', 'manager', 'sales_manager'].includes(role);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await listSimCallerIntegrations();
      setMappings(Array.isArray(res?.mappings) ? res.mappings : []);
      setCrmOrgId(res?.crm_organization_id || '');
      if (res?.webhook_path) setWebhookPath(res.webhook_path);
      setPublicWebhookUrl(res?.public_webhook_url || null);
    } catch (err) {
      setError(err.message || 'Could not load SIM Caller integrations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCopy = async (value, key) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback unavailable
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!canManage) return;
    if (!extOrgId.trim()) {
      setError('SIM Caller Organisation ID is required.');
      return;
    }
    if (tokenMode === 'custom' && customToken.trim().length < 16) {
      setError('Custom webhook token must be at least 16 characters.');
      return;
    }

    try {
      setSaving(true);
      setError(null);
      const payload = {
        external_organisation_id: extOrgId.trim(),
        external_organisation_name: extOrgName.trim() || null,
        generate_token: tokenMode === 'generate',
        auth_token: tokenMode === 'custom' ? customToken.trim() : null,
      };
      const created = await createSimCallerIntegration(payload);
      if (created?.one_time_webhook_token) {
        setRevealedToken({
          externalId: created.external_organisation_id,
          token: created.one_time_webhook_token,
        });
      }
      setExtOrgId('');
      setExtOrgName('');
      setCustomToken('');
      setTokenMode('shared');
      await loadData();
    } catch (err) {
      setError(err.message || 'Could not connect SIM Caller organisation');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePause = async (row) => {
    try {
      setError(null);
      const nextStatus = row.status === 'active' ? 'paused' : 'active';
      await updateSimCallerIntegration(row.id, { status: nextStatus });
      await loadData();
    } catch (err) {
      setError(err.message || 'Could not update integration status');
    }
  };

  const handleRotateToken = async (row) => {
    try {
      setError(null);
      const updated = await updateSimCallerIntegration(row.id, { generate_token: true });
      if (updated?.one_time_webhook_token) {
        setRevealedToken({
          externalId: updated.external_organisation_id,
          token: updated.one_time_webhook_token,
        });
      }
      await loadData();
    } catch (err) {
      setError(err.message || 'Could not rotate dedicated token');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    try {
      setError(null);
      await deleteSimCallerIntegration(deleteTarget.id);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err.message || 'Could not disconnect SIM Caller integration');
    }
  };

  return (
    <div
      style={{
        marginTop: '1.5rem',
        padding: '1.25rem',
        border: '1px solid var(--border-default)',
        borderRadius: 12,
        background: 'var(--bg-card)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: 'var(--primary-light)',
              color: 'var(--primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <PhoneCall size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: '1rem', color: 'var(--text-main)' }}>
              Dakini SIM Caller (Android APK)
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Explicitly link an external SIM Caller Organisation ID to this CRM workspace ({crmOrgId || 'loading...'})
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={loadData}
          disabled={loading}
          style={{ padding: '0.35rem 0.7rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
        >
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div
        style={{
          fontSize: '0.75rem',
          padding: '0.65rem 0.85rem',
          borderRadius: 8,
          background: 'var(--bg-subtle, rgba(148,163,184,0.08))',
          border: '1px solid var(--border-default)',
          marginBottom: '1rem',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.5rem',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <span style={{ color: 'var(--text-muted)' }}>Webhook endpoint path: </span>
          <code style={{ color: 'var(--text-main)', fontWeight: 600 }}>
            {publicWebhookUrl || webhookPath}
          </code>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-muted)' }}>
          <ShieldCheck size={14} />
          <span>SIM Caller remains independent; webhooks never auto-create mappings.</span>
        </div>
      </div>

      {error && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.65rem 0.85rem',
            borderRadius: 8,
            background: 'rgba(239, 68, 68, 0.12)',
            color: '#ef4444',
            fontSize: '0.8rem',
            marginBottom: '1rem',
          }}
        >
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {revealedToken && (
        <div
          style={{
            padding: '0.85rem',
            borderRadius: 8,
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            marginBottom: '1rem',
          }}
        >
          <div style={{ fontWeight: 700, fontSize: '0.8125rem', color: 'var(--text-main)', marginBottom: '0.35rem' }}>
            Dedicated Webhook Token for {revealedToken.externalId} (Shown Once)
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <code style={{ fontSize: '0.78rem', padding: '0.25rem 0.5rem', borderRadius: 6, background: 'var(--bg-card)', color: 'var(--text-main)' }}>
              {revealedToken.token}
            </code>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
              onClick={() => handleCopy(revealedToken.token, 'revealed')}
            >
              {copiedKey === 'revealed' ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedKey === 'revealed' ? 'Copied' : 'Copy Token'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
              onClick={() => setRevealedToken(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Existing mappings */}
      {loading ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8125rem', color: 'var(--text-muted)', padding: '0.5rem 0' }}>
          <Loader2 size={15} />
          <span>Loading SIM Caller mappings...</span>
        </div>
      ) : mappings.length === 0 ? (
        <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
          No external SIM Caller organisation IDs are mapped to this CRM workspace yet.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1.15rem' }}>
          {mappings.map((item) => (
            <div
              key={item.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.75rem',
                padding: '0.85rem',
                borderRadius: 10,
                border: '1px solid var(--border-default)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.875rem', color: 'var(--text-main)' }}>
                    {item.external_organisation_name || 'SIM Caller Organisation'}
                  </span>
                  <span className={`badge ${item.status === 'active' ? 'badge-green' : 'badge-gray'}`}>
                    {item.status}
                  </span>
                  <span className="badge badge-blue">
                    {item.has_dedicated_token ? 'Dedicated Token' : 'Workspace / Global Token'}
                  </span>
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                  External Org ID: <code>{item.external_organisation_id}</code>
                  {item.last_event_at ? ` • Last call event: ${new Date(item.last_event_at).toLocaleString()}` : ' • No call events yet'}
                </div>
              </div>

              {canManage && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                    onClick={() => handleTogglePause(item)}
                  >
                    {item.status === 'active' ? <Pause size={13} /> : <Play size={13} />}
                    <span>{item.status === 'active' ? 'Pause' : 'Activate'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                    onClick={() => handleRotateToken(item)}
                  >
                    <Key size={13} />
                    <span>Rotate Token</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', color: '#ef4444' }}
                    onClick={() => setDeleteTarget(item)}
                    title="Disconnect mapping"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Map new SIM Caller organisation */}
      {canManage ? (
        <form
          onSubmit={handleCreate}
          style={{
            borderTop: '1px solid var(--border-default)',
            paddingTop: '1rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.75rem',
            alignItems: 'end',
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-body)', marginBottom: '0.35rem' }}>
              SIM Caller Organisation ID *
            </label>
            <input
              className="input"
              type="text"
              placeholder="e.g. a1f1a03c-85fe-4e5a-aa8e-c0c1c9e2241f"
              value={extOrgId}
              onChange={(e) => setExtOrgId(e.target.value)}
              required
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-body)', marginBottom: '0.35rem' }}>
              Display Label (Optional)
            </label>
            <input
              className="input"
              type="text"
              placeholder="e.g. Inside Sales Team SIM"
              value={extOrgName}
              onChange={(e) => setExtOrgName(e.target.value)}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-body)', marginBottom: '0.35rem' }}>
              Webhook Credential Binding
            </label>
            <select
              className="input"
              value={tokenMode}
              onChange={(e) => setTokenMode(e.target.value)}
            >
              <option value="shared">Use Workspace / Global Credential</option>
              <option value="generate">Generate Dedicated Org Token</option>
              <option value="custom">Bind Existing Custom Token</option>
            </select>
          </div>
          {tokenMode === 'custom' && (
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-body)', marginBottom: '0.35rem' }}>
                Custom Webhook Token (min 16 chars)
              </label>
              <input
                className="input"
                type="password"
                placeholder="Paste APK Bearer token"
                value={customToken}
                onChange={(e) => setCustomToken(e.target.value)}
              />
            </div>
          )}
          <div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
            >
              <Plus size={15} />
              <span>{saving ? 'Connecting...' : 'Map SIM Caller Org'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          Contact a workspace owner or manager to map an external SIM Caller organisation.
        </div>
      )}

      {deleteTarget && (
        <ConfirmModal
          isOpen={Boolean(deleteTarget)}
          title="Disconnect SIM Caller Organisation"
          message={`Remove mapping for external organisation ${deleteTarget.external_organisation_id}? Incoming SIM Caller webhooks for this ID will stop syncing into this CRM workspace.`}
          confirmText="Disconnect"
          isDanger
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleDeleteConfirm}
        />
      )}
    </div>
  );
}
