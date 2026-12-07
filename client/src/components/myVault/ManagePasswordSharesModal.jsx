import { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import api from '../../services/api';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import {
  getShareAccessMeta,
  getShareAccessOptions,
  isPersonalVaultItem,
} from '../../utils/shareAccessLevels';
import { showToast } from '../../utils/toast';

function ManagePasswordSharesModal({
  open,
  password,
  isPersonalVault,
  onClose,
  onRemoveShare,
}) {
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(false);
  const [updatingShareId, setUpdatingShareId] = useState(null);
  const isPersonal = isPersonalVault ?? isPersonalVaultItem(password);
  const accessOptions = getShareAccessOptions(isPersonal);

  useEffect(() => {
    if (!open || !password?.id) return;

    const fetchShares = async () => {
      try {
        setLoading(true);
        let res;
        try {
          res = await api.get(`/password-shares/${password.id}/shares`);
        } catch {
          res = await api.get(`/my-vault/passwords/${password.id}/shares`);
        }
        setShares(res.data || []);
      } catch (error) {
        console.error('Fetch password shares error:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchShares();
  }, [open, password]);

  const handleRemove = async (shareId) => {
    try {
      if (onRemoveShare) {
        await onRemoveShare(shareId);
      } else {
        await api.delete(`/password-shares/${shareId}`);
      }
      setShares((prev) => prev.filter((item) => item.id !== shareId));
    } catch (err) {
      console.error('Failed to remove share:', err);
    }
  };

  const handleUpdateAccess = async (share, accessLevel) => {
    if (!share?.id || share.accessLevel === accessLevel) return;
    try {
      setUpdatingShareId(share.id);
      const res = await api.patch(`/password-shares/${share.id}`, { accessLevel });
      setShares((prev) =>
        prev.map((item) =>
          item.id === share.id ? { ...item, ...(res.data || {}), accessLevel } : item
        )
      );
      showToast(
        `Updated access to ${getShareAccessMeta(accessLevel, { isPersonal }).shortLabel}`,
        'success'
      );
    } catch (err) {
      console.error('Failed to update share permission:', err);
      showToast(err.response?.data?.message || 'Failed to update share permission', 'error');
    } finally {
      setUpdatingShareId(null);
    }
  };

  if (!open) return null;

  return (
    <ModalPortal open={open} onClose={onClose}>
      <ModalBackdrop onClose={onClose}>
        <div
          className="w-full max-w-md bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 my-auto"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Manage Access</h2>

          <button onClick={onClose} className="text-slate-500 dark:text-slate-400">
            <X size={20} />
          </button>
        </div>

        <div className="rounded-xl bg-slate-50 p-4 mb-4 dark:bg-slate-700">
          <p className="text-xs text-slate-500 dark:text-slate-400">Password</p>
          <p className="font-semibold text-slate-900 dark:text-slate-100">{password?.name}</p>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading shared users...</p>
        ) : shares.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No users have access.</p>
        ) : (
          <div className="space-y-3">
            {shares.map((share) => {
              const rawAccess = share.accessLevel || 'READ_ONLY';
              const shareAccess =
                isPersonal && ['FULL_ACCESS', 'READ_WRITE'].includes(rawAccess)
                  ? 'READ_ONLY'
                  : rawAccess;
              const meta = getShareAccessMeta(shareAccess, { isPersonal });
              return (
                <div
                  key={share.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-600"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {share.sharedWith?.fullName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {share.sharedWith?.email}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={shareAccess}
                      disabled={updatingShareId === share.id}
                      onChange={(e) => handleUpdateAccess(share, e.target.value)}
                      aria-label={`Change access level for ${share.sharedWith?.fullName || 'user'}`}
                      className={`text-xs font-semibold px-2.5 py-1.5 rounded-lg border outline-none cursor-pointer disabled:opacity-60 ${meta.badgeClass}`}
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
                    <button
                      onClick={() => handleRemove(share.id)}
                      className="p-2 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-400 dark:hover:bg-red-900/40"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default ManagePasswordSharesModal;