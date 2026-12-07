import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { buildTenantDbName, createTenantModel } from '../tenancy/tenantDb.js';
import { runWithTenant, getCurrentTenantDbName } from '../tenancy/tenantContext.js';
import {
  normalizeStartOfDayIST,
  normalizeEndOfDayIST,
  computeDaysRemainingIST,
  buildSubscriptionWarning,
  calculatePlanQuote,
  isHrOrAdminUser
} from '../services/subscription.service.js';
import {
  SUBSCRIPTION_PLANS,
  KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE
} from '../config/subscriptionPlans.js';
import {
  issuePreAuthPaymentToken,
  verifyPreAuthPaymentToken
} from '../services/payment.service.js';

test('buildTenantDbName always stays <= 38 bytes for MongoDB Atlas', () => {
  const shortName = buildTenantDbName('acme');
  assert.equal(shortName, 'digi_tenant_acme');
  assert.ok(Buffer.byteLength(shortName, 'utf8') <= 38);

  const longSlug = 'very-long-organization-name-exceeding-atlas-database-limit-2026';
  const truncated = buildTenantDbName(longSlug);
  assert.ok(truncated.startsWith('digi_tenant_'));
  assert.ok(Buffer.byteLength(truncated, 'utf8') <= 38, `Expected <= 38 bytes, got ${Buffer.byteLength(truncated, 'utf8')} (${truncated})`);
  assert.equal(truncated, buildTenantDbName(longSlug), 'Should be deterministic');
});

test('AsyncLocalStorage runWithTenant + createTenantModel Proxy switches DB cleanly', () => {
  const testSchema = new mongoose.Schema({ label: String });
  const ProxyModel = createTenantModel('TenantIsolationSmoke', testSchema);

  assert.equal(ProxyModel.isTenantProxy, true);

  let dbA = '';
  let dbB = '';
  runWithTenant('digi_tenant_alpha', () => {
    dbA = getCurrentTenantDbName();
    assert.equal(ProxyModel.db.name, 'digi_tenant_alpha');
    const doc = new ProxyModel({ label: 'alpha-doc' });
    assert.equal(doc.label, 'alpha-doc');
  });

  runWithTenant('digi_tenant_beta', () => {
    dbB = getCurrentTenantDbName();
    assert.equal(ProxyModel.db.name, 'digi_tenant_beta');
  });

  assert.equal(dbA, 'digi_tenant_alpha');
  assert.equal(dbB, 'digi_tenant_beta');
});

test('IST date normalization & 4-day expiry warning boundaries', () => {
  const start = normalizeStartOfDayIST('2026-12-10T14:22:00Z');
  const end = normalizeEndOfDayIST('2026-12-10T01:00:00Z');
  // 2026-12-10 00:00:00 IST == 2026-12-09T18:30:00.000Z
  assert.equal(start.toISOString(), '2026-12-09T18:30:00.000Z');
  // 2026-12-10 23:59:59.999 IST == 2026-12-10T18:29:59.999Z
  assert.equal(end.toISOString(), '2026-12-10T18:29:59.999Z');

  const sub = {
    status: 'active',
    planCode: 'starter',
    planName: 'Starter',
    endDate: end
  };

  // 5 days before -> no warning
  assert.equal(computeDaysRemainingIST(end, new Date('2026-12-05T10:00:00+05:30')), 5);
  assert.equal(buildSubscriptionWarning(sub, new Date('2026-12-05T10:00:00+05:30')), null);

  // 4 days before -> warning
  const warn4 = buildSubscriptionWarning(sub, new Date('2026-12-06T10:00:00+05:30'));
  assert.ok(warn4);
  assert.equal(warn4.daysRemaining, 4);

  // Same day (0 days remaining) -> warning
  const warn0 = buildSubscriptionWarning(sub, new Date('2026-12-10T20:00:00+05:30'));
  assert.ok(warn0);
  assert.equal(warn0.daysRemaining, 0);

  // Day after -> overdue (negative, no warning -> should expire)
  assert.equal(computeDaysRemainingIST(end, new Date('2026-12-11T09:05:00+05:30')), -1);
  assert.equal(buildSubscriptionWarning(sub, new Date('2026-12-11T09:05:00+05:30')), null);
});

