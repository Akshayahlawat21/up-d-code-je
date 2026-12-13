import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import dakiniLogoImg from '../assets/dakini-logo.png';
import {
  ArrowRight,
  PhoneCall,
  PhoneForwarded,
  Sparkles,
  Bot,
  Zap,
  Globe,
  CheckCircle2,
  Layers,
  ShieldCheck,
  Building2,
  Workflow,
  ChevronRight,
  UserCheck,
  X,
  TrendingUp,
  Clock,
  BarChart3,
  MessageSquare,
  Plus,
  RefreshCw,
  PhoneIncoming,
  Calendar,
  CalendarClock,
  CheckSquare,
  StopCircle,
  Menu
} from 'lucide-react';

export default function LandingPage() {
  // Mobile Nav State
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // ---------------------------------------------------------------------------
  // 1. HERO & PRODUCT SHOWCASE STATE (Live CRM Pipeline Sandbox)
  // ---------------------------------------------------------------------------
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'high' | 'nurture' | 'closed'
  const [selectedLead, setSelectedLead] = useState('lead_1');
  const [simulatedLeads, setSimulatedLeads] = useState([
    {
      id: 'lead_1',
      name: 'Aarav Mehta',
      company: 'Enterprise Cloud Corp',
      phone: '+91 98000 00000',
      source: 'Meta Lead Ads',
      owner: 'Priya Nair (Enterprise Team)',
      budget: 125000,
      rating: 'HIGH',
      score: 92,
      statusDetail: 'Call Agent Synced (3m 42s)',
      stage: 'Qualified Proposal',
      intent: 'Evaluating 250-seat CRM rollout with unified pipeline, tasks, and batch outbound calling.',
      objections: 'Requires 3-tier Owner / Manager / Salesperson role isolation.',
      nextTask: 'Send enterprise proposal & schedule review (Tomorrow 11:00 AM)'
    },
    {
      id: 'lead_2',
      name: 'Sarah Jenkins',
      company: 'Apex Marketing Labs',
      phone: '+1 (555) 019-2834',
      source: 'CSV Bulk Import',
      owner: 'Rohan Das (SMB Team)',
      budget: 24000,
      rating: 'LOW',
      score: 48,
      statusDetail: 'Follow-Up Task Due in 3d',
      stage: 'Discovery',
      intent: 'Exploring CRM contact management and automated email inbox tracking.',
      objections: 'Prefers quarterly billing for initial 10-user pilot.',
      nextTask: 'Share Growth plan breakdown via CRM Inbox'
    },
    {
      id: 'lead_3',
      name: 'Rajesh Kumar',
      company: 'Omni Retail Technologies',
      phone: '+91 91000 00000',
      source: 'Meta Lead Ads',
      owner: 'Vikram Singh (Key Accounts)',
      budget: 250000,
      rating: 'VIP PRIORITY',
      score: 96,
      statusDetail: 'Converted → Account & Deal',
      stage: 'Closed Won',
      intent: 'Consolidating leads, deal pipelines, softphone calls, and Dakini Call Agent batches in one CRM.',
      objections: 'None; contract executed and onboarding checklist created.',
      nextTask: 'Kickoff workspace & team onboarding call'
    }
  ]);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simCountdown, setSimCountdown] = useState(0);

  // Trigger interactive "Simulate Inbound Lead"
  const handleSimulateInboundLead = () => {
    if (isSimulating) return;
    setIsSimulating(true);
    setSimCountdown(2);

    const timer = setInterval(() => {
      setSimCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          const newLead = {
            id: `lead_${Date.now()}`,
            name: 'Ananya Sharma',
            company: 'FinEdge Logistics',
            phone: '+91 99000 00000',
            source: 'Meta Ads (Instagram)',
            owner: 'Priya Nair (Enterprise Team)',
            budget: 180000,
            rating: 'HIGH',
            score: 90,
            statusDetail: 'Captured & Assigned to Team',
            stage: 'New Lead ➔ Assigned',
            intent: 'Needs Meta Lead Ads sync, Kanban deal stages, and Dakini Call Agent follow-up batches.',
            objections: 'Needs confirmation on manager-level team visibility.',
            nextTask: 'Queue in Q4 Outbound Call Agent batch'
          };
          setSimulatedLeads((prevLeads) => [newLead, ...prevLeads]);
          setSelectedLead(newLead.id);
          setIsSimulating(false);
          return 0;
        }
        return prev - 1;
      });
    }, 800);
  };

  const activeLeadData = simulatedLeads.find((l) => l.id === selectedLead) || simulatedLeads[0];

  const filteredLeads = simulatedLeads.filter((l) => {
    if (filterMode === 'high') return l.rating.includes('HIGH') || l.rating.includes('VIP');
    if (filterMode === 'nurture') return l.rating.includes('LOW');
    if (filterMode === 'closed') return l.stage.includes('Closed') || l.stage.includes('Proposal');
    return true;
  });

  // ---------------------------------------------------------------------------
  // 2. DAKINI CALL AGENT BATCH SIMULATOR STATE (Matches AICallingPage.jsx)
  // ---------------------------------------------------------------------------
  const [selectedBatchId, setSelectedBatchId] = useState('meta_followup');
  const [batchStatus, setBatchStatus] = useState('idle'); // 'idle' | 'scheduled' | 'running' | 'completed' | 'stopped'
  const [batchProgress, setBatchProgress] = useState(0);
  const [showCallAnalysis, setShowCallAnalysis] = useState(false);

  const callAgentBatches = {
    meta_followup: {
      title: 'Meta Lead Ads — Same-Day Follow-Up',
      badge: '18 Leads Queued',
      scheduleWindow: 'Today, 04:30 PM IST',
      totalCalls: 18,
      calls: [
        { lead: 'Ananya Sharma', company: 'FinEdge Logistics', status: 'Completed', duration: '2m 14s', outcome: 'Interested • Demo Requested' },
        { lead: 'Aarav Mehta', company: 'Enterprise Cloud Corp', status: 'Completed', duration: '3m 42s', outcome: 'Qualified • Budget Confirmed' },
        { lead: 'Karan Kapoor', company: 'Kestrel Systems', status: 'Completed', duration: '1m 48s', outcome: 'Callback Tomorrow 11 AM' }
      ],
      analysis: {
        sentiment: 'Positive (0.89)',
        summary: 'Prospects confirmed Q4 budget allocation for a 40-seat CRM deployment and requested Meta Ads + Call History sync walkthrough.',
        buyingSignals: 'Decision maker engaged; active timeline within 14 days.',
        crmSync: 'Transcript archived to Call History • Follow-up Task created • Lead score updated (+18)'
      }
    },
    renewal_check: {
      title: 'Pipeline Stale Deals — Re-Engagement',
      badge: '12 Leads Queued',
      scheduleWindow: 'Tomorrow, 10:00 AM IST',
      totalCalls: 12,
      calls: [
        { lead: 'Meera Sundaram', company: 'Apex Supply Chains', status: 'Completed', duration: '2m 51s', outcome: 'Re-opened • Proposal Review' },
        { lead: 'Rohan Malhotra', company: 'Vertex Realty', status: 'Completed', duration: '1m 32s', outcome: 'Site Visit Rescheduled' },
        { lead: 'Neha Verma', company: 'Orbit Health', status: 'Completed', duration: '2m 05s', outcome: 'Requested Updated Quote' }
      ],
      analysis: {
        sentiment: 'Warm / Re-engaged (0.78)',
        summary: 'Deals stalled in Discovery for 14+ days confirmed renewed interest after pricing tier clarification.',
        buyingSignals: 'Requested revised annual quote and Calendar invite for Friday.',
        crmSync: 'Deal stage moved to Proposal • Gemini summary pinned to Deal timeline'
      }
    }
  };

  const handleDispatchBatch = () => {
    setShowCallAnalysis(false);
    setBatchProgress(1);
    setBatchStatus('running');
  };

  const handleScheduleBatch = () => {
    setShowCallAnalysis(false);
    setBatchProgress(0);
    setBatchStatus('scheduled');
  };

  const handleStopBatch = () => {
    setBatchStatus('stopped');
  };

  const handleResetBatch = () => {
    setBatchStatus('idle');
    setBatchProgress(0);
    setShowCallAnalysis(false);
  };

  useEffect(() => {
    let timer;
    if (batchStatus === 'running') {
      timer = setInterval(() => {
        setBatchProgress((prev) => {
          if (prev >= 3) {
            setBatchStatus('completed');
            clearInterval(timer);
            return 3;
          }
          return prev + 1;
        });
      }, 950);
    }
    return () => clearInterval(timer);
  }, [batchStatus]);

  // ---------------------------------------------------------------------------
  // 3. DAG WORKFLOW VISUAL SIMULATOR STATE
  // ---------------------------------------------------------------------------
  const [selectedDagNode, setSelectedDagNode] = useState('node_condition');
  const [dagThreshold, setDagThreshold] = useState(100000);

  // ---------------------------------------------------------------------------
  // 4. INTERACTIVE INDUSTRY VERTICALS STATE
  // ---------------------------------------------------------------------------
  const [activeVerticalTab, setActiveVerticalTab] = useState('real_estate');
  const industryVerticals = {
    real_estate: {
      name: 'Real Estate',
      tag: 'Real Estate & Property Advisory',
      headline: 'Every property inquiry tracked from ad click to site visit.',
      subhead: 'Capture Facebook & Instagram property leads, route by project territory to sales teams, and run Dakini Call Agent follow-up batches.',
      crmWorkflow: 'Meta Lead Form → Territory Team Assignment → Site Visit Task & Calendar Sync',
      callAgentUse: 'Schedule Dakini Call Agent batches for weekend site-visit confirmations and sync call transcripts straight to the lead record.',
      outcome: 'Zero Missed Inquiries & Full Rep Accountability'
    },
    b2b_sales: {
      name: 'B2B Sales',
      tag: 'B2B Technology & High-Velocity SaaS',
      headline: 'Structured multi-pipeline deals with executive forecasting.',
      subhead: 'Move leads through Discovery, Proposal, and Negotiation with atomic Account/Contact/Deal conversion and quota pacing.',
      crmWorkflow: 'Lead Scoring → Atomic Lead Conversion → Weighted Kanban Pipeline & Rep Targets',
      callAgentUse: 'Dispatch Dakini Call Agent for outbound demo qualification and run Gemini Call Analysis to log budget, timeline, and blockers.',
      outcome: 'Clean Pipeline Hygiene & Faster Deal Velocity'
    },
    healthcare: {
      name: 'Healthcare',
      tag: 'Specialty Clinics & Care Networks',
      headline: 'Centralized patient inquiries, scheduling, and follow-up.',
      subhead: 'Manage consultation requests, assign care coordinators with strict role permissions, and track every touchpoint in one inbox.',
      crmWorkflow: 'Patient Inquiry → Coordinator Task Queue → Calendar Slot & Reminder Tracking',
      callAgentUse: 'Run scheduled Dakini Call Agent confirmation batches before clinic days and review call outcomes in Call History.',
      outcome: 'Higher Appointment Attendance & Zero Spreadsheet Chaos'
    },
    ecommerce: {
      name: 'E-Commerce',
      tag: 'D2C Brands & Wholesale Distribution',
      headline: 'Turn high-volume buyer inquiries into repeat accounts.',
      subhead: 'Import bulk buyer lists with automatic duplicate protection, manage wholesale accounts, and monitor team conversion targets.',
      crmWorkflow: 'CSV / Ad Capture → Deduplicated Lead Pool → Account & Repeat Deal Tracking',
      callAgentUse: 'Trigger Dakini Call Agent batches for high-value cart/order verification and sync call notes to customer profiles.',
      outcome: 'Unified Customer History & Higher Repeat Conversion'
    }
  };

  // ---------------------------------------------------------------------------
  // 5. INTERACTIVE CRM DEPLOYMENT STEPPER STATE
  // ---------------------------------------------------------------------------
  const [activeDeployStep, setActiveDeployStep] = useState(0);
  const deploySteps = [
    {
      num: '01',
      title: 'Capture & Import Leads',
      desc: 'Connect Meta Lead Ads in Settings or bulk-import CSV/Excel sheets with automatic phone and email deduplication.',
      code: `lead_ingestion = {\n  "sources": ["meta_lead_ads", "csv_bulk_import"],\n  "deduplication": "phone_and_email_lock",\n  "auto_campaign_link": True,\n  "status": "ACTIVE"\n}`
    },
    {
      num: '02',
      title: 'Structure Teams & Permissions',
      desc: 'Organize your workspace with 3-tier Role-Based Access Control across Owners, Team Managers, and Salespersons.',
      code: `workspace_governance = {\n  "roles": ["owner", "manager", "salesperson"],\n  "team_scoping": "strict_tenant_rls",\n  "assignment": "manager_and_rep_routing"\n}`
    },
    {
      num: '03',
      title: 'Manage Deals, Tasks & Inbox',
      desc: 'Convert qualified leads into Accounts, Contacts, and Deals atomically while tracking emails, tasks, and softphone calls.',
      code: `pipeline_execution = {\n  "conversion": "atomic_lead_to_account_contact_deal",\n  "views": ["kanban_board", "list_view"],\n  "softphone": "livekit_webrtc_enabled"\n}`
    },
    {
      num: '04',
      title: 'Launch Dakini Call Agent & Gemini BI',
      desc: 'Dispatch or schedule Dakini Call Agent batches from your CRM and inspect Gemini Call Analysis and revenue pacing.',
      code: `dakini_call_agent = {\n  "mode": "batch_dispatch_or_schedule",\n  "call_history_sync": True,\n  "gemini_analysis": ["summary", "intent", "objections"]\n}`
    }
  ];

  return (
    <div
      style={{
        minHeight: '100vh',
        width: '100%',
        backgroundColor: '#F5F4FA',
        color: '#1A1A1E',
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
        overflowX: 'hidden',
        position: 'relative'
      }}
    >
      {/* Styles for Editorial Typography, Lavender Tokens, and Smooth Animations */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400;1,6..72,500&family=JetBrains+Mono:wght@400;500;600&display=swap');
        
        .dakini-serif {
          font-family: 'Newsreader', Georgia, serif;
          letter-spacing: -0.025em;
        }

        .mono-code {
          font-family: 'JetBrains Mono', monospace;
        }

        @keyframes wavePulse {
          0%, 100% { height: 6px; }
          50% { height: 24px; }
        }

        @media (prefers-reduced-motion: reduce) {
          .bar-1, .bar-2, .bar-3, .bar-4, .bar-5, .phone-ringing {
            animation: none !important;
          }
        }

        @media (max-width: 860px) {
          .desktop-nav {
            display: none !important;
          }
          .mobile-hamburger {
            display: block !important;
          }
        }

        .bar-1 { animation: wavePulse 1.1s ease-in-out infinite 0.1s; }
        .bar-2 { animation: wavePulse 1.1s ease-in-out infinite 0.3s; }
        .bar-3 { animation: wavePulse 1.1s ease-in-out infinite 0.5s; }
        .bar-4 { animation: wavePulse 1.1s ease-in-out infinite 0.2s; }
        .bar-5 { animation: wavePulse 1.1s ease-in-out infinite 0.4s; }

        .brand-logo-img {
          width: 32px !important;
          height: 32px !important;
          object-fit: contain !important;
          display: inline-block;
          flex-shrink: 0;
          transition: transform 0.35s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .brand-logo-img:hover {
          transform: scale(1.08) rotate(3deg);
        }

        .dakini-card {
          background: #FFFFFF;
          border: 1px solid #E7E2EF;
          border-radius: 20px;
          transition: border-color 0.2s ease, box-shadow 0.25s ease;
        }
        .dakini-card:hover {
          border-color: #C5B9E8;
          box-shadow: 0 20px 40px -12px rgba(88, 28, 135, 0.07);
        }

        .interactive-row {
          cursor: pointer;
          transition: background 0.15s ease;
        }
        .interactive-row:hover {
          background: #F7F6FB !important;
        }
        .interactive-row.selected {
          background: #F5F3FF !important;
          border-left: 3px solid #635496;
        }

        .lavender-pill-button {
          background: #635496;
          color: #FFFFFF;
          transition: background 0.2s ease, transform 0.15s ease, box-shadow 0.2s ease;
        }
        .lavender-pill-button:hover {
          background: #581C87;
          transform: translateY(-1px);
          box-shadow: 0 8px 20px -4px rgba(88, 28, 135, 0.3);
        }

        .lavender-ghost-button {
          background: transparent;
          color: #635E6D;
          transition: color 0.15s ease, background 0.15s ease;
        }
        .lavender-ghost-button:hover {
          color: #1A1A1E;
          background: rgba(227, 221, 240, 0.4);
        }
      `}</style>

      {/* ========================================================================= */}
      {/* 1. STICKY FIXED EDITORIAL NAVBAR (As in dakini-ai.com)                    */}
      {/* ========================================================================= */}
      <div
        style={{
          position: 'fixed',
          top: 14,
          left: 0,
          right: 0,
          zIndex: 9999,
          padding: '0 1rem',
          maxWidth: 1100,
          margin: '0 auto',
          pointerEvents: 'none'
        }}
      >
        <header
          style={{
            pointerEvents: 'auto',
            background: 'rgba(255, 255, 255, 0.88)',
            backdropFilter: 'blur(28px) saturate(1.8)',
            WebkitBackdropFilter: 'blur(28px) saturate(1.8)',
            border: '1px solid rgba(231, 226, 239, 0.85)',
            borderRadius: 9999,
            padding: '0.6rem 1.4rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 20px 48px -12px rgba(32, 18, 54, 0.1), 0 4px 16px -2px rgba(32, 18, 54, 0.04), inset 0 1.5px 1px 0 rgba(255, 255, 255, 0.8)'
          }}
        >
          {/* Brand Logo with Official Dakini Logo Image */}
          <Link
            to="/"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.65rem',
              textDecoration: 'none',
              color: '#1A1A1E',
              whiteSpace: 'nowrap',
              flexShrink: 0
            }}
          >
            <img
              src={dakiniLogoImg}
              alt="Dakini AI Logo"
              className="brand-logo-img"
              style={{
                width: 32,
                height: 32,
                objectFit: 'contain',
                display: 'inline-block',
                flexShrink: 0
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <span style={{ fontSize: '1.15rem', fontWeight: 800, letterSpacing: '-0.03em', color: '#1A1A1E' }}>
                Dakini AI
              </span>
              <span
                style={{
                  fontSize: '0.62rem',
                  fontWeight: 800,
                  background: '#E3DDF0',
                  color: '#581C87',
                  padding: '0.12rem 0.45rem',
                  borderRadius: 6,
                  letterSpacing: '0.04em'
                }}
              >
                CRM
              </span>
            </div>
          </Link>

          {/* Desktop Nav Items */}
          <nav
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '1.5rem',
              fontSize: '0.84rem',
              fontWeight: 650,
              color: '#635E6D',
              whiteSpace: 'nowrap'
            }}
            className="desktop-nav"
          >
            <a href="#product-showcase" style={{ color: '#635E6D', textDecoration: 'none', whiteSpace: 'nowrap' }} className="nav-link">Platform</a>
            <a href="#crm-flow" style={{ color: '#635E6D', textDecoration: 'none', whiteSpace: 'nowrap' }} className="nav-link">Lead Flow</a>
            <a href="#dakini-call-agent" style={{ color: '#635E6D', textDecoration: 'none', whiteSpace: 'nowrap' }} className="nav-link">Call Agent</a>
            <a href="#dag-builder" style={{ color: '#635E6D', textDecoration: 'none', whiteSpace: 'nowrap' }} className="nav-link">Workflows</a>
            <a href="#industries" style={{ color: '#635E6D', textDecoration: 'none', whiteSpace: 'nowrap' }} className="nav-link">Industries</a>
            <Link to="/pricing" style={{ color: '#635E6D', textDecoration: 'none', whiteSpace: 'nowrap' }} className="nav-link">Pricing</Link>
          </nav>

          {/* Right Action CTAs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0, whiteSpace: 'nowrap' }}>
            <Link
              to="/login"
              style={{
                fontSize: '0.84rem',
                fontWeight: 650,
                color: '#635E6D',
                textDecoration: 'none',
                padding: '0.4rem 0.85rem',
                borderRadius: 9999,
                whiteSpace: 'nowrap'
              }}
              className="lavender-ghost-button"
            >
              Sign in
            </Link>

            <Link
              to="/signup"
              style={{
                fontSize: '0.84rem',
                fontWeight: 700,
                textDecoration: 'none',
                padding: '0.5rem 1.15rem',
                borderRadius: 9999,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                whiteSpace: 'nowrap'
              }}
              className="lavender-pill-button"
            >
              <span>Start free workspace</span>
              <ArrowRight size={13} />
            </Link>

            {/* Mobile Hamburger Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              style={{
                display: 'none',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                color: '#1A1A1E',
                padding: '0.2rem'
              }}
              className="mobile-hamburger"
              aria-label="Toggle Navigation Menu"
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </header>

        {/* Mobile Dropdown Menu */}
        {mobileMenuOpen && (
          <div
            style={{
              pointerEvents: 'auto',
              marginTop: '0.5rem',
              background: '#FFFFFF',
              border: '1px solid #E7E2EF',
              borderRadius: 20,
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
              boxShadow: '0 10px 25px rgba(88, 28, 135, 0.1)'
            }}
          >
            <a href="#product-showcase" onClick={() => setMobileMenuOpen(false)} style={{ color: '#1A1A1E', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>CRM Platform</a>
            <a href="#crm-flow" onClick={() => setMobileMenuOpen(false)} style={{ color: '#1A1A1E', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>Lead Flow</a>
            <a href="#dakini-call-agent" onClick={() => setMobileMenuOpen(false)} style={{ color: '#1A1A1E', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>Dakini Call Agent</a>
            <a href="#crm-capabilities" onClick={() => setMobileMenuOpen(false)} style={{ color: '#1A1A1E', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>Capabilities</a>
            <a href="#dag-builder" onClick={() => setMobileMenuOpen(false)} style={{ color: '#1A1A1E', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>Workflows</a>
            <Link to="/pricing" onClick={() => setMobileMenuOpen(false)} style={{ color: '#1A1A1E', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>Pricing</Link>
            <div style={{ height: 1, background: '#E7E2EF', margin: '0.35rem 0' }} />
            <Link to="/login" onClick={() => setMobileMenuOpen(false)} style={{ color: '#635E6D', textDecoration: 'none', fontWeight: 600, fontSize: '0.9rem' }}>Sign In</Link>
            <Link to="/signup" onClick={() => setMobileMenuOpen(false)} style={{ background: '#635496', color: '#FFFFFF', textDecoration: 'none', fontWeight: 700, padding: '0.65rem 1rem', borderRadius: 10, textAlign: 'center', fontSize: '0.9rem' }}>
              Start free workspace
            </Link>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* SECTION 01 — HERO (Editorial Newsreader Headline & Calm Lavender Tone)    */}
      {/* ========================================================================= */}
      <section
        style={{
          position: 'relative',
          padding: '6.5rem 1.5rem 3.5rem',
          maxWidth: 1180,
          margin: '0 auto',
          textAlign: 'center'
        }}
      >
        {/* Subtle Ambient Lavender Background Glow */}
        <div
          style={{
            position: 'absolute',
            top: '0%',
            left: '50%',
            transform: 'translateX(-50%)',
            width: '920px',
            maxWidth: '96vw',
            height: '420px',
            background: 'radial-gradient(ellipse 70% 50% at 50% 30%, rgba(227, 221, 240, 0.6) 0%, rgba(245, 244, 250, 0.1) 70%, transparent 100%)',
            pointerEvents: 'none',
            zIndex: 0
          }}
        />

        <div style={{ position: 'relative', zIndex: 10 }}>
          {/* Eyebrow Badge */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.55rem',
              background: '#FFFFFF',
              border: '1px solid #E7E2EF',
              borderRadius: 9999,
              padding: '0.32rem 1rem',
              fontSize: '0.76rem',
              fontWeight: 750,
              color: '#581C87',
              marginBottom: '1.75rem',
              boxShadow: '0 2px 6px rgba(99, 84, 150, 0.04)'
            }}
          >
            <span
              style={{
                background: '#E3DDF0',
                color: '#581C87',
                fontSize: '0.65rem',
                fontWeight: 800,
                padding: '0.12rem 0.5rem',
                borderRadius: 9999
              }}
            >
              DAKINI CRM
            </span>
            <span>Revenue Operations, Pipeline &amp; Call Agent Platform</span>
          </div>

          {/* Editorial Headline */}
          <h1
            style={{
              fontSize: 'clamp(2.5rem, 5.2vw, 4.2rem)',
              lineHeight: 1.1,
              letterSpacing: '-0.025em',
              color: '#1A1A1E',
              margin: '0 auto 1.5rem',
              maxWidth: 920,
              fontWeight: 500
            }}
          >
            The CRM built to{' '}
            <span
              className="dakini-serif"
              style={{
                fontStyle: 'italic',
                color: '#581C87',
                fontWeight: 400
              }}
            >
              capture, manage, and close every lead.
            </span>
          </h1>

          {/* Supporting Copy */}
          <p
            style={{
              fontSize: 'clamp(1rem, 1.6vw, 1.15rem)',
              lineHeight: 1.65,
              color: '#635E6D',
              maxWidth: 740,
              margin: '0 auto 2.5rem',
              fontWeight: 400
            }}
          >
            Unify Meta Lead Ads capture, multi-pipeline deals, team role governance, tasks, unified inbox, and built-in Dakini Call Agent batch outreach — all in one multi-tenant sales workspace.
          </p>

          {/* Actions: Primary CTA + Secondary CTA + Call Agent Anchor */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '1rem',
              flexWrap: 'wrap',
              marginBottom: '3rem'
            }}
          >
            <Link
              to="/signup"
              className="lavender-pill-button"
              style={{
                padding: '0.85rem 1.85rem',
                borderRadius: 9999,
                fontSize: '0.92rem',
                fontWeight: 750,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem'
              }}
            >
              <span>Start free workspace</span>
              <ArrowRight size={15} />
            </Link>

            <a
              href="#product-showcase"
              style={{
                background: '#FFFFFF',
                color: '#1A1A1E',
                border: '1px solid #E7E2EF',
                padding: '0.85rem 1.6rem',
                borderRadius: 9999,
                fontSize: '0.92rem',
                fontWeight: 650,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem'
              }}
              className="lavender-ghost-button"
            >
              <span>Explore CRM platform</span>
              <ChevronRight size={15} color="#8874C5" />
            </a>

            <a
              href="#dakini-call-agent"
              style={{
                background: 'transparent',
                color: '#635496',
                padding: '0.85rem 1.25rem',
                fontSize: '0.88rem',
                fontWeight: 700,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem'
              }}
            >
              <PhoneForwarded size={14} color="#635496" />
              <span>See Dakini Call Agent</span>
            </a>
          </div>

          {/* Subtle CRM Capabilities Metrics Ribbon */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '2.5rem',
              flexWrap: 'wrap',
              fontSize: '0.82rem',
              color: '#635E6D',
              fontWeight: 600,
              paddingTop: '0.5rem'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <span className="mono-code" style={{ fontSize: '1rem', fontWeight: 700, color: '#1A1A1E' }}>3-Tier</span>
              <span>Owner, Manager &amp; Rep governance</span>
            </div>
            <div style={{ width: 4, height: 4, borderRadius: '50%', background: '#C5B9E8' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <span className="mono-code" style={{ fontSize: '1rem', fontWeight: 700, color: '#1A1A1E' }}>1-Click</span>
              <span>Atomic Lead → Account &amp; Deal</span>
            </div>
            <div style={{ width: 4, height: 4, borderRadius: '50%', background: '#C5B9E8' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <span className="mono-code" style={{ fontSize: '1rem', fontWeight: 700, color: '#1A1A1E' }}>Built-In</span>
              <span>Dakini Call Agent &amp; Gemini BI</span>
            </div>
          </div>

          {/* Subtext Capabilities Ribbon */}
          <div
            style={{
              textAlign: 'center',
              marginTop: '3rem',
              paddingTop: '1.25rem',
              borderTop: '1px solid #E7E2EF',
              fontSize: '0.68rem',
              fontWeight: 800,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#8874C5'
            }}
          >
            LEADS • ACCOUNTS • CONTACTS • DEALS &amp; PIPELINES • TASKS &amp; CALENDAR • INBOX • DAKINI CALL AGENT
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 02 — PRODUCT SHOWCASE (Live CRM Pipeline Sandbox)                 */}
      {/* ========================================================================= */}
      <section id="product-showcase" style={{ padding: '2rem 1.5rem 5.5rem', maxWidth: 1180, margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
            Live CRM Workspace Preview
          </div>
          <h2 className="dakini-serif" style={{ fontSize: 'clamp(1.9rem, 3.4vw, 2.75rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
            Capture, assign, and move leads across every stage.
          </h2>
          <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 620, margin: '0.6rem auto 0' }}>
            Click any lead row to inspect pipeline stage, team owner, next follow-up task, and Gemini sales intelligence.
          </p>
        </div>

        {/* Mac Window Framing */}
        <div
          className="dakini-card"
          style={{
            overflow: 'hidden',
            boxShadow: '0 20px 50px -15px rgba(99, 84, 150, 0.12), 0 0 1px 1px rgba(231, 226, 239, 0.8)'
          }}
        >
          {/* Top Window Bar */}
          <div
            style={{
              background: '#F7F6FB',
              borderBottom: '1px solid #E7E2EF',
              padding: '0.75rem 1.25rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.75rem'
            }}
          >
            {/* Window Controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#EF4444', display: 'inline-block' }} />
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#F59E0B', display: 'inline-block' }} />
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#35B98E', display: 'inline-block' }} />
              <span style={{ fontSize: '0.76rem', fontWeight: 750, color: '#1A1A1E', marginLeft: '0.35rem' }}>
                Dakini CRM — Active Lead &amp; Deal Pipeline
              </span>
            </div>

            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: '0.35rem' }}>
              {[
                { id: 'all', label: 'All Leads' },
                { id: 'high', label: 'High Intent (₹1L+)' },
                { id: 'nurture', label: 'Nurture Cadence' },
                { id: 'closed', label: 'Closed Won' }
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  style={{
                    background: filterMode === f.id ? '#635496' : '#FFFFFF',
                    color: filterMode === f.id ? '#FFFFFF' : '#635E6D',
                    border: filterMode === f.id ? 'none' : '1px solid #E7E2EF',
                    borderRadius: 8,
                    padding: '0.28rem 0.65rem',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Live CRM Sync Pill */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  background: '#EDE9FE',
                  color: '#581C87',
                  padding: '0.18rem 0.6rem',
                  borderRadius: 9999,
                  fontSize: '0.7rem',
                  fontWeight: 750
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#35B98E' }} />
                <span>Meta Sync &amp; Realtime CDC: ON</span>
              </div>

              <button
                type="button"
                onClick={handleSimulateInboundLead}
                disabled={isSimulating}
                style={{
                  background: isSimulating ? '#EDE9FE' : '#635496',
                  color: isSimulating ? '#581C87' : '#FFFFFF',
                  border: 'none',
                  borderRadius: 8,
                  padding: '0.28rem 0.75rem',
                  fontSize: '0.72rem',
                  fontWeight: 750,
                  cursor: isSimulating ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem'
                }}
              >
                {isSimulating ? (
                  <>
                    <RefreshCw size={12} className="bar-1" />
                    <span>Capturing in {simCountdown}s...</span>
                  </>
                ) : (
                  <>
                    <Plus size={12} />
                    <span>Simulate Meta Lead</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Split View: Live Interactive Table + CRM Lead Inspector */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', minHeight: 350 }}>
            {/* Left: Table */}
            <div style={{ borderRight: '1px solid #E7E2EF', padding: '0.85rem', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                <thead>
                  <tr style={{ background: '#F7F6FB', color: '#635E6D', textAlign: 'left', borderBottom: '1px solid #E7E2EF' }}>
                    <th style={{ padding: '0.55rem 0.75rem', fontWeight: 700 }}>PROSPECT</th>
                    <th style={{ padding: '0.55rem 0.75rem', fontWeight: 700 }}>DEAL VALUE</th>
                    <th style={{ padding: '0.55rem 0.75rem', fontWeight: 700 }}>PRIORITY</th>
                    <th style={{ padding: '0.55rem 0.75rem', fontWeight: 700 }}>CRM STATUS</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLeads.map((lead) => (
                    <tr
                      key={lead.id}
                      onClick={() => setSelectedLead(lead.id)}
                      className={`interactive-row ${selectedLead === lead.id ? 'selected' : ''}`}
                      style={{ borderBottom: '1px solid #F7F6FB' }}
                    >
                      <td style={{ padding: '0.65rem 0.75rem' }}>
                        <div style={{ fontWeight: 750, color: '#1A1A1E' }}>{lead.name}</div>
                        <div style={{ fontSize: '0.68rem', color: '#635E6D' }}>{lead.source} • {lead.company}</div>
                      </td>
                      <td style={{ padding: '0.65rem 0.75rem', fontWeight: 700, color: '#1A1A1E' }}>
                        ₹{lead.budget.toLocaleString()}
                      </td>
                      <td style={{ padding: '0.65rem 0.75rem' }}>
                        <span
                          style={{
                            background: lead.rating.includes('HIGH') || lead.rating.includes('VIP') ? '#E8F8F3' : '#FFF5EB',
                            color: lead.rating.includes('HIGH') || lead.rating.includes('VIP') ? '#228B68' : '#B45309',
                            padding: '0.15rem 0.45rem',
                            borderRadius: 6,
                            fontWeight: 800,
                            fontSize: '0.66rem'
                          }}
                        >
                          {lead.rating}
                        </span>
                      </td>
                      <td style={{ padding: '0.65rem 0.75rem', fontSize: '0.72rem', color: '#635496', fontWeight: 700 }}>
                        {lead.statusDetail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Right: CRM Lead Inspector */}
            <div style={{ padding: '1.25rem', background: '#FDFCFE', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                  <span style={{ fontSize: '0.68rem', fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#635496' }}>
                    CRM Record Inspector
                  </span>
                  <span style={{ fontSize: '0.68rem', background: '#E3DDF0', color: '#581C87', padding: '0.15rem 0.5rem', borderRadius: 6, fontWeight: 750 }}>
                    Stage: {activeLeadData.stage}
                  </span>
                </div>

                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#1A1A1E', margin: '0 0 0.2rem 0' }}>
                  {activeLeadData.name}
                </h3>
                <div style={{ fontSize: '0.75rem', color: '#635E6D', marginBottom: '0.9rem' }}>
                  {activeLeadData.company} • {activeLeadData.phone} • Owner: <b>{activeLeadData.owner}</b>
                </div>

                {/* Gemini Sales & Call Intelligence Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #E7E2EF', borderRadius: 12, padding: '0.85rem', marginBottom: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                    <span style={{ fontSize: '0.7rem', fontWeight: 750, color: '#1A1A1E' }}>GEMINI DEAL &amp; CALL INTELLIGENCE</span>
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#35B98E' }}>
                      Lead Score: {activeLeadData.score}/100
                    </span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#334155', lineHeight: 1.45, marginBottom: '0.45rem' }}>
                    <b>Buyer Requirement:</b> {activeLeadData.intent}
                  </div>
                  <div style={{ fontSize: '0.71rem', color: '#635E6D' }}>
                    <b>Key Constraint / Note:</b> {activeLeadData.objections}
                  </div>
                </div>

                {/* Next CRM Action / Task Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #E7E2EF', borderRadius: 12, padding: '0.7rem 0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                    <div
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 8,
                        background: '#E3DDF0',
                        color: '#581C87',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      <CheckSquare size={14} />
                    </div>
                    <div>
                      <div style={{ fontSize: '0.74rem', fontWeight: 750, color: '#1A1A1E' }}>Next CRM Action</div>
                      <div style={{ fontSize: '0.68rem', color: '#635E6D' }}>{activeLeadData.nextTask}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: '0.85rem', paddingTop: '0.65rem', borderTop: '1px solid #E7E2EF', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono-code" style={{ fontSize: '0.68rem', color: '#635E6D' }}>Lead ID: {activeLeadData.id}</span>
                <Link to="/signup" style={{ fontSize: '0.72rem', fontWeight: 750, color: '#581C87', textDecoration: 'none' }}>
                  Open Full Workspace ➔
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 03 — END-TO-END CRM LEAD LIFECYCLE                                */}
      {/* ========================================================================= */}
      <section id="crm-flow" style={{ padding: '5rem 1.5rem', background: '#F7F6FB', borderTop: '1px solid #E7E2EF', borderBottom: '1px solid #E7E2EF' }}>
        <div style={{ maxWidth: 1140, margin: '0 auto' }}>
          <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
              End-to-End CRM Lifecycle
            </div>
            <h2 className="dakini-serif" style={{ fontSize: 'clamp(2rem, 3.8vw, 2.85rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
              From first lead capture to closed-won revenue.
            </h2>
            <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 640, margin: '0.6rem auto 0' }}>
              Replace fragmented spreadsheets and disconnected dialers with one structured sales pipeline.
            </p>
          </div>

          {/* 6-Step Editorial Horizontal Sequence */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '1rem' }}>
            {[
              { num: '01', title: 'Capture & Import', desc: 'Ingest Meta Lead Ads via webhook or bulk-import CSV/Excel sheets.' },
              { num: '02', title: 'Deduplicate & Score', desc: 'Automatic duplicate detection, campaign tagging, and lead scoring.' },
              { num: '03', title: 'Assign Team & Rep', desc: 'Route leads across Owners, Managers, and Salespersons with role scoping.' },
              { num: '04', title: 'Tasks & Inbox Follow-Up', desc: 'Schedule tasks, sync calendar meetings, and track customer emails.' },
              { num: '05', title: 'Dakini Call Agent', desc: 'Dispatch or schedule AI call batches or call via in-browser softphone.' },
              { num: '06', title: 'Convert & Forecast', desc: 'Atomically convert Leads to Accounts & Deals and track quota pacing.' }
            ].map((step, idx) => (
              <div
                key={idx}
                className="dakini-card"
                style={{
                  padding: '1.4rem 1.15rem',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: 180
                }}
              >
                <div>
                  <span className="mono-code" style={{ fontSize: '0.85rem', fontWeight: 800, color: '#8874C5', display: 'block', marginBottom: '0.65rem' }}>
                    {step.num}
                  </span>
                  <div style={{ fontSize: '0.88rem', fontWeight: 750, color: '#1A1A1E', marginBottom: '0.35rem', lineHeight: 1.3 }}>
                    {step.title}
                  </div>
                </div>
                <div style={{ fontSize: '0.74rem', color: '#635E6D', lineHeight: 1.45 }}>
                  {step.desc}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 04 — DAKINI CALL AGENT (Batch Calling, Scheduling & Call Sync)    */}
      {/* ========================================================================= */}
      <section id="dakini-call-agent" style={{ padding: '5.5rem 1.5rem', maxWidth: 1120, margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '3rem' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
            Built-In CRM Calling Engine
          </div>
          <h2 className="dakini-serif" style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
            Run outbound follow-ups with Dakini Call Agent.
          </h2>
          <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 660, margin: '0.6rem auto 0' }}>
            Dispatch or schedule outbound call batches directly from your CRM leads, monitor live batch status, sync logs to Call History, and trigger Gemini Call Analysis.
          </p>
        </div>

        {/* 4 Core Dakini Call Agent Capabilities */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '1.1rem', marginBottom: '2.5rem' }}>
          {[
            {
              icon: PhoneForwarded,
              title: 'Batch & Single Call Dispatch',
              desc: 'Select qualified leads or entire segments in the CRM and trigger outbound Dakini Call Agent campaigns in one click.'
            },
            {
              icon: CalendarClock,
              title: 'IST Scheduling & Stop Controls',
              desc: 'Schedule batches for exact time windows, monitor Pending, Running, and Completed states, or stop active runs anytime.'
            },
            {
              icon: PhoneCall,
              title: 'Automatic Call History Sync',
              desc: 'Every call duration, status, recording link, and transcript syncs straight into Call History and the Lead timeline.'
            },
            {
              icon: Sparkles,
              title: 'On-Demand Gemini Call Analysis',
              desc: 'Analyze completed calls to extract executive summaries, buyer intent, objections, and next CRM follow-up actions.'
            }
          ].map((cap, i) => {
            const Icon = cap.icon;
            return (
              <div key={i} className="dakini-card" style={{ padding: '1.35rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <div style={{ width: 34, height: 34, borderRadius: 9, background: '#E3DDF0', color: '#581C87', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon size={16} />
                </div>
                <div style={{ fontSize: '0.92rem', fontWeight: 750, color: '#1A1A1E' }}>{cap.title}</div>
                <div style={{ fontSize: '0.77rem', color: '#635E6D', lineHeight: 1.5 }}>{cap.desc}</div>
              </div>
            );
          })}
        </div>

        {/* Interactive Dakini Call Agent Batch Console Preview */}
        <div
          className="dakini-card"
          style={{
            padding: '2.25rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: '2.25rem',
            alignItems: 'start',
            boxShadow: '0 20px 45px -15px rgba(88, 28, 135, 0.08)'
          }}
        >
          {/* Left: Batch Controls */}
          <div>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.75rem', letterSpacing: '0.04em' }}>
              1. Select CRM Lead Batch
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1.5rem' }}>
              {Object.keys(callAgentBatches).map((bKey) => {
                const batch = callAgentBatches[bKey];
                const isSelected = selectedBatchId === bKey;
                return (
                  <button
                    key={bKey}
                    type="button"
                    onClick={() => {
                      setSelectedBatchId(bKey);
                      handleResetBatch();
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '0.9rem 1rem',
                      borderRadius: 12,
                      border: isSelected ? '2px solid #635496' : '1px solid #E7E2EF',
                      background: isSelected ? '#FAF5FF' : '#FFFFFF',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.75rem'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 750, color: '#1A1A1E' }}>{batch.title}</div>
                      <div style={{ fontSize: '0.72rem', color: '#635E6D', marginTop: 2 }}>
                        Window: {batch.scheduleWindow}
                      </div>
                    </div>
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, background: '#E3DDF0', color: '#581C87', padding: '0.2rem 0.55rem', borderRadius: 9999, whiteSpace: 'nowrap' }}>
                      {batch.badge}
                    </span>
                  </button>
                );
              })}
            </div>

            <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.75rem', letterSpacing: '0.04em' }}>
              2. Batch Actions
            </div>

            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
              {(batchStatus === 'idle' || batchStatus === 'scheduled') && (
                <>
                  <button
                    type="button"
                    onClick={handleDispatchBatch}
                    className="lavender-pill-button"
                    style={{
                      flex: 1,
                      padding: '0.78rem 1.25rem',
                      borderRadius: 9999,
                      border: 'none',
                      fontSize: '0.84rem',
                      fontWeight: 750,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.4rem'
                    }}
                  >
                    <PhoneForwarded size={15} />
                    <span>Dispatch Batch Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleScheduleBatch}
                    style={{
                      background: '#FFFFFF',
                      color: '#581C87',
                      border: '1px solid #C5B9E8',
                      padding: '0.78rem 1.15rem',
                      borderRadius: 9999,
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem'
                    }}
                  >
                    <CalendarClock size={14} />
                    <span>Schedule</span>
                  </button>
                </>
              )}

              {batchStatus === 'running' && (
                <button
                  type="button"
                  onClick={handleStopBatch}
                  style={{
                    flex: 1,
                    background: '#DC2626',
                    color: '#FFFFFF',
                    padding: '0.78rem 1.25rem',
                    borderRadius: 9999,
                    border: 'none',
                    fontSize: '0.84rem',
                    fontWeight: 750,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.4rem'
                  }}
                >
                  <StopCircle size={15} />
                  <span>Stop Active Batch</span>
                </button>
              )}

              {(batchStatus === 'completed' || batchStatus === 'stopped') && (
                <>
                  {batchStatus === 'completed' && (
                    <button
                      type="button"
                      onClick={() => setShowCallAnalysis(!showCallAnalysis)}
                      className="lavender-pill-button"
                      style={{
                        flex: 1,
                        padding: '0.78rem 1.25rem',
                        borderRadius: 9999,
                        border: 'none',
                        fontSize: '0.84rem',
                        fontWeight: 750,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.4rem'
                      }}
                    >
                      <Sparkles size={15} />
                      <span>{showCallAnalysis ? 'Hide Gemini Analysis' : 'Analyze Call Batch'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResetBatch}
                    style={{
                      background: '#FFFFFF',
                      color: '#1A1A1E',
                      border: '1px solid #E7E2EF',
                      padding: '0.78rem 1.15rem',
                      borderRadius: 9999,
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem'
                    }}
                  >
                    <RefreshCw size={14} />
                    <span>Reset Preview</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Right: Live Batch Console */}
          <div
            style={{
              background: '#1A1A1E',
              color: '#FFFFFF',
              borderRadius: 20,
              padding: '1.65rem',
              minHeight: 340,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '0 20px 40px -10px rgba(26, 26, 30, 0.35)'
            }}
          >
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ fontSize: '0.64rem', fontWeight: 800, background: 'rgba(197, 185, 232, 0.2)', color: '#C5B9E8', padding: '0.2rem 0.5rem', borderRadius: 4 }}>
                    DAKINI CALL AGENT
                  </span>
                  <span style={{ fontSize: '0.72rem', color: '#94A3B8' }}>Batch Monitor</span>
                </div>

                <span style={{ fontSize: '0.72rem', fontWeight: 750, color: batchStatus === 'completed' ? '#35B98E' : batchStatus === 'running' ? '#C5B9E8' : batchStatus === 'stopped' ? '#F87171' : '#F59E0B' }}>
                  {batchStatus === 'idle' && '● Ready (Pending)'}
                  {batchStatus === 'scheduled' && `● Scheduled (${callAgentBatches[selectedBatchId].scheduleWindow})`}
                  {batchStatus === 'running' && `● Running (${batchProgress}/3 synced)`}
                  {batchStatus === 'completed' && '✓ Completed & Synced to Call History'}
                  {batchStatus === 'stopped' && '■ Stopped by Operator'}
                </span>
              </div>

              {showCallAnalysis && batchStatus === 'completed' ? (
                <div style={{ background: 'rgba(197, 185, 232, 0.1)', border: '1px solid rgba(197, 185, 232, 0.3)', borderRadius: 12, padding: '1rem', fontSize: '0.76rem', lineHeight: 1.55 }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#35B98E', textTransform: 'uppercase', marginBottom: '0.35rem' }}>
                    Gemini Call Analysis • Sentiment: {callAgentBatches[selectedBatchId].analysis.sentiment}
                  </div>
                  <div style={{ color: '#F1F5F9', marginBottom: '0.5rem' }}>
                    <b>Summary:</b> {callAgentBatches[selectedBatchId].analysis.summary}
                  </div>
                  <div style={{ color: '#CBD5E1', marginBottom: '0.5rem' }}>
                    <b>Buying Signals:</b> {callAgentBatches[selectedBatchId].analysis.buyingSignals}
                  </div>
                  <div style={{ color: '#C5B9E8', fontWeight: 650 }}>
                    ✓ {callAgentBatches[selectedBatchId].analysis.crmSync}
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {callAgentBatches[selectedBatchId].calls.map((call, idx) => {
                    const isSynced = batchStatus === 'completed' || (batchStatus === 'running' && idx < batchProgress) || (batchStatus === 'stopped' && idx < batchProgress);
                    return (
                      <div
                        key={idx}
                        style={{
                          background: 'rgba(255,255,255,0.06)',
                          borderRadius: 10,
                          padding: '0.75rem 0.9rem',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.75rem',
                          borderLeft: isSynced ? '3px solid #35B98E' : '3px solid rgba(255,255,255,0.18)'
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: 750, color: '#FFFFFF' }}>{call.lead}</div>
                          <div style={{ fontSize: '0.7rem', color: '#94A3B8' }}>{call.company}</div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: isSynced ? '#35B98E' : '#94A3B8' }}>
                            {isSynced ? call.outcome : batchStatus === 'scheduled' ? 'Queued' : 'Pending'}
                          </div>
                          <div className="mono-code" style={{ fontSize: '0.66rem', color: '#CBD5E1' }}>
                            {isSynced ? call.duration : '—'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '0.75rem', marginTop: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="mono-code" style={{ fontSize: '0.66rem', color: '#94A3B8' }}>Synced to CRM Call History</span>
              <Link to="/signup" style={{ fontSize: '0.7rem', fontWeight: 700, color: '#C5B9E8', textDecoration: 'none' }}>
                Launch in Workspace ➔
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 05 — THE COMPLETE CRM (Comprehensive Platform Depth)              */}
      {/* ========================================================================= */}
      <section id="crm-capabilities" style={{ padding: '5rem 1.5rem', background: '#F7F6FB', borderTop: '1px solid #E7E2EF', borderBottom: '1px solid #E7E2EF' }}>
        <div style={{ maxWidth: 1140, margin: '0 auto' }}>
          <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
              Complete CRM Capabilities
            </div>
            <h2 className="dakini-serif" style={{ fontSize: 'clamp(2rem, 3.8vw, 2.85rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
              Every core module your revenue team needs in one place.
            </h2>
            <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 660, margin: '0.6rem auto 0' }}>
              From Meta Ads lead capture and bulk CSV imports to Kanban deal pipelines, tasks, team permissions, and Dakini Call Agent follow-ups.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.35rem' }}>
            {[
              {
                icon: Layers,
                title: 'Multi-Pipeline Deal Management',
                desc: 'Kanban boards and list views with custom stages, deal weighting, and probability forecasting.'
              },
              {
                icon: UserCheck,
                title: 'Atomic Lead Conversion',
                desc: 'One-click transaction converting qualified leads into Accounts, Contacts, and Deals simultaneously.'
              },
              {
                icon: PhoneForwarded,
                title: 'Dakini Call Agent',
                desc: 'Dispatch or schedule outbound call batches directly from CRM leads with live status tracking and Call History sync.'
              },
              {
                icon: PhoneIncoming,
                title: 'In-Browser WebRTC Softphone',
                desc: 'LiveKit-powered dialer enabling sales reps to place and receive calls directly inside the CRM.'
              },
              {
                icon: MessageSquare,
                title: 'Unified Communication Inbox',
                desc: 'Centralized records of customer emails, call logs, and activity timelines in one searchable thread.'
              },
              {
                icon: CheckSquare,
                title: 'Tasks, Calendar & Follow-Ups',
                desc: 'Assign follow-up to-dos, schedule meetings on the CRM Calendar, and track daily rep reminders.'
              },
              {
                icon: ShieldCheck,
                title: '3-Tier Role-Based Permissions',
                desc: 'Enforces strict tenant, team, and record boundaries across Owner, Team Manager, and Salesperson.'
              },
              {
                icon: BarChart3,
                title: 'Executive BI & Target Pacing',
                desc: 'Real-time revenue pacing, rep sales target leaderboards, and pipeline conversion analytics.'
              }
            ].map((module, i) => {
              const Icon = module.icon;
              return (
                <div
                  key={i}
                  className="dakini-card"
                  style={{
                    padding: '1.75rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem'
                  }}
                >
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      background: '#E3DDF0',
                      color: '#581C87',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Icon size={18} />
                  </div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 750, color: '#1A1A1E', margin: 0 }}>
                    {module.title}
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: '#635E6D', lineHeight: 1.55, margin: 0 }}>
                    {module.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 06 — SALES INTELLIGENCE (Gemini Conversation Analysis)            */}
      {/* ========================================================================= */}
      <section style={{ padding: '5.5rem 1.5rem', maxWidth: 1040, margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '3rem' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
            Conversation Intelligence
          </div>
          <h2 className="dakini-serif" style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
            Understand every call without listening for hours.
          </h2>
          <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 620, margin: '0.6rem auto 0' }}>
            Google Gemini powers structured post-call extraction, categorizing buying signals, conversion blockers, and next steps.
          </p>
        </div>

        {/* Structured Intelligence Display Card */}
        <div
          className="dakini-card"
          style={{
            padding: '2.25rem',
            background: '#FFFFFF'
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '2rem' }}>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                1. Executive Summary &amp; Intent
              </div>
              <div style={{ background: '#F7F6FB', border: '1px solid #E7E2EF', borderRadius: 12, padding: '1rem', marginBottom: '1.25rem' }}>
                <p style={{ fontSize: '0.82rem', color: '#1A1A1E', lineHeight: 1.55, margin: 0 }}>
                  "Prospect verified enterprise requirement for 250 sales reps within 30 days. Requested data residency documentation. Budget approved at ₹1,25,000/mo."
                </p>
              </div>

              <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                2. Buying Signals &amp; Customer Needs
              </div>
              <ul style={{ paddingLeft: '1.2rem', margin: 0, fontSize: '0.8rem', color: '#635E6D', lineHeight: 1.6 }}>
                <li>Explicit timeline constraint: Deployment required in Q1.</li>
                <li>Clear buying authority: Managing Director / Decision Maker.</li>
                <li>Current pain point: 4-hour callback delay losing qualified ad leads.</li>
              </ul>
            </div>

            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                3. Objection Handling &amp; Constraints
              </div>
              <div style={{ background: '#F7F6FB', border: '1px solid #E7E2EF', borderRadius: 12, padding: '1rem', marginBottom: '1.25rem' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1A1A1E', marginBottom: '0.2rem' }}>
                  Team Access &amp; Compliance
                </div>
                <div style={{ fontSize: '0.74rem', color: '#635E6D', lineHeight: 1.45 }}>
                  Gemini Call Analysis highlighted the buyer's multi-team governance requirement and flagged a follow-up task for the Solutions Manager.
                </div>
              </div>

              <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                4. Automated CRM Actions Taken
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: '#35B98E', fontWeight: 650 }}>
                  <CheckCircle2 size={15} />
                  <span>Lead stage moved to Qualified Proposal</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: '#35B98E', fontWeight: 650 }}>
                  <CheckCircle2 size={15} />
                  <span>Calendar invite dispatched for technical architecture review</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: '#35B98E', fontWeight: 650 }}>
                  <CheckCircle2 size={15} />
                  <span>Audio recording and full transcript archived to deal activity feed</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 07 — WORKFLOW AUTOMATION (Visual DAG Simulator)                   */}
      {/* ========================================================================= */}
      <section id="dag-builder" style={{ padding: '5rem 1.5rem', background: '#F7F6FB', borderTop: '1px solid #E7E2EF', borderBottom: '1px solid #E7E2EF' }}>
        <div style={{ maxWidth: 1060, margin: '0 auto' }}>
          <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
              Workflow Visualization
            </div>
            <h2 className="dakini-serif" style={{ fontSize: 'clamp(2rem, 3.6vw, 2.75rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
              Design intelligent routing logic with visual clarity.
            </h2>
            <p style={{ fontSize: '0.9rem', color: '#635E6D', maxWidth: 640, margin: '0.5rem auto 0' }}>
              Preview how CRM rules evaluate incoming lead parameters, assign owners or tasks, and trigger Dakini Call Agent follow-ups.
            </p>
          </div>

          <div
            className="dakini-card"
            style={{
              padding: '2rem',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
              gap: '2rem',
              alignItems: 'center'
            }}
          >
            {/* Visual Node Flow */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div
                onClick={() => setSelectedDagNode('node_trigger')}
                style={{
                  padding: '1rem',
                  borderRadius: 12,
                  cursor: 'pointer',
                  border: selectedDagNode === 'node_trigger' ? '2px solid #635496' : '1px solid #E7E2EF',
                  background: selectedDagNode === 'node_trigger' ? '#FAF5FF' : '#FFFFFF'
                }}
              >
                <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#3B82F6', textTransform: 'uppercase' }}>1. TRIGGER NODE</div>
                <div style={{ fontWeight: 750, color: '#1A1A1E', fontSize: '0.86rem' }}>Meta Ads / CSV Lead Capture (`lead.created`)</div>
                <div style={{ fontSize: '0.72rem', color: '#635E6D' }}>Fired when a lead is ingested via Meta Lead Ads or bulk import</div>
              </div>

              <div
                onClick={() => setSelectedDagNode('node_condition')}
                style={{
                  padding: '1rem',
                  borderRadius: 12,
                  cursor: 'pointer',
                  border: selectedDagNode === 'node_condition' ? '2px solid #635496' : '1px solid #E7E2EF',
                  background: selectedDagNode === 'node_condition' ? '#FAF5FF' : '#FFFFFF'
                }}
              >
                <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#D97706', textTransform: 'uppercase' }}>2. CONDITION NODE (RULE EVALUATOR)</div>
                <div style={{ fontWeight: 750, color: '#1A1A1E', fontSize: '0.86rem' }}>Stated Budget &gt;= ₹{dagThreshold.toLocaleString()}</div>
                <div style={{ fontSize: '0.72rem', color: '#635E6D' }}>True ➔ Enterprise Team &amp; Priority Task | False ➔ Nurture Queue</div>
              </div>

              <div
                onClick={() => setSelectedDagNode('node_action')}
                style={{
                  padding: '1rem',
                  borderRadius: 12,
                  cursor: 'pointer',
                  border: selectedDagNode === 'node_action' ? '2px solid #635496' : '1px solid #E7E2EF',
                  background: selectedDagNode === 'node_action' ? '#FAF5FF' : '#FFFFFF'
                }}
              >
                <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#35B98E', textTransform: 'uppercase' }}>3. CRM &amp; CALL AGENT ACTION NODE</div>
                <div style={{ fontWeight: 750, color: '#1A1A1E', fontSize: '0.86rem' }}>Assign Rep + Queue Dakini Call Agent Batch</div>
                <div style={{ fontSize: '0.72rem', color: '#635E6D' }}>Assigns lead owner, creates follow-up task, and queues batch call</div>
              </div>
            </div>

            {/* Interactive Inspector Panel */}
            <div
              style={{
                background: '#FAF5FF',
                border: '1px solid #E3DDF0',
                borderRadius: 16,
                padding: '1.5rem'
              }}
            >
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#581C87', textTransform: 'uppercase', marginBottom: '0.4rem' }}>
                Node Rule Inspector
              </div>
              <h4 style={{ fontSize: '1.05rem', fontWeight: 750, color: '#1A1A1E', margin: '0 0 0.85rem 0' }}>
                {selectedDagNode === 'node_trigger' && 'Trigger: Meta Ads & Lead Ingestion'}
                {selectedDagNode === 'node_condition' && 'Parameter Threshold Evaluator'}
                {selectedDagNode === 'node_action' && 'CRM Assignment & Dakini Call Agent'}
              </h4>

              {selectedDagNode === 'node_condition' && (
                <div>
                  <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#635E6D', display: 'block', marginBottom: '0.35rem' }}>
                    Adjust Budget Threshold:
                  </label>
                  <input
                    type="range"
                    min="25000"
                    max="200000"
                    step="25000"
                    value={dagThreshold}
                    onChange={(e) => setDagThreshold(Number(e.target.value))}
                    style={{ width: '100%', accentColor: '#635496', marginBottom: '0.75rem' }}
                  />
                  <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#581C87' }}>
                    Threshold: ₹{dagThreshold.toLocaleString()}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#635E6D', marginTop: '0.25rem' }}>
                    Leads with budget ≥ ₹{dagThreshold.toLocaleString()} route to Senior Account Executives with priority follow-up tasks.
                  </div>
                </div>
              )}

              {selectedDagNode === 'node_trigger' && (
                <div style={{ fontSize: '0.76rem', color: '#334155', lineHeight: 1.5 }}>
                  <b>Source:</b> Meta Lead Ads Graph API v21.0 &amp; CSV Import<br />
                  <b>Captured Fields:</b> Full Name, Phone, Email, Campaign, Custom Questions.<br />
                  <b>Deduplication:</b> Organization-scoped duplicate check enabled.
                </div>
              )}

              {selectedDagNode === 'node_action' && (
                <div style={{ fontSize: '0.76rem', color: '#334155', lineHeight: 1.5 }}>
                  <b>CRM Action:</b> Assign Team / Salesperson &amp; create follow-up task<br />
                  <b>Call Agent:</b> Add lead to Dakini Call Agent batch or schedule IST window<br />
                  <b>Post-Call Sync:</b> Call History log + Gemini summary attached to Lead.
                </div>
              )}

              <div style={{ marginTop: '1.25rem', paddingTop: '0.85rem', borderTop: '1px solid #E3DDF0' }}>
                <span style={{ fontSize: '0.72rem', color: '#635E6D' }}>
                  *Interactive workflow preview. Deterministic trigger/action rules currently live in workspace.
                </span>
              </div>
            </div>
          </div>

          {/* INTERACTIVE STEPPER (Inspired by dakini-ai.com "Create, Configure, and Deploy in Minutes") */}
          <div style={{ marginTop: '3.5rem', background: '#FFFFFF', border: '1px solid #E7E2EF', borderRadius: 20, padding: '2.5rem', boxShadow: '0 10px 30px -10px rgba(99, 84, 150, 0.06)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.75rem', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Deployment Architecture
                </span>
                <h3 className="dakini-serif" style={{ fontSize: '1.75rem', color: '#1A1A1E', margin: '0.35rem 0 0', fontWeight: 400 }}>
                  Create, Configure, and Deploy in Minutes
                </h3>
              </div>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                {deploySteps.map((step, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActiveDeployStep(idx)}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      border: activeDeployStep === idx ? '2px solid #581C87' : '1px solid #E7E2EF',
                      background: activeDeployStep === idx ? '#581C87' : '#FFFFFF',
                      color: activeDeployStep === idx ? '#FFFFFF' : '#635E6D',
                      fontWeight: 800,
                      fontSize: '0.75rem',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {step.num}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '2rem', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#581C87', textTransform: 'uppercase', marginBottom: '0.4rem' }}>
                  Step {deploySteps[activeDeployStep].num}
                </div>
                <h4 style={{ fontSize: '1.25rem', fontWeight: 750, color: '#1A1A1E', margin: '0 0 0.5rem' }}>
                  {deploySteps[activeDeployStep].title}
                </h4>
                <p style={{ fontSize: '0.85rem', color: '#635E6D', lineHeight: 1.6, margin: '0 0 1.25rem' }}>
                  {deploySteps[activeDeployStep].desc}
                </p>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    onClick={() => setActiveDeployStep((prev) => (prev + 1) % deploySteps.length)}
                    style={{
                      background: '#F5F3FF',
                      color: '#581C87',
                      border: '1px solid #C5B9E8',
                      borderRadius: 9999,
                      padding: '0.45rem 1rem',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Next Stage ({deploySteps[(activeDeployStep + 1) % deploySteps.length].num}) ➔
                  </button>
                </div>
              </div>

              {/* Code / Configuration Live Preview */}
              <div style={{ background: '#1A1A1E', borderRadius: 14, padding: '1.25rem', color: '#F5F4FA', fontFamily: "'JetBrains Mono', monospace", fontSize: '0.75rem', lineHeight: 1.6, overflowX: 'auto' }}>
                <div style={{ display: 'flex', gap: 6, marginBottom: '0.85rem' }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#EF4444', display: 'inline-block' }} />
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#F59E0B', display: 'inline-block' }} />
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#10B981', display: 'inline-block' }} />
                </div>
                <pre style={{ margin: 0, color: '#C5B9E8' }}>
                  <code>{deploySteps[activeDeployStep].code}</code>
                </pre>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 08 — INTEGRATIONS (Genuine Supported Technologies)                */}
      {/* ========================================================================= */}
      <section style={{ padding: '5.5rem 1.5rem', maxWidth: 1040, margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
            Supported Technologies
          </div>
          <h2 className="dakini-serif" style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
            Built to connect natively with your revenue stack.
          </h2>
          <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 600, margin: '0.6rem auto 0' }}>
            Production-tested integrations for lead capture, team softphones, Dakini Call Agent outreach, and Gemini sales intelligence.
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '1.25rem' }}>
          {[
            {
              title: 'Meta Ads Webhooks',
              badge: 'Graph API v21.0',
              desc: 'Sub-second lead capture and missed-lead sync from Facebook & Instagram Lead Ads.'
            },
            {
              title: 'Dakini Call Agent',
              badge: 'Batch & Scheduled',
              desc: 'Outbound call batch execution with IST scheduling, live stop controls, and Call History sync.'
            },
            {
              title: 'LiveKit Cloud',
              badge: 'WebRTC Softphone',
              desc: 'Low-latency in-browser audio softphone infrastructure for human sales representatives.'
            },
            {
              title: 'Google Gemini',
              badge: 'Call & Deal AI',
              desc: 'Structured call transcript extraction, buying signals, objections, and CRM copilot assistance.'
            }
          ].map((intg, i) => (
            <div
              key={i}
              className="dakini-card"
              style={{
                padding: '1.5rem',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                minHeight: 160
              }}
            >
              <div>
                <span style={{ fontSize: '0.65rem', fontWeight: 800, background: '#E3DDF0', color: '#581C87', padding: '0.15rem 0.5rem', borderRadius: 6, display: 'inline-block', marginBottom: '0.65rem' }}>
                  {intg.badge}
                </span>
                <h4 style={{ fontSize: '0.98rem', fontWeight: 750, color: '#1A1A1E', margin: '0 0 0.35rem 0' }}>
                  {intg.title}
                </h4>
              </div>
              <p style={{ fontSize: '0.78rem', color: '#635E6D', lineHeight: 1.5, margin: 0 }}>
                {intg.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 09 — INDUSTRIES & USE CASES (Interactive Switcher from dakini-ai.com) */}
      {/* ========================================================================= */}
      <section id="industries" style={{ padding: '5.5rem 1.5rem', background: '#F7F6FB', borderTop: '1px solid #E7E2EF', borderBottom: '1px solid #E7E2EF' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>
          <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#635496', marginBottom: '0.4rem' }}>
              ● The Enterprise Way
            </div>
            <h2 className="dakini-serif" style={{ fontSize: 'clamp(2.1rem, 3.8vw, 3rem)', color: '#1A1A1E', margin: 0, fontWeight: 400 }}>
              Built for the most complex enterprises.
            </h2>
            <p style={{ fontSize: '0.92rem', color: '#635E6D', maxWidth: 640, margin: '0.6rem auto 0' }}>
              Structured CRM pipelines paired with Dakini Call Agent workflows tailored to how modern sales teams operate.
            </p>
          </div>

          {/* Interactive Horizontal Tabs */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.55rem', marginBottom: '2.25rem', flexWrap: 'wrap' }}>
            {Object.keys(industryVerticals).map((vKey) => (
              <button
                key={vKey}
                type="button"
                onClick={() => setActiveVerticalTab(vKey)}
                style={{
                  padding: '0.55rem 1.15rem',
                  borderRadius: 9999,
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: activeVerticalTab === vKey ? 'none' : '1px solid #E7E2EF',
                  background: activeVerticalTab === vKey ? '#581C87' : '#FFFFFF',
                  color: activeVerticalTab === vKey ? '#FFFFFF' : '#635E6D',
                  boxShadow: activeVerticalTab === vKey ? '0 4px 14px rgba(88, 28, 135, 0.25)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              >
                {industryVerticals[vKey].name}
              </button>
            ))}
          </div>

          {/* Dynamic Interactive Vertical Card */}
          <div
            className="dakini-card"
            style={{
              padding: '2.5rem',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
              gap: '2.5rem',
              alignItems: 'center',
              background: '#FFFFFF',
              boxShadow: '0 20px 40px -15px rgba(88, 28, 135, 0.08)'
            }}
          >
            {/* Left Column: CRM Workflow Detail */}
            <div>
              <span style={{ fontSize: '0.68rem', fontWeight: 800, background: '#E3DDF0', color: '#581C87', padding: '0.2rem 0.6rem', borderRadius: 6, textTransform: 'uppercase' }}>
                {industryVerticals[activeVerticalTab].tag}
              </span>
              <h3 className="dakini-serif" style={{ fontSize: '1.85rem', color: '#1A1A1E', margin: '0.85rem 0 0.5rem', fontWeight: 400 }}>
                {industryVerticals[activeVerticalTab].headline}
              </h3>
              <p style={{ fontSize: '0.85rem', color: '#635E6D', lineHeight: 1.6, margin: '0 0 1.25rem' }}>
                {industryVerticals[activeVerticalTab].subhead}
              </p>

              <div style={{ background: '#F7F6FB', border: '1px solid #E7E2EF', borderRadius: 12, padding: '1rem', marginBottom: '1.25rem' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#635496', textTransform: 'uppercase', marginBottom: '0.35rem' }}>
                  CRM Pipeline Flow:
                </div>
                <div style={{ fontSize: '0.82rem', color: '#1A1A1E', fontWeight: 650, lineHeight: 1.5 }}>
                  {industryVerticals[activeVerticalTab].crmWorkflow}
                </div>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.82rem', fontWeight: 700, color: '#581C87' }}>
                <span>{industryVerticals[activeVerticalTab].outcome}</span>
                <CheckCircle2 size={15} color="#35B98E" />
              </div>
            </div>

            {/* Right Column: Dakini Call Agent + CRM Integration Card */}
            <div style={{ background: 'linear-gradient(135deg, #FBF9FE 0%, #F5F2FA 100%)', border: '1px solid #E7E2EF', borderRadius: 16, padding: '2rem' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', color: '#635496', marginBottom: '1rem' }}>
                CRM + Dakini Call Agent Execution
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ padding: '1rem', background: '#FFFFFF', borderRadius: 12, border: '1px solid #E7E2EF' }}>
                  <div style={{ fontSize: '0.7rem', color: '#635496', fontWeight: 800, textTransform: 'uppercase', marginBottom: '0.35rem' }}>
                    Dakini Call Agent Role
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#1A1A1E', lineHeight: 1.55 }}>
                    {industryVerticals[activeVerticalTab].callAgentUse}
                  </div>
                </div>

                <div style={{ padding: '1rem', background: '#FFFFFF', borderRadius: 12, border: '1px solid #C5B9E8' }}>
                  <div style={{ fontSize: '0.7rem', color: '#35B98E', fontWeight: 800, textTransform: 'uppercase', marginBottom: '0.35rem' }}>
                    Synced Back to CRM
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#334155', lineHeight: 1.5 }}>
                    Call History logs, Gemini Call Analysis, follow-up tasks, and updated Deal stages — visible by Owner, Manager, and assigned Salesperson.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 11 — FINAL CONVERSION BANNER (Lavender & Deep Purple)             */}
      {/* ========================================================================= */}
      <section style={{ padding: '3rem 1.5rem 6rem', maxWidth: 1080, margin: '0 auto' }}>
        <div
          style={{
            background: 'linear-gradient(135deg, #2E1065 0%, #1E1B4B 100%)',
            color: '#FFFFFF',
            borderRadius: 28,
            padding: '4.5rem 2rem',
            textAlign: 'center',
            position: 'relative',
            boxShadow: '0 25px 60px -15px rgba(46, 16, 101, 0.35)',
            overflow: 'hidden'
          }}
        >
          {/* Subtle Starburst Glow */}
          <div
            style={{
              position: 'absolute',
              top: '-30%',
              left: '50%',
              transform: 'translateX(-50%)',
              width: '600px',
              height: '300px',
              background: 'radial-gradient(circle, rgba(197, 185, 232, 0.25) 0%, transparent 70%)',
              pointerEvents: 'none'
            }}
          />

          <h2
            className="dakini-serif"
            style={{
              fontSize: 'clamp(2.2rem, 4.4vw, 3.4rem)',
              fontWeight: 400,
              margin: '0 0 1rem 0',
              position: 'relative',
              zIndex: 1
            }}
          >
            Your revenue pipeline, finally in one place.
          </h2>
          <p
            style={{
              fontSize: '1rem',
              color: 'rgba(255, 255, 255, 0.85)',
              maxWidth: 600,
              margin: '0 auto 2.5rem',
              lineHeight: 1.6,
              position: 'relative',
              zIndex: 1
            }}
          >
            Launch your multi-tenant CRM workspace with Meta Lead Ads sync, team role governance, Kanban deals, and Dakini Call Agent built right in.
          </p>

          <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', flexWrap: 'wrap', position: 'relative', zIndex: 1 }}>
            <Link
              to="/signup"
              style={{
                background: '#FFFFFF',
                color: '#581C87',
                padding: '0.85rem 2rem',
                borderRadius: 9999,
                fontSize: '0.92rem',
                fontWeight: 800,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                boxShadow: '0 4px 14px rgba(0,0,0,0.1)'
              }}
            >
              <span>Start free workspace</span>
              <ArrowRight size={15} />
            </Link>

            <Link
              to="/pricing"
              style={{
                background: 'rgba(255, 255, 255, 0.1)',
                color: '#FFFFFF',
                border: '1px solid rgba(255, 255, 255, 0.25)',
                padding: '0.85rem 1.75rem',
                borderRadius: 9999,
                fontSize: '0.92rem',
                fontWeight: 700,
                textDecoration: 'none'
              }}
            >
              <span>Explore pricing plans</span>
            </Link>
          </div>

          <div style={{ marginTop: '2.5rem', display: 'flex', justifyContent: 'center', gap: '1.5rem', fontSize: '0.76rem', color: 'rgba(255,255,255,0.75)', flexWrap: 'wrap', position: 'relative', zIndex: 1 }}>
            <span>✓ No credit card required</span>
            <span>✓ Meta Lead Ads &amp; CSV import built in</span>
            <span>✓ Built-in Dakini Call Agent &amp; Softphone</span>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 12 — FOOTER                                                       */}
      {/* ========================================================================= */}
      <footer
        style={{
          borderTop: '1px solid #E7E2EF',
          background: '#FFFFFF',
          padding: '3rem 1.5rem 2.5rem',
          fontSize: '0.8125rem',
          color: '#635E6D'
        }}
      >
        <div
          style={{
            maxWidth: 1140,
            margin: '0 auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '2.5rem',
            marginBottom: '2.5rem'
          }}
        >
          {/* Brand Info */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.75rem' }}>
              <img
                src={dakiniLogoImg}
                alt="Dakini AI Logo"
                className="brand-logo-img"
                style={{
                  width: 32,
                  height: 32,
                  objectFit: 'contain',
                  display: 'inline-block',
                  flexShrink: 0
                }}
              />
              <span style={{ fontWeight: 800, color: '#1A1A1E', fontSize: '1.05rem' }}>Dakini AI</span>
            </div>
            <p style={{ fontSize: '0.78rem', color: '#635E6D', lineHeight: 1.5, margin: 0, maxWidth: 260 }}>
              The B2B CRM unifying Meta Lead Ads capture, multi-pipeline deal management, team governance, and Dakini Call Agent outreach.
            </p>
          </div>

          {/* Platform Nav */}
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#1A1A1E', textTransform: 'uppercase', marginBottom: '0.85rem' }}>
              Platform
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <a href="#product-showcase" style={{ color: '#635E6D', textDecoration: 'none' }}>CRM Workspace Preview</a>
              <a href="#crm-flow" style={{ color: '#635E6D', textDecoration: 'none' }}>Lead Lifecycle</a>
              <a href="#dakini-call-agent" style={{ color: '#635E6D', textDecoration: 'none' }}>Dakini Call Agent</a>
              <a href="#crm-capabilities" style={{ color: '#635E6D', textDecoration: 'none' }}>CRM Capabilities</a>
              <a href="#dag-builder" style={{ color: '#635E6D', textDecoration: 'none' }}>Workflow Canvas</a>
            </div>
          </div>

          {/* Solutions & Industries */}
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#1A1A1E', textTransform: 'uppercase', marginBottom: '0.85rem' }}>
              Solutions
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <a href="#industries" style={{ color: '#635E6D', textDecoration: 'none' }}>Real Estate Teams</a>
              <a href="#industries" style={{ color: '#635E6D', textDecoration: 'none' }}>B2B SaaS Sales</a>
              <a href="#industries" style={{ color: '#635E6D', textDecoration: 'none' }}>Healthcare Clinics</a>
              <a href="#industries" style={{ color: '#635E6D', textDecoration: 'none' }}>E-Commerce &amp; Retail</a>
            </div>
          </div>

          {/* Quick Actions */}
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#1A1A1E', textTransform: 'uppercase', marginBottom: '0.85rem' }}>
              Access
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <Link to="/login" style={{ color: '#635E6D', textDecoration: 'none' }}>Sign In</Link>
              <Link to="/signup" style={{ color: '#635E6D', textDecoration: 'none' }}>Start Free Workspace</Link>
              <Link to="/pricing" style={{ color: '#635E6D', textDecoration: 'none' }}>Pricing Plans</Link>
            </div>
          </div>
        </div>

        {/* Bottom Strip */}
        <div
          style={{
            maxWidth: 1140,
            margin: '0 auto',
            paddingTop: '1.5rem',
            borderTop: '1px solid #E7E2EF',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '1rem',
            fontSize: '0.75rem'
          }}
        >
          <div>
            © 2026 Dakini AI CRM. All rights reserved. Built for high-velocity revenue operations.
          </div>
          <div style={{ display: 'flex', gap: '1.25rem' }}>
            <Link to="/login" style={{ color: '#635E6D', textDecoration: 'none' }}>Sign In</Link>
            <Link to="/pricing" style={{ color: '#635E6D', textDecoration: 'none' }}>Pricing</Link>
            <Link to="/signup" style={{ color: '#581C87', fontWeight: 700, textDecoration: 'none' }}>Create Workspace</Link>
          </div>
        </div>
      </footer>

    </div>
  );
}
