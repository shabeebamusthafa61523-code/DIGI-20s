export const KOD_BRAND_CONTACT = {
  company: 'KOD BRAND',
  email: 'kodbrandsolution@gmail.com',
  phone: '+91 967 800 7291'
};

export const KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE =
  'Your organization does not have an active subscription. Please contact KOD BRAND\n' +
  'mail: kodbrandsolution@gmail.com\n' +
  'ph no: +91 967 800 7291';

export const BILLING_CYCLE_MONTHS = {
  monthly: 1,
  '6_months': 6,
  '12_months': 12
};

export const SUBSCRIPTION_PLANS = {
  starter: {
    code: 'starter',
    name: 'Starter',
    tagline: 'Essential CRM & workforce suite for growing teams',
    currency: 'INR',
    pricing: {
      monthly: 1799,
      '6_months': 9890,
      '12_months': 17990
    },
    setupFee: 0,
    maxUsers: 10,
    maxActiveClients: 20,
    allFeaturesUnlocked: true
  },
  growth: {
    code: 'growth',
    name: 'Growth',
    tagline: 'Expanded capacity for scaling agencies & multi-team operations',
    currency: 'INR',
    pricing: {
      monthly: 4499,
      '6_months': 24740,
      '12_months': 44990
    },
    setupFee: 0,
    maxUsers: 30,
    maxActiveClients: 40,
    allFeaturesUnlocked: true
  },
  pro: {
    code: 'pro',
    name: 'Pro',
    tagline: 'Maximum team capacity with unlimited active clients',
    currency: 'INR',
    pricing: {
      monthly: 9499,
      '6_months': 52240,
      '12_months': 94990
    },
    setupFee: 0,
    maxUsers: 40,
    maxActiveClients: null, // Unlimited
    allFeaturesUnlocked: true
  }
};

export const getPlanPreset = (planCode) => {
  return SUBSCRIPTION_PLANS[String(planCode || '').toLowerCase().trim()] || null;
};

export const getPlanList = () => {
  return Object.values(SUBSCRIPTION_PLANS);
};

export const getDirectPaymentBankInfo = () => ({
  upiId: process.env.KODBRAND_UPI_ID || process.env.PAYMENT_UPI_ID || 'kodbrandsolution@okicici',
  upiName: process.env.KODBRAND_UPI_NAME || 'KOD BRAND SOLUTIONS',
  bankName: process.env.KODBRAND_BANK_NAME || 'HDFC Bank',
  accountHolder: process.env.KODBRAND_ACCOUNT_HOLDER || 'KOD BRAND SOLUTIONS',
  accountNumber: process.env.KODBRAND_BANK_ACCOUNT || 'Contact KOD BRAND for Account No',
  ifsc: process.env.KODBRAND_BANK_IFSC || 'HDFC0000001',
  razorpayEnabled: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || 'rzp_test_kodbrand_sandbox'
});
