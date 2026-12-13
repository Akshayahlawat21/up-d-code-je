import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useCRM } from '../context/CRMContext';
import dakiniLogoImg from '../assets/dakini-logo.png';
import {
  Lock,
  Mail,
  Building2,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Crown,
  User,
  Eye,
  EyeOff
} from 'lucide-react';

export default function SignInPage({ initialMode }) {
  const { login, signupOwner, gatewayStatus } = useCRM();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/dashboard';

  // Determine active mode from prop or URL pathname (/signup vs /login)
  const pathMode = location.pathname === '/signup' ? 'signup' : 'signin';
  const [mode, setMode] = useState(initialMode || pathMode);

  // Sync mode whenever URL path changes
  React.useEffect(() => {
    if (location.pathname === '/signup') {
      setMode('signup');
    } else if (location.pathname === '/login') {
      setMode('signin');
    }
  }, [location.pathname]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [tenantId] = useState('b4b76cde-a5e0-5ffb-9670-2df601cd5eef');

  // Sign-Up Fields for Workspace Owner
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupCompanyName, setSignupCompanyName] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleSignupSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const cleanName = signupName.trim();
    const cleanEmail = signupEmail.trim();
    const cleanCompany = signupCompanyName.trim();

    if (!cleanName) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMsg('Please enter a valid work email address.');
      return;
    }
    if (!cleanCompany) {
      setErrorMsg('Please enter your company or workspace name.');
      return;
    }
    if (!signupPassword || signupPassword.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await signupOwner({
        name: cleanName,
        email: cleanEmail,
        password: signupPassword,
        company_name: cleanCompany,
      });

      if (res.success) {
        setSuccessMsg(`Welcome, ${cleanName}! Workspace "${cleanCompany}" initialized. Loading your dashboard as Owner...`);
        setTimeout(() => {
          navigate(from, { replace: true });
        }, 1200);
      } else {
        setErrorMsg(res.error?.message || 'Workspace registration failed. Please try again.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to connect to registration service.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setErrorMsg('');
    setIsLoading(true);

    try {
      const res = await login(email, password, tenantId);
      if (res.success) {
        setSuccessMsg('Authentication verified. Loading dashboard...');
        navigate(from, { replace: true });
      } else {
        setErrorMsg(res.error?.message || 'Authentication failed. Please verify credentials.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to connect to authentication service.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        width: '100vw',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F5F4FA',
        padding: '1.5rem',
        boxSizing: 'border-box',
        fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
      }}
    >
      {/* Outer Card Container */}
      <div
        style={{
          width: '100%',
          maxWidth: 960,
          minHeight: 580,
          background: '#ffffff',
          borderRadius: 20,
          boxShadow: '0 25px 60px -15px rgba(88, 28, 135, 0.12), 0 0 1px 1px rgba(99, 84, 150, 0.08)',
          overflow: 'hidden',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
        }}
      >
        {/* Left Side — Deep Lavender / Medium Slate Purple (#635496) */}
        <div
          style={{
            position: 'relative',
            background: '#635496',
            color: '#ffffff',
            padding: '3rem 2.75rem',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            overflow: 'hidden',
          }}
        >
          {/* Subtle Geometric Background Waves / Curves */}
          <svg
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
              opacity: 0.18,
            }}
            viewBox="0 0 500 600"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M-50,150 C150,100 300,280 550,220"
              stroke="#ffffff"
              strokeWidth="1.5"
              fill="none"
            />
            <path
              d="M-50,230 C150,180 300,360 550,300"
              stroke="#ffffff"
              strokeWidth="1.5"
              fill="none"
            />
            <path
              d="M-50,310 C150,260 300,440 550,380"
              stroke="#ffffff"
              strokeWidth="1.5"
              fill="none"
            />
            <path
              d="M-50,390 C150,340 300,520 550,460"
              stroke="#ffffff"
              strokeWidth="1.5"
              fill="none"
            />
          </svg>

          {/* Headline and Description */}
          <div style={{ position: 'relative', zIndex: 2 }}>
            <h1
              style={{
                fontSize: '2.5rem',
                fontWeight: 800,
                color: '#ffffff',
                lineHeight: 1.15,
                letterSpacing: '-0.02em',
                margin: '0 0 1.25rem 0',
              }}
            >
              {mode === 'signup' ? (
                <>Launch Your<br />Workspace!</>
              ) : (
                <>Hello<br />Dakini!</>
              )}
            </h1>

            <p
              style={{
                fontSize: '1rem',
                color: 'rgba(255, 255, 255, 0.88)',
                lineHeight: 1.6,
                maxWidth: 340,
                margin: 0,
              }}
            >
              {mode === 'signup'
                ? 'Create your dedicated company tenant, establish owner authority, and accelerate your sales pipeline with autonomous AI agents.'
                : 'Skip repetitive and manual sales-marketing tasks. Get highly productive through AI automation and save tons of time!'}
            </p>
          </div>

          {/* Bottom Copyright */}
          <div style={{ position: 'relative', zIndex: 2, marginTop: '2.5rem' }}>
            <div style={{ fontSize: '0.8125rem', color: 'rgba(255, 255, 255, 0.7)' }}>
              © 2026 Dakini AI CRM. All rights reserved.
            </div>
          </div>
        </div>

        {/* Right Side — Form Container */}
        <div
          style={{
            padding: '3rem 2.75rem',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            background: '#ffffff',
          }}
        >
          {/* Logo Heading */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginBottom: '1.25rem' }}>
            <img
              src={dakiniLogoImg}
              alt="Dakini AI Logo"
              style={{ width: 24, height: 24, objectFit: 'contain' }}
            />
            <span style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1A1A1E', letterSpacing: '-0.02em' }}>
              Dakini AI
            </span>
            <span
              style={{
                fontSize: '0.65rem',
                fontWeight: 800,
                background: '#E3DDF0',
                color: '#581C87',
                border: '1px solid #C5B9E8',
                padding: '0.1rem 0.45rem',
                borderRadius: 4,
              }}
            >
              CRM
            </span>
          </div>

          {/* Mode Switcher: Sign In vs Create Workspace */}
          <div
            style={{
              display: 'flex',
              background: '#F5F4FA',
              padding: 4,
              borderRadius: 10,
              marginBottom: '1.5rem',
              border: '1px solid #E7E2EF',
            }}
          >
            <button
              type="button"
              onClick={() => {
                navigate('/login');
                setMode('signin');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              style={{
                flex: 1,
                padding: '0.5rem 0.75rem',
                borderRadius: 8,
                fontSize: '0.8125rem',
                fontWeight: 700,
                border: 'none',
                cursor: 'pointer',
                background: mode === 'signin' ? '#ffffff' : 'transparent',
                color: mode === 'signin' ? '#581C87' : '#635E6D',
                boxShadow: mode === 'signin' ? '0 1px 4px rgba(99, 84, 150,0.12)' : 'none',
                transition: 'all 0.15s ease',
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                navigate('/signup');
                setMode('signup');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              style={{
                flex: 1,
                padding: '0.5rem 0.75rem',
                borderRadius: 8,
                fontSize: '0.8125rem',
                fontWeight: 700,
                border: 'none',
                cursor: 'pointer',
                background: mode === 'signup' ? '#ffffff' : 'transparent',
                color: mode === 'signup' ? '#581C87' : '#635E6D',
                boxShadow: mode === 'signup' ? '0 1px 4px rgba(99, 84, 150,0.12)' : 'none',
                transition: 'all 0.15s ease',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.35rem',
              }}
            >
              <Crown size={14} color={mode === 'signup' ? '#581C87' : '#635E6D'} />
              <span>Create Workspace</span>
            </button>
          </div>

          {/* Feedback Alerts */}
          {errorMsg && (
            <div
              style={{
                marginBottom: '1.25rem',
                padding: '0.65rem 0.85rem',
                borderRadius: 8,
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#dc2626',
                fontSize: '0.8125rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              style={{
                marginBottom: '1.25rem',
                padding: '0.65rem 0.85rem',
                borderRadius: 8,
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                color: '#059669',
                fontSize: '0.8125rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              <span>{successMsg}</span>
            </div>
          )}

          {mode === 'signin' ? (
            /* ==================== SIGN IN MODE ==================== */
            <>
              <h2
                style={{
                  fontSize: '1.65rem',
                  fontWeight: 800,
                  color: '#0f172a',
                  margin: '0 0 0.35rem 0',
                  letterSpacing: '-0.01em',
                }}
              >
                Welcome Back!
              </h2>

              <p style={{ fontSize: '0.8125rem', color: '#64748b', margin: '0 0 1.25rem 0' }}>
                Sign in with your enterprise credentials to access your dashboard.
              </p>

              <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                {/* Email Field with clean underline / border style */}
                <div>
                  <label
                    htmlFor="signin-email"
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '0.25rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                    }}
                  >
                    Email Address
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signin-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.75rem 0.6rem 2.2rem',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: 8,
                        fontSize: '0.875rem',
                        color: '#0f172a',
                        outline: 'none',
                        transition: 'border-color 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                      onFocus={(e) => (e.target.style.borderColor = '#635496')}
                      onBlur={(e) => (e.target.style.borderColor = '#cbd5e1')}
                    />
                    <Mail
                      size={16}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: '#94a3b8',
                      }}
                    />
                  </div>
                </div>

                {/* Password Field */}
                <div>
                  <label
                    htmlFor="signin-password"
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '0.25rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                    }}
                  >
                    Password
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      style={{
                        width: '100%',
                        padding: '0.6rem 2.4rem 0.6rem 2.2rem',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: 8,
                        fontSize: '0.875rem',
                        color: '#0f172a',
                        outline: 'none',
                        transition: 'border-color 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                      onFocus={(e) => (e.target.style.borderColor = '#635496')}
                      onBlur={(e) => (e.target.style.borderColor = '#cbd5e1')}
                    />
                    <Lock
                      size={16}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: '#94a3b8',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        color: '#94a3b8',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                {/* Primary Login Button */}
                <button
                  id="signin-submit-btn"
                  type="submit"
                  disabled={isLoading}
                  style={{
                    width: '100%',
                    height: 44,
                    background: '#635496',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 8,
                    fontSize: '0.9375rem',
                    fontWeight: 700,
                    cursor: isLoading ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.5rem',
                    marginTop: '0.5rem',
                    boxShadow: '0 4px 14px rgba(99, 84, 150, 0.25)',
                    transition: 'background 0.15s ease, transform 0.1s ease',
                  }}
                  onMouseEnter={(e) => {
                    if (!isLoading) e.currentTarget.style.background = '#581C87';
                  }}
                  onMouseLeave={(e) => {
                    if (!isLoading) e.currentTarget.style.background = '#635496';
                  }}
                >
                  {isLoading ? (
                    <span>Logging In...</span>
                  ) : (
                    <>
                      <span>Login Now</span>
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>
              </form>

              {/* Switch to Sign Up */}
              <div
                style={{
                  marginTop: '1.5rem',
                  textAlign: 'center',
                  fontSize: '0.8125rem',
                  color: '#64748b',
                }}
              >
                <div>
                  <span>Don't have a workspace? </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigate('/signup');
                      setMode('signup');
                      setErrorMsg('');
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#635496',
                      fontWeight: 700,
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      padding: 0,
                    }}
                  >
                    Create a new Company Workspace as Owner
                  </button>
                </div>
                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '0.65rem' }}>
                  <a
                    href="/pricing"
                    style={{
                      color: '#581C87',
                      fontWeight: 600,
                      textDecoration: 'none',
                      fontSize: '0.8125rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem'
                    }}
                  >
                    <span>View Pricing Plans &amp; Subscription Tiers &rarr;</span>
                  </a>
                </div>
              </div>
            </>
          ) : (
            /* ==================== SIGN UP (OWNER) MODE ==================== */
            <>
              <h2
                style={{
                  fontSize: '1.65rem',
                  fontWeight: 800,
                  color: '#0f172a',
                  margin: '0 0 0.35rem 0',
                  letterSpacing: '-0.01em',
                }}
              >
                Create Company Workspace
              </h2>

              <p style={{ fontSize: '0.8125rem', color: '#64748b', margin: '0 0 1.25rem 0' }}>
                Set up your company tenant and gain full Owner authority over your CRM.
              </p>

              <form onSubmit={handleSignupSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {/* Full Name */}
                <div>
                  <label
                    htmlFor="signup-name"
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '0.25rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                    }}
                  >
                    Full Name
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signup-name"
                      type="text"
                      required
                      value={signupName}
                      onChange={(e) => setSignupName(e.target.value)}
                      placeholder="e.g. Alex Morgan"
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.75rem 0.6rem 2.2rem',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: 8,
                        fontSize: '0.875rem',
                        color: '#0f172a',
                        outline: 'none',
                        transition: 'border-color 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                      onFocus={(e) => (e.target.style.borderColor = '#635496')}
                      onBlur={(e) => (e.target.style.borderColor = '#cbd5e1')}
                    />
                    <User
                      size={16}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: '#94a3b8',
                      }}
                    />
                  </div>
                </div>

                {/* Company / Workspace Name */}
                <div>
                  <label
                    htmlFor="signup-company"
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '0.25rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                    }}
                  >
                    Company / Workspace Name
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signup-company"
                      type="text"
                      required
                      value={signupCompanyName}
                      onChange={(e) => setSignupCompanyName(e.target.value)}
                      placeholder="e.g. Acme Corporation"
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.75rem 0.6rem 2.2rem',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: 8,
                        fontSize: '0.875rem',
                        color: '#0f172a',
                        outline: 'none',
                        transition: 'border-color 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                      onFocus={(e) => (e.target.style.borderColor = '#635496')}
                      onBlur={(e) => (e.target.style.borderColor = '#cbd5e1')}
                    />
                    <Building2
                      size={16}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: '#94a3b8',
                      }}
                    />
                  </div>
                </div>

                {/* Work Email */}
                <div>
                  <label
                    htmlFor="signup-email"
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '0.25rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                    }}
                  >
                    Work Email Address
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signup-email"
                      type="email"
                      required
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="name@company.com"
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.75rem 0.6rem 2.2rem',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: 8,
                        fontSize: '0.875rem',
                        color: '#0f172a',
                        outline: 'none',
                        transition: 'border-color 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                      onFocus={(e) => (e.target.style.borderColor = '#635496')}
                      onBlur={(e) => (e.target.style.borderColor = '#cbd5e1')}
                    />
                    <Mail
                      size={16}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: '#94a3b8',
                      }}
                    />
                  </div>
                </div>

                {/* Password with Show/Hide toggle */}
                <div>
                  <label
                    htmlFor="signup-password"
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '0.25rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                    }}
                  >
                    Password (Min 8 Characters)
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signup-password"
                      type={showSignupPassword ? 'text' : 'password'}
                      required
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="••••••••••••"
                      style={{
                        width: '100%',
                        padding: '0.6rem 2.4rem 0.6rem 2.2rem',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        borderRadius: 8,
                        fontSize: '0.875rem',
                        color: '#0f172a',
                        outline: 'none',
                        transition: 'border-color 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                      onFocus={(e) => (e.target.style.borderColor = '#635496')}
                      onBlur={(e) => (e.target.style.borderColor = '#cbd5e1')}
                    />
                    <Lock
                      size={16}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: '#94a3b8',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignupPassword(!showSignupPassword)}
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: '#94a3b8',
                        padding: 0,
                      }}
                    >
                      {showSignupPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                {/* Submit Button */}
                <button
                  id="signup-submit-btn"
                  type="submit"
                  disabled={isLoading}
                  style={{
                    width: '100%',
                    height: 44,
                    background: '#635496',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 8,
                    fontSize: '0.9375rem',
                    fontWeight: 700,
                    cursor: isLoading ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.5rem',
                    marginTop: '0.5rem',
                    boxShadow: '0 4px 14px rgba(99, 84, 150, 0.25)',
                    transition: 'background 0.15s ease, transform 0.1s ease',
                  }}
                  onMouseEnter={(e) => {
                    if (!isLoading) e.currentTarget.style.background = '#581C87';
                  }}
                  onMouseLeave={(e) => {
                    if (!isLoading) e.currentTarget.style.background = '#635496';
                  }}
                >
                  {isLoading ? (
                    <span>Creating Workspace...</span>
                  ) : (
                    <>
                      <Crown size={16} color="#fbbf24" />
                      <span>Launch Workspace as Owner</span>
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>
              </form>

              {/* Already have an account link */}
              <div
                style={{
                  marginTop: '1.25rem',
                  textAlign: 'center',
                  fontSize: '0.8125rem',
                  color: '#64748b',
                }}
              >
                <span>Already have an account? </span>
                <button
                  type="button"
                  onClick={() => {
                    navigate('/login');
                    setMode('signin');
                    setErrorMsg('');
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#635496',
                    fontWeight: 700,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    padding: 0,
                  }}
                >
                  Sign In to your workspace
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
