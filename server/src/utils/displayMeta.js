const ALLOWED_DISPLAY_META_FIELDS = {
  CARD: {
    cardholderName: { maxLength: 120 },
    brand: { maxLength: 60 },
    last4: { type: 'last4', digitsOnly: true },
  },
  BANK_ACCOUNT: {
    customerId: { maxLength: 120 },
    last4: { type: 'last4', digitsOnly: false },
  },
  IDENTITY: {
    idType: { maxLength: 60 },
    firstName: { maxLength: 80 },
    lastName: { maxLength: 80 },
    idLast4: { type: 'last4', digitsOnly: false },
  },
  DATABASE: {
    dbName: { maxLength: 120 },
    driver: { maxLength: 60 },
    host: { maxLength: 160 },
    port: { maxLength: 16 },
    username: { maxLength: 120 },
  },
  WIFI: {
    ssid: { maxLength: 120 },
    security: { maxLength: 60 },
    band: { maxLength: 40 },
  },
  SSH_KEY: {
    username: { maxLength: 120 },
    host: { maxLength: 160 },
    port: { maxLength: 16 },
    keyType: { maxLength: 60 },
  },
  API_TOKEN: {
    issuer: { maxLength: 120 },
    username: { maxLength: 120 },
    baseUrl: { maxLength: 250 },
    scopes: { maxLength: 200 },
  },
  LICENSE: {
    product: { maxLength: 120 },
    email: { maxLength: 160 },
  },
  RECOVERY_CODE: {
    service: { maxLength: 120 },
    username: { maxLength: 120 },
  },
};

const normalizeLast4 = (value, digitsOnly) => {
  if (value === undefined || value === null) return '';
  let str = String(value).replace(/[\s•*xX-]+/g, '').trim();
  if (digitsOnly) {
    str = str.replace(/\D/g, '');
  }
  if (!str) return '';
  return str.slice(-4);
};

/**
 * Strictly strips unknown/secret fields and truncates masked identifiers to
 * their last 4 characters so secret material can never be stored in displayMeta.
 */
const sanitizeDisplayMeta = (itemType, rawMeta) => {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
    return null;
  }

  const schema = ALLOWED_DISPLAY_META_FIELDS[itemType];
  if (!schema) {
    return null;
  }

  const clean = {};
  for (const [key, rule] of Object.entries(schema)) {
    if (!Object.prototype.hasOwnProperty.call(rawMeta, key)) continue;
    const rawVal = rawMeta[key];
    if (rawVal === undefined || rawVal === null) continue;

    if (rule.type === 'last4') {
      const normalized = normalizeLast4(rawVal, rule.digitsOnly);
      if (normalized) {
        clean[key] = normalized;
      }
      continue;
    }

    const trimmed = String(rawVal).trim();
    if (trimmed) {
      clean[key] = trimmed.slice(0, rule.maxLength);
    }
  }

  return Object.keys(clean).length > 0 ? clean : null;
};

module.exports = {
  ALLOWED_DISPLAY_META_FIELDS,
  sanitizeDisplayMeta,
};
