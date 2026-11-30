import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import api, { logoutRequest } from '../../services/api';
import {
  encryptText,
  decryptText,
  encryptFields,
  decryptFields,
  createMasterPasswordVerifier,
  deriveAuthKey,
  MASTER_VERIFIER_STORAGE_KEY,
  generateKeyPair,
  encryptPrivateKey,
  decryptPrivateKey,
  generateRecoveryKey,
  reWrapItemKey,
  rsaDecrypt,
  rsaEncrypt,
} from '../../utils/crypto';
import {
  clearSecureSession,
  setMasterPassword as storeMasterPassword,
  setAdminMasterPassword as storeAdminMasterPassword,
  setMasterVerifiedFlag,
  isMasterVerified as getSecureMasterVerified,
  setRsaPrivateKey as storeRsaPrivateKey,
  setRsaPublicKey as storeRsaPublicKeyPersist,
  getRsaPrivateKey as loadRsaPrivateKey,
  getRsaPublicKey as loadRsaPublicKey,
  getSessionMasterPassword as loadSessionMasterPassword,
  setSessionMasterPassword as storeSessionMasterPassword,
  persistEncryptedSession,
} from '../../utils/secureSession';

const saveVerifier = (verifier) => {
  if (verifier) {
    sessionStorage.setItem(MASTER_VERIFIER_STORAGE_KEY, verifier);
  } else {
    sessionStorage.removeItem(MASTER_VERIFIER_STORAGE_KEY);
  }
};

const getSavedToken = () => localStorage.getItem('token');
const getSavedUser = () => {
  try {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const purgeSecureSession = () => {
  clearSecureSession();
  saveVerifier(null);
};
const saveUser = (user) => {
  if (user) {
    localStorage.setItem('user', JSON.stringify(user));
  } else {
    localStorage.removeItem('user');
  }
};

export const registerUser = createAsyncThunk(
  'auth/registerUser',
  async (formData, thunkAPI) => {
    try {
      const response = await api.post('/auth/register', formData);
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Registration failed'
      );
    }
  }
);

export const loginUser = createAsyncThunk(
  'auth/loginUser',
  async (formData, thunkAPI) => {
    try {
      const response = await api.post('/auth/login', formData);
      return response.data;
    } catch (error) {
      const msg =
        error.response?.data?.message ||
        (error.message && error.message !== 'Network Error' ? error.message : null) ||
        (error.code === 'ERR_NETWORK' || !error.response ? 'Cannot reach server. Please check connection.' : 'Login failed');
      return thunkAPI.rejectWithValue(msg);
    }
  }
);

export const verify2FA = createAsyncThunk(
  'auth/verify2FA',
  async ({ email, password, twoFactorCode, twoFactorMethod, backupCode }, thunkAPI) => {
    try {
      const response = await api.post('/auth/login', {
        email,
        password,
        twoFactorCode,
        twoFactorMethod,
        backupCode,
      });
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || '2FA verification failed'
      );
    }
  }
);

export const requestEmailVerification = createAsyncThunk(
  'auth/requestEmailVerification',
  async (_, thunkAPI) => {
    try {
      const response = await api.post('/auth/request-email-verification');
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to send verification email'
      );
    }
  }
);

export const verifyEmail = createAsyncThunk(
  'auth/verifyEmail',
  async (token, thunkAPI) => {
    try {
      const response = await api.post('/auth/verify-email', { token }, { skipAuthRefresh: true });
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to verify email'
      );
    }
  }
);

export const fetchMe = createAsyncThunk('auth/fetchMe', async (_, thunkAPI) => {
  try {
    const response = await api.get('/auth/me');
    return response.data;
  } catch (error) {
    return thunkAPI.rejectWithValue({
      message: error.response?.data?.message || 'Failed to fetch user',
      status: error.response?.status,
    });
  }
});

// Silent session restore on app boot: asks the server to exchange the
// httpOnly refresh cookie for a fresh access token.
// Deduplicate concurrent calls (e.g., React StrictMode double-invoking mount effects)
// so we never send two parallel rotation requests with the same refresh token.
let inFlightRefreshPromise = null;

