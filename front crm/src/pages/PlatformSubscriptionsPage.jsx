import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Building2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  History,
  Users,
  Briefcase,
  CreditCard,
  Clock,
  CheckCircle2,
  XCircle,
  X,
  Loader2,
  Calendar,
  Ban,
  Play,
  Receipt
} from 'lucide-react';
import { useToast } from '../components/ToastProvider';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const buildUrl = (path) => (API_BASE.endsWith('/v1') ? `${API_BASE}${path}` : `${API_BASE}/v1${path}`);

const getAuthHeaders = () => {
  const rawToken = localStorage.getItem('token');
  const clean = rawToken ? rawToken.replace(/^"(.*)"$/, '$1').replace(/"/g, '').replace(/^Bearer\s+/i, '').trim() : '';
  return {
    'Content-Type': 'application/json',
    ...(clean ? { Authorization: `Bearer ${clean}` } : {})
  };
};

const formatDateIST = (dateStr) => {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return '—';
  }
};

const toISTDateInput = (dateInput = new Date()) => {
  try {
    const d = new Date(dateInput);
    const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
    return ist.toISOString().slice(0, 10);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const addMonthsToDateInput = (startDateStr, months = 1) => {
  try {
    const [y, m, d] = String(startDateStr || toISTDateInput()).split('-').map(Number);
    const totalMonths = (y * 12 + (m - 1)) + Number(months || 1);
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonthIndex = totalMonths % 12;
    const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
    const targetDay = Math.min(d || 1, lastDay);
    const pad = (n) => String(n).padStart(2, '0');
    return `${targetYear}-${pad(targetMonthIndex + 1)}-${pad(targetDay)}`;
  } catch {
    return toISTDateInput();
  }
};

const computeCycleMonths = (cycle) => (cycle === '6_months' ? 6 : cycle === '12_months' ? 12 : 1);

const computeSlugPreview = (val) =>
  String(val || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'company';

const PlatformSubscriptionsPage = () => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState('organizations'); // 'organizations' | 'payments'
  const [plans, setPlans] = useState([]);
  const [organizations, setOrganizations] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Modals
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [subModalOrg, setSubModalOrg] = useState(null);
  const [validityModalOrg, setValidityModalOrg] = useState(null);
  const [validityForm, setValidityForm] = useState({
    startDate: '',
    endDate: '',
    maxUsers: '',
    maxActiveClients: '',
    notes: ''
  });
  const [historyModalOrg, setHistoryModalOrg] = useState(null);
  const [historyData, setHistoryData] = useState({ history: [], payments: [] });
  const [usersModalOrg, setUsersModalOrg] = useState(null);
  const [orgUsers, setOrgUsers] = useState([]);

  // Create Organization Form
  const [newOrgForm, setNewOrgForm] = useState({
    name: '',
    slug: '',
    primaryEmail: '',
    phone: '',
    adminName: '',
    adminEmail: '',
    adminPassword: '',
    adminPhone: '',
    initialPlanCode: '',
    initialBillingCycle: 'monthly',
    initialPaymentMethod: 'manual',
    initialPaymentReference: ''
  });

  // Manage Subscription Form
  const [subForm, setSubForm] = useState({
    planCode: 'starter',
    billingCycle: 'monthly',
    amount: 1799,
    maxUsers: 10,
    maxActiveClients: 20,
    startDate: toISTDateInput(),
    endDate: '',
    paymentMethod: 'manual',
    paymentReference: '',
    notes: ''
  });

  const loadPlatformData = useCallback(async () => {
    setLoading(true);
    try {
      const [plansRes, orgsRes, payRes] = await Promise.all([
        fetch(buildUrl('/platform/plans'), { headers: getAuthHeaders() }),
        fetch(buildUrl('/platform/organizations'), { headers: getAuthHeaders() }),
        fetch(buildUrl('/platform/payments'), { headers: getAuthHeaders() })
      ]);

      const [plansJson, orgsJson, payJson] = await Promise.all([
        plansRes.json(),
        orgsRes.json(),
        payRes.json()
      ]);

      if (plansRes.ok && plansJson?.data) setPlans(plansJson.data.plans || []);
      if (orgsRes.ok && orgsJson?.data) setOrganizations(orgsJson.data || []);
      if (payRes.ok && payJson?.data) setPayments(payJson.data || []);
    } catch (err) {
      showToast('Failed to load platform subscription data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadPlatformData();
  }, [loadPlatformData]);

  const metrics = useMemo(() => {
    const totalOrgs = organizations.length;
    const activeSubs = organizations.filter((o) => o.isSubscriptionActive).length;
    const expiringSoon = organizations.filter(
      (o) => o.isSubscriptionActive && o.daysRemaining !== null && o.daysRemaining >= 0 && o.daysRemaining <= 4
    ).length;
    const lockedOrgs = totalOrgs - activeSubs;
    const pendingPayments = payments.filter((p) => p.status === 'pending_verification').length;
    return { totalOrgs, activeSubs, expiringSoon, lockedOrgs, pendingPayments };
  }, [organizations, payments]);

  const openManageSubscriptionModal = (org) => {
    const presetPlanCode = org.subscription?.planCode && ['starter', 'growth', 'pro'].includes(org.subscription.planCode)
      ? org.subscription.planCode
      : (org.subscription?.planCode === 'custom' ? 'custom' : 'starter');
    const cycle = org.subscription?.billingCycle || 'monthly';
    const presetObj = plans.find((p) => p.code === presetPlanCode);
    const calcAmount = presetObj
      ? Number(presetObj.pricing?.[cycle === 'custom' ? 'monthly' : cycle] ?? presetObj.pricing?.monthly ?? 0)
      : Number(org.subscription?.amount || 0);

    const defaultStart = org.subscription?.startDate ? toISTDateInput(org.subscription.startDate) : toISTDateInput();
    const defaultEnd = org.subscription?.endDate
      ? toISTDateInput(org.subscription.endDate)
      : addMonthsToDateInput(defaultStart, computeCycleMonths(cycle));

    setSubForm({
      planCode: presetPlanCode,
      billingCycle: cycle,
      amount: calcAmount,
      maxUsers: org.subscription?.maxUsers ?? presetObj?.maxUsers ?? 10,
      maxActiveClients: org.subscription?.maxActiveClients === null ? '' : (org.subscription?.maxActiveClients ?? presetObj?.maxActiveClients ?? ''),
      startDate: defaultStart,
      endDate: defaultEnd,
      paymentMethod: 'manual',
      paymentReference: '',
      notes: ''
    });
    setSubModalOrg(org);
  };

  const openEditValidityModal = (org) => {
    const sub = org.subscription;
    setValidityForm({
      startDate: sub?.startDate ? toISTDateInput(sub.startDate) : toISTDateInput(),
      endDate: sub?.endDate ? toISTDateInput(sub.endDate) : toISTDateInput(),
      maxUsers: sub?.maxUsers === null || sub?.maxUsers === undefined ? '' : String(sub.maxUsers),
      maxActiveClients: sub?.maxActiveClients === null || sub?.maxActiveClients === undefined ? '' : String(sub.maxActiveClients),
      notes: sub?.notes || ''
    });
    setValidityModalOrg(org);
  };

  const handleSaveValidity = async (e) => {
    e.preventDefault();
    if (!validityModalOrg) return;
    setSubmitting(true);
    try {
      const payload = {
        startDate: validityForm.startDate,
        endDate: validityForm.endDate,
        maxUsers: validityForm.maxUsers === '' ? null : Number(validityForm.maxUsers),
        maxActiveClients: validityForm.maxActiveClients === '' ? null : Number(validityForm.maxActiveClients),
        notes: validityForm.notes
      };
      const res = await fetch(buildUrl(`/platform/organizations/${validityModalOrg.id}/subscription/validity`), {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Failed to update validity.', 'error');
        return;
      }
      showToast(json?.message || 'Subscription validity updated!', 'success');
      setValidityModalOrg(null);
      await loadPlatformData();
    } catch (err) {
      showToast(err.message || 'Error updating validity.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePlanOrCycleChange = (nextPlanCode, nextCycle) => {
    const planCode = nextPlanCode ?? subForm.planCode;
    const billingCycle = nextCycle ?? subForm.billingCycle;
    const preset = plans.find((p) => p.code === planCode);

    setSubForm((prev) => {
      const nextStart = prev.startDate || toISTDateInput();
      const nextEnd = billingCycle === 'custom'
        ? (prev.endDate || nextStart)
        : addMonthsToDateInput(nextStart, computeCycleMonths(billingCycle));

      if (preset) {
        const effectiveCycle = billingCycle === 'custom' ? 'monthly' : billingCycle;
        const calcAmount = Number(preset.pricing?.[effectiveCycle] ?? preset.pricing?.monthly ?? 0);
        return {
          ...prev,
          planCode,
          billingCycle,
          startDate: nextStart,
          endDate: nextEnd,
          amount: calcAmount,
          maxUsers: preset.maxUsers ?? '',
          maxActiveClients: preset.maxActiveClients === null ? '' : preset.maxActiveClients
        };
      }
      return {
        ...prev,
        planCode,
        billingCycle,
        startDate: nextStart,
        endDate: nextEnd
      };
    });
  };

  const handleCreateOrganization = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch(buildUrl('/platform/organizations'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(newOrgForm)
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Failed to create organization.', 'error');
        return;
      }
      showToast(json?.message || 'Organization created successfully!', 'success');
      setCreateOrgOpen(false);
      setNewOrgForm({
        name: '', slug: '', primaryEmail: '', phone: '',
        adminName: '', adminEmail: '', adminPassword: '', adminPhone: '',
        initialPlanCode: '', initialBillingCycle: 'monthly', initialPaymentMethod: 'manual', initialPaymentReference: ''
      });
      await loadPlatformData();
    } catch (err) {
      showToast(err.message || 'Error creating organization.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSubscription = async (e) => {
    e.preventDefault();
    if (!subModalOrg) return;
    setSubmitting(true);
    try {
      const payload = {
        planCode: subForm.planCode,
        billingCycle: subForm.billingCycle,
        amount: Number(subForm.amount || 0),
        setupFee: 0,
        maxUsers: subForm.maxUsers === '' ? null : Number(subForm.maxUsers),
        maxActiveClients: subForm.maxActiveClients === '' ? null : Number(subForm.maxActiveClients),
        paymentMethod: subForm.paymentMethod,
        paymentReference: subForm.paymentReference,
        notes: subForm.notes,
        ...(subForm.startDate && subForm.endDate
          ? { startDate: subForm.startDate, endDate: subForm.endDate }
          : {})
      };

      const res = await fetch(buildUrl(`/platform/organizations/${subModalOrg.id}/subscription`), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Failed to update subscription.', 'error');
        return;
      }
      showToast(json?.message || 'Subscription updated!', 'success');
      setSubModalOrg(null);
      await loadPlatformData();
    } catch (err) {
      showToast(err.message || 'Error saving subscription.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickExtend = async (org, days) => {
    setSubmitting(true);
    try {
      const res = await fetch(buildUrl(`/platform/organizations/${org.id}/subscription/extend`), {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ days })
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Quick extend failed.', 'error');
        return;
      }
      showToast(`Extended ${org.name} by +${days} days.`, 'success');
      await loadPlatformData();
    } catch (err) {
      showToast(err.message || 'Extend error.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleSuspend = async (org) => {
    const nextStatus = org.status === 'suspended' ? 'active' : 'suspended';
    setSubmitting(true);
    try {
      const res = await fetch(buildUrl(`/platform/organizations/${org.id}/status`), {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: nextStatus })
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Status update failed.', 'error');
        return;
      }
      showToast(json?.message || `Organization marked ${nextStatus}.`, 'success');
      await loadPlatformData();
    } catch (err) {
      showToast(err.message || 'Status toggle error.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenHistory = async (org) => {
    setHistoryModalOrg(org);
    setHistoryData({ history: [], payments: [] });
    try {
      const res = await fetch(buildUrl(`/platform/organizations/${org.id}/history`), { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok && json?.data) {
        setHistoryData(json.data);
      }
    } catch {}
  };

  const handleOpenUsers = async (org) => {
    setUsersModalOrg(org);
    setOrgUsers([]);
    try {
      const res = await fetch(buildUrl(`/platform/organizations/${org.id}/users`), { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok && json?.data) {
        setOrgUsers(json.data.users || []);
      }
    } catch {}
  };

  const handleReviewPayment = async (txnId, decision) => {
    setSubmitting(true);
    try {
      const res = await fetch(buildUrl(`/platform/payments/${txnId}/review`), {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ decision })
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Failed to review payment.', 'error');
        return;
      }
      showToast(json?.message || 'Payment updated.', 'success');
      await loadPlatformData();
    } catch (err) {
      showToast(err.message || 'Review error.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            <ShieldCheck size={14} /> Platform Admin Control Center
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white tracking-tight mt-0.5">
            Organizations & Subscriptions
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Manage isolated multi-tenant Atlas databases, plans, seat/client caps, instant lockouts, and direct payments.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadPlatformData}
            className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
            title="Refresh Platform Data"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => setCreateOrgOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-indigo-600/25 cursor-pointer"
          >
            <Plus size={16} />
            <span>New Organization</span>
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Organizations</div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">{metrics.totalOrgs}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-900/50">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Active Subs</div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{metrics.activeSubs}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-900/50">
          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">Expiring ≤4d</div>
          <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">{metrics.expiringSoon}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200/80 dark:border-rose-900/50">
          <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Locked / Unsub</div>
          <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1">{metrics.lockedOrgs}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-indigo-200/80 dark:border-indigo-900/50 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">Pending UTR Verify</div>
          <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1">{metrics.pendingPayments}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('organizations')}
          className={`px-4 py-2.5 text-xs font-black uppercase tracking-wider border-b-2 transition cursor-pointer flex items-center gap-2 ${
            activeTab === 'organizations'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Building2 size={15} />
          <span>Organizations ({organizations.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('payments')}
          className={`px-4 py-2.5 text-xs font-black uppercase tracking-wider border-b-2 transition cursor-pointer flex items-center gap-2 ${
            activeTab === 'payments'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Receipt size={15} />
          <span>Direct Payments ({payments.length})</span>
          {metrics.pendingPayments > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500 text-white font-black">
              {metrics.pendingPayments} Pending
            </span>
          )}
        </button>
      </div>

      {/* Tab Content */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center text-slate-500">
          <Loader2 className="animate-spin mb-2" size={28} />
          <span className="text-sm font-semibold">Loading organizations...</span>
        </div>
      ) : activeTab === 'organizations' ? (
        <div className="space-y-4">
          {organizations.map((org) => {
            const sub = org.subscription;
            const isLocked = !org.isSubscriptionActive;
            const expiringSoon = org.isSubscriptionActive && org.daysRemaining !== null && org.daysRemaining <= 4;

            return (
              <div
                key={org.id}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Org Identity */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-lg font-black text-slate-900 dark:text-white">{org.name}</h3>
                      {org.isDefault && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                          Company #1 (Primary)
                        </span>
                      )}
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          org.status === 'suspended'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : org.isSubscriptionActive
                              ? expiringSoon
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {org.status === 'suspended'
                          ? 'Suspended'
                          : org.isSubscriptionActive
                            ? expiringSoon
                              ? `Expiring in ${org.daysRemaining}d`
                              : `Active (${org.daysRemaining}d left)`
                            : org.subscriptionReason === 'expired'
                              ? 'Expired'
                              : 'Unsubscribed'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <span>Slug: <code className="font-mono text-slate-700 dark:text-slate-300">{org.slug}</code></span>
                      <span>Atlas DB: <code className="font-mono text-indigo-600 dark:text-indigo-400">{org.dbName}</code></span>
                      {org.primaryEmail && <span>Email: {org.primaryEmail}</span>}
                    </div>
                  </div>

                  {/* Right: Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openManageSubscriptionModal(org)}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                    >
                      <CreditCard size={14} />
                      <span>{sub ? 'Renew / Edit Plan' : 'Activate Plan'}</span>
                    </button>

                    {sub && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditValidityModal(org)}
                          className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold hover:bg-amber-100 cursor-pointer flex items-center gap-1"
                        >
                          <Calendar size={13} />
                          <span>Edit Validity</span>
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleQuickExtend(org, 30)}
                          className="px-2.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold hover:bg-emerald-100 cursor-pointer"
                        >
                          +30d
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleQuickExtend(org, 365)}
                          className="px-2.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold hover:bg-emerald-100 cursor-pointer"
                        >
                          +365d
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleToggleSuspend(org)}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer flex items-center gap-1 ${
                        org.status === 'suspended'
                          ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                          : 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                      }`}
                    >
                      {org.status === 'suspended' ? <Play size={13} /> : <Ban size={13} />}
                      <span>{org.status === 'suspended' ? 'Unsuspend' : 'Suspend'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenUsers(org)}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer flex items-center gap-1"
                    >
                      <Users size={13} />
                      <span>Users ({org.usage?.totalUsersCount || 0})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenHistory(org)}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer flex items-center gap-1"
                    >
                      <History size={13} />
                      <span>History</span>
                    </button>
                  </div>
                </div>

                {/* Subscription & Live Usage Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-slate-400 font-semibold">Current Plan</div>
                    <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                      {sub ? `${sub.planName} (${sub.billingCycle})` : 'None (Locked)'}
                    </div>
                    {sub && (
                      <div className="text-[11px] text-slate-500">
                        ₹{Number(sub.amount || 0).toLocaleString('en-IN')}
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-slate-400 font-semibold">Validity (IST)</div>
                    <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                      {sub ? `${formatDateIST(sub.startDate)} → ${formatDateIST(sub.endDate)}` : 'Not Activated'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-semibold flex items-center gap-1">
                      <Users size={12} /> Active Staff Seats
                    </div>
                    <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                      {org.usage?.staffCount ?? 0} / {org.usage?.maxUsers === null || org.usage?.maxUsers === undefined ? 'Unlimited' : org.usage.maxUsers}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-semibold flex items-center gap-1">
                      <Briefcase size={12} /> Active Clients
                    </div>
                    <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                      {org.usage?.activeClientCount ?? 0} / {org.usage?.maxActiveClients === null || org.usage?.maxActiveClients === undefined ? 'Unlimited' : org.usage.maxActiveClients}
                    </div>
                  </div>
                </div>

                {isLocked && org.pendingPaymentsCount > 0 && (
                  <div className="text-xs px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold">
                    {org.pendingPaymentsCount} direct UPI/Bank payment reference(s) awaiting your verification in the Direct Payments tab.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* Direct Payments Ledger Tab */
        <div className="space-y-3">
          {payments.length === 0 ? (
            <div className="p-10 text-center rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-500">
              No direct subscription payments recorded yet.
            </div>
          ) : (
            payments.map((p) => (
              <div
                key={p._id}
                className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-sm text-slate-900 dark:text-white">
                      {p.organizationId?.name || 'Organization'}
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300">
                      {p.planName} ({p.billingCycle})
                    </span>
                    <span
                      className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        p.status === 'paid'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : p.status === 'pending_verification'
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-3">
                    <span>Total: <strong className="text-slate-800 dark:text-slate-200">₹{Number(p.totalAmount || 0).toLocaleString('en-IN')}</strong></span>
                    <span>Method: <strong>{p.paymentMethod || p.gateway}</strong></span>
                    {p.utrReference && <span>UTR: <strong className="font-mono">{p.utrReference}</strong></span>}
                    {p.paymentId && <span>Payment ID: <strong className="font-mono">{p.paymentId}</strong></span>}
                    {p.payerEmail && <span>Payer: {p.payerEmail}</span>}
                    <span>Date: {formatDateIST(p.createdAt)}</span>
                  </div>
                </div>

                {p.status === 'pending_verification' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleReviewPayment(p._id, 'approve')}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer flex items-center gap-1.5"
                    >
                      <CheckCircle2 size={14} />
                      <span>Approve & Activate</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleReviewPayment(p._id, 'reject')}
                      className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 text-xs font-bold cursor-pointer flex items-center gap-1.5"
                    >
                      <XCircle size={14} />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Create Organization Modal */}
      {createOrgOpen && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 pt-10">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-2xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black text-slate-900 dark:text-white">Create New Organization Tenant</h2>
              <button type="button" onClick={() => setCreateOrgOpen(false)} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateOrganization} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Company Name *</label>
                  <input
                    required
                    value={newOrgForm.name}
                    onChange={(e) => setNewOrgForm((prev) => ({
                      ...prev,
                      name: e.target.value,
                      slug: prev.slug || computeSlugPreview(e.target.value)
                    }))}
                    placeholder="Acme Marketing Pvt Ltd"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Slug (Atlas DB ≤38 bytes)</label>
                  <input
                    value={newOrgForm.slug}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, slug: e.target.value }))}
                    placeholder="acme"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Primary Email</label>
                  <input
                    type="email"
                    value={newOrgForm.primaryEmail}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, primaryEmail: e.target.value }))}
                    placeholder="contact@acme.com"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Phone</label>
                  <input
                    value={newOrgForm.phone}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder="+91 ..."
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="font-black uppercase text-indigo-600 dark:text-indigo-400 mb-2">Initial Company Admin User (Optional)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    placeholder="Admin Full Name"
                    value={newOrgForm.adminName}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, adminName: e.target.value }))}
                    className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                  <input
                    type="email"
                    placeholder="Admin Login Email"
                    value={newOrgForm.adminEmail}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, adminEmail: e.target.value }))}
                    className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                  <input
                    type="password"
                    placeholder="Admin Password"
                    value={newOrgForm.adminPassword}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, adminPassword: e.target.value }))}
                    className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                  <input
                    placeholder="Admin Phone"
                    value={newOrgForm.adminPhone}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, adminPhone: e.target.value }))}
                    className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Initial Subscription Plan</label>
                  <select
                    value={newOrgForm.initialPlanCode}
                    onChange={(e) => setNewOrgForm((prev) => ({ ...prev, initialPlanCode: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  >
                    <option value="">None (Start Unsubscribed)</option>
                    {plans.map((p) => (
                      <option key={p.code} value={p.code}>{p.name} (₹{p.pricing.monthly}/mo)</option>
                    ))}
                  </select>
                </div>
                {newOrgForm.initialPlanCode && (
                  <div>
                    <label className="block font-bold uppercase text-slate-500 mb-1">Initial Billing Cycle</label>
                    <select
                      value={newOrgForm.initialBillingCycle}
                      onChange={(e) => setNewOrgForm((prev) => ({ ...prev, initialBillingCycle: e.target.value }))}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="6_months">6 Months</option>
                      <option value="12_months">12 Months</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOrgOpen(false)} className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-black cursor-pointer disabled:opacity-50">
                  {submitting ? 'Creating...' : 'Create Organization'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Activate / Renew / Custom Subscription Modal */}
      {subModalOrg && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 pt-10">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-3xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-slate-900 dark:text-white">
                  Manage Subscription — {subModalOrg.name}
                </h2>
                <p className="text-xs text-slate-500">
                  Configure plan, billing cycle, IST validity dates, and staff/client capacity caps.
                </p>
              </div>
              <button type="button" onClick={() => setSubModalOrg(null)} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveSubscription} className="space-y-4 text-xs">
              {/* Plan Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[...plans, { code: 'custom', name: 'Custom', pricing: { monthly: subForm.amount }, setupFee: 0, maxUsers: 'Custom', maxActiveClients: 'Custom' }].map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => handlePlanOrCycleChange(p.code, undefined)}
                    className={`text-left p-3 rounded-2xl border-2 cursor-pointer transition ${
                      subForm.planCode === p.code
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="font-black text-sm text-slate-900 dark:text-white">{p.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {p.code === 'custom' ? 'Editable caps & rate' : `₹${p.pricing.monthly}/mo • ${p.maxUsers} staff`}
                    </div>
                  </button>
                ))}
              </div>

              {/* Billing Cycle */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'monthly', label: 'Monthly' },
                  { id: '6_months', label: '6 Months' },
                  { id: '12_months', label: '12 Months' },
                  { id: 'custom', label: 'Custom Range' }
                ].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handlePlanOrCycleChange(undefined, c.id)}
                    className={`py-2 px-3 rounded-xl font-bold cursor-pointer border ${
                      subForm.billingCycle === c.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Start Date (IST 00:00)</label>
                  <input
                    type="date"
                    required
                    value={subForm.startDate}
                    onChange={(e) => setSubForm((prev) => ({
                      ...prev,
                      startDate: e.target.value,
                      endDate: prev.billingCycle === 'custom'
                        ? prev.endDate
                        : addMonthsToDateInput(e.target.value, computeCycleMonths(prev.billingCycle))
                    }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">End Date (IST 23:59)</label>
                  <input
                    type="date"
                    required
                    value={subForm.endDate}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, endDate: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Plan Amount (₹)</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={subForm.amount}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, amount: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Max Staff Seats</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Unlimited"
                    value={subForm.maxUsers}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, maxUsers: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Max Active Clients</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Unlimited (blank)"
                    value={subForm.maxActiveClients}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, maxActiveClients: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Payment Method</label>
                  <select
                    value={subForm.paymentMethod}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, paymentMethod: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  >
                    <option value="manual">Manual / Offline</option>
                    <option value="upi">UPI Transfer</option>
                    <option value="bank_transfer">Bank Transfer (NEFT/IMPS)</option>
                    <option value="razorpay">Razorpay</option>
                    <option value="cash">Cash</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Payment Reference / UTR</label>
                  <input
                    value={subForm.paymentReference}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, paymentReference: e.target.value }))}
                    placeholder="UTR / Receipt / Invoice #"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Total Payable</label>
                  <div className="px-3 py-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 font-black text-indigo-700 dark:text-indigo-300">
                    ₹{Number(subForm.amount || 0).toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">Notes</label>
                <input
                  value={subForm.notes}
                  onChange={(e) => setSubForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="Optional activation / renewal notes..."
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setSubModalOrg(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-black cursor-pointer disabled:opacity-50">
                  {submitting ? 'Saving...' : 'Activate / Update Subscription'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Validity Modal */}
      {validityModalOrg && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 pt-12">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-lg p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar size={18} className="text-amber-500" />
                  <span>Edit Validity — {validityModalOrg.name}</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Adjust IST start/end dates & capacity limits directly on the current subscription without creating a new invoice.
                </p>
              </div>
              <button type="button" onClick={() => setValidityModalOrg(null)} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveValidity} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Start Date (IST 00:00) *</label>
                  <input
                    type="date"
                    required
                    value={validityForm.startDate}
                    onChange={(e) => setValidityForm((prev) => ({ ...prev, startDate: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">End Date (IST 23:59) *</label>
                  <input
                    type="date"
                    required
                    value={validityForm.endDate}
                    onChange={(e) => setValidityForm((prev) => ({ ...prev, endDate: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Max Staff Seats</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Unlimited"
                    value={validityForm.maxUsers}
                    onChange={(e) => setValidityForm((prev) => ({ ...prev, maxUsers: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-slate-500 mb-1">Max Active Clients</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Unlimited (blank)"
                    value={validityForm.maxActiveClients}
                    onChange={(e) => setValidityForm((prev) => ({ ...prev, maxActiveClients: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold uppercase text-slate-500 mb-1">Audit Notes (Optional)</label>
                <input
                  value={validityForm.notes}
                  onChange={(e) => setValidityForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="Reason for adjusting validity dates..."
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setValidityModalOrg(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black cursor-pointer disabled:opacity-50">
                  {submitting ? 'Updating...' : 'Save Validity Dates'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* History Modal */} 
      {historyModalOrg && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 pt-10">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black">Subscription History — {historyModalOrg.name}</h2>
              <button type="button" onClick={() => setHistoryModalOrg(null)} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
              {historyData.history.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">No subscription history recorded yet.</div>
              ) : (
                historyData.history.map((h) => (
                  <div key={h._id} className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-black uppercase text-indigo-600 dark:text-indigo-400">{h.action}</span>
                      <span className="text-slate-400">{formatDateIST(h.createdAt)}</span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-300 font-semibold">
                      {h.planName ? `${h.planName} (${h.billingCycle})` : 'Organization Event'}
                      {h.amount > 0 && ` • ₹${Number(h.amount).toLocaleString('en-IN')}`}
                      {h.setupFee > 0 && ` + Setup ₹${Number(h.setupFee).toLocaleString('en-IN')}`}
                    </div>
                    {h.paymentReference && <div className="text-slate-500">Ref: {h.paymentMethod} / {h.paymentReference}</div>}
                    {h.notes && <div className="text-slate-500">{h.notes}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tenant Users Modal */}
      {usersModalOrg && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 pt-10">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black">Tenant Users — {usersModalOrg.name}</h2>
              <button type="button" onClick={() => setUsersModalOrg(null)} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {orgUsers.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">No users found in this tenant database.</div>
              ) : (
                orgUsers.map((u) => (
                  <div key={u._id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">{u.name}</div>
                      <div className="text-slate-500">{u.email} • {u.departmentId?.name || u.department || 'No Dept'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300 font-bold uppercase text-[10px]">
                        {u.role}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${u.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                        {u.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PlatformSubscriptionsPage;
