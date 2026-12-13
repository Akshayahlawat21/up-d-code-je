import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Info,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { listDakiniCallMonitoring, retryDakiniCall } from '../services/dakiniCallingApi';

const PAGE_SIZE = 50;

const STATUS_META = {
  completed: { label: 'Completed', tone: 'success', icon: CheckCircle2 },
  callback_received: { label: 'Callback received', tone: 'info', icon: Activity },
  scheduled: { label: 'Provider scheduled', tone: 'info', icon: Clock3 },
  awaiting_confirmation: { label: 'Awaiting provider confirmation', tone: 'warning', icon: Clock3 },
  dispatch_failed: { label: 'Dispatch failed', tone: 'danger', icon: XCircle },
  failed: { label: 'Failed', tone: 'danger', icon: XCircle },
  rescheduled: { label: 'Rescheduled', tone: 'warning', icon: Clock3 },
  retrying: { label: 'Retrying', tone: 'warning', icon: RefreshCw },
  retried: { label: 'New attempt created', tone: 'success', icon: RotateCcw },
  retry_failed: { label: 'Retry request failed', tone: 'danger', icon: XCircle },
  no_answer: { label: 'No answer / Busy', tone: 'warning', icon: PhoneCall },
  initiated: { label: 'Initiated', tone: 'info', icon: Activity },
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatDuration(seconds) {
  const total = Number(seconds || 0);
  if (!Number.isFinite(total) || total <= 0) return '—';
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

function StatusBadge({ status }) {
  const meta = STATUS_META[status] || { label: String(status || 'Unknown').replaceAll('_', ' '), tone: 'neutral', icon: Info };
  const Icon = meta.icon;
  const colors = {
    success: { background: 'var(--success-bg, rgba(22,163,74,.12))', color: 'var(--success, #15803d)' },
    info: { background: 'var(--primary-light, rgba(79,70,229,.12))', color: 'var(--primary, #4f46e5)' },
    warning: { background: 'var(--warning-bg, rgba(217,119,6,.12))', color: 'var(--warning, #b45309)' },
    danger: { background: 'var(--danger-bg, rgba(220,38,38,.12))', color: 'var(--danger, #dc2626)' },
    neutral: { background: 'var(--surface-muted, rgba(100,116,139,.12))', color: 'var(--text-muted, #64748b)' },
  };
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', padding: '5px 9px', borderRadius: 999, fontSize: 11, fontWeight: 800, textTransform: 'capitalize', whiteSpace: 'nowrap', ...colors[meta.tone] }}>
      <Icon size={13} /> {meta.label}
    </span>
  );
}

function MetricCard({ label, value, icon: Icon, tone = 'default', hint }) {
  const color = tone === 'danger' ? 'var(--danger, #dc2626)' : tone === 'success' ? 'var(--success, #15803d)' : tone === 'warning' ? 'var(--warning, #b45309)' : 'var(--primary, #4f46e5)';
  return (
    <div className="crm-card" style={{ padding: '1rem 1.15rem', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</span>
        <span style={{ width: 32, height: 32, borderRadius: 9, display: 'grid', placeItems: 'center', color, background: 'var(--surface-secondary, rgba(100,116,139,.1))' }}><Icon size={17} /></span>
      </div>
      <div style={{ fontSize: 26, fontWeight: 850, color: 'var(--text-main)', marginTop: 8, lineHeight: 1.1 }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>{hint}</div>}
    </div>
  );
}

export default function CallMonitoringPage() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [expandedId, setExpandedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [retryingId, setRetryingId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastRefreshed, setLastRefreshed] = useState(null);

  const loadCalls = useCallback(async ({ nextOffset = 0, nextSearch = search, silent = false } = {}) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const result = await listDakiniCallMonitoring({ limit: PAGE_SIZE, offset: nextOffset, search: nextSearch });
      setItems(Array.isArray(result?.items) ? result.items : []);
      setTotal(Number(result?.total || 0));
      setOffset(nextOffset);
      setLastRefreshed(new Date());
    } catch (err) {
      setError(err?.message || 'Could not load Dakini call monitoring records.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search]);

  useEffect(() => {
    loadCalls({ nextOffset: 0, nextSearch: '' });
  }, []); // Initial read only. No background polling or provider calls.

  const metrics = useMemo(() => ({
    total: total,
    failed: items.filter((item) => ['dispatch_failed', 'failed'].includes(item.monitor_status)).length,
    scheduled: items.filter((item) => ['scheduled', 'awaiting_confirmation'].includes(item.monitor_status)).length,
    callback: items.filter((item) => item.callback_received).length,
    completed: items.filter((item) => item.monitor_status === 'completed').length,
  }), [items, total]);

  const visibleItems = useMemo(() => items.filter((item) => {
    if (filter === 'needs_action') return ['dispatch_failed', 'failed', 'rescheduled'].includes(item.monitor_status);
    if (filter === 'scheduled') return ['scheduled', 'awaiting_confirmation'].includes(item.monitor_status);
    if (filter === 'completed') return item.monitor_status === 'completed';
    return true;
  }), [items, filter]);

  const submitSearch = (event) => {
    event.preventDefault();
    setSearch(searchInput.trim());
    loadCalls({ nextOffset: 0, nextSearch: searchInput.trim() });
  };

  const handleRefresh = () => {
    setNotice('');
    loadCalls({ nextOffset: offset, nextSearch: search, silent: true });
  };

  const handleRetry = async (call) => {
    const confirmed = window.confirm(
      `Create a new call attempt for ${call.lead_name || call.phone_number}? The previous failed attempt will remain in history.`,
    );
    if (!confirmed) return;
    setRetryingId(call.crm_call_id);
    setError('');
    setNotice('');
    try {
      const result = await retryDakiniCall(call.crm_call_id);
      setNotice(`A new call attempt was created. CRM call ID: ${result?.crm_call_id || 'created'}. Provider confirmation is still pending.`);
      await loadCalls({ nextOffset: 0, nextSearch: search, silent: true });
    } catch (err) {
      setError(err?.message || 'Retry could not be started.');
    } finally {
      setRetryingId(null);
    }
  };

  const start = total ? offset + 1 : 0;
  const end = Math.min(offset + PAGE_SIZE, total);

  return (
    <div className="crm-page-container" style={{ maxWidth: 1500, margin: '0 auto' }}>
      <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 42, height: 42, borderRadius: 12, background: 'var(--primary-light)', color: 'var(--primary)', display: 'grid', placeItems: 'center' }}><Activity size={21} /></div>
          <div>
            <h1 className="page-title" style={{ margin: 0 }}>Call Monitoring</h1>
            <p className="page-subtitle" style={{ margin: '3px 0 0' }}>Monitor Dakini call attempts, provider scheduling, callbacks and safe retries</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{lastRefreshed ? `Last refreshed ${lastRefreshed.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Not refreshed yet'}</div>
          <button className="btn btn-secondary" type="button" onClick={handleRefresh} disabled={loading || refreshing} style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, margin: '1.1rem 0' }}>
        <MetricCard label="Total records" value={total} icon={PhoneCall} hint="Tenant / role-visible records" />
        <MetricCard label="Failed dispatch" value={metrics.failed} icon={XCircle} tone="danger" hint="Current page" />
        <MetricCard label="Scheduled / waiting" value={metrics.scheduled} icon={Clock3} tone="warning" hint="Current page" />
        <MetricCard label="Callbacks received" value={metrics.callback} icon={Activity} hint="Current page" />
        <MetricCard label="Completed" value={metrics.completed} icon={CheckCircle2} tone="success" hint="Current page" />
      </div>

      <div className="crm-card" style={{ padding: '0.85rem 1rem', marginBottom: 14 }}>
        <form onSubmit={submitSearch} style={{ display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, border: '1px solid var(--border-default)', borderRadius: 9, padding: '0 10px', minHeight: 40 }}>
            <Search size={16} color="var(--text-muted)" />
            <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search lead, phone, agent, call ID..." style={{ width: '100%', border: 0, outline: 0, background: 'transparent', color: 'var(--text-main)', fontSize: 13 }} />
          </div>
          <button className="btn btn-primary" type="submit" disabled={loading}>Search</button>
          <button className="btn btn-secondary" type="button" onClick={() => { setSearchInput(''); setSearch(''); loadCalls({ nextOffset: 0, nextSearch: '' }); }} disabled={!search && !searchInput}>Clear</button>
        </form>
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 12 }}>
          {[
            ['all', 'All calls'], ['needs_action', 'Needs attention'], ['scheduled', 'Scheduled / waiting'], ['completed', 'Completed'],
          ].map(([key, label]) => (
            <button key={key} type="button" className={`btn ${filter === key ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setFilter(key)} style={{ padding: '6px 10px', fontSize: 11 }}>{label}</button>
          ))}
        </div>
      </div>

      {error && <div className="crm-card" role="alert" style={{ border: '1px solid var(--danger)', color: 'var(--danger)', padding: 12, marginBottom: 12, display: 'flex', gap: 9, alignItems: 'center' }}><AlertCircle size={17} />{error}</div>}
      {notice && <div className="crm-card" role="status" style={{ border: '1px solid var(--success)', color: 'var(--success)', padding: 12, marginBottom: 12, display: 'flex', gap: 9, alignItems: 'center' }}><CheckCircle2 size={17} />{notice}</div>}

      <div className="crm-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '1rem 1.1rem', borderBottom: '1px solid var(--border-default)', flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, color: 'var(--text-main)', fontWeight: 800 }}>Dakini call attempts</h2>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>Refresh reads CRM database only; it does not trigger a provider call or poll Dakini.</p>
          </div>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{start}–{end} of {total}</span>
        </div>

        {loading ? (
          <div style={{ padding: 42, textAlign: 'center', color: 'var(--text-muted)' }}><RefreshCw className="animate-spin" size={20} /> <div style={{ marginTop: 8 }}>Loading call records…</div></div>
        ) : visibleItems.length === 0 ? (
          <div style={{ padding: 42, textAlign: 'center', color: 'var(--text-muted)' }}>
            <PhoneCall size={26} style={{ marginBottom: 8, opacity: .6 }} />
            <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>No call records found</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Try another filter or refresh the CRM records.</div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 980 }}>
              <thead>
                <tr style={{ background: 'var(--surface-secondary, rgba(100,116,139,.06))', textAlign: 'left' }}>
                  {['Lead / Phone', 'Dakini Agent', 'Status', 'Provider dispatch', 'Callback', 'Duration', 'Actions'].map((heading) => (
                    <th key={heading} style={{ padding: '11px 13px', fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap' }}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((call) => {
                  const expanded = expandedId === call.crm_call_id;
                  const multiContactWarning = Number(call.provider_contact_count || 0) > 1;
                  return (
                    <React.Fragment key={call.crm_call_id}>
                      <tr style={{ borderTop: '1px solid var(--border-default)' }}>
                        <td style={{ padding: '13px', verticalAlign: 'top' }}>
                          <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--text-main)' }}>{call.lead_name || 'Unknown lead'}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>{call.phone_number || 'No phone'} · Score {call.lead_score ?? '—'}</div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>{formatDate(call.created_at)}</div>
                          <Link to={`/leads/${call.lead_id}`} style={{ display: 'inline-block', marginTop: 5, fontSize: 10, color: 'var(--primary)' }}>Open lead</Link>
                        </td>
                        <td style={{ padding: '13px', verticalAlign: 'top' }}>
                          <div style={{ fontSize: 12, fontWeight: 750, color: 'var(--text-main)' }}>{call.agent_name || 'Legacy / unknown agent'}</div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4, wordBreak: 'break-all' }}>{call.agent_id || '—'}</div>
                        </td>
                        <td style={{ padding: '13px', verticalAlign: 'top' }}><StatusBadge status={call.monitor_status} /></td>
                        <td style={{ padding: '13px', verticalAlign: 'top' }}>
                          {call.provider_dispatched === true ? <span style={{ color: 'var(--success)', fontSize: 11, fontWeight: 800 }}>Dispatched</span> : call.provider_dispatched === false ? <span style={{ color: 'var(--danger)', fontSize: 11, fontWeight: 800 }}>Not dispatched</span> : <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>Unknown</span>}
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>HTTP {call.provider_http_status ?? '—'}</div>
                          {multiContactWarning && <div style={{ color: 'var(--warning, #b45309)', fontSize: 10, fontWeight: 800, marginTop: 5 }}>Batch: {call.provider_contact_count} contacts</div>}
                        </td>
                        <td style={{ padding: '13px', verticalAlign: 'top', fontSize: 11, color: call.callback_received ? 'var(--success)' : 'var(--text-muted)', fontWeight: 700 }}>{call.callback_received ? formatDate(call.webhook_received_at) : 'Not received'}</td>
                        <td style={{ padding: '13px', verticalAlign: 'top', fontSize: 12, color: 'var(--text-main)' }}>{formatDuration(call.duration_seconds)}</td>
                        <td style={{ padding: '13px', verticalAlign: 'top' }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <button className="btn btn-secondary" type="button" onClick={() => setExpandedId(expanded ? null : call.crm_call_id)} style={{ padding: '6px 9px', fontSize: 11 }}>{expanded ? 'Hide' : 'Details'}</button>
                            {call.retry_allowed && <button className="btn btn-primary" type="button" disabled={retryingId === call.crm_call_id} onClick={() => handleRetry(call)} style={{ padding: '6px 9px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 5 }}><RotateCcw size={12} />{retryingId === call.crm_call_id ? 'Retrying…' : 'Retry'}</button>}
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr style={{ background: 'var(--surface-secondary, rgba(100,116,139,.04))' }}>
                          <td colSpan={7} style={{ padding: '14px 16px' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                              <div>
                                <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Provider references</div>
                                <div style={{ fontSize: 11, marginTop: 6, color: 'var(--text-main)', wordBreak: 'break-all' }}>Call ID: {call.dakini_call_id || 'Not returned'}</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)', wordBreak: 'break-all' }}>Run ID: {call.dakini_run_id || 'Not returned'}</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)', wordBreak: 'break-all' }}>Batch ID: {call.provider_batch_id || call.dakini_batch_id || 'Not returned'}</div>
                                {call.retry_of_call_id && <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)', wordBreak: 'break-all' }}>Retry of CRM attempt: {call.retry_of_call_id}</div>}
                              </div>
                              <div>
                                <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Scheduling / batch</div>
                                <div style={{ fontSize: 11, marginTop: 6, color: 'var(--text-main)' }}>Scheduled: {formatDate(call.provider_scheduled_at)}</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)' }}>Task: {call.provider_task_id || '—'}</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)' }}>Schedule: {call.provider_schedule_id || '—'}</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)' }}>Contacts: {call.provider_contact_count ?? '—'} · Valid: {call.provider_valid_contacts ?? '—'} · Invalid: {call.provider_invalid_contacts ?? '—'}</div>
                              </div>
                              <div>
                                <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Callback result</div>
                                <div style={{ fontSize: 11, marginTop: 6, color: 'var(--text-main)' }}>Lead quality: {call.lead_quality || '—'} ({call.lead_quality_score ?? '—'})</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)' }}>Cost: {call.total_cost ?? '—'}</div>
                                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)' }}>Transcript saved: {call.transcript_saved ? 'Yes' : 'No'}</div>
                                {call.provider_hangup_details && <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-main)' }}>Hangup: {String(call.provider_hangup_details)}</div>}
                                {call.recording_url?.startsWith('https://') && <a href={call.recording_url} target="_blank" rel="noreferrer" style={{ display: 'inline-block', fontSize: 11, marginTop: 5, color: 'var(--primary)' }}>Open recording</a>}
                              </div>
                            </div>
                            {call.provider_message && <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: 'var(--surface)', color: 'var(--text-body)', fontSize: 11 }}><strong>Provider message:</strong> {call.provider_message}</div>}
                            {call.error_message && <div style={{ marginTop: 8, padding: 10, borderRadius: 8, background: 'var(--danger-bg, rgba(220,38,38,.08))', color: 'var(--danger, #dc2626)', fontSize: 11 }}><strong>Error:</strong> {call.error_message}</div>}
                            {call.retry_block_reason && !call.retry_allowed && ['scheduled', 'awaiting_confirmation', 'rescheduled', 'callback_received'].includes(call.monitor_status) && <div style={{ marginTop: 8, fontSize: 10, color: 'var(--text-muted)' }}>{call.retry_block_reason}</div>}
                            {multiContactWarning && <div style={{ marginTop: 9, display: 'flex', alignItems: 'flex-start', gap: 7, color: 'var(--warning, #b45309)', fontSize: 11 }}><ShieldAlert size={15} />One CRM call record references a provider batch containing multiple contacts. Verify batch scope before retrying or assuming only this lead was scheduled.</div>}
                            {call.retry_allowed && <div style={{ marginTop: 9, fontSize: 10, color: 'var(--success)' }}>Safe retry available: CRM has explicit evidence that this attempt was not dispatched.</div>}
                            {call.retry_new_call_id && <div style={{ marginTop: 8, fontSize: 10, color: 'var(--success)' }}>New attempt created: {call.retry_new_call_id}</div>}
                            {call.retry_state === 'retry_request_failed' && <div style={{ marginTop: 8, fontSize: 10, color: 'var(--danger)' }}>Retry request failed: {call.retry_error || 'See the newer call attempt for details.'}</div>}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 14px', borderTop: '1px solid var(--border-default)' }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Showing {start}–{end} of {total} records</span>
          <div style={{ display: 'flex', gap: 7 }}>
            <button type="button" className="btn btn-secondary" disabled={offset <= 0 || loading} onClick={() => loadCalls({ nextOffset: Math.max(0, offset - PAGE_SIZE), nextSearch: search })} style={{ padding: '6px 9px', fontSize: 11 }}><ChevronLeft size={14} /> Previous</button>
            <button type="button" className="btn btn-secondary" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => loadCalls({ nextOffset: offset + PAGE_SIZE, nextSearch: search })} style={{ padding: '6px 9px', fontSize: 11 }}>Next <ChevronRight size={14} /></button>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 12, color: 'var(--text-muted)', fontSize: 11, lineHeight: 1.5 }}>
        <Info size={15} style={{ flex: '0 0 auto', marginTop: 1 }} />
        Refresh reads the CRM database only; it does not poll Dakini or initiate calls. Retry creates a separate new call attempt and is enabled only when the CRM can verify the previous attempt was not dispatched.
      </div>
    </div>
  );
}
