import api from '../services/api';
import { decryptPrivateKey, unwrapItemKey, wrapItemKey } from './crypto';
import {
  getRsaPrivateKey,
  getRsaPublicKey,
  getSessionMasterPassword,
} from './secureSession';
import {
  setSessionRsaPrivateKey,
  setSessionRsaPublicKey,
} from '../features/auth/authSlice';

const publicKeyCache = {};

export async function getPublicKeyForUser(userId) {
  if (!userId) return null;
  if (publicKeyCache[userId]) return publicKeyCache[userId];

  try {
    const res = await api.get(`/keypair/${userId}/public`);
    const publicKey = res.data?.publicKey || null;
    if (publicKey) publicKeyCache[userId] = publicKey;
    return publicKey;
  } catch {
    return null;
  }
}

const RECIPIENTS_CACHE_TTL_MS = 60 * 1000;
const recipientsCache = {};

export function clearFolderWrapRecipientsCache(folderId) {
  if (folderId) {
    delete recipientsCache[folderId];
    return;
  }
  Object.keys(recipientsCache).forEach((key) => delete recipientsCache[key]);
}

export async function getWrapRecipients(folderId, currentUserId, fallbackPermissions = []) {
  const ids = new Set(currentUserId ? [currentUserId] : []);

  if (folderId) {
    const cached = recipientsCache[folderId];
    const isFresh =
      cached && Date.now() - cached.fetchedAt < RECIPIENTS_CACHE_TTL_MS;

    if (isFresh) {
      for (const id of cached.userIds) ids.add(id);
      return [...ids];
    }

    try {
      const res = await api.get(`/folders/${folderId}/wrap-recipients`);
      const userIds = (res.data?.userIds || []).filter(Boolean);

      recipientsCache[folderId] = { userIds, fetchedAt: Date.now() };

      for (const id of userIds) ids.add(id);
      return [...ids];
    } catch {
      // fall through to permission-based fallback
    }
  }

  for (const perm of fallbackPermissions || []) {
    const id = perm?.userId || perm?.user?.id;
    if (id) ids.add(id);
  }

  return [...ids];
}

export function clearKeyWrappingCaches() {
  Object.keys(recipientsCache).forEach((key) => delete recipientsCache[key]);
  Object.keys(publicKeyCache).forEach((key) => delete publicKeyCache[key]);
}

export async function wrapItemKeysForUsers(aesKeyJwk, userIds) {
  const wrappedKeys = {};
  if (!aesKeyJwk) return wrappedKeys;

  for (const userId of userIds) {
    const publicKey = await getPublicKeyForUser(userId);
    if (!publicKey) continue;

    try {
      wrappedKeys[userId] = await wrapItemKey(aesKeyJwk, publicKey);
    } catch {
      // skip users whose key cannot be wrapped
    }
  }

  return wrappedKeys;
}

/**
 * Ensures the signed-in user's RSA keypair is decrypted and hydrated in Redux
 * and secureSession (recovering from /keypair when needed, e.g. after refresh).
 */
export async function ensureRsaSessionKeys({ authState = {}, dispatch } = {}) {
  let rsaPrivateKey = getRsaPrivateKey() || authState.sessionRsaPrivateKey || null;
  let rsaPublicKey = getRsaPublicKey() || authState.sessionRsaPublicKey || null;

  const masterPassword =
    getSessionMasterPassword() || authState.sessionMasterPassword || null;
  const userId = authState.user?.id || null;

  if ((!rsaPrivateKey || !rsaPublicKey) && userId && masterPassword) {
    try {
      const kpRes = await api.get('/keypair');
      if (kpRes.data?.encryptedPrivateKey) {
        const recoveredPriv = await decryptPrivateKey(
          kpRes.data.encryptedPrivateKey,
          masterPassword,
          kpRes.data.salt
        );
        rsaPrivateKey = JSON.parse(JSON.stringify(recoveredPriv));
        if (dispatch) dispatch(setSessionRsaPrivateKey(rsaPrivateKey));
      }
      if (kpRes.data?.publicKey) {
        rsaPublicKey = JSON.parse(JSON.stringify(kpRes.data.publicKey));
        if (dispatch) dispatch(setSessionRsaPublicKey(rsaPublicKey));
      }
    } catch {
      // return whatever keys we already had
    }
  }

  return { rsaPrivateKey, rsaPublicKey };
}

/**
 * Wraps existing items in `folderId` for a newly added recipient and returns a
 * structured status so callers can surface actionable warnings instead of hiding failures.
 */
