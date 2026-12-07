import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  Share2,
  X,
  Link2,
  Copy,
  Check,
  Flame,
  ShieldCheck,
  UserCheck,
  Users,
  Trash2,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import api from '../../services/api';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import {
  generateItemAesKey,
  encryptValueWithAesKey,
  decryptTextWithAesKey,
  unwrapItemKey,
  decryptText,
  decryptFields,
  decryptFieldsWithAesKey,
  toPlainJwk,
} from '../../utils/crypto';
import {
  getMasterPassword,
  getSessionMasterPassword,
  getRsaPrivateKey,
} from '../../utils/secureSession';
import { secureCopyText } from '../../utils/clipboard';
import { showToast } from '../../utils/toast';
import {
  getShareAccessMeta,
  getShareAccessOptions,
  isPersonalVaultItem,
} from '../../utils/shareAccessLevels';

function SharePasswordModal({
  open,
  password,
  isPersonalVault,
  loading,
  error,
  canManageAccess,
  onClose,
  onSubmit,
  onManageShares,
  onShareMutated,
}) {
  const authState = useSelector((state) => state.auth);
  const currentUser = authState.user;
  const isPersonal = isPersonalVault ?? isPersonalVaultItem(password);
  const accessOptions = getShareAccessOptions(isPersonal);
  const [activeTab, setActiveTab] = useState('user'); // 'user' | 'link'

  // User share state
  const [users, setUsers] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [accessLevel, setAccessLevel] = useState('READ_ONLY');
  const [fetchingUsers, setFetchingUsers] = useState(false);
  const [localError, setLocalError] = useState('');

  // Active shares state (Unified Manage Access)
  const [activeShares, setActiveShares] = useState([]);
  const [loadingShares, setLoadingShares] = useState(false);
  const [revokingShareId, setRevokingShareId] = useState(null);
  const [updatingShareId, setUpdatingShareId] = useState(null);

  const canManage =
    canManageAccess ??
    Boolean(
      currentUser?.role === 'SUPER_ADMIN' ||
        password?.createdById === currentUser?.id ||
        password?.vault?.ownerId === currentUser?.id ||
        ['ADMINISTRATOR', 'FULL_ACCESS'].includes(password?.effectiveAccess) ||
        !password?.vaultId
    );

  // Secure Link state
  const [linkExpiration, setLinkExpiration] = useState('24h'); // '1h', '24h', '7d'
  const [linkMaxViews, setLinkMaxViews] = useState('1'); // '1', '5', '100'
  const [generatingLink, setGeneratingLink] = useState(false);
  const [generatedLink, setGeneratedLink] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);

  const fetchActiveShares = async () => {
    if (!password?.id) return;
    try {
      setLoadingShares(true);
      let res;
      try {
        res = await api.get(`/password-shares/${password.id}/shares`);
      } catch {
        res = await api.get(`/my-vault/passwords/${password.id}/shares`);
      }
      setActiveShares(res.data || []);
    } catch (err) {
      console.error('Failed to fetch active shares:', err);
    } finally {
      setLoadingShares(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setGeneratedLink('');
      setLinkCopied(false);
      setLocalError('');
      setSelectedUserId('');
      setAccessLevel('READ_ONLY');
      setActiveShares([]);
      return;
    }

    const fetchUsers = async () => {
      try {
        setFetchingUsers(true);
        setLocalError('');
        const response = await api.get('/users/shareable');
        setUsers(response.data || []);
      } catch (err) {
        setLocalError(err.response?.data?.message || 'Failed to fetch users');
      } finally {
        setFetchingUsers(false);
      }
    };

    fetchUsers();
    fetchActiveShares();
  }, [open, password?.id]);

  const handleClose = () => {
    setSelectedUserId('');
    setAccessLevel('READ_ONLY');
    setLocalError('');
    setGeneratedLink('');
    setLinkCopied(false);
    onClose();
  };

  const handleSubmit = async () => {
    if (!selectedUserId) {
      setLocalError('Please select a user to share with');
      return;
    }
    setLocalError('');
    if (onSubmit) {
      const success = await onSubmit(selectedUserId, accessLevel);
      if (success !== false) {
        setSelectedUserId('');
        setAccessLevel('READ_ONLY');
        await fetchActiveShares();
        if (onShareMutated) onShareMutated();
      }
    }
  };

  const handleUpdateShareAccess = async (share, nextAccessLevel) => {
    if (!share?.id || !nextAccessLevel || share.accessLevel === nextAccessLevel) return;
    try {
      setUpdatingShareId(share.id);
      const res = await api.patch(`/password-shares/${share.id}`, {
        accessLevel: nextAccessLevel,
      });
      setActiveShares((prev) =>
        prev.map((item) =>
          item.id === share.id
            ? { ...item, ...(res.data || {}), accessLevel: nextAccessLevel }
            : item
        )
      );
      const meta = getShareAccessMeta(nextAccessLevel, { isPersonal });
      const userName = share.sharedWith?.fullName || share.sharedWith?.email || 'user';
      showToast(`Updated ${userName}'s access to ${meta.shortLabel}`, 'success');
      if (onShareMutated) onShareMutated();
    } catch (err) {
      console.error('Failed to update share access:', err);
      showToast(err.response?.data?.message || 'Failed to update access level', 'error');
    } finally {
      setUpdatingShareId(null);
    }
  };

  const handleRevokeShare = async (shareId, userName) => {
    try {
      setRevokingShareId(shareId);
      await api.delete(`/password-shares/${shareId}`);
      setActiveShares((prev) => prev.filter((item) => item.id !== shareId));
      showToast(`Access revoked for ${userName || 'user'}`, 'success');
      if (onShareMutated) onShareMutated();
    } catch (err) {
      console.error('Failed to remove share:', err);
      showToast(err.response?.data?.message || 'Failed to revoke share access', 'error');
    } finally {
      setRevokingShareId(null);
    }
  };

  const decryptItemForLink = async () => {
    const masterPassword =
      getMasterPassword() ||
      getSessionMasterPassword() ||
      authState.sessionMasterPassword;
    const rawKey = getRsaPrivateKey() || authState.sessionRsaPrivateKey;
    let rsaPrivateKey = null;
    if (rawKey) {
      try {
        rsaPrivateKey = toPlainJwk(rawKey);
      } catch {
        rsaPrivateKey = null;
      }
    }
    const salt = authState.user?.encryptionSalt;

    let decPassword = '';
    let decNote = '';
    let decFields = null;

    if (password.myWrappedKey && rsaPrivateKey) {
      try {
        const aesKeyJwk = await unwrapItemKey(password.myWrappedKey, rsaPrivateKey);
        if (password.encryptedPassword) {
          decPassword = await decryptTextWithAesKey(password.encryptedPassword, aesKeyJwk);
        }
        if (password.encryptedNote) {
          decNote = await decryptTextWithAesKey(password.encryptedNote, aesKeyJwk);
        }
        if (password.encryptedFields) {
          decFields = await decryptFieldsWithAesKey(password.encryptedFields, aesKeyJwk);
        }
      } catch (err) {
        console.warn('unwrapItemKey failed during link creation, trying master password:', err);
      }
    }

    if (!decPassword && masterPassword && password.encryptedPassword) {
      decPassword = await decryptText(password.encryptedPassword, masterPassword, salt);
    }
    if (!decNote && masterPassword && password.encryptedNote) {
      decNote = await decryptText(password.encryptedNote, masterPassword, salt);
    }
    if (!decFields && masterPassword && password.encryptedFields) {
      decFields = await decryptFields(password.encryptedFields, masterPassword, salt);
    }

    return {
      name: password.name,
      login: password.login || '',
      password: decPassword || '',
      note: decNote || '',
      url: password.url || '',
      type: password.type || 'LOGIN',
      fields: decFields,
    };
  };

  const handleGenerateLink = async () => {
    try {
      setGeneratingLink(true);
      setLocalError('');

      const plainItem = await decryptItemForLink();
      const { aesKeyJwk } = await generateItemAesKey();
      const encryptedPayload = await encryptValueWithAesKey(JSON.stringify(plainItem), aesKeyJwk);

      let expHours = 24;
      if (linkExpiration === '1h') expHours = 1;
      if (linkExpiration === '7d') expHours = 24 * 7;
      const expiresAt = new Date(Date.now() + expHours * 60 * 60 * 1000).toISOString();

      const res = await api.post('/secure-links', {
        encryptedPayload,
        expiresAt,
        maxViews: Number(linkMaxViews) || 1,
        passwordId: password.id,
      });

      const fullUrl = `${window.location.origin}/send/${res.data.id}#${encodeURIComponent(JSON.stringify(aesKeyJwk))}`;
      setGeneratedLink(fullUrl);
    } catch (err) {
      console.error('Failed to generate secure link:', err);
      setLocalError(err.response?.data?.message || err.message || 'Failed to generate secure link');
    } finally {
      setGeneratingLink(false);
    }
  };

  const handleCopyLink = () => {
    if (!generatedLink) return;
    secureCopyText(generatedLink, 'Secure link copied to clipboard');
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

  if (!open) return null;

  // Filter out users who already have direct access so they cannot be double-added
  const activeSharedUserIds = new Set(activeShares.map((s) => s.sharedWithId || s.sharedWith?.id));
  const availableUsers = users.filter((u) => !activeSharedUserIds.has(u.id));

  return (
    <ModalPortal open={open} onClose={handleClose}>
      <ModalBackdrop onClose={handleClose} disableBackdropClick={true}>
        <div
          className="w-full max-w-lg bg-white dark:bg-slate-800 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 p-5 sm:p-6 my-auto"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between mb-4">
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Share2 size={20} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="truncate">Share & Manage Access</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Zero-knowledge end-to-end encrypted item sharing
              </p>
            </div>

            <button
              onClick={handleClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-700 transition"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>

          {/* Tab Selector */}
          <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-700/60 rounded-xl mb-4 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setActiveTab('user');
                setLocalError('');
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                activeTab === 'user'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <UserCheck size={14} />
              <span>Team Members</span>
              {activeShares.length > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {activeShares.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('link');
                setLocalError('');
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                activeTab === 'link'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Link2 size={14} />
              <span>One-Time Link (Send)</span>
            </button>
          </div>

          {/* Item Preview Card */}
          <div className="rounded-2xl bg-slate-50 dark:bg-slate-750/70 p-3.5 mb-4 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Target Item</p>
              <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm mt-0.5 truncate">
                {password?.name}
              </p>
              {password?.login && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {password.login}
                </p>
              )}
            </div>
            <div className="text-right shrink-0">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800/60">
                <Users size={12} />
                <span>{activeShares.length} Direct {activeShares.length === 1 ? 'Share' : 'Shares'}</span>
              </span>
            </div>
          </div>

          {(localError || error) && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 dark:bg-red-900/20 dark:border-red-800 flex items-center gap-2">
              <AlertCircle size={16} className="text-red-600 dark:text-red-400 shrink-0" />
              <p className="text-xs text-red-600 dark:text-red-400">{localError || error}</p>
            </div>
          )}

          {/* TAB 1: User Direct Sharing & Access Management */}
          {activeTab === 'user' && (
            <div className="space-y-5">
              {/* Add user form */}
              <div>
                <label className="text-xs font-semibold text-slate-700 mb-1.5 block dark:text-slate-300">
                  Share with a team member
                </label>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <select
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="flex-1 border border-slate-300 bg-white text-slate-800 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 focus:border-indigo-500 transition min-w-0"
                  >
                    <option value="">
                      {fetchingUsers ? 'Loading team members...' : 'Choose a team member...'}
                    </option>

                    {availableUsers.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.fullName} {item.email ? `(${item.email})` : ''}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={accessLevel}
                      onChange={(e) => setAccessLevel(e.target.value)}
                      aria-label="Share access level"
                      className="h-10 border border-slate-300 bg-white text-slate-800 rounded-xl px-3 text-xs font-semibold outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 focus:border-indigo-500 transition"
                    >
                      {accessOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={loading || fetchingUsers || !selectedUserId}
                      className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 shrink-0"
                    >
                      {loading ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          <span>Sharing...</span>
                        </>
                      ) : (
                        <>
                          <Share2 size={14} />
                          <span>Share</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <strong className="text-slate-700 dark:text-slate-300">
                    {getShareAccessMeta(accessLevel, { isPersonal }).label}:
                  </strong>{' '}
                  {getShareAccessMeta(accessLevel, { isPersonal }).description}
                </p>

                {accessLevel === 'AUTOFILL_ONLY' &&
                  !['LOGIN', 'BANK_ACCOUNT', 'CARD'].includes(password?.type) && (
                    <div className="mt-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 p-2.5">
                      <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                        <strong>Note:</strong> Secure Notes, Identities, and Documents do not have login URLs for browser autofill. Recipients with <strong>Autofill Only</strong> will not be able to view or copy secret fields in the portal. Choose <strong>Read Only</strong> if they should view this item.
                      </p>
                    </div>
                  )}

                <div className="mt-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-800/50 p-2.5">
                  <div className="flex items-start gap-2 text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck size={15} className="shrink-0 mt-0.5" />
                    <p className="text-[11px] leading-relaxed">
                      <strong>Zero-Knowledge E2EE:</strong>{' '}
                      {isPersonal
                        ? 'This item is wrapped using the recipient’s public key. Only the selected recipients can decrypt this personal item.'
                        : 'This item is wrapped using the recipient’s public key. They can only see this item; the parent folder remains private.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Direct Access List */}
              <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Who Has Direct Access
                    </h3>
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                      {activeShares.length}
                    </span>
                  </div>
                </div>

                {loadingShares ? (
                  <div className="py-6 flex flex-col items-center justify-center text-slate-400 text-xs gap-2">
                    <Loader2 size={18} className="animate-spin text-indigo-500" />
                    <span>Loading shared members...</span>
                  </div>
                ) : activeShares.length === 0 ? (
                  <div className="py-6 px-4 rounded-2xl bg-slate-50/60 dark:bg-slate-750/40 border border-dashed border-slate-200 dark:border-slate-700 text-center">
                    <UserCheck size={24} className="mx-auto text-slate-400 mb-1" />
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      No individual direct shares yet
                    </p>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                      Users with folder-level access can access according to their folder permissions.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1 scrollbar-thin">
                    {activeShares.map((share) => {
                      const targetUser = share.sharedWith;
                      const initials = (targetUser?.fullName || targetUser?.email || 'U')
                        .split(' ')
                        .map((p) => p[0])
                        .slice(0, 2)
                        .join('')
                        .toUpperCase();
                      const isRevoking = revokingShareId === share.id;
                      const isUpdating = updatingShareId === share.id;
                      const rawAccess = share.accessLevel || 'READ_ONLY';
                      const shareAccess =
                        isPersonal && ['FULL_ACCESS', 'READ_WRITE'].includes(rawAccess)
                          ? 'READ_ONLY'
                          : rawAccess;
                      const accessMeta = getShareAccessMeta(shareAccess, { isPersonal });

                      return (
                        <div
                          key={share.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-750 hover:border-slate-300 dark:hover:border-slate-600 transition"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300 flex items-center justify-center text-xs font-bold shrink-0">
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {targetUser?.fullName || 'User'}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {targetUser?.email}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {canManage ? (
                              <div className="relative flex items-center">
                                <select
                                  value={shareAccess}
                                  disabled={isUpdating || isRevoking}
                                  onChange={(e) => handleUpdateShareAccess(share, e.target.value)}
                                  aria-label={`Change access level for ${targetUser?.fullName || 'user'}`}
                                  className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border outline-none cursor-pointer transition disabled:opacity-60 ${accessMeta.badgeClass}`}
                                >
                                  {accessOptions.map((opt) => (
                                    <option
                                      key={opt.value}
                                      value={opt.value}
                                      className="bg-white text-slate-800 dark:bg-slate-800 dark:text-slate-100"
                                    >
                                      {opt.shortLabel}
                                    </option>
                                  ))}
                                </select>
                                {isUpdating && (
                                  <Loader2 size={12} className="animate-spin text-indigo-500 ml-1" />
                                )}
                              </div>
                            ) : (
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${accessMeta.badgeClass}`}>
                                {accessMeta.shortLabel}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRevokeShare(share.id, targetUser?.fullName || targetUser?.email)}
                              disabled={isRevoking || isUpdating}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40 dark:text-rose-400 transition disabled:opacity-50"
                              title="Revoke access for this user"
                              aria-label="Revoke Access"
                            >
                              {isRevoking ? (
                                <Loader2 size={15} className="animate-spin text-rose-500" />
                              ) : (
                                <Trash2 size={15} />
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!isPersonal && activeShares.length > 0 && (
                  <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
                    Folder/vault permissions still apply if they already grant a user higher access than their direct item share.
                  </p>
                )}
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end pt-2 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white text-xs font-semibold transition shadow-sm"
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: Secure Share Link ("Vaultix Send") */}
          {activeTab === 'link' && (
            <div>
              {!generatedLink ? (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-slate-700 mb-1.5 block dark:text-slate-300">
                        Expiration
                      </label>
                      <select
                        value={linkExpiration}
                        onChange={(e) => setLinkExpiration(e.target.value)}
                        className="w-full border border-slate-300 bg-white text-slate-800 rounded-xl px-3 py-2 text-xs outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
                      >
                        <option value="1h">1 Hour</option>
                        <option value="24h">24 Hours (1 Day)</option>
                        <option value="7d">7 Days</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-slate-700 mb-1.5 block dark:text-slate-300">
                        View Limit
                      </label>
                      <select
                        value={linkMaxViews}
                        onChange={(e) => setLinkMaxViews(e.target.value)}
                        className="w-full border border-slate-300 bg-white text-slate-800 rounded-xl px-3 py-2 text-xs outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
                      >
                        <option value="1">1 View (Burn on read)</option>
                        <option value="5">5 Views</option>
                        <option value="100">Unlimited (Expires with time)</option>
                      </select>
                    </div>
                  </div>

                  <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-800/50 p-3">
                    <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
                      <Flame size={16} className="shrink-0 mt-0.5" />
                      <p className="text-[11px] leading-relaxed">
                        Anyone with this link can view the credential once without logging into Vaultix. The decryption key stays exclusively in the link hash and is never stored on the server.
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleClose}
                      className="px-4 py-2 rounded-xl border border-slate-300 bg-white dark:bg-slate-800 text-slate-700 text-xs font-semibold hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateLink}
                      disabled={generatingLink}
                      className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-60 flex items-center gap-1.5 transition shadow-sm"
                    >
                      <Link2 size={14} />
                      {generatingLink ? 'Encrypting & Generating...' : 'Generate Secure Link'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 p-3 text-center">
                    <p className="text-xs font-bold text-indigo-900 dark:text-indigo-300">
                      Your Secure Share Link is Ready!
                    </p>
                    <p className="text-[11px] text-indigo-700 dark:text-indigo-400 mt-0.5">
                      {linkMaxViews === '1' ? 'Burns after 1 view' : `Valid for ${linkMaxViews} views`} &bull; Auto-destructs when expired
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                      Shareable URL
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={generatedLink}
                        className="w-full text-xs font-mono bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 select-all outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition flex items-center gap-1 shrink-0 shadow-sm"
                      >
                        {linkCopied ? <Check size={14} /> : <Copy size={14} />}
                        <span>{linkCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setGeneratedLink('')}
                      className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition"
                    >
                      &larr; Create another link
                    </button>
                    <button
                      type="button"
                      onClick={handleClose}
                      className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold hover:bg-slate-300 dark:hover:bg-slate-600 transition"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default SharePasswordModal;
