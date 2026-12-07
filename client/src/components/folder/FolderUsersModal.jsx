import { useEffect, useMemo, useState } from 'react';
import {
  X,
  Search,
  ChevronDown,
  CircleX,
  Crown,
  Users,
  Building2,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import api from '../../services/api';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import {
  getFolderAccessMeta,
  getFolderAccessOptions,
} from '../../utils/folderPermissions';
import { syncMissingVaultKeys } from '../../utils/keyWrapping';

const ACCESS_OPTIONS = getFolderAccessOptions();

function getInitials(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

function getAccessMeta(accessLevel) {
  return getFolderAccessMeta(accessLevel);
}

function FolderUsersModal({ open, onClose, folderId, folderName, onSaved }) {
  const dispatch = useDispatch();
  const authState = useSelector((state) => state.auth);
  const { token, user } = authState;
  const { folders } = useSelector((state) => state.vault);

  const [search, setSearch] = useState('');
  const [members, setMembers] = useState([]);
  const [departmentGrants, setDepartmentGrants] = useState([]);
  const [changedMembers, setChangedMembers] = useState({});
  const [folderDetails, setFolderDetails] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState(null);
  const [error, setError] = useState('');

  const selectedFolder = folders.find((f) => f.id === folderId);
  const activeFolder = folderDetails || selectedFolder;
  const owner = activeFolder?.vault?.owner || null;

  const currentUserPermission = activeFolder?.permissions?.find(
    (item) => item.userId === user?.id || item.user?.id === user?.id
  );
  const currentUserDeptMember = activeFolder?.departmentMembers?.find(
    (dm) => dm.user?.id === user?.id
  );

  const isPersonalOwner =
    activeFolder?.vault?.type === 'PERSONAL' && owner?.id === user?.id;

  const currentUserAccess = (() => {
    if (user?.role === 'SUPER_ADMIN' || isPersonalOwner) return 'ADMINISTRATOR';
    const RANK = { AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 };
    const getRank = (lvl) => RANK[lvl] ?? -1;
    const direct = currentUserPermission?.accessLevel || null;
    const dept = currentUserDeptMember?.accessLevel || null;
    if (!direct && !dept) return null;
    if (!direct) return dept;
    if (!dept) return direct;
    return getRank(direct) >= getRank(dept) ? direct : dept;
  })();

  const canManageMembers =
    user?.role === 'SUPER_ADMIN' || currentUserAccess === 'ADMINISTRATOR';

  useEffect(() => {
    if (!open || !folderId) return;

    const loadFolderDetails = async () => {
      try {
        setLoading(true);
        setError('');

        const res = await api.get(`/folders/${folderId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const folder = res.data;
        setFolderDetails(folder);

        const currentPermissions = folder?.permissions || [];
        const folderOwner = folder?.vault?.owner || null;
        const ownerHasImplicitAdmin =
          Boolean(folderOwner?.id) &&
          (folder?.vault?.type === 'PERSONAL' || folderOwner?.role === 'SUPER_ADMIN');
        const deptMembers = folder?.departmentMembers || [];
        const workspaceAdmins = folder?.workspaceAdmins || [];

        // Build list of workspace Super Admins not already shown as owner/permission
        const adminMembers = workspaceAdmins
          .filter(
            (admin) =>
              (!ownerHasImplicitAdmin || admin.id !== folderOwner?.id) &&
              !currentPermissions.some(
                (p) => p.userId === admin.id || p.user?.id === admin.id
              )
          )
          .map((admin) => ({
            id: `admin-${admin.id}`,
            userId: admin.id,
            user: admin,
            accessLevel: 'ADMINISTRATOR',
            isAdminRole: true,
            isOwner: false,
          }));

        const finalMembers = [
          ...(ownerHasImplicitAdmin
            ? [
                {
                  id: `owner-${folderOwner.id}`,
                  userId: folderOwner.id,
                  user: folderOwner,
                  accessLevel: 'ADMINISTRATOR',
                  isOwner: true,
                },
              ]
            : []),
          ...adminMembers,
          ...currentPermissions
            .filter(
              (item) =>
                (!ownerHasImplicitAdmin ||
                  (item.userId !== folderOwner?.id &&
                    item.user?.id !== folderOwner?.id)) &&
                !adminMembers.some((a) => a.userId === (item.userId || item.user?.id))
            )
            .map((item) => {
              const isSuperAdmin = workspaceAdmins.some((a) => a.id === (item.userId || item.user?.id));
              return isSuperAdmin ? { ...item, isAdminRole: true } : item;
            }),
          ...deptMembers
            .filter(
              (dm) =>
                (!ownerHasImplicitAdmin || dm.user?.id !== folderOwner?.id) &&
                !adminMembers.some((a) => a.userId === dm.user?.id) &&
                !currentPermissions.some(
                  (p) => p.userId === dm.user?.id || p.user?.id === dm.user?.id
                )
            )
            .map((dm) => ({
              ...dm,
              id: `dept-${dm.user?.id}`,
              userId: dm.user?.id,
            })),
        ];

        setMembers(finalMembers);
        setDepartmentGrants(folder?.departmentPermissions || []);
        setChangedMembers({});
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load folder members');
      } finally {
        setLoading(false);
      }
    };

    loadFolderDetails();
  }, [open, folderId, token]);

  const filteredMembers = useMemo(() => {
    const q = search.toLowerCase().trim();
    return members.filter((item) => {
      const name = item.user?.fullName?.toLowerCase() || '';
      const email = item.user?.email?.toLowerCase() || '';
      return name.includes(q) || email.includes(q);
    });
  }, [members, search]);

  const handleAccessChange = (permissionId, newAccess) => {
    if (!canManageMembers) return;
    const member = members.find((item) => item.id === permissionId);
    if (member?.isOwner || member?.isAdminRole) return;
    setChangedMembers((prev) => ({
      ...prev,
      [permissionId]: { ...prev[permissionId], accessLevel: newAccess, member },
    }));
    setMembers((prev) =>
      prev.map((item) =>
        item.id === permissionId ? { ...item, accessLevel: newAccess } : item
      )
    );
  };

  const handleRemoveMember = (permissionId) => {
    if (!canManageMembers) return;
    const member = members.find((item) => item.id === permissionId);
    if (member?.isOwner || member?.isAdminRole) return;
    setChangedMembers((prev) => ({
      ...prev,
      [permissionId]: { ...prev[permissionId], remove: true, member },
    }));
    setMembers((prev) => prev.filter((item) => item.id !== permissionId));
  };

  const handleSave = async () => {
    if (!canManageMembers) return;
    try {
      setSaving(true);
      setError('');
      const updates = Object.entries(changedMembers);
      for (const [permissionId, change] of updates) {
        if (permissionId.startsWith('owner-') || permissionId.startsWith('admin-')) continue;
        const member = change.member;
        if (change.remove) {
          if (member?.viaDepartment && member?.user?.id) {
            await api.post(
              `/folders/${folderId}/block`,
              { userId: member.user.id },
              { headers: { Authorization: `Bearer ${token}` } }
            );
          } else {
            await api.delete(`/folders/permissions/${permissionId}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
          }
        } else if (change.accessLevel) {
          if (member?.viaDepartment && member?.user?.email) {
            await api.post(
              `/folders/${folderId}/share`,
              { userEmail: member.user.email, accessLevel: change.accessLevel },
              { headers: { Authorization: `Bearer ${token}` } }
            );
          } else {
            await api.put(
              `/folders/permissions/${permissionId}`,
              { accessLevel: change.accessLevel },
              { headers: { Authorization: `Bearer ${token}` } }
            );
          }
        }
      }
      const targetVaultId = activeFolder?.vaultId || activeFolder?.vault?.id;
      if (targetVaultId) {
        syncMissingVaultKeys({ vaultId: targetVaultId, authState, dispatch }).catch(() => {});
      }
      if (onSaved) await onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save folder permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeDepartmentGrant = async (grant) => {
    if (!canManageMembers || !grant?.departmentId || !grant?.id) return;
    try {
      setRevokingGrantId(grant.id);
      setError('');
      await api.delete(`/departments/${grant.departmentId}/grants/${grant.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setDepartmentGrants((prev) => prev.filter((g) => g.id !== grant.id));
      if (onSaved) await onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to revoke department access');
    } finally {
      setRevokingGrantId(null);
    }
  };

  if (!open) return null;

  return (
    <ModalPortal open={open} onClose={onClose}>
      <ModalBackdrop onClose={onClose}>
        <div
          className="w-full max-w-2xl bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden max-h-[90vh] flex flex-col my-auto"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-700 bg-gradient-to-r from-slate-50 to-white dark:from-slate-800 dark:to-slate-800 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-900/20 dark:text-indigo-400 text-xs font-semibold mb-2">
                <Users size={12} />
                Folder permissions
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
                {folderName || activeFolder?.name || 'Folder'}
              </h2>
              <p className="text-slate-500 dark:text-slate-400 mt-0.5 text-xs">
                View members, change access levels, and remove access.
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="px-4 sm:px-6 py-4 overflow-y-auto flex-1 min-h-0">
          {error && (
            <div className="mb-3 rounded-lg bg-red-50 border border-red-200 text-red-600 dark:bg-red-900/20 dark:border-red-800 dark:text-red-400 px-3 py-2 text-xs">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 sm:gap-3 mb-3 flex-wrap">
            <div className="flex-1 min-w-[160px] relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                placeholder="Search member..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 bg-white text-slate-800 placeholder-slate-400 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600 dark:placeholder-slate-400 text-xs outline-none focus:border-indigo-300"
              />
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
              {filteredMembers.length} member{filteredMembers.length !== 1 ? 's' : ''}
            </div>
            {canManageMembers && (
              <div className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 dark:text-emerald-400 dark:bg-emerald-900/20 dark:border-emerald-800 px-2 py-1 rounded-full shrink-0">
                Manage
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 dark:border-slate-700 mt-3 pt-3">
            {!loading && departmentGrants.length > 0 && (
              <div className="mb-4 pb-3 border-b border-slate-100 dark:border-slate-700 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5 px-1">
                  <Building2 size={12} />
                  <span>Departments ({departmentGrants.length})</span>
                </div>
                {departmentGrants.map((grant) => {
                  const deptMeta = getAccessMeta(grant.accessLevel);
                  return (
                    <div
                      key={grant.id}
                      className="flex items-center justify-between gap-2.5 py-2 px-2.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {grant.department?.name || 'Department'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {deptMeta.label} — {deptMeta.description}
                        </div>
                      </div>
                      {canManageMembers && (
                        <button
                          type="button"
                          onClick={() => handleRevokeDepartmentGrant(grant)}
                          disabled={revokingGrantId === grant.id}
                          className="w-8 h-8 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-800 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center justify-center shrink-0 disabled:opacity-50"
                          title="Revoke department access"
                        >
                          <CircleX size={14} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {loading && (
              <div className="py-6 text-xs text-slate-500 dark:text-slate-400 text-center">Loading members...</div>
            )}

            {!loading && filteredMembers.length > 0 && (
              <div className="space-y-1.5">
                {filteredMembers.map((item) => {
                  const accessMeta = getAccessMeta(item.accessLevel);
                  const AccessIcon = accessMeta.icon;
                  return (
                    <div
                      key={item.id}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-2.5 px-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 transition ${
                        item.isOwner ? 'bg-indigo-50/40 dark:bg-indigo-900/10' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-900/20 dark:text-indigo-400 text-xs font-bold flex items-center justify-center shrink-0">
                          {getInitials(item.user?.fullName || item.user?.email || 'U')}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">{item.user?.fullName || 'Unknown user'}</span>
                            {item.isOwner && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400 font-semibold shrink-0">
                                Vault Owner
                              </span>
                            )}
                            {item.viaDepartment && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 font-semibold shrink-0">
                                {item.departmentName}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {item.user?.email || '-'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 shrink-0 pl-12 sm:pl-0">
                        {item.isOwner || item.isAdminRole ? (
                          <div
                            className="h-8 px-3 rounded-lg border border-indigo-200 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-900/20 flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-400"
                            title="Organization Super Admin — full access to all folders; cannot be removed"
                          >
                            <Crown size={13} />
                            <span>Super Admin</span>
                          </div>
                        ) : canManageMembers ? (
                          <div className="relative flex-1 sm:flex-initial" title={accessMeta.description}>
                            <select
                              value={item.accessLevel}
                              onChange={(e) => handleAccessChange(item.id, e.target.value)}
                              title={accessMeta.description}
                              className="w-full sm:w-auto appearance-none h-8 rounded-lg border border-slate-200 bg-white text-slate-700 pl-3 pr-8 text-xs font-medium outline-none hover:border-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600 dark:hover:border-slate-500"
                            >
                              {ACCESS_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value} title={option.description}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none" />
                          </div>
                        ) : (
                          <div
                            className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50 flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                            title={accessMeta.description}
                          >
                            <AccessIcon size={13} className="text-slate-500 dark:text-slate-400" />
                            <span>{accessMeta.label}</span>
                          </div>
                        )}

                        {canManageMembers && !item.isOwner && !item.isAdminRole && (
                          <button
                            onClick={() => handleRemoveMember(item.id)}
                            className="w-8 h-8 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-800 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center justify-center shrink-0"
                            title="Remove access"
                          >
                            <CircleX size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!loading && !filteredMembers.length && (
              <div className="py-8 text-center">
                <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-700 mx-auto flex items-center justify-center text-slate-400 dark:text-slate-500 mb-2">
                  <Users size={18} />
                </div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">No users found</div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Try another name or email.</p>
              </div>
            )}
          </div>
        </div>

        <div className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-2 shrink-0">
          <button
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          {canManageMembers && (
            <button
              onClick={handleSave}
              disabled={saving}
              className="h-9 px-5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
          )}
        </div>
      </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default FolderUsersModal;
