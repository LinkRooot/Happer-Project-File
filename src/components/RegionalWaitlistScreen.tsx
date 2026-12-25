import React, { useEffect, useState } from 'react';
import { ArrowRight, Check, Globe, Loader2, Moon, RefreshCw, Sun } from 'lucide-react';
import { MASTODON_LOGO_SRC } from './BrandMark';
import { validateEmailFormat } from '../utils/validation';

export interface GeoAccessStatus {
  allowed: boolean;
  waitlistActive: boolean;
  countryCode: string;
  countryName: string;
  allowedCountries: string[];
}

interface WaitlistReceipt {
  id: string;
  email: string;
  name?: string;
  countryName: string;
  position: number;
  createdAt: string;
}

const WAITLIST_RECEIPT_KEY = 'mastodon_waitlist_receipt_v1';

interface RegionalWaitlistScreenProps {
  geo: GeoAccessStatus;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onRecheckAccess: () => Promise<void>;
}

export const RegionalWaitlistScreen: React.FC<RegionalWaitlistScreenProps> = ({
  geo,
  darkMode,
  onToggleDarkMode,
  onRecheckAccess,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [receipt, setReceipt] = useState<WaitlistReceipt | null>(() => {
    try {
      const saved = localStorage.getItem(WAITLIST_RECEIPT_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved) as WaitlistReceipt;
      return parsed && parsed.email && typeof parsed.position === 'number' ? parsed : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (receipt) {
      setEmail(receipt.email);
      setName(receipt.name || '');
    }
  }, [receipt]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanEmail = email.trim().toLowerCase();
    if (!validateEmailFormat(cleanEmail)) {
      setErrorMsg('Please enter a valid email address so we can notify you when access opens.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          name: name.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Could not join the waitlist right now. Please try again.');
        return;
      }
      const nextReceipt: WaitlistReceipt = {
        id: data.entry.id,
        email: data.entry.email,
        name: data.entry.name,
        countryName: data.entry.countryName || geo.countryName,
        position: data.entry.position,
        createdAt: data.entry.createdAt,
      };
      setReceipt(nextReceipt);
      try {
        localStorage.setItem(WAITLIST_RECEIPT_KEY, JSON.stringify(nextReceipt));
      } catch {
        // Ignore storage quota limitations
      }
    } catch {
      setErrorMsg('Network connection interrupted. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecheck = async () => {
    if (rechecking) return;
    setRechecking(true);
    setErrorMsg('');
    try {
      await onRecheckAccess();
    } finally {
      setRechecking(false);
    }
  };

  const supportedList = geo.allowedCountries?.length
    ? geo.allowedCountries
    : ['Worldwide (All countries except Israel)'];

  return (
    <div
      className={`min-h-screen flex flex-col justify-between transition-colors ${
        darkMode ? 'dark bg-neutral-950 text-neutral-100' : 'bg-[#FFFDFB] text-neutral-900'
      }`}
    >
      {/* Top Bar */}
      <header className="w-full max-w-6xl mx-auto px-6 sm:px-10 pt-7 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <img
            src={MASTODON_LOGO_SRC}
            alt="Happer"
            className="w-9 h-9 rounded-xl object-contain select-none"
          />
          <span className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
            Happer
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleRecheck}
            disabled={rechecking}
            className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5 inline-flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FCCD31] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rechecking ? 'animate-spin' : ''}`} />
            <span>{rechecking ? 'Checking IP...' : 'Check Region Again'}</span>
          </button>

          <button
            type="button"
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={onToggleDarkMode}
            className="h-10 w-10 rounded-xl border border-neutral-200 dark:border-white/15 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5 inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FCCD31]"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="w-full max-w-6xl mx-auto px-6 sm:px-10 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
        {/* Left Editorial Anchor */}
        <section className="lg:col-span-7 space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
            <span>Regional Availability</span>
            <span aria-hidden="true">·</span>
            <span>Detected IP location: {geo.countryName}</span>
          </div>

          <h1
            className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-neutral-900 dark:text-white leading-[1.12] max-w-xl"
            style={{ textWrap: 'balance' }}
          >
            Happer is unavailable in your current region.
          </h1>

          <p className="text-base text-neutral-600 dark:text-neutral-300 leading-relaxed max-w-xl">
            Live workspace access is currently available{' '}
            <strong className="font-semibold text-neutral-900 dark:text-white">
              worldwide across all countries except Israel
            </strong>
            . Because your current IP address resolves to{' '}
            <strong className="font-semibold text-neutral-900 dark:text-white">
              {geo.countryName}
            </strong>
            , direct workspace access is restricted and you can register on our regional waitlist below.
          </p>

          <div className="pt-4 border-t border-neutral-200/80 dark:border-white/10 max-w-xl space-y-2.5">
            <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              Current availability
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-neutral-600 dark:text-neutral-400">
              {supportedList.map((country, idx) => (
                <React.Fragment key={country}>
                  {idx > 0 && <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">·</span>}
                  <span className="font-medium text-neutral-900 dark:text-neutral-200">{country}</span>
                </React.Fragment>
              ))}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 pt-1">
              Connecting through a proxy or VPN routed through a restricted region? Disconnect it and select Check Region Again above.
            </p>
          </div>
        </section>

        {/* Right Functional Waitlist Card */}
        <section className="lg:col-span-5">
          <div className="rounded-3xl liquid-glass border border-neutral-200/90 dark:border-white/10 p-6 sm:p-8 shadow-sm">
            {receipt ? (
              <div className="space-y-6">
                <div className="w-11 h-11 rounded-2xl bg-[#FCCD31]/12 text-[#8F6300] dark:text-[#FCCD31] flex items-center justify-center">
                  <Check className="w-5 h-5" />
                </div>

                <div className="space-y-2">
                  <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
                    You are on the waitlist
                  </h2>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    We have reserved your place for{' '}
                    <span className="font-medium text-neutral-900 dark:text-neutral-200">
                      {receipt.countryName}
                    </span>{' '}
                    and will reach out to{' '}
                    <span className="font-medium text-neutral-900 dark:text-neutral-200">
                      {receipt.email}
                    </span>{' '}
                    as soon as regional access expands.
                  </p>
                </div>

                <div className="py-4 border-y border-neutral-200/80 dark:border-white/10 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    Queue position
                  </span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-[#8F6300] dark:text-[#FCCD31]">
                    #{receipt.position}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setReceipt(null);
                      try {
                        localStorage.removeItem(WAITLIST_RECEIPT_KEY);
                      } catch {
                        // Ignore storage error
                      }
                    }}
                    className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white underline underline-offset-4 cursor-pointer"
                  >
                    Use a different email
                  </button>

                  <button
                    type="button"
                    onClick={handleRecheck}
                    disabled={rechecking}
                    className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span>{rechecking ? 'Checking...' : 'Retry Access'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5" noValidate>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#8F6300] dark:text-[#FCCD31]">
                    <Globe className="w-4 h-4" />
                    <span>Join the Regional Waitlist</span>
                  </div>
                  <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
                    Get notified when your region opens
                  </h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    Enter your email address to reserve early access when Happer opens in {geo.countryName}.
                  </p>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="waitlist-name"
                      className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300"
                    >
                      Name <span className="font-normal text-neutral-400">(optional)</span>
                    </label>
                    <input
                      id="waitlist-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name or handle"
                      maxLength={64}
                      className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/40 focus:border-[#FCCD31]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="waitlist-email"
                      className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300"
                    >
                      Email address
                    </label>
                    <input
                      id="waitlist-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      maxLength={254}
                      className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#FCCD31]/40 focus:border-[#FCCD31]"
                    />
                  </div>
                </div>

                {errorMsg && (
                  <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                    {errorMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FCCD31] disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Reserving spot...</span>
                    </>
                  ) : (
                    <>
                      <span>Join Waitlist</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="w-full max-w-6xl mx-auto px-6 sm:px-10 py-6 border-t border-neutral-200/70 dark:border-white/10 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
        <span>Happer Communities & Messaging</span>
        <span>Existing accounts remain safely preserved while regional access is active.</span>
      </footer>
    </div>
  );
};
