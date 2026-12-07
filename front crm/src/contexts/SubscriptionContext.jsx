import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useUser } from './UserContext';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');

export const KOD_BRAND_BLOCK_MESSAGE =
  'Your organization does not have an active subscription. Please contact KOD BRAND\n' +
  'mail: kodbrandsolution@gmail.com\n' +
  'ph no: +91 967 800 7291';

const getCleanToken = () => {
  const rawToken = localStorage.getItem('token');
  if (!rawToken) return '';
  const clean = rawToken.replace(/^"(.*)"$/, '$1').replace(/"/g, '').replace(/^Bearer\s+/i, '').trim();
  if (!clean || ['undefined', 'null'].includes(clean.toLowerCase())) return '';
  return clean;
};

export const checkIsSuperAdminUser = (userObj) => {
  if (!userObj) return false;
  const role = String(userObj.role || '').toLowerCase().trim();
  const roleId = String(userObj.role_id || userObj.roleId || '').trim();
  return Boolean(
    userObj.isSuperAdmin === true ||
    userObj.is_super_admin === true ||
    role === 'superadmin' ||
    role === 'super_admin' ||
    roleId === '0'
  );
};

export const checkIsHrOrAdminUser = (userObj) => {
  if (!userObj || checkIsSuperAdminUser(userObj)) return false;
  const role = String(userObj.role || '').toLowerCase().trim();
  const roleId = String(userObj.role_id || userObj.roleId || '').trim();
  const dept = String(userObj.department || userObj.departmentId?.name || '').toLowerCase().trim();
  const desig = String(userObj.designation || userObj.designationId?.name || '').toLowerCase().trim();

  if (['1', '2'].includes(roleId)) return true;
  if (['hr', 'admin', 'md', 'coo', 'executive_director'].includes(role)) return true;
  if (dept.includes('hr') || dept.includes('admin')) return true;
  if (desig.includes('hr') || desig === 'admin' || desig.includes('human resource')) return true;
  return false;
};

const SubscriptionContext = createContext({
  organization: null,
  subscription: null,
  usage: null,
  warning: null,
  directPayment: null,
  pendingPayments: [],
  isHrOrAdmin: false,
  isSuperAdmin: false,
  loading: false,
  bannerDismissed: false,
  dismissBanner: () => {},
  isPaymentModalOpen: false,
  paymentModalVariant: 'payment',
  openWarningModal: () => {},
  openPaymentModal: () => {},
  closePaymentModal: () => {},
  refreshSubscription: async () => {},
  handleSubscriptionLockout: () => {}
});

export const SubscriptionProvider = ({ children }) => {
  const { user, setUser } = useUser();
  const [organization, setOrganization] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [usage, setUsage] = useState(null);
  const [warning, setWarning] = useState(null);
  const [directPayment, setDirectPayment] = useState(null);
  const [pendingPayments, setPendingPayments] = useState([]);
  const [serverHrOrAdmin, setServerHrOrAdmin] = useState(null);
  const [loading, setLoading] = useState(false);

  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentModalVariant, setPaymentModalVariant] = useState('payment');

  const autoModalShownRef = useRef(false);
  const lockoutInFlightRef = useRef(false);

  const resolvedUser = user || (() => {
    try {
      const s = localStorage.getItem('user');
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  })();

  const isSuperAdmin = checkIsSuperAdminUser(resolvedUser);
  const isHrOrAdmin = isSuperAdmin
    ? false
    : (serverHrOrAdmin !== null ? serverHrOrAdmin : checkIsHrOrAdminUser(resolvedUser));

  const handleSubscriptionLockout = useCallback((payloadOrMessage = KOD_BRAND_BLOCK_MESSAGE) => {
    if (lockoutInFlightRef.current) return;
    lockoutInFlightRef.current = true;

    const payload = typeof payloadOrMessage === 'string'
      ? { message: payloadOrMessage || KOD_BRAND_BLOCK_MESSAGE, canPayDirectly: false, paymentSessionToken: null }
      : {
          message: payloadOrMessage?.message || payloadOrMessage?.detail || KOD_BRAND_BLOCK_MESSAGE,
          canPayDirectly: Boolean(payloadOrMessage?.canPayDirectly),
          paymentSessionToken: payloadOrMessage?.paymentSessionToken || null,
          organizationName: payloadOrMessage?.organizationName || '',
          setupFeePaid: Boolean(payloadOrMessage?.setupFeePaid)
        };

    try {
      sessionStorage.setItem('subBlockedMessage', payload.message);
      sessionStorage.setItem('subBlockedPayload', JSON.stringify(payload));
    } catch {}

    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('user_id');
    setUser(null);
    setOrganization(null);
    setSubscription(null);
    setWarning(null);

    if (window.location.pathname !== '/login') {
      window.location.href = '/login?subExpired=true';
    }
  }, [setUser]);

  const refreshSubscription = useCallback(async () => {
    const token = getCleanToken();
    if (!token) {
      setOrganization(null);
      setSubscription(null);
      setUsage(null);
      setWarning(null);
      return;
    }

    const activeUser = user || (() => {
      try {
        const s = localStorage.getItem('user');
        return s ? JSON.parse(s) : null;
      } catch {
        return null;
      }
    })();

    if (checkIsSuperAdminUser(activeUser)) {
      setOrganization(null);
      setSubscription(null);
      setWarning(null);
      return;
    }

    setLoading(true);
    try {
      const subUrl = API_BASE.endsWith('/v1')
        ? `${API_BASE}/subscriptions/current`
        : `${API_BASE}/v1/subscriptions/current`;

      const res = await fetch(subUrl, {
        headers: { Authorization: `Bearer ${token}` }
      });

      if (res.status === 403) {
        let body = {};
        try { body = await res.json(); } catch {}
        if (body?.code === 'SUBSCRIPTION_REQUIRED') {
          handleSubscriptionLockout(body);
          return;
        }
      }

      if (res.ok) {
        const json = await res.json();
        const data = json?.data || {};
        setOrganization(data.organization || null);
        setSubscription(data.subscription || null);
        setUsage(data.usage || null);
        setDirectPayment(data.directPayment || null);
        setPendingPayments(Array.isArray(data.pendingPayments) ? data.pendingPayments : []);
        if (typeof data.isHrOrAdmin === 'boolean') {
          setServerHrOrAdmin(data.isHrOrAdmin);
        }

        const allowWarning = Boolean(data.isHrOrAdmin) && Boolean(data.warning);
        const nextWarning = allowWarning ? data.warning : null;
        setWarning(nextWarning);

        // Auto-open the 4-day warning modal (with payment options) once per day/session ONLY for HR & Admin
        if (nextWarning && !autoModalShownRef.current) {
          const dayStamp = nextWarning.endDayKey || new Date().toISOString().slice(0, 10);
          const dismissKey = `sub_warn_modal_seen_${dayStamp}_${activeUser?.id || activeUser?._id || 'user'}`;
          if (!sessionStorage.getItem(dismissKey)) {
            autoModalShownRef.current = true;
            sessionStorage.setItem(dismissKey, '1');
            setPaymentModalVariant('warning');
            setIsPaymentModalOpen(true);
          }
        }
      }
    } catch (err) {
      // Ignore transient network glitches during background polling
    } finally {
      setLoading(false);
    }
  }, [user, handleSubscriptionLockout]);

  // Global fetch interceptor for immediate 403 SUBSCRIPTION_REQUIRED logout
  useEffect(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      if (response && response.status === 403) {
        try {
          const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
          const isAuthCall = reqUrl.includes('/auth/login') || reqUrl.includes('/auth/google');
          if (!isAuthCall) {
            const cloned = response.clone();
            const json = await cloned.json().catch(() => null);
            if (json?.code === 'SUBSCRIPTION_REQUIRED') {
              handleSubscriptionLockout(json);
            }
          }
        } catch {}
      }
      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
  }, [handleSubscriptionLockout]);

  // Poll on mount/user change, focus, and every 30s
  useEffect(() => {
    refreshSubscription();

    const handleFocus = () => refreshSubscription();
    window.addEventListener('focus', handleFocus);

    const interval = setInterval(() => {
      if (getCleanToken()) {
        refreshSubscription();
      }
    }, 30000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [refreshSubscription]);

  const dismissBanner = useCallback(() => setBannerDismissed(true), []);

  const openWarningModal = useCallback(() => {
    setPaymentModalVariant('warning');
    setIsPaymentModalOpen(true);
  }, []);

  const openPaymentModal = useCallback(() => {
    setPaymentModalVariant('payment');
    setIsPaymentModalOpen(true);
  }, []);

  const closePaymentModal = useCallback(() => {
    setIsPaymentModalOpen(false);
  }, []);

  return (
    <SubscriptionContext.Provider
      value={{
        organization,
        subscription,
        usage,
        warning: isHrOrAdmin ? warning : null,
        directPayment,
        pendingPayments,
        isHrOrAdmin,
        isSuperAdmin,
        loading,
        bannerDismissed,
        dismissBanner,
        isPaymentModalOpen,
        paymentModalVariant,
        openWarningModal,
        openPaymentModal,
        closePaymentModal,
        refreshSubscription,
        handleSubscriptionLockout
      }}
    >
      {children}
    </SubscriptionContext.Provider>
  );
};

export const useSubscription = () => useContext(SubscriptionContext);
export default SubscriptionContext;
