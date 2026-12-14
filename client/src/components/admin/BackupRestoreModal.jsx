import { useState } from 'react';
import { useSelector } from 'react-redux';
import {
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileKey2,
  KeyRound,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import api from '../../services/api';
import { decryptPrivateKey, verifyMasterPasswordLocally } from '../../utils/crypto';
import {
  decryptBackupWithToken,
  decryptExportedBackupData,
  encryptBackupWithToken,
  generateRestoreToken,
  prepareRestorePayload,
} from '../../utils/backupService';
import { showToast } from '../../utils/toast';

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function BackupRestoreModal({ open, initialTab = 'backup', onClose, onRestored }) {
  const { user, token, sessionMasterPassword } = useSelector((state) => state.auth);
  const [activeTab, setActiveTab] = useState(initialTab);
  const [masterPassword, setMasterPassword] = useState('');
  const [error, setError] = useState('');

  // Backup state
  const [backupSections, setBackupSections] = useState({
    companyVaults: true,
    personalVault: true,
    allPersonalVaults: true,
    departments: true,
    systemSettings: true,
    activityLogs: true,
  });
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [generatedToken, setGeneratedToken] = useState('');
  const [vbxOutput, setVbxOutput] = useState('');
  const [backupSummary, setBackupSummary] = useState(null);
  const [tokenCopied, setTokenCopied] = useState(false);

  // Restore state
  const [vbxFileText, setVbxFileText] = useState('');
  const [vbxFileName, setVbxFileName] = useState('');
  const [restoreTokenInput, setRestoreTokenInput] = useState('');
  const [decryptedPreview, setDecryptedPreview] = useState(null);
  const [restoreSections, setRestoreSections] = useState({
    companyVaults: true,
    personalVault: true,
    allPersonalVaults: true,
    departments: true,
    systemSettings: true,
  });
  const [restoreMode, setRestoreMode] = useState('merge');
  const [verifying, setVerifying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState(null);

  if (!open) return null;

  const effectiveMasterPw = masterPassword || sessionMasterPassword || '';

  const resetAll = () => {
    setError('');
    setMasterPassword('');
    setGeneratedToken('');
    setVbxOutput('');
    setBackupSummary(null);
    setTokenCopied(false);
    setVbxFileText('');
    setVbxFileName('');
    setRestoreTokenInput('');
    setDecryptedPreview(null);
    setRestoreResult(null);
    setProgress({ done: 0, total: 0 });
    onClose();
  };

  const resolveUserCrypto = async (pw) => {
    if (!pw) {
      throw new Error('Please enter your Master Password to unlock encryption keys.');
    }
    const authHeaders = { headers: { Authorization: `Bearer ${token}` } };
    const verified = await verifyMasterPasswordLocally(pw, user?.encryptionSalt);
    if (!verified) {
      await api.post('/auth/verify-master-password', { masterPassword: pw }, authHeaders);
    }

    let privateKeyJwk = null;
    let publicKeyJwk = null;
    let kpSalt = user?.encryptionSalt;
    try {
      const kpRes = await api.get('/keypair', authHeaders);
      if (kpRes.data?.encryptedPrivateKey) {
        kpSalt = kpRes.data.salt || user?.encryptionSalt;
        privateKeyJwk = await decryptPrivateKey(kpRes.data.encryptedPrivateKey, pw, kpSalt);
        publicKeyJwk = kpRes.data.publicKey || null;
      }
    } catch {
      // Optional if keypair not present
    }
    return { privateKeyJwk, publicKeyJwk, encryptionSalt: kpSalt };
  };

  const handleCreateBackup = async () => {
    setError('');
    setCreating(true);
    setProgress({ done: 0, total: 0 });

    try {
      const { privateKeyJwk, encryptionSalt } = await resolveUserCrypto(effectiveMasterPw);
      const res = await api.get('/backup/export', {
        headers: { Authorization: `Bearer ${token}` },
      });

      const raw = res.data;
      const filteredRaw = {
        ...raw,
        companyVaults: backupSections.companyVaults ? raw.companyVaults : [],
        personalVault: backupSections.personalVault ? raw.personalVault : null,
        allPersonalVaults: backupSections.allPersonalVaults ? raw.allPersonalVaults : [],
        departments: backupSections.departments ? raw.departments : [],
        systemSettings: backupSections.systemSettings ? raw.systemSettings : null,
        activityLogs: backupSections.activityLogs ? raw.activityLogs : [],
        loginActivities: backupSections.activityLogs ? raw.loginActivities : [],
      };

      const decrypted = await decryptExportedBackupData(
        filteredRaw,
        {
          masterPassword: effectiveMasterPw,
          encryptionSalt,
          userId: user?.id,
          privateKeyJwk,
        },
        (done, total) => setProgress({ done, total })
      );

      const summary = {
        companyVaults: decrypted.companyVaults.length,
        folders: decrypted.companyVaults.reduce((s, v) => s + (v.folders?.length || 0), 0),
        companyItems: decrypted.companyVaults.reduce((s, v) => s + (v.passwords?.length || 0), 0),
        personalItems: decrypted.personalVault?.passwords?.length || 0,
        departments: decrypted.departments.length,
        hasSystemSettings: Boolean(decrypted.systemSettings),
        activityLogs: decrypted.activityLogs.length,
      };

      const restoreTok = generateRestoreToken();
      const encryptedVbx = await encryptBackupWithToken(decrypted, restoreTok, summary);

      setGeneratedToken(restoreTok);
      setVbxOutput(encryptedVbx);
      setBackupSummary(summary);
      showToast('Encrypted backup (.vbx) & Restore Token generated!');
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Failed to generate backup');
    } finally {
      setCreating(false);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVbxFileName(file.name);
    setDecryptedPreview(null);
    setRestoreResult(null);
    setError('');
    const reader = new FileReader();
    reader.onload = (ev) => {
      setVbxFileText(String(ev.target?.result || ''));
    };
    reader.readAsText(file);
  };

  const handleVerifyPreview = async () => {
    setError('');
    setRestoreResult(null);
    if (!vbxFileText) {
      setError('Please upload a .vbx backup file first.');
      return;
    }
    if (!restoreTokenInput.trim()) {
      setError('Please enter the Restore Token for this backup.');
      return;
    }

    setVerifying(true);
    try {
      const decrypted = await decryptBackupWithToken(vbxFileText, restoreTokenInput.trim());
      setDecryptedPreview(decrypted);
      showToast('Restore Token verified — backup preview ready');
    } catch (err) {
      setDecryptedPreview(null);
      setError(err.message || 'Invalid Restore Token');
    } finally {
      setVerifying(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!decryptedPreview) return;
    setError('');
    setRestoring(true);
    setProgress({ done: 0, total: 0 });

    try {
      const { publicKeyJwk, encryptionSalt } = await resolveUserCrypto(effectiveMasterPw);

      // Fetch current workspace users so we can re-wrap keys for active recipients
      let activeUsers = decryptedPreview.users || [];
      try {
        const exportMeta = await api.get('/backup/export', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (Array.isArray(exportMeta.data?.users)) {
          activeUsers = exportMeta.data.users;
        }
      } catch {
        // Fallback to backup user map
      }

      const payload = await prepareRestorePayload(
        decryptedPreview,
        restoreSections,
        {
          masterPassword: effectiveMasterPw,
          encryptionSalt,
          userId: user?.id,
          myPublicKeyJwk: publicKeyJwk,
          activeUsers,
        },
        (done, total) => setProgress({ done, total })
      );

      const res = await api.post(
        '/backup/restore',
        { mode: restoreMode, ...payload },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setRestoreResult(res.data?.stats || {});
      showToast('Backup restored successfully!');
      onRestored?.();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Restore failed');
    } finally {
      setRestoring(false);
    }
  };

  const dateTag = new Date().toISOString().slice(0, 10);

  return (
    <ModalPortal open={open} onClose={resetAll}>
      <ModalBackdrop onClose={resetAll}>
        <div
          className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden my-auto max-h-[92vh] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <Archive size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Full Organization Backup &amp; Restore
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Zero-knowledge encrypted <code className="font-mono">.vbx</code> snapshot protected by a 256-bit Restore Token
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={resetAll}
              className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center"
            >
              <X size={16} />
            </button>
          </div>

          {/* Tabs */}
          <div className="px-6 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('backup');
                setError('');
              }}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                activeTab === 'backup'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Download size={14} />
              <span>Create Backup</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('restore');
                setError('');
              }}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                activeTab === 'restore'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Upload size={14} />
              <span>Restore from Token</span>
            </button>
          </div>

          {/* Body */}
          <div className="p-6 overflow-y-auto space-y-4">
            {error && (
              <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <ShieldAlert size={16} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Master Password Input (if not cached in session) */}
            {!sessionMasterPassword && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Confirm Master Password
                </label>
                <div className="relative">
                  <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    value={masterPassword}
                    onChange={(e) => setMasterPassword(e.target.value)}
                    placeholder="Enter your Master Password to decrypt/re-wrap keys..."
                    className="w-full h-10 pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            {activeTab === 'backup' && (
              <div className="space-y-4">
                {!generatedToken ? (
                  <>
                    <div>
                      <p className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                        Select what to include in your encrypted backup:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        {[
                          { key: 'companyVaults', label: 'Company Vaults, Folders & Shares' },
                          { key: 'personalVault', label: 'My Personal Vault & Folders' },
                          { key: 'allPersonalVaults', label: "All Users' Personal Vaults (Encrypted)" },
                          { key: 'departments', label: 'Departments & Member Hierarchy' },
                          { key: 'systemSettings', label: 'System Settings & Policies' },
                          { key: 'activityLogs', label: 'Activity Logs & Login History' },
                        ].map((opt) => (
                          <label
                            key={opt.key}
                            className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={backupSections[opt.key]}
                              onChange={(e) =>
                                setBackupSections((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                              }
                              className="h-4 w-4 accent-indigo-600 rounded"
                            />
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {opt.label}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60 p-3.5 text-[11px] text-indigo-800 dark:text-indigo-200 flex items-start gap-2.5">
                      <ShieldCheck size={16} className="shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-400" />
                      <span>
                        Vaultix will decrypt selected items locally in your browser, generate a <strong>256-bit Restore Token</strong>, and encrypt the entire bundle with AES-256-GCM into a <code className="font-mono">.vbx</code> file. Other employees&apos; Personal Vaults are never included.
                      </span>
                    </div>

                    {creating && progress.total > 0 && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                        <Loader2 size={14} className="animate-spin text-indigo-600" />
                        <span>
                          Decrypting &amp; packaging {progress.done} / {progress.total} items...
                        </span>
                      </div>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={handleCreateBackup}
                        disabled={creating}
                        className="h-10 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm disabled:opacity-50 transition"
                      >
                        {creating ? <Loader2 size={15} className="animate-spin" /> : <FileKey2 size={15} />}
                        <span>{creating ? 'Generating Encrypted Backup...' : 'Generate Backup & Restore Token'}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
                        <CheckCircle2 size={18} />
                        <span>Encrypted Backup Ready!</span>
                      </div>
                      {backupSummary && (
                        <p className="text-xs text-emerald-700/90 dark:text-emerald-300/90">
                          Packaged {backupSummary.companyVaults} Company Vault(s), {backupSummary.folders} Folders,{' '}
                          {backupSummary.companyItems} Company items, {backupSummary.personalItems} Personal items,{' '}
                          {backupSummary.departments} Departments.
                        </p>
                      )}
                    </div>

                    {/* Generated 256-bit Restore Token */}
                    <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                          Your 256-Bit Restore Token (Save Now!)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(generatedToken);
                              setTokenCopied(true);
                              setTimeout(() => setTokenCopied(false), 2000);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-amber-800 dark:text-amber-200 inline-flex items-center gap-1"
                          >
                            {tokenCopied ? <Check size={12} /> : <Copy size={12} />}
                            <span>{tokenCopied ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(
                                `vaultix-restore-token-${dateTag}.txt`,
                                `VAULTIX BACKUP RESTORE TOKEN (${dateTag})\n\nToken:\n${generatedToken}\n\nKeep this token separate from your .vbx backup file.`
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-amber-800 dark:text-amber-200 inline-flex items-center gap-1"
                          >
                            <Download size={12} />
                            <span>Save .txt</span>
                          </button>
                        </div>
                      </div>
                      <p className="font-mono text-xs break-all bg-white dark:bg-slate-900 p-3 rounded-xl border border-amber-200 dark:border-amber-800 text-slate-900 dark:text-slate-100 select-all">
                        {generatedToken}
                      </p>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        This token is NOT stored on the server. Without it, the <code className="font-mono">.vbx</code> file cannot be decrypted.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setGeneratedToken('');
                          setVbxOutput('');
                          setBackupSummary(null);
                        }}
                        className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5"
                      >
                        <RotateCcw size={14} />
                        <span>New Backup</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => downloadTextFile(`vaultix-backup-${dateTag}.vbx`, vbxOutput)}
                        className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm transition"
                      >
                        <Download size={15} />
                        <span>Download Backup (.vbx)</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'restore' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    1. Upload Backup File (.vbx)
                  </label>
                  <input
                    type="file"
                    accept=".vbx,.json"
                    onChange={handleFileUpload}
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 dark:file:bg-indigo-950/60 dark:file:text-indigo-300 cursor-pointer"
                  />
                  {vbxFileName && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1">
                      Loaded: {vbxFileName}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    2. Enter Restore Token
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={restoreTokenInput}
                      onChange={(e) => setRestoreTokenInput(e.target.value)}
                      placeholder="VTX-BKUP-XXXXXXXX-XXXXXXXX-..."
                      className="flex-1 h-10 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyPreview}
                      disabled={verifying || !vbxFileText}
                      className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold disabled:opacity-50 shrink-0"
                    >
                      {verifying ? 'Verifying...' : 'Verify & Preview'}
                    </button>
                  </div>
                </div>

                {decryptedPreview && (
                  <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                        Backup Preview ({new Date(decryptedPreview.exportedAt).toLocaleString()})
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <span className="text-[10px] text-slate-400 block">Company Items</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {(decryptedPreview.companyVaults || []).reduce(
                            (s, v) => s + (v.passwords?.length || 0),
                            0
                          )}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <span className="text-[10px] text-slate-400 block">Personal Items</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {decryptedPreview.personalVault?.passwords?.length || 0}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <span className="text-[10px] text-slate-400 block">Departments</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {decryptedPreview.departments?.length || 0}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {[
                        { key: 'companyVaults', label: 'Restore Company Vaults & Shares' },
                        { key: 'personalVault', label: 'Restore My Personal Vault' },
                        { key: 'allPersonalVaults', label: "Restore All Users' Personal Vaults" },
                        { key: 'departments', label: 'Restore Departments' },
                        { key: 'systemSettings', label: 'Restore System Settings' },
                      ].map((opt) => (
                        <label key={opt.key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={restoreSections[opt.key]}
                            onChange={(e) =>
                              setRestoreSections((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                            }
                            className="h-4 w-4 accent-indigo-600 rounded"
                          />
                          <span className="font-medium text-slate-700 dark:text-slate-200">{opt.label}</span>
                        </label>
                      ))}
                    </div>

                    <div className="flex items-center gap-3 text-xs pt-1">
                      <span className="font-bold text-slate-700 dark:text-slate-300">Mode:</span>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="restoreMode"
                          checked={restoreMode === 'merge'}
                          onChange={() => setRestoreMode('merge')}
                        />
                        <span>Merge (Add Missing Only)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="restoreMode"
                          checked={restoreMode === 'overwrite'}
                          onChange={() => setRestoreMode('overwrite')}
                        />
                        <span>Overwrite Existing</span>
                      </label>
                    </div>

                    {restoring && progress.total > 0 && (
                      <div className="text-xs text-slate-500 flex items-center gap-2">
                        <Loader2 size={14} className="animate-spin text-indigo-600" />
                        <span>Re-encrypting {progress.done} / {progress.total} items...</span>
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={handleExecuteRestore}
                        disabled={restoring}
                        className="h-10 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
                      >
                        {restoring ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
                        <span>{restoring ? 'Restoring...' : 'Restore Selected Data'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {restoreResult && (
                  <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-4 text-xs text-emerald-800 dark:text-emerald-200 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 size={16} />
                      <span>Restore Complete</span>
                    </div>
                    <p>
                      Restored {restoreResult.foldersRestored || 0} folders, {restoreResult.companyItemsRestored || 0} company items, {restoreResult.personalItemsRestored || 0} personal items, {restoreResult.departmentsRestored || 0} departments.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}