export const refreshSession = createAsyncThunk(
  'auth/refreshSession',
  async (_, thunkAPI) => {
    try {
      if (!inFlightRefreshPromise) {
        inFlightRefreshPromise = api
          .post('/auth/refresh', {}, { skipAuthRefresh: true })
          .finally(() => {
            inFlightRefreshPromise = null;
          });
      }
      const response = await inFlightRefreshPromise;
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Session expired'
      );
    }
  }
);

export const logoutUser = createAsyncThunk(
  'auth/logoutUser',
  async (_, thunkAPI) => {
    // Clear local state synchronously first (so callers can navigate away
    // immediately), then revoke the server-side session via the refresh cookie.
    thunkAPI.dispatch(logout());
    await logoutRequest();
  }
);

export const updateProfile = createAsyncThunk(
  'auth/updateProfile',
  async (formData, thunkAPI) => {
    try {
      const response = await api.put('/auth/me', formData);
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to update profile'
      );
    }
  }
);

export const changePassword = createAsyncThunk(
  'auth/changePassword',
  async (formData, thunkAPI) => {
    try {
      const response = await api.put('/auth/change-password', formData);
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to change password'
      );
    }
  }
);

export const fetchKeyPair = createAsyncThunk(
  'auth/fetchKeyPair',
  async (_, thunkAPI) => {
    try {
      const response = await api.get('/keypair');
      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to fetch key pair'
      );
    }
  }
);

