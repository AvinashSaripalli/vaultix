import { useState, useEffect, useCallback, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import MobileAppShell from './layout/MobileAppShell';
import MobileAuthScreen from './screens/MobileAuthScreen';
import MobileHomeScreen from './screens/MobileHomeScreen';
import MobileVaultsScreen from './screens/MobileVaultsScreen';
import MobileItemDetailSheet from './screens/MobileItemDetailSheet';
import MobileItemEditorSheet from './screens/MobileItemEditorSheet';
import MobileFolderManagerSheet from './screens/MobileFolderManagerSheet';
import MobileShareFolderSheet from './screens/MobileShareFolderSheet';
import MobileFolderMembersSheet from './screens/MobileFolderMembersSheet';
import MobileTrashSheet from './screens/MobileTrashSheet';
import MobileShareSheet from './screens/MobileShareSheet';
import MobileSharedWithMeSheet from './screens/MobileSharedWithMeSheet';
import MobileNotificationsSheet from './screens/MobileNotificationsSheet';
import MobileTwoFactorSheet from './screens/MobileTwoFactorSheet';
import MobileSessionsSheet from './screens/MobileSessionsSheet';
import MobileActivityLogSheet from './screens/MobileActivityLogSheet';
import MobileTeamSheet from './screens/MobileTeamSheet';
import MobileApprovalsSheet from './screens/MobileApprovalsSheet';
import MobileDepartmentsSheet from './screens/MobileDepartmentsSheet';
import MobilePoliciesSheet from './screens/MobilePoliciesSheet';
import MobileImportExportSheet from './screens/MobileImportExportSheet';
import MobileProfileSheet from './screens/MobileProfileSheet';
import MobileVerifyMasterPasswordSheet from './screens/MobileVerifyMasterPasswordSheet';
import MobileGeneratorScreen from './screens/MobileGeneratorScreen';
import MobileHealthScreen from './screens/MobileHealthScreen';
import MobileSettingsScreen from './screens/MobileSettingsScreen';
import TransferToCompanyModal from '../components/myVault/TransferToCompanyModal';
import {
  logoutUser,
  loginUser,
  registerUser,
  setMasterVerified,
  setSessionMasterPassword,
  setSessionRsaPublicKey,
} from '../features/auth/authSlice';
import {
  fetchPasswordsByVault,
  fetchVaults,
  fetchVaultBySlug,
  fetchFoldersByVault,
  deletePassword,
} from '../features/vault/vaultSlice';
import {
  fetchMyVault,
  deleteMyVaultPassword,
} from '../features/myVault/myVaultSlice';
import { fetchSecuritySummary } from '../features/dashboard/dashboardSlice';
import { verifyMasterPassword } from '../utils/verifyMasterPassword';
import {
  decryptPrivateKey,
  unwrapItemKey,
  decryptTextWithAesKey,
  decryptFieldsWithAesKey,
  decryptText,
  decryptFields,
  MASTER_VERIFIER_STORAGE_KEY,
  isEncryptedFormat,
} from '../utils/crypto';
import { persistEncryptedSession } from '../utils/secureSession';
import { syncMissingVaultKeys } from '../utils/keyWrapping';
import { secureCopyText } from '../utils/clipboard';
import { hapticSuccess, hapticMedium, hapticLight } from '../utils/haptics';
import api from '../services/api';

export default function MobileRoot() {
  const dispatch = useDispatch();

  const {
    user,
    token,
    isAuthenticated,
    isMasterVerified,
    sessionMasterPassword,
    sessionRsaPrivateKey,
  } = useSelector((state) => state.auth);

  const {
    passwords = [],
    vaults = [],
    selectedVault,
    folders = [],
  } = useSelector((state) => state.vault);

  const {
    vault: myVaultObj,
    passwords: myVaultPasswords = [],
    folders: myVaultFolders = [],
  } = useSelector((state) => state.myVault);

  const { securitySummary } = useSelector((state) => state.dashboard);

  // Tab State
  const [activeTab, setActiveTab] = useState('home');

  // Vault Selection: 'PERSONAL' or 'COMPANY'
  const [activeVaultType, setActiveVaultType] = useState('PERSONAL');
  const [selectedVaultId, setSelectedVaultId] = useState('');

  // Sheet States
  const [selectedItem, setSelectedItem] = useState(null);
  const [decryptedPassword, setDecryptedPassword] = useState('');
  const [decryptedNote, setDecryptedNote] = useState('');
  const [decryptedFields, setDecryptedFields] = useState({});
  const [toast, setToast] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  // Sensitive items verification state (5-min TTL grace period)
  const [isVerifyMasterOpen, setIsVerifyMasterOpen] = useState(false);
  const [verifyingItem, setVerifyingItem] = useState(null);
  const [pendingSensitiveAction, setPendingSensitiveAction] = useState(null);
  const [verifiedAtMap, setVerifiedAtMap] = useState({}); // itemId -> timestamp

  // Vault objects memoization
  const personalVault = useMemo(() => {
    return {
      id: myVaultObj?.id || 'PERSONAL_VAULT',
      name: 'Personal Vault',
      type: 'PERSONAL',
      slug: 'my-vault',
    };
  }, [myVaultObj]);

  const companyVault = useMemo(() => {
    if (selectedVaultId) {
      const found = vaults.find((v) => v.id === selectedVaultId);
      if (found) return found;
    }
    return selectedVault || vaults.find((v) => v.type === 'COMPANY') || vaults[0] || null;
  }, [selectedVaultId, selectedVault, vaults]);

  const currentVault = activeVaultType === 'PERSONAL' ? personalVault : companyVault;
  const currentPasswords = activeVaultType === 'PERSONAL' ? myVaultPasswords : passwords;
  const currentFolders = activeVaultType === 'PERSONAL' ? myVaultFolders : folders;

  // Item Editor State (Create & Edit)
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState('create');
  const [editingItem, setEditingItem] = useState(null);

  // Folders & Trash Sheets
  const [isFolderManagerOpen, setIsFolderManagerOpen] = useState(false);
  const [isTrashOpen, setIsTrashOpen] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState('ALL');

  // Folder Sharing & Members Sheets
  const [isShareFolderOpen, setIsShareFolderOpen] = useState(false);
  const [sharingFolder, setSharingFolder] = useState(null);
  const [isFolderMembersOpen, setIsFolderMembersOpen] = useState(false);
  const [viewingMembersFolder, setViewingMembersFolder] = useState(null);

  // Sharing & Notifications Sheets
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [sharingItem, setSharingItem] = useState(null);
  const [isSharedWithMeOpen, setIsSharedWithMeOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferItem, setTransferItem] = useState(null);

  // Security & Enterprise Sheets
  const [isTwoFactorOpen, setIsTwoFactorOpen] = useState(false);
  const [isSessionsOpen, setIsSessionsOpen] = useState(false);
  const [isActivityLogsOpen, setIsActivityLogsOpen] = useState(false);
  const [isTeamOpen, setIsTeamOpen] = useState(false);
  const [isApprovalsOpen, setIsApprovalsOpen] = useState(false);
  const [isDepartmentsOpen, setIsDepartmentsOpen] = useState(false);
  const [isPoliciesOpen, setIsPoliciesOpen] = useState(false);
  const [isImportExportOpen, setIsImportExportOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  }, []);

  const fetchUnreadNotifications = useCallback(async () => {
    try {
      let raw = null;
      try {
        const resActivity = await api.get('/notifications/recent-activity');
        raw = resActivity?.data;
      } catch {
        const resNotif = await api.get('/notifications');
        raw = resNotif?.data;
      }
      const count =
        typeof raw?.unreadCount === 'number'
          ? raw.unreadCount
          : Array.isArray(raw?.items)
          ? raw.items.filter((i) => i && !i.isRead).length
          : Array.isArray(raw?.notifications)
          ? raw.notifications.filter((n) => n && !n.isRead).length
          : 0;
      setUnreadCount(count);
    } catch {
      // ignore
    }
  }, []);

  // Fetch initial vaults, personal vault, summary, & notifications once master verified
  useEffect(() => {
    if (isAuthenticated && isMasterVerified && token) {
      dispatch(fetchMyVault());
      dispatch(fetchVaults());
      dispatch(fetchSecuritySummary());
      fetchUnreadNotifications();
      window.addEventListener('vaultix:notifications-updated', fetchUnreadNotifications);
      return () => window.removeEventListener('vaultix:notifications-updated', fetchUnreadNotifications);
    }
  }, [isAuthenticated, isMasterVerified, token, dispatch, fetchUnreadNotifications]);

  // Select default company vault and fetch its items & folders
  useEffect(() => {
    if (vaults?.length > 0 && isMasterVerified) {
      const targetVault = selectedVault || vaults.find((v) => v.type === 'COMPANY') || vaults[0];
      if (targetVault?.id) {
        if (!selectedVault || selectedVault.id !== targetVault.id) {
          if (targetVault.slug) {
            dispatch(fetchVaultBySlug(targetVault.slug));
          }
        }
        dispatch(fetchPasswordsByVault(targetVault.id));
        dispatch(fetchFoldersByVault(targetVault.id));
      }
    }
  }, [vaults, isMasterVerified, dispatch]);

  // Background catch-up sync for missing team folder item keys on company vaults
  useEffect(() => {
    if (
      !isAuthenticated ||
      !isMasterVerified ||
      !companyVault?.id ||
      companyVault.type === 'PERSONAL'
    ) return;

    let cancelled = false;
    syncMissingVaultKeys({
      vaultId: companyVault.id,
      authState: { user, token, sessionMasterPassword, sessionRsaPrivateKey },
      dispatch,
    }).then(({ syncedCount }) => {
      if (!cancelled && syncedCount > 0) {
        dispatch(fetchPasswordsByVault(companyVault.id));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isMasterVerified, companyVault?.id, companyVault?.type, passwords.length, user, token, sessionMasterPassword, sessionRsaPrivateKey, dispatch]);

  // Handle switching vaults (Personal vs Company Vaults)
  const handleSelectVault = (vaultOrType) => {
    if (!vaultOrType) return;
    setSelectedFolderId('ALL');
    if (vaultOrType === 'PERSONAL' || vaultOrType?.type === 'PERSONAL' || vaultOrType?.id === 'PERSONAL_VAULT') {
      setActiveVaultType('PERSONAL');
      dispatch(fetchMyVault());
      showToast('Switched to Personal Vault');
      return;
    }

    setActiveVaultType('COMPANY');
    const target = typeof vaultOrType === 'object' ? vaultOrType : vaults.find((v) => v.id === vaultOrType);
    if (target?.id) {
      setSelectedVaultId(target.id);
      if (target.slug) {
        dispatch(fetchVaultBySlug(target.slug));
      }
      dispatch(fetchPasswordsByVault(target.id));
      dispatch(fetchFoldersByVault(target.id));
      showToast(`Switched to ${target.name}`);
    }
  };

  // Master password unlock handler
  const handleMasterUnlock = async (candidatePassword) => {
    try {
      let samples = [];
      if (!sessionStorage.getItem(MASTER_VERIFIER_STORAGE_KEY)) {
        try {
          const ownedRes = await api.get('/passwords/owned', {
            headers: { Authorization: `Bearer ${token}` },
          });
          const owned = ownedRes.data || [];
          samples = owned
            .filter((pw) => isEncryptedFormat(pw.encryptedPassword))
            .map((pw) => pw.encryptedPassword);
        } catch {
          samples = [];
        }
      }

      const verified = await verifyMasterPassword(
        candidatePassword,
        user?.encryptionSalt,
        { samples }
      );

      if (!verified) return false;

      dispatch(setMasterVerified(true));
      dispatch(setSessionMasterPassword(candidatePassword));

      try {
        const kpRes = await api.get('/keypair', {
          headers: { Authorization: `Bearer ${token}` },
        });
        let privKey = null;
        let pubKey = null;
        if (kpRes.data?.encryptedPrivateKey) {
          privKey = await decryptPrivateKey(
            kpRes.data.encryptedPrivateKey,
            candidatePassword,
            kpRes.data.salt
          );
          dispatch({ type: 'auth/setSessionRsaPrivateKey', payload: privKey });
          if (kpRes.data.publicKey) {
            pubKey = kpRes.data.publicKey;
            dispatch(setSessionRsaPublicKey(pubKey));
          }
        }
        await persistEncryptedSession(candidatePassword, privKey, pubKey);
      } catch (err) {
        console.warn('Keypair decryption warning:', err);
      }

      showToast('Vault Unlocked');
      return true;
    } catch {
      return false;
    }
  };

  const handleLogout = () => {
    dispatch(setMasterVerified(false));
    dispatch(logoutUser());
  };

  const handleLockVault = () => {
    dispatch(setMasterVerified(false));
    dispatch({ type: 'auth/clearSessionKeys' });
    showToast('Vault Locked');
  };

  // Decrypt password, notes, and typed fields on item select
  const handleOpenItem = async (item) => {
    setSelectedItem(item);
    setDecryptedPassword('');
    setDecryptedNote('');
    setDecryptedFields({});

    if (!item) return;

    if (item.canViewSecrets === false) {
      return;
    }

    try {
      let pwd = '';
      let nt = '';
      let flds = {};

      if (item.myWrappedKey && sessionRsaPrivateKey) {
        const aesKeyJwk = await unwrapItemKey(item.myWrappedKey, sessionRsaPrivateKey);
        if (item.encryptedPassword) {
          pwd = await decryptTextWithAesKey(item.encryptedPassword, aesKeyJwk);
        }
        if (item.encryptedNote) {
          nt = await decryptTextWithAesKey(item.encryptedNote, aesKeyJwk);
        }
        if (item.encryptedFields) {
          flds = await decryptFieldsWithAesKey(item.encryptedFields, aesKeyJwk);
        }
      } else if (sessionMasterPassword) {
        if (item.encryptedPassword) {
          pwd = await decryptText(item.encryptedPassword, sessionMasterPassword, user?.encryptionSalt);
        }
        if (item.encryptedNote) {
          nt = await decryptText(item.encryptedNote, sessionMasterPassword, user?.encryptionSalt);
        }
        if (item.encryptedFields) {
          flds = await decryptFields(item.encryptedFields, sessionMasterPassword, user?.encryptionSalt);
        }
      }

      setDecryptedPassword(pwd || item.password || '');
      setDecryptedNote(nt || item.note || item.notes || '');
      setDecryptedFields(flds || item.fields || {});
    } catch (err) {
      console.warn('handleOpenItem decryption error:', err);
      setDecryptedPassword(item.password || '');
      setDecryptedNote(item.note || item.notes || '');
      setDecryptedFields(item.fields || {});
    }
  };

  // Sensitive Item Verification (5-minute TTL grace period)
  const isItemRecentlyVerified = useCallback((item) => {
    if (!item?.id) return false;
    const ts = verifiedAtMap[item.id];
    if (!ts) return false;
    return Date.now() - ts < 5 * 60 * 1000;
  }, [verifiedAtMap]);

  const handleRequireSensitiveVerify = useCallback((item, callback) => {
    if (!item?.isSensitive || isItemRecentlyVerified(item)) {
      callback?.();
      return;
    }
    setVerifyingItem(item);
    setPendingSensitiveAction(() => callback);
    setIsVerifyMasterOpen(true);
  }, [isItemRecentlyVerified]);

  const handleSensitiveVerifySuccess = useCallback((verifiedPassword) => {
    if (verifyingItem?.id) {
      setVerifiedAtMap((prev) => ({ ...prev, [verifyingItem.id]: Date.now() }));
    }
    setIsVerifyMasterOpen(false);
    const cb = pendingSensitiveAction;
    setPendingSensitiveAction(null);
    setVerifyingItem(null);
    showToast('Master Password Verified');
    if (cb) {
      cb();
    }
  }, [verifyingItem, pendingSensitiveAction, showToast]);

  // Quick copy from item list
  const handleQuickCopy = async (item) => {
    if (!item) return;

    if (item.canViewSecrets === false) {
      if (item.login) {
        secureCopyText(item.login, 'Username');
        showToast('Username Copied (Password Hidden by Policy)');
      } else {
        showToast('Secrets hidden under Autofill-Only policy');
      }
      return;
    }

    const doCopy = async () => {
      if (!item?.encryptedPassword) {
        if (item?.login) {
          secureCopyText(item.login, 'Username');
          showToast('Username Copied');
        }
        return;
      }

      try {
        let pwd = '';
        if (item.myWrappedKey && sessionRsaPrivateKey) {
          const aesKeyJwk = await unwrapItemKey(item.myWrappedKey, sessionRsaPrivateKey);
          pwd = await decryptTextWithAesKey(item.encryptedPassword, aesKeyJwk);
        } else if (sessionMasterPassword) {
          pwd = await decryptText(item.encryptedPassword, sessionMasterPassword, user?.encryptionSalt);
        }

        if (pwd) {
          secureCopyText(pwd, 'Password');
          showToast(`Copied ${item.name} password`);
        }
      } catch {
        showToast('Could not decrypt password');
      }
    };

    if (item.isSensitive && !isItemRecentlyVerified(item)) {
      handleRequireSensitiveVerify(item, doCopy);
      return;
    }

    await doCopy();
  };

  // Modal Triggers
  const handleOpenCreateItem = () => {
    hapticMedium();
    setEditingItem(null);
    setEditorMode('create');
    setIsEditorOpen(true);
  };

  const handleOpenEditItem = (item, pwd, nt, flds) => {
    hapticMedium();
    const resolvedPwd = pwd !== undefined ? pwd : decryptedPassword;
    const resolvedNt = nt !== undefined ? nt : decryptedNote;
    const resolvedFlds = flds !== undefined ? flds : decryptedFields;

    setEditingItem({
      ...item,
      decryptedPassword: resolvedPwd,
      decryptedNote: resolvedNt,
      decryptedFields: resolvedFlds,
    });
    setEditorMode('edit');
    setSelectedItem(null);
    setIsEditorOpen(true);
  };

  const handleOpenShareItem = (item) => {
    hapticMedium();
    setSharingItem(item);
    setIsShareOpen(true);
  };

  const handleOpenShareFolder = (folder) => {
    hapticMedium();
    setSharingFolder(folder);
    setIsShareFolderOpen(true);
  };

  const handleOpenFolderMembers = (folder) => {
    hapticMedium();
    setViewingMembersFolder(folder);
    setIsFolderMembersOpen(true);
  };

  // If user is not yet master verified, show dedicated mobile auth / unlock screen
  if (!isAuthenticated || !isMasterVerified) {
    return (
      <MobileAuthScreen
        user={user}
        isAuthenticated={isAuthenticated}
        onLogin={async (credentials) => {
          const action = await dispatch(loginUser(credentials));
          if (loginUser.fulfilled.match(action)) {
            if (action.payload?.require2FA) {
              return { require2FA: true, twoFactorMethod: action.payload.twoFactorMethod };
            }
            return { success: true };
          }
          return { error: action.payload || 'Login failed' };
        }}
        onRegister={async (formData) => {
          const action = await dispatch(registerUser(formData));
          if (registerUser.fulfilled.match(action)) {
            return { success: true };
          }
          return { error: action.payload || 'Registration failed' };
        }}
        onUnlockMaster={handleMasterUnlock}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <MobileAppShell
      activeTab={activeTab}
      onSelectTab={(tab) => {
        setActiveTab(tab);
        setSelectedItem(null);
      }}
      toast={toast}
    >
      {/* Tab 1: Home Screen */}
      {activeTab === 'home' && (
        <MobileHomeScreen
          user={user}
          summary={securitySummary}
          passwords={currentPasswords.length > 0 ? currentPasswords : (myVaultPasswords.length > 0 ? myVaultPasswords : passwords)}
          personalCount={myVaultPasswords.length}
          companyCount={passwords.length}
          unreadCount={unreadCount}
          onOpenItem={handleOpenItem}
          onNavigateTab={setActiveTab}
          onLockVault={handleLockVault}
          onAddNewItem={handleOpenCreateItem}
          onOpenNotifications={() => setIsNotificationsOpen(true)}
          onOpenSharedWithMe={() => setIsSharedWithMeOpen(true)}
          onOpenImportExport={() => setIsImportExportOpen(true)}
          onRefresh={() => {
            dispatch(fetchMyVault());
            if (companyVault?.id) {
              dispatch(fetchPasswordsByVault(companyVault.id));
              dispatch(fetchFoldersByVault(companyVault.id));
            }
            dispatch(fetchVaults());
            dispatch(fetchSecuritySummary());
            fetchUnreadNotifications();
            showToast('Vault Synchronized');
          }}
        />
      )}

      {/* Tab 2: Vaults Screen */}
      {activeTab === 'vaults' && (
        <MobileVaultsScreen
          passwords={currentPasswords}
          folders={currentFolders}
          vaults={vaults}
          selectedVault={currentVault}
          personalCount={myVaultPasswords.length}
          companyCount={passwords.length}
          unreadCount={unreadCount}
          onSelectVault={handleSelectVault}
          onOpenItem={handleOpenItem}
          onAddNewItem={handleOpenCreateItem}
          onQuickCopy={handleQuickCopy}
          onOpenFolderManager={() => setIsFolderManagerOpen(true)}
          onOpenTrash={() => setIsTrashOpen(true)}
          onOpenNotifications={() => setIsNotificationsOpen(true)}
          onOpenSharedWithMe={() => setIsSharedWithMeOpen(true)}
          onOpenShareFolder={handleOpenShareFolder}
          onOpenFolderMembers={handleOpenFolderMembers}
          currentUser={user}
          selectedFolderId={selectedFolderId}
          onSelectFolderId={setSelectedFolderId}
        />
      )}

      {/* Tab 3: Dedicated Password Generator Screen */}
      {activeTab === 'generator' && (
        <MobileGeneratorScreen
          onCopyPassword={(pwd) => {
            secureCopyText(pwd, 'Password');
            showToast('Password Copied');
          }}
        />
      )}

      {/* Tab 4: Health Audit Screen */}
      {activeTab === 'health' && (
        <MobileHealthScreen
          summary={securitySummary}
          onFixWithGenerator={() => setActiveTab('generator')}
          onOpenVaults={() => setActiveTab('vaults')}
        />
      )}

      {/* Tab 5: Settings Screen */}
      {activeTab === 'settings' && (
        <MobileSettingsScreen
          user={user}
          onLockAndLogout={handleLogout}
          onOpenProfile={() => setIsProfileOpen(true)}
          onOpenTwoFactor={() => setIsTwoFactorOpen(true)}
          onOpenSessions={() => setIsSessionsOpen(true)}
          onOpenActivityLogs={() => setIsActivityLogsOpen(true)}
          onOpenTeam={() => setIsTeamOpen(true)}
          onOpenApprovals={() => setIsApprovalsOpen(true)}
          onOpenDepartments={() => setIsDepartmentsOpen(true)}
          onOpenPolicies={() => setIsPoliciesOpen(true)}
          onOpenImportExport={() => setIsImportExportOpen(true)}
        />
      )}

      {/* Detail Sheet */}
      {selectedItem && (
        <MobileItemDetailSheet
          item={
            (activeVaultType === 'PERSONAL'
              ? myVaultPasswords.find((p) => p.id === selectedItem.id)
              : passwords.find((p) => p.id === selectedItem.id)) || selectedItem
          }
          decryptedPassword={decryptedPassword}
          decryptedNote={decryptedNote}
          decryptedFields={decryptedFields}
          isItemRecentlyVerified={isItemRecentlyVerified}
          onRequireVerify={handleRequireSensitiveVerify}
          canRevealAndCopy={(() => {
            const isPersonal = currentVault?.type === 'PERSONAL' || selectedItem?.vaultId === myVaultObj?.id;
            const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
            if (isPersonal || isAdmin) return true;
            const folder = currentFolders?.find((f) => f.id === selectedItem?.folderId);
            const direct = folder?.permissions?.find((p) => p.userId === user?.id || p.user?.id === user?.id)?.accessLevel || null;
            const dept = folder?.departmentMembers?.find((dm) => dm.user?.id === user?.id || dm.userId === user?.id)?.accessLevel || null;
            if (direct === 'FORBIDDEN' || (dept === 'FORBIDDEN' && !direct)) return false;
            const RANK = { AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 };
            const access = !direct && !dept ? (selectedItem?.accessLevel || null) : !direct ? dept : !dept ? direct : (RANK[direct] ?? -1) >= (RANK[dept] ?? -1) ? direct : dept;
            return access !== 'AUTOFILL_ONLY';
          })()}
          onClose={() => setSelectedItem(null)}
          onCopyText={(text, label) => {
            secureCopyText(text, label);
            showToast(`${label} Copied`);
          }}
          onEdit={(() => {
            const isPersonal = currentVault?.type === 'PERSONAL' || selectedItem?.vaultId === myVaultObj?.id;
            const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
            if (isPersonal || isAdmin) return (item, pwd, nt, flds) => handleOpenEditItem(item, pwd, nt, flds);
            const folder = currentFolders?.find((f) => f.id === selectedItem?.folderId);
            const direct = folder?.permissions?.find((p) => p.userId === user?.id || p.user?.id === user?.id)?.accessLevel || null;
            const dept = folder?.departmentMembers?.find((dm) => dm.user?.id === user?.id || dm.userId === user?.id)?.accessLevel || null;
            if (direct === 'FORBIDDEN' || (dept === 'FORBIDDEN' && !direct)) return null;
            const RANK = { AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 };
            const access = !direct && !dept ? (selectedItem?.accessLevel || null) : !direct ? dept : !dept ? direct : (RANK[direct] ?? -1) >= (RANK[dept] ?? -1) ? direct : dept;
            return ['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE'].includes(access)
              ? (item, pwd, nt, flds) => handleOpenEditItem(item, pwd, nt, flds)
              : null;
          })()}
          onShare={(() => {
            const isPersonal = currentVault?.type === 'PERSONAL' || selectedItem?.vaultId === myVaultObj?.id;
            const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
            if (isPersonal || isAdmin) return (item) => handleOpenShareItem(item);
            const folder = currentFolders?.find((f) => f.id === selectedItem?.folderId);
            const direct = folder?.permissions?.find((p) => p.userId === user?.id || p.user?.id === user?.id)?.accessLevel || null;
            const dept = folder?.departmentMembers?.find((dm) => dm.user?.id === user?.id || dm.userId === user?.id)?.accessLevel || null;
            if (direct === 'FORBIDDEN' || (dept === 'FORBIDDEN' && !direct)) return null;
            const RANK = { AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 };
            const access = !direct && !dept ? (selectedItem?.accessLevel || null) : !direct ? dept : !dept ? direct : (RANK[direct] ?? -1) >= (RANK[dept] ?? -1) ? direct : dept;
            return ['ADMINISTRATOR', 'FULL_ACCESS'].includes(access)
              ? (item) => handleOpenShareItem(item)
              : null;
          })()}
          onTransferToCompany={
            (currentVault?.type === 'PERSONAL' || selectedItem?.vaultId === myVaultObj?.id)
              ? (item) => {
                  setTransferItem(item);
                  setTransferModalOpen(true);
                }
              : null
          }
          onDelete={(() => {
            const isPersonal = currentVault?.type === 'PERSONAL' || selectedItem?.vaultId === myVaultObj?.id;
            const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
            const folder = currentFolders?.find((f) => f.id === selectedItem?.folderId);
            const direct = folder?.permissions?.find((p) => p.userId === user?.id || p.user?.id === user?.id)?.accessLevel || null;
            const dept = folder?.departmentMembers?.find((dm) => dm.user?.id === user?.id || dm.userId === user?.id)?.accessLevel || null;
            const isForbidden = !isPersonal && !isAdmin && (direct === 'FORBIDDEN' || (dept === 'FORBIDDEN' && !direct));
            const RANK = { AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 };
            const access = !direct && !dept ? (selectedItem?.accessLevel || null) : !direct ? dept : !dept ? direct : (RANK[direct] ?? -1) >= (RANK[dept] ?? -1) ? direct : dept;
            const canDelete = isPersonal || isAdmin || (!isForbidden && ['ADMINISTRATOR', 'FULL_ACCESS'].includes(access));
            if (!canDelete) return null;
            return async (item) => {
              if (window.confirm(`Move "${item.name}" to Trash?`)) {
                if (currentVault?.type === 'PERSONAL' || item.vaultId === myVaultObj?.id) {
                  await dispatch(deleteMyVaultPassword(item.id));
                  dispatch(fetchMyVault());
                } else {
                  await dispatch(deletePassword(item.id));
                  if (currentVault?.id) {
                    dispatch(fetchPasswordsByVault(currentVault.id));
                  }
                }
                setSelectedItem(null);
                showToast(`Moved "${item.name}" to Trash`);
              }
            };
          })()}
        />
      )}

      {/* Item Editor Sheet (Create / Edit all 4 item types) */}
      <MobileItemEditorSheet
        isOpen={isEditorOpen}
        mode={editorMode}
        item={editingItem}
        targetVault={currentVault}
        folders={currentFolders}
        initialDecryptedPassword={editingItem?.decryptedPassword || ''}
        initialDecryptedNote={editingItem?.decryptedNote || ''}
        initialDecryptedFields={editingItem?.decryptedFields || {}}
        onClose={() => {
          setIsEditorOpen(false);
          setEditingItem(null);
        }}
        onSaved={() => {
          setIsEditorOpen(false);
          setEditingItem(null);
          showToast(editorMode === 'create' ? 'Item Created' : 'Item Updated');
          if (currentVault?.type === 'PERSONAL') {
            dispatch(fetchMyVault());
          } else if (currentVault?.id) {
            dispatch(fetchPasswordsByVault(currentVault.id));
          }
        }}
      />

      {/* Folder Manager Sheet */}
      <MobileFolderManagerSheet
        isOpen={isFolderManagerOpen}
        isPersonalVault={currentVault?.type === 'PERSONAL'}
        selectedVault={currentVault}
        folders={currentFolders}
        passwords={currentPasswords}
        onClose={() => setIsFolderManagerOpen(false)}
        onOpenShare={handleOpenShareFolder}
        onOpenMembers={handleOpenFolderMembers}
        onSelectFolder={(folderId) => {
          setSelectedFolderId(folderId);
          setActiveTab('vaults');
        }}
        onRefresh={() => {
          if (currentVault?.type === 'PERSONAL') {
            dispatch(fetchMyVault());
          } else if (currentVault?.id) {
            dispatch(fetchFoldersByVault(currentVault.id));
          }
        }}
      />

      {/* Share Folder Sheet */}
      <MobileShareFolderSheet
        isOpen={isShareFolderOpen}
        folder={sharingFolder}
        vaultId={currentVault?.id}
        onClose={() => {
          setIsShareFolderOpen(false);
          setSharingFolder(null);
        }}
        onSuccess={(msg) => {
          showToast(msg || 'Folder shared successfully');
          if (currentVault?.id) {
            dispatch(fetchFoldersByVault(currentVault.id));
          }
        }}
      />

      {/* Folder Members Sheet */}
      <MobileFolderMembersSheet
        isOpen={isFolderMembersOpen}
        folder={viewingMembersFolder}
        onClose={() => {
          setIsFolderMembersOpen(false);
          setViewingMembersFolder(null);
        }}
        onOpenShare={(f) => {
          setIsFolderMembersOpen(false);
          handleOpenShareFolder(f);
        }}
      />

      {/* Trash Recovery Sheet */}
      <MobileTrashSheet
        isOpen={isTrashOpen}
        isPersonalVault={currentVault?.type === 'PERSONAL'}
        selectedVault={currentVault}
        onClose={() => setIsTrashOpen(false)}
        onRefresh={() => {
          if (currentVault?.type === 'PERSONAL') {
            dispatch(fetchMyVault());
          } else if (currentVault?.id) {
            dispatch(fetchPasswordsByVault(currentVault.id));
          }
        }}
      />

      {/* Share Credential Sheet */}
      <MobileShareSheet
        isOpen={isShareOpen}
        item={sharingItem}
        isPersonalVault={activeVaultType === 'PERSONAL'}
        onClose={() => {
          setIsShareOpen(false);
          setSharingItem(null);
        }}
        onSuccess={(msg) => showToast(msg)}
        onShareMutated={() => {
          if (activeVaultType === 'PERSONAL') {
            dispatch(fetchMyVault());
          } else if (companyVault?.id) {
            dispatch(fetchPasswordsByVault(companyVault.id));
          }
        }}
      />

      {/* Shared With Me Sheet */}
      <MobileSharedWithMeSheet
        isOpen={isSharedWithMeOpen}
        onClose={() => setIsSharedWithMeOpen(false)}
      />

      {/* Notifications Sheet */}
      <MobileNotificationsSheet
        isOpen={isNotificationsOpen}
        onClose={() => {
          setIsNotificationsOpen(false);
          fetchUnreadNotifications();
        }}
      />

      {/* Two-Factor Authentication Sheet */}
      <MobileTwoFactorSheet
        isOpen={isTwoFactorOpen}
        onClose={() => setIsTwoFactorOpen(false)}
      />

      {/* Active Sessions Sheet */}
      <MobileSessionsSheet
        isOpen={isSessionsOpen}
        onClose={() => setIsSessionsOpen(false)}
      />

      {/* Audit Activity Log Sheet */}
      <MobileActivityLogSheet
        isOpen={isActivityLogsOpen}
        onClose={() => setIsActivityLogsOpen(false)}
      />

      {/* Team Management Sheet */}
      <MobileTeamSheet
        isOpen={isTeamOpen}
        onClose={() => setIsTeamOpen(false)}
      />

      {/* Admin Approvals Sheet */}
      <MobileApprovalsSheet
        isOpen={isApprovalsOpen}
        onClose={() => setIsApprovalsOpen(false)}
      />

      {/* Departments Sheet */}
      <MobileDepartmentsSheet
        isOpen={isDepartmentsOpen}
        onClose={() => setIsDepartmentsOpen(false)}
      />

      {/* Organization Security Policies Sheet */}
      <MobilePoliciesSheet
        isOpen={isPoliciesOpen}
        onClose={() => setIsPoliciesOpen(false)}
      />

      {/* Vault Import & Export Sheet */}
      <MobileImportExportSheet
        isOpen={isImportExportOpen}
        onClose={() => setIsImportExportOpen(false)}
      />

      {/* Profile & Credentials Security Sheet */}
      <MobileProfileSheet
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
      />

      {/* Sensitive Items Master Password Re-prompt Sheet */}
      <MobileVerifyMasterPasswordSheet
        isOpen={isVerifyMasterOpen}
        item={verifyingItem}
        onClose={() => {
          setIsVerifyMasterOpen(false);
          setVerifyingItem(null);
          setPendingSensitiveAction(null);
        }}
        onVerified={handleSensitiveVerifySuccess}
      />

      {/* Transfer Personal Item to Company Vault Modal */}
      <TransferToCompanyModal
        open={transferModalOpen}
        item={transferItem}
        onClose={() => {
          setTransferModalOpen(false);
          setTransferItem(null);
        }}
        onTransferred={(transferredItem) => {
          setTransferModalOpen(false);
          setTransferItem(null);
          setSelectedItem(null);
          dispatch(fetchMyVault());
          dispatch(fetchVaults());
          showToast(`Transferred "${transferredItem?.name || 'Item'}" to Company Vault`);
        }}
      />
    </MobileAppShell>
  );
}
