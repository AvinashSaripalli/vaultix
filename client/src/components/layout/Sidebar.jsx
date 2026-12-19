import { useEffect, useState, useCallback } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Shield, Users, Activity, Folder, FolderOpen,
  LogOut, Plus, ChevronDown, LockKeyhole, Share2, User, Sparkles, Building2,
  Smartphone, Clock, HeartPulse, MonitorCheck, Clipboard,
  PanelLeft, X, Trash2, ShieldCheck, UserCheck, Layers, ShieldAlert, Search,
  HardDrive,
} from 'lucide-react';
import BackupRestoreModal from '../admin/BackupRestoreModal';
import { useDispatch, useSelector } from 'react-redux';
import { logoutUser } from '../../features/auth/authSlice';
import { sortFoldersAsc } from '../../utils/sortFolders';
import useLockVault from '../../hooks/useLockVault';
import { useLayout } from '../../context/LayoutContext';
import api from '../../services/api';
import {
  fetchVaults, fetchFoldersByVault, selectFolder, clearSelectedFolder,
  openAddFolderModal, deleteFolder, clearVaultError, fetchVaultTrash,
  fetchVaultFolderTrash, fetchPasswordsByVault,
} from '../../features/vault/vaultSlice';
import ShareFolderModal from '../folder/ShareFolderModal';
import RenameFolderModal from '../folder/RenameFolderModal';
import FolderActionsMenu from '../folder/FolderActionsMenu';
import ConfirmModal from '../common/ConfirmModal';
import PasswordGeneratorModal from '../tools/PasswordGeneratorModal';
import { showToast } from '../../utils/toast';
import { isAdmin, isSuperAdmin, getRoleLabel } from '../../utils/roles';
import logo from '../../assets/Vaultix1.png';

