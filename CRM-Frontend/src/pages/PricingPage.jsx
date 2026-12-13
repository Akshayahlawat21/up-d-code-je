import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Sparkles,
  Shield,
  ArrowLeft,
  X,
  Building,
  LayoutDashboard,
  LogIn,
  Sun,
  Moon,
  Phone,
  Zap,
  Globe
} from 'lucide-react';
import { fetchPricingPlans, PLANS_BY_CYCLE } from '../services/pricingApi';
import { useCRM } from '../context/CRMContext';
import '../styles/pricing.css';

export default function PricingPage() {
  const { isAuthenticated, theme, toggleTheme } = useCRM();
  
  // Billing cycle toggle: 'monthly' | 'semi_annual' | 'annual'
  const [billingCycle, setBillingCycle] = useState('monthly');
  // Currency toggle: 'USD' | 'INR' (matches ₹ from reference image)
  const [currency, setCurrency] = useState('USD');

  const [plans, setPlans] = useState(() => {
    const cycleData = PLANS_BY_CYCLE.monthly;
    return cycleData.USD;
  });
  const [loading, setLoading] = useState(false);
  const [pageMeta, setPageMeta] = useState({
    title: "Our Pricing Plans",
    subtitle: "Choose the plan that fits your business needs. Upgrade or adjust anytime. Enjoy seamless lead management, automated sales pipelines, and intelligent CRM tools."
  });

  // Modal interaction states (No payment gateway)
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [showSalesModal, setShowSalesModal] = useState(false);
  const [salesSubmitted, setSalesSubmitted] = useState(false);
  const [salesForm, setSalesForm] = useState({
    name: '',
    email: '',
    phone: '',
    company: '',
    teamSize: '10-50',
    notes: ''
  });

  // Load plans whenever billingCycle or currency changes
  useEffect(() => {
    let isMounted = true;
    async function loadPlans() {
      try {
        setLoading(true);
        const data = await fetchPricingPlans(billingCycle, currency);
        if (isMounted) {
          setPlans(data.plans || []);
          console.log(`[PricingPage] Applied ${data.plans?.length || 0} plans from ${data.source} (${billingCycle}, ${currency})`);
          if (data.title) {
            setPageMeta((prev) => ({
              ...prev,
              title: data.title,
              subtitle: data.subtitle || prev.subtitle
            }));
          }
        }
      } catch (err) {
        console.error("Failed to load pricing plans:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadPlans();
    return () => { isMounted = false; };
  }, [billingCycle, currency]);

  const handleSelectPlan = (plan) => {
    if (plan.action_type === 'contact_sales' || !plan.price) {
      setShowSalesModal(true);
    } else {
      setSelectedPlan(plan);
    }
  };

  const handleSalesSubmit = (e) => {
    e.preventDefault();
    setSalesSubmitted(true);
    setTimeout(() => {
      setShowSalesModal(false);
      setSalesSubmitted(false);
      setSalesForm({ name: '', email: '', phone: '', company: '', teamSize: '10-50', notes: '' });
    }, 2200);
  };

  return (
    <div className={`pricing-page-container ${theme === 'dark' ? 'theme-dark' : 'theme-light'}`}>
      {/* Top Navigation Bar */}
      <div className="pricing-top-bar">
        <Link to={isAuthenticated ? "/dashboard" : "/login"} className="pricing-back-btn">
          <ArrowLeft size={14} />
          <span>{isAuthenticated ? "Back to Dashboard" : "Back to Sign In"}</span>
        </Link>

        <div className="pricing-top-actions">
          {/* Currency Switcher ($ USD / ₹ INR) */}
          <div className="pricing-currency-pill-group">
            <button
              type="button"
              className={`currency-pill-btn ${currency === 'USD' ? 'active' : ''}`}
              onClick={() => setCurrency('USD')}
              title="Show USD prices ($)"
            >
              $ USD
            </button>
            <button
              type="button"
              className={`currency-pill-btn ${currency === 'INR' ? 'active' : ''}`}
              onClick={() => setCurrency('INR')}
              title="Show INR prices (₹)"
            >
              ₹ INR
            </button>
          </div>

          {/* Theme Toggle Button */}
          <button
            type="button"
            className="pricing-theme-toggle"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? (
              <Sun size={17} color="#f59e0b" />
            ) : (
              <Moon size={17} color="#64748b" />
            )}
          </button>

          {isAuthenticated ? (
            <Link to="/dashboard" className="pricing-auth-btn">
              <LayoutDashboard size={14} />
              <span>Open CRM</span>
            </Link>
          ) : (
            <Link to="/login" className="pricing-auth-btn">
              <LogIn size={14} />
              <span>Sign In</span>
            </Link>
          )}
        </div>
      </div>

      {/* Header Section */}
      <header className="pricing-header">
        <h1 className="pricing-title">{pageMeta.title}</h1>
        <p className="pricing-subtitle">{pageMeta.subtitle}</p>

        {/* Dynamic Billing Cycle Switcher: 1 Month | 6 Months | 12 Months */}
        <div className="pricing-billing-switch-wrapper">
          <div className="pricing-billing-switcher" role="tablist" aria-label="Billing cycle selector">
            <button
              type="button"
              role="tab"
              aria-selected={billingCycle === 'monthly'}
              className={`billing-cycle-tab ${billingCycle === 'monthly' ? 'active' : ''}`}
              onClick={() => setBillingCycle('monthly')}
            >
              <span>Monthly</span>
              <span className="billing-tab-tag">1 Month</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={billingCycle === 'semi_annual'}
              className={`billing-cycle-tab ${billingCycle === 'semi_annual' ? 'active' : ''}`}
              onClick={() => setBillingCycle('semi_annual')}
            >
              <span>Semi-Annual</span>
              <span className="billing-discount-badge">6 Mos • Save 15%</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={billingCycle === 'annual'}
              className={`billing-cycle-tab ${billingCycle === 'annual' ? 'active' : ''}`}
              onClick={() => setBillingCycle('annual')}
            >
              <span>Annually</span>
              <span className="billing-discount-badge best-deal">12 Mos • Save 25%</span>
            </button>
          </div>
        </div>
      </header>

      {/* 4 Cards Grid (3 Tier Plans + 1 Contact Sales) */}
      <main className="pricing-grid">
        {plans.map((plan) => {
          const isPopular = plan.is_popular || plan.badge === 'POPULAR';
          return (
            <div
              key={plan.id}
              className={`pricing-card ${isPopular ? 'is-popular' : ''}`}
            >
              {/* Popular Ribbon */}
              {isPopular && (
                <div className="popular-ribbon-wrapper">
                  <div className="popular-ribbon">Most Popular</div>
                </div>
              )}

              {/* Plan Header */}
              <div className="plan-header">
                <div className="plan-name">{plan.name}</div>
                {plan.tagline && (
                  <div className="plan-tagline">{plan.tagline}</div>
                )}
                <div className={`plan-price ${plan.price === null ? 'contact-sales' : ''}`}>
                  {plan.price_display}
                </div>
                {/* Specific per user per month indicator as requested by TL */}
                <div className="plan-billing">{plan.billing_period}</div>
                {plan.billing_note && (
                  <div className="plan-billing-note">{plan.billing_note}</div>
                )}
              </div>

              <div className="plan-divider" />

              {/* Features List with checks */}
              <ul className="plan-features-list">
                {plan.features?.map((feature, idx) => (
                  <li key={idx} className="plan-feature-item">
                    <Check size={16} strokeWidth={2.6} className="plan-feature-check" />
                    <span>{feature}</span>
                  </li>
                ))}

                {/* Inherited Tier (e.g., Everything in Standard +, + Annual plan) */}
                {plan.inherited_from && (
                  <li className="plan-inherited">
                    <span className="plan-inherited-plus">+</span>
                    <span>{plan.inherited_from}</span>
                  </li>
                )}
              </ul>

              {/* Bottom Pill Action Button */}
              <div>
                <button
                  type="button"
                  className="plan-choose-btn"
                  onClick={() => handleSelectPlan(plan)}
                >
                  <span>{plan.button_text || "CHOOSE >"}</span>
                </button>
              </div>
            </div>
          );
        })}
      </main>

      {/* Bottom Footnote */}
      <footer className="pricing-footer-note">
        <Shield size={14} />
        <span>Dakini CRM Architecture • No payment gateway required. Ready for dynamic database integration.</span>
      </footer>

      {/* Plan Selected Confirmation Modal (No payment gateway) */}
      {selectedPlan && (
        <div className="pricing-modal-overlay" onClick={() => setSelectedPlan(null)}>
          <div className="pricing-modal-content" onClick={(e) => e.stopPropagation()}>
            <button className="pricing-modal-close" onClick={() => setSelectedPlan(null)}>
              <X size={20} />
            </button>

            <div className="pricing-modal-header">
              <div className="pricing-modal-icon-badge">
                <Sparkles size={24} />
              </div>
              <h2 className="pricing-modal-title">
                {selectedPlan.name} Plan Selected
              </h2>
              <div className="pricing-modal-price-display">
                {selectedPlan.price_display}{' '}
                <span className="pricing-modal-billing-period">
                  {selectedPlan.billing_period}
                </span>
              </div>
              <p className="pricing-modal-description">
                {selectedPlan.description}
              </p>
            </div>

            <div className="pricing-entitlements-box">
              <div className="pricing-entitlements-header">
                Entitlements Included ({billingCycle === 'monthly' ? '1 Month' : billingCycle === 'semi_annual' ? '6 Months' : 'Annual'} Term):
              </div>
              <div className="pricing-entitlements-list">
                {selectedPlan.features.map((f, i) => (
                  <div key={i} className="pricing-entitlement-item">
                    <Check size={14} className="pricing-entitlement-check" />
                    <span>{f}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="modal-notice-banner">
              <strong>Notice:</strong> Payment gateway integration is intentionally disabled per specification. Your workspace entitlement has been selected.
            </div>

            <button
              type="button"
              className="plan-choose-btn modal-submit-btn"
              onClick={() => setSelectedPlan(null)}
            >
              Activate Plan &amp; Continue
            </button>
          </div>
        </div>
      )}

      {/* Contact Sales Modal for Team License */}
      {showSalesModal && (
        <div className="pricing-modal-overlay" onClick={() => setShowSalesModal(false)}>
          <div className="pricing-modal-content" onClick={(e) => e.stopPropagation()}>
            <button className="pricing-modal-close" onClick={() => setShowSalesModal(false)}>
              <X size={20} />
            </button>

            {salesSubmitted ? (
              <div className="pricing-sales-success">
                <div className="pricing-sales-success-icon">
                  <Check size={28} />
                </div>
                <h3 className="pricing-modal-title">
                  Inquiry Received!
                </h3>
                <p className="pricing-modal-description">
                  Thank you! Our enterprise sales engineering team will reach out to tailor your team license onboarding.
                </p>
              </div>
            ) : (
              <>
                <div className="pricing-sales-header">
                  <div className="pricing-modal-icon-badge">
                    <Building size={22} />
                  </div>
                  <div>
                    <h3 className="pricing-modal-title" style={{ textAlign: 'left', margin: 0 }}>
                      Contact Team Sales
                    </h3>
                    <p className="pricing-modal-description" style={{ textAlign: 'left', margin: 0 }}>
                      Custom Team License &amp; Dedicated Deployment
                    </p>
                  </div>
                </div>

                <form onSubmit={handleSalesSubmit} className="pricing-sales-form">
                  <div className="pricing-form-group">
                    <label className="pricing-form-label">Full Name</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Elena Rostova"
                      className="pricing-form-input"
                      value={salesForm.name}
                      onChange={(e) => setSalesForm({ ...salesForm, name: e.target.value })}
                    />
                  </div>

                  <div className="pricing-form-row">
                    <div className="pricing-form-group">
                      <label className="pricing-form-label">Work Email</label>
                      <input
                        type="email"
                        required
                        placeholder="name@company.com"
                        className="pricing-form-input"
                        value={salesForm.email}
                        onChange={(e) => setSalesForm({ ...salesForm, email: e.target.value })}
                      />
                    </div>
                    <div className="pricing-form-group">
                      <label className="pricing-form-label">Phone Number</label>
                      <input
                        type="tel"
                        required
                        placeholder="+1 (555) 000-0000"
                        className="pricing-form-input"
                        value={salesForm.phone}
                        onChange={(e) => setSalesForm({ ...salesForm, phone: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="pricing-form-row">
                    <div className="pricing-form-group">
                      <label className="pricing-form-label">Company</label>
                      <input
                        type="text"
                        required
                        placeholder="Company Name"
                        className="pricing-form-input"
                        value={salesForm.company}
                        onChange={(e) => setSalesForm({ ...salesForm, company: e.target.value })}
                      />
                    </div>
                    <div className="pricing-form-group">
                      <label className="pricing-form-label">Team Size</label>
                      <select
                        className="pricing-form-select"
                        value={salesForm.teamSize}
                        onChange={(e) => setSalesForm({ ...salesForm, teamSize: e.target.value })}
                      >
                        <option value="5-20">5 – 20 seats</option>
                        <option value="20-50">20 – 50 seats</option>
                        <option value="50-200">50 – 200 seats</option>
                        <option value="200+">200+ Enterprise seats</option>
                      </select>
                    </div>
                  </div>

                  <div className="pricing-form-group">
                    <label className="pricing-form-label">Requirements / Notes</label>
                    <textarea
                      rows={2}
                      placeholder="Multi-region routing, custom SLA, dedicated tenant..."
                      className="pricing-form-textarea"
                      value={salesForm.notes}
                      onChange={(e) => setSalesForm({ ...salesForm, notes: e.target.value })}
                    />
                  </div>

                  <div className="pricing-sales-direct-phone">
                    <Phone size={13} />
                    <span>Or call sales directly: <a href="tel:+18005550199">+1 (800) 555-0199</a></span>
                  </div>

                  <button
                    type="submit"
                    className="plan-choose-btn modal-submit-btn"
                  >
                    Submit Sales Inquiry
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