export async function wrapFolderItemsForUser({
  folderId,
  vaultId,
  recipientEmail,
  authState = {},
  dispatch,
}) {
  clearFolderWrapRecipientsCache(folderId);

  try {
    const { rsaPrivateKey, rsaPublicKey } = await ensureRsaSessionKeys({
      authState,
      dispatch,
    });

    if (!rsaPrivateKey || !rsaPublicKey) {
      return {
        status: 'no_sharer_keys',
        wrappedCount: 0,
        skippedNoSharerKey: 0,
        wrapFailures: 0,
        totalInFolder: 0,
        warningMessage:
          'Folder shared, but your encryption keys are locked. Unlock your vault or have an item creator open the vault so existing items become decryptable for this user.',
      };
    }

    const recipientRes = await api.get(`/users/by-email/${encodeURIComponent(recipientEmail)}`);
    const recipient = recipientRes.data;
    if (!recipient?.id) {
      return {
        status: 'error',
        wrappedCount: 0,
        skippedNoSharerKey: 0,
        wrapFailures: 0,
        totalInFolder: 0,
        warningMessage:
          'Folder shared, but recipient encryption profile could not be loaded. Keys will sync automatically later.',
      };
    }

    let recipientPublicKey = null;
    try {
      const recipientKeyRes = await api.get(`/keypair/${recipient.id}/public`);
      recipientPublicKey = recipientKeyRes.data?.publicKey || null;
    } catch {
      recipientPublicKey = null;
    }

    if (!recipientPublicKey) {
      return {
        status: 'no_recipient_key',
        wrappedCount: 0,
        skippedNoSharerKey: 0,
        wrapFailures: 0,
        totalInFolder: 0,
        warningMessage:
          'Folder shared, but this user has not unlocked Vaultix to generate encryption keys yet. Keys will sync automatically once they unlock and an admin/member opens the vault.',
      };
    }

    const passwordsRes = await api.get(`/passwords/vault/${vaultId}`);
    const folderPasswords = (passwordsRes.data || []).filter(
      (pw) => pw.folderId === folderId
    );

    if (folderPasswords.length === 0) {
      return {
        status: 'ok',
        wrappedCount: 0,
        skippedNoSharerKey: 0,
        wrapFailures: 0,
        totalInFolder: 0,
        warningMessage: null,
      };
    }

    const wrappedUpdates = [];
    let skippedNoSharerKey = 0;
    let wrapFailures = 0;

    for (const pw of folderPasswords) {
      if (!pw.myWrappedKey) {
        skippedNoSharerKey++;
        continue;
      }

      try {
        const aesKeyJwk = await unwrapItemKey(pw.myWrappedKey, rsaPrivateKey);
        const newWrappedKey = await wrapItemKey(aesKeyJwk, recipientPublicKey);
        wrappedUpdates.push({
          id: pw.id,
          wrappedKeys: { [recipient.id]: newWrappedKey },
        });
      } catch {
        wrapFailures++;
      }
    }

    if (wrappedUpdates.length > 0) {
      await api.post('/passwords/batch-wrap', {
        wrappedPasswords: wrappedUpdates,
      });
    }

    const missedCount = skippedNoSharerKey + wrapFailures;
    if (missedCount > 0) {
      return {
        status: 'partial',
        wrappedCount: wrappedUpdates.length,
        skippedNoSharerKey,
        wrapFailures,
        totalInFolder: folderPasswords.length,
        warningMessage: `Folder shared, but ${missedCount} item(s) could not be unlocked for this user yet (your account lacks access to their key). Have the item creator open the vault or re-save those items.`,
      };
    }

    return {
      status: 'ok',
      wrappedCount: wrappedUpdates.length,
      skippedNoSharerKey: 0,
      wrapFailures: 0,
      totalInFolder: folderPasswords.length,
      warningMessage: null,
    };
  } catch (err) {
    return {
      status: 'error',
      wrappedCount: 0,
      skippedNoSharerKey: 0,
      wrapFailures: 0,
      totalInFolder: 0,
      warningMessage:
        err?.response?.data?.message ||
        'Folder shared, but encrypting existing items for the new user failed. Try unlocking your vault and reopening the folder.',
    };
  }
}

const inFlightVaultSyncs = new Set();

/**
 * Background catch-up sync using `/passwords/vault/:vaultId/items-needing-wrap`:
 * whenever any key-holder opens a company vault, wraps items for any folder
 * members (newly shared users, late keypair setups, or admins) who are missing keys.
 */
export async function syncMissingVaultKeys({ vaultId, authState = {}, dispatch } = {}) {
  if (!vaultId || inFlightVaultSyncs.has(vaultId)) {
    return { syncedCount: 0, skipped: true };
  }

  inFlightVaultSyncs.add(vaultId);
  try {
    const { rsaPrivateKey, rsaPublicKey } = await ensureRsaSessionKeys({
      authState,
      dispatch,
    });

    if (!rsaPrivateKey || !rsaPublicKey) {
      return { syncedCount: 0 };
    }

    const res = await api.get(`/passwords/vault/${vaultId}/items-needing-wrap`);
    const pendingItems = Array.isArray(res.data) ? res.data : [];
    if (pendingItems.length === 0) {
      return { syncedCount: 0 };
    }

    const wrappedUpdates = [];
    for (const item of pendingItems) {
      if (!item?.myWrappedKey || !Array.isArray(item.missingUserIds) || item.missingUserIds.length === 0) {
        continue;
      }

      try {
        const aesKeyJwk = await unwrapItemKey(item.myWrappedKey, rsaPrivateKey);
        const additions = await wrapItemKeysForUsers(aesKeyJwk, item.missingUserIds);
        if (Object.keys(additions).length > 0) {
          wrappedUpdates.push({ id: item.id, wrappedKeys: additions });
        }
      } catch {
        // skip individual item errors
      }
    }

    if (wrappedUpdates.length === 0) {
      return { syncedCount: 0 };
    }

    // Batch in chunks of 100 to keep transactions fast and bounded
    for (let i = 0; i < wrappedUpdates.length; i += 100) {
      const chunk = wrappedUpdates.slice(i, i + 100);
      await api.post('/passwords/batch-wrap', { wrappedPasswords: chunk });
    }

    return { syncedCount: wrappedUpdates.length };
  } catch {
    return { syncedCount: 0 };
  } finally {
    inFlightVaultSyncs.delete(vaultId);
  }
}