function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { slug: currentVaultSlug } = useParams();

  const { sidebarCollapsed, toggleSidebarCollapse, mobileSidebarOpen, closeMobileSidebar } = useLayout();

  const { user, isMasterVerified } = useSelector((state) => state.auth);
  const { vaults, vaultsLoading, folders, foldersLoading, selectedFolderId, trashByVault, folderTrashByVault, error } =
    useSelector((state) => state.vault);

  const activeVault = vaults.find((v) => v.slug === currentVaultSlug);
  const currentVaultId = activeVault?.id;

  const [shareOpen, setShareOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [actionFolder, setActionFolder] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState({ open: false, folder: null });
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [expandedVaults, setExpandedVaults] = useState({});
  const [folderSearch, setFolderSearch] = useState('');

  const isVaultExpanded = useCallback(
    (vault) => {
      if (expandedVaults[vault.id] !== undefined) {
        return expandedVaults[vault.id];
      }
      return location.pathname === `/vaults/${vault.slug}`;
    },
    [expandedVaults, location.pathname]
  );

  const toggleVaultExpanded = useCallback(
    (vault, e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      setExpandedVaults((prev) => {
        const currentlyOpen =
          prev[vault.id] !== undefined
            ? prev[vault.id]
            : location.pathname === `/vaults/${vault.slug}`;
        const nextState = !currentlyOpen;
        if (nextState && vault?.id) {
          dispatch(fetchFoldersByVault(vault.id));
        }
        return {
          ...prev,
          [vault.id]: nextState,
        };
      });
    },
    [dispatch, location.pathname]
  );

  useEffect(() => { dispatch(fetchVaults()); }, [dispatch]);

  useEffect(() => {
    if (currentVaultId) {
      dispatch(fetchFoldersByVault(currentVaultId));
      dispatch(fetchVaultTrash(currentVaultId));
      dispatch(fetchVaultFolderTrash(currentVaultId));
    }
  }, [dispatch, currentVaultId]);

  useEffect(() => {
    const handleCount = (e) => {
      if (typeof e.detail === 'number') {
        setUnreadCount(e.detail);
      }
    };
    window.addEventListener('vaultix:unread-count', handleCount);

    const initUnread = async () => {
      if (!localStorage.getItem('token')) return;
      try {
        if (!localStorage.getItem('token')) return;
        const res = await api.get('/notifications/recent-activity');
        setUnreadCount(res.data?.unreadCount || 0);
      } catch {
        setUnreadCount(0);
      }
    };
    initUnread();

    const handleUpdate = () => initUnread();
    window.addEventListener('vaultix:notifications-updated', handleUpdate);

    return () => {
      window.removeEventListener('vaultix:unread-count', handleCount);
      window.removeEventListener('vaultix:notifications-updated', handleUpdate);
    };
  }, []);

  useEffect(() => {
    if (!isAdmin(user) || !localStorage.getItem('token')) return;
    const fetchPendingApprovals = async () => {
      if (!localStorage.getItem('token')) return;
      try {
        if (!localStorage.getItem('token')) return;
        const res = await api.get('/admin-approvals/pending-count');
        setPendingApprovalsCount(res.data?.count || 0);
      } catch {
        setPendingApprovalsCount(0);
      }
    };
    fetchPendingApprovals();
    const interval = setInterval(fetchPendingApprovals, 30000);
    return () => clearInterval(interval);
  }, [user]);

  const overviewMenu = [{ name: 'Security Dashboard', path: '/dashboard', icon: Shield }];
  const vaultMenu = [
    { name: 'Personal Vault', path: '/my-vault', icon: LockKeyhole },
    { name: 'Shared With Me', path: '/shared-with-me', icon: Share2 },
  ];
  const deptMenu = !isAdmin(user)
    ? [
        { name: 'My Departments', path: '/my-departments', icon: Building2 },
        { name: 'My Requests', path: '/admin/approvals?tab=my-requests', icon: UserCheck },
      ]
    : [];
  const securityMenu = [
    { name: 'Activity Log', path: '/activity-log', icon: Activity, badge: unreadCount },
    { name: 'Password Health', path: '/security/password-health', icon: HeartPulse },
  ];
  const settingsMenu = [
    { name: 'Active Sessions', path: '/security/sessions', icon: MonitorCheck },
    { name: 'Two-Factor Auth', path: '/security/2fa', icon: Smartphone },
    { name: 'Vault Timeout', path: '/security/vault-timeout', icon: Clock },
    { name: 'Clipboard', path: '/security/clipboard', icon: Clipboard },
  ];
  const toolsMenu = [{ name: 'Password Generator', icon: Sparkles }];
  const adminMenu = isAdmin(user)
    ? [
        { name: 'Team Management', path: '/team-management', icon: Users },
        { name: 'Departments', path: '/departments', icon: Building2 },
        ...(isSuperAdmin(user)
          ? [{ name: 'System Settings', path: '/admin/system-settings', icon: ShieldCheck }]
          : []),
        {
          name: isSuperAdmin(user) ? 'Admin Approvals' : 'My Requests',
          path: isSuperAdmin(user) ? '/admin/approvals' : '/admin/approvals?tab=my-requests',
          icon: UserCheck,
          badge: isSuperAdmin(user) ? pendingApprovalsCount : undefined,
        },
        ...(isSuperAdmin(user)
          ? [{ name: 'Backup & Restore', icon: HardDrive, onClick: () => setBackupModalOpen(true) }]
          : []),
      ]
    : [];

  const accountMenu = [{ name: 'Profile', path: '/profile', icon: User }];

  const lockVault = useLockVault();
  const handleLogout = () => { dispatch(logoutUser()); navigate('/login'); };
  const openRename = (folder) => { setActionFolder(folder); setRenameOpen(true); };
  const openShare = (folder) => { setActionFolder(folder); setShareOpen(true); };
  const handleDeleteFolder = (folder) => { dispatch(clearVaultError()); setConfirmDelete({ open: true, folder }); };
  const executeDeleteFolder = async () => {
    if (!confirmDelete.folder) return;
    const folderName = confirmDelete.folder.name;
    const result = await dispatch(deleteFolder(confirmDelete.folder.id));
    if (deleteFolder.rejected.match(result)) {
      showToast(result.payload || 'Failed to move folder to Trash', 'error');
    } else {
      showToast(`Folder "${folderName}" and its passwords moved to Trash`, 'info');
      if (currentVaultId) {
        dispatch(fetchFoldersByVault(currentVaultId));
        dispatch(fetchVaultTrash(currentVaultId));
        dispatch(fetchVaultFolderTrash(currentVaultId));
        dispatch(fetchPasswordsByVault(currentVaultId));
      }
    }
    setConfirmDelete({ open: false, folder: null });
  };

  const renderNavSection = (title, items, isCollapsed = false, onNavigate) => {
    if (!items.length) return null;

    if (isCollapsed) {
      return (
        <div className="space-y-1">
          <div className="my-1.5 border-t border-[var(--border-secondary)] mx-1" />
          {items.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === (item.path ? item.path.split('?')[0] : '');
            if (item.onClick) {
              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => {
                    item.onClick();
                    onNavigate?.();
                  }}
                  title={item.name}
                  className="relative flex items-center justify-center h-10 w-10 mx-auto rounded-xl transition-all duration-150 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Icon size={18} className="text-[var(--text-muted)]" />
                </button>
              );
            }
            return (
              <Link
                key={item.name}
                to={item.path}
                onClick={onNavigate}
                title={item.name}
                className={`relative flex items-center justify-center h-10 w-10 mx-auto rounded-xl transition-all duration-150 ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon size={18} className={active ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'} />
                {item.badge > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      );
    }

    return (
      <div>
        <p className="px-3 text-[10px] font-semibold tracking-[0.15em] uppercase mb-1.5 text-[var(--text-muted)]">
          {title}
        </p>
        <div className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === (item.path ? item.path.split('?')[0] : '');
            if (item.onClick) {
              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => {
                    item.onClick();
                    onNavigate?.();
                  }}
                  className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Icon size={16} className="text-[var(--text-muted)]" />
                  <span className="flex-1 truncate">{item.name}</span>
                </button>
              );
            }
            return (
              <Link
                key={item.name}
                to={item.path}
                onClick={onNavigate}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon size={16} className={active ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'} />
                <span className="flex-1 truncate">{item.name}</span>
                {item.badge > 0 && (
                  <span className="h-5 min-w-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    );
  };

  const renderSidebarBody = ({ isCollapsed = false, onNavigate = () => {} }) => {
    return (
      <div className="flex flex-col h-full">
        {/* Logo / Header */}
        <div className={`flex items-center ${isCollapsed ? 'justify-center mb-6 px-0' : 'gap-3 mb-6 px-2'}`}>
          <div className="h-9 w-9 rounded-xl bg-white border border-slate-200/90 shadow-xs flex items-center justify-center shrink-0 overflow-hidden p-1">
            <img src={logo} alt="Vaultix Logo" className="h-6.5 w-6.5 object-contain" />
          </div>
          {!isCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-bold text-[var(--text-primary)] leading-tight">
                Vault<span className="text-blue-600 dark:text-blue-400">ix</span>
              </p>
              <div className="mt-0.5">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold tracking-wide border shadow-2xs ${
                    isAdmin(user)
                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/80'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 border-slate-200/90 dark:border-slate-700'
                  }`}
                >
                  {getRoleLabel(user?.role)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Navigation list */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-0.5 min-h-0">
          {renderNavSection('Overview', overviewMenu, isCollapsed, onNavigate)}

          {/* Vaults Section (Personal Vault, Shared With Me, and Company Vaults) */}
          {isCollapsed ? (
            <div className="space-y-1">
              <div className="my-1.5 border-t border-[var(--border-secondary)] mx-1" />
              {vaultMenu.map((item) => {
                const Icon = item.icon;
                const active = location.pathname === (item.path ? item.path.split('?')[0] : '');
                return (
                  <Link
                    key={item.name}
                    to={item.path}
                    onClick={onNavigate}
                    title={item.name}
                    className={`relative flex items-center justify-center h-10 w-10 mx-auto rounded-xl transition-all duration-150 ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon size={18} className={active ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'} />
                  </Link>
                );
              })}
              {!vaultsLoading && vaults.map((vault) => {
                const vaultActive = location.pathname === `/vaults/${vault.slug}`;
                return (
                  <Link
                    key={vault.id}
                    to={`/vaults/${vault.slug}`}
                    onClick={() => {
                      dispatch(clearSelectedFolder());
                      onNavigate();
                    }}
                    title={vault.name}
                    className={`flex items-center justify-center h-10 w-10 mx-auto rounded-xl transition-all duration-150 ${
                      vaultActive
                        ? 'bg-blue-100 dark:bg-blue-800/50 text-blue-600 dark:text-blue-400'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <FolderOpen size={18} />
                  </Link>
                );
              })}
            </div>
          ) : (
            <div>
              <p className="px-3 text-[10px] font-semibold tracking-[0.15em] uppercase mb-1.5 text-[var(--text-muted)]">
                Vaults
              </p>
              <div className="space-y-0.5">
                {/* Personal Vault & Shared With Me */}
                {vaultMenu.map((item) => {
                  const Icon = item.icon;
                  const active = location.pathname === (item.path ? item.path.split('?')[0] : '');
                  return (
                    <Link
                      key={item.name}
                      to={item.path}
                      onClick={onNavigate}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon size={16} className={active ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'} />
                      <span className="flex-1 truncate">{item.name}</span>
                    </Link>
                  );
                })}

                {/* Company Vaults & Folders */}
                {vaultsLoading && (
                  <p className="text-xs text-[var(--text-muted)] px-3 py-2">Loading vaults...</p>
                )}

                {!vaultsLoading && vaults.map((vault) => {
                  const vaultActive = location.pathname === `/vaults/${vault.slug}`;
                  const isExpanded = isVaultExpanded(vault);
                  return (
                    <div key={vault.id} className="mt-0.5 mb-1">
                      <div className={`flex items-center justify-between px-3 py-2 rounded-xl transition-all duration-150 ${
                        vaultActive
                          ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-semibold'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] font-medium'
                      }`}>
                        <Link
                          to={`/vaults/${vault.slug}`}
                          onClick={() => {
                            dispatch(clearSelectedFolder());
                            setFolderSearch('');
                            setExpandedVaults((prev) => ({
                              ...prev,
                              [vault.id]: true,
                            }));
                            onNavigate();
                          }}
                          className="flex items-center gap-3 flex-1 min-w-0"
                          title={vault.name}
                        >
                          <FolderOpen
                            size={16}
                            className={`shrink-0 ${
                              vaultActive ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'
                            }`}
                          />
                          <span className="flex-1 truncate text-sm">
                            {vault.name}
                          </span>
                        </Link>

                        <div className="flex items-center gap-1 ml-1 shrink-0">
                          {vaultActive && isSuperAdmin(user) && (
                            <button
                              type="button"
                              onClick={() => dispatch(openAddFolderModal())}
                              className="w-6 h-6 rounded-lg bg-[var(--bg-card)] border border-blue-200 dark:border-blue-700 flex items-center justify-center text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                              title="Add folder"
                            >
                              <Plus size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => toggleVaultExpanded(vault, e)}
                            className="w-6 h-6 rounded-lg bg-[var(--bg-card)]/70 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 flex items-center justify-center text-blue-600 dark:text-blue-400 transition-colors focus:outline-none"
                            title={isExpanded ? 'Collapse folders' : 'Expand folders'}
                            aria-label={isExpanded ? 'Collapse folders' : 'Expand folders'}
                          >
                            <ChevronDown
                              size={14}
                              className={`transition-transform duration-200 ease-in-out ${
                                isExpanded ? 'rotate-0' : '-rotate-90'
                              } ${vaultActive ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'}`}
                            />
                          </button>
                        </div>
                      </div>

                    {/* Folders */}
                    {isExpanded && (
                      <div className="ml-4 mt-1 space-y-0.5 border-l-2 border-blue-100 dark:border-blue-800 pl-3">
                        {/* Folder Micro-Search */}
                        {!foldersLoading && folders.length > 0 && (
                          <div className="relative my-2 pr-1.5">
                            <Search
                              size={14}
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-400 pointer-events-none"
                            />
                            <input
                              type="text"
                              placeholder="Search folders..."
                              value={folderSearch}
                              onChange={(e) => setFolderSearch(e.target.value)}
                              className="w-full h-8 pl-8 pr-12 rounded-lg text-xs bg-white dark:bg-slate-800/95 border border-slate-300 dark:border-slate-600/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 shadow-2xs outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:focus:border-blue-400 dark:focus:ring-blue-400/20 transition-all font-normal"
                            />
                            {folderSearch && (
                              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                <span className="text-[10px] font-semibold bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-1.5 py-0.2 rounded-full select-none">
                                  {folders.filter((f) => f.name?.toLowerCase().includes(folderSearch.toLowerCase().trim())).length}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setFolderSearch('')}
                                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 rounded transition-colors"
                                  title="Clear search"
                                >
                                  <X size={12} />
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {/* All Passwords Entry */}
                        {(() => {
                          const isTrashActive = vaultActive && location.search.includes('tab=trash');
                          const isAllSelected = vaultActive && !isTrashActive && !selectedFolderId;
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                dispatch(clearSelectedFolder());
                                navigate(`/vaults/${vault.slug}`);
                                onNavigate();
                              }}
                              className={`w-full flex items-center gap-2.5 pl-2.5 pr-1.5 py-2 rounded-xl text-left text-sm transition-all duration-150 ${
                                isAllSelected
                                  ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-semibold'
                                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] font-medium'
                              }`}
                              title="View all passwords in this vault"
                            >
                              <Layers
                                size={16}
                                className={`shrink-0 ${
                                  isAllSelected ? 'text-blue-500 dark:text-blue-400' : 'text-[var(--text-muted)]'
                                }`}
                              />
                              <span className="truncate flex-1 min-w-0 text-sm">
                                All Passwords
                              </span>
                            </button>
                          );
                        })()}

                        {foldersLoading && (
                          <p className="text-xs text-[var(--text-muted)] py-1">Loading folders...</p>
                        )}
                        {!foldersLoading && folders.length > 0 && (() => {
                          const query = folderSearch.toLowerCase().trim();
                          const sortedFolders = sortFoldersAsc(folders);
                          const displayedFolders = query
                            ? sortedFolders.filter((f) => f.name?.toLowerCase().includes(query))
                            : sortedFolders;

                          return (
                            <div className="max-h-80 overflow-y-auto pr-1 space-y-0.5">
                              {displayedFolders.map((folder) => {
                                const isTrashActive = vaultActive && location.search.includes('tab=trash');
                                const selected = !isTrashActive && selectedFolderId === folder.id;
                                const folderPermission = folder?.permissions?.find(
                                  (item) => item.userId === user?.id || item.user?.id === user?.id
                                );
                                const deptMember = folder?.departmentMembers?.find(
                                  (dm) => dm.user?.id === user?.id
                                );
                                const deptAccess = deptMember?.accessLevel || null;
                                const directAccess = folderPermission?.accessLevel || null;
                                const isDirectForbidden = directAccess === 'FORBIDDEN';
                                const isBlocked = Array.isArray(folder?.blockedUserIds) && folder.blockedUserIds.includes(user?.id);
                                const isForbidden = !isSuperAdmin(user) && (isDirectForbidden || (isBlocked && !directAccess) || (deptAccess === 'FORBIDDEN' && !directAccess));

                                const bestAccess = (() => {
                                  if (isForbidden) return 'FORBIDDEN';
                                  if (!directAccess && !deptAccess) return null;
                                  if (!directAccess) return deptAccess;
                                  if (!deptAccess) return directAccess;
                                  const getRank = (lvl) => ({ AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 }[lvl] ?? -1);
                                  return getRank(directAccess) >= getRank(deptAccess) ? directAccess : deptAccess;
                                })();
                                const folderAccess = isSuperAdmin(user)
                                  ? 'ADMINISTRATOR'
                                  : bestAccess;
                                const canManageFolder = !isForbidden && (isSuperAdmin(user) || folderAccess === 'ADMINISTRATOR');

                                return (
                                  <div
                                    key={folder.id}
                                    className={`group w-full flex items-center justify-between pr-1 rounded-xl transition-all duration-150 ${
                                      selected
                                        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-medium'
                                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        dispatch(selectFolder(folder.id));
                                        navigate(`/vaults/${vault.slug}`);
                                        onNavigate();
                                      }}
                                      className="flex items-center gap-2.5 pl-2.5 pr-1.5 py-2 text-left text-sm flex-1 min-w-0 focus:outline-none"
                                      title={isForbidden ? `${folder.name} (Access Forbidden)` : folder.name}
                                    >
                                      {isForbidden ? (
                                        <ShieldAlert
                                          size={16}
                                          className="shrink-0 text-rose-500 dark:text-rose-400"
                                        />
                                      ) : (
                                        <Folder
                                          size={16}
                                          className={`shrink-0 ${
                                            selected ? 'text-blue-500 dark:text-blue-400' : 'text-[var(--text-muted)]'
                                          }`}
                                        />
                                      )}
                                      <span className="truncate flex-1 min-w-0 text-sm">
                                        {folder.name}
                                      </span>
                                      {isForbidden && (
                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400 border border-rose-200/50 dark:border-rose-900/50 shrink-0">
                                          Forbidden
                                        </span>
                                      )}
                                    </button>
                                    <FolderActionsMenu
                                      folder={folder}
                                      canManage={canManageFolder}
                                      isSelected={selected}
                                      onRename={openRename}
                                      onShare={openShare}
                                      onDelete={handleDeleteFolder}
                                    />
                                  </div>
                                );
                              })}

                              {displayedFolders.length === 0 && (
                                <div className="py-2.5 px-2 text-center">
                                  <p className="text-xs text-[var(--text-muted)]">
                                    No folders match &ldquo;{folderSearch}&rdquo;
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setFolderSearch('')}
                                    className="mt-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                                  >
                                    Clear filter
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {!foldersLoading && !folders.length && (
                          <p className="text-xs text-[var(--text-muted)] py-2 px-2">No folders</p>
                        )}

                        {/* Dedicated Vault Trash Navigation */}
                        {(() => {
                          const canViewVaultTrash = isAdmin(user) || folders.some((f) => {
                            const fPerm = f?.permissions?.find((p) => p.userId === user?.id || p.user?.id === user?.id);
                            const dMember = f?.departmentMembers?.find((dm) => dm.user?.id === user?.id);
                            const direct = fPerm?.accessLevel;
                            const dept = dMember?.accessLevel;
                            return ['ADMINISTRATOR', 'FULL_ACCESS'].includes(direct) || ['ADMINISTRATOR', 'FULL_ACCESS'].includes(dept);
                          });
                          if (!canViewVaultTrash) return null;

                          const isTrashActive = vaultActive && location.search.includes('tab=trash');
                          const pwTrash = trashByVault[vault.id]?.length || 0;
                          const folderTrash = folderTrashByVault?.[vault.id]?.length || 0;
                          const trashCount = pwTrash + folderTrash;
                          return (
                            <div className="pt-2 mt-1.5 border-t border-[var(--border-secondary)]">
                              <Link
                                to={`/vaults/${vault.slug}?tab=trash`}
                                onClick={() => {
                                  dispatch(clearSelectedFolder());
                                  onNavigate();
                                }}
                                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs transition-all duration-150 ${
                                  isTrashActive
                                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 font-bold border border-rose-200/60 dark:border-rose-900/40'
                                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-rose-600 dark:hover:text-rose-400 font-medium'
                                }`}
                                title="View deleted passwords in Trash"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Trash2
                                    size={15}
                                    className={isTrashActive ? 'text-rose-600 dark:text-rose-400 shrink-0' : 'text-[var(--text-muted)] shrink-0'}
                                  />
                                  <span className="truncate">Trash</span>
                                </div>
                                {trashCount > 0 && (
                                  <span className="h-4 min-w-4 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                                    {trashCount}
                                  </span>
                                )}
                              </Link>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

          {renderNavSection('Departments', deptMenu, isCollapsed, onNavigate)}
          {renderNavSection('Security & Monitoring', securityMenu, isCollapsed, onNavigate)}
          {renderNavSection('Settings', settingsMenu, isCollapsed, onNavigate)}

          {/* Tools */}
          {isCollapsed ? (
            <div className="space-y-1">
              <div className="my-1.5 border-t border-[var(--border-secondary)] mx-1" />
              {toolsMenu.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.name}
                    onClick={() => { setToolsOpen(true); onNavigate(); }}
                    title={item.name}
                    className="flex items-center justify-center h-10 w-10 mx-auto rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-all duration-150"
                  >
                    <Icon size={18} className="text-[var(--text-muted)]" />
                  </button>
                );
              })}
            </div>
          ) : (
            <div>
              <p className="px-3 text-[10px] font-semibold tracking-[0.15em] uppercase mb-1.5 text-[var(--text-muted)]">
                Tools
              </p>
              <div className="space-y-0.5">
                {toolsMenu.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.name}
                      onClick={() => { setToolsOpen(true); onNavigate(); }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Icon size={16} className="text-[var(--text-muted)]" />
                      <span className="truncate">{item.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {renderNavSection('Administration', adminMenu, isCollapsed, onNavigate)}
          {renderNavSection('Account', accountMenu, isCollapsed, onNavigate)}

          {error && !isCollapsed && (
            <div className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800 px-3 py-2">
              <p className="text-xs text-red-500 dark:text-red-400">{error}</p>
            </div>
          )}
        </div>

        {/* Divider & Actions */}
        <div className="border-t border-[var(--border-secondary)] mt-3 pt-3 space-y-1 shrink-0">
          {isCollapsed ? (
            <>
              {isMasterVerified && (
                <button
                  onClick={() => { lockVault(); onNavigate(); }}
                  title="Lock Vault"
                  className="flex items-center justify-center h-10 w-10 mx-auto rounded-xl text-[var(--text-muted)] hover:bg-amber-50 dark:hover:bg-amber-900/20 hover:text-amber-700 dark:hover:text-amber-400 transition-all duration-150"
                >
                  <LockKeyhole size={18} />
                </button>
              )}
              <button
                onClick={() => { handleLogout(); onNavigate(); }}
                title="Logout"
                className="flex items-center justify-center h-10 w-10 mx-auto rounded-xl text-[var(--text-muted)] hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-600 dark:hover:text-red-400 transition-all duration-150"
              >
                <LogOut size={18} />
              </button>
              <button
                onClick={toggleSidebarCollapse}
                title="Expand sidebar"
                className="flex items-center justify-center h-10 w-10 mx-auto rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-all duration-150"
              >
                <PanelLeft size={18} />
              </button>
            </>
          ) : (
            <>
              {isMasterVerified && (
                <button
                  onClick={() => { lockVault(); onNavigate(); }}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-[var(--text-muted)] hover:bg-amber-50 dark:hover:bg-amber-900/20 hover:text-amber-700 dark:hover:text-amber-400 transition-all duration-150"
                >
                  <LockKeyhole size={16} />
                  <span>Lock Vault</span>
                </button>
              )}
              <button
                onClick={() => { handleLogout(); onNavigate(); }}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-[var(--text-muted)] hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-600 dark:hover:text-red-400 transition-all duration-150"
              >
                <LogOut size={16} />
                <span>Logout</span>
              </button>
              {/* Collapse button for desktop view */}
              <button
                onClick={toggleSidebarCollapse}
                className="hidden lg:flex w-full items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-all duration-150"
                title="Collapse sidebar to icon bar"
              >
                <PanelLeft size={16} />
                <span>Collapse sidebar</span>
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`hidden lg:flex flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-primary)] py-5 transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'w-[72px] px-2' : 'w-[260px] px-3'
        }`}
      >
        {renderSidebarBody({ isCollapsed: sidebarCollapsed })}
      </aside>

      {/* Mobile Drawer Backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-40 lg:hidden transition-opacity"
          onClick={closeMobileSidebar}
          aria-hidden="true"
        />
      )}

      {/* Mobile Drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[275px] max-w-[85vw] bg-[var(--bg-sidebar)] border-r border-[var(--border-primary)] px-3 py-5 flex flex-col shadow-2xl lg:hidden transform transition-transform duration-300 ease-in-out ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="absolute right-3 top-4">
          <button
            onClick={closeMobileSidebar}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
            title="Close sidebar"
            aria-label="Close sidebar"
          >
            <X size={18} />
          </button>
        </div>
        {renderSidebarBody({ isCollapsed: false, onNavigate: closeMobileSidebar })}
      </aside>

      <ShareFolderModal
        open={shareOpen}
        onClose={() => { setShareOpen(false); setActionFolder(null); }}
        folderId={actionFolder?.id || null}
        vaultId={currentVaultId}
      />
      <RenameFolderModal
        open={renameOpen}
        onClose={() => { setRenameOpen(false); setActionFolder(null); }}
        folder={actionFolder}
        vaultId={currentVaultId}
      />
      <ConfirmModal
        open={confirmDelete.open}
        title="Move Folder to Trash"
        message={`Are you sure you want to move "${confirmDelete.folder?.name}" and all its passwords to Trash? You can restore them anytime.`}
        confirmLabel="Move to Trash"
        onConfirm={executeDeleteFolder}
        onCancel={() => setConfirmDelete({ open: false, folder: null })}
      />

      <PasswordGeneratorModal
        open={toolsOpen}
        onClose={() => setToolsOpen(false)}
      />
      <BackupRestoreModal
        isOpen={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        initialTab="backup"
      />
    </>
  );
}

export default Sidebar;
