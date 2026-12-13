import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCRM } from '../context/CRMContext';
import {
  Mail,
  Send,
  Inbox,
  FileText,
  Bookmark,
  Reply,
  Sparkles,
  Paperclip,
  Check,
  CheckCheck,
  UserCheck,
  ArrowRight,
  Copy,
  Sliders,
  ExternalLink,
  Tag,
  Clock,
  Trash2,
  Edit3,
  CheckCircle2,
  MailPlus,
  MailCheck
} from 'lucide-react';

export default function InboxPage() {
  const navigate = useNavigate();
  const { emails, fetchEmails, currentUser, setIsAgentDockOpen, sendAgentMessage, unreadEmailCount, markEmailAsRead, markEmailAsUnread, receiveIncomingEmail, deleteEmail } = useCRM();

  useEffect(() => {
    if (typeof fetchEmails === 'function') {
      fetchEmails();
    }
  }, [fetchEmails]);

  const [activeFolder, setActiveFolder] = useState('inbox'); // 'inbox' | 'sent' | 'drafts' | 'templates'
  const [selectedInboxId, setSelectedInboxId] = useState(emails[0]?.id || 'email-001');
  const [selectedSentId, setSelectedSentId] = useState('sent-001');
  const [selectedDraftId, setSelectedDraftId] = useState('draft-001');
  const [selectedTemplateId, setSelectedTemplateId] = useState('tpl-001');

  // Reply & Composer state
  const [replyText, setReplyText] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const [actionAlert, setActionAlert] = useState(null);



  // Template test variable overrides
  const [templateVars, setTemplateVars] = useState({
    first_name: 'Priya',
    company: 'Acme Corp',
    user_name: currentUser?.name || 'Elena Rostova',
    next_meeting_date: 'Friday at 10:00 AM',
    deal_value: '$120,000 / year'
  });

  const showToast = (msg) => {
    setActionAlert(msg);
    setTimeout(() => setActionAlert(null), 3000);
  };

  // Dynamic Email Folders derived from real database records
  const inboxEmails = useMemo(() => emails.filter((e) => (e.folder || 'inbox') === 'inbox'), [emails]);
  const sentEmails = useMemo(() => emails.filter((e) => e.folder === 'sent'), [emails]);
  const draftsList = useMemo(() => emails.filter((e) => e.folder === 'drafts'), [emails]);

  // Sales Templates Dataset
  const salesTemplates = [
    {
      id: "tpl-001",
      title: "Inbound Demo Follow-Up & Next Steps",
      category: "Sales Cadence",
      badgeColor: "var(--primary)",
      badgeBg: "var(--primary-light)",
      subject: "Next Steps: {{company}} <> Dakini AI Discovery Session",
      snippet: "Hi {{first_name}}, Great connecting today! As discussed, Dakini AI will help {{company}}...",
      mergeTags: ["{{first_name}}", "{{company}}", "{{user_name}}", "{{next_meeting_date}}"],
      body: `Hi {{first_name}},

Great connecting today!

As discussed during our session, Dakini AI CRM will help {{company}} automate lead triage, eliminate manual data entry, and accelerate enterprise pipeline velocity by up to 40%.

Here are the resources we covered:
• Dakini AI Enterprise Architecture & Real-Time Sync Overview
• SOC2 Type II Security & Data Residency Brief
• Enterprise ROI & Rep Productivity Benchmark Study

Looking forward to our technical deep-dive on {{next_meeting_date}}. Please feel free to invite your IT and security leads.

Best regards,
{{user_name}}
Sales Director | Dakini AI CRM`
    },
    {
      id: "tpl-002",
      title: "Enterprise MSA & DocuSign Package Delivery",
      category: "Closing / Legal",
      badgeColor: "var(--success-text)",
      badgeBg: "var(--success-bg)",
      subject: "Dakini AI Enterprise Agreement & DocuSign Package for {{company}}",
      snippet: "Hi {{first_name}}, Attached is the revised Master Services Agreement (MSA) reflecting...",
      mergeTags: ["{{first_name}}", "{{company}}", "{{user_name}}", "{{deal_value}}"],
      body: `Hi {{first_name}},

Attached and routed via DocuSign is the finalized Master Services Agreement (MSA) reflecting the enterprise tier package we agreed upon for {{company}} (Total Contract Value: {{deal_value}}).

Key commercial highlights included:
1. Enterprise tier platform access with unlimited autonomous AI workflows
2. 99.95% uptime SLA with dedicated enterprise solutions architect
3. Compliant data residency in AWS India with full AES-256 encryption at rest

Please countersign by the end of this week so we can schedule your implementation kickoff.

Best regards,
{{user_name}}
Sales Director | Dakini AI CRM`
    },
    {
      id: "tpl-003",
      title: "Re-engagement / Pipeline Reviver",
      category: "Outbound",
      badgeColor: "var(--warning-text)",
      badgeBg: "var(--warning-bg)",
      subject: "Quick question regarding {{company}}'s Q4 pipeline velocity",
      snippet: "Hi {{first_name}}, I noticed {{company}} has been expanding the supply chain footprint...",
      mergeTags: ["{{first_name}}", "{{company}}", "{{user_name}}"],
      body: `Hi {{first_name}},

I noticed {{company}} has recently expanded operations and is scaling out your sales organization.

Enterprise teams in your sector frequently struggle with rep CRM logging compliance and delayed lead routing. With Dakini AI's autonomous copilot, reps save 6+ hours every week while sales leadership gets 100% accurate forecast data.

Would you be open to a brief 10-minute walkthrough this Thursday or Friday?

Best regards,
{{user_name}}
Sales Director | Dakini AI CRM`
    },
    {
      id: "tpl-004",
      title: "Executive Sponsor Introduction & Alignment",
      category: "Executive",
      badgeColor: "var(--purple-text)",
      badgeBg: "var(--purple-bg)",
      subject: "Executive Briefing: Accelerating ROI with Dakini Autonomous Agents for {{company}}",
      snippet: "Hi {{first_name}}, Introducing our executive solutions leadership to support {{company}}...",
      mergeTags: ["{{first_name}}", "{{company}}", "{{user_name}}"],
      body: `Hi {{first_name}},

Following our strategic review, I would like to introduce Marcus Vance from our executive leadership team.

Marcus partners with enterprise C-level sponsors at companies like {{company}} to ensure complete alignment between CRM modernization, ERP integrations, and tangible revenue growth.

We would love to host a 20-minute executive briefing with your leadership team next week.

Best regards,
{{user_name}}
Sales Director | Dakini AI CRM`
    }
  ];

  // Active items based on selected folder
  const currentInboxEmail = inboxEmails.find((e) => e.id === selectedInboxId) || inboxEmails[0] || null;
  const currentSentEmail = sentEmails.find((e) => e.id === selectedSentId) || sentEmails[0] || null;
  const currentDraft = draftsList.find((e) => e.id === selectedDraftId) || draftsList[0] || null;
  const currentTemplate = salesTemplates.find((t) => t.id === selectedTemplateId) || salesTemplates[0] || null;

  // Automatically mark currently opened inbox email as read after brief delay
  useEffect(() => {
    if (activeFolder === 'inbox' && currentInboxEmail && currentInboxEmail.unread) {
      const timer = setTimeout(() => {
        markEmailAsRead(currentInboxEmail.id);
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [selectedInboxId, activeFolder, currentInboxEmail?.id, currentInboxEmail?.unread]);

  // Draft editing state
  const [draftSubject, setDraftSubject] = useState(currentDraft?.subject || '');
  const [draftBody, setDraftBody] = useState(currentDraft?.body || '');

  // Render template text with merge tags replaced
  const renderTemplateText = (text) => {
    if (!text) return '';
    return text
      .replace(/\{\{first_name\}\}/g, templateVars.first_name || '{{first_name}}')
      .replace(/\{\{company\}\}/g, templateVars.company || '{{company}}')
      .replace(/\{\{user_name\}\}/g, currentUser?.name || templateVars.user_name || 'Elena Rostova')
      .replace(/\{\{next_meeting_date\}\}/g, templateVars.next_meeting_date || '{{next_meeting_date}}')
      .replace(/\{\{deal_value\}\}/g, templateVars.deal_value || '{{deal_value}}');
  };

  const handleSmartReply = () => {
    setIsReplying(true);
    const firstName = (currentInboxEmail?.from || 'there').split(' ')[0];
    setReplyText(
      `Hi ${firstName},\n\nThank you for the update! I have prepared the final agreement terms and attached our technical implementation plan.\n\nLooking forward to speaking next week.\n\nBest regards,\n${currentUser?.name || 'Elena Rostova'}\nSales Director | Dakini AI CRM`
    );
  };

  const handleCopyTemplate = () => {
    const renderedBody = renderTemplateText(currentTemplate.body);
    navigator.clipboard?.writeText(renderedBody);
    showToast(`Template "${currentTemplate.title}" copied to clipboard!`);
  };

  const handleUseTemplateAsDraft = (tpl) => {
    const newDraft = {
      id: `draft-${Date.now()}`,
      to: `${templateVars.first_name} <lead@${templateVars.company.toLowerCase().replace(/\s+/g, '')}.com>`,
      recipientName: templateVars.first_name,
      subject: renderTemplateText(tpl.subject),
      date: "Draft created now",
      snippet: renderTemplateText(tpl.body).slice(0, 80) + '...',
      linkedRecord: { type: "Lead", name: templateVars.first_name, company: templateVars.company },
      body: renderTemplateText(tpl.body)
    };
    setDraftsList([newDraft, ...draftsList]);
    setSelectedDraftId(newDraft.id);
    setDraftSubject(newDraft.subject);
    setDraftBody(newDraft.body);
    setActiveFolder('drafts');
    showToast(`New email draft created from "${tpl.title}" template!`);
  };

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto' }}>
      {/* Toast Notification */}
      {actionAlert && (
        <div style={{
          background: 'var(--success-bg)',
          border: '1px solid var(--success-border)',
          color: 'var(--success-text-dark)',
          padding: '0.75rem 1.25rem',
          borderRadius: 8,
          marginBottom: '1rem',
          fontSize: '0.8125rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          boxShadow: '0 2px 8px rgba(0,0,0,0.06)'
        }}>
          <CheckCircle2 size={16} color="var(--success-text)" />
          <span>{actionAlert}</span>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
              Inbox & Communication
            </h1>
            {unreadEmailCount > 0 ? (
              <span style={{
                background: 'var(--primary-light)',
                color: 'var(--primary)',
                border: '1px solid var(--primary-subtle)',
                padding: '2px 9px',
                borderRadius: 12,
                fontSize: '0.75rem',
                fontWeight: 700
              }}>
                {unreadEmailCount} Unread
              </span>
            ) : (
              <span style={{
                background: 'var(--surface-alt)',
                color: 'var(--text-muted)',
                padding: '2px 9px',
                borderRadius: 12,
                fontSize: '0.75rem',
                fontWeight: 600
              }}>
                All caught up
              </span>
            )}
          </div>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginTop: 4 }}>
            Live bidirectional email communications with autonomous AI lead enrichment
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {/* Simulate Inbound Email Button */}
          <button
            className="btn btn-secondary"
            onClick={async () => {
              const newMail = await receiveIncomingEmail();
              const senderDisplay = (newMail?.from || 'Inbound Lead').split('<')[0].trim();
              if (newMail?.id) {
                setSelectedInboxId(newMail.id);
              }
              showToast(`📨 New inbound email received from ${senderDisplay}! Unread badge count went up (+1).`);
            }}
            title="Simulate receiving an inbound email to test badge increment"
            style={{ borderColor: 'var(--primary-subtle)', color: 'var(--primary-dark)' }}
          >
            <MailPlus size={15} color="var(--primary)" />
            <span>Simulate Inbound Email (+1)</span>
          </button>

          <button
            className="btn btn-primary"
          onClick={() => {
            setActiveFolder('drafts');
            const blankDraft = {
              id: `draft-${Date.now()}`,
              to: '',
              recipientName: 'New Recipient',
              subject: 'New Sales Outreach',
              date: 'Draft created just now',
              snippet: 'Start composing your message...',
              linkedRecord: null,
              body: `Hi,\n\nI hope this email finds you well.\n\nBest regards,\n${currentUser?.name || 'Elena Rostova'}`
            };
            setDraftsList([blankDraft, ...draftsList]);
            setSelectedDraftId(blankDraft.id);
            setDraftSubject(blankDraft.subject);
            setDraftBody(blankDraft.body);
            showToast('New blank draft opened for editing.');
          }}
        >
          <Edit3 size={15} />
          <span>Compose New Email</span>
          </button>
        </div>
      </div>

      {/* 3-Pane Email Layout */}
      <div className="inbox-3pane">

        {/* ========================================================
            PANE 1: FOLDERS NAVIGATION
           ======================================================== */}
        <div className="inbox-folders-col">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            {/* Inbox */}
            <button
              className={`nav-item ${activeFolder === 'inbox' ? 'active' : ''}`}
              onClick={() => {
                setActiveFolder('inbox');
                setIsReplying(false);
              }}
            >
              <Inbox size={16} />
              <span>Inbox</span>
              {unreadEmailCount > 0 ? (
                <span className="nav-item-badge" style={{ background: 'var(--primary)', color: '#ffffff', fontWeight: 700 }}>
                  {unreadEmailCount}
                </span>
              ) : (
                <span className="nav-item-badge" style={{ background: 'var(--surface-alt)', color: 'var(--text-muted)' }}>
                  {emails.length}
                </span>
              )}
            </button>

            {/* Sent */}
            <button
              className={`nav-item ${activeFolder === 'sent' ? 'active' : ''}`}
              onClick={() => {
                setActiveFolder('sent');
                setIsReplying(false);
              }}
            >
              <Send size={16} />
              <span>Sent</span>
              <span className="nav-item-badge" style={{ background: 'var(--surface-alt)', color: 'var(--text-body)' }}>
                {sentEmails.length}
              </span>
            </button>

            {/* Drafts */}
            <button
              className={`nav-item ${activeFolder === 'drafts' ? 'active' : ''}`}
              onClick={() => {
                setActiveFolder('drafts');
                setIsReplying(false);
                if (currentDraft) {
                  setDraftSubject(currentDraft.subject);
                  setDraftBody(currentDraft.body);
                }
              }}
            >
              <FileText size={16} />
              <span>Drafts</span>
              <span className="nav-item-badge" style={{ background: 'var(--warning-bg)', color: 'var(--warning-text)' }}>
                {draftsList.length}
              </span>
            </button>

            {/* Templates */}
            <button
              className={`nav-item ${activeFolder === 'templates' ? 'active' : ''}`}
              onClick={() => {
                setActiveFolder('templates');
                setIsReplying(false);
              }}
            >
              <Bookmark size={16} />
              <span>Templates</span>
              <span className="nav-item-badge" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
                {salesTemplates.length}
              </span>
            </button>
          </div>

          <div style={{ borderTop: '1px solid var(--border-default)', marginTop: '1.5rem', paddingTop: '1rem' }}>
            <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>
              Connected Mailbox
            </div>
            <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-main)' }}>
              {currentUser?.email || 'elena.rostova@dakini.ai'}
            </div>
            <div style={{ fontSize: '0.6875rem', color: 'var(--success-text)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--success-text)', display: 'inline-block' }} />
              Google Workspace Active
            </div>
          </div>
        </div>

        {/* ========================================================
            PANE 2: THREAD & TEMPLATE LIST
           ======================================================== */}
        <div className="inbox-threads-col">

          {/* FOLDER 1: INBOX LIST */}
          {activeFolder === 'inbox' && (
            <div>
              {inboxEmails.length === 0 ? (
                <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-subtle)', fontSize: '0.8125rem' }}>
                  No emails in inbox.
                </div>
              ) : (
                inboxEmails.map((em) => (
                  <div
                    key={em.id}
                    className={`inbox-thread-item ${selectedInboxId === em.id ? 'active' : ''}`}
                    style={{
                      borderLeft: selectedInboxId === em.id ? '3.5px solid var(--primary)' : (em.unread ? '3.5px solid #60a5fa' : '3.5px solid transparent'),
                      backgroundColor: em.unread ? 'var(--primary-light)' : (selectedInboxId === em.id ? 'var(--surface-soft)' : 'transparent'),
                      cursor: 'pointer',
                      transition: 'background 0.15s ease'
                    }}
                    onClick={() => {
                      setSelectedInboxId(em.id);
                      setIsReplying(false);
                      if (em.unread) {
                        markEmailAsRead(em.id);
                        showToast(`Opened email from ${(em.from || 'Sender').split('<')[0].trim()}. Unread count decreased (-1).`);
                      }
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        {em.unread && (
                          <span
                            title="Unread"
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              backgroundColor: 'var(--primary)',
                              display: 'inline-block',
                              flexShrink: 0
                            }}
                          />
                        )}
                        <span style={{
                          fontSize: '0.8125rem',
                          fontWeight: em.unread ? 800 : 600,
                          color: em.unread ? 'var(--text-main)' : 'var(--text-body)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}>
                          {(em.from || 'Unknown').split('<')[0].trim()}
                        </span>
                      </div>
                      <span style={{
                        fontSize: '0.6875rem',
                        color: em.unread ? 'var(--primary)' : 'var(--text-muted)',
                        fontWeight: em.unread ? 700 : 400,
                        flexShrink: 0,
                        marginLeft: 4
                      }}>
                        {em.date}
                      </span>
                    </div>
                    <div style={{
                      fontSize: '0.75rem',
                      fontWeight: em.unread ? 700 : 500,
                      color: em.unread ? 'var(--primary-dark)' : 'var(--primary)',
                      marginBottom: 4,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}>
                      {em.subject}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: em.unread ? 'var(--text-body)' : 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {em.snippet}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* FOLDER 2: SENT LIST */}
          {activeFolder === 'sent' && (
            <div>
              {sentEmails.length === 0 ? (
                <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-subtle)', fontSize: '0.8125rem' }}>
                  No sent emails yet.
                </div>
              ) : (
                sentEmails.map((em) => (
                  <div
                    key={em.id}
                    className={`inbox-thread-item ${selectedSentId === em.id ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedSentId(em.id);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                      <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        To: {em.recipientName || em.to}
                      </span>
                      <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{em.date}</span>
                    </div>
                    <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--success-text)', marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {em.subject}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {em.snippet}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* FOLDER 3: DRAFTS LIST */}
          {activeFolder === 'drafts' && (
            <div>
              {draftsList.length === 0 ? (
                <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-subtle)', fontSize: '0.8125rem' }}>
                  No drafts saved.
                </div>
              ) : (
                draftsList.map((dr) => (
                  <div
                    key={dr.id}
                    className={`inbox-thread-item ${selectedDraftId === dr.id ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedDraftId(dr.id);
                      setDraftSubject(dr.subject);
                      setDraftBody(dr.body);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                      <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--warning-text)' }}>
                        [Draft] {dr.recipientName || dr.to}
                      </span>
                      <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{(dr.date || '').split(',')[0]}</span>
                    </div>
                    <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {dr.subject || '(No subject)'}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {dr.snippet}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* FOLDER 4: TEMPLATES LIST */}
          {activeFolder === 'templates' && (
            <div>
              {salesTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className={`inbox-thread-item ${selectedTemplateId === tpl.id ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedTemplateId(tpl.id);
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 }}>
                    <span style={{
                      fontSize: '0.6875rem',
                      fontWeight: 700,
                      padding: '2px 6px',
                      borderRadius: 4,
                      background: tpl.badgeBg,
                      color: tpl.badgeColor,
                      textTransform: 'uppercase'
                    }}>
                      {tpl.category}
                    </span>
                    <span style={{ fontSize: '0.6875rem', color: 'var(--text-subtle)' }}>
                      {tpl.mergeTags.length} tags
                    </span>
                  </div>
                  <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: 2 }}>
                    {tpl.title}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--primary)', fontWeight: 600, marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {tpl.subject}
                  </div>
                  <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {tpl.snippet}
                  </div>
                </div>
              ))}
            </div>
          )}

        </div>

        {/* ========================================================
            PANE 3: READING PANE & TEMPLATE INSPECTOR
           ======================================================== */}
        <div className="inbox-reading-pane">

          {/* ----------------------------------------------------
              VIEW A: INBOX READING PANE
             ---------------------------------------------------- */}
          {activeFolder === 'inbox' && !currentInboxEmail && (
            <div style={{ padding: '4rem 2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              <Inbox size={48} style={{ opacity: 0.3, margin: '0 auto 1rem auto' }} />
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
                {inboxEmails.length === 0 ? 'Your Inbox is Clean' : 'No Email Selected'}
              </h3>
              <p style={{ fontSize: '0.85rem', maxWidth: 420, margin: '0 auto', lineHeight: 1.5 }}>
                {inboxEmails.length === 0
                  ? 'All incoming customer messages, leads inquiries, and autonomous alerts will arrive here in real time.'
                  : 'Select an email thread from the left to read its full message.'}
              </p>
            </div>
          )}
          {activeFolder === 'inbox' && currentInboxEmail && (
            <div>
              {/* Linked Record Banner */}
              {currentInboxEmail.linkedRecord && (
                <div style={{
                  background: 'var(--primary-light)',
                  border: '1px solid var(--primary-subtle)',
                  borderRadius: 10,
                  padding: '0.75rem 1rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '1.25rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <div style={{ width: 28, height: 28, borderRadius: 6, background: 'var(--primary)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <UserCheck size={16} />
                    </div>
                    <div>
                      <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Linked {currentInboxEmail.linkedRecord.type}: {currentInboxEmail.linkedRecord.name}
                      </div>
                      <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>
                        {currentInboxEmail.linkedRecord.company}
                      </div>
                    </div>
                  </div>

                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => navigate('/leads')}
                  >
                    View Lead <ArrowRight size={13} />
                  </button>
                </div>
              )}

              {/* Message Header */}
              <div style={{ marginBottom: '1.25rem', borderBottom: '1px solid var(--border-default)', paddingBottom: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.5rem' }}>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                    {currentInboxEmail.subject}
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                    {currentInboxEmail.unread ? (
                      <span style={{ fontSize: '0.6875rem', fontWeight: 700, background: 'var(--primary-light)', color: 'var(--primary)', padding: '3px 8px', borderRadius: 6 }}>
                        ● Unread
                      </span>
                    ) : (
                      <button
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: '0.6875rem', padding: '3px 8px', height: 26 }}
                        onClick={() => {
                          markEmailAsUnread(currentInboxEmail.id);
                          showToast('Email marked as unread. Badge count went up (+1).');
                        }}
                        title="Mark this email as unread to test badge count increase"
                      >
                        <Mail size={12} />
                        <span>Mark Unread (+1)</span>
                      </button>
                    )}
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: '0.6875rem', padding: '3px 8px', height: 26, color: 'var(--danger-text)' }}
                      onClick={() => {
                        deleteEmail(currentInboxEmail.id);
                        showToast('Email removed from inbox.');
                      }}
                      title="Delete email"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ fontSize: '0.8125rem' }}>
                    <strong style={{ color: 'var(--text-main)' }}>From:</strong> {currentInboxEmail.from}
                  </div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{currentInboxEmail.date}</span>
                </div>
              </div>

              {/* Message Body */}
              <div style={{ fontSize: '0.875rem', lineHeight: 1.7, color: 'var(--text-body)', whiteSpace: 'pre-line', marginBottom: '1.5rem' }}>
                {currentInboxEmail.body}
              </div>

              {/* Reply Section */}
              <div style={{ borderTop: '1px solid var(--border-default)', paddingTop: '1.25rem' }}>
                {!isReplying ? (
                  <div style={{ display: 'flex', gap: '0.75rem' }}>
                    <button className="btn btn-primary" onClick={() => setIsReplying(true)}>
                      <Reply size={15} />
                      <span>Reply</span>
                    </button>
                    <button className="btn btn-sparkle" onClick={handleSmartReply}>
                      <Sparkles size={15} />
                      <span>Dakini Smart Reply</span>
                    </button>
                  </div>
                ) : (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                      <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Draft Response
                      </span>
                      <button className="btn btn-ghost btn-sm" onClick={() => setIsReplying(false)}>
                        Cancel
                      </button>
                    </div>
                    <textarea
                      rows={5}
                      className="input-field"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write your email reply..."
                      style={{ marginBottom: '0.75rem', fontFamily: 'inherit' }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                      <button
                        className="btn btn-primary"
                        onClick={() => {
                          showToast("Email dispatched through connected Google Workspace mailbox!");
                          setIsReplying(false);
                        }}
                      >
                        <Send size={15} />
                        <span>Send Email</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ----------------------------------------------------
              VIEW B: SENT READING PANE
             ---------------------------------------------------- */}
          {activeFolder === 'sent' && !currentSentEmail && (
            <div style={{ padding: '4rem 2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              <Send size={48} style={{ opacity: 0.3, margin: '0 auto 1rem auto' }} />
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
                No Sent Emails
              </h3>
              <p style={{ fontSize: '0.85rem', maxWidth: 420, margin: '0 auto', lineHeight: 1.5 }}>
                Outgoing proposals, messages, and responses dispatched to leads will appear here.
              </p>
            </div>
          )}
          {activeFolder === 'sent' && currentSentEmail && (
            <div>
              {/* Linked Record Banner */}
              {currentSentEmail.linkedRecord && (
                <div style={{
                  background: 'var(--surface-soft)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 10,
                  padding: '0.75rem 1rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '1.25rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <div style={{ width: 28, height: 28, borderRadius: 6, background: '#059669', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Send size={15} />
                    </div>
                    <div>
                      <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Linked {currentSentEmail.linkedRecord.type}: {currentSentEmail.linkedRecord.name}
                      </div>
                      <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>
                        {currentSentEmail.linkedRecord.company}
                      </div>
                    </div>
                  </div>

                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => navigate('/deals')}
                  >
                    View CRM Record <ArrowRight size={13} />
                  </button>
                </div>
              )}

              {/* Sent Status Badge */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: 'var(--success-text-dark)',
                  background: 'var(--success-bg)',
                  padding: '3px 8px',
                  borderRadius: 6
                }}>
                  <CheckCheck size={14} color="var(--success-text)" />
                  {currentSentEmail.status}
                </span>

                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  {currentSentEmail.date}
                </span>
              </div>

              {/* Message Header */}
              <div style={{ marginBottom: '1.25rem', borderBottom: '1px solid var(--border-default)', paddingBottom: '1rem' }}>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
                  {currentSentEmail.subject}
                </h2>
                <div style={{ fontSize: '0.8125rem', color: 'var(--text-body)' }}>
                  <strong>To:</strong> {currentSentEmail.to}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                  <strong>From:</strong> {currentUser?.name || 'Elena Rostova'} &lt;{currentUser?.email || 'elena.rostova@dakini.ai'}&gt;
                </div>
              </div>

              {/* Message Body */}
              <div style={{ fontSize: '0.875rem', lineHeight: 1.7, color: 'var(--text-body)', whiteSpace: 'pre-line', marginBottom: '1.5rem' }}>
                {currentSentEmail.body}
              </div>

              {/* Actions */}
              <div style={{ borderTop: '1px solid var(--border-default)', paddingTop: '1.25rem', display: 'flex', gap: '0.75rem' }}>
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    handleUseTemplateAsDraft({
                      title: "Follow-up",
                      subject: `Follow-up: ${currentSentEmail.subject}`,
                      body: `Hi ${currentSentEmail.recipientName.split(' ')[0]},\n\nJust wanted to follow up on my previous note below...\n\nBest regards,\n${currentUser?.name || 'Elena Rostova'}`
                    });
                  }}
                >
                  <Reply size={15} />
                  <span>Send Follow-Up</span>
                </button>
              </div>
            </div>
          )}

          {/* ----------------------------------------------------
              VIEW C: DRAFTS EDITOR PANE
             ---------------------------------------------------- */}
          {activeFolder === 'drafts' && !currentDraft && (
            <div style={{ padding: '4rem 2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              <FileText size={48} style={{ opacity: 0.3, margin: '0 auto 1rem auto' }} />
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
                No Drafts Saved
              </h3>
              <p style={{ fontSize: '0.85rem', maxWidth: 420, margin: '0 auto', lineHeight: 1.5 }}>
                Unsent messages and in-progress replies will be safely retained here.
              </p>
            </div>
          )}
          {activeFolder === 'drafts' && currentDraft && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span className="badge badge-amber">Draft Autosaved</span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{currentDraft.date}</span>
                </div>

                <button
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--danger-text)' }}
                  onClick={() => {
                    setDraftsList(draftsList.filter((d) => d.id !== currentDraft.id));
                    showToast("Draft deleted.");
                  }}
                >
                  <Trash2 size={14} />
                  <span>Discard</span>
                </button>
              </div>

              {/* Recipient Input */}
              <div style={{ marginBottom: '0.75rem' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 3 }}>
                  To:
                </label>
                <input
                  type="text"
                  className="input-field"
                  defaultValue={currentDraft.to}
                  placeholder="recipient@company.com"
                />
              </div>

              {/* Subject Input */}
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 3 }}>
                  Subject:
                </label>
                <input
                  type="text"
                  className="input-field"
                  value={draftSubject}
                  onChange={(e) => setDraftSubject(e.target.value)}
                  placeholder="Email Subject Line"
                />
              </div>

              {/* Body Textarea */}
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 3 }}>
                  Email Body:
                </label>
                <textarea
                  rows={10}
                  className="input-field"
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  style={{ fontFamily: 'inherit', lineHeight: 1.6 }}
                />
              </div>

              {/* Draft Actions */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--border-default)', paddingTop: '1rem' }}>
                <button
                  className="btn btn-sparkle"
                  onClick={() => {
                    setDraftBody(prev => `${prev}\n\nP.S. Let me know if you would like me to configure an enterprise pilot sandbox for your team.`);
                    showToast("AI Copilot added closing proposal hook!");
                  }}
                >
                  <Sparkles size={14} />
                  <span>Dakini AI Enhance</span>
                </button>

                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    className="btn btn-secondary"
                    onClick={() => showToast("Draft saved locally.")}
                  >
                    Save Draft
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      showToast("Draft dispatched successfully via Google Workspace!");
                      setDraftsList(draftsList.filter((d) => d.id !== currentDraft.id));
                    }}
                  >
                    <Send size={15} />
                    <span>Send Email Now</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ----------------------------------------------------
              VIEW D: TEMPLATES WORKSPACE & INTERACTIVE PREVIEW
             ---------------------------------------------------- */}
          {activeFolder === 'templates' && currentTemplate && (
            <div>
              {/* Template Category & Title Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                  <span style={{
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: 6,
                    background: currentTemplate.badgeBg,
                    color: currentTemplate.badgeColor,
                    textTransform: 'uppercase'
                  }}>
                    {currentTemplate.category}
                  </span>
                  <span style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    color: 'var(--success-text)',
                    background: 'var(--success-bg)',
                    border: '1px solid var(--success-border)',
                    padding: '2px 8px',
                    borderRadius: 6,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 3
                  }}>
                    <Check size={12} />
                    Sales Approved
                  </span>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={handleCopyTemplate}
                    style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                  >
                    <Copy size={14} />
                    <span>Copy Template</span>
                  </button>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => handleUseTemplateAsDraft(currentTemplate)}
                    style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                  >
                    <Send size={14} />
                    <span>Use In New Email</span>
                  </button>
                </div>
              </div>

              <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
                {currentTemplate.title}
              </h2>

              {/* Subject Line Pill */}
              <div style={{
                background: 'var(--surface-soft)',
                border: '1px solid var(--border-default)',
                borderRadius: 8,
                padding: '0.65rem 0.85rem',
                fontSize: '0.8125rem',
                marginBottom: '1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <strong style={{ color: 'var(--text-main)' }}>Subject:</strong>
                <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
                  {renderTemplateText(currentTemplate.subject)}
                </span>
              </div>

              {/* Interactive Merge Variable Playground */}
              <div style={{
                background: 'var(--primary-light)',
                border: '1px solid var(--primary-subtle)',
                borderRadius: 10,
                padding: '0.85rem 1rem',
                marginBottom: '1.25rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--primary-dark)', fontWeight: 700, fontSize: '0.8125rem', marginBottom: '0.5rem' }}>
                  <Sliders size={14} />
                  <span>Customize Template Merge Variables (Live Preview)</span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.65rem' }}>
                  <div>
                    <label style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 2 }}>
                      &#123;&#123;first_name&#125;&#125;
                    </label>
                    <input
                      type="text"
                      className="input-field"
                      style={{ padding: '0.35rem 0.5rem', fontSize: '0.75rem', background: 'var(--bg-card)' }}
                      value={templateVars.first_name}
                      onChange={(e) => setTemplateVars({ ...templateVars, first_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 2 }}>
                      &#123;&#123;company&#125;&#125;
                    </label>
                    <input
                      type="text"
                      className="input-field"
                      style={{ padding: '0.35rem 0.5rem', fontSize: '0.75rem', background: 'var(--bg-card)' }}
                      value={templateVars.company}
                      onChange={(e) => setTemplateVars({ ...templateVars, company: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-body)', display: 'block', marginBottom: 2 }}>
                      &#123;&#123;user_name&#125;&#125;
                    </label>
                    <input
                      type="text"
                      className="input-field"
                      style={{ padding: '0.35rem 0.5rem', fontSize: '0.75rem', background: 'var(--bg-card)' }}
                      value={currentUser?.name || templateVars.user_name}
                      onChange={(e) => setTemplateVars({ ...templateVars, user_name: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              {/* Rendered Template Body */}
              <div style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border-default)',
                borderRadius: 10,
                padding: '1.25rem',
                fontSize: '0.875rem',
                lineHeight: 1.7,
                color: 'var(--text-main)',
                whiteSpace: 'pre-line',
                boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.02)'
              }}>
                {renderTemplateText(currentTemplate.body)}
              </div>
            </div>
          )}

        </div>

      </div>
    </div>
  );
}
