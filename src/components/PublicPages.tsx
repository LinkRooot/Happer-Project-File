import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Compass,
  Download,
  ExternalLink,
  FileText,
  Globe,
  HelpCircle,
  LayoutGrid,
  Lock,
  MessageSquare,
  Moon,
  Shield,
  Sparkles,
  Sun,
  Users,
  Video,
  Zap,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { navigateTo, type PublicPageKey } from '../lib/router';

interface PublicDiscoverCommunity {
  id: string;
  name: string;
  description: string;
  iconUrl: string;
  bannerUrl: string;
  verified: boolean;
  memberCount: number;
  channelCount: number;
}

interface StatusPayload {
  status: string;
  uptimeSeconds: number;
  services: Record<string, string>;
  activeConnections: number;
  communitiesCount: number;
  timestamp: string;
}

interface InvitePreviewPayload {
  code: string;
  expiresAt: string | null;
  community: {
    id: string;
    name: string;
    description: string;
    iconUrl: string;
    bannerUrl: string;
    verified: boolean;
    memberCount: number;
  };
}

interface PublicPagesProps {
  page: PublicPageKey;
  inviteCode?: string;
  isAuthenticated: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAcceptInvite?: (code: string) => void;
  onOpenPrivacyModal?: () => void;
}

export function PublicPages({
  page,
  inviteCode,
  isAuthenticated,
  theme,
  onToggleTheme,
  onAcceptInvite,
  onOpenPrivacyModal,
}: PublicPagesProps) {
  const [discoverList, setDiscoverList] = useState<PublicDiscoverCommunity[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [statusData, setStatusData] = useState<StatusPayload | null>(null);
  const [statusError, setStatusError] = useState('');
  const [inviteData, setInviteData] = useState<InvitePreviewPayload | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);

  useEffect(() => {
    if (page === 'discover') {
      setDiscoverLoading(true);
      fetch('/api/public/discover')
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed to load communities'))))
        .then((d) => setDiscoverList(Array.isArray(d.communities) ? d.communities : []))
        .catch(() => setDiscoverList([]))
        .finally(() => setDiscoverLoading(false));
    }
    if (page === 'status') {
      setStatusError('');
      fetch('/api/v1/status')
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Status endpoint unavailable'))))
        .then((d: StatusPayload) => setStatusData(d))
        .catch((err) => setStatusError(err instanceof Error ? err.message : 'Unable to check status.'));
    }
    if (page === 'invite' && inviteCode) {
      setInviteLoading(true);
      setInviteError('');
      setInviteData(null);
      fetch(`/api/public/invite/${encodeURIComponent(inviteCode)}`)
        .then(async (r) => {
          const data = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(data.error || 'Invite not found or expired.');
          return data as InvitePreviewPayload;
        })
        .then((d) => setInviteData(d))
        .catch((err) => setInviteError(err instanceof Error ? err.message : 'Unable to load invite.'))
        .finally(() => setInviteLoading(false));
    }
  }, [page, inviteCode]);

  const go = (path: string) => (e?: React.MouseEvent) => {
    if (e) e.preventDefault();
    navigateTo(path);
  };

  const navLinks = [
    { label: 'Discover', href: '/discover' },
    { label: 'Download', href: '/download' },
    { label: 'Pricing', href: '/pricing' },
    { label: 'Support', href: '/support' },
    { label: 'Status', href: '/status' },
  ];

  const filteredDiscover = discoverList.filter((c) => {
    const q = discoverQuery.trim().toLowerCase();
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q);
  });

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] dark:bg-[#0D0D10] text-[#141413] dark:text-[#F4F4F5] transition-colors">
      {/* Top 3-zone header */}
      <header className="sticky top-0 z-40 h-16 px-4 sm:px-6 lg:px-10 flex items-center justify-between bg-[#FAFAFA]/88 dark:bg-[#0D0D10]/88 backdrop-blur-xl border-b border-black/[0.06] dark:border-white/[0.08]">
        <a href="/" onClick={go('/')} className="flex items-center gap-2.5 shrink-0">
          <BrandMark size="sm" showWordmark />
        </a>

        <nav className="hidden md:flex items-center gap-6 text-[14px] font-medium text-neutral-700 dark:text-neutral-300">
          {navLinks.map((item) => {
            const active = `/${page}` === item.href;
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={go(item.href)}
                className={`transition-colors whitespace-nowrap ${
                  active
                    ? 'text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                    : 'hover:text-[#141413] dark:hover:text-white'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            className="w-9 h-9 rounded-full flex items-center justify-center border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-white/[0.05] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {isAuthenticated ? (
            <button
              type="button"
              onClick={go('/app')}
              className="h-9 px-4 rounded-full bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-semibold text-[13px] transition-colors cursor-pointer whitespace-nowrap"
            >
              Open Happer
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={go('/login')}
                className="hidden sm:inline-flex h-9 px-4 items-center rounded-full text-[13px] font-semibold text-[#141413] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={go('/signup')}
                className="h-9 px-4 rounded-full bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-semibold text-[13px] transition-colors cursor-pointer whitespace-nowrap"
              >
                Sign up
              </button>
            </>
          )}
        </div>
      </header>

      <main className="flex-1 w-full">
        {page === 'landing' && (
          <>
            {/* Hero */}
            <section className="relative overflow-hidden border-b border-black/[0.05] dark:border-white/[0.06]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-32 right-0 w-[520px] h-[520px] rounded-full opacity-30 dark:opacity-20 blur-3xl"
                style={{ background: 'radial-gradient(circle, #FCCD31 0%, transparent 70%)' }}
              />
              <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center relative">
                <div className="lg:col-span-7 space-y-6">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#8F6300] dark:text-[#FCCD31]">
                    By OpenOS · Free Community Platform
                  </p>
                  <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.06] text-[#141413] dark:text-white">
                    Where communities talk, hang out, and build together.
                  </h1>
                  <p className="text-base sm:text-lg text-neutral-600 dark:text-neutral-300 max-w-xl leading-relaxed">
                    Happer is a free, fast, modern alternative for servers, real-time messaging, voice &amp; video rooms, and split-pane Happing conversations.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={go(isAuthenticated ? '/app' : '/signup')}
                      className="h-12 px-6 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-bold text-[15px] inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <span>{isAuthenticated ? 'Open Happer' : 'Get started free'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={go('/discover')}
                      className="h-12 px-6 rounded-xl border border-black/[0.12] dark:border-white/[0.14] bg-white dark:bg-white/[0.04] hover:bg-neutral-100 dark:hover:bg-white/[0.08] text-[#141413] dark:text-white font-semibold text-[15px] transition-colors cursor-pointer"
                    >
                      Explore communities
                    </button>
                  </div>
                </div>

                {/* Clean UI Preview Card */}
                <div className="lg:col-span-5">
                  <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#16161A] shadow-xl overflow-hidden">
                    <div className="h-12 px-4 flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.08]">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#FCCD31]" />
                        <span className="text-[13px] font-bold">Happer Workspace</span>
                      </div>
                      <span className="text-[11px] font-medium text-neutral-500">Live rooms</span>
                    </div>
                    <div className="p-5 space-y-4">
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#FCCD31] text-[#141413] flex items-center justify-center shrink-0">
                          <MessageSquare className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] font-bold">Real-time chat &amp; threads</div>
                          <p className="text-[13px] text-neutral-600 dark:text-neutral-400">
                            Channels, DMs, attachments, custom emojis, bots, and live typing indicators.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 flex items-center justify-center shrink-0">
                          <LayoutGrid className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] font-bold">Happing split messaging</div>
                          <p className="text-[13px] text-neutral-600 dark:text-neutral-400">
                            Open up to 12 conversations side by side with independent composers and scrolling.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Video className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] font-bold">Voice &amp; video hangouts</div>
                          <p className="text-[13px] text-neutral-600 dark:text-neutral-400">
                            Adaptive rooms built for phones, tablets, and desktop screens with WebRTC.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Feature Grid */}
            <section className="max-w-6xl mx-auto px-5 sm:px-8 py-16">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {[
                  {
                    icon: Shield,
                    title: 'Real 2FA & Account Safety',
                    body: 'Protect your account with standards-based RFC-6238 authenticator app TOTP verification and hashed backup recovery codes.',
                  },
                  {
                    icon: Sparkles,
                    title: 'Expressive Profiles for Free',
                    body: 'Customize display fonts, animated name effects, custom gradients, banners, decorations, and community tags with no paywall.',
                  },
                  {
                    icon: Zap,
                    title: 'Installable Everywhere',
                    body: 'Works seamlessly on desktop, iOS, and Android as a fast Progressive Web App with instant notifications.',
                  },
                ].map((f) => {
                  const Icon = f.icon;
                  return (
                    <div
                      key={f.title}
                      className="rounded-2xl border border-black/[0.07] dark:border-white/[0.08] bg-white dark:bg-[#16161A] p-6 space-y-3"
                    >
                      <div className="w-10 h-10 rounded-xl bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31] flex items-center justify-center">
                        <Icon className="w-5 h-5" />
                      </div>
                      <h2 className="text-[17px] font-bold">{f.title}</h2>
                      <p className="text-[14px] text-neutral-600 dark:text-neutral-400 leading-relaxed">{f.body}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {page === 'discover' && (
          <section className="max-w-6xl mx-auto px-5 sm:px-8 py-12 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight flex items-center gap-3">
                  <Compass className="w-8 h-8 text-[#8F6300] dark:text-[#FCCD31]" />
                  <span>Discover Communities</span>
                </h1>
                <p className="text-neutral-600 dark:text-neutral-400 mt-2">
                  Browse real public communities hosted on Happer.
                </p>
              </div>
              <input
                type="search"
                value={discoverQuery}
                onChange={(e) => setDiscoverQuery(e.target.value)}
                placeholder="Search communities..."
                className="h-11 px-4 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-white dark:bg-[#16161A] text-[14px] w-full sm:w-72"
              />
            </div>

            {discoverLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {[1, 2, 3].map((k) => (
                  <div key={k} className="h-44 rounded-2xl bg-black/[0.05] dark:bg-white/[0.05] animate-pulse" />
                ))}
              </div>
            ) : filteredDiscover.length === 0 ? (
              <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#16161A] p-12 text-center space-y-3">
                <Globe className="w-10 h-10 mx-auto text-[#8F6300] dark:text-[#FCCD31]" />
                <h2 className="text-lg font-bold">No matching public communities</h2>
                <p className="text-sm text-neutral-500">
                  {discoverQuery ? 'Try another search term.' : 'Create the first community after signing in.'}
                </p>
                <button
                  type="button"
                  onClick={go(isAuthenticated ? '/app' : '/signup')}
                  className="mt-2 h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-semibold text-sm cursor-pointer"
                >
                  {isAuthenticated ? 'Open Happer' : 'Create an account'}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredDiscover.map((comm) => (
                  <div
                    key={comm.id}
                    className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#16161A] overflow-hidden flex flex-col"
                  >
                    <div
                      className="h-24 bg-[#FCCD31]/20 bg-cover bg-center"
                      style={comm.bannerUrl ? { backgroundImage: `url(${comm.bannerUrl})` } : undefined}
                    />
                    <div className="p-5 flex-1 flex flex-col gap-3 -mt-8">
                      <div className="w-14 h-14 rounded-2xl border-4 border-white dark:border-[#16161A] bg-[#FCCD31] text-[#141413] font-extrabold text-xl flex items-center justify-center overflow-hidden shadow-sm">
                        {comm.iconUrl ? (
                          <img src={comm.iconUrl} alt={comm.name} className="w-full h-full object-cover" />
                        ) : (
                          comm.name.slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-[16px] font-bold truncate">{comm.name}</h3>
                          {comm.verified && <CheckCircle2 className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />}
                        </div>
                        <p className="text-[13px] text-neutral-600 dark:text-neutral-400 line-clamp-2 mt-1">
                          {comm.description || 'Community space on Happer.'}
                        </p>
                      </div>
                      <div className="mt-auto pt-3 flex items-center justify-between text-[12px] text-neutral-500">
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          {comm.memberCount} {comm.memberCount === 1 ? 'member' : 'members'}
                        </span>
                        <button
                          type="button"
                          onClick={go(isAuthenticated ? `/servers/${encodeURIComponent(comm.id)}` : '/login')}
                          className="font-semibold text-[#8F6300] dark:text-[#FCCD31] hover:underline cursor-pointer"
                        >
                          {isAuthenticated ? 'Open' : 'Sign in to join'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {page === 'invite' && (
          <section className="max-w-lg mx-auto px-5 py-20">
            <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#16161A] shadow-lg overflow-hidden">
              {inviteLoading ? (
                <div className="p-10 text-center text-sm text-neutral-500">Validating invite link…</div>
              ) : inviteError ? (
                <div className="p-10 text-center space-y-4">
                  <Lock className="w-10 h-10 mx-auto text-neutral-400" />
                  <h1 className="text-xl font-bold">Invite unavailable</h1>
                  <p className="text-sm text-neutral-500">{inviteError}</p>
                  <button
                    type="button"
                    onClick={go('/')}
                    className="h-10 px-5 rounded-xl bg-[#FCCD31] text-[#141413] font-semibold text-sm cursor-pointer"
                  >
                    Return home
                  </button>
                </div>
              ) : inviteData ? (
                <>
                  <div
                    className="h-28 bg-[#FCCD31]/25 bg-cover bg-center"
                    style={inviteData.community.bannerUrl ? { backgroundImage: `url(${inviteData.community.bannerUrl})` } : undefined}
                  />
                  <div className="p-6 text-center space-y-4 -mt-12">
                    <div className="w-20 h-20 mx-auto rounded-2xl border-4 border-white dark:border-[#16161A] bg-[#FCCD31] text-[#141413] font-extrabold text-3xl flex items-center justify-center overflow-hidden shadow">
                      {inviteData.community.iconUrl ? (
                        <img src={inviteData.community.iconUrl} alt={inviteData.community.name} className="w-full h-full object-cover" />
                      ) : (
                        inviteData.community.name.slice(0, 1).toUpperCase()
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                        You have been invited to join
                      </p>
                      <h1 className="text-2xl font-extrabold mt-1">{inviteData.community.name}</h1>
                      {inviteData.community.description && (
                        <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1.5">
                          {inviteData.community.description}
                        </p>
                      )}
                      <p className="text-xs text-neutral-500 mt-2">
                        {inviteData.community.memberCount} {inviteData.community.memberCount === 1 ? 'member' : 'members'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (isAuthenticated && onAcceptInvite) {
                          onAcceptInvite(inviteData.code);
                        } else {
                          navigateTo(`/login?next=${encodeURIComponent(`/invite/${inviteData.code}`)}`);
                        }
                      }}
                      className="w-full h-11 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-bold text-sm cursor-pointer"
                    >
                      {isAuthenticated ? 'Accept invite' : 'Log in to accept invite'}
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </section>
        )}

        {page === 'download' && (
          <section className="max-w-4xl mx-auto px-5 sm:px-8 py-16 space-y-8">
            <div className="space-y-3">
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight flex items-center gap-3">
                <Download className="w-8 h-8 text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Download Happer</span>
              </h1>
              <p className="text-neutral-600 dark:text-neutral-400">
                Install Happer as a fast Progressive Web App on desktop, iOS, or Android directly from your browser.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {[
                { title: 'Desktop (Chrome / Edge)', desc: 'Click the Install icon in the address bar or use the Install Happer card inside the app sidebar.' },
                { title: 'iOS (Safari)', desc: 'Tap Share, then select Add to Home Screen for a full-screen standalone app experience.' },
                { title: 'Android (Chrome)', desc: 'Open the browser menu and tap Install app to add Happer with notification support.' },
              ].map((item) => (
                <div key={item.title} className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#16161A] p-6 space-y-2">
                  <h2 className="font-bold text-base">{item.title}</h2>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {page === 'pricing' && (
          <section className="max-w-4xl mx-auto px-5 sm:px-8 py-16 space-y-8">
            <div className="text-center space-y-3">
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Free for everyone.</h1>
              <p className="text-neutral-600 dark:text-neutral-400 max-w-xl mx-auto">
                Happer by OpenOS gives you profile customization, custom display fonts, gradients, voice/video rooms, and split messaging without paywalls.
              </p>
            </div>
            <div className="max-w-md mx-auto rounded-2xl border-2 border-[#FCCD31] bg-white dark:bg-[#16161A] p-8 space-y-5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-xl font-bold">Happer Standard</h2>
                <span className="text-3xl font-extrabold">$0</span>
              </div>
              <ul className="space-y-2.5 text-sm text-neutral-700 dark:text-neutral-300">
                {[
                  'Unlimited servers, channels, and direct messages',
                  'Custom display fonts, effects, banners, and gradients',
                  'Voice & video rooms powered by WebRTC',
                  'Happing multi-pane split messaging (up to 12 panels)',
                  'TOTP two-factor authentication & backup codes',
                ].map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={go(isAuthenticated ? '/app' : '/signup')}
                className="w-full h-11 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-bold text-sm cursor-pointer"
              >
                {isAuthenticated ? 'Open Happer' : 'Create free account'}
              </button>
            </div>
          </section>
        )}

        {page === 'status' && (
          <section className="max-w-3xl mx-auto px-5 sm:px-8 py-16 space-y-6">
            <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-3">
              <Activity className="w-7 h-7 text-[#8F6300] dark:text-[#FCCD31]" />
              <span>System Status</span>
            </h1>
            {statusError ? (
              <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-700 dark:text-red-300">
                {statusError}
              </div>
            ) : !statusData ? (
              <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#16161A] p-6 text-sm text-neutral-500">
                Checking live services…
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    <span className="font-bold capitalize">{statusData.status}</span>
                  </div>
                  <span className="text-xs text-neutral-600 dark:text-neutral-300">
                    Uptime: {Math.floor(statusData.uptimeSeconds / 60)}m
                  </span>
                </div>
                <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#16161A] divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                  {Object.entries(statusData.services).map(([svc, state]) => (
                    <div key={svc} className="px-5 py-3.5 flex items-center justify-between text-sm">
                      <span className="font-medium capitalize">{svc.replace(/([A-Z])/g, ' $1')}</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold capitalize">{state}</span>
                    </div>
                  ))}
                </div>
                <div className="text-xs text-neutral-500">
                  Last checked: {new Date(statusData.timestamp).toLocaleString()} · Communities: {statusData.communitiesCount}
                </div>
              </div>
            )}
          </section>
        )}

        {(page === 'about' || page === 'careers' || page === 'blog' || page === 'support' || page === 'help' || page === 'terms' || page === 'privacy') && (
          <section className="max-w-3xl mx-auto px-5 sm:px-8 py-16 space-y-6">
            <div className="flex items-center gap-3">
              {page === 'support' || page === 'help' ? (
                <HelpCircle className="w-7 h-7 text-[#8F6300] dark:text-[#FCCD31]" />
              ) : (
                <FileText className="w-7 h-7 text-[#8F6300] dark:text-[#FCCD31]" />
              )}
              <h1 className="text-3xl font-extrabold tracking-tight capitalize">
                {page === 'privacy' ? 'Privacy Policy' : page === 'terms' ? 'Terms of Service' : page === 'help' ? 'Help Center' : page}
              </h1>
            </div>
            <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#16161A] p-7 space-y-4 text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300">
              {page === 'about' && (
                <>
                  <p>Happer is built by OpenOS to make fast, expressive community chat, voice, and video accessible to everyone without paywalls.</p>
                  <p>Everything from profile typography to split-screen Happing messaging runs cleanly in the browser or as an installable Progressive Web App.</p>
                </>
              )}
              {page === 'careers' && (
                <p>OpenOS is a small engineering team building open communication tools. Follow updates on happer.ai.studio for upcoming roles and contributor openings.</p>
              )}
              {page === 'blog' && (
                <p>Release notes and engineering updates for Happer by OpenOS will appear here. Check the live System Status page anytime at <a href="/status" onClick={go('/status')} className="text-[#8F6300] dark:text-[#FCCD31] underline">/status</a>.</p>
              )}
              {(page === 'support' || page === 'help') && (
                <>
                  <p>Need help with your account, security settings, or community moderation?</p>
                  <ul className="list-disc pl-5 space-y-1.5 text-sm">
                    <li>Enable Two-Factor Authentication inside <a href="/users/@me/settings/security" onClick={go('/users/@me/settings/security')} className="text-[#8F6300] dark:text-[#FCCD31] underline">Security Settings</a>.</li>
                    <li>Verify platform health at <a href="/status" onClick={go('/status')} className="text-[#8F6300] dark:text-[#FCCD31] underline">/status</a>.</li>
                    <li>Review our Privacy Policy at <a href="/privacy" onClick={go('/privacy')} className="text-[#8F6300] dark:text-[#FCCD31] underline">/privacy</a>.</li>
                  </ul>
                </>
              )}
              {page === 'terms' && (
                <>
                  <p>By using Happer by OpenOS, you agree to follow community safety rules, respect other members, and avoid distributing malicious content or unauthorized automation.</p>
                  <p>Platform administrators may suspend accounts or communities that violate these terms.</p>
                </>
              )}
              {page === 'privacy' && (
                <>
                  <p>Happer by OpenOS stores account, profile, community, and message records needed to operate real-time communication and uses Firebase infrastructure for authentication and storage.</p>
                  {onOpenPrivacyModal && (
                    <button
                      type="button"
                      onClick={onOpenPrivacyModal}
                      className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[#FCCD31] text-[#141413] font-semibold text-sm cursor-pointer"
                    >
                      <span>Open Full Privacy Policy</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}
            </div>
          </section>
        )}

        {(page === 'not-found' || page === 'server-error') && (
          <section className="max-w-lg mx-auto px-5 py-24 text-center space-y-5">
            <div className="text-7xl font-extrabold text-[#FCCD31]">{page === 'not-found' ? '404' : '500'}</div>
            <h1 className="text-2xl font-bold">
              {page === 'not-found' ? 'Page not found' : 'Something went wrong'}
            </h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {page === 'not-found'
                ? 'The page you requested does not exist or may have moved.'
                : 'Happer encountered an unexpected error. Please try again.'}
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={go('/')}
                className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] font-semibold text-sm cursor-pointer"
              >
                Go home
              </button>
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={go('/app')}
                  className="h-10 px-5 rounded-xl border border-black/[0.12] dark:border-white/[0.14] font-semibold text-sm cursor-pointer"
                >
                  Open app
                </button>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-black/[0.06] dark:border-white/[0.08] py-8 px-5 sm:px-8">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-[13px] text-neutral-500">
          <div className="flex items-center gap-2">
            <BrandMark size="sm" />
            <span>© {new Date().getFullYear()} Happer by OpenOS</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <a href="/about" onClick={go('/about')} className="hover:text-[#141413] dark:hover:text-white">About</a>
            <a href="/careers" onClick={go('/careers')} className="hover:text-[#141413] dark:hover:text-white">Careers</a>
            <a href="/blog" onClick={go('/blog')} className="hover:text-[#141413] dark:hover:text-white">Blog</a>
            <a href="/help" onClick={go('/help')} className="hover:text-[#141413] dark:hover:text-white">Help</a>
            <a href="/terms" onClick={go('/terms')} className="hover:text-[#141413] dark:hover:text-white">Terms</a>
            <a href="/privacy" onClick={go('/privacy')} className="hover:text-[#141413] dark:hover:text-white">Privacy</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
