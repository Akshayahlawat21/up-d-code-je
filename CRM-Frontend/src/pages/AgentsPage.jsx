import React, { useEffect, useState } from 'react';
import { useCRM } from '../context/CRMContext';
import { listDakiniAgents, createDakiniAgent, updateDakiniAgent, deactivateDakiniAgent, rotateDakiniAgentCallback } from '../services/dakiniAgentsApi';
import {
  Bot,
  Sparkles,
  Plus,
  CheckCircle,
  AlertCircle,
  Play,
  Pause,
  ShieldCheck,
  RotateCcw,
  Clock,
  ChevronRight
} from 'lucide-react';

export default function AgentsPage() {
  const { agents, approvals, approveItem, currentUser } = useCRM();
  const [activeTab, setActiveTab] = useState('Agents');
  const [selectedAgent, setSelectedAgent] = useState(null);
  const [dakiniAgents, setDakiniAgents] = useState([]);
  const [dakiniLoading, setDakiniLoading] = useState(false);
  const [dakiniSaving, setDakiniSaving] = useState(false);
  const [dakiniError, setDakiniError] = useState('');
  const [dakiniNotice, setDakiniNotice] = useState('');
  const [callbackUrl, setCallbackUrl] = useState('');
  const [editingDakiniAgentId, setEditingDakiniAgentId] = useState(null);
  const [agentForm, setAgentForm] = useState({
    name: '', agent_id: '', telephone_number: '', inbound_webhook_url: '',
    min_lead_score: '', max_lead_score: '', is_default: false, is_active: true,
  });

  const loadDakiniAgents = async () => {
    setDakiniLoading(true);
    setDakiniError('');
    try {
      const rows = await listDakiniAgents();
      setDakiniAgents(Array.isArray(rows) ? rows : []);
    } catch (error) {
      setDakiniError(error.message || 'Could not load your Dakini call agents');
    } finally {
      setDakiniLoading(false);
    }
  };

  useEffect(() => { loadDakiniAgents(); }, []);

  const resetDakiniForm = () => {
    setEditingDakiniAgentId(null);
    setAgentForm({ name: '', agent_id: '', telephone_number: '', inbound_webhook_url: '', min_lead_score: '', max_lead_score: '', is_default: false, is_active: true });
  };

  const editDakiniAgent = (agent) => {
    setEditingDakiniAgentId(agent.id);
    setCallbackUrl('');
    setAgentForm({
      name: agent.name || '', agent_id: agent.agent_id || '', telephone_number: agent.telephone_number || '',
      inbound_webhook_url: agent.inbound_webhook_url || '', min_lead_score: agent.min_lead_score ?? '',
      max_lead_score: agent.max_lead_score ?? '',
      is_default: Boolean(agent.is_default), is_active: Boolean(agent.is_active),
    });
    setDakiniNotice(`Editing ${agent.name}`);
  };

  const saveDakiniAgent = async (event) => {
    event.preventDefault();
    setDakiniSaving(true); setDakiniError(''); setDakiniNotice(''); setCallbackUrl('');
    const payload = {
      ...agentForm,
      min_lead_score: agentForm.min_lead_score === '' ? null : Number(agentForm.min_lead_score),
      max_lead_score: agentForm.max_lead_score === '' ? null : Number(agentForm.max_lead_score),
    };
    try {
      const saved = editingDakiniAgentId
        ? await updateDakiniAgent(editingDakiniAgentId, payload)
        : await createDakiniAgent(payload);
      if (saved?.callback_webhook_url) setCallbackUrl(saved.callback_webhook_url);
      setDakiniNotice(saved?.callback_webhook_setup_required
        ? 'Agent saved. Configure CRM_PUBLIC_WEBHOOK_URL on Layer 3, then generate the callback URL for this agent.'
        : (editingDakiniAgentId ? 'Dakini agent updated successfully.' : 'Dakini agent saved successfully.'));
      resetDakiniForm();
      await loadDakiniAgents();
    } catch (error) {
      setDakiniError(error.message || 'Could not save this Dakini agent');
    } finally { setDakiniSaving(false); }
  };

  const disableDakiniAgent = async (agent) => {
    if (!window.confirm(`Deactivate ${agent.name}? Existing call history will be retained.`)) return;
    try {
      await deactivateDakiniAgent(agent.id);
      setDakiniNotice(`${agent.name} has been deactivated.`);
      await loadDakiniAgents();
    } catch (error) { setDakiniError(error.message || 'Could not deactivate agent'); }
  };

  const generateCallbackUrl = async (agent) => {
    try {
      const result = await rotateDakiniAgentCallback(agent.id);
      setCallbackUrl(result?.callback_webhook_url || '');
      setDakiniNotice(result?.callback_webhook_url
        ? `New callback URL generated for ${agent.name}. Update the post-call webhook in Dakini.`
        : 'Set CRM_PUBLIC_WEBHOOK_URL in the backend environment before generating a callback URL.');
    } catch (error) { setDakiniError(error.message || 'Could not generate callback URL'); }
  };

  const copyCallbackUrl = async () => {
    if (!callbackUrl) return;
    try { await navigator.clipboard.writeText(callbackUrl); setDakiniNotice('Callback URL copied.'); }
    catch { setDakiniError('Clipboard access was blocked. Copy the callback URL manually.'); }
  };

  const currentSelectedAgent = agents.find((a) => a.id === selectedAgent?.id) || agents[0] || null;

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Dakini AI Autonomous Agents
            </h1>
            <span className="badge badge-blue">Sales Intelligence Suite</span>
          </div>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
            Configure autonomous worker agents, approval modes, and action guardrails
          </p>
        </div>

        <button className="btn btn-sparkle" type="button" onClick={() => { resetDakiniForm(); setCallbackUrl(''); setActiveTab('Dakini Call Agents'); }}>
          <Plus size={16} />
          <span>Deploy New Agent</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="tab-group">
        {['Agents', 'Dakini Call Agents', 'Approvals', 'Activity Log', 'Templates'].map((t) => (
          <button
            key={t}
            className={`tab-btn ${activeTab === t ? 'active' : ''}`}
            onClick={() => setActiveTab(t)}
          >
            {t}
            {t === 'Approvals' && approvals.length > 0 && (
              <span className="tab-count-pill" style={{ background: 'var(--warning-bg)', color: 'var(--warning-text)' }}>
                {approvals.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {activeTab === 'Agents' && (
        agents.length === 0 ? (
          <div className="crm-card" style={{ padding: '4rem 2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{
              width: 56,
              height: 56,
              borderRadius: 14,
              background: 'var(--primary-light)',
              color: 'var(--primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 1.25rem'
            }}>
              <Bot size={28} />
            </div>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
              No Autonomous Agents Deployed Yet
            </h3>
            <p style={{ fontSize: '0.85rem', maxWidth: 480, margin: '0 auto 1.5rem', lineHeight: 1.6 }}>
              Deploy your first autonomous worker agent to evaluate inbound leads, enrich contact details, draft outreach emails, and accelerate pipeline velocity automatically.
            </p>
            <button className="btn btn-sparkle" style={{ margin: '0 auto' }}>
              <Plus size={16} />
              <span>Deploy First Agent</span>
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: '1.5rem' }}>
            {/* Agents List Cards */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {agents.map((ag) => (
                <div
                  key={ag.id}
                  className="crm-card"
                  style={{
                    border: currentSelectedAgent?.id === ag.id ? '2px solid var(--primary)' : '1px solid var(--border-default)',
                    boxShadow: currentSelectedAgent?.id === ag.id ? '0 4px 14px rgba(37,99,235,0.15)' : undefined,
                    cursor: 'pointer'
                  }}
                  onClick={() => setSelectedAgent(ag)}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                      <div style={{
                        width: 40,
                        height: 40,
                        borderRadius: 10,
                        background: 'linear-gradient(135deg, #1e40af 0%, #635496 100%)',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}>
                        <Sparkles size={20} />
                      </div>
                      <div>
                        <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)' }}>
                          {ag.name}
                        </h3>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {ag.tasksThisWeek || 0} tasks completed this week
                        </div>
                      </div>
                    </div>

                    <span className={`badge ${ag.status === 'Active' ? 'badge-green' : 'badge-amber'}`}>
                      <span className="badge-dot" />
                      {ag.status}
                    </span>
                  </div>

                  <p style={{ fontSize: '0.8125rem', color: 'var(--text-body)', marginBottom: '0.85rem', lineHeight: 1.5 }}>
                    {ag.role}
                  </p>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--border-default)', paddingTop: '0.75rem', fontSize: '0.75rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>
                      <strong>Last action:</strong> {ag.lastAction || 'Ready for execution'}
                    </span>
                    <span className="badge badge-blue">{ag.approvalMode || 'Autonomous'}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Right Selected Agent Inspector & Guardrails */}
            {currentSelectedAgent && (
              <div className="crm-card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--primary-light)', color: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <ShieldCheck size={18} />
                  </div>
                  <div>
                    <h3 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>
                      {currentSelectedAgent.name}
                    </h3>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Agent Guardrails & Permissions</span>
                  </div>
                </div>

                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 4 }}>
                    Primary Directive & Goal
                  </label>
                  <textarea
                    rows={3}
                    className="input-field"
                    defaultValue={currentSelectedAgent.role}
                    style={{ fontSize: '0.8125rem' }}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: '0.5rem' }}>
                    Allowed Autonomous Actions
                  </label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.8125rem' }}>
                    {['Read Salesforce Leads & CRM Telemetry', 'Calculate & Update ICP Fit Scores', 'Draft Outbound Customer Emails', 'Advance Deal Stages in Active Pipeline'].map((act, i) => (
                      <label key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                        <input type="checkbox" defaultChecked={i < 3} style={{ accentColor: 'var(--primary)' }} />
                        <span style={{ color: 'var(--text-body)' }}>{act}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 4 }}>
                    Human-in-the-Loop Mode
                  </label>
                  <select className="input-field" defaultValue={currentSelectedAgent.approvalMode}>
                    <option value="Autonomous">Autonomous Execution (Auto-pilot)</option>
                    <option value="Requires Approval">Requires Approval for External Emails</option>
                    <option value="Always Ask">Always Ask Before Any Modification</option>
                  </select>
                </div>

                <div style={{ marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid var(--border-default)', display: 'flex', gap: '0.5rem' }}>
                  <button className="btn btn-secondary" style={{ flex: 1 }}>
                    <RotateCcw size={14} /> One-Click Undo
                  </button>
                  <button className="btn btn-primary" style={{ flex: 1 }}>
                    Update Agent
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      )}

      {activeTab === 'Dakini Call Agents' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(340px, 0.85fr)', gap: '1.25rem', alignItems: 'start' }}>
          <section style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', minWidth: 0 }}>
            <div className="crm-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
              <div>
                <h2 style={{ color: 'var(--text-main)', fontSize: '1.1rem', fontWeight: 800 }}>Your Dakini Call Agents</h2>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>Connect as many Dakini voice agents as you need. Each configuration is private to your CRM user.</p>
              </div>
              <button className="btn btn-primary" type="button" onClick={() => { resetDakiniForm(); setCallbackUrl(''); setDakiniNotice(''); setDakiniError(''); }}><Plus size={15} /> Add Agent</button>
            </div>
            {dakiniError && <div className="crm-card" style={{ borderColor: 'var(--danger)', color: 'var(--danger)', fontSize: '0.85rem' }}>{dakiniError}</div>}
            {dakiniNotice && <div className="crm-card" style={{ borderColor: 'var(--primary)', color: 'var(--text-main)', fontSize: '0.85rem' }}>{dakiniNotice}</div>}
            {callbackUrl && (
              <div className="crm-card" style={{ borderColor: 'var(--primary)', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                <strong style={{ color: 'var(--text-main)' }}>Agent-specific CRM callback URL</strong>
                <input className="input-field" readOnly value={callbackUrl} style={{ fontSize: '0.75rem' }} />
                <button type="button" className="btn btn-secondary" onClick={copyCallbackUrl}><span>Copy callback URL</span></button>
                <small style={{ color: 'var(--text-muted)' }}>Paste this URL into this agent's Dakini post-call webhook configuration. The secret is shown once; generate a new one if lost.</small>
              </div>
            )}
            {dakiniLoading ? <div className="crm-card">Loading your Dakini agents…</div> : dakiniAgents.length === 0 ? (
              <div className="crm-card" style={{ padding: '2.5rem', textAlign: 'center' }}>
                <Bot size={34} style={{ color: 'var(--primary)', marginBottom: '0.7rem' }} />
                <h3 style={{ color: 'var(--text-main)', fontWeight: 800 }}>No call agents connected yet</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: '0.5rem 0 1rem' }}>Add your first Dakini voice agent using its Agent ID, telephone number and generated inbound webhook URL.</p>
                <button type="button" className="btn btn-primary" onClick={() => { resetDakiniForm(); setCallbackUrl(''); setDakiniNotice(''); setDakiniError(''); }}><Plus size={15} /> Connect your first agent</button>
              </div>
            ) : dakiniAgents.map((agent) => (
              <article key={agent.id} className="crm-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem', opacity: agent.is_active ? 1 : 0.65 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.8rem' }}>
                  <div style={{ display: 'flex', gap: '0.7rem', alignItems: 'center' }}>
                    <span style={{ width: 38, height: 38, borderRadius: 10, display: 'grid', placeItems: 'center', color: '#fff', background: 'linear-gradient(135deg,#1d4ed8,#0ea5e9)' }}><Bot size={19} /></span>
                    <div>
                      <strong style={{ display: 'block', color: 'var(--text-main)' }}>{agent.name}</strong>
                      <small style={{ color: 'var(--text-muted)' }}>Dakini Agent ID: {agent.agent_id}</small>
                    </div>
                  </div>
                  <span className={`badge ${agent.is_active ? 'badge-green' : 'badge-amber'}`}>{agent.is_active ? 'Active' : 'Inactive'}</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '0.45rem', fontSize: '0.78rem', color: 'var(--text-body)' }}>
                  <div><b>Telephone:</b> {agent.telephone_number}</div>
                  <div><b>Routing:</b> {agent.is_default ? 'Default' : `${agent.min_lead_score ?? 'Any'} – ${agent.max_lead_score ?? 'Any'} score`}</div>
                  <div><b>Callback:</b> {agent.callback_base_url_configured ? 'URL ready' : 'CRM URL not configured'}</div>
                </div>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-default)', paddingTop: '0.65rem' }}>
                  <button className="btn btn-secondary btn-sm" type="button" onClick={() => editDakiniAgent(agent)}>Edit</button>
                  <button className="btn btn-secondary btn-sm" type="button" onClick={() => generateCallbackUrl(agent)}>Generate callback URL</button>
                  {agent.is_active && <button className="btn btn-secondary btn-sm" type="button" onClick={() => disableDakiniAgent(agent)}>Deactivate</button>}
                </div>
              </article>
            ))}
          </section>

          <form className="crm-card" onSubmit={saveDakiniAgent} style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', position: 'sticky', top: 12 }}>
            <div>
              <h2 style={{ color: 'var(--text-main)', fontSize: '1.05rem', fontWeight: 800 }}>{editingDakiniAgentId ? 'Edit Dakini Agent' : 'Connect New Dakini Agent'}</h2>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>Save a separate configuration for every voice agent.</p>
            </div>
            {[
              ['name', 'Agent Name', 'e.g. Hot Lead Agent', 'text'],
              ['agent_id', 'Dakini Agent ID', 'Paste Agent ID from Dakini', 'text'],
              ['telephone_number', 'Telephone Number', '+91XXXXXXXXXX', 'tel'],
              ['inbound_webhook_url', 'Dakini Inbound Webhook URL', 'https://webhook.dakini-ai.com/...', 'url'],
            ].map(([key, label, placeholder, type]) => (
              <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', color: 'var(--text-body)', fontSize: '0.78rem', fontWeight: 700 }}>
                {label}
                <input required className="input-field" type={type} placeholder={placeholder} value={agentForm[key]} onChange={(e) => setAgentForm((old) => ({ ...old, [key]: e.target.value }))} />
              </label>
            ))}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', color: 'var(--text-body)', fontSize: '0.78rem', fontWeight: 700 }}>Minimum Lead Score
                <input className="input-field" type="number" min="0" max="1000" placeholder="e.g. 70" value={agentForm.min_lead_score} onChange={(e) => setAgentForm((old) => ({ ...old, min_lead_score: e.target.value, is_default: false }))} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', color: 'var(--text-body)', fontSize: '0.78rem', fontWeight: 700 }}>Maximum Lead Score
                <input className="input-field" type="number" min="0" max="1000" placeholder="e.g. 100" value={agentForm.max_lead_score} onChange={(e) => setAgentForm((old) => ({ ...old, max_lead_score: e.target.value, is_default: false }))} />
              </label>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-body)', fontSize: '0.8rem' }}>
              <input type="checkbox" checked={agentForm.is_default} onChange={(e) => setAgentForm((old) => ({ ...old, is_default: e.target.checked, min_lead_score: e.target.checked ? '' : old.min_lead_score, max_lead_score: e.target.checked ? '' : old.max_lead_score }))} /> Use as my default agent when no score rule matches
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-body)', fontSize: '0.8rem' }}>
              <input type="checkbox" checked={agentForm.is_active} onChange={(e) => setAgentForm((old) => ({ ...old, is_active: e.target.checked }))} /> Active and available for calls
            </label>
            <small style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Leave score ranges empty for a single-agent setup. When multiple agents are connected, set score ranges or choose one default agent. Overlapping ranges are rejected at call time.</small>
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem' }}>
              {editingDakiniAgentId && <button className="btn btn-secondary" type="button" onClick={resetDakiniForm}>Cancel</button>}
              <button className="btn btn-primary" type="submit" disabled={dakiniSaving} style={{ flex: 1 }}>{dakiniSaving ? 'Saving…' : editingDakiniAgentId ? 'Save Changes' : 'Save Agent'}</button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'Approvals' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxWidth: 800 }}>
          {approvals.length === 0 ? (
            <div className="crm-card" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              <CheckCircle size={36} color="var(--success)" style={{ margin: '0 auto 0.75rem auto' }} />
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)' }}>Approval Queue Clean</h3>
              <p>No actions require manual review right now.</p>
            </div>
          ) : (
            approvals.map((appr) => (
              <div key={appr.id} className="crm-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>{appr.title}</h3>
                  <span className="badge badge-amber">Waiting for {currentUser?.name ? currentUser.name.split(' ')[0] : 'Review'}</span>
                </div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--primary)', fontWeight: 700, marginBottom: '0.5rem' }}>
                  Target: {appr.entity}
                </div>
                <p style={{ fontSize: '0.8125rem', color: 'var(--text-body)', marginBottom: '1rem', background: 'var(--surface-soft)', padding: '0.75rem', borderRadius: 8, border: '1px solid var(--border-default)' }}>
                  {appr.preview}
                </p>
                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => approveItem(appr.id)}>
                    Dismiss
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => approveItem(appr.id)}>
                    <CheckCircle size={14} />
                    Approve & Dispatch
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'Activity Log' && (
        <div className="crm-card" style={{ padding: '3.5rem 2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          <Clock size={36} style={{ opacity: 0.4, margin: '0 auto 0.75rem auto' }} />
          <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
            No Agent Activities Logged Yet
          </h3>
          <p style={{ fontSize: '0.8125rem', maxWidth: 450, margin: '0 auto', lineHeight: 1.5 }}>
            Autonomous agent execution events, lead scorings, and outreach tasks will be tracked here in real time as agents execute.
          </p>
        </div>
      )}
    </div>
  );
}
