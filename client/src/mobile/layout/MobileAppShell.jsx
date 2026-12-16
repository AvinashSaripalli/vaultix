import { Home, Shield, Sparkles, ShieldCheck, Settings } from 'lucide-react';
import { getMobilePlatformStyle } from '../context/MobileContext';
import { hapticLight } from '../../utils/haptics';

export default function MobileAppShell({ activeTab, onSelectTab, children, toast }) {
  const platform = getMobilePlatformStyle();
  const isIOS = platform === 'ios';

  const handleTabChange = (tabId) => {
    hapticLight();
    onSelectTab(tabId);
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-[#f4f6f8] dark:bg-[#0B0F1A] text-slate-900 dark:text-slate-100 overflow-hidden antialiased transition-colors duration-200">
      {/* Ambient Obsidian Glass Glow (Dark Mode) */}
      <div
        className="pointer-events-none fixed inset-0 z-0 hidden dark:block"
        style={{
          background:
            'radial-gradient(circle at 15% 10%, rgba(99, 102, 241, 0.14), transparent 45%), radial-gradient(circle at 85% 25%, rgba(34, 211, 238, 0.08), transparent 40%)',
        }}
      />

      {/* Safe Area Top Spacer */}
      <div className="pt-[env(safe-area-inset-top)] bg-[#f4f6f8]/85 dark:bg-[#0B0F1A]/80 backdrop-blur-md shrink-0 z-40 transition-colors duration-200" />

      {/* Floating Toast Notification Pill */}
      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-emerald-500/90 backdrop-blur-md border border-emerald-400/30 text-white text-xs font-bold shadow-xl shadow-emerald-500/25 flex items-center gap-1.5 animate-bounce">
          <span>✓</span>
          <span>{toast}</span>
        </div>
      )}

      {/* Main Content Area with Bottom Padding to clear Floating Dock */}
      <main
        className="relative z-10 flex-1 min-h-0 overflow-y-auto overscroll-y-contain pb-32 min-w-0 touch-pan-y"
        style={{
          WebkitOverflowScrolling: 'touch',
          touchAction: 'pan-y',
        }}
      >
        {children}
      </main>

      {/* Floating Pill Dock (Web Light Theme + Obsidian Glass Dark) */}
      <nav className="fixed bottom-0 inset-x-0 z-40 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pointer-events-none select-none">
        <div className="max-w-md mx-auto pointer-events-auto rounded-3xl bg-white/95 dark:bg-[#111827]/85 backdrop-blur-2xl border border-slate-200/90 dark:border-white/10 shadow-[0_12px_40px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.65)] px-2 py-2 transition-colors duration-200">
          <div className="grid grid-cols-5 items-center gap-1">
            <TabButton
              id="home"
              icon={Home}
              label="Home"
              active={activeTab === 'home'}
              onClick={() => handleTabChange('home')}
              ios={isIOS}
            />
            <TabButton
              id="vaults"
              icon={Shield}
              label="Vaults"
              active={activeTab === 'vaults'}
              onClick={() => handleTabChange('vaults')}
              ios={isIOS}
            />
            <TabButton
              id="generator"
              icon={Sparkles}
              label="Generate"
              active={activeTab === 'generator'}
              onClick={() => handleTabChange('generator')}
              ios={isIOS}
            />
            <TabButton
              id="health"
              icon={ShieldCheck}
              label="Health"
              active={activeTab === 'health'}
              onClick={() => handleTabChange('health')}
              ios={isIOS}
            />
            <TabButton
              id="settings"
              icon={Settings}
              label="Settings"
              active={activeTab === 'settings'}
              onClick={() => handleTabChange('settings')}
              ios={isIOS}
            />
          </div>
        </div>
      </nav>
    </div>
  );
}

function TabButton({ icon: Icon, label, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-2xl transition-all duration-200 active:scale-95 ${
        active
          ? 'bg-indigo-50 text-indigo-600 border border-indigo-200/80 dark:bg-gradient-to-b dark:from-indigo-500/25 dark:to-cyan-500/15 dark:text-cyan-300 dark:border-cyan-400/25 dark:shadow-[0_0_16px_rgba(34,211,238,0.18)]'
          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
      }`}
    >
      <Icon size={19} strokeWidth={active ? 2.4 : 1.8} />
      <span className={`text-[10px] leading-tight tracking-tight ${active ? 'font-bold text-indigo-700 dark:text-white' : 'font-medium'}`}>
        {label}
      </span>
    </button>
  );
}