export const changeMasterPassword = createAsyncThunk(
  'auth/changeMasterPassword',
  async ({ currentMasterPassword, newMasterPassword, hint }, thunkAPI) => {
    try {
      const { auth } = thunkAPI.getState();
      const salt = auth.user.encryptionSalt;
      const userId = auth.user.id;
      const oldPrivateKey = thunkAPI.getState().auth.sessionRsaPrivateKey;
      const oldPublicKey = thunkAPI.getState().auth.sessionRsaPublicKey;

      const ownedRes = await api.get('/passwords/owned');
      const ownedPasswords = ownedRes.data;

      // A master-encrypted envelope carries v2/PBKDF2 markers. Items using the
      // per-item AES-key (wrapped-keys) scheme store a bare {iv, content}
      // envelope with no KDF markers and are NOT derived from the master
      // password — their wrapped keys are re-wrapped separately if needed.
      const isMasterEncrypted = (value) => {
        if (!value || typeof value !== 'string') return false;
        try {
          const parsed = JSON.parse(value);
          return parsed.kdf === 'PBKDF2' && parsed.v === 2;
        } catch {
          return false;
        }
      };

      const hasMasterEncryptedFields = (encryptedFields) => {
        if (!encryptedFields) return false;
        if (isMasterEncrypted(encryptedFields)) return true;
        try {
          const parsed =
            typeof encryptedFields === 'string'
              ? JSON.parse(encryptedFields)
              : encryptedFields;
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return false;
          }
          const fieldValues = Object.values(parsed).filter(
            (v) => typeof v === 'string' && v.length > 0
          );
          return fieldValues.length > 0 && fieldValues.every((v) => isMasterEncrypted(v));
        } catch {
          return false;
        }
      };

      const reencrypted = [];
      for (const pw of ownedPasswords) {
        const hasMasterPw = isMasterEncrypted(pw.encryptedPassword);
        const hasMasterNote = isMasterEncrypted(pw.encryptedNote);
        const hasMasterFlds = hasMasterEncryptedFields(pw.encryptedFields);

        if (!hasMasterPw && !hasMasterNote && !hasMasterFlds) {
          continue;
        }

        const update = {
          id: pw.id,
          encryptedPassword: pw.encryptedPassword || '',
        };
        let didReencryptAny = false;

        if (hasMasterPw) {
          try {
            const decrypted = await decryptText(
              pw.encryptedPassword,
              currentMasterPassword,
              salt
            );
            update.encryptedPassword = await encryptText(
              decrypted,
              newMasterPassword,
              salt
            );
            didReencryptAny = true;
          } catch {
            // Not decryptable with the current master password — leave item as-is.
            continue;
          }
        }

        if (hasMasterNote) {
          try {
            const decryptedNote = await decryptText(
              pw.encryptedNote,
              currentMasterPassword,
              salt
            );
            update.encryptedNote = await encryptText(
              decryptedNote,
              newMasterPassword,
              salt
            );
            didReencryptAny = true;
          } catch {
            // skip note that cannot be decrypted
          }
        }

        if (hasMasterFlds) {
          try {
            const decryptedFields = await decryptFields(
              pw.encryptedFields,
              currentMasterPassword,
              salt
            );
            if (decryptedFields) {
              update.encryptedFields = await encryptFields(
                decryptedFields,
                newMasterPassword,
                salt
              );
              didReencryptAny = true;
            }
          } catch {
            // skip fields that cannot be decrypted
          }
        }

        if (didReencryptAny) {
          reencrypted.push(update);
        }
      }

      if (reencrypted.length > 0) {
        await api.post('/auth/reencrypt-passwords', { passwords: reencrypted });
      }

      const currentAuthKey = await deriveAuthKey(currentMasterPassword, salt);
      const currentAuthKeyDefaultSalt = await deriveAuthKey(currentMasterPassword, 'vault-salt');
      const newAuthKey = await deriveAuthKey(newMasterPassword, salt);

      const response = await api.put('/auth/change-master-password', {
        currentAuthKey,
        currentAuthKeyDefaultSalt,
        newAuthKey,
        hint,
      });

      // Preserve the existing RSA keypair so wrapped keys & recoveryKeyEscrow stay valid.
      let privateKeyToEncrypt = oldPrivateKey;
      let publicKeyToStore = oldPublicKey;

      if (!privateKeyToEncrypt || !publicKeyToStore) {
        try {
          const kpRes = await api.get('/keypair');
          if (kpRes.data?.encryptedPrivateKey && kpRes.data?.publicKey) {
            privateKeyToEncrypt =
              privateKeyToEncrypt ||
              (await decryptPrivateKey(
                kpRes.data.encryptedPrivateKey,
                currentMasterPassword,
                kpRes.data.salt || salt
              ));
            publicKeyToStore = publicKeyToStore || kpRes.data.publicKey;
          }
        } catch {
          // Will generate a new keypair below if existing keypair could not be recovered
        }
      }

      let rotatedKeyPair = false;
      if (!privateKeyToEncrypt || !publicKeyToStore) {
        const newKeyPair = await generateKeyPair();
        privateKeyToEncrypt = newKeyPair.privateKeyJwk;
        publicKeyToStore = newKeyPair.publicKeyJwk;
        rotatedKeyPair = true;
      }

      const newEncryptedPrivateKey = await encryptPrivateKey(
        privateKeyToEncrypt,
        newMasterPassword,
        salt
      );

      await api.post('/keypair', {
        encryptedPrivateKey: newEncryptedPrivateKey,
        publicKey: publicKeyToStore,
        salt,
      });

      storeRsaPrivateKey(privateKeyToEncrypt);
      thunkAPI.dispatch(setSessionRsaPrivateKey(privateKeyToEncrypt));
      thunkAPI.dispatch(setSessionRsaPublicKey(publicKeyToStore));

      if (rotatedKeyPair && oldPrivateKey) {
        const wrappedKeysRes = await api.get('/keypair/me/wrapped-keys');
        const wrappedKeys = wrappedKeysRes.data;

        if (wrappedKeys.length > 0) {
          const reWrappedKeys = [];
          for (const item of wrappedKeys) {
            if (!item.encryptedItemKey) continue;
            try {
              const newEncryptedItemKey = await reWrapItemKey(
                item.encryptedItemKey,
                oldPrivateKey,
                publicKeyToStore
              );
              reWrappedKeys.push({
                shareId: item.id,
                encryptedItemKey: newEncryptedItemKey,
              });
            } catch {
              // skip items that fail to re-wrap
            }
          }

          if (reWrappedKeys.length > 0) {
            await api.post('/keypair/me/re-wrap', { wrappedKeys: reWrappedKeys });
          }
        }

        try {
          const vaultKeysRes = await api.get('/keypair/me/all-vault-wrapped-keys');
          const vaultKeys = vaultKeysRes.data;

          const reWrappedFolders = [];
          for (const item of vaultKeys.folders || []) {
            try {
              const aesKeyJson = await rsaDecrypt(item.wrappedKey, oldPrivateKey);
              const newWrappedKey = await rsaEncrypt(aesKeyJson, publicKeyToStore);
              reWrappedFolders.push({
                id: item.id,
                wrappedKeys: { [userId]: newWrappedKey },
              });
            } catch {
              // skip
            }
          }

          const reWrappedPasswords = [];
          for (const item of vaultKeys.passwords || []) {
            try {
              const aesKeyJson = await rsaDecrypt(item.wrappedKey, oldPrivateKey);
              const newWrappedKey = await rsaEncrypt(aesKeyJson, publicKeyToStore);
              reWrappedPasswords.push({
                id: item.id,
                wrappedKeys: { [userId]: newWrappedKey },
              });
            } catch {
              // skip
            }
          }

          if (reWrappedFolders.length > 0 || reWrappedPasswords.length > 0) {
            await api.post('/keypair/me/re-wrap-vault-keys', {
              folders: reWrappedFolders,
              passwords: reWrappedPasswords,
            });
          }
        } catch {
          // vault key re-wrap is best-effort
        }
      }

      saveVerifier(await createMasterPasswordVerifier(newMasterPassword, salt));
      thunkAPI.dispatch(setSessionMasterPassword(newMasterPassword));
      await persistEncryptedSession(newMasterPassword, privateKeyToEncrypt, publicKeyToStore);

      return response.data;
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to change master password'
      );
    }
  }
);

