// Subscription plan catalogue — single source of truth.
// Only annual billing is offered. Prices are in NGN (kobo for Paystack = amount * 100).

const PLANS = {
  starter: {
    code: 'starter',
    name: 'Starter',
    priceNgn: 400000,
    annualPriceNgn: 400000,
    billingInterval: 'annual',
    branchLimit: 1,
    memberLimit: 250,
    multiBranch: false,
    description: 'Single branch (up to 250 members) — ₦400,000 / year (billed annually).',
  },
  growth: {
    code: 'growth',
    name: 'Growth',
    priceNgn: 800000,
    annualPriceNgn: 800000,
    billingInterval: 'annual',
    branchLimit: 3,
    memberLimit: 500,
    multiBranch: true,
    description: 'Up to 3 branches or 500 members — ₦800,000 / year (billed annually).',
  },
  enterprise: {
    code: 'enterprise',
    name: 'Enterprise',
    priceNgn: null, // contact admin
    annualPriceNgn: null,
    billingInterval: 'annual',
    branchLimit: null, // unlimited
    memberLimit: null, // unlimited
    multiBranch: true,
    description: '10+ branches or 5,000+ members (annual custom billing).',
  },
};

const PLAN_CODES = Object.keys(PLANS);

function getPlan(code) {
  return PLANS[code] || null;
}

module.exports = { PLANS, PLAN_CODES, getPlan };
