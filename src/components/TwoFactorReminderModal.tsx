import React from 'react';
import { ShieldCheck, X, Lock, ArrowRight } from 'lucide-react';

interface TwoFactorReminderModalProps {
  open: boolean;
  onEnableNow: () => void;
  onRemindLater: () => void;
}

export function TwoFactorReminderModal({
  open,
  onEnableNow,
  onRemindLater,
}: TwoFactorReminderModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-happer-fade"
      role="dialog"
      aria-modal="true"
      aria-labelledby="twofa-reminder-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#16161A] shadow-2xl overflow-hidden animate-happer-pop">
        <div className="relative h-28 bg-gradient-to-br from-[#FCCD31] via-[#FFE066] to-[#F5B700] flex items-center justify-center">
          <button
            type="button"
            onClick={onRemindLater}
            aria-label="Remind me in 3 days"
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/10 hover:bg-black/20 text-[#141413] flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="w-16 h-16 rounded-2xl bg-[#141413] text-[#FCCD31] flex items-center justify-center shadow-lg">
            <ShieldCheck className="w-9 h-9" />
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="text-center space-y-1.5">
            <h2 id="twofa-reminder-title" className="text-xl font-extrabold text-[#141413] dark:text-white">
              Protect Your Account with 2-FA
            </h2>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Scan a QR code with <strong>Microsoft Authenticator</strong>, <strong>Google Authenticator</strong>, Apple Passwords, Authy, 1Password, Bitwarden, or any TOTP app — plus one-time backup recovery codes.
            </p>
          </div>

          <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] p-3.5 flex items-start gap-3">
            <Lock className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0 mt-0.5" />
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              Even if someone learns your password, they cannot sign in without your 6-digit verification code. If you skip this now, we will remind you again in 3 days.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={onEnableNow}
              className="flex-1 h-11 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>Enable 2-FA</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onRemindLater}
              className="h-11 px-4 rounded-xl border border-black/[0.12] dark:border-white/[0.14] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-neutral-700 dark:text-neutral-200 font-semibold text-sm transition-colors cursor-pointer"
            >
              Remind me in 3 days
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
