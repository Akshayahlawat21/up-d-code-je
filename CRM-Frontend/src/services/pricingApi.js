/**
 * Pricing API Service
 * Dedicated service for retrieving subscription pricing plans.
 * Supports multi-cycle billing durations: Monthly (1 Mo), Semi-Annual (6 Mos), Annual (12 Mos).
 * Prepared for dynamic database integration by the backend database developer.
 */

import { generateCorrelationId } from './api';

const API_BASE = import.meta.env.VITE_GATEWAY_URL
  ? import.meta.env.VITE_GATEWAY_URL.replace(/\/v1\/?$/, '')
  : '';

/**
 * Standardized pricing plans organized by billing cycle and currency.
 * Exactly matches the 3 tiered plans + 1 Contact Sales card requested by TL.
 */
export const PLANS_BY_CYCLE = {
  monthly: {
    USD: [
      {
        id: "plan_standard",
        name: "Standard",
        code: "standard",
        tagline: "Beginner-friendly",
        price: 19,
        price_display: "$19",
        billing_period: "/user/month",
        billing_note: "billed monthly",
        description: "Essential CRM workflows, cadences, and sales pipeline tracking for individual reps and emerging teams.",
        is_popular: false,
        badge: null,
        features: [
          "Workflows & assignment rules",
          "Cadences & lead activity",
          "Reports & live dashboards",
          "Sales pipeline forecasting",
          "Self service portal & CSV import"
        ],
        inherited_from: null,
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_professional",
        name: "Professional",
        code: "professional",
        tagline: "Automation and AI",
        price: 39,
        price_display: "$39",
        billing_period: "/user/month",
        billing_note: "billed monthly",
        description: "Advanced automation, AI agents, CPQ deal management, and email intelligence for high-velocity teams.",
        is_popular: false,
        badge: null,
        features: [
          "AI agents & sales copilot ✨",
          "CPQ & dynamic deal pricing",
          "Email intelligence & inbox sync",
          "Process automation & triggers",
          "Widgets, inventory & custom fields"
        ],
        inherited_from: "Everything in Standard +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_enterprise",
        name: "Enterprise",
        code: "enterprise",
        tagline: "Deep customizability",
        price: 79,
        price_display: "$79",
        billing_period: "/user/month",
        billing_note: "billed monthly",
        description: "Full AI sales assistant, softphone telephony, journey orchestration, and deep enterprise customization.",
        is_popular: true,
        badge: "POPULAR",
        features: [
          "AI sales assistant & live coaching",
          "Integrated WebRTC softphone & PSTN",
          "Journey & workflow orchestration",
          "Territory management & custom BI",
          "Custom functions & customer portals"
        ],
        inherited_from: "Everything in Professional +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_team_license",
        name: "Team License",
        code: "team_license",
        tagline: "Bespoke solutions",
        price: null,
        price_display: "Contact Sales",
        billing_period: "tailored for your organization",
        billing_note: "custom enterprise volume",
        description: "Unlimited team members, dedicated tenant isolation, custom SLAs, and high-touch enterprise deployment.",
        is_popular: false,
        badge: "ENTERPRISE",
        features: [
          "Unlimited Team Members & Seats",
          "Dedicated Tenant & Row-Level Security",
          "Custom CRM Integrations & API SLAs",
          "Dedicated Account Manager & 24/7 SLA"
        ],
        inherited_from: "+ Annual plan",
        button_text: "CHOOSE >",
        action_type: "contact_sales"
      }
    ],
    INR: [
      {
        id: "plan_standard",
        name: "Standard",
        code: "standard",
        tagline: "Beginner-friendly",
        price: 1600,
        price_display: "₹ 1,600",
        billing_period: "/user/month",
        billing_note: "billed monthly",
        description: "Essential CRM workflows, cadences, and sales pipeline tracking for individual reps and emerging teams.",
        is_popular: false,
        badge: null,
        features: [
          "Workflows & assignment rules",
          "Cadences & lead activity",
          "Reports & live dashboards",
          "Sales pipeline forecasting",
          "Self service portal & CSV import"
        ],
        inherited_from: null,
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_professional",
        name: "Professional",
        code: "professional",
        tagline: "Automation and AI",
        price: 2600,
        price_display: "₹ 2,600",
        billing_period: "/user/month",
        billing_note: "billed monthly",
        description: "Advanced automation, AI agents, CPQ deal management, and email intelligence for high-velocity teams.",
        is_popular: false,
        badge: null,
        features: [
          "AI agents & sales copilot ✨",
          "CPQ & dynamic deal pricing",
          "Email intelligence & inbox sync",
          "Process automation & triggers",
          "Widgets, inventory & custom fields"
        ],
        inherited_from: "Everything in Standard +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_enterprise",
        name: "Enterprise",
        code: "enterprise",
        tagline: "Deep customizability",
        price: 3800,
        price_display: "₹ 3,800",
        billing_period: "/user/month",
        billing_note: "billed monthly",
        description: "Full AI sales assistant, softphone telephony, journey orchestration, and deep enterprise customization.",
        is_popular: true,
        badge: "POPULAR",
        features: [
          "AI sales assistant & live coaching",
          "Integrated WebRTC softphone & PSTN",
          "Journey & workflow orchestration",
          "Territory management & custom BI",
          "Custom functions & customer portals"
        ],
        inherited_from: "Everything in Professional +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_team_license",
        name: "Team License",
        code: "team_license",
        tagline: "Bespoke solutions",
        price: null,
        price_display: "Contact Sales",
        billing_period: "tailored for your organization",
        billing_note: "custom enterprise volume",
        description: "Unlimited team members, dedicated tenant isolation, custom SLAs, and high-touch enterprise deployment.",
        is_popular: false,
        badge: "ENTERPRISE",
        features: [
          "Unlimited Team Members & Seats",
          "Dedicated Tenant & Row-Level Security",
          "Custom CRM Integrations & API SLAs",
          "Dedicated Account Manager & 24/7 SLA"
        ],
        inherited_from: "+ Annual plan",
        button_text: "CHOOSE >",
        action_type: "contact_sales"
      }
    ]
  },
  semi_annual: {
    USD: [
      {
        id: "plan_standard",
        name: "Standard",
        code: "standard",
        tagline: "Beginner-friendly",
        price: 15,
        price_display: "$15",
        billing_period: "/user/month",
        billing_note: "billed every 6 months",
        description: "Essential CRM workflows, cadences, and sales pipeline tracking for individual reps and emerging teams.",
        is_popular: false,
        badge: null,
        features: [
          "Workflows & assignment rules",
          "Cadences & lead activity",
          "Reports & live dashboards",
          "Sales pipeline forecasting",
          "Self service portal & CSV import"
        ],
        inherited_from: null,
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_professional",
        name: "Professional",
        code: "professional",
        tagline: "Automation and AI",
        price: 32,
        price_display: "$32",
        billing_period: "/user/month",
        billing_note: "billed every 6 months",
        description: "Advanced automation, AI agents, CPQ deal management, and email intelligence for high-velocity teams.",
        is_popular: false,
        badge: null,
        features: [
          "AI agents & sales copilot ✨",
          "CPQ & dynamic deal pricing",
          "Email intelligence & inbox sync",
          "Process automation & triggers",
          "Widgets, inventory & custom fields"
        ],
        inherited_from: "Everything in Standard +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_enterprise",
        name: "Enterprise",
        code: "enterprise",
        tagline: "Deep customizability",
        price: 65,
        price_display: "$65",
        billing_period: "/user/month",
        billing_note: "billed every 6 months",
        description: "Full AI sales assistant, softphone telephony, journey orchestration, and deep enterprise customization.",
        is_popular: true,
        badge: "POPULAR",
        features: [
          "AI sales assistant & live coaching",
          "Integrated WebRTC softphone & PSTN",
          "Journey & workflow orchestration",
          "Territory management & custom BI",
          "Custom functions & customer portals"
        ],
        inherited_from: "Everything in Professional +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_team_license",
        name: "Team License",
        code: "team_license",
        tagline: "Bespoke solutions",
        price: null,
        price_display: "Contact Sales",
        billing_period: "tailored for your organization",
        billing_note: "custom enterprise volume",
        description: "Unlimited team members, dedicated tenant isolation, custom SLAs, and high-touch enterprise deployment.",
        is_popular: false,
        badge: "ENTERPRISE",
        features: [
          "Unlimited Team Members & Seats",
          "Dedicated Tenant & Row-Level Security",
          "Custom CRM Integrations & API SLAs",
          "Dedicated Account Manager & 24/7 SLA"
        ],
        inherited_from: "+ Annual plan",
        button_text: "CHOOSE >",
        action_type: "contact_sales"
      }
    ],
    INR: [
      {
        id: "plan_standard",
        name: "Standard",
        code: "standard",
        tagline: "Beginner-friendly",
        price: 1450,
        price_display: "₹ 1,450",
        billing_period: "/user/month",
        billing_note: "billed every 6 months",
        description: "Essential CRM workflows, cadences, and sales pipeline tracking for individual reps and emerging teams.",
        is_popular: false,
        badge: null,
        features: [
          "Workflows & assignment rules",
          "Cadences & lead activity",
          "Reports & live dashboards",
          "Sales pipeline forecasting",
          "Self service portal & CSV import"
        ],
        inherited_from: null,
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_professional",
        name: "Professional",
        code: "professional",
        tagline: "Automation and AI",
        price: 2350,
        price_display: "₹ 2,350",
        billing_period: "/user/month",
        billing_note: "billed every 6 months",
        description: "Advanced automation, AI agents, CPQ deal management, and email intelligence for high-velocity teams.",
        is_popular: false,
        badge: null,
        features: [
          "AI agents & sales copilot ✨",
          "CPQ & dynamic deal pricing",
          "Email intelligence & inbox sync",
          "Process automation & triggers",
          "Widgets, inventory & custom fields"
        ],
        inherited_from: "Everything in Standard +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_enterprise",
        name: "Enterprise",
        code: "enterprise",
        tagline: "Deep customizability",
        price: 3400,
        price_display: "₹ 3,400",
        billing_period: "/user/month",
        billing_note: "billed every 6 months",
        description: "Full AI sales assistant, softphone telephony, journey orchestration, and deep enterprise customization.",
        is_popular: true,
        badge: "POPULAR",
        features: [
          "AI sales assistant & live coaching",
          "Integrated WebRTC softphone & PSTN",
          "Journey & workflow orchestration",
          "Territory management & custom BI",
          "Custom functions & customer portals"
        ],
        inherited_from: "Everything in Professional +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_team_license",
        name: "Team License",
        code: "team_license",
        tagline: "Bespoke solutions",
        price: null,
        price_display: "Contact Sales",
        billing_period: "tailored for your organization",
        billing_note: "custom enterprise volume",
        description: "Unlimited team members, dedicated tenant isolation, custom SLAs, and high-touch enterprise deployment.",
        is_popular: false,
        badge: "ENTERPRISE",
        features: [
          "Unlimited Team Members & Seats",
          "Dedicated Tenant & Row-Level Security",
          "Custom CRM Integrations & API SLAs",
          "Dedicated Account Manager & 24/7 SLA"
        ],
        inherited_from: "+ Annual plan",
        button_text: "CHOOSE >",
        action_type: "contact_sales"
      }
    ]
  },
  annual: {
    USD: [
      {
        id: "plan_standard",
        name: "Standard",
        code: "standard",
        tagline: "Beginner-friendly",
        price: 12,
        price_display: "$12",
        billing_period: "/user/month",
        billing_note: "billed annually (Save 35%)",
        description: "Essential CRM workflows, cadences, and sales pipeline tracking for individual reps and emerging teams.",
        is_popular: false,
        badge: null,
        features: [
          "Workflows & assignment rules",
          "Cadences & lead activity",
          "Reports & live dashboards",
          "Sales pipeline forecasting",
          "Self service portal & CSV import"
        ],
        inherited_from: null,
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_professional",
        name: "Professional",
        code: "professional",
        tagline: "Automation and AI",
        price: 25,
        price_display: "$25",
        billing_period: "/user/month",
        billing_note: "billed annually (Save 35%)",
        description: "Advanced automation, AI agents, CPQ deal management, and email intelligence for high-velocity teams.",
        is_popular: false,
        badge: null,
        features: [
          "AI agents & sales copilot ✨",
          "CPQ & dynamic deal pricing",
          "Email intelligence & inbox sync",
          "Process automation & triggers",
          "Widgets, inventory & custom fields"
        ],
        inherited_from: "Everything in Standard +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_enterprise",
        name: "Enterprise",
        code: "enterprise",
        tagline: "Deep customizability",
        price: 49,
        price_display: "$49",
        billing_period: "/user/month",
        billing_note: "billed annually (Save 38%)",
        description: "Full AI sales assistant, softphone telephony, journey orchestration, and deep enterprise customization.",
        is_popular: true,
        badge: "POPULAR",
        features: [
          "AI sales assistant & live coaching",
          "Integrated WebRTC softphone & PSTN",
          "Journey & workflow orchestration",
          "Territory management & custom BI",
          "Custom functions & customer portals"
        ],
        inherited_from: "Everything in Professional +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_team_license",
        name: "Team License",
        code: "team_license",
        tagline: "Bespoke solutions",
        price: null,
        price_display: "Contact Sales",
        billing_period: "tailored for your organization",
        billing_note: "custom enterprise volume",
        description: "Unlimited team members, dedicated tenant isolation, custom SLAs, and high-touch enterprise deployment.",
        is_popular: false,
        badge: "ENTERPRISE",
        features: [
          "Unlimited Team Members & Seats",
          "Dedicated Tenant & Row-Level Security",
          "Custom CRM Integrations & API SLAs",
          "Dedicated Account Manager & 24/7 SLA"
        ],
        inherited_from: "+ Annual plan",
        button_text: "CHOOSE >",
        action_type: "contact_sales"
      }
    ],
    INR: [
      {
        id: "plan_standard",
        name: "Standard",
        code: "standard",
        tagline: "Beginner-friendly",
        price: 1300,
        price_display: "₹ 1,300",
        billing_period: "/user/month",
        billing_note: "billed annually",
        description: "Essential CRM workflows, cadences, and sales pipeline tracking for individual reps and emerging teams.",
        is_popular: false,
        badge: null,
        features: [
          "Workflows & assignment rules",
          "Cadences & lead activity",
          "Reports & live dashboards",
          "Sales pipeline forecasting",
          "Self service portal & CSV import"
        ],
        inherited_from: null,
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_professional",
        name: "Professional",
        code: "professional",
        tagline: "Automation and AI",
        price: 2100,
        price_display: "₹ 2,100",
        billing_period: "/user/month",
        billing_note: "billed annually",
        description: "Advanced automation, AI agents, CPQ deal management, and email intelligence for high-velocity teams.",
        is_popular: false,
        badge: null,
        features: [
          "AI agents & sales copilot ✨",
          "CPQ & dynamic deal pricing",
          "Email intelligence & inbox sync",
          "Process automation & triggers",
          "Widgets, inventory & custom fields"
        ],
        inherited_from: "Everything in Standard +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_enterprise",
        name: "Enterprise",
        code: "enterprise",
        tagline: "Deep customizability",
        price: 3000,
        price_display: "₹ 3,000",
        billing_period: "/user/month",
        billing_note: "billed annually",
        description: "Full AI sales assistant, softphone telephony, journey orchestration, and deep enterprise customization.",
        is_popular: true,
        badge: "POPULAR",
        features: [
          "AI sales assistant & live coaching",
          "Integrated WebRTC softphone & PSTN",
          "Journey & workflow orchestration",
          "Territory management & custom BI",
          "Custom functions & customer portals"
        ],
        inherited_from: "Everything in Professional +",
        button_text: "CHOOSE >",
        action_type: "select"
      },
      {
        id: "plan_team_license",
        name: "Team License",
        code: "team_license",
        tagline: "Bespoke solutions",
        price: null,
        price_display: "Contact Sales",
        billing_period: "tailored for your organization",
        billing_note: "custom enterprise volume",
        description: "Unlimited team members, dedicated tenant isolation, custom SLAs, and high-touch enterprise deployment.",
        is_popular: false,
        badge: "ENTERPRISE",
        features: [
          "Unlimited Team Members & Seats",
          "Dedicated Tenant & Row-Level Security",
          "Custom CRM Integrations & API SLAs",
          "Dedicated Account Manager & 24/7 SLA"
        ],
        inherited_from: "+ Annual plan",
        button_text: "CHOOSE >",
        action_type: "contact_sales"
      }
    ]
  }
};

