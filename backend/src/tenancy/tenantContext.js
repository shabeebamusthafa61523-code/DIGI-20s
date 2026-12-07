import { AsyncLocalStorage } from 'async_hooks';

const tenantStorage = new AsyncLocalStorage();

/**
 * Extract the primary database name from the active MongoDB connection string.
 */
export const getDefaultPrimaryDbName = () => {
  if (process.env.PRIMARY_DB_NAME && process.env.PRIMARY_DB_NAME.trim()) {
    return process.env.PRIMARY_DB_NAME.trim();
  }
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI || process.env.DATABASE_URL || '';
  const match = uri.match(/mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i);
  if (match && match[1]) {
    return decodeURIComponent(match[1]).trim();
  }
  return 'digicrm20s';
};

export const getMasterDbName = () => {
  return (process.env.MASTER_DB_NAME || 'digi_master').trim();
};

/**
 * Run a callback inside an isolated tenant context.
 * @param {string|object} contextOrDbName - DB name string or tenant context object
 * @param {Function} fn - Callback to execute
 */
export const runWithTenant = (contextOrDbName, fn) => {
  const existing = tenantStorage.getStore() || {};
  const ctx = typeof contextOrDbName === 'string'
    ? { ...existing, dbName: contextOrDbName }
    : { ...existing, ...(contextOrDbName || {}) };

  return tenantStorage.run(ctx, fn);
};

export const getTenantContext = () => {
  return tenantStorage.getStore() || null;
};

export const getCurrentTenantDbName = () => {
  const store = tenantStorage.getStore();
  if (store?.dbName) return store.dbName;
  return getDefaultPrimaryDbName();
};

export const getCurrentOrganizationId = () => {
  const store = tenantStorage.getStore();
  return store?.organizationId || null;
};
