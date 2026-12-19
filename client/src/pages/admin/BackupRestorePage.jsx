import { useEffect, useState } from 'react';
import { Archive, Download, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import AppLayout from '../../components/layout/AppLayout';
import api from '../../services/api';
import BackupRestoreModal from '../../components/admin/BackupRestoreModal';

export default function BackupRestorePage() {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState('backup');

  const fetchHistory = async () => {
    setLoading(true);
    try {
      const res = await api.get('/backup/history');
      setHistory(res.data?.history || []);
    } catch {
      setHistory([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, []);

  const openModal = (tab) => {
    setModalTab(tab);
    setModalOpen(true);
  };

  return (
    <AppLayout>
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Archive size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-[var(--text-primary)]">Backup &amp; Restore</h1>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400">
                Zero-Knowledge .vbx
              </span>
            </div>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5">
              Create encrypted organization snapshots protected by a 256-bit Restore Token and review backup/restore history.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => openModal('backup')}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm transition cursor-pointer"
          >
            <Download size={14} />
            <span>Create Backup</span>
          </button>
          <button
            type="button"
            onClick={() => openModal('restore')}
            className="px-4 py-2.5 rounded-xl bg-[var(--bg-input)] hover:bg-[var(--bg-hover)] border border-[var(--border-primary)] text-[var(--text-primary)] text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer"
          >
            <RotateCcw size={14} />
            <span>Restore from Token</span>
          </button>
        </div>
      </div>

      {/* Backup & Restore History Table */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-primary)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-sm font-bold text-[var(--text-primary)]">Backup &amp; Restore History</h2>
          </div>
          <button
            type="button"
            onClick={fetchHistory}
            className="px-3 py-1.5 rounded-lg border border-[var(--border-primary)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-primary)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] bg-[var(--bg-input)]">
                <th className="px-5 py-3">Event</th>
                <th className="px-5 py-3">Taken By</th>
                <th className="px-5 py-3">Date &amp; Time</th>
                <th className="px-5 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-secondary)] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-5 py-10 text-center text-[var(--text-muted)]">
                    Loading backup &amp; restore history...
                  </td>
                </tr>
              ) : history.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-10 text-center text-[var(--text-muted)]">
                    No backup or restore events recorded yet.
                  </td>
                </tr>
              ) : (
                history.map((log) => {
                  const isRestore = log.action === 'IMPORT_PASSWORDS';
                  const meta = log.metadata || {};
                  return (
                    <tr key={log.id} className="hover:bg-[var(--bg-hover)] transition-colors">
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                            isRestore
                              ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {isRestore ? <RotateCcw size={12} /> : <Download size={12} />}
                          {isRestore ? 'Backup Restored' : 'Backup Created'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-semibold text-[var(--text-primary)]">
                          {log.user?.fullName || 'Super Admin'}
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {log.user?.email || meta.exportedBy || '—'}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[var(--text-secondary)]">
                        {meta.companyVaultCount !== undefined
                          ? `${meta.companyVaultCount} company vault(s), ${meta.companyItemCount || 0} company item(s), ${meta.personalItemCount || 0} personal item(s)`
                          : meta.name || 'Full Organization Backup (.vbx)'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <BackupRestoreModal
        open={modalOpen}
        initialTab={modalTab}
        onClose={() => {
          setModalOpen(false);
          fetchHistory();
        }}
        onRestored={() => fetchHistory()}
      />
    </div>
    </AppLayout>
  );
}
