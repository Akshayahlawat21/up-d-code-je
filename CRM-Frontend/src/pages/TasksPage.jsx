import React, { useMemo, useState } from 'react';
import { useCRM } from '../context/CRMContext';
import {
  CheckSquare,
  Plus,
  Calendar,
  Clock,
  Sparkles,
  AlertCircle,
  Tag,
  Trash2,
  X
} from 'lucide-react';

const RESERVED_LABELS = new Set(['general', 'internal work', 'enterprise account', 'external contact', '—', '-']);

export default function TasksPage() {
  const {
    tasks = [],
    accounts = [],
    leads = [],
    deals = [],
    contacts = [],
    toggleTask,
    addTask,
    deleteTask,
  } = useCRM();
  const [quickInput, setQuickInput] = useState('');
  const [recordChip, setRecordChip] = useState('General');
  const [customRecord, setCustomRecord] = useState('');

  // Build dynamic CRM record choices from live tenant data (accounts, leads, deals, contacts)
  const crmRecordOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    const addCandidate = (raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (RESERVED_LABELS.has(key) || seen.has(key)) return;
      seen.add(key);
      list.push(clean);
    };

    accounts.forEach((a) => addCandidate(a?.name));
    leads.forEach((l) => addCandidate(l?.company && l.company !== '—' ? l.company : l?.name));
    deals.forEach((d) => addCandidate(d?.account || d?.company || d?.title || d?.name));
    contacts.forEach((c) => addCandidate((c?.account_name && c.account_name !== 'Enterprise Account' ? c.account_name : '') || c?.name));

    return list.sort((a, b) => a.localeCompare(b));
  }, [accounts, leads, deals, contacts]);

  const resolvedRecord = recordChip === '__custom__' ? (customRecord.trim() || 'General') : recordChip;

  const submitQuickTask = () => {
    if (!quickInput.trim()) return;
    addTask(quickInput.trim(), resolvedRecord);
    setQuickInput('');
    if (recordChip === '__custom__' && customRecord.trim()) {
      setCustomRecord('');
      setRecordChip('General');
    }
  };

  const handleQuickAdd = (e) => {
    if (e.key === 'Enter' && quickInput.trim()) {
      submitQuickTask();
    }
  };

  const overdueTasks = tasks.filter((t) => !t.completed && (t.dueDate === 'Yesterday' || String(t.priority).toLowerCase() === 'urgent'));
  const todayTasks = tasks.filter((t) => !t.completed && t.dueDate === 'Today');
  const tomorrowTasks = tasks.filter((t) => !t.completed && t.dueDate === 'Tomorrow');
  const upcomingTasks = tasks.filter((t) => !t.completed && !['Yesterday', 'Today', 'Tomorrow'].includes(t.dueDate) && String(t.priority).toLowerCase() !== 'urgent');
  const completedTasks = tasks.filter((t) => t.completed);

  const renderTaskGroup = (title, taskList, isRed = false) => {
    if (taskList.length === 0) return null;
    return (
      <div style={{ marginBottom: '1.5rem' }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.8125rem',
          fontWeight: 700,
          color: isRed ? 'var(--danger-text)' : 'var(--text-body)',
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          marginBottom: '0.65rem'
        }}>
          {isRed && <AlertCircle size={15} />}
          <span>{title} ({taskList.length})</span>
        </div>

        <div className="crm-table-container">
          {taskList.map((tsk) => (
            <div
              key={tsk.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0.85rem 1.25rem',
                borderBottom: '1px solid var(--border-default)',
                background: tsk.completed ? 'var(--surface-soft)' : 'var(--bg-card)',
                transition: 'background 0.15s ease'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                <input
                  type="checkbox"
                  checked={tsk.completed}
                  onChange={() => toggleTask(tsk.id)}
                  style={{ width: 18, height: 18, accentColor: '#635496', cursor: 'pointer' }}
                />
                <div>
                  <div style={{
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    color: tsk.completed ? 'var(--text-subtle)' : 'var(--text-main)',
                    textDecoration: tsk.completed ? 'line-through' : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem'
                  }}>
                    <span>{tsk.title}</span>
                    {tsk.isAiGenerated && (
                      <span className="badge badge-blue" style={{ fontSize: '0.6875rem' }}>
                        <Sparkles size={11} /> AI Suggested
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    Assigned to: {tsk.owner}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <span className="badge badge-gray" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Tag size={11} /> {tsk.record}
                </span>
                {tsk.time && (
                  <span className={`badge ${isRed ? 'badge-red' : 'badge-blue'}`}>
                    {tsk.time}
                  </span>
                )}
                {deleteTask && (
                  <button
                    onClick={() => deleteTask(tsk.id)}
                    title="Delete task"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-subtle)',
                      cursor: 'pointer',
                      padding: 4,
                      display: 'flex',
                      alignItems: 'center',
                      borderRadius: 4
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--danger-text)')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-subtle)')}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
        <div>
          <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)' }}>
            Tasks & Action Queue
          </h1>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
            Sales cadences, scheduled customer follow-ups and AI action approvals
          </p>
        </div>
      </div>

      {/* Quick-add Line at top (as requested in spec) */}
      <div className="crm-card" style={{ padding: '0.85rem 1.25rem', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <Plus size={18} color="var(--primary)" />
        <input
          type="text"
          placeholder="Quick-add task: type description and press Enter..."
          className="input-field"
          style={{ border: 'none', boxShadow: 'none', padding: '0.35rem 0', fontSize: '0.9375rem', flex: 1, minWidth: 200 }}
          value={quickInput}
          onChange={(e) => setQuickInput(e.target.value)}
          onKeyDown={handleQuickAdd}
        />
        {recordChip === '__custom__' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', width: 200 }}>
            <input
              type="text"
              placeholder="Enter company or tag..."
              className="input-field"
              style={{ fontSize: '0.8125rem', flex: 1, minWidth: 0 }}
              value={customRecord}
              onChange={(e) => setCustomRecord(e.target.value)}
              onKeyDown={handleQuickAdd}
              autoFocus
            />
            <button
              type="button"
              title="Back to CRM record list"
              onClick={() => {
                setCustomRecord('');
                setRecordChip('General');
              }}
              style={{
                background: 'transparent',
                border: '1px solid var(--border-default)',
                borderRadius: 6,
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '0.35rem',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <select
            className="input-field"
            style={{ width: 200, fontSize: '0.8125rem' }}
            value={recordChip}
            onChange={(e) => setRecordChip(e.target.value)}
            aria-label="Related CRM record"
          >
            <option value="General">General</option>
            <option value="Internal Work">Internal Work</option>
            {crmRecordOptions.length > 0 && (
              <optgroup label="CRM Records">
                {crmRecordOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="__custom__">+ Custom / Other...</option>
          </select>
        )}
        <button
          className="btn btn-primary btn-sm"
          onClick={submitQuickTask}
        >
          Add
        </button>
      </div>

      {/* Task Groups */}
      {renderTaskGroup("Overdue", overdueTasks, true)}
      {renderTaskGroup("Today", todayTasks)}
      {renderTaskGroup("Tomorrow", tomorrowTasks)}
      {renderTaskGroup("Upcoming & Open Tasks", upcomingTasks)}
      {renderTaskGroup("Completed", completedTasks)}

      {tasks.length === 0 && (
        <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
          <CheckSquare size={40} color="var(--border-strong)" style={{ margin: '0 auto 1rem' }} />
          <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>No Tasks Yet</h3>
          <p style={{ fontSize: '0.875rem' }}>Use the quick-add line above to add a new task or follow-up.</p>
        </div>
      )}
    </div>
  );
}
