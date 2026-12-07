import { useEffect, useMemo, useState } from 'react';
import { Building2, User, X } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import api from '../../services/api';
import {
  fetchFoldersByVault,
  fetchPasswordsByVault,
  shareFolderAccess,
} from '../../features/vault/vaultSlice';
import {
  syncMissingVaultKeys,
  wrapFolderItemsForUser,
} from '../../utils/keyWrapping';
import {
  getFolderAccessMeta,
  getFolderAccessOptions,
} from '../../utils/folderPermissions';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import { showToast } from '../../utils/toast';

const ACCESS_LEVEL_OPTIONS = getFolderAccessOptions({ includeForbidden: false });

function ShareFolderModal({ open, onClose, folderId, vaultId }) {
  const dispatch = useDispatch();
  const authState = useSelector((state) => state.auth);
  const { user } = authState;
  const { actionLoading } = useSelector((state) => state.vault);

  const [shareType, setShareType] = useState('user');
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [userEmail, setUserEmail] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [accessLevel, setAccessLevel] = useState('READ_ONLY');
  const [fetchingUsers, setFetchingUsers] = useState(false);
  const [submittingDept, setSubmittingDept] = useState(false);
  const [error, setError] = useState('');
  const [activeMemberUserIds, setActiveMemberUserIds] = useState([]);
  const [grantedDeptIds, setGrantedDeptIds] = useState([]);

  useEffect(() => {
    if (!open) return;

    const fetchTargets = async () => {
      try {
        setFetchingUsers(true);
        setError('');

        const [usersRes, deptsRes] = await Promise.all([
          api.get('/users/shareable'),
          api.get('/departments').catch(() => ({ data: [] })),
        ]);

        // Active non-Super-Admin users (Super Admins already have implicit access to every folder)
        const allActiveUsers = (usersRes.data || []).filter(
          (item) => item.id !== user?.id && item.role !== 'SUPER_ADMIN'
        );

        setUsers(allActiveUsers);
        setDepartments(Array.isArray(deptsRes.data) ? deptsRes.data : []);
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to fetch users');
      } finally {
        setFetchingUsers(false);
      }
    };

    fetchTargets();
  }, [open, user?.id]);

  useEffect(() => {
    if (!open || !folderId) return;

    const fetchFolderMembers = async () => {
      try {
        const res = await api.get(`/folders/${folderId}`);
        const folderData = res.data;
        const perms = folderData?.permissions || [];
        const deptPerms = folderData?.departmentPermissions || [];
        const blocked = Array.isArray(folderData?.blockedUserIds)
          ? folderData.blockedUserIds
          : [];
        const deptMembers = folderData?.departmentMembers || [];
        const ownerId = folderData?.vault?.owner?.id || folderData?.vault?.ownerId;

        // Direct active members (department-only members can still be given an explicit direct override)
        const directActiveIds = perms
          .filter((p) => p.accessLevel && p.accessLevel !== 'FORBIDDEN')
          .map((p) => p.user?.id || p.userId)
          .filter(Boolean);

        const deptActiveIds = deptMembers
          .map((dm) => dm.user?.id || dm.userId)
          .filter((id) => id && !blocked.includes(id));

        const ownerIds =
          ownerId &&
          (folderData?.vault?.type === 'PERSONAL' ||
            folderData?.vault?.owner?.role === 'SUPER_ADMIN')
            ? [ownerId]
            : [];

        const allActiveMemberIds = [
          ...new Set([...directActiveIds, ...deptActiveIds, ...ownerIds]),
        ];

        setActiveMemberUserIds(allActiveMemberIds);
        setGrantedDeptIds(deptPerms.map((dp) => dp.departmentId).filter(Boolean));
      } catch {
        setActiveMemberUserIds([]);
        setGrantedDeptIds([]);
      }
    };

    fetchFolderMembers();
  }, [open, folderId]);

  // Only show users who do NOT currently have active access in this folder
  const eligibleUsers = useMemo(() => {
    return users.filter((u) => !activeMemberUserIds.includes(u.id));
  }, [users, activeMemberUserIds]);

  const eligibleDepartments = useMemo(() => {
    return departments.filter((d) => !grantedDeptIds.includes(d.id));
  }, [departments, grantedDeptIds]);

  const resetForm = () => {
    setShareType('user');
    setUserEmail('');
    setDepartmentId('');
    setAccessLevel('READ_ONLY');
    setError('');
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleRequestShare = (e) => {
    e.preventDefault();

    if (!folderId) return setError('Select a folder');
    if (!vaultId) return setError('Vault missing');
    if (shareType === 'department') {
      if (!departmentId) return setError('Please select a department to share with');
      setError('');
      handleDepartmentShare();
      return;
    }

    if (!userEmail) return setError('Please select a user to share with');

    setError('');
    handleVerified();
  };

  const handleDepartmentShare = async () => {
    try {
      setSubmittingDept(true);
      await api.post(`/departments/${departmentId}/grants`, {
        folderId,
        accessLevel,
      });
      await syncMissingVaultKeys({ vaultId, authState, dispatch });
      dispatch(fetchFoldersByVault(vaultId));
      dispatch(fetchPasswordsByVault(vaultId));
      showToast('Folder shared with department');
      handleClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to share folder with department');
    } finally {
      setSubmittingDept(false);
    }
  };

  const handleVerified = async () => {
    const result = await dispatch(
      shareFolderAccess({
        folderId,
        userEmail,
        accessLevel,
        vaultId,
      })
    );

    if (shareFolderAccess.fulfilled.match(result)) {
      if (accessLevel !== 'FORBIDDEN') {
        const wrapResult = await wrapFolderItemsForUser({
          folderId,
          vaultId,
          recipientEmail: userEmail,
          authState,
          dispatch,
        });
        dispatch(fetchPasswordsByVault(vaultId));
        if (wrapResult.warningMessage) {
          showToast(wrapResult.warningMessage, 'warning', 6500);
        } else {
          showToast('Folder shared successfully');
        }
      } else {
        showToast('Folder access updated');
      }
      handleClose();
    } else {
      setError(result.payload || 'Failed to share folder');
    }
  };

  if (!open) return null;

  return (
    <ModalPortal open={open} onClose={handleClose}>
      <ModalBackdrop onClose={handleClose} disableBackdropClick={true}>
        <div
          className="w-full max-w-md bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 max-h-[85vh] overflow-y-auto my-auto"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Share Folder</h2>
          <button onClick={handleClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
            <X size={20} />
          </button>
        </div>

        {error && (
          <div className="mb-4 bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400 text-sm px-3 py-2 rounded-md">
            {error}
          </div>
        )}

        <form onSubmit={handleRequestShare} className="space-y-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-700/60">
            <button
              type="button"
              onClick={() => setShareType('user')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition ${
                shareType === 'user'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <User size={14} />
              <span>User</span>
            </button>
            <button
              type="button"
              onClick={() => setShareType('department')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition ${
                shareType === 'department'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Building2 size={14} />
              <span>Department</span>
            </button>
          </div>

          {shareType === 'user' ? (
            <div>
              <label className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 block">
                Select user
              </label>
              <select
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
                className="w-full border border-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">
                  {fetchingUsers
                    ? 'Loading active users...'
                    : eligibleUsers.length === 0
                    ? 'All active users already have access'
                    : 'Choose user'}
                </option>
                {eligibleUsers.map((item) => (
                  <option key={item.id} value={item.email}>
                    {item.fullName} ({item.email}){item.role === 'ADMIN' ? ' — Admin' : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 block">
                Select department
              </label>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full border border-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">
                  {fetchingUsers
                    ? 'Loading departments...'
                    : eligibleDepartments.length === 0
                    ? 'No additional departments available'
                    : 'Choose department'}
                </option>
                {eligibleDepartments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name} ({dept.members?.length || 0} member
                    {(dept.members?.length || 0) === 1 ? '' : 's'})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Members of this department and its sub-departments will inherit this access level.
              </p>
            </div>
          )}

          <div>
            <label className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 block">
              Access level
            </label>
            <select
              value={accessLevel}
              onChange={(e) => setAccessLevel(e.target.value)}
              className="w-full border border-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {ACCESS_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              {getFolderAccessMeta(accessLevel).description}
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-medium transition"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                actionLoading ||
                submittingDept ||
                (shareType === 'user'
                  ? eligibleUsers.length === 0
                  : eligibleDepartments.length === 0)
              }
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition disabled:opacity-50"
            >
              {actionLoading || submittingDept ? 'Sharing...' : 'Share Folder'}
            </button>
          </div>
        </form>
      </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default ShareFolderModal;