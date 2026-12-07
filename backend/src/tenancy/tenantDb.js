import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  getCurrentTenantDbName,
  getDefaultPrimaryDbName,
  getMasterDbName
} from './tenantContext.js';

const ATLAS_MAX_DB_NAME_BYTES = 38;
const TENANT_DB_PREFIX = 'digi_tenant_';

// Registry of all tenant model schemas so populate() across refs works in every tenant DB
const tenantSchemaRegistry = new Map();
const masterSchemaRegistry = new Map();

/**
 * Generate a MongoDB Atlas-safe tenant DB name (<= 38 UTF-8 bytes).
 * Format: digi_tenant_<slug> (with short deterministic hash if truncated).
 */
export const buildTenantDbName = (slugOrName) => {
  const rawSlug = String(slugOrName || 'company')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'company';

  const fullCandidate = `${TENANT_DB_PREFIX}${rawSlug}`;
  if (Buffer.byteLength(fullCandidate, 'utf8') <= ATLAS_MAX_DB_NAME_BYTES) {
    return fullCandidate;
  }

  const hash = crypto.createHash('sha1').update(rawSlug).digest('hex').slice(0, 4);
  const maxSlugLen = ATLAS_MAX_DB_NAME_BYTES - Buffer.byteLength(TENANT_DB_PREFIX, 'utf8') - 5; // '_' + 4 hex
  const trimmedSlug = rawSlug.slice(0, Math.max(4, maxSlugLen)).replace(/_+$/g, '');
  return `${TENANT_DB_PREFIX}${trimmedSlug}_${hash}`;
};

export const sanitizeOrgSlug = (input) => {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `org-${Date.now().toString(36)}`;
};

/**
 * Returns a cached mongoose Connection for digi_master.
 */
export const getMasterDb = () => {
  return mongoose.connection.useDb(getMasterDbName(), { useCache: true });
};

/**
 * Register core ref schemas (Department, Designation, User) with autoCreate/autoIndex disabled
 * so cross-model .populate() works without eagerly creating empty collections on Atlas.
 */
const CORE_POPULATE_REFS = ['User', 'Department', 'Designation'];
const ensureCorePopulateRefs = (db) => {
  for (const name of CORE_POPULATE_REFS) {
    if (!db.models[name] && tenantSchemaRegistry.has(name)) {
      const refSchema = tenantSchemaRegistry.get(name).clone();
      refSchema.set('autoCreate', false);
      refSchema.set('autoIndex', false);
      db.model(name, refSchema);
    }
  }
};

/**
 * Returns a cached mongoose Connection for the requested or current AsyncLocalStorage tenant DB.
 */
export const getTenantDb = (explicitDbName = null) => {
  const targetDb = (explicitDbName && String(explicitDbName).trim())
    || getCurrentTenantDbName()
    || getDefaultPrimaryDbName();

  const db = mongoose.connection.useDb(targetDb, { useCache: true });
  return db;
};

/**
 * Get a compiled Mongoose Model for a specific tenant DB directly.
 */
export const getTenantModel = (modelName, explicitDbName = null) => {
  const schema = tenantSchemaRegistry.get(modelName);
  const db = getTenantDb(explicitDbName);
  if (db.models[modelName]) {
    return db.models[modelName];
  }
  if (!schema) {
    throw new Error(`Tenant schema "${modelName}" is not registered.`);
  }
  return db.model(modelName, schema);
};

/**
 * Wrap a Mongoose schema in an ES6 Proxy that dynamically routes every
 * model call and `new Model(...)` instantiation to the current tenant DB.
 */
export const createTenantModel = (modelName, schema) => {
  if (!tenantSchemaRegistry.has(modelName)) {
    tenantSchemaRegistry.set(modelName, schema);
  }

  const resolveModel = () => {
    const db = getTenantDb();
    ensureCorePopulateRefs(db);
    if (!db.models[modelName]) {
      db.model(modelName, tenantSchemaRegistry.get(modelName) || schema);
    }
    return db.models[modelName];
  };

  // Dummy target must be a function so `new ProxyModel(...)` triggers construct trap
  const proxyTarget = function TenantModelTarget() {};

  return new Proxy(proxyTarget, {
    construct(_target, args, newTarget) {
      const ActiveModel = resolveModel();
      return Reflect.construct(ActiveModel, args, ActiveModel);
    },
    apply(_target, thisArg, args) {
      const ActiveModel = resolveModel();
      return Reflect.apply(ActiveModel, thisArg, args);
    },
    get(_target, prop, receiver) {
      if (prop === 'schema') return schema;
      if (prop === 'modelName') return modelName;
      if (prop === 'isTenantProxy') return true;
      const ActiveModel = resolveModel();
      const value = Reflect.get(ActiveModel, prop, ActiveModel);
      if (typeof value === 'function') {
        return value.bind(ActiveModel);
      }
      return value;
    },
    has(_target, prop) {
      const ActiveModel = resolveModel();
      return prop in ActiveModel;
    },
    ownKeys() {
      const ActiveModel = resolveModel();
      return Reflect.ownKeys(ActiveModel);
    },
    getOwnPropertyDescriptor(_target, prop) {
      const ActiveModel = resolveModel();
      return Object.getOwnPropertyDescriptor(ActiveModel, prop);
    },
    getPrototypeOf() {
      const ActiveModel = resolveModel();
      return Object.getPrototypeOf(ActiveModel);
    }
  });
};

/**
 * Wrap a Mongoose schema in an ES6 Proxy bound permanently to `digi_master`.
 */
export const createMasterModel = (modelName, schema) => {
  if (!masterSchemaRegistry.has(modelName)) {
    masterSchemaRegistry.set(modelName, schema);
  }

  const resolveMasterModel = () => {
    const masterDb = getMasterDb();
    if (!masterDb.models[modelName]) {
      masterDb.model(modelName, masterSchemaRegistry.get(modelName) || schema);
    }
    return masterDb.models[modelName];
  };

  const proxyTarget = function MasterModelTarget() {};

  return new Proxy(proxyTarget, {
    construct(_target, args) {
      const ActiveModel = resolveMasterModel();
      return Reflect.construct(ActiveModel, args, ActiveModel);
    },
    apply(_target, thisArg, args) {
      const ActiveModel = resolveMasterModel();
      return Reflect.apply(ActiveModel, thisArg, args);
    },
    get(_target, prop) {
      if (prop === 'schema') return schema;
      if (prop === 'modelName') return modelName;
      if (prop === 'isMasterProxy') return true;
      const ActiveModel = resolveMasterModel();
      const value = Reflect.get(ActiveModel, prop, ActiveModel);
      if (typeof value === 'function') {
        return value.bind(ActiveModel);
      }
      return value;
    },
    has(_target, prop) {
      const ActiveModel = resolveMasterModel();
      return prop in ActiveModel;
    },
    ownKeys() {
      const ActiveModel = resolveMasterModel();
      return Reflect.ownKeys(ActiveModel);
    },
    getOwnPropertyDescriptor(_target, prop) {
      const ActiveModel = resolveMasterModel();
      return Object.getOwnPropertyDescriptor(ActiveModel, prop);
    },
    getPrototypeOf() {
      const ActiveModel = resolveMasterModel();
      return Object.getPrototypeOf(ActiveModel);
    }
  });
};
