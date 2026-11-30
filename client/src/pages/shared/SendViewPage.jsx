import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ShieldCheck,
  Eye,
  EyeOff,
  Copy,
  Check,
  ExternalLink,
  Clock,
  Flame,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import api from '../../services/api';
import { decryptTextWithAesKey } from '../../utils/crypto';
import { secureCopyText } from '../../utils/clipboard';

function SendViewPage() {
  const { id } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isBurned, setIsBurned] = useState(false);
  const [meta, setMeta] = useState(null);
  const [item, setItem] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedField, setCopiedField] = useState(null);

  useEffect(() => {
    async function loadSecret() {
      try {
        setLoading(true);
        setError('');

        const hash = window.location.hash ? window.location.hash.slice(1) : '';
        if (!hash) {
          setError('Missing decryption key. Make sure you opened the full link including the # key fragment.');
          setLoading(false);
          return;
        }

        let aesKeyJwk;
        try {
          aesKeyJwk = JSON.parse(decodeURIComponent(hash));
        } catch {
          setError('Invalid encryption key format in the link URL.');
          setLoading(false);
          return;
        }

        const res = await api.get(`/secure-links/${id}`);
        setMeta(res.data);
        if (res.data.burnOnRead || res.data.viewsRemaining === 0) {
          setIsBurned(true);
        }

        // Decrypt payload client-side
        const decryptedJson = await decryptTextWithAesKey(res.data.encryptedPayload, aesKeyJwk);
        if (!decryptedJson) {
          throw new Error('Could not decrypt secret with the provided key.');
        }

        const parsedItem = JSON.parse(decryptedJson);
        setItem(parsedItem);
      } catch (err) {
        console.error('Failed to load secure share:', err);
        const status = err.response?.status;
        if (status === 410 || status === 404) {
          setError(err.response?.data?.message || 'This secure link has expired or reached its maximum view limit.');
        } else {
          setError(err.message || 'Failed to decrypt secure share.');
        }
      } finally {
        setLoading(false);
      }
    }

    loadSecret();
  }, [id]);

  const handleCopy = (val, fieldKey, label) => {
    if (!val) return;
    secureCopyText(val, `${label} copied`);
    setCopiedField(fieldKey);
    setTimeout(() => setCopiedField(null), 1800);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 selection:bg-indigo-500 selection:text-white">
      <div className="w-full max-w-lg">
        {/* Header Branding */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-slate-900 border border-slate-800 text-xs font-medium text-slate-400 mb-3 shadow-inner">
            <ShieldCheck size={14} className="text-emerald-400" />
            <span>Vaultix Send &bull; Zero-Knowledge E2EE</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Secure Credential Handoff
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            End-to-end encrypted secret delivered directly to your browser
          </p>
        </div>

        {/* Content Card */}
        <div className="bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-6 shadow-2xl relative overflow-hidden">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />
              <p className="text-xs text-slate-400 font-medium">Decrypting secret in your browser...</p>
            </div>
          ) : error ? (
            <div className="py-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
                <AlertTriangle size={24} />
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">Secret Unavailable</h3>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto leading-relaxed">
                  {error}
                </p>
              </div>
            </div>
          ) : item ? (
            <div className="space-y-4">
              {/* Burn or Expiration Banner */}
              {isBurned ? (
                <div className="flex items-center gap-2 rounded-xl bg-red-950/40 border border-red-800/60 px-3.5 py-2.5 text-xs text-red-300">
                  <Flame size={15} className="text-red-400 shrink-0" />
                  <span>
                    <strong>Burned after reading:</strong> This link has reached its view limit and the secret has been erased from the server.
                  </span>
                </div>
              ) : meta?.viewsRemaining !== undefined ? (
                <div className="flex items-center gap-2 rounded-xl bg-slate-800/80 border border-slate-700/80 px-3.5 py-2.5 text-xs text-slate-300">
                  <Clock size={15} className="text-indigo-400 shrink-0" />
                  <span>
                    Views remaining: <strong>{meta.viewsRemaining}</strong> &bull; Expires {new Date(meta.expiresAt).toLocaleString()}
                  </span>
                </div>
              ) : null}

              {/* Title / Name */}
              <div className="rounded-xl bg-slate-800/50 border border-slate-800 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Item Name</p>
                <p className="text-base font-bold text-white mt-0.5">{item.name || 'Untitled Secret'}</p>
              </div>

              {/* Login Field */}
              {item.login && (
                <div className="rounded-xl bg-slate-800/50 border border-slate-800 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Username / Login</p>
                    <p className="text-sm font-medium text-slate-200 mt-0.5 truncate select-all">{item.login}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(item.login, 'login', 'Login')}
                    className="h-8 px-2.5 rounded-lg border border-slate-700 bg-slate-800 text-xs text-slate-300 hover:text-white hover:bg-slate-700 transition flex items-center gap-1.5 shrink-0"
                  >
                    {copiedField === 'login' ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                    <span>{copiedField === 'login' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}

              {/* Password Field */}
              {item.password && (
                <div className="rounded-xl bg-slate-800/50 border border-slate-800 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Password</p>
                    <p className="text-sm font-mono tracking-wider text-slate-100 mt-0.5 truncate select-all">
                      {showPassword ? item.password : '••••••••••••••••'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="h-8 w-8 rounded-lg border border-slate-700 bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition flex items-center justify-center"
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.password, 'password', 'Password')}
                      className="h-8 px-2.5 rounded-lg border border-indigo-600/50 bg-indigo-600/20 text-xs text-indigo-300 hover:text-white hover:bg-indigo-600/30 transition flex items-center gap-1.5"
                    >
                      {copiedField === 'password' ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                      <span>{copiedField === 'password' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* URL Field */}
              {item.url && (
                <div className="rounded-xl bg-slate-800/50 border border-slate-800 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Website URL</p>
                    <a
                      href={item.url.startsWith('http') ? item.url : `https://${item.url}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium text-indigo-400 hover:text-indigo-300 hover:underline mt-0.5 block truncate"
                    >
                      {item.url}
                    </a>
                  </div>
                  <a
                    href={item.url.startsWith('http') ? item.url : `https://${item.url}`}
                    target="_blank"
                    rel="noreferrer"
                    className="h-8 w-8 rounded-lg border border-slate-700 bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition flex items-center justify-center shrink-0"
                    title="Open URL"
                  >
                    <ExternalLink size={14} />
                  </a>
                </div>
              )}

              {/* Note Field */}
              {item.note && (
                <div className="rounded-xl bg-slate-800/50 border border-slate-800 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Secure Note</p>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.note, 'note', 'Note')}
                      className="text-xs text-slate-400 hover:text-white flex items-center gap-1 transition"
                    >
                      {copiedField === 'note' ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{copiedField === 'note' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <p className="text-xs font-mono text-slate-300 whitespace-pre-wrap leading-relaxed select-all bg-slate-900/60 p-2.5 rounded-lg border border-slate-800/80">
                    {item.note}
                  </p>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="text-center mt-6">
          <Link
            to="/login"
            className="text-xs text-slate-500 hover:text-slate-400 transition inline-flex items-center gap-1.5"
          >
            <Lock size={12} />
            <span>Powered by Vaultix Enterprise Password Manager</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default SendViewPage;
