import { useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { Lock, LockKeyhole, Search, SearchX, ArrowLeft, ChevronRight } from 'lucide-react';
import ItemTypeBadge from './ItemTypeBadge';
import ItemDetailsPanel from './ItemDetailsPanel';
import ItemServiceIcon from '../common/ItemServiceIcon';
import { hapticLight } from '../../utils/haptics';
import { getItemTypeMeta } from '../../utils/itemTypes';
import { formatDisplaySubtitle } from '../../utils/displayMeta';

function MyVaultPasswordWorkspace({
  loading,
  passwords,
  selectedPasswordId,
  onSelectPassword,
  onSharePassword,
  onEditPassword,
  onDeletePassword,
  onManageShares,
  onTransferToCompany,
  onAddChild,
}) {
  const { user, sessionMasterPassword } = useSelector((state) => state.auth);
  const [search, setSearch] = useState('');

  const filteredPasswords = useMemo(() => {
    const value = search.toLowerCase();
    return passwords.filter(
      (item) =>
        item.name?.toLowerCase().includes(value) ||
        item.login?.toLowerCase().includes(value) ||
        item.url?.toLowerCase().includes(value)
    );
  }, [passwords, search]);

  const groupedPasswords = useMemo(() => {
    const byId = new Map(passwords.map((p) => [p.id, p]));
    return Object.values(
      filteredPasswords.reduce((acc, item) => {
        const parentItem = item.parentId ? byId.get(item.parentId) : null;
        const baseName = (parentItem?.name || item.name || 'Untitled').trim();
        const key = baseName.toLowerCase();

        if (!acc[key]) {
          acc[key] = {
            name: baseName,
            items: [],
          };
        }

        acc[key].items.push(item);
        return acc;
      }, {})
    );
  }, [filteredPasswords, passwords]);

  const selectedGroup = useMemo(() => {
    if (!selectedPasswordId) return null;
    return (
      groupedPasswords.find((group) =>
        group.items.some((item) => item.id === selectedPasswordId)
      ) || null
    );
  }, [groupedPasswords, selectedPasswordId]);

  const selectedPassword = useMemo(() => {
    if (!selectedGroup) return null;
    return (
      selectedGroup.items.find((item) => item.id === selectedPasswordId) ||
      selectedGroup.items[0] ||
      null
    );
  }, [selectedGroup, selectedPasswordId]);

  const selectedGroupItems = selectedGroup?.items || [];

  const handleSelect = (id) => {
    hapticLight();
    onSelectPassword(id);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 min-h-[600px] h-full overflow-hidden shadow-sm dark:bg-slate-800 dark:border-slate-700">
      {loading ? (
        <div className="p-5 space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-slate-100 animate-pulse dark:bg-slate-700" />
          ))}
        </div>
      ) : passwords.length === 0 ? (
        <div className="h-full min-h-[600px] flex flex-col items-center justify-center gap-3 text-slate-400 dark:text-slate-500">
          <div className="h-16 w-16 rounded-2xl bg-indigo-50 dark:bg-indigo-900/20 flex items-center justify-center">
            <LockKeyhole size={28} className="text-indigo-400 dark:text-indigo-400" />
          </div>
          <p className="text-lg font-semibold text-slate-700 dark:text-slate-300">No items yet</p>
          <p className="text-sm">Add your first login, card, or secure note to get started</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[280px_1fr] 2xl:grid-cols-[320px_1fr] min-h-[500px] lg:min-h-[600px] divide-y xl:divide-y-0 xl:divide-x divide-slate-200 dark:divide-slate-700 min-w-0">
          {/* Left Side */}
          <div className={`p-3 sm:p-4 bg-slate-50/50 dark:bg-slate-800/50 min-w-0 ${selectedPasswordId ? 'hidden xl:block' : 'block'}`}>
            <div className="relative mb-3">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search items..."
                className="w-full h-9 border border-slate-300 rounded-xl pl-8.5 pr-3 text-xs sm:text-sm outline-none bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600"
              />
            </div>

            <div className="flex items-center justify-between mb-2 px-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              <div className="flex items-center gap-1.5 min-w-0">
                <span>NAME</span>
                <span className="text-slate-400 dark:text-slate-500 font-semibold normal-case">
                  ({groupedPasswords.length})
                </span>
              </div>
            </div>

            {groupedPasswords.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-slate-400 dark:text-slate-500">
                <SearchX size={22} />
                <p className="text-sm">No matching items</p>
              </div>
            ) : (
              <div className="space-y-2">
                {groupedPasswords.map((group) => {
                  const firstItem = group.items[0];
                  const meta = getItemTypeMeta(firstItem?.type);
                  const active = selectedGroup?.name === group.name;

                  return (
                    <button
                      key={group.name}
                      onClick={() => handleSelect(firstItem.id)}
                      className={`w-full text-left rounded-2xl border p-3 transition-all active:scale-[0.99] flex items-center gap-3 min-w-0 ${
                        active
                          ? 'bg-indigo-50/90 border-indigo-300 shadow-sm ring-1 ring-indigo-400/20 dark:bg-indigo-950/40 dark:border-indigo-600 dark:ring-indigo-500/20'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-800 dark:border-slate-700/80 dark:hover:border-slate-600 dark:hover:bg-slate-750/70 shadow-2xs'
                      }`}
                    >
                      <ItemServiceIcon name={group.name} type={firstItem?.type} size="md" />

                      <div className="flex-1 min-w-0">
                        {/* Line 1: Name + Lock + TypeBadge */}
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h3 className="font-bold text-slate-900 truncate tracking-tight dark:text-slate-100 text-sm">
                              {group.name}
                            </h3>
                            {firstItem?.isSensitive && (
                              <Lock size={11} className="text-emerald-600 shrink-0 dark:text-emerald-400" />
                            )}
                          </div>
                          <ItemTypeBadge type={firstItem?.type} size="xs" />
                        </div>

                        {/* Line 2: Full email/account without truncation */}
                        <div className="mt-1 min-w-0">
                          <p className="text-xs text-slate-500 font-medium truncate dark:text-slate-400 min-w-0">
                            {group.items.length > 1
                              ? `${group.items.length} accounts`
                              : formatDisplaySubtitle(firstItem?.type, firstItem) || meta.label}
                          </p>
                        </div>
                      </div>

                      <ChevronRight size={15} className={`shrink-0 transition-colors ${active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-300 dark:text-slate-600'}`} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Side */}
          <div className={`p-4 sm:p-6 lg:p-8 min-w-0 ${!selectedPasswordId ? 'hidden xl:block' : 'block'}`}>
            <button
              type="button"
              onClick={() => onSelectPassword(null)}
              className="xl:hidden inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 mb-4 py-1.5 px-3 rounded-xl bg-indigo-50/70 hover:bg-indigo-100 dark:bg-indigo-900/30 dark:hover:bg-indigo-900/50 transition border border-indigo-100 dark:border-indigo-800 cursor-pointer"
            >
              <ArrowLeft size={14} />
              Back to items
            </button>
            {!selectedPassword ? (
              <div className="h-full min-h-[460px] flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 text-center">
                <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-3 shadow-sm">
                  <Lock size={26} />
                </div>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100 mb-1">
                  No item selected
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm">
                  Select an item from the list to view its credentials, secrets, and details.
                </p>
              </div>
            ) : (
              <>
                <ItemDetailsPanel
                  item={selectedPassword}
                  groupItems={selectedGroupItems}
                  onAddChild={() => onAddChild(selectedPassword)}
                  onShare={onSharePassword}
                  onEdit={onEditPassword}
                  onDelete={onDeletePassword}
                  onManageShares={onManageShares}
                  onTransferToCompany={onTransferToCompany}
                  user={user}
                  sessionMasterPassword={sessionMasterPassword}
                  samples={passwords.map((item) => item.encryptedPassword)}
                />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default MyVaultPasswordWorkspace;
