import { useEffect, useState, useRef, useCallback } from 'react';
import {
  Bell,
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  LogIn,
  Share2,
  ShieldAlert,
  Activity,
  Folder,
  Database,
  RefreshCw,
  Sun,
  Moon,
  Menu,
  PanelLeft,
  ChevronDown,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { logoutUser } from '../../features/auth/authSlice';
import { toggleTheme } from '../../features/theme/themeSlice';
import useLockVault from '../../hooks/useLockVault';
import { useLayout } from '../../context/LayoutContext';
import api from '../../services/api';

function getItemIcon(type, meta) {
  if (type === 'LOGIN') {
    return {
      icon: <LogIn size={15} />,
      className:
        meta?.status === 'SUCCESS'
          ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400'
          : 'bg-red-50 text-red-600 dark:bg-red-900/40 dark:text-red-400',
    };
  }

  if (type === 'ACTIVITY') {
    const action = meta?.action || '';
    if (action.includes('PASSWORD'))
      return { icon: <KeyRound size={15} />, className: 'bg-amber-50 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400' };
    if (action.includes('FOLDER'))
      return { icon: <Folder size={15} />, className: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-400' };
    if (action.includes('VAULT'))
      return { icon: <Database size={15} />, className: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-400' };
    return { icon: <Activity size={15} />, className: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-400' };
  }

  if (type === 'SHARE_PASSWORD' || type === 'SHARE_FOLDER' || type === 'SHARE_VAULT')
    return { icon: <Share2 size={15} />, className: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-400' };

  if (type === 'SECURITY' || type === 'WEAK_PASSWORD')
    return { icon: <ShieldAlert size={15} />, className: 'bg-red-50 text-red-600 dark:bg-red-900/40 dark:text-red-400' };

  if (type === 'PASSWORD')
    return { icon: <KeyRound size={15} />, className: 'bg-amber-50 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400' };

  return { icon: <Bell size={15} />, className: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-400' };
}

function getTypeBadge(type) {
  if (type === 'LOGIN')
    return { label: 'Login', className: 'bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400' };
  if (type === 'ACTIVITY')
    return { label: 'Action', className: 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400' };
  return { label: 'Alert', className: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-400' };
}

function Topbar() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const lockVault = useLockVault();
  const { user, isMasterVerified } = useSelector((state) => state.auth);
  const { mode } = useSelector((state) => state.theme);
  const { sidebarCollapsed, toggleSidebarCollapse, toggleMobileSidebar } = useLayout();

  const [open, setOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef(null);
  const userMenuRef = useRef(null);

  const fetchRecentActivity = useCallback(async () => {
    if (!localStorage.getItem('token')) return;
    setLoading(true);
    try {
      if (!localStorage.getItem('token')) return;
      const res = await api.get('/notifications/recent-activity');
      const count = res.data?.unreadCount || 0;
      setItems(res.data?.items || []);
      setUnreadCount(count);
      window.dispatchEvent(new CustomEvent('vaultix:unread-count', { detail: count }));
    } catch (err) {
      if (err?.response?.status !== 401) {
        console.error('fetchRecentActivity error:', err);
      }
      setItems([]);
      setUnreadCount(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRecentActivity();
    const interval = setInterval(fetchRecentActivity, 30000);
    return () => clearInterval(interval);
  }, [fetchRecentActivity]);

  useEffect(() => {
    const handleUpdate = () => {
      fetchRecentActivity();
    };
    window.addEventListener('vaultix:notifications-updated', handleUpdate);
    return () => window.removeEventListener('vaultix:notifications-updated', handleUpdate);
  }, [fetchRecentActivity]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const markAsRead = async (item) => {
    try {
      await api.patch(`/notifications/${item.id}/read`);
    } catch (err) {
      console.error('markAsRead error:', err);
    }
    window.dispatchEvent(new CustomEvent('vaultix:notifications-updated'));
    fetchRecentActivity();
  };

  const markAllRead = async () => {
    setUnreadCount(0);
    window.dispatchEvent(new CustomEvent('vaultix:unread-count', { detail: 0 }));
    try {
      await api.patch('/notifications/mark-all-read');
    } catch (err) {
      console.error('markAllRead error:', err);
    }
    window.dispatchEvent(new CustomEvent('vaultix:notifications-updated'));
    fetchRecentActivity();
  };

  const activityCount = items.filter((i) => i.type === 'ACTIVITY').length;
  const loginCount = items.filter((i) => i.type === 'LOGIN').length;
  const alertCount = items.filter(
    (i) => i.type !== 'ACTIVITY' && i.type !== 'LOGIN'
  ).length;

  const handleOpen = () => {
    if (!open) {
      fetchRecentActivity();
    }
    setOpen((prev) => !prev);
  };

  return (
    <div className="h-[calc(3.75rem+env(safe-area-inset-top))] sm:h-[72px] pt-[env(safe-area-inset-top)] bg-[var(--bg-topbar)] border-b border-[var(--border-primary)] flex items-center justify-between px-3.5 sm:px-6 lg:px-8 transition-colors duration-200">
      {/* Left side: branding/avatar + title */}
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        {/* Mobile & Tablet drawer toggle */}
        <button
          onClick={toggleMobileSidebar}
          className="flex lg:hidden h-9 w-9 sm:h-10 sm:w-10 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0"
          title="Open navigation menu"
          aria-label="Open navigation menu"
        >
          <Menu size={18} />
        </button>

        {/* Desktop collapse toggle */}
        <button
          onClick={toggleSidebarCollapse}
          className="hidden lg:flex h-10 w-10 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-all duration-150 shrink-0"
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label="Toggle sidebar"
        >
          <PanelLeft size={18} />
        </button>

        {/* Mobile-only Header Branding & User Greeting */}
        <div className="flex md:hidden items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-violet-500 text-white text-xs font-extrabold flex items-center justify-center shadow-xs shrink-0">
            {user?.fullName ? user.fullName.charAt(0).toUpperCase() : 'V'}
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate">
              Vaultix
            </h2>
            <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate -mt-0.5">
              {user?.fullName || 'Password Manager'}
            </p>
          </div>
        </div>

        {isMasterVerified && (
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Vault unlocked
          </span>
        )}
      </div>

      {/* Right side controls */}
      <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
        {isMasterVerified && (
          <button
            onClick={() => lockVault()}
            className="flex items-center gap-1.5 sm:gap-2 h-8 sm:h-10 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-2 sm:px-3 text-xs sm:text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-red-600 dark:hover:text-red-400 transition-colors"
            title="Lock vault (Ctrl+Shift+L)"
          >
            <LockKeyhole size={15} />
            <span className="hidden sm:inline">Lock</span>
          </button>
        )}

        {/* Theme toggle - visible on tablets & desktop, accessible via Settings on mobile */}
        <button
          onClick={() => dispatch(toggleTheme())}
          className="hidden sm:flex h-9 w-9 sm:h-10 sm:w-10 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] items-center justify-center hover:bg-[var(--bg-hover)] transition-colors"
          title={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {mode === 'dark' ? (
            <Sun size={17} className="text-amber-400" />
          ) : (
            <Moon size={17} className="text-slate-600" />
          )}
        </button>

        {/* Activity notifications */}
        <div className="relative" ref={dropdownRef}>
          <button
            onClick={handleOpen}
            className="relative h-9 w-9 sm:h-10 sm:w-10 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] flex items-center justify-center hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Bell size={17} className="text-[var(--text-secondary)]" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 h-4.5 min-w-4.5 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {open && (
            <div className="fixed left-3 right-3 top-[68px] w-auto sm:absolute sm:left-auto sm:right-0 sm:top-12 sm:w-[400px] max-w-[400px] bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl shadow-xl z-50 overflow-hidden">
              {/* Header */}
              <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-primary)] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-[var(--text-primary)] text-sm">Recent Activity</h3>
                  {unreadCount > 0 && (
                    <span className="h-5 min-w-5 px-1.5 rounded-full bg-red-500 text-white text-[10px] font-bold inline-flex items-center justify-center">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    onClick={fetchRecentActivity}
                    disabled={loading}
                    className="text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors"
                    title="Refresh"
                  >
                    <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                  </button>
                  {unreadCount > 0 ? (
                    <button
                      onClick={markAllRead}
                      className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 font-semibold hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
                      title="Mark all notifications as read"
                    >
                      <CheckCircle2 size={13} />
                      <span>Mark all read</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium select-none">
                      <CheckCircle2 size={12} />
                      <span>All read</span>
                    </span>
                  )}
                  <button
                    onClick={() => {
                      setOpen(false);
                      navigate('/activity-log?tab=unread');
                    }}
                    className="text-xs text-[var(--text-muted)] font-medium hover:text-[var(--text-secondary)] transition-colors"
                  >
                    View all →
                  </button>
                </div>
              </div>

              {/* Items list */}
              <div className="max-h-[380px] sm:max-h-[420px] overflow-y-auto divide-y divide-[var(--border-secondary)]">
                {loading && items.length === 0 && (
                  <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                    Loading...
                  </div>
                )}

                {!loading && items.length === 0 && (
                  <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                    No recent activity.
                  </div>
                )}

                {items.map((item) => {
                  const { icon, className: iconClass } = getItemIcon(item.type, item.meta);
                  const { label: badgeLabel, className: badgeClass } = getTypeBadge(item.type);
                  const isUnread = !item.isRead;

                  return (
                    <button
                      key={item.id}
                      onClick={() => markAsRead(item)}
                      className={`w-full text-left px-4 py-3.5 hover:bg-[var(--bg-hover)] transition-colors flex items-start gap-3 ${
                        isUnread ? 'bg-indigo-50/40 dark:bg-indigo-900/20' : ''
                      }`}
                    >
                      {/* Icon */}
                      <div
                        className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${iconClass}`}
                      >
                        {icon}
                      </div>

                      {/* Content */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isUnread && (
                            <span className="h-2 w-2 rounded-full bg-indigo-600 dark:bg-indigo-400 shrink-0" />
                          )}
                          {!isUnread && (
                            <CheckCircle2 size={11} className="text-emerald-500 shrink-0 opacity-60" />
                          )}
                          <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {item.title}
                          </p>
                        </div>
                        {item.message && (
                          <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                            {item.message}
                          </p>
                        )}
                        <p className="text-[11px] text-[var(--text-muted)] mt-1">
                          {new Date(item.createdAt).toLocaleString()}
                        </p>
                      </div>

                      {/* Type badge */}
                      <span
                        className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full mt-1 ${badgeClass}`}
                      >
                        {badgeLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Footer summary */}
              <div className="px-4 sm:px-5 py-2.5 border-t border-[var(--border-secondary)] flex items-center justify-between bg-[var(--bg-hover)]">
                <p className="text-[11px] text-[var(--text-muted)] truncate">
                  {activityCount} actions · {loginCount} logins · {alertCount} alerts
                </p>
                <p className={`text-[11px] font-semibold shrink-0 ml-2 ${unreadCount > 0 ? 'text-red-500 dark:text-red-400 font-bold' : 'text-[var(--text-muted)]'}`}>
                  {unreadCount} unread
                </p>
              </div>
            </div>
          )}
        </div>

        {/* User avatar with dropdown (hidden on mobile phones where profile is in bottom nav) */}
        <div className="relative hidden sm:block" ref={userMenuRef}>
          <button
            onClick={() => setUserMenuOpen((prev) => !prev)}
            className="flex items-center gap-2 sm:gap-2.5 px-2.5 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/80 hover:bg-white dark:hover:bg-slate-750 hover:border-slate-300 dark:hover:border-slate-600 transition-all shadow-2xs cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-indigo-600 to-violet-600 text-white flex items-center justify-center text-xs font-bold shadow-xs shrink-0">
              {user?.fullName ? user.fullName.charAt(0).toUpperCase() : 'U'}
            </div>
            <div className="leading-tight text-left min-w-0 hidden sm:block">
              <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 max-w-[110px] lg:max-w-[150px] truncate">
                {user?.fullName || 'User'}
              </p>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300 max-w-[130px] lg:max-w-[170px] truncate hidden md:block">
                {user?.email || ''}
              </p>
            </div>
            <ChevronDown size={14} className="text-slate-400 group-hover:text-slate-600 dark:text-slate-400 dark:group-hover:text-slate-200 transition-colors shrink-0 hidden sm:block" />
          </button>

          {userMenuOpen && (
            <div className="absolute right-0 top-full mt-2 w-52 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl z-50 overflow-hidden py-1">
              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-700/80">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {user?.fullName || 'User'}
                </p>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300 truncate">
                  {user?.email || ''}
                </p>
              </div>
              <button
                onClick={() => {
                  setUserMenuOpen(false);
                  navigate('/profile');
                }}
                className="w-full text-left px-3.5 py-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors font-medium"
              >
                Profile Settings
              </button>
              <div className="border-t border-slate-100 dark:border-slate-700/80" />
              <button
                onClick={() => {
                  setUserMenuOpen(false);
                  dispatch(logoutUser());
                  navigate('/login');
                }}
                className="w-full text-left px-3.5 py-2.5 text-xs sm:text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors font-medium"
              >
                Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Topbar;
