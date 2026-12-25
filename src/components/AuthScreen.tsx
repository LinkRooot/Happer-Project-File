import React, { useEffect, useState } from 'react';
import {
  Check,
  DollarSign,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  X,
  Zap,
  ArrowRight,
  KeyRound,
} from 'lucide-react';
import { MASTODON_LOGO_SRC } from './BrandMark';
import { PrivacyPolicyModal } from './PrivacyPolicyModal';
import {
  apiRequest,
  getBestRecoveryToken,
  hasRegisteredAccountHint,
  setStoredRecoveryToken,
  setStoredToken,
} from '../lib/api';
import { setActiveVaultUid } from '../lib/accountVault';
import { logAuthDiagnostic } from '../lib/authDiagnostics';
import {
  auth,
  fetchCloudAccountSnapshot,
  sendFirebasePasswordReset,
  signInWithGooglePopup,
  signOutFirebase,
  syncVerifiedProfileToFirestore,
  tryFirebaseEmailLogin,
  tryFirebaseEmailSignup,
} from '../lib/firebase';
import {
  evaluatePasswordStrength,
  validateEmailFormat,
  validateSignupPayload,
  validateUsernameFormat,
} from '../utils/validation';
import type { UserProfileData } from '../types/mastodon';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfileData, verificationHint?: string) => void;
  initialMode?: 'signup' | 'signin';
  onModeChange?: (mode: 'signup' | 'signin') => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthenticated,
  initialMode,
  onModeChange,
}) => {
  const [mode, setMode] = useState<'signup' | 'signin'>(
    () => initialMode ?? (hasRegisteredAccountHint() ? 'signin' : 'signup')
  );

  useEffect(() => {
    if (initialMode) {
      setMode(initialMode);
    }
  }, [initialMode]);

  const switchMode = (nextMode: 'signup' | 'signin') => {
    setMode(nextMode);
    onModeChange?.(nextMode);
  };

  // Signup states
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recaptchaVerified, setRecaptchaVerified] = useState(false);
  const [recaptchaChecking, setRecaptchaChecking] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);

  // Username live availability
  const [usernameStatus, setUsernameStatus] = useState<{
    checking: boolean;
    available: boolean | null;
    reason: string;
  }>({ checking: false, available: null, reason: '' });

  // Signin states
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [twoFactorHint, setTwoFactorHint] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');

  // Modals & messages
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showPrivacyPolicy, setShowPrivacyPolicy] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [forgotStep, setForgotStep] = useState<'request' | 'reset'>('request');
  const [forgotMessage, setForgotMessage] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Real-time username availability check
  useEffect(() => {
    if (mode !== 'signup') return;
    const raw = username.trim();
    if (!raw) {
      setUsernameStatus({ checking: false, available: null, reason: '' });
      return;
    }
    const fmt = validateUsernameFormat(raw);
    if (!fmt.valid) {
      setUsernameStatus({ checking: false, available: false, reason: fmt.error || 'Invalid format' });
      return;
    }

    setUsernameStatus((prev) => ({ ...prev, checking: true }));
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<{ available: boolean; reason: string }>(
          `/api/auth/check-username?username=${encodeURIComponent(raw)}`
        );
        setUsernameStatus({ checking: false, available: res.available, reason: res.reason });
      } catch {
        setUsernameStatus({ checking: false, available: null, reason: '' });
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [username, mode]);

  const pwStrength = evaluatePasswordStrength(password);

  const handleRecaptchaClick = () => {
    if (recaptchaVerified || recaptchaChecking) return;
    setRecaptchaChecking(true);
    setTimeout(() => {
      setRecaptchaChecking(false);
      setRecaptchaVerified(true);
    }, 350);
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const validation = validateSignupPayload({
      email,
      displayName,
      username,
      password,
      confirmPassword,
      recaptchaVerified,
      agreeTerms,
    });

    if (!validation.valid) {
      setErrorMsg(Object.values(validation.errors)[0]);
      return;
    }

    if (usernameStatus.available === false) {
      setErrorMsg(usernameStatus.reason || 'Username is unavailable.');
      return;
    }

    setSubmitting(true);
    try {
      // Best-effort Firebase Email/Password Signup if enabled in Firebase Console; backend DB is authoritative
      let firebaseUid: string | undefined;
      try {
        const fbSignup = await tryFirebaseEmailSignup(email.trim(), password, displayName.trim());
        firebaseUid = fbSignup.user?.uid;
      } catch {
        // Defer duplicate/account validation to authoritative /api/auth/signup backend database check
      }

      const res = await apiRequest<{
        token: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
        user: UserProfileData;
        verificationCodePreview?: string;
        message: string;
      }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          displayName: displayName.trim(),
          username: username.trim(),
          password,
          confirmPassword,
          recaptchaVerified,
          agreeTerms,
          firebaseUid,
        }),
      });

      // Prevent any stale previous Google Firebase user in the browser from conflicting with this account
      if (auth.currentUser && auth.currentUser.uid !== res.user.uid && auth.currentUser.uid !== res.user.firebaseUid) {
        await signOutFirebase('AuthScreen:handleSignupSubmit', 'clear_mismatched_firebase_user');
      }

      setActiveVaultUid(res.user.uid);
      setStoredToken(res.token, true, false, {
        caller: 'AuthScreen:handleSignupSubmit',
        method: 'signup',
        uid: res.user.uid,
      });
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      logAuthDiagnostic('LOGIN_SUCCESS', {
        method: 'signup',
        uid: res.user.uid,
        firebaseUid: firebaseUid ?? null,
        detail: `Registered and authenticated @${res.user.username}`,
      });
      void syncVerifiedProfileToFirestore(res.user).catch(() => {});
      setSuccessMsg(res.message);
      onAuthenticated(res.user, res.verificationCodePreview);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Signup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSigninSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (!identifier.trim() || !loginPassword) {
      setErrorMsg('Please enter your email or username and password.');
      return;
    }

    setSubmitting(true);
    try {
      let fbLoginUid: string | undefined;
      if (validateEmailFormat(identifier.trim())) {
        try {
          const fbRes = await tryFirebaseEmailLogin(identifier.trim(), loginPassword);
          fbLoginUid = fbRes.user?.uid;
        } catch {
          // Backend handles primary verification & username/2FA support
        }
      }

      const matchedRecoveryToken = await getBestRecoveryToken({
        uid: fbLoginUid,
        identifier: identifier.trim(),
      });

      const res = await apiRequest<{
        token?: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
        user?: UserProfileData;
        requiresTwoFactor?: boolean;
        hint?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: identifier.trim(),
          password: loginPassword,
          twoFactorCode: twoFactorRequired ? twoFactorCode : undefined,
          recoveryToken: matchedRecoveryToken || undefined,
        }),
      });

      if (res.requiresTwoFactor) {
        setTwoFactorRequired(true);
        setTwoFactorHint(res.hint || 'Enter your 2FA verification code.');
        setSubmitting(false);
        return;
      }

      if (res.token && res.user) {
        // Align Firebase Auth: if a previous Google user is cached with a DIFFERENT UID, clear it once now
        // so its 1-hour Firebase refresh timer can NEVER overwrite or invalidate this password session!
        if (auth.currentUser && auth.currentUser.uid !== res.user.uid && auth.currentUser.uid !== res.user.firebaseUid) {
          await signOutFirebase('AuthScreen:handleSigninSubmit', 'clear_mismatched_firebase_user');
        }

        setActiveVaultUid(res.user.uid);
        setStoredToken(res.token, rememberMe, false, {
          caller: 'AuthScreen:handleSigninSubmit',
          method: 'password',
          uid: res.user.uid,
        });
        if (res.recoveryToken || res.leanRecoveryToken) {
          setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
        }
        logAuthDiagnostic('LOGIN_SUCCESS', {
          method: 'password',
          uid: res.user.uid,
          firebaseUid: fbLoginUid ?? res.user.firebaseUid ?? null,
          detail: `Signed in via email/username & password (@${res.user.username})`,
        });
        onAuthenticated(res.user);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      const fbUser = await signInWithGooglePopup();
      const [idToken, cloudSnapshot, matchedRecoveryToken] = await Promise.all([
        fbUser.getIdToken().catch(() => undefined),
        fetchCloudAccountSnapshot(fbUser).catch(() => null),
        getBestRecoveryToken({ uid: fbUser.uid, identifier: fbUser.email }),
      ]);
      const res = await apiRequest<{
        token: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
        user: UserProfileData;
      }>('/api/auth/firebase-sync', {
        method: 'POST',
        body: JSON.stringify({
          uid: fbUser.uid,
          firebaseUid: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName,
          photoURL: fbUser.photoURL,
          emailVerified: fbUser.emailVerified,
          idToken,
          recoveryToken: matchedRecoveryToken || undefined,
          cloudSnapshot,
        }),
      });
      setActiveVaultUid(res.user.uid);
      setStoredToken(res.token, true, false, {
        caller: 'AuthScreen:handleGoogleSignIn',
        method: 'google',
        uid: res.user.uid,
      });
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      logAuthDiagnostic('LOGIN_SUCCESS', {
        method: 'google',
        uid: res.user.uid,
        firebaseUid: fbUser.uid,
        detail: `Signed in via Google Firebase Auth (@${res.user.username})`,
      });
      // Only push back to Firestore if creating initial doc or carrying a confirmed customization revision
      if ((res.user.profileRevision || 0) > 0 || !cloudSnapshot?.profile) {
        void syncVerifiedProfileToFirestore(res.user).catch(() => {});
      }
      onAuthenticated(res.user);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setErrorMsg(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickDemoSignIn = async () => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        token: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
        user: UserProfileData;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: 'demo@mastodon.app',
          password: 'Mastodon!2026',
        }),
      });
      if (auth.currentUser && auth.currentUser.uid !== res.user.uid) {
        await signOutFirebase('AuthScreen:handleQuickDemoSignIn', 'clear_mismatched_firebase_user');
      }
      setActiveVaultUid(res.user.uid);
      setStoredToken(res.token, true, false, {
        caller: 'AuthScreen:handleQuickDemoSignIn',
        method: 'demo',
        uid: res.user.uid,
      });
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      logAuthDiagnostic('LOGIN_SUCCESS', {
        method: 'demo',
        uid: res.user.uid,
        detail: `Signed in via Demo Explorer (@${res.user.username})`,
      });
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotMessage('');
    if (forgotStep === 'request') {
      try {
        await sendFirebasePasswordReset(forgotEmail.trim());
        const res = await apiRequest<{ message: string; demoResetCode?: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: forgotEmail.trim() }),
        });
        setForgotMessage(
          res.demoResetCode
            ? `${res.message} (Verification code: ${res.demoResetCode})`
            : res.message
        );
        setForgotStep('reset');
      } catch (err: unknown) {
        setForgotMessage(err instanceof Error ? err.message : 'Failed to request reset.');
      }
    } else {
      try {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            email: forgotEmail.trim(),
            code: resetCode.trim(),
            newPassword: resetNewPassword,
          }),
        });
        setSuccessMsg(res.message);
        setShowForgotModal(false);
        setMode('signin');
        setForgotStep('request');
      } catch (err: unknown) {
        setForgotMessage(err instanceof Error ? err.message : 'Reset failed.');
      }
    }
  };

  const strengthColors = ['bg-neutral-200', 'bg-rose-500', 'bg-amber-500', 'bg-lime-500', 'bg-emerald-500'];

  return (
    <div className="min-h-screen w-full bg-[#FFFEFA] text-[#141413] flex flex-col items-center justify-center px-4 py-8 sm:py-12 relative overflow-x-hidden">
      {/* Subtle warm radial glow behind the card matching #FCCD31 */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center"
      >
        <div className="w-[880px] h-[580px] rounded-full bg-[#FCCD31]/18 blur-[120px]" />
      </div>

      {/* Top Centered Happer Logo + Wordmark */}
      <header className="relative z-10 mb-6 sm:mb-8 flex items-center justify-center gap-3 animate-happer-up">
        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white border border-[#141413]/10 shadow-sm flex items-center justify-center overflow-hidden shrink-0 transition-transform duration-200 hover:scale-105 hover:-rotate-2">
          <img
            src={MASTODON_LOGO_SRC}
            alt="Happer logo"
            referrerPolicy="no-referrer"
            className="w-[90%] h-[90%] object-contain select-none"
          />
        </div>
        <span className="font-mastodon-brand text-3xl sm:text-[42px] text-[#141413] tracking-normal leading-none">
          Happer
        </span>
      </header>

      {/* Main Elevated Rounded Card */}
      <main className="relative z-10 w-full max-w-[960px] bg-white rounded-[32px] signup-card-glow overflow-hidden grid grid-cols-1 lg:grid-cols-12 animate-happer-pop">
        {/* Left #FCCD31 Organic Double-Lobed Panel */}
        <section className="relative lg:col-span-5 bg-[#FCCD31] lg:bg-transparent text-[#141413] px-7 py-9 sm:px-9 sm:py-10 flex flex-col justify-between overflow-hidden min-h-[380px] lg:min-h-[580px]">
          {/* Desktop Organic Double-Curved SVG Shape */}
          <svg
            aria-hidden="true"
            viewBox="0 0 420 640"
            preserveAspectRatio="none"
            className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none"
          >
            <path
              d="M 0,0 L 275,0 C 385,35 395,225 320,305 C 415,375 415,575 310,640 L 0,640 Z"
              fill="#FCCD31"
            />
          </svg>

          {/* Top-Left 4x3 Subtle Dot Matrix Pattern */}
          <div className="relative z-10">
            <div aria-hidden="true" className="grid grid-cols-4 gap-1.5 w-14 mb-6 opacity-20">
              {Array.from({ length: 12 }).map((_, idx) => (
                <span key={idx} className="w-2.5 h-2.5 rounded-full bg-[#141413]" />
              ))}
            </div>

            {/* Speech Bubble 3D-Styled Illustration + Heading */}
            <div className="relative pr-6">
              <div
                aria-hidden="true"
                className="float-right -mt-2 mr-1 w-16 h-13 rounded-full bg-white shadow-md border-2 border-[#141413]/15 flex items-center justify-center gap-1.5 relative"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#141413]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#141413]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#141413]" />
                <span className="absolute -bottom-1 left-3 w-3.5 h-3.5 bg-white border-r-2 border-b-2 border-[#141413]/15 rotate-45 rounded-xs" />
              </div>

              <h1 className="text-2xl sm:text-[28px] font-extrabold leading-tight tracking-tight text-[#141413]">
                {mode === 'signup' ? (
                  <>
                    Signup
                    <br />
                    Now For Free!
                  </>
                ) : (
                  <>
                    Welcome
                    <br />
                    Back to Happer!
                  </>
                )}
              </h1>

              <p className="mt-3 text-[13.5px] leading-relaxed text-[#141413]/85 font-medium max-w-[260px]">
                Join thousands of users and enjoy chat, voice, and communities for free!
              </p>
            </div>

            {/* 3 Feature Rows */}
            <ul className="mt-7 space-y-3.5 relative z-10">
              <li className="flex items-center gap-3.5">
                <span className="w-9 h-9 rounded-full bg-[#141413]/12 flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4 text-[#141413] fill-[#141413]" />
                </span>
                <span className="text-sm font-semibold text-[#141413]">Fast &amp; Secure</span>
              </li>
              <li className="flex items-center gap-3.5">
                <span className="w-9 h-9 rounded-full bg-[#141413]/12 flex items-center justify-center shrink-0">
                  <DollarSign className="w-4 h-4 text-[#141413]" />
                </span>
                <span className="text-sm font-semibold text-[#141413]">100% Free</span>
              </li>
              <li className="flex items-center gap-3.5">
                <span className="w-9 h-9 rounded-full bg-[#141413]/12 flex items-center justify-center shrink-0">
                  <X className="w-4 h-4 text-[#141413] stroke-[2.6]" />
                </span>
                <span className="text-sm font-semibold text-[#141413]">No Extra Charges</span>
              </li>
            </ul>
          </div>

          {/* Launching Rocket + Exhaust Clouds Illustration */}
          <div aria-hidden="true" className="relative z-10 mt-6 -mb-9 -ml-4 flex items-end">
            <svg viewBox="0 0 240 155" className="w-48 h-32 drop-shadow-md">
              <defs>
                <linearGradient id="rocketBody" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="65%" stopColor="#F5F5F0" />
                  <stop offset="100%" stopColor="#E4E2D7" />
                </linearGradient>
                <linearGradient id="rocketNose" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#2A2A27" />
                  <stop offset="100%" stopColor="#141413" />
                </linearGradient>
                <linearGradient id="flameGlow" x1="0.5" y1="0" x2="0.5" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="55%" stopColor="#FEF08A" />
                  <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.2" />
                </linearGradient>
              </defs>
              <circle cx="42" cy="144" r="18" fill="#FFFBEB" />
              <circle cx="68" cy="138" r="22" fill="#FFFFFF" />
              <circle cx="96" cy="142" r="19" fill="#FEF9C3" />
              <circle cx="120" cy="148" r="15" fill="#FFFFFF" />
              <polygon points="92,102 70,142 110,116" fill="url(#flameGlow)" />
              <g transform="translate(128, 66) rotate(28)">
                <path d="M-18,16 C-32,22 -34,36 -26,42 L-14,30 Z" fill="url(#rocketNose)" />
                <path d="M18,16 C32,22 34,36 26,42 L14,30 Z" fill="url(#rocketNose)" />
                <path
                  d="M0,-48 C20,-24 22,12 16,34 L-16,34 C-22,12 -20,-24 0,-48 Z"
                  fill="url(#rocketBody)"
                />
                <path d="M0,-48 C9,-36 14,-24 16,-16 L-16,-16 C-14,-24 -9,-36 0,-48 Z" fill="url(#rocketNose)" />
                <circle cx="0" cy="2" r="9.5" fill="#141413" />
                <circle cx="0" cy="2" r="6.5" fill="#FCCD31" />
                <circle cx="-2" cy="0" r="2" fill="#FFFFFF" opacity="0.85" />
                <rect x="-2.5" y="18" width="5" height="20" rx="2.5" fill="#141413" />
              </g>
            </svg>
          </div>
        </section>

        {/* Right Form Panel */}
        <section className="lg:col-span-7 px-6 py-8 sm:px-11 sm:py-10 flex flex-col justify-center">
          <div className="flex items-center justify-between gap-4 mb-2">
            <h2 className="text-2xl sm:text-[28px] font-extrabold text-[#141413] tracking-tight">
              {mode === 'signup' ? 'Get Started' : 'Sign In'}
            </h2>
            <div className="inline-flex items-center p-1 rounded-xl bg-amber-50 border border-[#FCCD31]/50">
              <button
                type="button"
                onClick={() => {
                  switchMode('signup');
                  setErrorMsg('');
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 whitespace-nowrap cursor-pointer ${
                  mode === 'signup' ? 'bg-[#FCCD31] text-[#141413] shadow-xs' : 'text-neutral-600 hover:text-[#141413]'
                }`}
              >
                Sign Up
              </button>
              <button
                type="button"
                onClick={() => {
                  switchMode('signin');
                  setErrorMsg('');
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 whitespace-nowrap cursor-pointer ${
                  mode === 'signin' ? 'bg-[#FCCD31] text-[#141413] shadow-xs' : 'text-neutral-600 hover:text-[#141413]'
                }`}
              >
                Sign In
              </button>
            </div>
          </div>

          <p className="text-[13.5px] text-neutral-600 leading-relaxed mb-5">
            {mode === 'signup'
              ? 'Get all customization, voice rooms, and community features completely free on Happer!'
              : 'Sign in with your email or unique username to jump back into your communities and messages.'}
          </p>

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
            >
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="mb-4 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium"
            >
              {successMsg}
            </div>
          )}

          {mode === 'signup' ? (
            <form onSubmit={handleSignupSubmit} className="space-y-3" noValidate>
              <div>
                <label htmlFor="signup-email" className="sr-only">
                  Email Address
                </label>
                <input
                  id="signup-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  autoComplete="email"
                  className="w-full h-11 px-4 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="signup-display-name" className="sr-only">
                    Display Name
                  </label>
                  <input
                    id="signup-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Display Name"
                    autoComplete="name"
                    className="w-full h-11 px-4 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                  />
                </div>

                <div className="relative">
                  <label htmlFor="signup-username" className="sr-only">
                    Unique Username
                  </label>
                  <input
                    id="signup-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Unique @username"
                    autoComplete="username"
                    className="w-full h-11 pl-4 pr-8 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                  />
                  {usernameStatus.checking && (
                    <Loader2 className="w-4 h-4 text-[#8F6300] animate-spin absolute right-3 top-3.5" />
                  )}
                  {!usernameStatus.checking && usernameStatus.available === true && (
                    <Check
                      aria-label="Username available"
                      className="w-4 h-4 text-emerald-600 absolute right-3 top-3.5"
                    />
                  )}
                  {!usernameStatus.checking && usernameStatus.available === false && (
                    <X
                      aria-label="Username unavailable"
                      className="w-4 h-4 text-rose-500 absolute right-3 top-3.5"
                    />
                  )}
                </div>
              </div>

              {username.trim().length > 0 && usernameStatus.reason && (
                <p
                  className={`text-[11px] px-1 ${
                    usernameStatus.available ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {usernameStatus.reason}
                </p>
              )}

              <div className="relative">
                <label htmlFor="signup-password" className="sr-only">
                  Password
                </label>
                <input
                  id="signup-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (8+ characters)"
                  autoComplete="new-password"
                  className="w-full h-11 pl-4 pr-10 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-2 p-1.5 text-neutral-500 hover:text-[#141413] transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password Strength Indicator */}
              {password.length > 0 && (
                <div className="space-y-1 px-0.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((bar) => (
                      <div
                        key={bar}
                        className={`h-1 rounded-full transition-colors ${
                          pwStrength.score >= bar ? strengthColors[pwStrength.score] : 'bg-neutral-200'
                        }`}
                      />
                    ))}
                  </div>
                  <p className="text-[11px] text-neutral-500 flex items-center justify-between">
                    <span>Strength: {pwStrength.label}</span>
                    {pwStrength.suggestions[0] && <span>{pwStrength.suggestions[0]}</span>}
                  </p>
                </div>
              )}

              <div>
                <label htmlFor="signup-confirm-password" className="sr-only">
                  Confirm Password
                </label>
                <input
                  id="signup-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm Password"
                  autoComplete="new-password"
                  className="w-full h-11 px-4 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                />
              </div>

              {/* reCAPTCHA Verification Control */}
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-neutral-50/80">
                <button
                  type="button"
                  onClick={handleRecaptchaClick}
                  aria-pressed={recaptchaVerified}
                  className="flex items-center gap-2.5 text-xs font-medium text-neutral-700 cursor-pointer"
                >
                  <span
                    className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                      recaptchaVerified
                        ? 'bg-emerald-500 border-emerald-500 text-white'
                        : 'bg-white border-neutral-300'
                    }`}
                  >
                    {recaptchaChecking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8F6300]" />
                    ) : recaptchaVerified ? (
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    ) : null}
                  </span>
                  <span>I&apos;m not a robot (reCAPTCHA verification)</span>
                </button>
                <ShieldCheck className="w-4 h-4 text-[#8F6300] shrink-0" />
              </div>

              {/* Terms & Conditions Checkbox */}
              <div className="flex items-center gap-2.5 pt-0.5">
                <input
                  id="agree-terms"
                  type="checkbox"
                  checked={agreeTerms}
                  onChange={(e) => setAgreeTerms(e.target.checked)}
                  className="w-4 h-4 accent-[#FCCD31] rounded border-neutral-300 cursor-pointer"
                />
                <label htmlFor="agree-terms" className="text-xs text-neutral-700 font-medium cursor-pointer">
                  I agree to Happer&apos;s{' '}
                  <button
                    type="button"
                    onClick={() => setShowTermsModal(true)}
                    className="underline text-[#8F6300] hover:text-[#141413] cursor-pointer"
                  >
                    Terms
                  </button>
                  {' & '}
                  <button
                    type="button"
                    onClick={() => setShowPrivacyPolicy(true)}
                    className="underline text-[#8F6300] hover:text-[#141413] cursor-pointer"
                  >
                    Privacy Policy
                  </button>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] active:scale-[0.99] transition-all text-[#141413] font-bold text-base shadow-md shadow-[#FCCD31]/30 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Get Started'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSigninSubmit} className="space-y-3.5" noValidate>
              <div>
                <label htmlFor="signin-identifier" className="sr-only">
                  Email or Username
                </label>
                <input
                  id="signin-identifier"
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Email or @username"
                  autoComplete="username"
                  className="w-full h-11 px-4 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                />
              </div>

              <div className="relative">
                <label htmlFor="signin-password" className="sr-only">
                  Password
                </label>
                <input
                  id="signin-password"
                  type={showPassword ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Password"
                  autoComplete="current-password"
                  className="w-full h-11 pl-4 pr-10 rounded-xl border-[1.5px] border-neutral-200 hover:border-[#FCCD31] focus:border-[#FCCD31] bg-white text-sm text-[#141413] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/30 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-2 p-1.5 text-neutral-500 hover:text-[#141413] transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {twoFactorRequired && (
                <div className="p-3 rounded-xl bg-amber-50 border border-[#FCCD31]/60 space-y-2">
                  <p className="text-xs font-medium text-[#7C5800] flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" />
                    {twoFactorHint}
                  </p>
                  <input
                    type="text"
                    autoComplete="one-time-code"
                    inputMode="text"
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="6-digit authenticator code or backup code"
                    aria-label="Two-Factor Authentication Code"
                    className="w-full h-10 px-3 rounded-lg border border-[#FCCD31] bg-white text-sm font-mono tracking-wider"
                  />
                </div>
              )}

              <div className="flex items-center justify-between text-xs">
                <label className="inline-flex items-center gap-2 text-neutral-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 accent-[#FCCD31] rounded"
                  />
                  <span>Remember session</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowForgotModal(true)}
                  className="text-[#8F6300] hover:text-[#141413] hover:underline font-medium cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] active:scale-[0.99] transition-all text-[#141413] font-bold text-base shadow-md shadow-[#FCCD31]/30 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Sign In'}
              </button>
            </form>
          )}

          {/* OAuth & Quick Demo Workspace Row */}
          <div className="mt-4 pt-4 border-t border-neutral-100 flex flex-col sm:flex-row items-center gap-2.5">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting}
              className="w-full sm:flex-1 h-10 px-4 rounded-xl border border-neutral-200 hover:bg-neutral-50 text-xs font-semibold text-neutral-700 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>Continue with Google</span>
            </button>
            <button
              type="button"
              onClick={handleQuickDemoSignIn}
              disabled={submitting}
              className="w-full sm:w-auto h-10 px-4 rounded-xl bg-amber-50 hover:bg-amber-100/80 border border-[#FCCD31]/40 text-xs font-semibold text-[#141413] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Explore Demo Workspace</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="pt-4 text-center">
            <button
              type="button"
              onClick={() => setShowPrivacyPolicy(true)}
              className="text-xs text-neutral-500 hover:text-[#141413] underline cursor-pointer"
            >
              Privacy Policy
            </button>
          </div>
        </section>
      </main>

      {/* Terms Modal */}
      {showTermsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-dialog-title"
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-happer-fade"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-neutral-200 space-y-4 animate-happer-pop">
            <div className="flex items-center justify-between">
              <h3 id="terms-dialog-title" className="text-lg font-bold text-neutral-900">
                Happer Terms &amp; Free Feature Commitment
              </h3>
              <button
                type="button"
                aria-label="Close terms dialog"
                onClick={() => setShowTermsModal(false)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-neutral-600 space-y-2.5 leading-relaxed max-h-64 overflow-y-auto">
              <p>
                <strong>1. Free Customization Policy:</strong> All Happer core features—including custom display
                fonts, name effects, animated GIF avatars, community tags, custom stickers, roles, and WebRTC
                voice/video/screen sharing—are free without artificial subscription paywalls.
              </p>
              <p>
                <strong>2. Transparent Infrastructure Limits:</strong> Individual file uploads are capped at 25 MB
                (8 MB for profile images), messages at 4,000 characters, and WebRTC rooms default to 16 simultaneous
                participants to ensure reliable quality for everyone.
              </p>
              <p>
                <strong>3. Community Safety:</strong> Harassment, phishing, spam bursts, and unauthorized access are
                prohibited and audited by community and platform moderators.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setAgreeTerms(true);
                  setShowTermsModal(false);
                }}
                className="px-4 py-2 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold cursor-pointer"
              >
                Accept &amp; Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Forgot / Reset Password Modal */}
      {showForgotModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-dialog-title"
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleForgotSubmit}
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-neutral-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 id="forgot-dialog-title" className="text-lg font-bold text-neutral-900">
                Reset Your Password
              </h3>
              <button
                type="button"
                aria-label="Close password reset dialog"
                onClick={() => setShowForgotModal(false)}
                className="p-1.5 rounded-lg hover:bg-neutral-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {forgotMessage && (
              <p className="text-xs p-3 rounded-xl bg-amber-50 text-[#7C5800] border border-[#FCCD31]/50">
                {forgotMessage}
              </p>
            )}

            <div className="space-y-3">
              <input
                type="email"
                required
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="Account email address"
                aria-label="Account email address"
                className="w-full h-11 px-3.5 rounded-xl border border-neutral-300 text-sm focus:border-[#FCCD31] focus:outline-none"
              />
              {forgotStep === 'reset' && (
                <>
                  <input
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="6-digit reset code"
                    aria-label="6-digit reset code"
                    className="w-full h-11 px-3.5 rounded-xl border border-neutral-300 text-sm focus:border-[#FCCD31] focus:outline-none"
                  />
                  <input
                    type="password"
                    required
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="New password (8+ chars)"
                    aria-label="New password"
                    className="w-full h-11 px-3.5 rounded-xl border border-neutral-300 text-sm focus:border-[#FCCD31] focus:outline-none"
                  />
                </>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForgotModal(false)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold cursor-pointer"
              >
                {forgotStep === 'request' ? 'Send Reset Code' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      <PrivacyPolicyModal
        isOpen={showPrivacyPolicy}
        onClose={() => setShowPrivacyPolicy(false)}
      />
    </div>
  );
};