test('Subscription plans, pricing, and one-time setup fee logic', () => {
  assert.equal(SUBSCRIPTION_PLANS.starter.pricing.monthly, 1799);
  assert.equal(SUBSCRIPTION_PLANS.starter.pricing['6_months'], 9890);
  assert.equal(SUBSCRIPTION_PLANS.starter.pricing['12_months'], 17990);
  assert.equal(SUBSCRIPTION_PLANS.starter.setupFee, 0);
  assert.equal(SUBSCRIPTION_PLANS.starter.maxUsers, 10);
  assert.equal(SUBSCRIPTION_PLANS.starter.maxActiveClients, 20);

  assert.equal(SUBSCRIPTION_PLANS.growth.pricing.monthly, 4499);
  assert.equal(SUBSCRIPTION_PLANS.growth.pricing['6_months'], 24740);
  assert.equal(SUBSCRIPTION_PLANS.growth.pricing['12_months'], 44990);
  assert.equal(SUBSCRIPTION_PLANS.growth.setupFee, 0);
  assert.equal(SUBSCRIPTION_PLANS.growth.maxUsers, 30);
  assert.equal(SUBSCRIPTION_PLANS.growth.maxActiveClients, 40);

  assert.equal(SUBSCRIPTION_PLANS.pro.pricing.monthly, 9499);
  assert.equal(SUBSCRIPTION_PLANS.pro.pricing['6_months'], 52240);
  assert.equal(SUBSCRIPTION_PLANS.pro.pricing['12_months'], 94990);
  assert.equal(SUBSCRIPTION_PLANS.pro.setupFee, 0);
  assert.equal(SUBSCRIPTION_PLANS.pro.maxUsers, 40);
  assert.equal(SUBSCRIPTION_PLANS.pro.maxActiveClients, null);

  // First activation has 0 setup fee
  const firstQuote = calculatePlanQuote({ setupFeePaid: false }, { planCode: 'growth', billingCycle: '6_months' });
  assert.equal(firstQuote.amount, 24740);
  assert.equal(firstQuote.setupFee, 0);
  assert.equal(firstQuote.totalAmount, 24740);

  // Renewal also has 0 setup fee
  const renewalQuote = calculatePlanQuote({ setupFeePaid: true }, { planCode: 'growth', billingCycle: '6_months' });
  assert.equal(renewalQuote.amount, 24740);
  assert.equal(renewalQuote.setupFee, 0);
  assert.equal(renewalQuote.totalAmount, 24740);
});

test('isHrOrAdminUser restricts 4-day warnings strictly to HR & Admin users', () => {
  assert.equal(isHrOrAdminUser({ role: 'hr', role_id: '1' }), true);
  assert.equal(isHrOrAdminUser({ role: 'admin', role_id: '2' }), true);
  assert.equal(isHrOrAdminUser({ role: 'employee', role_id: '3', department: 'HR & Admin' }), true);
  assert.equal(isHrOrAdminUser({ role: 'employee', role_id: '3', department: 'Development' }), false);
  assert.equal(isHrOrAdminUser({ role: 'digital_marketer', role_id: '4', department: 'Marketing' }), false);
  assert.equal(isHrOrAdminUser({ role: 'superadmin', role_id: '0', isSuperAdmin: true }), false);
});

test('Pre-auth direct payment token roundtrip & exact KOD BRAND block message', () => {
  assert.ok(KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE.includes('Please contact KOD BRAND'));
  assert.ok(KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE.includes('mail: kodbrandsolution@gmail.com'));
  assert.ok(KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE.includes('ph no: +91 967 800 7291'));

  const token = issuePreAuthPaymentToken({
    userId: '65f000000000000000000001',
    email: 'admin@acme.com',
    name: 'Acme Admin',
    organizationId: '65f000000000000000000002',
    role: 'admin',
    role_id: '2'
  });
  const decoded = verifyPreAuthPaymentToken(token);
  assert.equal(decoded.purpose, 'org_direct_payment');
  assert.equal(decoded.email, 'admin@acme.com');
  assert.equal(decoded.organizationId, '65f000000000000000000002');
});
