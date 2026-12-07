import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import QRCode from 'qrcode';
import {
  X,
  AlertTriangle,
  CreditCard,
  QrCode,
  CheckCircle2,
  Copy,
  Check,
  ShieldCheck,
  Building2,
  Users,
  Briefcase,
  Loader2,
  Lock,
  ExternalLink,
  ArrowRight
} from 'lucide-react';
import { useToast } from './ToastProvider';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');

const buildApiUrl = (path) => {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return API_BASE.endsWith('/v1') ? `${API_BASE}${clean}` : `${API_BASE}/v1${clean}`;
};

const getAuthHeaders = () => {
  const rawToken = localStorage.getItem('token');
  const clean = rawToken ? rawToken.replace(/^"(.*)"$/, '$1').replace(/"/g, '').replace(/^Bearer\s+/i, '').trim() : '';
  return clean ? { Authorization: `Bearer ${clean}` } : {};
};

const loadRazorpayScript = () => {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

const CYCLE_OPTIONS = [
  { id: 'monthly', label: 'Monthly' },
  { id: '6_months', label: '6 Months', badge: 'Save ~8%' },
  { id: '12_months', label: '12 Months', badge: 'Save ~17%' }
];

/**
 * Unified 4-Day Expiry Warning Modal + Direct Payment Checkout (Option C: Razorpay + Direct UPI/Bank UTR).
 * - When `variant === 'warning'`, prominently renders the 4-day expiry alert header + KOD BRAND contact info + built-in Direct Payment options.
 * - Supports both authenticated HR & Admin renewals AND pre-auth `preAuthToken` (expired Login screen payment).
 */
const SubscriptionPaymentModal = ({
  isOpen,
  onClose,
  variant = 'payment',
  warning = null,
  currentSubscription = null,
  organization = null,
  preAuthToken = null,
  onPaymentSuccess = null
}) => {
  const { showToast } = useToast();

  const [plans, setPlans] = useState([]);
  const [setupFeePaid, setSetupFeePaid] = useState(Boolean(organization?.setupFeePaid));
  const [bankInfo, setBankInfo] = useState(null);
  const [selectedPlan, setSelectedPlan] = useState(currentSubscription?.planCode || 'starter');
  const [billingCycle, setBillingCycle] = useState(currentSubscription?.billingCycle && currentSubscription.billingCycle !== 'custom' ? currentSubscription.billingCycle : 'monthly');
  const [paymentTab, setPaymentTab] = useState('razorpay'); // 'razorpay' | 'upi_direct'

  const [loadingPlans, setLoadingPlans] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [sandboxOrder, setSandboxOrder] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedField, setCopiedField] = useState('');

  const [utrReference, setUtrReference] = useState('');
  const [upiAppOrBank, setUpiAppOrBank] = useState('GPay / PhonePe / Paytm UPI');
  const [utrNotes, setUtrNotes] = useState('');
  const [utrSubmittedTxn, setUtrSubmittedTxn] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setSandboxOrder(null);
    setUtrSubmittedTxn(null);
    setUtrReference('');

    if (currentSubscription?.planCode && ['starter', 'growth', 'pro'].includes(currentSubscription.planCode)) {
      setSelectedPlan(currentSubscription.planCode);
    }

    const fetchPlans = async () => {
      setLoadingPlans(true);
      try {
        let res;
        if (preAuthToken) {
          res = await fetch(buildApiUrl('/subscriptions/public/plans'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paymentSessionToken: preAuthToken })
          });
        } else {
          res = await fetch(buildApiUrl('/subscriptions/plans'), {
            headers: { ...getAuthHeaders() }
          });
        }
        const json = await res.json();
        if (res.ok && json?.data) {
          const loadedPlans = json.data.plans || [];
          setPlans(loadedPlans);
          setSetupFeePaid(Boolean(json.data.setupFeePaid));
          setBankInfo(json.data.directPayment || null);
          if (loadedPlans.length > 0) {
            setSelectedPlan(loadedPlans[0].code);
            if (loadedPlans[0].assignedBillingCycle) {
              setBillingCycle(loadedPlans[0].assignedBillingCycle);
            }
          }
        }
      } catch (err) {
        console.error('Failed to load subscription plans:', err);
      } finally {
        setLoadingPlans(false);
      }
    };

    fetchPlans();
  }, [isOpen, preAuthToken, currentSubscription?.planCode]);

  const activePlan = useMemo(() => {
    return plans.find((p) => p.code === selectedPlan) || plans[0] || null;
  }, [plans, selectedPlan]);

  const quote = useMemo(() => {
    if (!activePlan) return { planAmount: 0, setupFee: 0, totalAmount: 0 };
    const planAmount = Number(activePlan.pricing?.[billingCycle] ?? activePlan.pricing?.monthly ?? 0);
    return {
      planAmount,
      setupFee: 0,
      totalAmount: planAmount
    };
  }, [activePlan, billingCycle]);

  const upiUri = useMemo(() => {
    if (!bankInfo?.upiId || !quote.totalAmount) return '';
    const orgSlug = organization?.slug || organization?.name || 'CRM';
    return (
      `upi://pay?pa=${encodeURIComponent(bankInfo.upiId)}` +
      `&pn=${encodeURIComponent(bankInfo.upiName || 'KOD BRAND')}` +
      `&am=${encodeURIComponent(String(quote.totalAmount))}` +
      `&cu=INR` +
      `&tn=${encodeURIComponent(`${orgSlug} ${selectedPlan} ${billingCycle}`)}`
    );
  }, [bankInfo, quote.totalAmount, organization, selectedPlan, billingCycle]);

  useEffect(() => {
    if (!isOpen || paymentTab !== 'upi_direct' || !upiUri) {
      return;
    }
    QRCode.toDataURL(upiUri, { width: 196, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [isOpen, paymentTab, upiUri]);

  if (!isOpen) return null;

  const handleCopy = (label, val) => {
    navigator.clipboard?.writeText(String(val));
    setCopiedField(label);
    setTimeout(() => setCopiedField(''), 1800);
  };

  const handleRazorpayPay = async () => {
    setProcessing(true);
    try {
      const endpoint = preAuthToken ? '/subscriptions/public/checkout/create-order' : '/subscriptions/checkout/create-order';
      const bodyPayload = preAuthToken
        ? { paymentSessionToken: preAuthToken, planCode: selectedPlan, billingCycle }
        : { planCode: selectedPlan, billingCycle };

      const res = await fetch(buildApiUrl(endpoint), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(preAuthToken ? {} : getAuthHeaders())
        },
        body: JSON.stringify(bodyPayload)
      });

      const json = await res.json();
      if (!res.ok || !json?.data?.checkout) {
        showToast(json?.message || 'Unable to start payment order.', 'error');
        setProcessing(false);
        return;
      }

      const { checkout } = json.data;

      if (checkout.mode === 'razorpay') {
        const loaded = await loadRazorpayScript();
        if (!loaded || !window.Razorpay) {
          showToast('Failed to load Razorpay Checkout SDK. Please use Direct UPI or try again.', 'error');
          setProcessing(false);
          return;
        }

        const rzp = new window.Razorpay({
          key: checkout.keyId,
          amount: checkout.amountPaise,
          currency: checkout.currency || 'INR',
          name: checkout.companyName || 'KOD BRAND',
          description: checkout.description,
          order_id: checkout.orderId,
          prefill: checkout.prefill || {},
          theme: { color: '#4f46e5' },
          handler: async (response) => {
            await finalizeOrderVerification({
              orderId: response.razorpay_order_id || checkout.orderId,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
              sandboxConfirm: false
            });
          },
          modal: {
            ondismiss: () => setProcessing(false)
          }
        });
        rzp.open();
      } else {
        // Test / Sandbox Checkout when RAZORPAY_KEY_ID is not yet configured in .env
        setSandboxOrder(checkout);
        setProcessing(false);
      }
    } catch (err) {
      showToast(err.message || 'Payment initialization failed.', 'error');
      setProcessing(false);
    }
  };

  const finalizeOrderVerification = async ({ orderId, paymentId, signature, sandboxConfirm }) => {
    setProcessing(true);
    try {
      const endpoint = preAuthToken ? '/subscriptions/public/checkout/verify' : '/subscriptions/checkout/verify';
      const payload = {
        ...(preAuthToken ? { paymentSessionToken: preAuthToken } : {}),
        orderId,
        paymentId,
        signature,
        sandboxConfirm
      };

      const res = await fetch(buildApiUrl(endpoint), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(preAuthToken ? {} : getAuthHeaders())
        },
        body: JSON.stringify(payload)
      });

      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Payment verification failed.', 'error');
        return;
      }

      showToast(json?.message || 'Subscription activated successfully!', 'success');
      setSandboxOrder(null);
      if (typeof onPaymentSuccess === 'function') {
        await onPaymentSuccess(json.data);
      }
      onClose();
    } catch (err) {
      showToast(err.message || 'Error verifying payment.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleUtrSubmit = async (e) => {
    e.preventDefault();
    if (!utrReference.trim() || utrReference.trim().length < 6) {
      showToast('Enter a valid UTR / Transaction Reference ID (min 6 characters).', 'error');
      return;
    }

    setProcessing(true);
    try {
      const endpoint = preAuthToken ? '/subscriptions/public/direct-upi' : '/subscriptions/direct-upi';
      const payload = {
        ...(preAuthToken ? { paymentSessionToken: preAuthToken } : {}),
        planCode: selectedPlan,
        billingCycle,
        utrReference: utrReference.trim(),
        upiAppOrBank,
        notes: utrNotes.trim()
      };

      const res = await fetch(buildApiUrl(endpoint), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(preAuthToken ? {} : getAuthHeaders())
        },
        body: JSON.stringify(payload)
      });

      const json = await res.json();
      if (!res.ok) {
        showToast(json?.message || 'Failed to submit payment reference.', 'error');
        return;
      }

      setUtrSubmittedTxn(json?.data?.transaction || { utrReference: utrReference.trim() });
      showToast('Payment reference submitted for verification!', 'success');
      if (typeof onPaymentSuccess === 'function') {
        await onPaymentSuccess(json.data);
      }
    } catch (err) {
      showToast(err.message || 'Submission failed.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      >
        <motion.div
          initial={{ y: 10, scale: 0.97 }}
          animate={{ y: 0, scale: 1 }}
          exit={{ y: 10, scale: 0.97 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="relative w-full max-w-[460px] max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#11131a] border border-slate-200 dark:border-slate-800 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.35)]"
        >
          {/* Subtle Top Accent Rule */}
          <div
            className={`h-1 w-full ${
              variant === 'warning' && warning
                ? 'bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500'
                : 'bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-500'
            }`}
          />

          {/* Standard Clean Header */}
          <div className="px-5 pt-4 pb-3.5 border-b border-slate-100 dark:border-slate-800/80 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 mt-0.5 ${
                  variant === 'warning' && warning
                    ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-200/70 dark:border-amber-500/20'
                    : 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-200/70 dark:border-indigo-500/20'
                }`}
              >
                {variant === 'warning' && warning ? <AlertTriangle size={18} /> : <CreditCard size={18} />}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                    {variant === 'warning' && warning ? 'Renew Subscription' : 'Complete Payment'}
                  </h2>
                  {variant === 'warning' && warning ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                      {warning.daysRemaining === 0 ? 'Expires Today' : `${warning.daysRemaining}d remaining`}
                    </span>
                  ) : organization?.name ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {organization.name}
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {variant === 'warning' && warning
                    ? `Ends ${warning.endDayKey} IST • Avoid service interruption`
                    : 'Secure subscription billing powered by KOD BRAND'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
              aria-label="Close modal"
            >
              <X size={16} />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 space-y-4">
            {loadingPlans ? (
              <div className="py-12 flex flex-col items-center justify-center text-slate-500">
                <Loader2 className="animate-spin text-indigo-600 mb-2.5" size={24} />
                <span className="text-xs font-medium">Loading billing details...</span>
              </div>
            ) : plans.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 space-y-1.5 text-center">
                <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  No Plan Configured Yet
                </div>
                <p className="text-xs text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                  Please contact KOD BRAND to assign your organization plan:
                  <br />
                  <span className="font-semibold">kodbrandsolution@gmail.com</span> • <span className="font-semibold">+91 967 800 7291</span>
                </p>
              </div>
            ) : (
              <>
                {/* Itemized Order Summary Card */}
                {activePlan && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 divide-y divide-slate-200/80 dark:divide-slate-800">
                    {/* Plan Header Row */}
                    <div className="p-3.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {activePlan.name} Plan
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-500/20">
                            Assigned
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          <span className="inline-flex items-center gap-1">
                            <Users size={11} className="text-slate-400" />
                            {activePlan.maxUsers == null ? 'Unlimited Staff' : `${activePlan.maxUsers} Staff`}
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Briefcase size={11} className="text-slate-400" />
                            {activePlan.maxActiveClients == null ? 'Unlimited Clients' : `${activePlan.maxActiveClients} Clients`}
                          </span>
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          ₹{quote.totalAmount.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          / {billingCycle === 'monthly' ? 'month' : billingCycle === '6_months' ? '6 months' : billingCycle === '12_months' ? '12 months' : 'cycle'}
                        </div>
                      </div>
                    </div>

                    {/* Billing Cycle Selector Row */}
                    {activePlan.code !== 'custom' && billingCycle !== 'custom' && (
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Billing Cycle
                        </span>
                        <div className="inline-flex p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 border border-slate-200/50 dark:border-slate-700/50">
                          {CYCLE_OPTIONS.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => { setBillingCycle(c.id); setSandboxOrder(null); }}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                                billingCycle === c.id
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              {c.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Amount Due Row */}
                    <div className="px-3.5 py-2.5 flex items-center justify-between bg-white/60 dark:bg-slate-900/80 rounded-b-xl">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Total Due Today
                      </span>
                      <span className="text-base font-extrabold text-slate-900 dark:text-white tabular-nums">
                        ₹{quote.totalAmount.toLocaleString('en-IN')} <span className="text-[11px] font-medium text-slate-400">INR</span>
                      </span>
                    </div>
                  </div>
                )}

                {/* Payment Method Switcher */}
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setPaymentTab('razorpay')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        paymentTab === 'razorpay'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <CreditCard size={14} className={paymentTab === 'razorpay' ? 'text-indigo-600 dark:text-indigo-400' : ''} />
                      <span>Online Checkout</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentTab('upi_direct')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        paymentTab === 'upi_direct'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <QrCode size={14} className={paymentTab === 'upi_direct' ? 'text-indigo-600 dark:text-indigo-400' : ''} />
                      <span>UPI QR / Bank</span>
                    </button>
                  </div>

                  {paymentTab === 'razorpay' ? (
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 space-y-3">
                      {!sandboxOrder ? (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                              <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
                              <span>Instant Activation via Razorpay</span>
                            </div>
                            <div className="flex items-center gap-1">
                              {['UPI', 'Cards', 'Bank'].map((m) => (
                                <span
                                  key={m}
                                  className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700"
                                >
                                  {m}
                                </span>
                              ))}
                            </div>
                          </div>

                          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            {bankInfo?.razorpayEnabled
                              ? 'Your workspace will activate immediately upon successful Razorpay checkout.'
                              : 'Test sandbox mode active — verify checkout immediately or switch to UPI QR / Bank Transfer.'}
                          </p>

                          <button
                            type="button"
                            disabled={processing || !activePlan}
                            onClick={handleRazorpayPay}
                            className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] text-white font-bold text-xs tracking-wide shadow-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                          >
                            {processing ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Lock size={13} />
                            )}
                            <span>Pay ₹{quote.totalAmount.toLocaleString('en-IN')} Securely</span>
                            {!processing && <ArrowRight size={14} />}
                          </button>
                        </>
                      ) : (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                              Test Checkout Ready
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">{sandboxOrder.orderId}</span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            Confirm payment of <strong className="tabular-nums">₹{sandboxOrder.totalAmount.toLocaleString('en-IN')}</strong> to activate immediately.
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={processing}
                              onClick={() => finalizeOrderVerification({ orderId: sandboxOrder.orderId, sandboxConfirm: true })}
                              className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                            >
                              {processing ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />}
                              <span>Confirm Payment</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSandboxOrder(null)}
                              className="py-2 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 space-y-3.5">
                      {/* Scan QR + Structured Details */}
                      <div className="flex items-start gap-3.5">
                        <div className="flex flex-col items-center gap-1.5 shrink-0">
                          {qrDataUrl ? (
                            <div className="p-1.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                              <img src={qrDataUrl} alt="KOD BRAND UPI QR" className="w-24 h-24 object-contain" />
                            </div>
                          ) : (
                            <div className="w-24 h-24 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[10px] text-slate-400">
                              Loading QR
                            </div>
                          )}
                          {upiUri && (
                            <a
                              href={upiUri}
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              <span>Open UPI App</span>
                              <ExternalLink size={10} />
                            </a>
                          )}
                        </div>

                        <div className="flex-1 min-w-0 space-y-1.5 text-[11px]">
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Building2 size={13} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                            <span>Scan or Transfer ₹{quote.totalAmount.toLocaleString('en-IN')}</span>
                          </div>

                          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500">UPI ID</span>
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                                  {bankInfo?.upiId}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy('upi', bankInfo?.upiId)}
                                  className="text-indigo-600 hover:text-indigo-500 cursor-pointer shrink-0"
                                  title="Copy UPI ID"
                                >
                                  {copiedField === 'upi' ? <Check size={12} /> : <Copy size={12} />}
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500">Bank</span>
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {bankInfo?.bankName}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500">IFSC</span>
                              <span className="font-mono text-slate-800 dark:text-slate-200">
                                {bankInfo?.ifsc}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* UTR Proof Form */}
                      {utrSubmittedTxn ? (
                        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-xs text-emerald-800 dark:text-emerald-200">
                          <div className="font-bold flex items-center gap-1.5">
                            <CheckCircle2 size={15} className="text-emerald-600" />
                            <span>Reference Submitted ({utrSubmittedTxn.utrReference})</span>
                          </div>
                          <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90 mt-0.5">
                            KOD BRAND will verify and activate your subscription shortly.
                          </p>
                        </div>
                      ) : (
                        <form onSubmit={handleUtrSubmit} className="space-y-2.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                          <div className="grid grid-cols-5 gap-2">
                            <input
                              required
                              type="text"
                              placeholder="Enter UTR / Ref No *"
                              value={utrReference}
                              onChange={(e) => setUtrReference(e.target.value)}
                              className="col-span-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10"
                            />
                            <select
                              value={upiAppOrBank}
                              onChange={(e) => setUpiAppOrBank(e.target.value)}
                              className="col-span-2 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-500"
                            >
                              <option value="GPay / PhonePe / Paytm UPI">UPI App</option>
                              <option value="IMPS / NEFT / RTGS">IMPS / NEFT</option>
                              <option value="Bank Deposit">Bank</option>
                            </select>
                          </div>
                          <button
                            type="submit"
                            disabled={processing}
                            className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                          >
                            {processing ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />}
                            <span>Submit Payment Reference</span>
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>

                {/* Standard Trust Footer */}
                <div className="pt-1 flex items-center justify-center gap-1.5 text-[10px] text-slate-400 dark:text-slate-500">
                  <Lock size={10} />
                  <span>256-bit Encrypted • Support: kodbrandsolution@gmail.com • +91 967 800 7291</span>
                </div>
              </>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default SubscriptionPaymentModal;
