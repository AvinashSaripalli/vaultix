import { useState, useEffect } from 'react';
import { Edit2, Folder, FolderOpen, Layers, MoreHorizontal, Trash2, History } from 'lucide-react';
import { sortFoldersAsc } from '../../utils/sortFolders';

function MyVaultSidebar({
  folders,
  selectedFolderId,
  onSelectFolder,
  onEditFolder,
  onDeleteFolder,
  onViewHistory,
  trashOpen = false,
  trashCount = 0,
  onToggleTrash,
}) {
  const [openMenuId, setOpenMenuId] = useState(null);

  useEffect(() => {
    const handleClickOutside = () => setOpenMenuId(null);
    if (openMenuId) {
      window.addEventListener('click', handleClickOutside);
    }
    return () => window.removeEventListener('click', handleClickOutside);
  }, [openMenuId]);

  const toggleMenu = (e, folderId) => {
    e.stopPropagation();
    setOpenMenuId((prev) => (prev === folderId ? null : folderId));
  };

  const handleEdit = (e, folder) => {
    e.stopPropagation();
    setOpenMenuId(null);
    onEditFolder(folder);
  };

  const handleDelete = (e, folder) => {
    e.stopPropagation();
    setOpenMenuId(null);
    onDeleteFolder(folder);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-2.5 sm:p-3 lg:min-h-[600px] lg:h-full dark:bg-slate-800 dark:border-slate-700 shadow-sm flex flex-col min-w-0">
      <div className="px-1.5 sm:px-2 py-1 mb-1.5 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          Personal Folders
        </p>
      </div>

      <div className="flex flex-row lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-visible lg:overflow-y-auto flex-1 pb-1 lg:pb-0 scrollbar-thin">
        <button
          type="button"
          onClick={() => {
            onSelectFolder(null);
            setOpenMenuId(null);
          }}
          className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition text-left shrink-0 lg:w-full whitespace-nowrap ${
            !selectedFolderId && !trashOpen
              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300'
              : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-750'
          }`}
        >
          <Layers
            size={16}
            className={!selectedFolderId && !trashOpen ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}
          />
          <span>All Items</span>
        </button>

        {sortFoldersAsc(folders).map((folder) => {
          const isSelected = !trashOpen && selectedFolderId === folder.id;
          return (
            <div
              key={folder.id}
              onClick={() => {
                onSelectFolder(folder.id);
                setOpenMenuId(null);
              }}
              className={`relative group flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium transition cursor-pointer shrink-0 lg:w-full whitespace-nowrap ${
                isSelected
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-750'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0" title={folder.name}>
                {isSelected ? (
                  <FolderOpen size={16} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                ) : (
                  <Folder size={16} className="text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-300 shrink-0 transition-colors" />
                )}
                <span className="truncate max-w-[130px] lg:max-w-none">{folder.name}</span>
              </div>

              <button
                type="button"
                onClick={(e) => toggleMenu(e, folder.id)}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0 transition ml-1"
                title="Folder actions"
                aria-label={`Actions for folder ${folder.name}`}
              >
                <MoreHorizontal size={14} className="shrink-0" />
              </button>

              {openMenuId === folder.id && (
                <div
                  className="absolute left-0 lg:left-auto lg:right-2 top-10 z-30 w-36 bg-white border border-slate-200 rounded-xl shadow-xl py-1.5 dark:bg-slate-800 dark:border-slate-700 animate-slide-up"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={(e) => handleEdit(e, folder)}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700/60"
                  >
                    <Edit2 size={13} />
                    Rename
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuId(null);
                      onViewHistory?.(folder);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700/60"
                  >
                    <History size={13} />
                    History
                  </button>

                  <button
                    type="button"
                    onClick={(e) => handleDelete(e, folder)}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                  >
                    <Trash2 size={13} />
                    Delete
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {folders.length === 0 && (
          <div className="hidden lg:block px-3 py-6 text-center text-xs text-slate-400 dark:text-slate-500">
            No folders created yet.
          </div>
        )}

        {/* On mobile / tablet (< lg), Trash button right in the scrollable row */}
        <div className="lg:hidden shrink-0">
          <button
            type="button"
            onClick={() => {
              onToggleTrash?.();
              setOpenMenuId(null);
            }}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium transition whitespace-nowrap ${
              trashOpen
                ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300 font-semibold border border-rose-200/70 dark:border-rose-800/50'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-750 dark:hover:text-slate-200'
            }`}
            title="View deleted passwords in Trash"
          >
            <Trash2
              size={15}
              className={trashOpen ? 'text-rose-600 dark:text-rose-400 shrink-0' : 'text-slate-400 shrink-0'}
            />
            <span>Trash</span>
            {trashCount > 0 && (
              <span className="h-4 min-w-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold inline-flex items-center justify-center shrink-0">
                {trashCount > 99 ? '99+' : trashCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* On desktop (>= lg), Trash button pinned to bottom */}
      <div className="hidden lg:block pt-2 mt-auto border-t border-slate-100 dark:border-slate-700/60 shrink-0">
        <button
          type="button"
          onClick={() => {
            onToggleTrash?.();
            setOpenMenuId(null);
          }}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition text-left ${
            trashOpen
              ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300 font-semibold border border-rose-200/70 dark:border-rose-800/50'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-750 dark:hover:text-slate-200'
          }`}
          title="View deleted passwords in Trash"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Trash2
              size={17}
              className={trashOpen ? 'text-rose-600 dark:text-rose-400 shrink-0' : 'text-slate-400 shrink-0'}
            />
            <span className="truncate">Trash</span>
          </div>
          {trashCount > 0 && (
            <span className="h-5 min-w-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-bold inline-flex items-center justify-center shrink-0 shadow-sm">
              {trashCount > 99 ? '99+' : trashCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}

export default MyVaultSidebar;