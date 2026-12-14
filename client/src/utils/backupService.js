import {
  decryptFields,
  decryptFieldsWithAesKey,
  decryptText,
  decryptTextWithAesKey,
  encryptFields,
  encryptFieldsWithAesKey,
  encryptText,
  encryptValueWithAesKey,
  generateItemAesKey,
  isEncryptedFormat,
  unwrapItemKey,
  wrapItemKey,
} from './crypto';

const PBKDF2_ITERATIONS = 250000;

function toBase64(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary);
}

function fromBase64(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generates a cryptographically random 256-bit Restore Token.
 */
export function generateRestoreToken() {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = hex.match(/.{1,8}/g) || [hex];
  return `VTX-BKUP-${groups.join('-')}`;
}

async function deriveBackupAesKey(token, saltBytes, usages) {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(String(token).trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

/**
 * Encrypts a JSON-serializable backup payload into a .vbx envelope using the Restore Token.
 */
export async function encryptBackupWithToken(payloadObj, token, summary = {}) {
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  window.crypto.getRandomValues(salt);
  window.crypto.getRandomValues(iv);

  const key = await deriveBackupAesKey(token, salt, ['encrypt']);
  const encoded = new TextEncoder().encode(JSON.stringify(payloadObj));
  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return JSON.stringify(
    {
      format: 'VAULTIX_VBX_V1',
      createdAt: new Date().toISOString(),
      summary,
      salt: toBase64(salt),
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(encryptedBuf)),
    },
    null,
    2
  );
}

/**
 * Decrypts a .vbx backup file string using the Restore Token.
 */
export async function decryptBackupWithToken(vbxContent, token) {
  let parsed;
  try {
    parsed = JSON.parse(vbxContent);
  } catch {
    throw new Error('Invalid backup file format (expected .vbx JSON).');
  }

  if (!parsed || parsed.format !== 'VAULTIX_VBX_V1' || !parsed.salt || !parsed.iv || !parsed.ciphertext) {
    throw new Error('Unrecognized Vaultix backup format.');
  }

  try {
    const salt = fromBase64(parsed.salt);
    const iv = fromBase64(parsed.iv);
    const ciphertext = fromBase64(parsed.ciphertext);

    const key = await deriveBackupAesKey(token, salt, ['decrypt']);
    const decryptedBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );

    const jsonText = new TextDecoder().decode(decryptedBuf);
    return JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid Restore Token or corrupted .vbx backup file.');
  }
}

/**
 * Decrypts exported Company Vault & Personal Vault items in-memory so the backup
 * is portable even if master passwords or keypairs change later.
 */
export async function decryptExportedBackupData(
  rawExport,
  { masterPassword, encryptionSalt, userId, privateKeyJwk },
  onProgress
) {
  const result = {
    schemaVersion: rawExport.schemaVersion || '1.0',
    exportedAt: rawExport.exportedAt || new Date().toISOString(),
    exportedBy: rawExport.exportedBy || null,
    departments: rawExport.departments || [],
    users: rawExport.users || [],
    systemSettings: rawExport.systemSettings || null,
    activityLogs: rawExport.activityLogs || [],
    loginActivities: rawExport.loginActivities || [],
    companyVaults: [],
    personalVault: null,
    allPersonalVaults: rawExport.allPersonalVaults || [],
  };

  let processed = 0;
  const totalItems =
    (rawExport.companyVaults || []).reduce((sum, v) => sum + (v.passwords?.length || 0), 0) +
    (rawExport.personalVault?.passwords?.length || 0);

  // Decrypt Company Vaults
  for (const vault of rawExport.companyVaults || []) {
    const decryptedPasswords = [];
    for (const pw of vault.passwords || []) {
      let plainPassword = pw.encryptedPassword || '';
      let plainNote = pw.encryptedNote || '';
      let plainFields = pw.encryptedFields || null;

      try {
        const myWrappedKey = pw.wrappedKeys?.[userId];
        if (myWrappedKey && privateKeyJwk) {
          const itemAesKey = await unwrapItemKey(myWrappedKey, privateKeyJwk);
          if (pw.encryptedPassword && isEncryptedFormat(pw.encryptedPassword)) {
            plainPassword = await decryptTextWithAesKey(pw.encryptedPassword, itemAesKey);
          }
          if (pw.encryptedNote && isEncryptedFormat(pw.encryptedNote)) {
            plainNote = await decryptTextWithAesKey(pw.encryptedNote, itemAesKey);
          }
          if (pw.encryptedFields) {
            plainFields = await decryptFieldsWithAesKey(pw.encryptedFields, itemAesKey);
          }
        }
      } catch {
        // Keep original if unwrapping fails for an orphaned key
      }

      decryptedPasswords.push({
        ...pw,
        decryptedPassword: plainPassword,
        decryptedNote: plainNote,
        decryptedFields: plainFields,
      });

      processed += 1;
      onProgress?.(processed, totalItems);
    }

    result.companyVaults.push({
      ...vault,
      passwords: decryptedPasswords,
    });
  }

  // Decrypt Caller Personal Vault
  if (rawExport.personalVault) {
    const decryptedPersonalPasswords = [];
    for (const pw of rawExport.personalVault.passwords || []) {
      let plainPassword = pw.encryptedPassword || '';
      let plainNote = pw.encryptedNote || '';
      let plainFields = pw.encryptedFields || null;

      try {
        if (masterPassword && encryptionSalt) {
          if (pw.encryptedPassword && isEncryptedFormat(pw.encryptedPassword)) {
            plainPassword = await decryptText(pw.encryptedPassword, masterPassword, encryptionSalt);
          }
          if (pw.encryptedNote && isEncryptedFormat(pw.encryptedNote)) {
            plainNote = await decryptText(pw.encryptedNote, masterPassword, encryptionSalt);
          }
          if (pw.encryptedFields) {
            plainFields = await decryptFields(pw.encryptedFields, masterPassword, encryptionSalt);
          }
        }
      } catch {
        // Keep original on fallback
      }

      decryptedPersonalPasswords.push({
        ...pw,
        decryptedPassword: plainPassword,
        decryptedNote: plainNote,
        decryptedFields: plainFields,
      });

      processed += 1;
      onProgress?.(processed, totalItems);
    }

    result.personalVault = {
      ...rawExport.personalVault,
      passwords: decryptedPersonalPasswords,
    };
  }

  return result;
}

/**
 * Re-encrypts decrypted backup data with the current active workspace's keys before POSTing to /backup/restore.
 */
export async function prepareRestorePayload(
  decryptedBackup,
  sections,
  { masterPassword, encryptionSalt, userId, myPublicKeyJwk, activeUsers = [] },
  onProgress
) {
  const userPubKeyMap = new Map();
  for (const u of activeUsers) {
    if (u.id && u.publicKey) {
      userPubKeyMap.set(u.id, u.publicKey);
    }
  }
  if (userId && myPublicKeyJwk && !userPubKeyMap.has(userId)) {
    userPubKeyMap.set(userId, myPublicKeyJwk);
  }

  let processed = 0;
  const total =
    (sections.companyVaults
      ? (decryptedBackup.companyVaults || []).reduce((s, v) => s + (v.passwords?.length || 0), 0)
      : 0) +
    (sections.personalVault ? decryptedBackup.personalVault?.passwords?.length || 0 : 0);

  let companyVaults = [];
  if (sections.companyVaults) {
    for (const vault of decryptedBackup.companyVaults || []) {
      const reEncryptedPasswords = [];
      for (const pw of vault.passwords || []) {
        const aesKey = await generateItemAesKey();
        const encryptedPassword =
          pw.decryptedPassword !== undefined && pw.decryptedPassword !== null && pw.decryptedPassword !== ''
            ? await encryptValueWithAesKey(pw.decryptedPassword, aesKey)
            : pw.encryptedPassword || null;
        const encryptedNote =
          pw.decryptedNote !== undefined && pw.decryptedNote !== null && pw.decryptedNote !== ''
            ? await encryptValueWithAesKey(pw.decryptedNote, aesKey)
            : pw.encryptedNote || null;
        const encryptedFields =
          pw.decryptedFields && typeof pw.decryptedFields === 'object'
            ? await encryptFieldsWithAesKey(pw.decryptedFields, aesKey)
            : pw.encryptedFields || null;

        // Wrap item AES key for current restoring admin + any matching users in backup
        const recipientIds = new Set([userId]);
        if (pw.wrappedKeys && typeof pw.wrappedKeys === 'object') {
          Object.keys(pw.wrappedKeys).forEach((uid) => recipientIds.add(uid));
        }

        const wrappedKeys = {};
        for (const uid of recipientIds) {
          const pubJwk = userPubKeyMap.get(uid);
          if (pubJwk) {
            try {
              wrappedKeys[uid] = await wrapItemKey(aesKey, pubJwk);
            } catch {
              // Skip invalid key
            }
          }
        }

        const { decryptedPassword: _dp, decryptedNote: _dn, decryptedFields: _df, ...rest } = pw;
        reEncryptedPasswords.push({
          ...rest,
          encryptedPassword,
          encryptedNote,
          encryptedFields,
          wrappedKeys: Object.keys(wrappedKeys).length > 0 ? wrappedKeys : pw.wrappedKeys,
        });

        processed += 1;
        onProgress?.(processed, total);
      }

      companyVaults.push({
        ...vault,
        passwords: reEncryptedPasswords,
      });
    }
  }

  let personalVault = null;
  if (sections.personalVault && decryptedBackup.personalVault) {
    const reEncryptedPersonal = [];
    for (const pw of decryptedBackup.personalVault.passwords || []) {
      const encryptedPassword =
        pw.decryptedPassword !== undefined && pw.decryptedPassword !== null && pw.decryptedPassword !== ''
          ? await encryptText(pw.decryptedPassword, masterPassword, encryptionSalt)
          : pw.encryptedPassword || null;
      const encryptedNote =
        pw.decryptedNote !== undefined && pw.decryptedNote !== null && pw.decryptedNote !== ''
          ? await encryptText(pw.decryptedNote, masterPassword, encryptionSalt)
          : pw.encryptedNote || null;
      const encryptedFields =
        pw.decryptedFields && typeof pw.decryptedFields === 'object'
          ? await encryptFields(pw.decryptedFields, masterPassword, encryptionSalt)
          : pw.encryptedFields || null;

      const { decryptedPassword: _dp, decryptedNote: _dn, decryptedFields: _df, ...rest } = pw;
      reEncryptedPersonal.push({
        ...rest,
        encryptedPassword,
        encryptedNote,
        encryptedFields,
      });

      processed += 1;
      onProgress?.(processed, total);
    }

    personalVault = {
      ...decryptedBackup.personalVault,
      passwords: reEncryptedPersonal,
    };
  }

  return {
    departments: sections.departments ? decryptedBackup.departments || [] : [],
    companyVaults,
    personalVault,
    allPersonalVaults: sections.allPersonalVaults ? decryptedBackup.allPersonalVaults || [] : [],
    systemSettings: sections.systemSettings ? decryptedBackup.systemSettings || null : null,
  };
}
