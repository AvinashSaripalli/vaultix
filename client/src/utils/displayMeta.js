import { getItemTypeMeta } from './itemTypes.js';

const trimStr = (val, maxLen = 160) => {
  if (val === undefined || val === null) return '';
  const s = String(val).trim();
  return s ? s.slice(0, maxLen) : '';
};

const extractLast4 = (val, digitsOnly = false) => {
  if (val === undefined || val === null) return '';
  let str = String(val).replace(/[\s•*xX-]+/g, '').trim();
  if (digitsOnly) {
    str = str.replace(/\D/g, '');
  }
  return str ? str.slice(-4) : '';
};

/**
 * Extracts strictly non-secret display metadata for storage alongside
 * encrypted item blobs so Read Only / Autofill-Only views can show safe
 * identifying context without decrypting or exposing secrets.
 */
export const buildDisplayMeta = (itemType, fields = {}, fallbackLogin = '') => {
  const f = fields && typeof fields === 'object' ? fields : {};
  const meta = {};

  switch (itemType) {
    case 'CARD': {
      const cardholderName = trimStr(f.cardholderName, 120);
      const brand = trimStr(f.brand, 60);
      const last4 = extractLast4(f.cardNumber, true);
      if (cardholderName) meta.cardholderName = cardholderName;
      if (brand) meta.brand = brand;
      if (last4) meta.last4 = last4;
      break;
    }
    case 'BANK_ACCOUNT': {
      const customerId = trimStr(f.customerId || fallbackLogin, 120);
      const last4 = extractLast4(f.accountNumber, false);
      if (customerId) meta.customerId = customerId;
      if (last4) meta.last4 = last4;
      break;
    }
    case 'IDENTITY': {
      const idType = trimStr(f.idType, 60);
      const firstName = trimStr(f.firstName, 80);
      const lastName = trimStr(f.lastName, 80);
      const idLast4 = extractLast4(f.idNumber, false);
      if (idType) meta.idType = idType;
      if (firstName) meta.firstName = firstName;
      if (lastName) meta.lastName = lastName;
      if (idLast4) meta.idLast4 = idLast4;
      break;
    }
    case 'DATABASE': {
      for (const [k, max] of [['dbName', 120], ['driver', 60], ['host', 160], ['port', 16]]) {
        const v = trimStr(f[k], max);
        if (v) meta[k] = v;
      }
      const username = trimStr(f.username || fallbackLogin, 120);
      if (username) meta.username = username;
      break;
    }
    case 'WIFI': {
      for (const [k, max] of [['ssid', 120], ['security', 60], ['band', 40]]) {
        const v = trimStr(f[k], max);
        if (v) meta[k] = v;
      }
      break;
    }
    case 'SSH_KEY': {
      const username = trimStr(f.username || fallbackLogin, 120);
      if (username) meta.username = username;
      for (const [k, max] of [['host', 160], ['port', 16], ['keyType', 60]]) {
        const v = trimStr(f[k], max);
        if (v) meta[k] = v;
      }
      break;
    }
    case 'API_TOKEN': {
      const username = trimStr(f.username || fallbackLogin, 120);
      if (username) meta.username = username;
      for (const [k, max] of [['issuer', 120], ['baseUrl', 250], ['scopes', 200]]) {
        const v = trimStr(f[k], max);
        if (v) meta[k] = v;
      }
      break;
    }
    case 'LICENSE': {
      for (const [k, max] of [['product', 120], ['email', 160]]) {
        const v = trimStr(f[k], max);
        if (v) meta[k] = v;
      }
      break;
    }
    case 'RECOVERY_CODE': {
      const service = trimStr(f.service, 120);
      const username = trimStr(f.username || fallbackLogin, 120);
      if (service) meta.service = service;
      if (username) meta.username = username;
      break;
    }
    default:
      return null;
  }

  return Object.keys(meta).length > 0 ? meta : null;
};

/**
 * Computes a safe list-row subtitle for any item type using decrypted fields
 * when unlocked or item.displayMeta / login / type fallback otherwise.
 */
