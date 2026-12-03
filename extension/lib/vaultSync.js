import {
  decryptText,
  decryptFields,
  isEncryptedFormat,
  decryptPrivateKey,
  unwrapItemKey,
  decryptValueWithAesKey,
  decryptFieldsWithAesKey,
  deriveAuthKey,
} from './crypto.js';
import { apiGet, apiPost, apiRefresh } from './api.js';

export const DEFAULT_URL = 'https://vaultix.knadvisors.pro';
export const DEFAULT_LOCK_MS = 8 * 60 * 60 * 1000; // 8 hours (workday default)

export async function getVaultTimeoutConfig() {
  try {
    const local = await chrome.storage.local.get(['vaultTimeout', 'user']);
    const sync = await chrome.storage.sync.get('vaultTimeout').catch(() => ({}));
    const setting = local.vaultTimeout || sync.vaultTimeout;

    if (setting) {
      if (setting === 'restart' || setting === 'never') {
        return { mode: setting, ms: Infinity };
      }
      const mins = Number(setting);
      if (!isNaN(mins) && mins > 0) {
        return { mode: 'duration', ms: mins * 60 * 1000, minutes: mins };
      }
    }

    return { mode: 'duration', ms: DEFAULT_LOCK_MS, minutes: 480 };
  } catch {
    return { mode: 'duration', ms: DEFAULT_LOCK_MS, minutes: 480 };
  }
}

export async function lockMs() {
  try {
    const config = await getVaultTimeoutConfig();
    return config.ms;
  } catch {
    return DEFAULT_LOCK_MS;
  }
}

export async function getBaseUrl() {
  const sync = await chrome.storage.sync.get('baseUrl');
  let rawBaseUrl = sync.baseUrl;
  if (!rawBaseUrl || rawBaseUrl === 'http://localhost:4000') {
    rawBaseUrl = DEFAULT_URL;
    chrome.storage.sync.set({ baseUrl: DEFAULT_URL }).catch(() => {});
  }
  return rawBaseUrl.replace(/\/+$/, '');
}

export async function getAuthContext() {
  const baseUrl = await getBaseUrl();
  const local = await chrome.storage.local.get(['token', 'refreshToken', 'user']);
  return {
    baseUrl,
    token: local.token || '',
    refreshToken: local.refreshToken || '',
    user: local.user || null,
  };
}

let inFlightRefresh = null;

export async function tryRefreshSession(baseUrl, explicitRefreshToken) {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    const local = await chrome.storage.local.get('refreshToken');
    const tokenToUse = local.refreshToken || explicitRefreshToken;
    if (!tokenToUse) return null;
    try {
      const ref = await apiRefresh(baseUrl, tokenToUse);
      if (ref.token && ref.refreshToken) {
        const updates = { token: ref.token, refreshToken: ref.refreshToken };
        if (ref.user) updates.user = ref.user;
        await chrome.storage.local.set(updates);
        return updates;
      }
    } catch {
      /* ignore */
    }
    return null;
  })();
  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
}

export async function secureGet(path, { retried = false } = {}) {
  const ctx = await getAuthContext();
  if (!ctx.token) throw new Error('NOT_SIGNED_IN');
  try {
    return await apiGet(ctx.baseUrl, path, ctx.token);
  } catch (err) {
    if (err.message === 'SESSION_EXPIRED' && !retried) {
      const refreshed = await tryRefreshSession(ctx.baseUrl, ctx.refreshToken);
      if (refreshed?.token) {
        return await apiGet(ctx.baseUrl, path, refreshed.token);
      }
    }
    throw err;
  }
}

export async function securePost(path, body, { retried = false } = {}) {
  const ctx = await getAuthContext();
  if (!ctx.token) throw new Error('NOT_SIGNED_IN');
  try {
    return await apiPost(ctx.baseUrl, path, ctx.token, body);
  } catch (err) {
    if (err.message === 'SESSION_EXPIRED' && !retried) {
      const refreshed = await tryRefreshSession(ctx.baseUrl, ctx.refreshToken);
      if (refreshed?.token) {
        return await apiPost(ctx.baseUrl, path, refreshed.token, body);
      }
    }
    throw err;
  }
}

