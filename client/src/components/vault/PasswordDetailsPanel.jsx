import { useEffect, useMemo, useState } from 'react';
import { showToast } from '../../utils/toast';
import {
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Trash2,
  Pencil,
  Lock,
  ShieldCheck,
  Plus,
  Check,
  ArrowLeft,
  History,
  Sparkles,
  RefreshCw,
  KeyRound,
  Share2,
  Users,
  X,
  RotateCcw,
  Activity,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import api from '../../services/api';
import {
  deletePassword,
  restorePassword,
  fetchPasswordsByVault,
  fetchVaultTrash,
  openEditPasswordModal,
  selectPassword,
} from '../../features/vault/vaultSlice';
import ConfirmModal from '../common/ConfirmModal';
import VerifyMasterPasswordModal from '../security/VerifyMasterPasswordModal';
import { unwrapItemKey, decryptTextWithAesKey, decryptText, safeDecryptText, decryptPrivateKey, decryptFieldsWithAesKey } from '../../utils/crypto';
import { secureCopyText } from '../../utils/clipboard';
import { setCompanyPasswordEditCache } from '../../utils/companyPasswordEditCache';
import { setSessionRsaPrivateKey, setSessionRsaPublicKey } from '../../features/auth/authSlice';
import { TYPE_FIELDS, isFieldMasked, maskFieldValue, parseCustomFields, CUSTOM_FIELDS_KEY, getItemTypeMeta } from '../../utils/itemTypes';
import { buildDisplayMeta, getAutofillOnlyFieldRows } from '../../utils/displayMeta';
import { detectCardNetwork, formatCardNumber } from '../../utils/cardValidation';
import ItemTypeBadge from '../myVault/ItemTypeBadge';
import ItemServiceIcon from '../common/ItemServiceIcon';
import { hapticLight, hapticMedium } from '../../utils/haptics';
import { formatItemAction, resolveFieldLabel, getActionBadge, getActionIcon } from '../../utils/activityActionFormatter';
import { notifyVaultMutated } from '../../utils/vaultSync';
import ItemRevisionHistoryModal from '../common/ItemRevisionHistoryModal';
import SharePasswordModal from '../myVault/SharePasswordModal';
import ManagePasswordSharesModal from '../myVault/ManagePasswordSharesModal';
import { sharePasswordToUser } from '../../features/sharedPasswords/sharedPasswordsSlice';

const SENSITIVE_VERIFY_TTL_MS = 3 * 60 * 1000; // 3 minutes per item

function PasswordDetailsPanel({ onShareVault, onAddLogin, onBackToList }) {
  const dispatch = useDispatch();

  const {
    passwords,
    selectedPasswordId,
    actionLoading,
    folders,
    selectedFolderId,
    selectedVault,
  } = useSelector((state) => state.vault);

  const {
    user,
    token,
    sessionMasterPassword,
    sessionRsaPrivateKey,
    sessionRsaPublicKey,
  } = useSelector((state) => state.auth);

  const selectedPassword = passwords.find(
    (item) => item.id === selectedPasswordId
  );

  const selectedFolder = folders.find((f) => f.id === selectedFolderId);
  const effectiveFolder = selectedFolder || folders.find((f) => f.id === selectedPassword?.folderId);

  const selectedFolderPermission = effectiveFolder?.permissions?.find(
    (item) => item.userId === user?.id || item.user?.id === user?.id
  );
  const selectedFolderDeptMember = effectiveFolder?.departmentMembers?.find(
    (dm) => dm.user?.id === user?.id
  );
  const isSuperAdminUser = user?.role === 'SUPER_ADMIN';
  const selectedFolderAccess = (() => {
    if (isSuperAdminUser) return 'ADMINISTRATOR';
    const direct = selectedFolderPermission?.accessLevel || null;
    const dept = selectedFolderDeptMember?.accessLevel || null;

    if (direct === 'FORBIDDEN') return 'FORBIDDEN';
    const isBlocked = Array.isArray(effectiveFolder?.blockedUserIds) && effectiveFolder.blockedUserIds.includes(user?.id);
    if (isBlocked && !direct) return 'FORBIDDEN';
    if (dept === 'FORBIDDEN' && !direct) return 'FORBIDDEN';

    if (!direct && !dept) return null;
    if (!direct) return dept;
    if (!dept) return direct;

    const RANK = { READ_ONLY: 0, READ_WRITE: 1, FULL_ACCESS: 2, ADMINISTRATOR: 3 };
    const getRank = (lvl) => RANK[lvl] ?? -1;
    return getRank(direct) >= getRank(dept) ? direct : dept;
  })();

  const isCreator = selectedPassword?.createdById === user?.id;
  const isForbidden = selectedFolderAccess === 'FORBIDDEN';

  const canView =
    !isForbidden &&
    (isSuperAdminUser ||
      ['ADMINISTRATOR', 'READ_WRITE', 'READ_ONLY', 'FULL_ACCESS'].includes(
        selectedFolderAccess
      ) ||
      (!selectedFolderAccess && isCreator));

  const canEdit =
    !isForbidden &&
    (isSuperAdminUser ||
      ['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(
        selectedFolderAccess
      ));

  const canDelete =
    !isForbidden &&
    (isSuperAdminUser ||
      (isCreator &&
        ['ADMINISTRATOR', 'READ_WRITE', 'FULL_ACCESS'].includes(
          selectedFolderAccess
        )) ||
      ['ADMINISTRATOR', 'FULL_ACCESS'].includes(selectedFolderAccess));

  const canShare =
    !isForbidden &&
    (isSuperAdminUser ||
      ['ADMINISTRATOR', 'FULL_ACCESS'].includes(selectedFolderAccess) ||
      isCreator);

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [manageSharesOpen, setManageSharesOpen] = useState(false);
  const [selectedPasswordForShare, setSelectedPasswordForShare] = useState(null);
  const [sharingLoading, setSharingLoading] = useState(false);
  const [shareError, setShareError] = useState('');

  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [revealedFields, setRevealedFields] = useState({});
  const [decryptedPasswords, setDecryptedPasswords] = useState({});
  const [decryptedNotes, setDecryptedNotes] = useState({});
  const [decryptedFieldsMap, setDecryptedFieldsMap] = useState({});
  const [confirmDelete, setConfirmDelete] = useState({ open: false, name: '', passwordId: null });
  const [reVerifyOpen, setReVerifyOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [verifiedAtMap, setVerifiedAtMap] = useState({});
  const [activeTab, setActiveTab] = useState('credentials');
  const [historyTargetItem, setHistoryTargetItem] = useState(null);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [itemActivityLogs, setItemActivityLogs] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');

  useEffect(() => {
    setActiveTab('credentials');
  }, [selectedPasswordId]);

  useEffect(() => {
    if (!selectedPasswordId || activeTab !== 'activity') return;

    let isMounted = true;
    const fetchItemActivity = async () => {
      try {
        setActivityLoading(true);
        setActivityError('');
        const res = await api.get(`/passwords/${selectedPasswordId}/activity?includeGroup=true`);
        if (isMounted) {
          setItemActivityLogs(res.data || []);
        }
      } catch (err) {
        if (isMounted) {
          setActivityError(err.response?.data?.message || 'Failed to load item activity');
        }
      } finally {
        if (isMounted) {
          setActivityLoading(false);
        }
      }
    };

    fetchItemActivity();
    return () => {
      isMounted = false;
    };
  }, [selectedPasswordId, activeTab, token]);

  useEffect(() => {
    const handleItemUpdated = (e) => {
      const { id, password, note, fields } = e.detail || {};
      if (!id) return;
      if (password !== undefined) {
        setDecryptedPasswords((prev) => ({ ...prev, [id]: password }));
      }
      if (note !== undefined) {
        setDecryptedNotes((prev) => ({ ...prev, [id]: note }));
      }
      if (fields !== undefined) {
        setDecryptedFieldsMap((prev) => ({ ...prev, [id]: fields }));
      }
    };

    window.addEventListener('vaultix:item-updated', handleItemUpdated);
    return () => {
      window.removeEventListener('vaultix:item-updated', handleItemUpdated);
    };
  }, []);

  // Pre-decrypt typed (fields) items as soon as they are selected or updated so masked
  // values are shown instead of '-' and the copy buttons work on first click.
  useEffect(() => {
    if (!selectedPasswordId) return;
    const activeItem = passwords.find((item) => item.id === selectedPasswordId);
    if (!activeItem || activeItem.canViewSecrets === false) return;

    decryptWithRefreshRetry(activeItem.id)
      .then(({ originalPassword, originalNote, originalFields }) => {
        setDecryptedPasswords((prev) => ({ ...prev, [activeItem.id]: originalPassword }));
        setDecryptedNotes((prev) => ({ ...prev, [activeItem.id]: originalNote }));
        setDecryptedFieldsMap((prev) => ({
          ...prev,
          [activeItem.id]: originalFields || {},
        }));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedPasswordId,
    selectedPassword?.updatedAt,
    selectedPassword?.encryptedPassword,
    selectedPassword?.encryptedFields,
  ]);

  const sameNamePasswords = useMemo(() => {
    if (!selectedPassword) return [];

    return passwords.filter(
      (item) =>
        item.name?.trim().toLowerCase() ===
          selectedPassword.name?.trim().toLowerCase() &&
        (selectedFolderId ? item.folderId === selectedFolderId : true)
    );
  }, [passwords, selectedPassword, selectedFolderId]);

  if (!selectedPassword) {
    return (
      <div className="p-4 sm:p-8 flex flex-col items-center justify-center min-h-[460px] text-center min-w-0">
        <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-3 shadow-sm">
          <Lock size={26} />
        </div>
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100 mb-1">
          No item selected
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mb-4">
          Select an item from the list to view its credentials, secrets, and details.
        </p>
        {isSuperAdminUser && onShareVault && selectedVault && (
          <button
            onClick={onShareVault}
            className="h-10 px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 transition shadow-sm"
          >
            Share Vault
          </button>
        )}
      </div>
    );
  }

  const isItemRecentlyVerified = (item) => {
    if (!item?.isSensitive) return true;
    const ts = verifiedAtMap[item.id];
    return Boolean(ts && Date.now() - ts < SENSITIVE_VERIFY_TTL_MS);
  };

  const handleAction = (actionName, item) => {
    if (!item) return;

    if (
      item.canViewSecrets === false &&
      ['view', 'copy-password', 'edit'].includes(actionName)
    ) {
      showToast(
        'Secrets are masked under Autofill-Only policy. Use the Vaultix Chrome Extension to autofill.',
        'info'
      );
      return;
    }

    if (actionName === 'view' && visiblePasswords[item.id]) {
      setVisiblePasswords((prev) => ({
        ...prev,
        [item.id]: false,
      }));
      return;
    }

    if (actionName === 'copy-login') {
      secureCopyText(item.login || '', 'Login copied');
      return;
    }

    if (actionName === 'delete') {
      setConfirmDelete({ open: true, name: item.name, passwordId: item.id });
      return;
    }

    if (actionName === 'share') {
      setSelectedPasswordForShare(item);
      setShareError('');
      setShareModalOpen(true);
      return;
    }

    if (actionName === 'manage-shares') {
      setSelectedPasswordForShare(item);
      setManageSharesOpen(true);
      return;
    }

    if (
      item.isSensitive &&
      !isItemRecentlyVerified(item) &&
      (actionName === 'view' || actionName === 'copy-password' || actionName === 'edit')
    ) {
      setPendingAction({ actionName, item });
      setReVerifyOpen(true);
      return;
    }

    executeAction(actionName, item.id);
  };

  const getPasswordById = (passwordId) =>
    sameNamePasswords.find((item) => item.id === passwordId);

  const getTagNames = (item) => {
    return item.tags?.map((tagItem) => tagItem.tag?.name).filter(Boolean) || [];
  };

  const ensureSessionKeys = async () => {
    let rsaPrivateKey = sessionRsaPrivateKey;
    let rsaPublicKey = sessionRsaPublicKey;

    // Validate that rsaPrivateKey is not a revoked proxy or broken reference
    let isKeyHealthy = false;
    if (rsaPrivateKey) {
      try {
        const testAlg = rsaPrivateKey.alg;
        isKeyHealthy = true;
      } catch {
        isKeyHealthy = false;
        rsaPrivateKey = null;
      }
    }

    // Self-heal: if session keys were lost or revoked, recover
    // them from the server-stored keypair using the session master password.
    if ((!rsaPrivateKey || !rsaPublicKey || !isKeyHealthy) && user?.id && sessionMasterPassword) {
      try {
        const kpRes = await api.get('/keypair', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (kpRes.data?.encryptedPrivateKey) {
          const recoveredPriv = await decryptPrivateKey(
            kpRes.data.encryptedPrivateKey,
            sessionMasterPassword,
            kpRes.data.salt
          );
          rsaPrivateKey = JSON.parse(JSON.stringify(recoveredPriv));
          dispatch(setSessionRsaPrivateKey(rsaPrivateKey));
          if (kpRes.data.publicKey) {
            rsaPublicKey = JSON.parse(JSON.stringify(kpRes.data.publicKey));
            dispatch(setSessionRsaPublicKey(rsaPublicKey));
          }
        }
      } catch (err) {
        console.error('Key recovery failed:', err);
      }
    }

    return { rsaPrivateKey };
  };

  const handleShareSubmit = async (userId, accessLevel = 'READ_ONLY') => {
    if (!selectedPasswordForShare) return false;
    try {
      setSharingLoading(true);
      setShareError('');
      await ensureSessionKeys();
      const res = await dispatch(
        sharePasswordToUser({
          passwordId: selectedPasswordForShare.id,
          userId,
          accessLevel,
          password: selectedPasswordForShare,
        })
      );
      if (sharePasswordToUser.rejected.match(res)) {
        setShareError(res.payload || 'Failed to share password');
        return false;
      }
      showToast('Password shared successfully', 'success');
      if (selectedVault?.id) {
        dispatch(fetchPasswordsByVault(selectedVault.id));
      }
      return true;
    } catch (err) {
      setShareError(err.message || 'Failed to share password');
      return false;
    } finally {
      setSharingLoading(false);
    }
  };

  const decryptPasswordItem = async (item) => {
    const { rsaPrivateKey } = await ensureSessionKeys();

    if (item.myWrappedKey && rsaPrivateKey) {
      try {
        const aesKeyJwk = await unwrapItemKey(item.myWrappedKey, rsaPrivateKey);
        const originalPassword = await decryptTextWithAesKey(
          item.encryptedPassword,
          aesKeyJwk
        );
        const originalNote = item.encryptedNote
          ? await decryptTextWithAesKey(item.encryptedNote, aesKeyJwk)
          : '';
        const originalFields = item.encryptedFields
          ? await decryptFieldsWithAesKey(item.encryptedFields, aesKeyJwk)
          : {};
        if (
          canEdit &&
          !item.displayMeta &&
          item.type &&
          item.type !== 'LOGIN' &&
          item.type !== 'SECURE_NOTE'
        ) {
          const meta = buildDisplayMeta(item.type, originalFields, item.login);
          if (meta && token) {
            api
              .patch(
                `/passwords/${item.id}/display-meta`,
                { displayMeta: meta },
                { headers: { Authorization: `Bearer ${token}` } }
              )
              .catch(() => {});
          }
        }
        return { originalPassword, originalNote, originalFields };
      } catch {
        // Typed items store their fields encrypted with the shared item AES key
        // (NOT the master password), so we cannot silently produce empty fields
        // here — surface the failure so the caller can refresh + retry.
        if (item.encryptedFields) {
          throw new Error('Failed to decrypt typed fields via item key');
        }
        // fall through to master password fallback (legacy LOGIN items)
      }
    }

    if (sessionMasterPassword && item.createdBy?.encryptionSalt) {
      try {
        const originalPassword = await decryptText(
          item.encryptedPassword,
          sessionMasterPassword,
          item.createdBy.encryptionSalt
        );
        const originalNote = item.encryptedNote
          ? await safeDecryptText(
              item.encryptedNote,
              sessionMasterPassword,
              item.createdBy.encryptionSalt
            )
          : '';
        return { originalPassword, originalNote, originalFields: {} };
      } catch {
        // fall through to error
      }
    }

    throw new Error('Failed to decrypt. This password may not have been shared with you.');
  };

  const decryptWithRefreshRetry = async (passwordId) => {
    const activePassword = getPasswordById(passwordId);

    try {
      return await decryptPasswordItem(activePassword);
    } catch (error) {
      // Another key-holder may have wrapped this item for us after the
      // list was loaded — fetch the fresh copy once and retry.
      try {
        const res = await api.get(`/passwords/${passwordId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.data?.myWrappedKey) {
          return await decryptPasswordItem(res.data);
        }
      } catch {
        // fall through
      }

      throw error;
    }
  };

  const executeAction = async (actionName, passwordId) => {
    try {
      const activePassword = getPasswordById(passwordId);

      if (!activePassword) return;

      if (
        activePassword.canViewSecrets === false &&
        ['view', 'copy-password', 'edit'].includes(actionName)
      ) {
        showToast(
          'Secrets are masked under Autofill-Only policy. Use the Vaultix Chrome Extension to autofill.',
          'info'
        );
        return;
      }

      if (actionName === 'delete' && canDelete) {
        setConfirmDelete({ open: true, name: activePassword.name, passwordId: activePassword.id });
        return;
      }

      if (actionName === 'copy-login' && canView) {
        secureCopyText(activePassword.login || '', 'Login copied');
        return;
      }

      const { originalPassword, originalNote, originalFields } = await decryptWithRefreshRetry(passwordId);

      if (actionName === 'view' && canView) {
        setDecryptedPasswords((prev) => ({
          ...prev,
          [activePassword.id]: originalPassword,
        }));

        setDecryptedNotes((prev) => ({
          ...prev,
          [activePassword.id]: originalNote,
        }));

        setDecryptedFieldsMap((prev) => ({
          ...prev,
          [activePassword.id]: originalFields || {},
        }));

        setVisiblePasswords((prev) => ({
          ...prev,
          [activePassword.id]: !prev[activePassword.id],
        }));

        await api.post(
          `/passwords/${activePassword.id}/view-log`,
          {},
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
      }

      if (actionName === 'copy-password' && canView) {
        secureCopyText(originalPassword, 'Password copied');

        await api.post(
          `/passwords/${activePassword.id}/copy-log`,
          {},
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
      }

      if (actionName === 'edit' && canEdit) {
        setCompanyPasswordEditCache(activePassword.id, {
          password: originalPassword,
          note: originalNote,
          fields: originalFields,
        });

        dispatch(selectPassword(activePassword.id));
        dispatch(openEditPasswordModal());
      }
    } catch {
      showToast(
        'Failed to decrypt password. This password may not have been shared with you.',
        'error'
      );
    }
  };

  const isLoginGroup = !selectedPassword.type || selectedPassword.type === 'LOGIN';
  const isSecretRestricted = selectedPassword?.canViewSecrets === false;
  const canAddLogin =
    !isForbidden &&
    isLoginGroup &&
    (isSuperAdminUser ||
      ['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE'].includes(
        selectedFolderAccess
      ));

  return (
    <div className="p-3.5 sm:p-6 lg:p-8 min-w-0">
      {/* Back to items navigation (visible below xl breakpoint) */}
      {onBackToList && (
        <div className="xl:hidden mb-4">
          <button
            type="button"
            onClick={() => {
              hapticLight();
              onBackToList();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 py-1.5 px-3 rounded-xl bg-indigo-50/70 hover:bg-indigo-100 dark:bg-indigo-900/30 dark:hover:bg-indigo-900/50 transition border border-indigo-100 dark:border-indigo-800 cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>Back to items</span>
          </button>
        </div>
      )}

      {/* Mobile-only Compact Hero Display (< sm) */}
      <div className="sm:hidden mb-5">
        <div className="flex items-center justify-end pb-3 border-b border-slate-200/80 dark:border-slate-700/80 mb-3">
          <div className="flex items-center gap-2">
            {!isSecretRestricted && (
              <button
                type="button"
                onClick={() => {
                  setHistoryTargetItem(selectedPassword);
                  setHistoryModalOpen(true);
                }}
                className="h-8 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 shadow-2xs active:scale-95 transition cursor-pointer"
                title="Version History & Rollback"
              >
                <History size={14} className="text-indigo-600 dark:text-indigo-400" />
                <span>History</span>
                {selectedPassword?.currentVersion > 1 && (
                  <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                    v{selectedPassword.currentVersion}
                  </span>
                )}
              </button>
            )}

            {canAddLogin && onAddLogin && (
              <button
                onClick={() =>
                  onAddLogin({
                    name: selectedPassword.name,
                    url: selectedPassword.url,
                    tags: (selectedPassword.tags || []).map((t) => t.tag?.name).filter(Boolean),
                  })
                }
                className="h-8 px-3 rounded-xl bg-indigo-600 text-white text-xs font-semibold inline-flex items-center gap-1 shadow-xs active:scale-95 transition"
              >
                <Plus size={14} />
                <span>Add Login</span>
              </button>
            )}
          </div>
        </div>

        {/* Hero Card */}
        <div className="flex flex-col items-center text-center py-2">
          <ItemServiceIcon name={selectedPassword.name} type={selectedPassword.type} size="lg" className="mb-2.5 shadow-md" />
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight">
            {selectedPassword.name}
          </h2>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              {selectedFolder?.name || 'Company Vault'}
            </span>
            <span className="text-slate-300 dark:text-slate-600">•</span>
            <ItemTypeBadge type={selectedPassword.type} />
          </div>
        </div>
      </div>

      {/* Main Responsive Header (>= sm) */}
      <div className="hidden sm:flex mb-5 sm:mb-6 flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3.5 min-w-0">
            <ItemServiceIcon name={selectedPassword.name} type={selectedPassword.type} size="md" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 truncate">
                  {selectedPassword.name}
                </h2>
                <ItemTypeBadge type={selectedPassword.type} />
                {selectedPassword.isSensitive && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-xs font-semibold dark:bg-amber-900/30 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">
                    <Lock size={12} />
                    Secured
                  </span>
                )}
                {isSecretRestricted && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 text-amber-800 px-2.5 py-0.5 text-xs font-semibold dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 shrink-0">
                    <Lock size={12} />
                    Autofill-Only
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 dark:text-slate-400 break-words">
                {sameNamePasswords.length > 1
                  ? `${sameNamePasswords.length} accounts in ${selectedFolder?.name || 'Company Vault'}`
                  : `${getItemTypeMeta(selectedPassword.type).label} in ${selectedFolder?.name || 'Company Vault'}`}
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center flex-wrap gap-2 shrink-0">
          {!isSecretRestricted && (
            <button
              type="button"
              onClick={() => {
                setHistoryTargetItem(selectedPassword);
                setHistoryModalOpen(true);
              }}
              className="h-9 sm:h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition shadow-2xs cursor-pointer hover:border-slate-300 dark:hover:border-slate-600"
              title="Inspect version history and roll back if needed"
            >
              <History size={15} className="text-indigo-600 dark:text-indigo-400" />
              <span>Version History</span>
              {selectedPassword?.currentVersion > 1 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  v{selectedPassword.currentVersion}
                </span>
              )}
            </button>
          )}

          {canAddLogin && onAddLogin && (
            <button
              onClick={() =>
                onAddLogin({
                  name: selectedPassword.name,
                  url: selectedPassword.url,
                  tags: (selectedPassword.tags || []).map((t) => t.tag?.name).filter(Boolean),
                })
              }
              className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition shadow-sm"
              title="Add another login to this service"
            >
              <Plus size={15} />
              <span>Add Login</span>
            </button>
          )}

          {onBackToList && (
            <button
              type="button"
              onClick={() => {
                hapticLight();
                onBackToList();
              }}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition shadow-xs cursor-pointer"
              title="Close details (return to table view)"
              aria-label="Close details"
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Tabs: Credentials vs Activity */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700/80 pb-2 overflow-x-auto scrollbar-none flex-nowrap">
        <button
          type="button"
          onClick={() => setActiveTab('credentials')}
          className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition shrink-0 ${
            activeTab === 'credentials'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <KeyRound size={15} />
          <span>Credentials & Fields</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('activity')}
          className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition shrink-0 ${
            activeTab === 'activity'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Activity size={15} />
          <span>Activity Log</span>
        </button>
      </div>

      {activeTab === 'credentials' && (
      <div className="space-y-5">
        {isSecretRestricted && (
          <div className="rounded-2xl border border-amber-200/90 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
              <Lock size={16} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <p className="font-bold">Autofill-Only Access (Secrets Hidden)</p>
                <p className="text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                  Passwords, notes, version history, and sensitive fields are hidden under your organization&apos;s Read-Only policy. Open the target website and use the Vaultix Chrome Extension to autofill.
                </p>
              </div>
            </div>
            {selectedPassword.url && (
              <a
                href={
                  selectedPassword.url.startsWith('http')
                    ? selectedPassword.url
                    : `https://${selectedPassword.url}`
                }
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0 transition shadow-xs"
              >
                <ExternalLink size={13} />
                <span>Open Website</span>
              </a>
            )}
          </div>
        )}

        {sameNamePasswords.map((item, index) => {
          const itemSecretRestricted = item.canViewSecrets === false;
          const isVisible = !itemSecretRestricted && !!visiblePasswords[item.id];
          const tagNames = getTagNames(item);
          const isLoginItem = !item.type || item.type === 'LOGIN';
          const decryptedFields = decryptedFieldsMap[item.id] || {};
          const typeFields = (() => {
            const base = [...(TYPE_FIELDS[item.type] || [])];
            if (decryptedFields.accountHolder && !base.some((f) => f.key === 'accountHolder')) {
              base.push({ key: 'accountHolder', label: 'Account Holder Name', copy: true });
            }
            if (decryptedFields.routingNumber && !base.some((f) => f.key === 'routingNumber')) {
              base.push({ key: 'routingNumber', label: 'IFSC / Routing Code', copy: true });
            }
            return base;
          })();
          // The card network is auto-detected from the card number, so derive
          // it when the stored data doesn't include it explicitly.
          const displayFields = (() => {
            if (
              item.type !== 'CARD' ||
              !decryptedFields.cardNumber ||
              decryptedFields.brand
            ) {
              return decryptedFields;
            }
            const network = detectCardNetwork(decryptedFields.cardNumber);
            return network
              ? { ...decryptedFields, brand: network.name }
              : decryptedFields;
          })();
          const customFields = parseCustomFields(decryptedFields[CUSTOM_FIELDS_KEY]);

          return (
            <div
              key={item.id}
              className="rounded-2xl sm:rounded-3xl border border-slate-200 bg-white p-3.5 sm:p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800 min-w-0"
            >
              <div className="flex items-start justify-between gap-2.5 sm:gap-5 mb-4 sm:mb-5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight dark:text-slate-100">
                      {getItemTypeMeta(item.type).label}
                      {sameNamePasswords.length > 1 ? ` #${index + 1}` : ''}
                    </h3>
                    {item.login && sameNamePasswords.length > 1 && (
                      <span className="text-xs sm:text-sm font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-100 dark:border-indigo-800 px-2.5 py-0.5 rounded-lg truncate max-w-[220px]">
                        {item.login}
                      </span>
                    )}
                    {item.isSensitive && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[11px] font-semibold dark:bg-amber-900/30 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">
                        <ShieldCheck size={12} />
                        Secured
                      </span>
                    )}
                    {item.shares && item.shares.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleAction('share', item)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 px-2.5 py-0.5 text-[11px] font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition cursor-pointer shrink-0"
                        title="Directly shared with team members — click to manage access"
                      >
                        <Users size={12} />
                        <span>Shared ({item.shares.length})</span>
                      </button>
                    )}
                  </div>
                  {(item.createdBy?.fullName || item.createdBy?.email) && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                      Added by{' '}
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {item.createdBy?.id === user?.id
                          ? `${item.createdBy.fullName || item.createdBy.email} (You)`
                          : item.createdBy.fullName || item.createdBy.email}
                      </span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  {!itemSecretRestricted && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryTargetItem(item);
                        setHistoryModalOpen(true);
                      }}
                      className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-indigo-50 text-slate-600 hover:text-indigo-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-indigo-900/30 dark:hover:text-indigo-400 transition"
                      title="Version History & Rollback"
                      aria-label="Version History"
                    >
                      <History size={16} />
                    </button>
                  )}

                  {canShare && (
                    <button
                      type="button"
                      onClick={() => handleAction('share', item)}
                      className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-emerald-50 text-slate-600 hover:text-emerald-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-emerald-900/30 dark:hover:text-emerald-400 transition"
                      title="Share Item"
                      aria-label="Share Item"
                    >
                      <Share2 size={16} />
                    </button>
                  )}

                  {canEdit && (
                    <button
                      onClick={() => handleAction('edit', item)}
                      className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-700"
                      title="Edit"
                    >
                      <Pencil size={16} />
                    </button>
                  )}

                  {canDelete && (
                    <button
                      onClick={() => handleAction('delete', item)}
                      disabled={actionLoading}
                      className="w-9 h-9 rounded-xl border border-red-200 text-red-600 flex items-center justify-center hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20"
                      title="Delete"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 overflow-hidden dark:border-slate-700">
                {isLoginItem ? (
                  <>
                    <DetailRow
                      label="Login"
                      value={item.login || '-'}
                      action={
                        <CopyIconButton
                          onCopy={() => handleAction('copy-login', item)}
                          title="Copy login"
                        />
                      }
                    />

                    <DetailRow
                      label="Password"
                      isMono={isVisible}
                      value={
                        itemSecretRestricted
                          ? '••••••••••••'
                          : isVisible
                            ? decryptedPasswords[item.id] || ''
                            : '••••••••••••'
                      }
                      action={
                        itemSecretRestricted ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-2.5 py-1 rounded-lg">
                            <Lock size={11} />
                            Autofill Only
                          </span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                handleAction('view', item)
                              }
                              aria-label={isVisible ? 'Hide password' : 'Show password'}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-750 transition"
                              title={isVisible ? 'Hide' : 'Reveal'}
                            >
                              {isVisible ? <EyeOff size={16} /> : <Eye size={16} />}
                            </button>

                            <CopyIconButton
                              onCopy={() => handleAction('copy-password', item)}
                              title="Copy password"
                            />
                          </div>
                        )
                      }
                    />

                    <DetailRow
                      label="URL"
                      value={
                        item.url ? (
                          <a
                            href={
                              item.url.startsWith('http')
                                ? item.url
                                : `https://${item.url}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-600 hover:text-blue-800 hover:underline break-all dark:text-blue-400 dark:hover:text-blue-400"
                          >
                            {item.url}
                          </a>
                        ) : (
                          'No URL'
                        )
                      }
                      action={
                        item.url ? (
                          <a
                            href={
                              item.url.startsWith('http')
                                ? item.url
                                : `https://${item.url}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                          >
                            <ExternalLink size={16} />
                          </a>
                        ) : null
                      }
                    />
                  </>
                ) : itemSecretRestricted ? (
                  <>
                    {item.login && (
                      <DetailRow
                        label="Account / Login"
                        value={item.login}
                        action={
                          <CopyIconButton
                            onCopy={() => handleAction('copy-login', item)}
                            title="Copy login"
                          />
                        }
                      />
                    )}
                    {getAutofillOnlyFieldRows(item.type, item.displayMeta).map((row) => (
                      <DetailRow
                        key={row.key}
                        label={row.label}
                        value={row.value}
                        isMono={row.status !== 'visible'}
                        action={
                          row.status === 'visible' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 px-2.5 py-1 rounded-lg">
                              Shared Info
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-2.5 py-1 rounded-lg">
                              <Lock size={11} />
                              {row.status === 'autofill' ? 'Autofill Only' : 'Hidden by Policy'}
                            </span>
                          )
                        }
                      />
                    ))}
                  </>
                ) : (
                  <>
                    {typeFields.map((field) => {
                      const rawValue = displayFields[field.key];
                      const hasValue =
                        rawValue !== undefined && rawValue !== null && rawValue !== '';
                      if (!hasValue && !field.required) {
                        return null;
                      }
                      const fieldVisible = !!revealedFields[item.id]?.[field.key];
                      const isSecret = isFieldMasked(field);
                      const formattedPlain =
                        field.key === 'cardNumber' && hasValue
                          ? formatCardNumber(String(rawValue))
                          : hasValue
                            ? String(rawValue)
                            : '-';
                      const value = hasValue
                        ? isSecret && !fieldVisible
                          ? maskFieldValue(String(rawValue), field)
                          : formattedPlain
                        : '-';

                      const handleSecretField = (action) => {
                        if (action === 'view-field' && fieldVisible) {
                          setRevealedFields((prev) => ({
                            ...prev,
                            [item.id]: {
                              ...(prev[item.id] || {}),
                              [field.key]: false,
                            },
                          }));
                          return;
                        }
                        if (
                          isSecret &&
                          item.isSensitive &&
                          !isItemRecentlyVerified(item)
                        ) {
                          setPendingAction({ actionName: action, item, fieldKey: field.key });
                          setReVerifyOpen(true);
                          return;
                        }
                        if (action === 'view-field') {
                          setRevealedFields((prev) => ({
                            ...prev,
                            [item.id]: {
                              ...(prev[item.id] || {}),
                              [field.key]: !fieldVisible,
                            },
                          }));
                        } else if (action === 'copy-field') {
                          if (hasValue) {
                            secureCopyText(String(rawValue), `${field.label} copied`);
                            api.post(
                              `/passwords/${item.id}/copy-log`,
                              { fieldName: field.key },
                              { headers: { Authorization: `Bearer ${token}` } }
                            ).catch(() => {});
                          }
                        }
                      };

                      return (
                        <DetailRow
                          key={field.key}
                          label={field.label}
                          isMono={isSecret && fieldVisible}
                          value={
                            field.key === 'url' && hasValue ? (
                              <a
                                href={
                                  String(rawValue).startsWith('http')
                                    ? String(rawValue)
                                    : `https://${rawValue}`
                                }
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-600 hover:text-blue-800 hover:underline break-all dark:text-blue-400"
                              >
                                {String(rawValue)}
                              </a>
                            ) : (
                              value
                            )
                          }
                          action={
                            hasValue && (isSecret || field.copy) ? (
                              <div className="flex items-center gap-1.5">
                                {isSecret && (
                                  <button
                                    type="button"
                                    onClick={() => handleSecretField('view-field')}
                                    aria-label={fieldVisible ? `Hide ${field.label}` : `Show ${field.label}`}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-750 transition"
                                    title={fieldVisible ? 'Hide' : 'Reveal'}
                                  >
                                    {fieldVisible ? <EyeOff size={16} /> : <Eye size={16} />}
                                  </button>
                                )}
                                {field.copy && (
                                  <CopyIconButton
                                    onCopy={() => handleSecretField('copy-field')}
                                    title={`Copy ${field.label}`}
                                  />
                                )}
                              </div>
                            ) : null
                          }
                        />
                      );
                    })}
                    {customFields.map((custom, idx) => {
                      const cfKey = `__custom_${idx}`;
                      const cfVisible = !!revealedFields[item.id]?.[cfKey];
                      const cfSensitive = !!custom.sensitive;
                      const cfValue = custom.value
                        ? cfSensitive && !cfVisible
                          ? '••••••••••••'
                          : String(custom.value)
                        : '-';

                      const handleCustomField = (action) => {
                        if (action === 'view-field' && cfVisible) {
                          setRevealedFields((prev) => ({
                            ...prev,
                            [item.id]: {
                              ...(prev[item.id] || {}),
                              [cfKey]: false,
                            },
                          }));
                          return;
                        }
                        if (cfSensitive && item.isSensitive && !isItemRecentlyVerified(item)) {
                          setPendingAction({ actionName: action, item, fieldKey: cfKey });
                          setReVerifyOpen(true);
                          return;
                        }
                        if (action === 'view-field') {
                          setRevealedFields((prev) => ({
                            ...prev,
                            [item.id]: {
                              ...(prev[item.id] || {}),
                              [cfKey]: !cfVisible,
                            },
                          }));
                        } else if (action === 'copy-field') {
                          if (custom.value) {
                            secureCopyText(
                              String(custom.value),
                              `${custom.name || 'Field'} copied`
                            );
                            api.post(
                              `/passwords/${item.id}/copy-log`,
                              { fieldName: custom.name || 'custom_field' },
                              { headers: { Authorization: `Bearer ${token}` } }
                            ).catch(() => {});
                          }
                        }
                      };

                      return (
                        <DetailRow
                          key={cfKey}
                          label={custom.name || 'Custom Field'}
                          isMono={cfSensitive && cfVisible}
                          value={cfValue}
                          action={
                            <div className="flex items-center gap-2">
                              {cfSensitive && (
                                <button
                                  type="button"
                                  onClick={() => handleCustomField('view-field')}
                                  aria-label={cfVisible ? 'Hide custom field' : 'Show custom field'}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-750 transition"
                                  title={cfVisible ? 'Hide' : 'Reveal'}
                                >
                                  {cfVisible ? <EyeOff size={16} /> : <Eye size={16} />}
                                </button>
                              )}
                              <CopyIconButton
                                onCopy={() => handleCustomField('copy-field')}
                                title="Copy field"
                              />
                            </div>
                          }
                        />
                      );
                    })}
                  </>
                )}

                <DetailRow
                  label="Note"
                  value={
                    itemSecretRestricted ? (
                      <span className="text-slate-400 dark:text-slate-500 italic text-xs">
                        Hidden under Autofill-Only policy
                      </span>
                    ) : isVisible ? (
                      decryptedNotes[item.id] || 'No note'
                    ) : (
                      ''
                    )
                  }
                />

                <DetailRow
                  label="Tags"
                  value={
                    tagNames.length ? (
                      <div className="flex flex-wrap gap-2">
                        {tagNames.map((tag, index) => (
                          <span
                            key={index}
                            className="inline-flex items-center rounded-full bg-blue-100 text-blue-700 px-3 py-1 text-xs font-medium dark:bg-blue-900/20 dark:text-blue-400"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-400 dark:text-slate-500">No tags</span>
                    )
                  }
                />
              </div>
            </div>
          );
        })}
        {canAddLogin && onAddLogin && (
          <button
            onClick={() =>
              onAddLogin({
                name: selectedPassword.name,
                url: selectedPassword.url,
                tags: (selectedPassword.tags || []).map((t) => t.tag?.name).filter(Boolean),
              })
            }
            className="w-full rounded-3xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-50/50 dark:bg-slate-800/50 hover:bg-white dark:hover:bg-slate-800 hover:border-indigo-300 dark:hover:border-indigo-600 p-6 flex flex-col items-center justify-center gap-2 text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors group"
          >
            <span className="w-10 h-10 rounded-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center group-hover:bg-indigo-50 dark:group-hover:bg-indigo-900/30 group-hover:border-indigo-200 dark:group-hover:border-indigo-700 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
              <Plus size={18} />
            </span>
            <span className="text-sm font-semibold">Add another login to {selectedPassword.name}</span>
            <span className="text-xs text-slate-500 dark:text-slate-500 text-center max-w-sm">
              Same service, different account — e.g., personal vs work Vercel. It will appear as Account {sameNamePasswords.length + 1} in this group.
            </span>
          </button>
        )}
      </div>
      )}

      {activeTab === 'activity' && (
        <div className="rounded-2xl sm:rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center justify-between gap-3 mb-5 pb-3 border-b border-slate-100 dark:border-slate-700/60">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <History size={18} className="text-indigo-600 dark:text-indigo-400" />
                <span>Activity & History</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Audit timeline for {selectedPassword.name}
                {sameNamePasswords.length > 1 ? ` (${sameNamePasswords.length} accounts in group)` : ''}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setActivityLoading(true);
                api
                  .get(`/passwords/${selectedPasswordId}/activity?includeGroup=true`)
                  .then((res) => setItemActivityLogs(res.data || []))
                  .catch(() => {})
                  .finally(() => setActivityLoading(false));
              }}
              disabled={activityLoading}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            >
              <RefreshCw size={13} className={activityLoading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>

          {/* Quick Version History banner */}
          <div className="mb-4 p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 text-indigo-900 dark:text-indigo-200">
              <RotateCcw size={16} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>Need to recover a previous password or roll back an overwrite?</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setHistoryTargetItem(selectedPassword);
                setHistoryModalOpen(true);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs transition shadow-xs shrink-0"
            >
              Open Version History
            </button>
          </div>

          {activityLoading && (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading activity timeline...
            </div>
          )}

          {activityError && (
            <div className="p-4 rounded-xl border border-red-200 bg-red-50 text-xs text-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">
              {activityError}
            </div>
          )}

          {!activityLoading && !activityError && itemActivityLogs.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {itemActivityLogs.map((log) => {
                const isAutofill = log.action === 'AUTOFILL_PASSWORD';
                const isShare = log.action === 'SHARE_PASSWORD';
                const isRevokeShare = log.action === 'REVOKE_SHARE_PASSWORD' || log.action === 'REVOKE_PASSWORD_SHARE';
                const effectiveItemType = log.metadata?.itemType || selectedPassword?.type || 'LOGIN';
                const fieldName = log.metadata?.fieldName;
                const fieldLabel = fieldName ? resolveFieldLabel(fieldName, effectiveItemType) : null;
                const label = formatItemAction(log.action, { ...log.metadata, itemType: effectiveItemType }, log);
                const icon = getActionIcon(log.action, effectiveItemType, fieldName);
                const badge = getActionBadge(log.action, effectiveItemType);

                return (
                  <div
                    key={log.id}
                    className="py-3.5 flex items-start gap-3 hover:bg-slate-50/50 dark:hover:bg-slate-700/20 px-2 rounded-xl transition"
                  >
                    <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                      {icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${badge}`}>
                          {label}
                        </span>
                        {fieldLabel && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200/60 dark:bg-sky-900/30 dark:text-sky-300 dark:border-sky-800/40">
                            Field: {fieldLabel}
                          </span>
                        )}
                        {(log.metadata?.clientSource === 'EXTENSION' || isAutofill) && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300">
                            via Chrome Extension
                          </span>
                        )}
                        {log.metadata?.domain && (
                          <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                            on {log.metadata.domain}
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                        {log.metadata?.login && (
                          <span className="font-medium mr-2">
                            Account:{' '}
                            <span className="text-slate-900 dark:text-slate-100">
                              {log.metadata.login}
                            </span>
                          </span>
                        )}
                        {log.metadata?.moved && log.metadata?.fromFolderName && log.metadata?.toFolderName && (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            Moved: {log.metadata.fromFolderName} → {log.metadata.toFolderName}
                          </span>
                        )}
                        {isShare && log.metadata?.sharedWithName && (
                          <span>Shared with {log.metadata.sharedWithName}</span>
                        )}
                        {isRevokeShare && (log.metadata?.revokedFromUserName || log.metadata?.revokedFromUserEmail) && (
                          <span>
                            Revoked from {log.metadata?.revokedFromUserName || log.metadata?.revokedFromUserEmail}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                        <span>{log.user?.fullName || log.user?.email || 'User'}</span>
                        <span>•</span>
                        <span>
                          {log.createdAt ? new Date(log.createdAt).toLocaleString() : '-'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!activityLoading && !activityError && !itemActivityLogs.length && (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No recorded activity yet for this item.
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={confirmDelete.open}
        title="Delete Password"
        message={`Are you sure you want to move "${confirmDelete.name}" to Trash? You can restore it anytime.`}
        onConfirm={async () => {
          if (!confirmDelete.passwordId) return;
          const deletedId = confirmDelete.passwordId;
          const deletedName = confirmDelete.name;
          const vaultId = selectedVault?.id;
          const result = await dispatch(deletePassword(deletedId));
          if (deletePassword.fulfilled.match(result)) {
            notifyVaultMutated({ id: deletedId, vaultId, action: 'DELETE' });
            dispatch(selectPassword(null));
            if (vaultId) {
              dispatch(fetchVaultTrash(vaultId));
            }
            showToast(`"${deletedName}" moved to Trash`, 'success', 5000, {
              label: 'Undo',
              onClick: async () => {
                if (vaultId) {
                  const restoreRes = await dispatch(restorePassword({ passwordId: deletedId, vaultId }));
                  if (restorePassword.fulfilled.match(restoreRes)) {
                    notifyVaultMutated({ id: deletedId, vaultId, action: 'RESTORE' });
                    dispatch(fetchPasswordsByVault(vaultId));
                    dispatch(fetchVaultTrash(vaultId));
                    showToast(`Restored "${deletedName}"`);
                  }
                }
              },
            });
          }
          setConfirmDelete({ open: false, name: '', passwordId: null });
        }}
        onCancel={() => {
          setConfirmDelete({ open: false, name: '', passwordId: null });
        }}
      />

      <VerifyMasterPasswordModal
        open={reVerifyOpen}
        onClose={() => {
          setReVerifyOpen(false);
          setPendingAction(null);
        }}
        onVerified={() => {
          setReVerifyOpen(false);
          const action = pendingAction;
          setPendingAction(null);
          if (!action) return;

          if (action.item?.id) {
            setVerifiedAtMap((prev) => ({
              ...prev,
              [action.item.id]: Date.now(),
            }));
          }

          if (action.actionName === 'view-field') {
            setRevealedFields((prev) => ({
              ...prev,
              [action.item.id]: {
                ...(prev[action.item.id] || {}),
                [action.fieldKey]: true,
              },
            }));
            return;
          }

          if (action.actionName === 'copy-field') {
            if (action.fieldKey.startsWith('__custom_')) {
              const customList = parseCustomFields(
                decryptedFieldsMap[action.item.id]?.[CUSTOM_FIELDS_KEY]
              );
              const customEntry = customList[Number(action.fieldKey.replace('__custom_', ''))];
              if (customEntry?.value) {
                secureCopyText(
                  String(customEntry.value),
                  `${customEntry.name || 'Field'} copied`
                );
                api.post(
                  `/passwords/${action.item.id}/copy-log`,
                  { fieldName: customEntry.name || 'custom_field' },
                  { headers: { Authorization: `Bearer ${token}` } }
                ).catch(() => {});
              }
              return;
            }
            const fieldMeta = (TYPE_FIELDS[action.item.type] || []).find(
              (f) => f.key === action.fieldKey
            );
            const fieldValue = decryptedFieldsMap[action.item.id]?.[action.fieldKey];
            if (fieldMeta && fieldValue !== undefined && fieldValue !== null && fieldValue !== '') {
              secureCopyText(String(fieldValue), `${fieldMeta.label} copied`);
              api.post(
                `/passwords/${action.item.id}/copy-log`,
                { fieldName: fieldMeta.key },
                { headers: { Authorization: `Bearer ${token}` } }
              ).catch(() => {});
            }
            return;
          }

          executeAction(action.actionName, action.item.id);
        }}
      />

      {historyModalOpen && historyTargetItem && (
        <ItemRevisionHistoryModal
          open={historyModalOpen}
          onClose={() => {
            setHistoryModalOpen(false);
            setHistoryTargetItem(null);
          }}
          item={historyTargetItem}
          isPersonal={false}
          onRestored={() => {
            if (selectedVault?.id) {
              dispatch(fetchPasswordsByVault({ vaultId: selectedVault.id, folderId: selectedFolderId }));
            }
          }}
        />
      )}

      {shareModalOpen && selectedPasswordForShare && (
        <SharePasswordModal
          open={shareModalOpen}
          password={selectedPasswordForShare}
          isPersonalVault={false}
          loading={sharingLoading}
          error={shareError}
          onClose={() => {
            setShareModalOpen(false);
            setSelectedPasswordForShare(null);
            setShareError('');
          }}
          onSubmit={handleShareSubmit}
          onShareMutated={() => {
            if (selectedVault?.id) {
              dispatch(fetchPasswordsByVault(selectedVault.id));
            }
          }}
          onManageShares={() => {
            setShareModalOpen(false);
            setManageSharesOpen(true);
          }}
        />
      )}

      {manageSharesOpen && (selectedPasswordForShare || selectedPassword) && (
        <ManagePasswordSharesModal
          open={manageSharesOpen}
          password={selectedPasswordForShare || selectedPassword}
          onClose={() => {
            setManageSharesOpen(false);
            setSelectedPasswordForShare(null);
          }}
        />
      )}
    </div>
  );
}


function CopyIconButton({ onCopy, title = 'Copy to clipboard' }) {
  const [copied, setCopied] = useState(false);
  const handle = (e) => {
    e.stopPropagation();
    hapticMedium();
    onCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <button
      type="button"
      onClick={handle}
      className={`px-2.5 sm:px-2 py-1 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition active:scale-95 cursor-pointer ${
        copied
          ? 'bg-emerald-500 text-white shadow-xs'
          : 'bg-slate-100 dark:bg-slate-700/80 hover:bg-indigo-50 dark:hover:bg-indigo-900/40 text-slate-700 dark:text-slate-200 hover:text-indigo-600 border border-slate-200/80 dark:border-slate-600'
      }`}
      title={copied ? 'Copied!' : title}
      aria-label={copied ? 'Copied' : title}
    >
      {copied ? (
        <>
          <Check size={13} className="stroke-[2.6]" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy size={13} />
          <span className="sm:hidden">Copy</span>
        </>
      )}
    </button>
  );
}

function DetailRow({ label, value, action, isMono = false }) {
  return (
    <div className="flex flex-col gap-1 sm:grid sm:grid-cols-[130px_1fr_auto] sm:gap-3 sm:items-center border-b border-slate-200 last:border-b-0 px-3.5 sm:px-4 py-3 sm:py-3.5 dark:border-slate-700/80 min-w-0">
      <p className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200 tracking-tight shrink-0">{label}</p>

      <div className="flex items-center justify-between gap-2 min-w-0 sm:contents">
        <div className={`text-xs sm:text-sm font-medium text-slate-900 break-all min-w-0 flex-1 dark:text-slate-100 ${isMono ? 'font-mono tracking-wider select-all' : ''}`}>
          {value}
        </div>

        {action ? <div className="flex justify-end shrink-0">{action}</div> : <div className="hidden sm:block" />}
      </div>
    </div>
  );
}

export default PasswordDetailsPanel;