export const formatDisplaySubtitle = (itemType, item, decryptedFields = null) => {
  const effectiveType = itemType || item?.type || 'LOGIN';
  if (item?.login) return item.login;

  const meta = decryptedFields
    ? buildDisplayMeta(effectiveType, decryptedFields, item?.login)
    : item?.displayMeta || null;

  if (meta) {
    switch (effectiveType) {
      case 'CARD': {
        const masked = meta.last4 ? `•••• ${meta.last4}` : '';
        const parts = [meta.cardholderName, meta.brand, masked].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'BANK_ACCOUNT': {
        const masked = meta.last4 ? `•••• ${meta.last4}` : '';
        const parts = [meta.customerId, masked].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'IDENTITY': {
        const fullName = [meta.firstName, meta.lastName].filter(Boolean).join(' ');
        const masked = meta.idLast4 ? `•••• ${meta.idLast4}` : '';
        const parts = [meta.idType, fullName, masked].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'DATABASE': {
        const hostPort = [meta.host, meta.port].filter(Boolean).join(':');
        const parts = [meta.username, meta.dbName, hostPort].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'WIFI': {
        const parts = [meta.ssid, meta.security].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'SSH_KEY': {
        const target = meta.username && meta.host
          ? `${meta.username}@${meta.host}`
          : meta.host || meta.username;
        const parts = [target, meta.keyType].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'API_TOKEN': {
        const parts = [meta.issuer, meta.username, meta.baseUrl].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'LICENSE': {
        const parts = [meta.product, meta.email].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      case 'RECOVERY_CODE': {
        const parts = [meta.service, meta.username].filter(Boolean);
        if (parts.length) return parts.join(' • ');
        break;
      }
      default:
        break;
    }
  }

  if (effectiveType === 'CARD') return 'Card details';
  return getItemTypeMeta(effectiveType)?.label || 'Login';
};

const AUTOFILL_ROW_DEFS = {
  CARD: {
    rows: [
      { key: 'cardholderName', label: 'Cardholder Name', status: 'visible' },
      { key: 'last4', label: 'Card Number', status: 'autofill', format: (v) => `•••• •••• ${v}` },
      { key: 'brand', label: 'Card Network', status: 'visible' },
    ],
    hiddenLabel: 'Protected Card Secrets (Expiry, CVV, PIN)',
  },
  BANK_ACCOUNT: {
    rows: [
      { key: 'customerId', label: 'Customer ID / Login', status: 'visible' },
      { key: 'last4', label: 'Account Number', status: 'autofill', format: (v) => `•••• •••• ${v}` },
    ],
    hiddenLabel: 'Protected Banking Secrets',
  },
  IDENTITY: {
    rows: [
      { key: 'idType', label: 'ID Type', status: 'visible' },
      { key: 'firstName', label: 'First Name', status: 'visible' },
      { key: 'lastName', label: 'Last Name', status: 'visible' },
      { key: 'idLast4', label: 'ID Number', status: 'autofill', format: (v) => `•••• •••• ${v}` },
    ],
    hiddenLabel: 'Protected Identity Details',
  },
  DATABASE: {
    rows: [
      { key: 'dbName', label: 'Database Name', status: 'visible' },
      { key: 'driver', label: 'Engine / Driver', status: 'visible' },
      { key: 'host', label: 'Host', status: 'visible' },
      { key: 'port', label: 'Port', status: 'visible' },
      { key: 'username', label: 'Username', status: 'visible' },
    ],
    hiddenLabel: 'Database Password',
  },
  WIFI: {
    rows: [
      { key: 'ssid', label: 'Network Name (SSID)', status: 'visible' },
      { key: 'security', label: 'Security', status: 'visible' },
      { key: 'band', label: 'Band', status: 'visible' },
    ],
    hiddenLabel: 'Wi-Fi Password',
  },
  SSH_KEY: {
    rows: [
      { key: 'username', label: 'Username', status: 'visible' },
      { key: 'host', label: 'Host / Server', status: 'visible' },
      { key: 'port', label: 'Port', status: 'visible' },
      { key: 'keyType', label: 'Key Type', status: 'visible' },
    ],
    hiddenLabel: 'Private Key & Passphrase',
  },
  API_TOKEN: {
    rows: [
      { key: 'issuer', label: 'Service / Issuer', status: 'visible' },
      { key: 'username', label: 'Username / Client ID', status: 'visible' },
      { key: 'baseUrl', label: 'Base URL', status: 'visible' },
      { key: 'scopes', label: 'Scopes', status: 'visible' },
    ],
    hiddenLabel: 'API Token / Secret',
  },
  LICENSE: {
    rows: [
      { key: 'product', label: 'Product', status: 'visible' },
      { key: 'email', label: 'Registered Email', status: 'visible' },
    ],
    hiddenLabel: 'License Key',
  },
  RECOVERY_CODE: {
    rows: [
      { key: 'service', label: 'Service', status: 'visible' },
      { key: 'username', label: 'Username / Email', status: 'visible' },
    ],
    hiddenLabel: 'Recovery Codes',
  },
};

/**
 * Returns structured preview rows for Read Only / Autofill-Only item views.
 * Shows non-secret visible/masked fields from displayMeta first, followed by
 * a "Hidden by Policy" row for protected secrets.
 */
export const getAutofillOnlyFieldRows = (itemType, displayMeta) => {
  const def = AUTOFILL_ROW_DEFS[itemType];
  if (!def) {
    return [
      {
        key: 'sensitive_details',
        label: 'Sensitive Details',
        value: '••••••••••••',
        status: 'hidden',
      },
    ];
  }

  const meta = displayMeta && typeof displayMeta === 'object' ? displayMeta : {};
  const visibleRows = [];

  for (const rowDef of def.rows) {
    const raw = meta[rowDef.key];
    if (!raw) continue;
    visibleRows.push({
      key: rowDef.key,
      label: rowDef.label,
      value: rowDef.format ? rowDef.format(raw) : String(raw),
      status: rowDef.status,
    });
  }

  visibleRows.push({
    key: 'protected_secrets',
    label: visibleRows.length > 0 ? def.hiddenLabel : 'Sensitive Details',
    value: '••••••••••••',
    status: 'hidden',
  });

  return visibleRows;
};
