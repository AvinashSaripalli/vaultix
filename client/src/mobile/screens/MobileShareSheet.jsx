import { useState, useEffect, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  Share2,
  X,
  Search,
  Check,
  ShieldCheck,
  User,
  Users,
  RefreshCw,
  AlertTriangle,
  Trash2,
  Loader2,
} from 'lucide-react';
import api from '../../services/api';
import {
  sharePasswordToUser,
  updatePasswordSharePermission,
} from '../../features/sharedPasswords/sharedPasswordsSlice';
import { hapticMedium, hapticSuccess, hapticLight } from '../../utils/haptics';
import ItemServiceIcon from '../../components/common/ItemServiceIcon';
import {
  getShareAccessMeta,
  getShareAccessOptions,
  isPersonalVaultItem,
} from '../../utils/shareAccessLevels';

export default function MobileShareSheet({
  isOpen,
  item,
  isPersonalVault,
  onClose,
  onSuccess,
  onShareMutated,
}) {
  const dispatch = useDispatch();
  const { user: currentUser } = useSelector((state) => state.auth);
  const { sharing, shareError } = useSelector((state) => state.sharedPasswords);
  const isPersonal = isPersonalVault ?? isPersonalVaultItem(item);
  const accessOptions = getShareAccessOptions(isPersonal);

  const [users, setUsers] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [accessLevel, setAccessLevel] = useState('READ_ONLY');
  const [search, setSearch] = useState('');
  const [fetchingUsers, setFetchingUsers] = useState(false);
  const [localError, setLocalError] = useState('');

  // Active direct shares state
  const [activeShares, setActiveShares] = useState([]);
  const [loadingShares, setLoadingShares] = useState(false);
  const [revokingShareId, setRevokingShareId] = useState(null);
  const [updatingShareId, setUpdatingShareId] = useState(null);

  const canManage = Boolean(
    currentUser?.role === 'SUPER_ADMIN' ||
      item?.createdById === currentUser?.id ||
      item?.vault?.ownerId === currentUser?.id ||
      ['ADMINISTRATOR', 'FULL_ACCESS'].includes(item?.effectiveAccess) ||
      !item?.vaultId
  );

  const fetchActiveShares = async () => {
    if (!item?.id) return;
    try {
      setLoadingShares(true);
      let res;
      try {
        res = await api.get(`/password-shares/${item.id}/shares`);
      } catch {
        res = await api.get(`/my-vault/passwords/${item.id}/shares`);
      }
      setActiveShares(res.data || []);
    } catch (err) {
      console.error('Failed to fetch active shares:', err);
    } finally {
      setLoadingShares(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !item?.id) {
      setSelectedUserId('');
      setAccessLevel('READ_ONLY');
      setSearch('');
      setLocalError('');
      setActiveShares([]);
      return;
    }

    const fetchUsers = async () => {
      try {
        setFetchingUsers(true);
        setLocalError('');
        const res = await api.get('/users/shareable');
        const list = (res.data || []).filter((u) => u.id !== currentUser?.id);
        setUsers(list);
      } catch (err) {
        setLocalError(err.response?.data?.message || 'Failed to fetch team members.');
      } finally {
        setFetchingUsers(false);
      }
    };

    fetchUsers();
    fetchActiveShares();
  }, [isOpen, item?.id, currentUser?.id]);

  // Exclude users who already have direct access so they cannot be double-added
  const activeSharedUserIds = new Set(
    activeShares.map((s) => s.sharedWithId || s.sharedWith?.id).filter(Boolean)
  );

  const availableUsers = useMemo(() => {
    return users.filter((u) => !activeSharedUserIds.has(u.id));
  }, [users, activeShares]);

  const filteredUsers = useMemo(() => {
    if (!search.trim()) return availableUsers;
    const q = search.toLowerCase();
    return availableUsers.filter(
      (u) =>
        u.fullName?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q)
    );
  }, [availableUsers, search]);

  if (!isOpen || !item) return null;

  const handleShare = async () => {
    if (!selectedUserId) {
      setLocalError('Please select a team member to share with.');
      return;
    }

    setLocalError('');
    hapticMedium();

    try {
      const result = await dispatch(
        sharePasswordToUser({
          passwordId: item.id,
          userId: selectedUserId,
          accessLevel,
          password: item,
        })
      );

      if (sharePasswordToUser.fulfilled.match(result)) {
        hapticSuccess();
        const sharedUserName = users.find((u) => u.id === selectedUserId)?.fullName || 'User';
        onSuccess?.(`Shared "${item.name}" with ${sharedUserName}`);
        setSelectedUserId('');
        setAccessLevel('READ_ONLY');
        await fetchActiveShares();
        if (onShareMutated) onShareMutated();
      } else {
        setLocalError(result.payload || 'Failed to share credential.');
      }
    } catch (err) {
      setLocalError(err.message || 'Share failed');
    }
  };

  const handleUpdateShareAccess = async (share, nextAccessLevel) => {
    if (!share?.id || !nextAccessLevel || share.accessLevel === nextAccessLevel) return;
    try {
      setUpdatingShareId(share.id);
      hapticLight();
      const result = await dispatch(
        updatePasswordSharePermission({
          shareId: share.id,
          accessLevel: nextAccessLevel,
        })
      );
      if (updatePasswordSharePermission.fulfilled.match(result)) {
        hapticSuccess();
        setActiveShares((prev) =>
          prev.map((entry) =>
            entry.id === share.id
              ? { ...entry, ...(result.payload || {}), accessLevel: nextAccessLevel }
              : entry
          )
        );
        const userName = share.sharedWith?.fullName || share.sharedWith?.email || 'User';
        onSuccess?.(
          `Updated ${userName}'s access to ${getShareAccessMeta(nextAccessLevel, { isPersonal }).shortLabel}`
        );
        if (onShareMutated) onShareMutated();
      } else {
        setLocalError(result.payload || 'Failed to update access level.');
      }
    } catch (err) {
      setLocalError(err.message || 'Failed to update access level.');
    } finally {
      setUpdatingShareId(null);
    }
  };

  const handleRevokeShare = async (shareId, userName) => {
    try {
      setRevokingShareId(shareId);
      hapticMedium();
      await api.delete(`/password-shares/${shareId}`);
      setActiveShares((prev) => prev.filter((s) => s.id !== shareId));
      hapticSuccess();
      onSuccess?.(`Access revoked for ${userName || 'user'}`);
      if (onShareMutated) onShareMutated();
    } catch (err) {
      console.error('Failed to revoke share on mobile:', err);
      setLocalError(err.response?.data?.message || 'Failed to revoke access');
    } finally {
      setRevokingShareId(null);
    }
  };

  const selectedUser = users.find((u) => u.id === selectedUserId);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex flex-col justify-end select-none animate-fadeIn">
      {/* Backdrop */}
      <div className="flex-1" onClick={onClose} />

      {/* Sheet Container */}
      <div className="w-full max-h-[90%] rounded-t-[32px] bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl animate-slideUp overflow-hidden transition-colors duration-200">
        
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between bg-white dark:bg-slate-900 shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Share2 size={16} />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900 dark:text-white">Share &amp; Manage Access</h2>
              <p className="text-[10px] text-slate-400">Zero-Knowledge E2EE Key Exchange</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center active:scale-95 transition"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          
          {/* Item Preview Banner */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <ItemServiceIcon name={item.name} type={item.type} size="md" />
              <div className="min-w-0 flex-1">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">{item.name}</h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">{item.login || item.type}</p>
              </div>
            </div>
            {activeShares.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">
                <Users size={11} />
                <span>{activeShares.length} shared</span>
              </span>
            )}
          </div>

          {/* Errors */}
          {(localError || shareError) && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 flex items-center gap-2 text-rose-600 dark:text-rose-400 text-xs">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{localError || shareError}</span>
            </div>
          )}

          {/* Section 1: Invite a Member */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Share with Team Member
              </span>
              <span className="text-[10px] text-slate-400">
                {availableUsers.length} available
              </span>
            </div>

            {/* User Search Input */}
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search team member by name or email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {/* Users List */}
            {fetchingUsers ? (
              <div className="py-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                <RefreshCw size={14} className="animate-spin text-indigo-500" />
                <span>Loading team members...</span>
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">
                {availableUsers.length === 0
                  ? 'All eligible team members already have direct access.'
                  : 'No matching users found.'}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {filteredUsers.map((u) => {
                  const isSelected = selectedUserId === u.id;
                  return (
                    <div
                      key={u.id}
                      onClick={() => {
                        hapticLight();
                        setSelectedUserId(u.id);
                        setLocalError('');
                      }}
                      className={`p-2.5 rounded-xl border cursor-pointer transition flex items-center justify-between ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/40 text-indigo-900 dark:text-white'
                          : 'border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-850 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-indigo-100 dark:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 font-bold text-xs flex items-center justify-center shrink-0">
                          {u.fullName?.charAt(0)?.toUpperCase() || 'U'}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">{u.fullName}</p>
                          <p className="text-[10px] text-slate-400 truncate">{u.email}</p>
                        </div>
                      </div>

                      <div className="w-4 h-4 rounded-full border border-slate-300 dark:border-slate-700 flex items-center justify-center shrink-0">
                        {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-indigo-600" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Access Level Selector */}
            <div className="space-y-1.5 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 block">
                Access Level
              </span>
              <div className={`grid gap-1.5 ${isPersonal ? 'grid-cols-2' : 'grid-cols-3'}`}>
                {accessOptions.map((opt) => {
                  const selected = accessLevel === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        hapticLight();
                        setAccessLevel(opt.value);
                      }}
                      className={`py-2 px-2 rounded-xl border text-[11px] font-semibold transition ${
                        selected
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-500'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 px-1">
                {getShareAccessMeta(accessLevel, { isPersonal }).description}
              </p>
            </div>

            {/* Zero Knowledge Notice */}
            <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-800/40 p-2.5 flex items-start gap-2">
              <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-[10px] text-emerald-800 dark:text-emerald-300 leading-relaxed">
                <strong>Zero-Knowledge:</strong> Re-encrypted with the recipient's public key. They only see this credential; parent folder stays private.
              </p>
            </div>
          </div>

          {/* Section 2: Who Has Direct Access */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Users size={12} />
                <span>Who Has Direct Access</span>
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {activeShares.length}
              </span>
            </div>

            {loadingShares ? (
              <div className="py-4 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                <RefreshCw size={13} className="animate-spin text-indigo-500" />
                <span>Loading active shares...</span>
              </div>
            ) : activeShares.length === 0 ? (
              <div className="py-3 px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-200 dark:border-slate-800 text-center">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                  No individual direct shares yet
                </p>
                <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                  Folder members access this according to folder permissions.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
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
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 font-bold text-[11px] flex items-center justify-center shrink-0">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {targetUser?.fullName || 'User'}
                          </p>
                          <p className="text-[10px] text-slate-400 truncate">
                            {targetUser?.email}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {canManage ? (
                          <select
                            value={shareAccess}
                            disabled={isUpdating || isRevoking}
                            onChange={(e) => handleUpdateShareAccess(share, e.target.value)}
                            aria-label={`Change access level for ${targetUser?.fullName || 'user'}`}
                            className={`text-[10px] font-semibold px-2 py-1 rounded-lg border outline-none cursor-pointer disabled:opacity-60 ${accessMeta.badgeClass}`}
                          >
                            {accessOptions.map((opt) => (
                              <option
                                key={opt.value}
                                value={opt.value}
                                className="bg-white text-slate-800 dark:bg-slate-900 dark:text-slate-100"
                              >
                                {opt.shortLabel}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${accessMeta.badgeClass}`}>
                            {accessMeta.shortLabel}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRevokeShare(share.id, targetUser?.fullName || targetUser?.email)}
                          disabled={isRevoking || isUpdating}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition disabled:opacity-50"
                          title="Revoke access"
                          aria-label="Revoke Access"
                        >
                          {isRevoking ? (
                            <RefreshCw size={13} className="animate-spin text-rose-500" />
                          ) : (
                            <Trash2 size={13} />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer / Submit Button */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          <button
            type="button"
            onClick={handleShare}
            disabled={!selectedUserId || sharing}
            className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs transition active:scale-98 shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2"
          >
            {sharing ? (
              <>
                <RefreshCw size={14} className="animate-spin" />
                <span>Encrypting &amp; Sharing...</span>
              </>
            ) : (
              <>
                <Share2 size={14} />
                <span>Share with {selectedUser?.fullName?.split(' ')[0] || 'User'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