export async function verifyMasterPasswordWithServer(master, user) {
  const salt = user?.encryptionSalt || null;
  const authKey = await deriveAuthKey(master, salt);
  try {
    return await securePost('/auth/verify-master-password', {
      authKey,
      legacyMasterPassword: master,
    });
  } catch (err) {
    if (salt) {
      try {
        const defaultAuthKey = await deriveAuthKey(master, null);
        return await securePost('/auth/verify-master-password', {
          authKey: defaultAuthKey,
          legacyMasterPassword: master,
        });
      } catch {
        // fall through to rethrow original error below
      }
    }
    throw err;
  }
}

async function deriveLegacyKey(masterPassword, saltString, iterations, usage) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(masterPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode(saltString || 'vault-salt'),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

async function tryDecryptCombos(encryptedText, master, combos) {
  let parsed = null;
  try {
    parsed = JSON.parse(encryptedText);
  } catch {
    return null;
  }
  if (!parsed || !Array.isArray(parsed.iv) || !Array.isArray(parsed.content)) {
    return null;
  }
  const iv = new Uint8Array(parsed.iv);
  const cipher = new Uint8Array(parsed.content);
  const decoder = new TextDecoder();
  for (const combo of combos) {
    try {
      const key = await deriveLegacyKey(master, combo.salt, combo.iterations, 'decrypt');
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
      return { text: decoder.decode(plain), combo };
    } catch {
      // wrong salt/iterations — try the next candidate
    }
  }
  return null;
}

function envelopeSummary(value) {
  if (!value || typeof value !== 'string') return value === '' ? 'empty' : String(value).slice(0, 30);
  try {
    const p = JSON.parse(value);
    return {
      v: p.v,
      kdf: p.kdf || 'none',
      it: p.iterations,
      saltLen: Array.isArray(p.salt) ? p.salt.length : p.salt,
      ivLen: Array.isArray(p.iv) ? p.iv.length : null,
      contentLen: Array.isArray(p.content) ? p.content.length : null,
    };
  } catch {
    return String(value).slice(0, 30);
  }
}

export function isCacheStructValid(cache) {
  if (!cache || !Array.isArray(cache.creds)) return false;
  if (cache.creds.length === 0) return Boolean(cache.syncedOnce);
  return (
    cache.creds.some((c) => 'folderName' in c) &&
    cache.creds.every((c) => 'canViewSecrets' in c)
  );
}

export function doesSyncMatchCache(syncStatus, cache) {
  if (!syncStatus || !cache) return false;
  if (cache.revision === 0) return false;
  if (syncStatus.syncHash && cache.syncHash) {
    return syncStatus.syncHash === cache.syncHash;
  }
  if (syncStatus.revision !== undefined && cache.revision !== undefined) {
    return syncStatus.revision <= cache.revision;
  }
  return false;
}

let inFlightSync = null;
let inFlightSyncForced = false;

export async function syncVaultCache({
  force = false,
  verifyMaster = false,
  slideActivity = false,
  reason = 'auto',
} = {}) {
  if (inFlightSync) {
    const existing = await inFlightSync;
    if (!force || inFlightSyncForced) {
      return existing;
    }
    // A non-forced sync just finished, now execute the forced sync requested while it ran
  }

  inFlightSyncForced = force;
  inFlightSync = runSync({ force, verifyMaster, slideActivity, reason });
  try {
    return await inFlightSync;
  } finally {
    inFlightSync = null;
    inFlightSyncForced = false;
  }
}

async function runSync({ force, verifyMaster, slideActivity }) {
  const local = await chrome.storage.local.get(['token', 'user', 'priorSalt']);
  let user = local.user || null;
  if (!local.token) {
    return { ok: false, reason: 'NOT_SIGNED_IN' };
  }

  const sess = await chrome.storage.session.get(['master', 'privKey', 'cache']);
  const master = sess.master;
  if (!master) {
    return { ok: false, reason: 'LOCKED' };
  }

  const maxAge = await lockMs();
  const prevCache = sess.cache;
  if (prevCache && maxAge !== Infinity && Date.now() - prevCache.ts >= maxAge) {
    return { ok: false, reason: 'LOCKED' };
  }

  let syncStatus = null;
  try {
    syncStatus = await secureGet('/auth/sync-status');
  } catch (err) {
    if (err.message === 'SESSION_EXPIRED' || err.message === 'NOT_SIGNED_IN') {
      return { ok: false, reason: 'SESSION_EXPIRED' };
    }
    // If offline and we have a valid cache, serve it without wiping
    if (!force && prevCache && isCacheStructValid(prevCache)) {
      return { ok: true, updated: false, cache: prevCache, offline: true };
    }
    if (!force) {
      return { ok: false, reason: 'ERROR', error: err.message };
    }
  }

  if (!force && prevCache && isCacheStructValid(prevCache) && syncStatus && doesSyncMatchCache(syncStatus, prevCache)) {
    const now = Date.now();
    const updatedCache = {
      ...prevCache,
      lastSyncCheckAt: now,
      ...(slideActivity ? { ts: now } : {}),
    };
    await chrome.storage.session.set({ cache: updatedCache }).catch(() => {});
    return { ok: true, updated: false, cache: updatedCache };
  }

  const warnings = [];
  try {
    let salt = user?.encryptionSalt || '';
    const storedSalt = user?.encryptionSalt || '';
    const priorSalt = local.priorSalt || '';

    try {
      const me = await secureGet('/auth/me');
      if (me?.encryptionSalt) {
        salt = me.encryptionSalt;
        user = me;
        await chrome.storage.local.set({ user: me });
      }
    } catch (err) {
      if (err.message === 'SESSION_EXPIRED') throw err;
      warnings.push(`Profile: ${err.message}`);
    }

    let masterVerified = false;
    if (verifyMaster) {
      try {
        await verifyMasterPasswordWithServer(master, user);
        masterVerified = true;
      } catch (err) {
        if (err.message === 'Invalid master password') {
          await chrome.storage.session.remove(['master', 'cache', 'privKey']);
          return { ok: false, reason: 'INVALID_MASTER' };
        }
        if (err.message !== 'SESSION_EXPIRED') {
          warnings.push(`Master check: ${err.message}`);
        }
      }
    }

    let privKey = sess.privKey || null;
    let kpSalt = '';
    if (!privKey) {
      try {
        const kp = await secureGet('/keypair');
        if (kp?.encryptedPrivateKey) {
          kpSalt = kp.salt || '';
          privKey = await decryptPrivateKey(kp.encryptedPrivateKey, master, kp.salt || salt);
          await chrome.storage.session.set({ privKey });
        }
      } catch {
        privKey = null;
      }
    }

    const legacyCombos = [];
    const pushCombo = (s, it) => {
      if (!s) return;
      if (!legacyCombos.some((c) => c.salt === s && c.iterations === it)) {
        legacyCombos.push({ salt: s, iterations: it });
      }
    };
    pushCombo(salt, 100000);
    pushCombo(storedSalt, 100000);
    pushCombo(kpSalt, 100000);
    pushCombo(priorSalt, 100000);
    pushCombo('vault-salt', 100000);
    pushCombo(salt, 600000);
    pushCombo(storedSalt, 600000);
    pushCombo(kpSalt, 600000);
    pushCombo('vault-salt', 600000);

    let workingCombo = null;
    const recordWorkingCombo = (combo) => {
      workingCombo = combo;
      chrome.storage.local.set({ priorSalt: combo.salt }).catch(() => {});
    };

    let entries = [];
    const sourceCounts = [];
    const folderNameById = new Map();
    const personalFolders = [];

    try {
      const mine = await secureGet('/my-vault');
      if (Array.isArray(mine?.folders)) {
        for (const f of mine.folders) {
          if (f?.id && f?.name) {
            folderNameById.set(f.id, f.name);
            personalFolders.push({ id: f.id, name: f.name });
          }
        }
      }
      const list = (mine?.passwords || []).map((p) => {
        if (p.folder?.id && p.folder?.name) {
          folderNameById.set(p.folder.id, p.folder.name);
        }
        return {
          ...p,
          vaultName: mine?.name || 'Personal',
        };
      });
      entries = entries.concat(list);
      sourceCounts.push(`personal: ${list.length}`);
    } catch (err) {
      if (err.message === 'SESSION_EXPIRED') throw err;
      warnings.push(`Personal vault: ${err.message}`);
    }

    try {
      const shared = await secureGet('/password-shares/shared-with-me');
      const sharedList = Array.isArray(shared) ? shared : shared?.sharedPasswords || [];
      sourceCounts.push(`shared: ${sharedList.length}`);
      for (const s of sharedList) {
        if (!s?.password) continue;
        if (s.password.folder?.id && s.password.folder?.name) {
          folderNameById.set(s.password.folder.id, s.password.folder.name);
        }
        entries.push({
          ...s.password,
          vaultName: s.password.vault?.name || '',
          shared: true,
          canViewSecrets: s.canViewSecrets !== false && s.password?.canViewSecrets !== false,
          shareKey: s.encryptedItemKey || null,
          rePassword: s.reEncryptedPassword || null,
          reFields: s.reEncryptedFields || null,
        });
      }
    } catch (err) {
      if (err.message === 'SESSION_EXPIRED') throw err;
      warnings.push(`Shared: ${err.message}`);
    }

    try {
      const vaults = await secureGet('/vaults');
      const company = (vaults || []).filter((v) => v.type !== 'PERSONAL');
      sourceCounts.push(`company vaults: ${company.length}`);
      for (const vault of company) {
        if (Array.isArray(vault?.folders)) {
          for (const f of vault.folders) {
            if (f?.id && f?.name) folderNameById.set(f.id, f.name);
          }
        }
        try {
          const vaultPasswords = await secureGet(`/passwords/vault/${vault.id}`);
          const withVault = (vaultPasswords || []).map((p) => {
            if (p.folder?.id && p.folder?.name) {
              folderNameById.set(p.folder.id, p.folder.name);
            }
            return {
              ...p,
              vaultId: vault.id,
              vaultName: vault.name || '',
            };
          });
          entries = entries.concat(withVault);
        } catch (err) {
          if (err.message === 'SESSION_EXPIRED') throw err;
          warnings.push(`${vault.name}: ${err.message}`);
        }
      }
    } catch (err) {
      if (err.message === 'SESSION_EXPIRED') throw err;
      warnings.push(`Company vaults: ${err.message}`);
    }

    const resolveFolderName = (entry) => {
      if (entry.folder && typeof entry.folder === 'object' && entry.folder.name) {
        return String(entry.folder.name).trim();
      }
      if (typeof entry.folder === 'string' && entry.folder.trim()) {
        return entry.folder.trim();
      }
      if (entry.folderName && typeof entry.folderName === 'string') {
        return entry.folderName.trim();
      }
      if (entry.folderId && folderNameById.has(entry.folderId)) {
        return folderNameById.get(entry.folderId).trim();
      }
      return '';
    };

    const byId = new Map();
    for (const e of entries) {
      if (!byId.has(e.id)) byId.set(e.id, e);
    }

    const decrypted = [];
    let skipped = 0;
    const failures = [];
    let unSyncedCount = 0;

    for (const entry of byId.values()) {
      let password = '';
      let totpSecret = null;
      let decryptedFields = {};

      const isCompanyItem =
        entry.vaultName && entry.vaultName !== 'Personal' && entry.vaultName !== 'My Vault';
      if (isCompanyItem && !entry.myWrappedKey && !entry.shareKey) {
        unSyncedCount++;
      }

      try {
        if (privKey && (entry.myWrappedKey || entry.shareKey)) {
          const aesKeyJwk = await unwrapItemKey(entry.shareKey || entry.myWrappedKey, privKey);
          const encryptedPw = entry.shareKey
            ? entry.rePassword || entry.encryptedPassword
            : entry.encryptedPassword;
          if (encryptedPw) {
            password = await decryptValueWithAesKey(encryptedPw, aesKeyJwk);
          }
          const fieldsSource = entry.shareKey
            ? entry.reFields || entry.encryptedFields
            : entry.encryptedFields;
          if (fieldsSource) {
            decryptedFields = (await decryptFieldsWithAesKey(fieldsSource, aesKeyJwk)) || {};
            totpSecret =
              decryptedFields?.totpSecret || decryptedFields?.totp || decryptedFields?.TOTP || null;
          }
        } else if (
          isEncryptedFormat(entry.encryptedPassword) ||
          isEncryptedFormat(entry.encryptedFields)
        ) {
          if (entry.encryptedPassword && isEncryptedFormat(entry.encryptedPassword)) {
            let envelope = null;
            try {
              envelope = JSON.parse(entry.encryptedPassword);
            } catch {
              envelope = null;
            }

            if (envelope && envelope.kdf === 'PBKDF2' && envelope.v === 2) {
              password = await decryptText(entry.encryptedPassword, master, salt);
            } else {
              const attempt = await tryDecryptCombos(entry.encryptedPassword, master, legacyCombos);
              if (attempt) {
                password = attempt.text;
                if (!workingCombo) recordWorkingCombo(attempt.combo);
              }
            }
          }

          if (entry.encryptedFields) {
            decryptedFields =
              (await decryptFields(
                entry.encryptedFields,
                master,
                workingCombo ? workingCombo.salt : salt
              )) || {};
            totpSecret = decryptedFields?.totpSecret || decryptedFields?.totp || null;
          }
        } else if (entry.login || entry.name) {
          password = entry.encryptedPassword || '';
        } else {
          failures.push({
            name: entry.name,
            reason: 'not an encrypted envelope',
            envelope: envelopeSummary(entry.encryptedPassword),
          });
          skipped++;
          continue;
        }

        if (!password && decryptedFields?.password) {
          password = decryptedFields.password;
        }

        if (!password && !entry.login && Object.keys(decryptedFields).length === 0) {
          skipped++;
          continue;
        }
      } catch (err) {
        failures.push({
          name: entry.name,
          reason: `${err?.name || 'Error'}: ${err?.message || err}`,
          envelope: envelopeSummary(entry.encryptedPassword),
        });
        skipped++;
        continue;
      }

      decrypted.push({
        id: entry.id,
        type: entry.type || 'LOGIN',
        name: entry.name || entry.login || 'Item',
        login: entry.login || decryptedFields?.customerId || decryptedFields?.accountHolder || '',
        url: entry.url || decryptedFields?.url || '',
        folderId: entry.folderId || entry.folder?.id || '',
        folderName: resolveFolderName(entry),
        vaultId: entry.vaultId || entry.vault?.id || '',
        vaultName: entry.vaultName || entry.vault?.name || '',
        password,
        totpSecret,
        fields: decryptedFields,
        displayMeta: entry.displayMeta || null,
        isSensitive: !!entry.isSensitive,
        shared: !!entry.shared,
        canViewSecrets: entry.canViewSecrets !== false,
      });
    }

    // If background sync didn't verify master upfront and decryption failed across all items, verify now
    if (!verifyMaster && decrypted.length === 0 && byId.size > 0) {
      try {
        await verifyMasterPasswordWithServer(master, user);
        masterVerified = true;
      } catch (err) {
        if (err.message === 'Invalid master password') {
          await chrome.storage.session.remove(['master', 'cache', 'privKey']);
          return { ok: false, reason: 'INVALID_MASTER' };
        }
      }
    }

    const now = Date.now();
    const syncRevision =
      syncStatus && syncStatus.revision !== undefined ? syncStatus.revision : now;
    const syncHash = syncStatus?.syncHash || null;

    const newCache = {
      ts: slideActivity || !prevCache?.ts ? now : prevCache.ts,
      lastSyncCheckAt: now,
      syncedOnce: true,
      creds: decrypted,
      folders: personalFolders,
      ...(prevCache?.companyVaults ? { companyVaults: prevCache.companyVaults } : {}),
      unSyncedCount,
      revision: syncRevision,
      syncHash,
    };

    await chrome.storage.session.set({ cache: newCache });

    return {
      ok: true,
      updated: true,
      cache: newCache,
      warnings,
      failures,
      stats: {
        sourceCounts,
        totalItems: byId.size,
        decryptedCount: decrypted.length,
        skipped,
        masterVerified,
        saltPrefix: (salt || '').slice(0, 12),
        privKeyLoaded: Boolean(privKey),
        workingCombo: workingCombo
          ? `${workingCombo.salt.slice(0, 12)}@${workingCombo.iterations}`
          : null,
      },
    };
  } catch (err) {
    if (err.message === 'SESSION_EXPIRED' || err.message === 'NOT_SIGNED_IN') {
      return { ok: false, reason: 'SESSION_EXPIRED' };
    }
    return { ok: false, reason: 'ERROR', error: err.message };
  }
}
