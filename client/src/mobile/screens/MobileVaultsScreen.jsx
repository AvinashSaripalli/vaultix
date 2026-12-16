import { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  ChevronRight,
  ChevronDown,
  Check,
  X,
  Lock,
  Folder,
  Trash2,
  Building,
  Bell,
  Share2,
  Users,
  Copy,
  SlidersHorizontal,
  KeyRound,
  CreditCard,
  FileText,
  UserCheck,
} from 'lucide-react';
import ItemServiceIcon from '../../components/common/ItemServiceIcon';
import { hapticLight, hapticMedium } from '../../utils/haptics';
import vaultixLogo from '../../assets/Vaultix1.png';

const CATEGORIES = [
  { id: 'ALL', label: 'All', icon: null },
  { id: 'LOGINS', label: 'Logins', icon: KeyRound },
  { id: 'CARDS', label: 'Cards', icon: CreditCard },
  { id: 'NOTES', label: 'Notes', icon: FileText },
  { id: 'IDENTITIES', label: 'Identities', icon: UserCheck },
  { id: 'SHARED', label: 'Shared', icon: Share2 },
];

export default function MobileVaultsScreen({
  passwords = [],
  folders = [],
  vaults = [],
  selectedVault,
  personalCount = 0,
  companyCount = 0,
  unreadCount = 0,
  onSelectVault,
  onOpenItem,
  onAddNewItem,
  onQuickCopy,
  onOpenFolderManager,
  onOpenTrash,
  onOpenNotifications,
  onOpenSharedWithMe,
  onOpenShareFolder,
  onOpenFolderMembers,
  selectedFolderId: controlledFolderId,
  onSelectFolderId,
  currentUser,
}) {
  const canManageFolder = (f) => {
    if (!f) return false;
    if (currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'ADMIN') return true;
    const direct = f.permissions?.find((p) => p.userId === currentUser?.id || p.user?.id === currentUser?.id)?.accessLevel;
    return direct === 'ADMINISTRATOR';
  };
  const canCreateOrManageFolders =
    selectedVault?.type === 'PERSONAL' ||
    currentUser?.role === 'SUPER_ADMIN' ||
    currentUser?.role === 'ADMIN';
  const getUserFolderAccess = (f) => {
    if (!f) return null;
    if (currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'ADMIN') return 'ADMINISTRATOR';
    const direct = f.permissions?.find((p) => p.userId === currentUser?.id || p.user?.id === currentUser?.id)?.accessLevel || null;
    const dept = f.departmentMembers?.find((dm) => dm.user?.id === currentUser?.id || dm.userId === currentUser?.id)?.accessLevel || null;
    if (direct === 'FORBIDDEN' || (dept === 'FORBIDDEN' && !direct)) return 'FORBIDDEN';
    const RANK = { AUTOFILL_ONLY: 0, READ_ONLY: 1, READ_WRITE: 2, FULL_ACCESS: 3, ADMINISTRATOR: 4 };
    if (!direct && !dept) return null;
    if (!direct) return dept;
    if (!dept) return direct;
    return (RANK[direct] ?? -1) >= (RANK[dept] ?? -1) ? direct : dept;
  };
  const canAddItem =
    selectedVault?.type === 'PERSONAL' ||
    currentUser?.role === 'SUPER_ADMIN' ||
    currentUser?.role === 'ADMIN' ||
    folders.some((f) => ['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE'].includes(getUserFolderAccess(f)));
  const [search, setSearch] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('ALL');
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderSearch, setFolderSearch] = useState('');
  const [internalFolderId, setInternalFolderId] = useState('ALL');

  const activeFolderId = controlledFolderId !== undefined ? controlledFolderId : internalFolderId;
  const setActiveFolderId = (id) => {
    setInternalFolderId(id);
    onSelectFolderId?.(id);
  };

  const isPersonal = selectedVault?.type === 'PERSONAL';
  const companyVaults = vaults.filter((v) => v.type !== 'PERSONAL');
  const activeFolder =
    activeFolderId !== 'ALL' && activeFolderId !== 'NO_FOLDER'
      ? folders.find((f) => f.id === activeFolderId)
      : null;

  const folderCounts = useMemo(() => {
    const map = new Map();
    for (const p of passwords) {
      if (p.folderId) {
        map.set(p.folderId, (map.get(p.folderId) || 0) + 1);
      }
    }
    return map;
  }, [passwords]);

  const filteredFolders = useMemo(() => {
    const q = folderSearch.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter((f) => f.name?.toLowerCase().includes(q));
  }, [folders, folderSearch]);

  const filtered = useMemo(() => {
    let list = passwords;

    // Filter by Folder
    if (activeFolderId !== 'ALL') {
      if (activeFolderId === 'NO_FOLDER') {
        list = list.filter((p) => !p.folderId);
      } else {
        list = list.filter((p) => p.folderId === activeFolderId);
      }
    }

    // Filter by Type
    if (selectedFilter === 'LOGINS') {
      list = list.filter((p) => !p.type || p.type === 'LOGIN');
    } else if (selectedFilter === 'CARDS') {
      list = list.filter((p) => p.type === 'CARD');
    } else if (selectedFilter === 'NOTES') {
      list = list.filter((p) => p.type === 'SECURE_NOTE');
    } else if (selectedFilter === 'IDENTITIES') {
      list = list.filter((p) => p.type === 'IDENTITY');
    }

    // Filter by Search Query
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter(
      (p) =>
        p.name?.toLowerCase().includes(q) ||
        p.login?.toLowerCase().includes(q) ||
        p.url?.toLowerCase().includes(q) ||
        p.folder?.name?.toLowerCase().includes(q) ||
        (p.tags || []).some((t) => {
          const name = typeof t === 'string' ? t : t?.tag?.name || t?.name;
          return name?.toLowerCase().includes(q);
        })
    );
  }, [passwords, search, selectedFilter, activeFolderId]);

  const closeFolderPicker = () => {
    setShowFolderPicker(false);
    setFolderSearch('');
  };

  return (
    <div className="flex flex-col min-h-full touch-pan-y bg-transparent">
      {/* Compact 2-Row Sticky Header */}
      <div className="px-4 pt-3 pb-2.5 space-y-2.5 border-b border-slate-200 dark:border-white/10 sticky top-0 bg-white/95 dark:bg-[#0B0F1A]/85 backdrop-blur-xl z-30">
        {/* Row 1: Logo, Title & Compact Utility Icons */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 p-1 flex items-center justify-center shadow-xs shrink-0">
              <img src={vaultixLogo} alt="Vaultix" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                Vaults
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight truncate">
                {isPersonal ? 'Personal Vault' : selectedVault?.name || 'Company Vault'} &middot;{' '}
                {passwords.length} {passwords.length === 1 ? 'item' : 'items'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                hapticLight();
                onOpenNotifications?.();
              }}
              className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center active:scale-95 transition shadow-xs relative"
              title="Notifications"
              aria-label="Notifications"
            >
              <Bell size={15} />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900" />
              )}
            </button>

            {canCreateOrManageFolders && (
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  onOpenFolderManager?.();
                }}
                className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center active:scale-95 transition shadow-xs"
                title="Manage Folders"
                aria-label="Manage Folders"
              >
                <Folder size={15} />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                hapticLight();
                onOpenTrash?.();
              }}
              className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center active:scale-95 transition shadow-xs"
              title="Trash Bin"
              aria-label="Trash Bin"
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>

        {/* Row 2: Compact Segmented Vault Switcher */}
        <div className="grid grid-cols-3 p-1 rounded-2xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 text-xs font-bold backdrop-blur-md">
          <button
            type="button"
            onClick={() => {
              hapticMedium();
              onSelectVault?.('PERSONAL');
            }}
            className={`py-1.5 px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all active:scale-95 ${
              isPersonal
                ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Lock size={12} className={isPersonal ? 'text-indigo-600 dark:text-indigo-400' : ''} />
            <span>Personal</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                isPersonal
                  ? 'bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              {personalCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticMedium();
              onSelectVault?.('COMPANY');
            }}
            className={`py-1.5 px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all active:scale-95 ${
              !isPersonal
                ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Building size={12} className={!isPersonal ? 'text-indigo-600 dark:text-indigo-400' : ''} />
            <span>Company</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                !isPersonal
                  ? 'bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              {companyCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticMedium();
              onOpenSharedWithMe?.();
            }}
            className="py-1.5 px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all active:scale-95 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <Share2 size={12} />
            <span>Shared</span>
          </button>
        </div>

        {/* Sub-switcher for multiple company vaults if present */}
        {!isPersonal && companyVaults.length > 1 && (
          <div className="flex items-center justify-between text-[11px] bg-slate-100/80 dark:bg-slate-900/70 py-1 px-2.5 rounded-lg">
            <span className="text-slate-500 dark:text-slate-400 font-semibold">Workspace Vault:</span>
            <select
              value={selectedVault?.id || ''}
              onChange={(e) => {
                const v = companyVaults.find((vault) => vault.id === e.target.value);
                if (v) {
                  hapticLight();
                  onSelectVault?.(v);
                }
              }}
              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-transparent border-none p-0 outline-none cursor-pointer max-w-[190px] truncate"
            >
              {companyVaults.map((v) => (
                <option
                  key={v.id}
                  value={v.id}
                  className="text-slate-900 bg-white dark:bg-slate-900 dark:text-white"
                >
                  {v.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Unified Search + Icon-Only Filter */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search credentials, cards, notes..."
              className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-cyan-400/50 transition"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-white"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              hapticLight();
              setShowFilterMenu((prev) => !prev);
            }}
            className={`w-10 h-10 rounded-xl border flex items-center justify-center transition shrink-0 relative ${
              selectedFilter !== 'ALL' || showFilterMenu
                ? 'bg-gradient-to-r from-indigo-500 to-cyan-500 text-white border-transparent shadow-lg shadow-indigo-500/25'
                : 'bg-slate-100 dark:bg-white/[0.06] border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Filter by item type"
            aria-label="Filter by item type"
          >
            <SlidersHorizontal size={15} />
            {selectedFilter !== 'ALL' && !showFilterMenu && (
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-white" />
            )}
          </button>
        </div>

        {/* Full-Width Dark Glass Folder Selector */}
        {folders.length > 0 && (
          <button
            type="button"
            onClick={() => {
              hapticLight();
              setShowFolderPicker(true);
            }}
            className="w-full px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 flex items-center justify-between text-xs font-semibold active:scale-[0.99] transition"
          >
              <Folder size={12} />
              <span className="max-w-[140px] truncate">
                {activeFolder ? activeFolder.name : 'All Folders'}
              </span>
              <ChevronDown size={12} />
            </button>
          )}

          {showFilterMenu && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {CATEGORIES.map((cat) => {
                const active = selectedFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      hapticLight();
                      if (cat.id === 'SHARED') {
                        onOpenSharedWithMe?.();
                      } else {
                        setSelectedFilter(cat.id);
                      }
                      setShowFilterMenu(false);
                    }}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap transition flex items-center gap-1 shrink-0 ${
                      active
                        ? 'bg-gradient-to-r from-indigo-500 to-cyan-500 text-white shadow-xs'
                        : 'bg-white/[0.06] text-slate-300 border border-white/10 hover:text-white'
                    }`}
                  >
                    {cat.icon && <cat.icon size={11} />}
                    <span>{cat.id === 'ALL' ? `All (${passwords.length})` : cat.label}</span>
                  </button>
                );
              })}
            </div>
          )}
      </div>

      {/* Item List */}
      <div className="flex-1 px-4 py-3 space-y-2.5 pb-32">
        {/* Active Folder Banner */}
        {activeFolder && (
          <div className="p-2.5 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/60 flex items-center justify-between gap-2 animate-fadeIn mb-1 shadow-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Folder size={14} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] uppercase font-bold text-indigo-600 dark:text-indigo-400">
                    Folder
                  </span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-100 dark:bg-indigo-900/60 font-bold text-indigo-700 dark:text-indigo-300">
                    {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <h3 className="text-xs font-black text-slate-900 dark:text-white truncate">
                  {activeFolder.name}
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {!isPersonal && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      hapticLight();
                      onOpenFolderMembers?.(activeFolder);
                    }}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center gap-1 text-[10px] font-bold active:scale-95 transition shadow-xs"
                    title="Folder Members"
                  >
                    <Users size={11} />
                    <span>Members</span>
                  </button>
                  {canManageFolder(activeFolder) && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticLight();
                        onOpenShareFolder?.(activeFolder);
                      }}
                      className="px-2 py-1 rounded-lg bg-indigo-600 text-white flex items-center gap-1 text-[10px] font-bold shadow-xs active:scale-95 transition"
                      title="Share Folder"
                    >
                      <Share2 size={11} />
                      <span>Share</span>
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setActiveFolderId('ALL');
                }}
                className="w-6 h-6 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white flex items-center justify-center transition"
                title="Exit folder view"
                aria-label="Exit folder view"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Empty State */}
        {filtered.length === 0 ? (
          <div className="py-16 text-center space-y-2 text-slate-400">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-400 dark:text-slate-500 shadow-xs">
              <Search size={20} />
            </div>
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">No matching items</p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Try adjusting your folder, filter, or search query
            </p>
          </div>
        ) : (
          /* Clean Modern Credential Cards */
          filtered.map((item) => {
            const isAutofillOnly = item.canViewSecrets === false;
            return (
              <div
                key={item.id}
                onClick={() => {
                  hapticLight();
                  onOpenItem(item);
                }}
                className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800/80 hover:border-indigo-400 dark:hover:border-slate-700 flex items-center justify-between cursor-pointer active:scale-[0.99] transition shadow-xs hover:shadow-md"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <ItemServiceIcon name={item.name} type={item.type} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                        {item.name}
                      </h4>
                      {isAutofillOnly ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70 text-[9px] font-bold shrink-0">
                          <Lock size={9} />
                          <span>Autofill Only</span>
                        </span>
                      ) : (
                        item.isSensitive && (
                          <Lock size={11} className="text-amber-500 dark:text-amber-400 shrink-0" />
                        )
                      )}
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                      {item.login || item.folder?.name || item.type || 'Login'}
                    </p>

                    {activeFolderId === 'ALL' && item.folder?.name && item.login && (
                      <div className="mt-1">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 max-w-[180px] truncate">
                          <Folder size={9} className="shrink-0 text-slate-400" />
                          <span className="truncate">{item.folder.name}</span>
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-2">
                  {!isAutofillOnly && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        hapticMedium();
                        onQuickCopy(item);
                      }}
                      className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-indigo-50 dark:bg-slate-800 dark:hover:bg-indigo-950/60 text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 flex items-center justify-center border border-slate-200/80 dark:border-slate-800 active:scale-90 transition"
                      title="Copy"
                      aria-label="Copy"
                    >
                      <Copy size={13} />
                    </button>
                  )}
                  <ChevronRight size={16} className="text-slate-400 dark:text-slate-500" />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Thumb-Friendly Floating "+ New" Action Button */}
      {canAddItem && (
        <button
          type="button"
          onClick={() => {
            hapticMedium();
            onAddNewItem?.();
          }}
          className="fixed bottom-24 right-4 z-30 h-11 px-4 rounded-2xl bg-gradient-to-r from-indigo-500 to-cyan-500 hover:from-indigo-400 hover:to-cyan-400 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg shadow-indigo-500/35 border border-white/20 active:scale-95 transition"
          title="Add New Item"
          aria-label="Add New Item"
        >
          <Plus size={16} />
          <span>New</span>
        </button>
      )}

      {/* Searchable Folder Picker Bottom Sheet */}
      {showFolderPicker && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end justify-center animate-fadeIn"
          onClick={closeFolderPicker}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col max-h-[78vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag Handle */}
            <div className="flex justify-center pt-2.5 pb-1">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            {/* Sheet Header */}
            <div className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">Select Folder</h3>
              <div className="flex items-center gap-2">
                {canCreateOrManageFolders && (
                  <button
                    type="button"
                    onClick={() => {
                      hapticLight();
                      closeFolderPicker();
                      onOpenFolderManager?.();
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold inline-flex items-center gap-1 active:scale-95 transition"
                  >
                    <Plus size={12} />
                    <span>New Folder</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeFolderPicker}
                  className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center"
                  aria-label="Close folder picker"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Folder Search */}
            <div className="px-4 pt-3 pb-2">
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                />
                <input
                  type="text"
                  value={folderSearch}
                  onChange={(e) => setFolderSearch(e.target.value)}
                  placeholder={`Search ${folders.length} folders...`}
                  className="w-full pl-9 pr-8 py-2 rounded-xl bg-slate-100/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-indigo-500 transition"
                />
                {folderSearch && (
                  <button
                    type="button"
                    onClick={() => setFolderSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                    aria-label="Clear folder search"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Folder Rows */}
            <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-1.5">
              {!folderSearch.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    hapticLight();
                    setActiveFolderId('ALL');
                    closeFolderPicker();
                  }}
                  className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-2 text-left transition ${
                    activeFolderId === 'ALL'
                      ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700'
                      : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shrink-0">
                      <Folder size={14} />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">All Folders</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {passwords.length} {passwords.length === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                  </div>
                  {activeFolderId === 'ALL' && (
                    <Check size={16} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                  )}
                </button>
              )}

              {filteredFolders.length === 0 ? (
                <p className="text-center text-xs text-slate-400 py-8">No matching folders</p>
              ) : (
                filteredFolders.map((f) => {
                  const selected = activeFolderId === f.id;
                  const count = folderCounts.get(f.id) || 0;
                  return (
                    <div
                      key={f.id}
                      onClick={() => {
                        hapticLight();
                        setActiveFolderId(f.id);
                        closeFolderPicker();
                      }}
                      className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                        selected
                          ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700'
                          : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            selected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          <Folder size={14} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 dark:text-white leading-snug break-words">
                            {f.name}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {count} {count === 1 ? 'item' : 'items'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {!isPersonal && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                hapticLight();
                                closeFolderPicker();
                                onOpenFolderMembers?.(f);
                              }}
                              className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center"
                              title="Folder Members"
                              aria-label="Folder Members"
                            >
                              <Users size={12} />
                            </button>
                            {canManageFolder(f) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  hapticLight();
                                  closeFolderPicker();
                                  onOpenShareFolder?.(f);
                                }}
                                className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center"
                                title="Share Folder"
                                aria-label="Share Folder"
                              >
                                <Share2 size={12} />
                              </button>
                            )}
                          </>
                        )}
                        {selected && (
                          <Check size={16} className="text-indigo-600 dark:text-indigo-400 ml-0.5" />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