export const setMasterPassword = createAsyncThunk(
  'auth/setMasterPassword',
  async (formData, thunkAPI) => {
    try {
      const token = thunkAPI.getState().auth.token || getSavedToken();
      const salt = thunkAPI.getState().auth.user?.encryptionSalt;

      const authKey = await deriveAuthKey(formData.masterPassword, salt);

      const response = await api.post(
        '/auth/set-master-password',
        {
          authKey,
          hint: formData.hint,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const { publicKeyJwk, privateKeyJwk } = await generateKeyPair();
      const encryptedPrivKey = await encryptPrivateKey(
        privateKeyJwk,
        formData.masterPassword,
        salt
      );

      await api.post(
        '/keypair',
        {
          encryptedPrivateKey: encryptedPrivKey,
          publicKey: publicKeyJwk,
          salt,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      storeRsaPrivateKey(privateKeyJwk);

      // Generate a master-password recovery key and escrow the RSA private key
      // with it, so the user can recover their vault if they forget the master
      // password. The recovery key is emailed on demand via the forgot flow.
      const recoveryKey = generateRecoveryKey();
      const recoveryEscrow = await encryptPrivateKey(
        privateKeyJwk,
        recoveryKey,
        salt
      );
      try {
        await api.post(
          '/auth/setup-recovery-key',
          { recoveryKey, escrow: recoveryEscrow },
          { headers: { Authorization: `Bearer ${token}` } }
        );
      } catch {
        // Recovery setup is best-effort — master password still works.
      }

      return {
        ...response.data,
        hint: formData.hint || '',
        masterPassword: formData.masterPassword,
        publicKeyJwk,
        privateKeyJwk,
        recoveryKey,
      };
    } catch (error) {
      return thunkAPI.rejectWithValue(
        error.response?.data?.message || 'Failed to set master password'
      );
    }
  }
);

const savedToken = getSavedToken();
const savedUser = getSavedUser();

const initialState = {
  token: savedToken,
  user: savedUser,
  isAuthenticated: !!savedToken,
  loading: false,
  error: null,
  isMasterVerified: !!savedToken && getSecureMasterVerified(),
  sessionMasterPassword: loadSessionMasterPassword(),
  sessionAdminMasterPassword: null,
  sessionRsaPrivateKey: loadRsaPrivateKey(),
  sessionRsaPublicKey: loadRsaPublicKey(),
  sessionWarningOpen: false,
  sessionWarningSeconds: 0,
  userLoaded: !savedToken,
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setMasterVerified: (state, action) => {
      state.isMasterVerified = action.payload;
      setMasterVerifiedFlag(action.payload);
    },

    setSessionMasterPassword: (state, action) => {
      state.sessionMasterPassword = action.payload || null;
      storeMasterPassword(action.payload || null);
      storeSessionMasterPassword(action.payload || null);
      persistEncryptedSession(action.payload || null, state.sessionRsaPrivateKey, state.sessionRsaPublicKey);
    },

    setSessionAdminMasterPassword: (state, action) => {
      state.sessionAdminMasterPassword = action.payload || null;
      storeAdminMasterPassword(action.payload || null);
    },

    setSessionRsaPrivateKey: (state, action) => {
      const cleanKey = action.payload ? JSON.parse(JSON.stringify(action.payload)) : null;
      state.sessionRsaPrivateKey = cleanKey;
      storeRsaPrivateKey(cleanKey);
      const cleanPub = state.sessionRsaPublicKey ? JSON.parse(JSON.stringify(state.sessionRsaPublicKey)) : null;
      persistEncryptedSession(state.sessionMasterPassword, cleanKey, cleanPub);
    },

    setSessionRsaPublicKey: (state, action) => {
      const cleanKey = action.payload ? JSON.parse(JSON.stringify(action.payload)) : null;
      state.sessionRsaPublicKey = cleanKey;
      storeRsaPublicKeyPersist(cleanKey);
      const cleanPriv = state.sessionRsaPrivateKey ? JSON.parse(JSON.stringify(state.sessionRsaPrivateKey)) : null;
      persistEncryptedSession(state.sessionMasterPassword, cleanPriv, cleanKey);
    },

    showSessionWarning: (state, action) => {
      state.sessionWarningOpen = true;
      state.sessionWarningSeconds = action.payload;
    },

    updateSessionWarningSeconds: (state, action) => {
      state.sessionWarningSeconds = action.payload;
    },

    dismissSessionWarning: (state) => {
      state.sessionWarningOpen = false;
      state.sessionWarningSeconds = 0;
    },

    lockVault: (state) => {
      state.isMasterVerified = false;
      state.sessionMasterPassword = null;
      state.sessionAdminMasterPassword = null;
      state.sessionRsaPrivateKey = null;
      state.sessionRsaPublicKey = null;
      state.sessionWarningOpen = false;
      state.sessionWarningSeconds = 0;
      clearSecureSession();
    },

    setUser: (state, action) => {
      state.user = action.payload;
      saveUser(action.payload);
    },

    logout: (state) => {
      state.token = null;
      state.user = null;
      state.isAuthenticated = false;
      state.loading = false;
      state.error = null;
      state.isMasterVerified = false;
      state.sessionMasterPassword = null;
      state.sessionAdminMasterPassword = null;
      state.sessionRsaPrivateKey = null;
      state.sessionRsaPublicKey = null;
      state.userLoaded = true;

      localStorage.removeItem('token');
      localStorage.removeItem('refreshToken');
      localStorage.removeItem('user');
      purgeSecureSession();
    },

    clearError: (state) => {
      state.error = null;
    },
  },

  extraReducers: (builder) => {
    builder
      .addCase(registerUser.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(registerUser.fulfilled, (state, action) => {
        state.loading = false;
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.isAuthenticated = true;
        state.isMasterVerified = false;
        state.sessionMasterPassword = null;
        state.sessionAdminMasterPassword = null;
        state.userLoaded = true;
        localStorage.setItem('token', action.payload.token);
        if (action.payload.refreshToken) {
          localStorage.setItem('refreshToken', action.payload.refreshToken);
        }
        saveUser(action.payload.user);
        purgeSecureSession();
      })

      .addCase(registerUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      .addCase(loginUser.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(loginUser.fulfilled, (state, action) => {
        if (action.payload.requires2FA) {
          state.loading = false;
          state.error = null;
          return;
        }
        state.loading = false;
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.isAuthenticated = true;
        state.isMasterVerified = false;
        state.sessionMasterPassword = null;
        state.sessionAdminMasterPassword = null;
        state.userLoaded = true;
        localStorage.setItem('token', action.payload.token);
        if (action.payload.refreshToken) {
          localStorage.setItem('refreshToken', action.payload.refreshToken);
        }
        saveUser(action.payload.user);
        purgeSecureSession();
      })

      .addCase(loginUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      .addCase(verify2FA.fulfilled, (state, action) => {
        state.loading = false;
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.isAuthenticated = true;
        state.isMasterVerified = false;
        state.sessionMasterPassword = null;
        state.sessionAdminMasterPassword = null;
        state.userLoaded = true;
        localStorage.setItem('token', action.payload.token);
        if (action.payload.refreshToken) {
          localStorage.setItem('refreshToken', action.payload.refreshToken);
        }
        saveUser(action.payload.user);
        purgeSecureSession();
      })

      .addCase(verify2FA.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      .addCase(refreshSession.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(refreshSession.fulfilled, (state, action) => {
        state.loading = false;
        state.token = action.payload.token;
        state.user = action.payload.user;
        state.isAuthenticated = true;
        state.userLoaded = true;
        localStorage.setItem('token', action.payload.token);
        if (action.payload.refreshToken) {
          localStorage.setItem('refreshToken', action.payload.refreshToken);
        }
        saveUser(action.payload.user);
      })

      .addCase(refreshSession.rejected, (state) => {
        state.loading = false;
        state.isAuthenticated = false;
        state.userLoaded = true;
      })

      .addCase(fetchMe.fulfilled, (state, action) => {
        const latestToken = getSavedToken();
        if (latestToken) {
          state.token = latestToken;
        }
        state.user = { ...state.user, ...action.payload };
        state.isAuthenticated = true;
        state.userLoaded = true;
        saveUser(state.user);
      })

      .addCase(fetchMe.rejected, (state, action) => {
        state.userLoaded = true;
        const latestToken = getSavedToken();
        // Only log out if the token was actually cleared/rejected with 401;
        // do not log out on transient network errors or aborted refresh requests.
        if (!latestToken || action.payload?.status === 401) {
          state.token = null;
          state.user = null;
          state.isAuthenticated = false;
          state.isMasterVerified = false;
          state.sessionMasterPassword = null;
          state.sessionAdminMasterPassword = null;

          localStorage.removeItem('token');
          localStorage.removeItem('refreshToken');
          localStorage.removeItem('user');
          purgeSecureSession();
        }
      })

      .addCase(updateProfile.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(updateProfile.fulfilled, (state, action) => {
        state.loading = false;
        state.user = {
          ...state.user,
          ...action.payload.user,
        };
        saveUser(state.user);
      })

      .addCase(updateProfile.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      .addCase(changePassword.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(changePassword.fulfilled, (state) => {
        state.loading = false;
      })

      .addCase(changePassword.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      .addCase(changeMasterPassword.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(changeMasterPassword.fulfilled, (state) => {
        state.loading = false;
        state.isMasterVerified = true;
      })

      .addCase(changeMasterPassword.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      })

      .addCase(setMasterPassword.pending, (state) => {
        state.loading = true;
        state.error = null;
      })

      .addCase(setMasterPassword.fulfilled, (state, action) => {
        state.loading = false;
        state.user = {
          ...state.user,
          masterPasswordHint: action.payload.hint,
          hasMasterPassword: true,
        };
        state.isMasterVerified = true;
        state.sessionMasterPassword = action.payload.masterPassword;
        state.sessionRsaPublicKey = action.payload.publicKeyJwk;
        state.sessionRsaPrivateKey = action.payload.privateKeyJwk;
        storeMasterPassword(action.payload.masterPassword);
        storeSessionMasterPassword(action.payload.masterPassword);
        storeRsaPrivateKey(action.payload.privateKeyJwk);
        storeRsaPublicKeyPersist(action.payload.publicKeyJwk);
        persistEncryptedSession(action.payload.masterPassword, action.payload.privateKeyJwk, action.payload.publicKeyJwk);
        setMasterVerifiedFlag(true);
        saveUser(state.user);
      })

      .addCase(setMasterPassword.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
      });
  },
});

export const {
  logout,
  clearError,
  setMasterVerified,
  setSessionMasterPassword,
  setSessionAdminMasterPassword,
  setSessionRsaPrivateKey,
  setSessionRsaPublicKey,
  setUser,
  lockVault,
  showSessionWarning,
  updateSessionWarningSeconds,
  dismissSessionWarning,
} = authSlice.actions;
export default authSlice.reducer;