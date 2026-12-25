import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Bell,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  KeyRound,
  Laptop,
  Lock,
  Megaphone,
  Moon,
  Palette,
  RefreshCw,
  Shield,
  ShieldAlert,
  Smartphone,
  Sun,
  Trash2,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { VerifiedServerBadge } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import { apiRequest, setStoredRecoveryToken } from '../lib/api';
import { removeVaultAccountBundle } from '../lib/accountVault';
import { syncAdminCommunityFlagsToFirestore, syncVerifiedProfileToFirestore } from '../lib/firebase';
import type {
  AuditLogRecord,
  CommunitySpace,
  LoginHistoryEntry,
  SafetyReportItem,
  SessionRecord,
  UserProfileData,
} from '../types/mastodon';

/* ============================================================================
 * 1. SETTINGS VIEW (Account, Security, Sessions, Appearance, Privacy, Notifications)
 * ============================================================================ */

interface SettingsViewProps {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  blockedIds: string[];
  darkMode: boolean;
  onToggleDarkMode: (dark: boolean) => void;
  onUpdatedUser: (user: UserProfileData) => void;
  onLoggedOut: () => void;
  onRefreshBootstrap: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
  onOpenPrivacyPolicy?: () => void;
  initialTab?: 'account' | 'security' | 'appearance' | 'privacy' | 'notifications' | 'infrastructure';
  onTabChange?: (tab: 'account' | 'security' | 'appearance' | 'privacy' | 'notifications' | 'infrastructure') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  users,
  blockedIds,
  darkMode,
  onToggleDarkMode,
  onUpdatedUser,
  onLoggedOut,
  onRefreshBootstrap,
  onToast,
  onOpenPrivacyPolicy,
  initialTab,
  onTabChange,
}) => {
  const [tab, setTab] = useState<'account' | 'security' | 'appearance' | 'privacy' | 'notifications' | 'infrastructure'>(
    initialTab || 'account'
  );

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const selectTab = (next: 'account' | 'security' | 'appearance' | 'privacy' | 'notifications' | 'infrastructure') => {
    setTab(next);
    onTabChange?.(next);
  };

  // Security & Sessions
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginHistoryEntry[]>([]);
  const [verificationHint, setVerificationHint] = useState<string | undefined>();
  const [twoFactorSecret, setTwoFactorSecret] = useState<string | undefined>();
  const [twoFactorMethod, setTwoFactorMethod] = useState<'totp' | 'legacy'>(currentUser.twoFactorMethod || 'legacy');
  const [backupCodesRemaining, setBackupCodesRemaining] = useState<number>(0);
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    formattedSecret: string;
    otpauthUri: string;
  } | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string>('');
  const [totpVerifyInput, setTotpVerifyInput] = useState('');
  const [totpDisableInput, setTotpDisableInput] = useState('');
  const [showDisable2fa, setShowDisable2fa] = useState(false);
  const [newBackupCodes, setNewBackupCodes] = useState<string[] | null>(null);
  const [totpBusy, setTotpBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (!totpSetup?.otpauthUri) {
      setTotpQrDataUrl('');
      return;
    }
    QRCode.toDataURL(totpSetup.otpauthUri, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#141413', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setTotpQrDataUrl(url);
      })
      .catch(() => {
        if (active) setTotpQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [totpSetup?.otpauthUri]);
  const [verifyCode, setVerifyCode] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState(currentUser.recoveryEmail || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmDeleteText, setConfirmDeleteText] = useState('');

  // Appearance & Chat
  const [bubbleStyle, setBubbleStyle] = useState(currentUser.chatPrefs.bubbleStyle);
  const [chatBackground, setChatBackground] = useState(currentUser.chatPrefs.chatBackground);
  const [chatAccent, setChatAccent] = useState(currentUser.chatPrefs.accentColor || '#FCCD31');

  // Privacy
  const [profileVisibility, setProfileVisibility] = useState(currentUser.privacy.profileVisibility);
  const [showOnlineStatus, setShowOnlineStatus] = useState(currentUser.privacy.showOnlineStatus);
  const [messagePermission, setMessagePermission] = useState(currentUser.privacy.messagePermission);
  const [friendRequestPermission, setFriendRequestPermission] = useState(currentUser.privacy.friendRequestPermission);

  // Notifications
  const [notifPrefs, setNotifPrefs] = useState(currentUser.notificationPrefs);

  const loadSecuritySnapshot = useCallback(async () => {
    try {
      const res = await apiRequest<{
        user: UserProfileData;
        sessions: SessionRecord[];
        loginHistory: LoginHistoryEntry[];
        verificationCodeHint?: string;
        twoFactorSecretHint?: string;
        twoFactorMethod?: 'totp' | 'legacy';
        backupCodesRemaining?: number;
      }>('/api/auth/me');
      setSessions(res.sessions);
      setLoginHistory(res.loginHistory);
      setVerificationHint(res.verificationCodeHint);
      setTwoFactorSecret(res.twoFactorSecretHint);
      if (res.twoFactorMethod) setTwoFactorMethod(res.twoFactorMethod);
      if (typeof res.backupCodesRemaining === 'number') setBackupCodesRemaining(res.backupCodesRemaining);
    } catch {
      // Ignore transient load issues
    }
  }, []);

  useEffect(() => {
    void loadSecuritySnapshot();
  }, [loadSecuritySnapshot]);

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ user: UserProfileData; message: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ code: verifyCode.trim() }),
      });
      onUpdatedUser(res.user);
      setVerifyCode('');
      onToast(res.message, 'success');
      void loadSecuritySnapshot();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Email verification failed.', 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onToast(res.message, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Password update failed.', 'error');
    }
  };

  const handleStartTotpSetup = async () => {
    setTotpBusy(true);
    try {
      const res = await apiRequest<{
        secret: string;
        formattedSecret: string;
        otpauthUri: string;
      }>('/api/auth/2fa/setup', { method: 'POST' });
      setTotpSetup(res);
      setTotpVerifyInput('');
      setNewBackupCodes(null);
      setShowDisable2fa(false);
      onToast('Add the setup key to your authenticator app, then enter the 6-digit code.', 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not start 2FA setup.', 'error');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleConfirmTotpSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    try {
      const res = await apiRequest<{
        user: UserProfileData;
        backupCodes: string[];
        backupCodesRemaining: number;
        message: string;
      }>('/api/auth/2fa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: totpVerifyInput.trim() }),
      });
      onUpdatedUser(res.user);
      setTwoFactorMethod('totp');
      setBackupCodesRemaining(res.backupCodesRemaining);
      setNewBackupCodes(res.backupCodes);
      setTotpSetup(null);
      setTotpVerifyInput('');
      onToast(res.message, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Invalid 6-digit code.', 'error');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    try {
      const val = totpDisableInput.trim();
      const body = /^\d{6}$/.test(val) || /^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(val)
        ? { code: val }
        : { password: val };
      const res = await apiRequest<{ user: UserProfileData; message: string }>('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onUpdatedUser(res.user);
      setShowDisable2fa(false);
      setTotpDisableInput('');
      setNewBackupCodes(null);
      setBackupCodesRemaining(0);
      setTwoFactorSecret(undefined);
      onToast(res.message, 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not disable 2FA.', 'error');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleRevokeSession = async (sid: string) => {
    try {
      await apiRequest(`/api/auth/sessions/${sid}`, { method: 'DELETE' });
      onToast('Device session revoked.', 'info');
      void loadSecuritySnapshot();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not revoke session.', 'error');
    }
  };

  const handleSavePatch = async (patch: Record<string, unknown>, successText: string) => {
    try {
      const res = await apiRequest<{
        user: UserProfileData;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      void syncVerifiedProfileToFirestore(res.user).catch(() => {});
      onUpdatedUser(res.user);
      onToast(successText, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    }
  };

  const handleDeleteAccount = async () => {
    if (confirmDeleteText !== 'DELETE') {
      onToast('Type DELETE in uppercase to confirm permanent account deletion.', 'error');
      return;
    }
    try {
      await apiRequest('/api/auth/account', { method: 'DELETE' });
      await removeVaultAccountBundle(currentUser.uid);
      setStoredRecoveryToken(null);
      onToast('Your account has been permanently deleted.', 'info');
      onLoggedOut();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Account deletion failed.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">Settings</h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Account security, active device sessions, Liquid Glass theme appearance, privacy, and notifications.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Settings sections">
            {(
              [
                { id: 'account', label: 'Account' },
                { id: 'security', label: 'Security & 2FA' },
                { id: 'appearance', label: 'Appearance & Chat' },
                { id: 'privacy', label: 'Privacy & Safety' },
                { id: 'notifications', label: 'Notifications' },
                { id: 'infrastructure', label: 'Connections & Info' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => selectTab(t.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  tab === t.id
                    ? 'bg-[#FCCD31] text-[#141413]'
                    : 'bg-white/75 dark:bg-neutral-900/75 text-neutral-700 dark:text-neutral-300 border border-neutral-200/80 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {(tab === 'account' || tab === 'security') && (
          <div className="space-y-6">
            {/* Account Summary & Email Verification */}
            <section className="rounded-2xl p-5 liquid-glass space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Account Identity</h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    @{currentUser.username} · {currentUser.email || 'Authenticated account'} ·{' '}
                    {currentUser.emailVerified ? 'Email Verified ✓' : 'Email Unverified'}
                  </p>
                </div>
              </div>

              {!currentUser.emailVerified && (
                <form
                  onSubmit={handleVerifyEmail}
                  className="p-4 rounded-xl bg-amber-50/70 dark:bg-[#FCCD31]/15 border border-[#FCCD31]/30 space-y-2.5"
                >
                  <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    Verify your email address
                    {verificationHint ? ` (Preview verification code: ${verificationHint})` : ''}
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value)}
                      placeholder="Enter 6-digit verification code"
                      aria-label="Email verification code"
                      className="flex-1 h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                    />
                    <button
                      type="submit"
                      className="h-10 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                    >
                      Verify Email
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
                <div>
                  <label htmlFor="rec-email" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Recovery Email Address
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="rec-email"
                      type="email"
                      value={recoveryEmail}
                      onChange={(e) => setRecoveryEmail(e.target.value)}
                      placeholder="recovery@domain.com"
                      className="flex-1 h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                    />
                    <button
                      type="button"
                      onClick={() => handleSavePatch({ recoveryEmail }, 'Recovery email saved.')}
                      className="h-10 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:border-[#FCCD31] cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2 space-y-3">
                  <span className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Two-Factor Authentication (RFC-6238 TOTP)
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2 min-h-10 px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white/70 dark:bg-neutral-950">
                    <span className="text-xs text-neutral-700 dark:text-neutral-200">
                      {currentUser.twoFactorEnabled
                        ? twoFactorMethod === 'totp'
                          ? `Enabled via Authenticator App · ${backupCodesRemaining} backup code${backupCodesRemaining === 1 ? '' : 's'} remaining`
                          : `Enabled (${twoFactorSecret || 'Protected'})`
                        : 'Disabled — protect your account with an authenticator app'}
                    </span>
                    {currentUser.twoFactorEnabled ? (
                      <button
                        type="button"
                        onClick={() => setShowDisable2fa((v) => !v)}
                        className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer shrink-0"
                      >
                        {showDisable2fa ? 'Cancel' : 'Disable 2FA'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={totpBusy}
                        onClick={handleStartTotpSetup}
                        className="h-8 px-3.5 rounded-lg bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {totpSetup ? 'Regenerate Key' : 'Set up 2FA'}
                      </button>
                    )}
                  </div>

                  {totpSetup && !currentUser.twoFactorEnabled && (
                    <form
                      onSubmit={handleConfirmTotpSetup}
                      className="rounded-2xl border border-[#FCCD31]/45 bg-[#FCCD31]/[0.08] dark:bg-[#FCCD31]/[0.06] p-4 sm:p-5 space-y-4"
                    >
                      <div className="space-y-1">
                        <div className="text-sm font-bold text-[#141413] dark:text-white flex items-center gap-2">
                          <Smartphone className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                          <span>Scan with your Authenticator App</span>
                        </div>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                          Works with <strong>Microsoft Authenticator</strong>, <strong>Google Authenticator</strong>, Apple Passwords, Authy, 1Password, Bitwarden, Proton Pass, Ente Auth, and any RFC-6238 TOTP app.
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-4 items-start">
                        {/* Locally generated QR Code (never leaves browser) */}
                        <div className="p-2.5 rounded-2xl bg-white border border-black/[0.08] shadow-xs shrink-0 mx-auto sm:mx-0">
                          {totpQrDataUrl ? (
                            <img
                              src={totpQrDataUrl}
                              alt="2FA Authenticator QR code for Happer"
                              width={168}
                              height={168}
                              className="w-[168px] h-[168px] block rounded-lg"
                            />
                          ) : (
                            <div className="w-[168px] h-[168px] rounded-lg bg-neutral-100 flex items-center justify-center text-[11px] text-neutral-500 text-center p-2">
                              Generating QR code…
                            </div>
                          )}
                        </div>

                        <div className="flex-1 min-w-0 space-y-3 w-full">
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                              Can&apos;t scan? Enter this setup key manually
                            </div>
                            <code className="block w-full px-3 py-2 rounded-xl bg-white dark:bg-neutral-950 border border-black/[0.08] dark:border-white/[0.12] text-xs font-mono tracking-wider select-all break-all text-[#141413] dark:text-[#FCCD31]">
                              {totpSetup.formattedSecret}
                            </code>
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(totpSetup.secret);
                                  onToast('Setup key copied.', 'success');
                                }}
                                className="h-8 px-3 rounded-lg border border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-neutral-900 hover:border-[#FCCD31] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy key</span>
                              </button>
                              <a
                                href={totpSetup.otpauthUri}
                                className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-neutral-900 hover:border-[#FCCD31] text-xs font-semibold"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Open in app</span>
                              </a>
                            </div>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                              This QR code is generated privately in your browser and never sent to any external service.
                            </p>
                          </div>

                          <div className="space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                            <label
                              htmlFor="totp-verify-code"
                              className="block text-xs font-semibold text-[#141413] dark:text-white"
                            >
                              Enter the 6-digit code shown in your app
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                id="totp-verify-code"
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                pattern="[0-9]{6}"
                                maxLength={6}
                                required
                                placeholder="000000"
                                value={totpVerifyInput}
                                onChange={(e) => setTotpVerifyInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                className="w-36 h-10 px-3 rounded-xl border border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-neutral-950 font-mono text-sm tracking-widest text-center text-[#141413] dark:text-white"
                              />
                              <button
                                type="submit"
                                disabled={totpBusy || totpVerifyInput.length !== 6}
                                className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                Verify &amp; Enable
                              </button>
                              <button
                                type="button"
                                onClick={() => setTotpSetup(null)}
                                className="h-10 px-3 text-xs text-neutral-600 dark:text-neutral-300 hover:underline cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </form>
                  )}

                  {newBackupCodes && newBackupCodes.length > 0 && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                          Save your one-time backup recovery codes
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(newBackupCodes.join('\n'));
                              onToast('Backup codes copied.', 'success');
                            }}
                            className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy all</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const blob = new Blob(
                                [
                                  `Happer by OpenOS — Two-Factor Recovery Codes\nAccount: @${currentUser.username}\nGenerated: ${new Date().toISOString()}\n\n${newBackupCodes.join('\n')}\n\nEach code can be used once to sign in if you lose access to your authenticator app.\n`,
                                ],
                                { type: 'text/plain;charset=utf-8' }
                              );
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `happer-recovery-codes-${currentUser.username}.txt`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download .txt</span>
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-emerald-900/80 dark:text-emerald-200/80">
                        Each code can be used once if you lose access to your authenticator app. These are only shown now.
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {newBackupCodes.map((code) => (
                          <code
                            key={code}
                            className="px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-neutral-950/90 border border-emerald-500/20 text-center font-mono text-xs text-[#141413] dark:text-white select-all"
                          >
                            {code}
                          </code>
                        ))}
                      </div>
                    </div>
                  )}

                  {showDisable2fa && currentUser.twoFactorEnabled && (
                    <form
                      onSubmit={handleDisable2FA}
                      className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 space-y-3"
                    >
                      <p className="text-xs font-medium text-red-800 dark:text-red-200">
                        Confirm with your current password, 6-digit authenticator code, or a backup code to disable 2FA.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="password"
                          required
                          placeholder="Password or 6-digit code"
                          value={totpDisableInput}
                          onChange={(e) => setTotpDisableInput(e.target.value)}
                          className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-red-500/30 bg-white dark:bg-neutral-950 text-sm text-[#141413] dark:text-white"
                        />
                        <button
                          type="submit"
                          disabled={totpBusy}
                          className="h-10 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Confirm Disable
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </section>

            {/* Change Password */}
            <form onSubmit={handleChangePassword} className="rounded-2xl p-5 liquid-glass space-y-4">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Change Password</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="cur-pw" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Current Password
                  </label>
                  <input
                    id="cur-pw"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label htmlFor="new-pw" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    New Password (min 8 characters)
                  </label>
                  <input
                    id="new-pw"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="h-9 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
                >
                  Update Password
                </button>
              </div>
            </form>

            {/* Active Sessions & Login History */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="rounded-2xl p-5 liquid-glass space-y-3">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                  <Laptop className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                  <span>Active Device Sessions ({sessions.length})</span>
                </h2>
                <div className="space-y-2.5">
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      className="p-3 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                          {s.platform} {s.current ? '· Current Session' : ''}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate tabular-nums">
                          {s.ipSummary} · Last active {new Date(s.lastActiveAt).toLocaleTimeString()}
                        </p>
                      </div>
                      {!s.current && (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(s.id)}
                          className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs text-rose-600 hover:border-rose-500 cursor-pointer shrink-0"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-2xl p-5 liquid-glass space-y-3">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                  <span>Recent Login History</span>
                </h2>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {loginHistory.map((lh) => (
                    <div
                      key={lh.id}
                      className="p-2.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between text-xs"
                    >
                      <div>
                        <p className="font-medium text-neutral-800 dark:text-neutral-200">
                          {lh.platform} · {lh.method.toUpperCase()}
                        </p>
                        <p className="text-[11px] text-neutral-400 tabular-nums">
                          {new Date(lh.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <span className={lh.success ? 'text-emerald-600 font-semibold' : 'text-rose-500 font-semibold'}>
                        {lh.success ? 'Success' : 'Failed'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* Danger Zone: Delete Account */}
            <section className="rounded-2xl p-5 border border-rose-300/60 dark:border-rose-500/30 bg-rose-50/40 dark:bg-rose-950/20 space-y-3">
              <h2 className="text-sm font-bold text-rose-700 dark:text-rose-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                <span>Permanent Account Deletion</span>
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-300">
                Deleting your account revokes all sessions and removes your profile from Happer. Type{' '}
                <span className="font-mono font-bold">DELETE</span> below to confirm.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={confirmDeleteText}
                  onChange={(e) => setConfirmDeleteText(e.target.value)}
                  placeholder="Type DELETE to confirm"
                  aria-label="Confirm account deletion"
                  className="h-10 px-3 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={handleDeleteAccount}
                  className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete My Account</span>
                </button>
              </div>
            </section>
          </div>
        )}

        {tab === 'appearance' && (
          <section className="rounded-2xl p-6 liquid-glass space-y-6">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 mb-3">
                Color Theme (iOS 27 Liquid Glass)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onToggleDarkMode(false)}
                  className={`p-4 rounded-2xl border text-left flex items-center justify-between cursor-pointer ${
                    !darkMode
                      ? 'border-[#FCCD31] bg-amber-50/60 dark:bg-[#FCCD31]/15'
                      : 'border-neutral-200 dark:border-white/15 bg-white/70 dark:bg-neutral-900/60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Sun className="w-5 h-5 text-[#8F6300] dark:text-[#FCCD31]" />
                    <div>
                      <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Liquid Daylight</p>
                      <p className="text-xs text-neutral-500">Frosted white glass &amp; warm #FCCD31 accents</p>
                    </div>
                  </div>
                  {!darkMode && <Check className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />}
                </button>

                <button
                  type="button"
                  onClick={() => onToggleDarkMode(true)}
                  className={`p-4 rounded-2xl border text-left flex items-center justify-between cursor-pointer ${
                    darkMode
                      ? 'border-[#FCCD31] bg-amber-50/60 dark:bg-[#FCCD31]/15'
                      : 'border-neutral-200 dark:border-white/15 bg-white/70 dark:bg-neutral-900/60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Moon className="w-5 h-5 text-[#8F6300] dark:text-[#FCCD31]" />
                    <div>
                      <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Obsidian Glass</p>
                      <p className="text-xs text-neutral-500">Deep translucent charcoal &amp; luminous amber</p>
                    </div>
                  </div>
                  {darkMode && <Check className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />}
                </button>
              </div>
            </div>

            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 mb-2">
                Progressive Web App (PWA)
              </h2>
              <PWAInstallButton variant="card" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-neutral-200/70 dark:border-white/10">
              <div>
                <label htmlFor="chat-bubble" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Message Bubble Style
                </label>
                <select
                  id="chat-bubble"
                  value={bubbleStyle}
                  onChange={(e) => setBubbleStyle(e.target.value as typeof bubbleStyle)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="glass">Liquid Glass</option>
                  <option value="modern">Modern Cozy</option>
                  <option value="compact">Compact Dense</option>
                </select>
              </div>
              <div>
                <label htmlFor="chat-bg" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Chat Stage Background
                </label>
                <select
                  id="chat-bg"
                  value={chatBackground}
                  onChange={(e) => setChatBackground(e.target.value as typeof chatBackground)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="clean">Clean Frosted</option>
                  <option value="warm-glow">Warm Solar Glow</option>
                  <option value="frosted-amber">Frosted Amber</option>
                  <option value="obsidian-grid">Subtle Grid</option>
                </select>
              </div>
              <div>
                <label htmlFor="chat-accent" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Chat Accent Color
                </label>
                <input
                  id="chat-accent"
                  type="color"
                  value={chatAccent}
                  onChange={(e) => setChatAccent(e.target.value)}
                  className="h-10 w-full rounded-xl border border-neutral-200 dark:border-white/15 cursor-pointer bg-transparent"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  handleSavePatch(
                    { chatPrefs: { bubbleStyle, chatBackground, accentColor: chatAccent } },
                    'Chat appearance updated!'
                  )
                }
                className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
              >
                Save Appearance
              </button>
            </div>
          </section>
        )}

        {tab === 'privacy' && (
          <section className="rounded-2xl p-6 liquid-glass space-y-5">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Account Privacy Controls</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="priv-vis" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Profile Visibility
                </label>
                <select
                  id="priv-vis"
                  value={profileVisibility}
                  onChange={(e) => setProfileVisibility(e.target.value as typeof profileVisibility)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="public">Everyone</option>
                  <option value="friends">Friends Only</option>
                  <option value="private">Private</option>
                </select>
              </div>
              <div>
                <label htmlFor="priv-dm" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Direct Messages From
                </label>
                <select
                  id="priv-dm"
                  value={messagePermission}
                  onChange={(e) => setMessagePermission(e.target.value as typeof messagePermission)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="everyone">Everyone</option>
                  <option value="friends">Friends Only</option>
                  <option value="none">No One</option>
                </select>
              </div>
              <div>
                <label htmlFor="priv-fr" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Friend Requests From
                </label>
                <select
                  id="priv-fr"
                  value={friendRequestPermission}
                  onChange={(e) => setFriendRequestPermission(e.target.value as typeof friendRequestPermission)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="everyone">Everyone</option>
                  <option value="mutuals">Mutual Community Members</option>
                  <option value="none">Disabled</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between p-3.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 cursor-pointer">
              <div>
                <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Show Online Presence</p>
                <p className="text-[11px] text-neutral-500">Allow others to see when you are actively online</p>
              </div>
              <input
                type="checkbox"
                checked={showOnlineStatus}
                onChange={(e) => setShowOnlineStatus(e.target.checked)}
                className="accent-[#FCCD31] w-4 h-4"
              />
            </label>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  handleSavePatch(
                    {
                      privacy: {
                        profileVisibility,
                        showOnlineStatus,
                        messagePermission,
                        friendRequestPermission,
                      },
                    },
                    'Privacy settings saved!'
                  )
                }
                className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
              >
                Save Privacy Settings
              </button>
            </div>

            <div className="pt-4 border-t border-neutral-200/70 dark:border-white/10 space-y-2">
              <h3 className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                Blocked Accounts ({blockedIds.length})
              </h3>
              {blockedIds.length === 0 ? (
                <p className="text-xs text-neutral-500">No blocked users.</p>
              ) : (
                blockedIds.map((uid) => (
                  <div key={uid} className="flex items-center justify-between text-xs py-1.5">
                    <span>{users[uid]?.displayName || uid}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/users/block/${uid}`, { method: 'DELETE' });
                        onRefreshBootstrap();
                      }}
                      className="text-[#8F6300] dark:text-[#FCCD31] font-semibold hover:underline cursor-pointer"
                    >
                      Unblock
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="pt-4 border-t border-neutral-200/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                  Privacy Policy &amp; Data Security
                </h3>
                <p className="text-[11px] text-neutral-500">
                  Read how OpenOS processes and safeguards your personal information.
                </p>
              </div>
              {onOpenPrivacyPolicy && (
                <button
                  type="button"
                  onClick={onOpenPrivacyPolicy}
                  className="h-9 px-3.5 rounded-xl border border-[#FCCD31]/40 hover:bg-[#FCCD31]/10 text-xs font-semibold text-[#8F6300] dark:text-[#FCCD31] cursor-pointer"
                >
                  View Privacy Policy
                </button>
              )}
            </div>
          </section>
        )}

        {tab === 'notifications' && (
          <section className="rounded-2xl p-6 liquid-glass space-y-4">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Notification Preferences</h2>
            {(
              [
                { key: 'messages', label: 'Direct & Group Messages' },
                { key: 'communities', label: 'Community Channel Activity' },
                { key: 'mentions', label: '@username Mentions & Replies' },
                { key: 'events', label: 'Scheduled Event Reminders' },
                { key: 'soundEnabled', label: 'In-App Notification Sounds' },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between p-3.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 cursor-pointer"
              >
                <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">{item.label}</span>
                <input
                  type="checkbox"
                  checked={notifPrefs[item.key]}
                  onChange={(e) => setNotifPrefs((p) => ({ ...p, [item.key]: e.target.checked }))}
                  className="accent-[#FCCD31] w-4 h-4"
                />
              </label>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={async () => {
                  if ('Notification' in window) {
                    const perm = await Notification.requestPermission();
                    setNotifPrefs((p) => ({ ...p, pushEnabled: perm === 'granted' }));
                    onToast(`Browser push permission: ${perm}`, 'info');
                  } else {
                    onToast('Browser push notifications are not supported in this frame.', 'info');
                  }
                }}
                className="h-9 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
              >
                Enable Browser Push Alerts
              </button>
              <button
                type="button"
                onClick={() => handleSavePatch({ notificationPrefs: notifPrefs }, 'Notification preferences saved!')}
                className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
              >
                Save Preferences
              </button>
            </div>
          </section>
        )}

        {tab === 'infrastructure' && (
          <section className="rounded-2xl p-6 liquid-glass space-y-4">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Database className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
              <span>Technical Specifications &amp; Free Feature Policy</span>
            </h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              Every customization feature in Happer — all 10 Display Name Fonts, 8 Name Effects, Name Plates, Avatar &amp;
              Banner Decorations, animated GIF profiles, custom Community Tags, emojis, stickers, and WebRTC voice/video
              rooms — is unlocked for free with zero subscription tiers.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10">
                <p className="text-neutral-500">Attachment Upload Limit</p>
                <p className="text-base font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">25 MB</p>
                <p className="text-[11px] text-neutral-400 mt-0.5">Server memory &amp; storage safeguard</p>
              </div>
              <div className="p-3.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10">
                <p className="text-neutral-500">Avatar &amp; Banner Limit</p>
                <p className="text-base font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">10 MB</p>
                <p className="text-[11px] text-neutral-400 mt-0.5">JPEG, PNG, WEBP, AVIF &amp; Animated GIF</p>
              </div>
              <div className="p-3.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10">
                <p className="text-neutral-500">Global Emojis &amp; Stickers</p>
                <p className="text-base font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">4 MB / 8 MB</p>
                <p className="text-[11px] text-neutral-400 mt-0.5">Shared library + Tenor/Curated GIFs</p>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. PLATFORM ADMIN PANEL (Authorized Admins Only)
 * ============================================================================ */

interface AdminMediaEntry {
  id: string;
  shortcode?: string;
  name: string;
  imageUrl: string;
  scope: 'global' | 'server';
  uploaderId: string;
  uploaderUsername: string;
  usageCount: number;
  featured?: boolean;
  status: 'approved' | 'pending' | 'rejected';
  createdAt: string;
}

interface AdminOverviewData {
  stats: {
    totalUsers: number;
    activeUsers: number;
    totalCommunities: number;
    totalMessages: number;
    openReports: number;
    bannedAccounts: number;
    globalEmojis?: number;
    globalStickers?: number;
  };
  recentRegistrations: UserProfileData[];
  reports: SafetyReportItem[];
  auditLogs: AuditLogRecord[];
  communities: Array<CommunitySpace & { ownerUsername?: string; memberCount?: number }>;
  globalEmojis?: AdminMediaEntry[];
  globalStickers?: AdminMediaEntry[];
  announcements: { id: string; title: string; body: string; createdAt: string; authorId: string }[];
  systemConfig: {
    registrationOpen: boolean;
    strictMediaReview?: boolean;
    maxUploadMb: number;
    maxVoiceParticipants: number;
    rateLimitPerMinute: number;
  };
}

interface AdminPanelViewProps {
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
  onRefreshBootstrap: () => void;
}

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({ onToast, onRefreshBootstrap }) => {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [mediaTab, setMediaTab] = useState<'emoji' | 'sticker'>('emoji');
  const [mediaStatusFilter, setMediaStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'featured'>('all');
  const [mediaSearch, setMediaSearch] = useState('');

  const fetchAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<AdminOverviewData>('/api/admin/overview');
      setData(res);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Admin authorization required.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void fetchAdminData();
  }, [fetchAdminData]);

  if (loading && !data) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-neutral-500">
        Loading Platform Administration...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center">
        <div className="max-w-md space-y-2">
          <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
          <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">Access Restricted</h2>
          <p className="text-xs text-neutral-500">
            This panel is enforced by server-side RBAC for authorized platform administrators.
          </p>
        </div>
      </div>
    );
  }

  const rawMediaItems = mediaTab === 'emoji' ? data.globalEmojis || [] : data.globalStickers || [];
  const filteredMedia = rawMediaItems.filter((item) => {
    if (mediaStatusFilter === 'featured' && !item.featured) return false;
    if (
      mediaStatusFilter !== 'all' &&
      mediaStatusFilter !== 'featured' &&
      item.status !== mediaStatusFilter
    ) {
      return false;
    }
    const q = mediaSearch.trim().toLowerCase();
    if (
      q &&
      !item.name.toLowerCase().includes(q) &&
      !(item.shortcode || '').toLowerCase().includes(q) &&
      !item.uploaderUsername.toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">
              Platform Administration
            </h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Server-enforced moderation queue, global emoji &amp; sticker governance, user safety controls, and immutable audit trail.
            </p>
          </div>
          <button
            type="button"
            onClick={fetchAdminData}
            className="h-9 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {/* KPI Strip */}
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {[
            { label: 'Total Users', val: data.stats.totalUsers },
            { label: 'Active Online', val: data.stats.activeUsers },
            { label: 'Communities', val: data.stats.totalCommunities },
            { label: 'Messages', val: data.stats.totalMessages },
            { label: 'Global Emojis', val: data.stats.globalEmojis ?? (data.globalEmojis?.length || 0) },
            { label: 'Stickers', val: data.stats.globalStickers ?? (data.globalStickers?.length || 0) },
            { label: 'Open Reports', val: data.stats.openReports },
            { label: 'Suspended', val: data.stats.bannedAccounts },
          ].map((kpi) => (
            <div key={kpi.label} className="p-3.5 rounded-2xl liquid-glass">
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{kpi.label}</p>
              <p className="text-xl font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-1">{kpi.val}</p>
            </div>
          ))}
        </section>

        {/* Community Management & Auto-Join New Users */}
        <section className="rounded-2xl p-5 liquid-glass space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <Users className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Community Management, Official Verification &amp; Auto-Join</span>
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Grant or revoke the Verified Official badge on communities and configure Auto-Join New Users so newly registered accounts join automatically as standard members.
              </p>
            </div>
          </div>

          {data.communities.length === 0 ? (
            <p className="text-xs text-neutral-500 py-3">
              No communities created yet. Create a community first to manage Official Verification and Auto-Join settings.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200/80 dark:border-white/10 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                    <th className="py-2 pr-4">Community</th>
                    <th className="py-2 px-3">Owner</th>
                    <th className="py-2 px-3 text-right">Members</th>
                    <th className="py-2 px-3 text-right">Auto-Joined</th>
                    <th className="py-2 px-3">Verified Official</th>
                    <th className="py-2 px-3">Auto-Join New Users</th>
                    <th className="py-2 pl-3 text-right">Backfill Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200/70 dark:divide-white/10">
                  {data.communities.map((comm) => (
                    <tr key={comm.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {comm.iconUrl ? (
                            <img
                              src={comm.iconUrl}
                              alt={comm.name}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-xl object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-xl bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] font-bold flex items-center justify-center shrink-0">
                              {comm.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center min-w-0">
                              <span className="truncate">{comm.name}</span>
                              {comm.isVerified && <VerifiedServerBadge />}
                            </p>
                            <p className="text-[11px] text-neutral-500 truncate">
                              {comm.visibility} · {comm.category}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                        @{comm.ownerUsername || comm.ownerId}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                        {comm.memberCount ?? 0}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                        {comm.autoJoinedCount ?? 0}
                      </td>
                      <td className="py-2.5 px-3">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            aria-label={`Verify ${comm.name}`}
                            checked={Boolean(comm.isVerified)}
                            onChange={async (e) => {
                              const nextVerified = e.target.checked;
                              try {
                                await apiRequest(`/api/admin/communities/${comm.id}/verify`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ isVerified: nextVerified }),
                                });
                                void syncAdminCommunityFlagsToFirestore(comm.id, { isVerified: nextVerified }).catch(
                                  () => {}
                                );
                                onToast(
                                  nextVerified
                                    ? `Granted Verified Official badge to "${comm.name}".`
                                    : `Revoked Verified Official badge from "${comm.name}".`,
                                  'success'
                                );
                                void fetchAdminData();
                                onRefreshBootstrap();
                              } catch (err: unknown) {
                                onToast(
                                  err instanceof Error ? err.message : 'Failed to update community verification.',
                                  'error'
                                );
                              }
                            }}
                            className="accent-[#FCCD31] w-4 h-4 cursor-pointer"
                          />
                          <span className="font-medium text-neutral-700 dark:text-neutral-200 whitespace-nowrap inline-flex items-center">
                            <span>{comm.isVerified ? 'Verified' : 'Unverified'}</span>
                            {comm.isVerified && <VerifiedServerBadge />}
                          </span>
                        </label>
                      </td>
                      <td className="py-2.5 px-3">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(comm.autoJoinNewUsers)}
                            onChange={async (e) => {
                              const nextChecked = e.target.checked;
                              try {
                                await apiRequest(`/api/admin/communities/${comm.id}/auto-join`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ autoJoinNewUsers: nextChecked }),
                                });
                                void syncAdminCommunityFlagsToFirestore(comm.id, {
                                  autoJoinNewUsers: nextChecked,
                                }).catch(() => {});
                                onToast(
                                  nextChecked
                                    ? `Enabled Auto-Join New Users for "${comm.name}".`
                                    : `Disabled Auto-Join New Users for "${comm.name}".`,
                                  'success'
                                );
                                void fetchAdminData();
                                onRefreshBootstrap();
                              } catch (err: unknown) {
                                onToast(
                                  err instanceof Error ? err.message : 'Failed to update Auto-Join setting.',
                                  'error'
                                );
                              }
                            }}
                            className="accent-[#FCCD31] w-4 h-4 cursor-pointer"
                          />
                          <span className="font-medium text-neutral-700 dark:text-neutral-200 whitespace-nowrap">
                            {comm.autoJoinNewUsers ? 'Enabled' : 'Disabled'}
                          </span>
                        </label>
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await apiRequest<{ enrolledCount: number }>(
                                  `/api/admin/communities/${comm.id}/enroll-existing`,
                                  { method: 'POST' }
                                );
                                onToast(
                                  res.enrolledCount > 0
                                    ? `Enrolled ${res.enrolledCount} existing eligible users into "${comm.name}".`
                                    : `All eligible users are already members of "${comm.name}".`,
                                  'success'
                                );
                                void fetchAdminData();
                                onRefreshBootstrap();
                              } catch (err: unknown) {
                                onToast(
                                  err instanceof Error ? err.message : 'Failed to enroll existing users.',
                                  'error'
                                );
                              }
                            }}
                            className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-[11px] font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <UserPlus className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                            <span>Enroll Users</span>
                          </button>
                          <button
                            type="button"
                            title={`Delete server "${comm.name}"`}
                            onClick={async () => {
                              if (!window.confirm(`Are you sure you want to permanently delete the server "${comm.name}" from Happer? All associated channels and messages will be removed.`)) return;
                              try {
                                await apiRequest(`/api/admin/communities/${comm.id}`, { method: 'DELETE' });
                                onToast(`Permanently deleted server "${comm.name}" from Happer.`, 'info');
                                void fetchAdminData();
                                onRefreshBootstrap();
                              } catch (err: unknown) {
                                onToast(err instanceof Error ? err.message : 'Failed to delete server.', 'error');
                              }
                            }}
                            className="h-8 px-2.5 rounded-lg border border-rose-300 dark:border-rose-900/60 hover:bg-rose-600 hover:text-white text-rose-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Global Emoji & Sticker Library Governance */}
        <section className="rounded-2xl p-5 liquid-glass space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                Global Emojis &amp; Stickers Moderation
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Approve, reject, feature, or remove custom media across the shared Happer library.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setMediaTab('emoji')}
                  className={`h-7 px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    mediaTab === 'emoji'
                      ? 'bg-white dark:bg-neutral-900 text-[#8F6300] dark:text-[#FCCD31]'
                      : 'text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  Emojis ({data.globalEmojis?.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setMediaTab('sticker')}
                  className={`h-7 px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    mediaTab === 'sticker'
                      ? 'bg-white dark:bg-neutral-900 text-[#8F6300] dark:text-[#FCCD31]'
                      : 'text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  Stickers ({data.globalStickers?.length || 0})
                </button>
              </div>
              <select
                value={mediaStatusFilter}
                onChange={(e) => setMediaStatusFilter(e.target.value as typeof mediaStatusFilter)}
                aria-label="Filter media by moderation status"
                className="h-8 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending Review</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="featured">Featured</option>
              </select>
              <input
                type="text"
                value={mediaSearch}
                onChange={(e) => setMediaSearch(e.target.value)}
                placeholder="Search name or @uploader..."
                aria-label="Search uploaded emojis and stickers"
                className="h-8 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
              />
            </div>
          </div>

          {filteredMedia.length === 0 ? (
            <p className="text-xs text-neutral-500 py-4">No custom {mediaTab}s match your filter.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
              {filteredMedia.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-white/75 dark:bg-neutral-900/65 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={item.imageUrl}
                      alt={item.shortcode || item.name}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-lg object-contain bg-neutral-100 dark:bg-neutral-950 p-1 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                        {item.shortcode || item.name}{' '}
                        {item.featured ? <span className="text-[#8F6300] dark:text-[#FCCD31]">· Featured</span> : null}
                      </p>
                      <p className="text-[11px] text-neutral-500 truncate tabular-nums">
                        @{item.uploaderUsername} · {item.scope} · {item.status} · {item.usageCount} uses
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    {item.status !== 'approved' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/admin/media/${mediaTab}/${item.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: 'approved' }),
                          });
                          onToast('Approved media item.', 'success');
                          void fetchAdminData();
                          onRefreshBootstrap();
                        }}
                        className="h-7 px-2 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Approve
                      </button>
                    )}
                    {item.status !== 'rejected' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/admin/media/${mediaTab}/${item.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: 'rejected' }),
                          });
                          onToast('Rejected media item.', 'info');
                          void fetchAdminData();
                          onRefreshBootstrap();
                        }}
                        className="h-7 px-2 rounded-lg border border-[#FCCD31]/60 text-[#8F6300] dark:text-[#FCCD31] text-[11px] font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/media/${mediaTab}/${item.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ featured: !item.featured }),
                        });
                        void fetchAdminData();
                        onRefreshBootstrap();
                      }}
                      className="h-7 px-2 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] font-semibold cursor-pointer"
                    >
                      {item.featured ? 'Unfeature' : 'Feature'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${item.shortcode || item.name}`}
                      onClick={async () => {
                        await apiRequest(`/api/admin/media/${mediaTab}/${item.id}`, { method: 'DELETE' });
                        onToast('Deleted media item.', 'info');
                        void fetchAdminData();
                        onRefreshBootstrap();
                      }}
                      className="h-7 w-7 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Safety Reports & User Management */}
          <div className="lg:col-span-7 space-y-6">
            <section className="rounded-2xl p-5 liquid-glass space-y-3">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Safety Reports Queue</h2>
              {data.reports.length === 0 ? (
                <p className="text-xs text-neutral-500">Zero safety reports filed.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.reports.map((rep) => (
                    <div
                      key={rep.id}
                      className="p-3.5 rounded-xl bg-white/75 dark:bg-neutral-900/65 border border-neutral-200/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                          {rep.targetType.toUpperCase()} · {rep.targetId} · Status: {rep.status}
                        </p>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300">{rep.reason}</p>
                      </div>
                      {rep.status === 'open' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/reports/${rep.id}/resolve`, {
                                method: 'POST',
                                body: JSON.stringify({ status: 'resolved' }),
                              });
                              onToast('Report marked resolved.', 'success');
                              void fetchAdminData();
                            }}
                            className="h-8 px-3 rounded-lg bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                          >
                            Resolve
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/reports/${rep.id}/resolve`, {
                                method: 'POST',
                                body: JSON.stringify({ status: 'dismissed' }),
                              });
                              void fetchAdminData();
                            }}
                            className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 text-xs cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl p-5 liquid-glass space-y-3">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">User Management</h2>
              <div className="divide-y divide-neutral-200/70 dark:divide-white/10">
                {data.recentRegistrations.map((u) => (
                  <div key={u.uid} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {u.displayName} (@{u.username}) {u.isPlatformAdmin ? '· Admin' : ''}
                      </p>
                      <p className="text-[11px] text-neutral-500 tabular-nums">
                        Joined {new Date(u.createdAt).toLocaleDateString()} · {u.banned ? 'Suspended' : u.status}
                        {u.uploadSuspended ? ' · Uploads Restricted' : ''}
                      </p>
                    </div>
                    {!u.isPlatformAdmin && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/api/admin/users/${u.uid}/upload-suspend`, { method: 'POST' });
                              onToast(`Toggled media upload access for @${u.username}`, 'info');
                              void fetchAdminData();
                            } catch (err: unknown) {
                              onToast(err instanceof Error ? err.message : 'Action failed.', 'error');
                            }
                          }}
                          className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] font-semibold cursor-pointer"
                        >
                          {u.uploadSuspended ? 'Allow Uploads' : 'Mute Uploads'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/api/admin/users/${u.uid}/ban-toggle`, { method: 'POST' });
                              onToast(`Updated account status for @${u.username}`, 'info');
                              void fetchAdminData();
                            } catch (err: unknown) {
                              onToast(err instanceof Error ? err.message : 'Action failed.', 'error');
                            }
                          }}
                          className={`h-8 px-3 rounded-lg font-semibold cursor-pointer ${
                            u.banned
                              ? 'bg-emerald-600 text-white'
                              : 'border border-rose-300 text-rose-600 hover:bg-rose-600 hover:text-white'
                          }`}
                        >
                          {u.banned ? 'Restore' : 'Suspend'}
                        </button>
                        <button
                          type="button"
                          title={`Permanently delete user @${u.username}`}
                          onClick={async () => {
                            if (!window.confirm(`Are you sure you want to permanently delete user @${u.username} from Happer? All user data, sessions, and memberships will be removed.`)) return;
                            try {
                              await apiRequest(`/api/admin/users/${u.uid}`, { method: 'DELETE' });
                              onToast(`Permanently deleted user @${u.username} from Happer.`, 'info');
                              void fetchAdminData();
                              onRefreshBootstrap();
                            } catch (err: unknown) {
                              onToast(err instanceof Error ? err.message : 'Failed to delete user.', 'error');
                            }
                          }}
                          className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Announcements, System Config & Audit Logs */}
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!annTitle.trim() || !annBody.trim()) return;
                await apiRequest('/api/admin/announcements', {
                  method: 'POST',
                  body: JSON.stringify({ title: annTitle.trim(), body: annBody.trim() }),
                });
                setAnnTitle('');
                setAnnBody('');
                onToast('Platform announcement broadcast to all users!', 'success');
                void fetchAdminData();
                onRefreshBootstrap();
              }}
              className="rounded-2xl p-5 liquid-glass space-y-3"
            >
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Broadcast Platform Announcement</span>
              </h2>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Announcement headline"
                aria-label="Announcement headline"
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
              <textarea
                rows={2}
                required
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Message delivered to Home & Notifications..."
                aria-label="Announcement body"
                className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
              <button
                type="submit"
                className="w-full h-9 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
              >
                Publish Announcement
              </button>
            </form>

            <section className="rounded-2xl p-5 liquid-glass space-y-3">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">System Configuration</h2>
              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="text-neutral-700 dark:text-neutral-300">Allow New Account Registrations</span>
                <input
                  type="checkbox"
                  checked={data.systemConfig.registrationOpen}
                  onChange={async (e) => {
                    await apiRequest('/api/admin/system-config', {
                      method: 'PATCH',
                      body: JSON.stringify({ registrationOpen: e.target.checked }),
                    });
                    void fetchAdminData();
                  }}
                  className="accent-[#FCCD31] w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="text-neutral-700 dark:text-neutral-300">Require Review for Global Emoji/Sticker Uploads</span>
                <input
                  type="checkbox"
                  checked={Boolean(data.systemConfig.strictMediaReview)}
                  onChange={async (e) => {
                    await apiRequest('/api/admin/system-config', {
                      method: 'PATCH',
                      body: JSON.stringify({ strictMediaReview: e.target.checked }),
                    });
                    void fetchAdminData();
                  }}
                  className="accent-[#FCCD31] w-4 h-4"
                />
              </label>
              <p className="text-[11px] text-neutral-500 tabular-nums">
                Max Upload: {data.systemConfig.maxUploadMb} MB · Voice Mesh Cap: {data.systemConfig.maxVoiceParticipants}{' '}
                peers · Rate Window: {data.systemConfig.rateLimitPerMinute}/min
              </p>
            </section>

            <section className="rounded-2xl p-5 liquid-glass space-y-3">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Immutable Audit Logs</h2>
              <div className="max-h-64 overflow-y-auto space-y-2">
                {data.auditLogs.slice(0, 20).map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 text-xs"
                  >
                    <div className="flex items-center justify-between text-[11px] text-neutral-400 tabular-nums">
                      <span className="font-mono font-semibold text-[#8F6300] dark:text-[#FCCD31]">{log.event}</span>
                      <span>{new Date(log.createdAt).toLocaleTimeString()}</span>
                    </div>
                    <p className="text-neutral-700 dark:text-neutral-200 mt-0.5">{log.summary}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
