import { MoreHorizontal, Pencil, Share2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function FolderActionsMenu({
  folder,
  canManage,
  isSelected,
  onRename,
  onShare,
  onDelete,
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const dropdownRef = useRef(null);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e) => {
      if (
        btnRef.current?.contains(e.target) ||
        dropdownRef.current?.contains(e.target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleClose = () => setOpen(false);

    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
    };
  }, [open]);

  if (!canManage) return null;

  const toggleMenu = (e) => {
    e.stopPropagation();
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const menuHeight = 132;
      const openUpward = rect.bottom + menuHeight + 8 > window.innerHeight;
      setCoords({
        top: openUpward ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4,
        left: Math.max(8, rect.right - 160),
      });
    }
    setOpen((prev) => !prev);
  };

  return (
    <div className="relative shrink-0 flex items-center">
      <button
        ref={btnRef}
        type="button"
        onClick={toggleMenu}
        title="Folder actions"
        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
          isSelected
            ? 'text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-800/50'
            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
        }`}
      >
        <MoreHorizontal size={15} className="shrink-0" />
      </button>

      {open &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            className="fixed w-40 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl py-2 z-[9999]"
          >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onRename(folder);
            }}
            className="w-full text-left px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2"
          >
            <Pencil size={14} className="shrink-0" />
            Rename
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onShare(folder);
            }}
            className="w-full text-left px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2"
          >
            <Share2 size={14} className="shrink-0" />
            Share
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onDelete(folder);
            }}
            className="w-full text-left px-4 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center gap-2"
          >
            <Trash2 size={14} className="shrink-0" />
            Delete
          </button>
        </div>,
          document.body
        )}
    </div>
  );
}

export default FolderActionsMenu;