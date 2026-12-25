import React, { useState } from 'react';
import { Download, RefreshCw, Share2, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  className?: string;
  variant?: 'button' | 'compact' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  className = '',
  variant = 'button',
}) => {
  const { isInstallable, isInstalled, isIOS, updateAvailable, install, applyUpdate } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  const handleInstallClick = async () => {
    if (isInstallable) {
      setInstalling(true);
      try {
        await install();
      } finally {
        setInstalling(false);
      }
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  // 1. If an update is waiting, render the Update Available pill/button
  if (updateAvailable) {
    return (
      <div className="fixed top-3 right-3 z-50 flex items-center gap-2 rounded-xl bg-[#FCCD31] px-3.5 py-2 text-xs font-bold text-[#141413] shadow-xl backdrop-blur-md animate-happer-pop cursor-pointer border border-[#141413]/20">
        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        <span>New Happer version ready!</span>
        <button
          type="button"
          onClick={applyUpdate}
          className="ml-1 rounded-lg bg-[#141413] hover:bg-[#2A2A27] px-2.5 py-0.5 text-[#FCCD31] transition cursor-pointer"
        >
          Update
        </button>
      </div>
    );
  }

  // 2. If the app is already installed and in standalone mode, do not show install prompt
  if (isInstalled && variant !== 'card') {
    return null;
  }

  // 3. Card variant (for Settings View)
  if (variant === 'card') {
    return (
      <div className={`p-4 rounded-2xl border border-neutral-200 dark:border-white/10 bg-white/60 dark:bg-neutral-800/60 backdrop-blur-md shadow-xs ${className}`}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FCCD31]/20 border border-[#FCCD31]/40 flex items-center justify-center text-[#8F6300] dark:text-[#FCCD31]">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-neutral-900 dark:text-white">
                {isInstalled ? 'Happer App Installed' : 'Install Happer App'}
              </h4>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isInstalled
                  ? 'Running in standalone progressive web app mode.'
                  : 'Install to your home screen or dock for fast standalone access and offline shell.'}
              </p>
            </div>
          </div>
          {!isInstalled && (
            <button
              type="button"
              onClick={handleInstallClick}
              disabled={installing}
              className="px-3.5 py-1.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold transition shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {isIOS ? 'iOS Guide' : 'Install'}
            </button>
          )}
        </div>

        {showIOSGuide && (
          <IOSInstallModal onClose={() => setShowIOSGuide(false)} />
        )}
      </div>
    );
  }

  // 4. Compact variant for headers / toolbars
  if (variant === 'compact') {
    if (!isInstallable && !isIOS) return null;

    return (
      <>
        <button
          type="button"
          onClick={handleInstallClick}
          title="Install Happer as a Web App"
          aria-label="Install Happer as a Web App"
          className={`h-9 px-3 rounded-xl border border-[#FCCD31]/50 hover:border-[#FCCD31] bg-[#FCCD31]/15 hover:bg-[#FCCD31]/25 text-[#8F6300] dark:text-[#FCCD31] text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer select-none ${className}`}
        >
          <Download className="w-3.5 h-3.5" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <IOSInstallModal onClose={() => setShowIOSGuide(false)} />
        )}
      </>
    );
  }

  // 5. Default standard button variant
  if (!isInstallable && !isIOS) return null;

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        disabled={installing}
        className={`inline-flex items-center gap-2 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] px-3.5 py-2 text-xs font-bold text-[#141413] shadow-md shadow-[#FCCD31]/25 transition cursor-pointer active:scale-95 disabled:opacity-50 ${className}`}
      >
        <Download className="w-4 h-4" />
        <span>{isIOS ? 'Install on iOS' : 'Install Happer'}</span>
      </button>

      {showIOSGuide && (
        <IOSInstallModal onClose={() => setShowIOSGuide(false)} />
      )}
    </>
  );
};

export const IOSInstallModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fadeIn">
    <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/10 p-5 shadow-2xl">
      <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-white/10">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FCCD31]/20 flex items-center justify-center text-[#8F6300] dark:text-[#FCCD31]">
            <Smartphone className="w-4 h-4" />
          </div>
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">Install on iPhone / iPad</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-4 space-y-3 text-xs text-neutral-600 dark:text-neutral-300">
        <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-white/5">
          <div className="p-1.5 rounded-lg bg-blue-500/10 text-blue-500 mt-0.5">
            <Share2 className="w-4 h-4" />
          </div>
          <div>
            <p className="font-semibold text-neutral-900 dark:text-white">1. Tap the Share button</p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Located in Safari's bottom toolbar or top menu bar.</p>
          </div>
        </div>

        <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-white/5">
          <div className="p-1.5 rounded-lg bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] mt-0.5">
            <Download className="w-4 h-4" />
          </div>
          <div>
            <p className="font-semibold text-neutral-900 dark:text-white">2. Select &ldquo;Add to Home Screen&rdquo;</p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Scroll down in the share sheet and tap Add to Home Screen.</p>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onClose}
        className="mt-5 w-full rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 py-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200 transition cursor-pointer"
      >
        Got it
      </button>
    </div>
  </div>
);
