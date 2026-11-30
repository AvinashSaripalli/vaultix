import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  Share2,
  X,
  Link2,
  Copy,
  Check,
  Clock,
  Flame,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import api from '../../services/api';
import ModalPortal, { ModalBackdrop } from '../common/ModalPortal';
import {
  generateItemAesKey,
  encryptValueWithAesKey,
  decryptTextWithAesKey,
  unwrapItemKey,
  decryptText,
  decryptFields,
  decryptFieldsWithAesKey,
  toPlainJwk,
} from '../../utils/crypto';
import {
  getMasterPassword,
  getSessionMasterPassword,
  getRsaPrivateKey,
} from '../../utils/secureSession';
import { secureCopyText } from '../../utils/clipboard';

function SharePasswordModal({
  open,
  password,
  loading,
  error,
  onClose,
  onSubmit,
  onManageShares,
}) {
  const authState = useSelector((state) => state.auth);
  const [activeTab, setActiveTab] = useState('user'); // 'user' | 'link'

  // User share state
  const [users, setUsers] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [fetchingUsers, setFetchingUsers] = useState(false);
  const [localError, setLocalError] = useState('');

  // Secure Link state
  const [linkExpiration, setLinkExpiration] = useState('24h'); // '1h', '24h', '7d'
  const [linkMaxViews, setLinkMaxViews] = useState('1'); // '1', '5', '100'
  const [generatingLink, setGeneratingLink] = useState(false);
  const [generatedLink, setGeneratedLink] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setGeneratedLink('');
      setLinkCopied(false);
      setLocalError('');
      setSelectedUserId('');
      return;
    }

    const fetchUsers = async () => {
      try {
        setFetchingUsers(true);
        setLocalError('');
        const response = await api.get('/users/shareable');
        setUsers(response.data || []);
      } catch (err) {
        setLocalError(err.response?.data?.message || 'Failed to fetch users');
      } finally {
        setFetchingUsers(false);
      }
    };

    fetchUsers();
  }, [open]);

  const handleClose = () => {
    setSelectedUserId('');
    setLocalError('');
    setGeneratedLink('');
    setLinkCopied(false);
    onClose();
  };

  const handleSubmit = () => {
    if (!selectedUserId) {
      setLocalError('Please select a user');
      return;
    }
    onSubmit(selectedUserId);
    setSelectedUserId('');
  };

  const decryptItemForLink = async () => {
    const masterPassword =
      getMasterPassword() ||
      getSessionMasterPassword() ||
      authState.sessionMasterPassword;
    const rawKey = getRsaPrivateKey() || authState.sessionRsaPrivateKey;
    let rsaPrivateKey = null;
    if (rawKey) {
      try {
        rsaPrivateKey = toPlainJwk(rawKey);
      } catch {
        rsaPrivateKey = null;
      }
    }
    const salt = authState.user?.encryptionSalt;

    let decPassword = '';
    let decNote = '';
    let decFields = null;

    if (password.myWrappedKey && rsaPrivateKey) {
      try {
        const aesKeyJwk = await unwrapItemKey(password.myWrappedKey, rsaPrivateKey);
        if (password.encryptedPassword) {
          decPassword = await decryptTextWithAesKey(password.encryptedPassword, aesKeyJwk);
        }
        if (password.encryptedNote) {
          decNote = await decryptTextWithAesKey(password.encryptedNote, aesKeyJwk);
        }
        if (password.encryptedFields) {
          decFields = await decryptFieldsWithAesKey(password.encryptedFields, aesKeyJwk);
        }
      } catch (err) {
        console.warn('unwrapItemKey failed during link creation, trying master password:', err);
      }
    }

    if (!decPassword && masterPassword && password.encryptedPassword) {
      decPassword = await decryptText(password.encryptedPassword, masterPassword, salt);
    }
    if (!decNote && masterPassword && password.encryptedNote) {
      decNote = await decryptText(password.encryptedNote, masterPassword, salt);
    }
    if (!decFields && masterPassword && password.encryptedFields) {
      decFields = await decryptFields(password.encryptedFields, masterPassword, salt);
    }

    return {
      name: password.name,
      login: password.login || '',
      password: decPassword || '',
      note: decNote || '',
      url: password.url || '',
      type: password.type || 'LOGIN',
      fields: decFields,
    };
  };

  const handleGenerateLink = async () => {
    try {
      setGeneratingLink(true);
      setLocalError('');

      const plainItem = await decryptItemForLink();
      const { aesKeyJwk } = await generateItemAesKey();
      const encryptedPayload = await encryptValueWithAesKey(JSON.stringify(plainItem), aesKeyJwk);

      let expHours = 24;
      if (linkExpiration === '1h') expHours = 1;
      if (linkExpiration === '7d') expHours = 24 * 7;
      const expiresAt = new Date(Date.now() + expHours * 60 * 60 * 1000).toISOString();

      const res = await api.post('/secure-links', {
        encryptedPayload,
        expiresAt,
        maxViews: Number(linkMaxViews) || 1,
        passwordId: password.id,
      });

      const fullUrl = `${window.location.origin}/send/${res.data.id}#${encodeURIComponent(JSON.stringify(aesKeyJwk))}`;
      setGeneratedLink(fullUrl);
    } catch (err) {
      console.error('Failed to generate secure link:', err);
      setLocalError(err.response?.data?.message || err.message || 'Failed to generate secure link');
    } finally {
      setGeneratingLink(false);
    }
  };

  const handleCopyLink = () => {
    if (!generatedLink) return;
    secureCopyText(generatedLink, 'Secure link copied to clipboard');
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

  if (!open) return null;

  return (
    <ModalPortal open={open} onClose={handleClose}>
      <ModalBackdrop onClose={handleClose} disableBackdropClick={true}>
        <div
          className="w-full max-w-md bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-6 my-auto"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Share2 size={20} className="text-indigo-600 dark:text-indigo-400" />
              <span>Share Password</span>
            </h2>

            <button
              onClick={handleClose}
              className="text-slate-400 hover:text-slate-600 dark:text-slate-400 dark:hover:text-slate-200 transition"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>

          {/* Tab Selector */}
          <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-700/60 rounded-xl mb-4 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setActiveTab('user');
                setLocalError('');
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                activeTab === 'user'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <UserCheck size={14} />
              <span>Team Member</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('link');
                setLocalError('');
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                activeTab === 'link'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Link2 size={14} />
              <span>Secure Link (Send)</span>
            </button>
          </div>

          {/* Item Preview Card */}
          <div className="rounded-xl bg-slate-50 p-3.5 mb-4 dark:bg-slate-750/70 border border-slate-150 dark:border-slate-700/80">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Target Item</p>
            <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm mt-0.5 truncate">
              {password?.name}
            </p>
            {password?.login && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {password.login}
              </p>
            )}
          </div>

          {(localError || error) && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 dark:bg-red-900/20 dark:border-red-800">
              <p className="text-xs text-red-600 dark:text-red-400">{localError || error}</p>
            </div>
          )}

          {/* TAB 1: User Direct Sharing */}
          {activeTab === 'user' && (
            <div>
              <div>
                <label className="text-xs font-semibold text-slate-700 mb-1.5 block dark:text-slate-300">
                  Select Recipient
                </label>

                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full border border-slate-300 bg-white text-slate-800 rounded-xl px-3.5 py-2.5 text-sm outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 focus:border-indigo-500 transition"
                >
                  <option value="">
                    {fetchingUsers ? 'Loading team members...' : 'Choose a team member'}
                  </option>

                  {users.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.fullName} {item.email ? `(${item.email})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mt-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-800/50 p-3">
                <div className="flex items-start gap-2 text-emerald-800 dark:text-emerald-300">
                  <ShieldCheck size={16} className="shrink-0 mt-0.5" />
                  <p className="text-[11px] leading-relaxed">
                    <strong>Zero-Knowledge E2EE:</strong> This item is re-wrapped with the recipient&apos;s public RSA key. They will only see this individual item in &ldquo;Shared with Me&rdquo; without gaining access to any other items in this folder or vault.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 mt-5">
                {onManageShares ? (
                  <button
                    type="button"
                    onClick={() => {
                      handleClose();
                      onManageShares();
                    }}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 transition"
                  >
                    Manage active shares &rarr;
                  </button>
                ) : <div />}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="px-4 py-2 rounded-xl border border-slate-300 bg-white dark:bg-slate-800 text-slate-700 text-xs font-semibold hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700 transition"
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={loading || fetchingUsers}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-60 flex items-center gap-1.5 transition shadow-sm"
                  >
                    <Share2 size={14} />
                    {loading ? 'Sharing...' : 'Share Item'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Secure Share Link ("Vaultix Send") */}
          {activeTab === 'link' && (
            <div>
              {!generatedLink ? (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-slate-700 mb-1.5 block dark:text-slate-300">
                        Expiration
                      </label>
                      <select
                        value={linkExpiration}
                        onChange={(e) => setLinkExpiration(e.target.value)}
                        className="w-full border border-slate-300 bg-white text-slate-800 rounded-xl px-3 py-2 text-xs outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
                      >
                        <option value="1h">1 Hour</option>
                        <option value="24h">24 Hours (1 Day)</option>
                        <option value="7d">7 Days</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-slate-700 mb-1.5 block dark:text-slate-300">
                        View Limit
                      </label>
                      <select
                        value={linkMaxViews}
                        onChange={(e) => setLinkMaxViews(e.target.value)}
                        className="w-full border border-slate-300 bg-white text-slate-800 rounded-xl px-3 py-2 text-xs outline-none dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
                      >
                        <option value="1">1 View (Burn on read)</option>
                        <option value="5">5 Views</option>
                        <option value="100">Unlimited (Expires with time)</option>
                      </select>
                    </div>
                  </div>

                  <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-800/50 p-3">
                    <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
                      <Flame size={16} className="shrink-0 mt-0.5" />
                      <p className="text-[11px] leading-relaxed">
                        Anyone with this link can view the credential once without logging into Vaultix. The decryption key stays exclusively in the link hash and is never stored on the server.
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleClose}
                      className="px-4 py-2 rounded-xl border border-slate-300 bg-white dark:bg-slate-800 text-slate-700 text-xs font-semibold hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateLink}
                      disabled={generatingLink}
                      className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-60 flex items-center gap-1.5 transition shadow-sm"
                    >
                      <Link2 size={14} />
                      {generatingLink ? 'Encrypting & Generating...' : 'Generate Secure Link'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 p-3 text-center">
                    <p className="text-xs font-bold text-indigo-900 dark:text-indigo-300">
                      Your Secure Share Link is Ready!
                    </p>
                    <p className="text-[11px] text-indigo-700 dark:text-indigo-400 mt-0.5">
                      {linkMaxViews === '1' ? 'Burns after 1 view' : `Valid for ${linkMaxViews} views`} &bull; Auto-destructs when expired
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                      Shareable URL
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={generatedLink}
                        className="w-full text-xs font-mono bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 select-all outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition flex items-center gap-1 shrink-0 shadow-sm"
                      >
                        {linkCopied ? <Check size={14} /> : <Copy size={14} />}
                        <span>{linkCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setGeneratedLink('')}
                      className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition"
                    >
                      &larr; Create another link
                    </button>
                    <button
                      type="button"
                      onClick={handleClose}
                      className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold hover:bg-slate-300 dark:hover:bg-slate-600 transition"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </ModalBackdrop>
    </ModalPortal>
  );
}

export default SharePasswordModal;