export const DEFAULT_PLANS = PLANS_BY_CYCLE.monthly.USD;

const PRICING_STORAGE_PREFIX = 'dakini_pricing_cache_v1:';
const pricingResponseCache = new Map();
const pricingInFlightRequests = new Map();

function readStoredPricing(cacheKey) {
  try {
    const raw = localStorage.getItem(`${PRICING_STORAGE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.plans) && parsed.plans.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore storage read/parse errors
  }
  return null;
}

function writeStoredPricing(cacheKey, data) {
  try {
    localStorage.setItem(`${PRICING_STORAGE_PREFIX}${cacheKey}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota/availability errors
  }
}

export async function fetchPricingPlans(cycle = 'monthly', currency = 'USD') {
  const cacheKey = `${cycle}:${currency}`;
  if (pricingResponseCache.has(cacheKey)) {
    return pricingResponseCache.get(cacheKey);
  }

  const stored = readStoredPricing(cacheKey);
  if (stored) {
    pricingResponseCache.set(cacheKey, stored);
    return stored;
  }

  if (pricingInFlightRequests.has(cacheKey)) {
    return pricingInFlightRequests.get(cacheKey);
  }

  // 1. Fetch from Backend / API Gateway proxy (Front -> API -> Backend -> DB/Cache)
  const correlationId = generateCorrelationId();
  const endpoint = `${API_BASE}/api/pricing/plans?cycle=${cycle}&currency=${currency}`;

  const requestPromise = (async () => {
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'X-Correlation-ID': correlationId
        }
      });

      if (res.ok) {
        const json = await res.json();
        if (json && json.cycle === cycle && Array.isArray(json.plans) && json.plans.length > 0) {
          const result = {
            plans: json.plans,
            title: json.title || 'Our Pricing Plans',
            subtitle: json.subtitle || 'Choose the plan that fits your business needs. Upgrade or adjust anytime. Enjoy seamless lead management, automated sales pipelines, and intelligent CRM tools.',
            currency_symbol: json.currency_symbol || (currency === 'INR' ? '₹' : '$'),
            source: 'backend_api'
          };
          pricingResponseCache.set(cacheKey, result);
          writeStoredPricing(cacheKey, result);
          return result;
        }
      }
    } catch {
      // Graceful fallback to client specification structure
    } finally {
      pricingInFlightRequests.delete(cacheKey);
    }

    // 2. Bundled fallback specifications
    const cycleData = PLANS_BY_CYCLE[cycle] || PLANS_BY_CYCLE.monthly;
    const plans = cycleData[currency] || cycleData.USD;

    return {
      plans: plans,
      title: 'Our Pricing Plans',
      subtitle: 'Choose the plan that fits your business needs. Upgrade or adjust anytime. Enjoy seamless lead management, automated sales pipelines, and intelligent CRM tools.',
      currency_symbol: currency === 'INR' ? '₹' : '$',
      source: 'frontend_specs'
    };
  })();

  pricingInFlightRequests.set(cacheKey, requestPromise);
  return requestPromise;
}
