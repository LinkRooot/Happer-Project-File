export type PublicPageKey =
  | 'landing'
  | 'login'
  | 'signup'
  | 'download'
  | 'discover'
  | 'pricing'
  | 'about'
  | 'careers'
  | 'blog'
  | 'support'
  | 'help'
  | 'status'
  | 'terms'
  | 'privacy'
  | 'invite'
  | 'not-found'
  | 'server-error';

export type AppSectionKey =
  | 'home'
  | 'servers'
  | 'friends'
  | 'nitro'
  | 'shop'
  | 'discover'
  | 'messages'
  | 'notifications'
  | 'activity'
  | 'happing'
  | 'channel'
  | 'server'
  | 'server-settings'
  | 'server-members'
  | 'server-invites'
  | 'server-roles'
  | 'server-boost'
  | 'thread'
  | 'user-profile'
  | 'user-me'
  | 'settings'
  | 'dm'
  | 'group'
  | 'call'
  | 'stage'
  | 'admin';

export type SettingsRouteTab =
  | 'profile'
  | 'account'
  | 'privacy'
  | 'security'
  | 'appearance'
  | 'notifications'
  | 'connections'
  | 'billing';

export type AdminRouteTab =
  | 'dashboard'
  | 'users'
  | 'servers'
  | 'reports'
  | 'moderation'
  | 'settings'
  | 'analytics';

export interface ParsedRoute {
  pathname: string;
  kind: 'public' | 'app' | 'redirect' | 'logout';
  publicPage?: PublicPageKey;
  appSection?: AppSectionKey;
  redirectTo?: string;
  requiresAuth: boolean;
  params: {
    code?: string;
    serverId?: string;
    channelId?: string;
    channelName?: string;
    threadId?: string;
    userId?: string;
    groupId?: string;
    callId?: string;
    stageId?: string;
    settingsTab?: SettingsRouteTab;
    adminTab?: AdminRouteTab;
  };
}

function normalizePath(rawPath: string): string {
  const onlyPath = String(rawPath || '/').split('?')[0].split('#')[0];
  if (!onlyPath || onlyPath === '/') return '/';
  const cleaned = onlyPath.replace(/\/+$/, '');
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

export function parseRoute(rawPath: string): ParsedRoute {
  const pathname = normalizePath(rawPath);
  const parts = pathname === '/' ? [] : pathname.slice(1).split('/').map((p) => decodeURIComponent(p));

  // Redirects & logout
  if (pathname === '/register') {
    return { pathname, kind: 'redirect', redirectTo: '/signup', requiresAuth: false, params: {} };
  }
  if (pathname === '/logout') {
    return { pathname, kind: 'logout', requiresAuth: false, params: {} };
  }

  // Exact public routes
  const exactPublic: Record<string, PublicPageKey> = {
    '/': 'landing',
    '/login': 'login',
    '/signup': 'signup',
    '/download': 'download',
    '/discover': 'discover',
    '/pricing': 'pricing',
    '/about': 'about',
    '/careers': 'careers',
    '/blog': 'blog',
    '/support': 'support',
    '/help': 'help',
    '/status': 'status',
    '/terms': 'terms',
    '/privacy': 'privacy',
    '/404': 'not-found',
    '/500': 'server-error',
  };

  if (exactPublic[pathname]) {
    return {
      pathname,
      kind: 'public',
      publicPage: exactPublic[pathname],
      requiresAuth: false,
      params: {},
    };
  }

  // Invite route
  if (parts[0] === 'invite' && parts[1]) {
    return {
      pathname,
      kind: 'public',
      publicPage: 'invite',
      requiresAuth: false,
      params: { code: parts[1] },
    };
  }

  // App routes
  if (parts[0] === 'app') {
    const sub = parts[1];
    if (!sub) return { pathname, kind: 'app', appSection: 'home', requiresAuth: true, params: {} };
    const appMap: Record<string, AppSectionKey> = {
      servers: 'servers',
      friends: 'friends',
      nitro: 'nitro',
      shop: 'shop',
      discover: 'discover',
      messages: 'messages',
      notifications: 'notifications',
      activity: 'activity',
      happing: 'happing',
    };
    if (appMap[sub]) {
      return { pathname, kind: 'app', appSection: appMap[sub], requiresAuth: true, params: {} };
    }
  }

  // Happing shorthand
  if (pathname === '/happing') {
    return { pathname, kind: 'app', appSection: 'happing', requiresAuth: true, params: {} };
  }

  // Channels & threads
  if (parts[0] === 'channels' && parts[1] && parts[2]) {
    if (parts[3] === 'threads' && parts[4]) {
      return {
        pathname,
        kind: 'app',
        appSection: 'thread',
        requiresAuth: true,
        params: { serverId: parts[1], channelId: parts[2], threadId: parts[4] },
      };
    }
    return {
      pathname,
      kind: 'app',
      appSection: 'channel',
      requiresAuth: true,
      params: { serverId: parts[1], channelId: parts[2] },
    };
  }

  if (parts[0] === 'channel' && parts[1]) {
    return {
      pathname,
      kind: 'app',
      appSection: 'channel',
      requiresAuth: true,
      params: { channelName: parts[1] },
    };
  }

  // Servers
  if (parts[0] === 'servers' && parts[1]) {
    const serverId = parts[1];
    const sub = parts[2];
    if (!sub) {
      return { pathname, kind: 'app', appSection: 'server', requiresAuth: true, params: { serverId } };
    }
    const serverSubMap: Record<string, AppSectionKey> = {
      settings: 'server-settings',
      members: 'server-members',
      invites: 'server-invites',
      roles: 'server-roles',
      boost: 'server-boost',
    };
    if (serverSubMap[sub]) {
      return { pathname, kind: 'app', appSection: serverSubMap[sub], requiresAuth: true, params: { serverId } };
    }
  }

  // Users
  if (parts[0] === 'users' && parts[1]) {
    if (parts[1] === '@me') {
      const sub = parts[2];
      if (!sub || sub === 'profile') {
        return { pathname, kind: 'app', appSection: 'user-me', requiresAuth: true, params: { settingsTab: 'profile' } };
      }
      if (sub === 'friends') {
        return { pathname, kind: 'app', appSection: 'friends', requiresAuth: true, params: {} };
      }
      if (sub === 'messages') {
        return { pathname, kind: 'app', appSection: 'messages', requiresAuth: true, params: {} };
      }
      if (sub === 'settings') {
        const tab = (parts[3] || 'account') as SettingsRouteTab;
        const allowedTabs: SettingsRouteTab[] = [
          'profile',
          'account',
          'privacy',
          'security',
          'appearance',
          'notifications',
          'connections',
          'billing',
        ];
        return {
          pathname,
          kind: 'app',
          appSection: 'settings',
          requiresAuth: true,
          params: { settingsTab: allowedTabs.includes(tab) ? tab : 'account' },
        };
      }
    } else {
      return {
        pathname,
        kind: 'app',
        appSection: 'user-profile',
        requiresAuth: true,
        params: { userId: parts[1] },
      };
    }
  }

  // Comms
  if (parts[0] === 'dm') {
    return {
      pathname,
      kind: 'app',
      appSection: 'dm',
      requiresAuth: true,
      params: { userId: parts[1] },
    };
  }
  if (parts[0] === 'group' && parts[1]) {
    return { pathname, kind: 'app', appSection: 'group', requiresAuth: true, params: { groupId: parts[1] } };
  }
  if (parts[0] === 'calls' && parts[1]) {
    return { pathname, kind: 'app', appSection: 'call', requiresAuth: true, params: { callId: parts[1] } };
  }
  if (parts[0] === 'stage' && parts[1]) {
    return { pathname, kind: 'app', appSection: 'stage', requiresAuth: true, params: { stageId: parts[1] } };
  }

  // Admin
  if (parts[0] === 'admin') {
    const tab = (parts[1] || 'dashboard') as AdminRouteTab;
    const allowedAdmin: AdminRouteTab[] = [
      'dashboard',
      'users',
      'servers',
      'reports',
      'moderation',
      'settings',
      'analytics',
    ];
    return {
      pathname,
      kind: 'app',
      appSection: 'admin',
      requiresAuth: true,
      params: { adminTab: allowedAdmin.includes(tab) ? tab : 'dashboard' },
    };
  }

  // Fallback 404
  return {
    pathname,
    kind: 'public',
    publicPage: 'not-found',
    requiresAuth: false,
    params: {},
  };
}

export function navigateTo(path: string, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const target = path.startsWith('/') ? path : `/${path}`;
  if (options?.replace) {
    window.history.replaceState({}, '', target);
  } else if (window.location.pathname + window.location.search !== target) {
    window.history.pushState({}, '', target);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function syncBrowserUrl(path: string, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const target = path.startsWith('/') ? path : `/${path}`;
  const current = window.location.pathname;
  if (current === target) return;
  if (options?.replace) {
    window.history.replaceState({}, '', target);
  } else {
    window.history.pushState({}, '', target);
  }
}

export function buildAppUrl(params: {
  nav: string;
  communityId?: string;
  channelId?: string;
  conversationId?: string;
  conversationType?: 'dm' | 'group';
  otherUserId?: string;
  settingsTab?: string;
  adminTab?: string;
  communityManagerOpen?: boolean;
  voiceRoomId?: string;
  voiceIsStage?: boolean;
  viewingVoiceStage?: boolean;
  inspectedUserId?: string | null;
}): string {
  if (params.viewingVoiceStage && params.voiceRoomId) {
    return params.voiceIsStage
      ? `/stage/${encodeURIComponent(params.voiceRoomId)}`
      : `/calls/${encodeURIComponent(params.voiceRoomId)}`;
  }
  if (params.inspectedUserId) {
    return `/users/${encodeURIComponent(params.inspectedUserId)}`;
  }
  switch (params.nav) {
    case 'home':
      return '/app';
    case 'friends':
      return '/app/friends';
    case 'discover':
      return '/app/discover';
    case 'notifications':
      return '/app/notifications';
    case 'events':
      return '/app/activity';
    case 'saved':
      return '/users/@me/messages';
    case 'happing':
      return '/app/happing';
    case 'profile':
      return '/users/@me/profile';
    case 'settings': {
      const tab = params.settingsTab || 'account';
      const mapped =
        tab === 'infrastructure' ? 'connections' : tab;
      const allowed = new Set([
        'account',
        'security',
        'privacy',
        'appearance',
        'notifications',
        'connections',
        'billing',
      ]);
      return `/users/@me/settings/${allowed.has(mapped) ? mapped : 'account'}`;
    }
    case 'admin': {
      const tab = params.adminTab || 'dashboard';
      const allowed = new Set([
        'dashboard',
        'users',
        'servers',
        'reports',
        'moderation',
        'settings',
        'analytics',
      ]);
      return `/admin/${allowed.has(tab) ? tab : 'dashboard'}`;
    }
    case 'dms': {
      if (params.conversationId) {
        if (params.conversationType === 'group') {
          return `/group/${encodeURIComponent(params.conversationId)}`;
        }
        if (params.otherUserId) {
          return `/dm/${encodeURIComponent(params.otherUserId)}`;
        }
        return `/dm/${encodeURIComponent(params.conversationId)}`;
      }
      return '/app/messages';
    }
    case 'communities': {
      if (params.communityId && params.communityManagerOpen) {
        return `/servers/${encodeURIComponent(params.communityId)}/settings`;
      }
      if (params.communityId && params.channelId) {
        return `/channels/${encodeURIComponent(params.communityId)}/${encodeURIComponent(params.channelId)}`;
      }
      if (params.communityId) {
        return `/servers/${encodeURIComponent(params.communityId)}`;
      }
      return '/app/servers';
    }
    default:
      return '/app';
  }
}

export function getSafeNextPath(search: string): string {
  try {
    const params = new URLSearchParams(search);
    const next = params.get('next') || '';
    if (next.startsWith('/') && !next.startsWith('//') && next !== '/login' && next !== '/signup' && next !== '/logout') {
      return next;
    }
  } catch {
    // Ignore malformed query string
  }
  return '/app';
}

export function shouldShowTwoFactorReminderClient(params: {
  twoFactorEnabled: boolean;
  dismissedAt?: string | null;
  nowMs?: number;
}): boolean {
  if (params.twoFactorEnabled) return false;
  if (!params.dismissedAt) return true;
  const dismissedMs = Date.parse(params.dismissedAt);
  if (!Number.isFinite(dismissedMs)) return true;
  const nowMs = params.nowMs ?? Date.now();
  return nowMs - dismissedMs >= 3 * 24 * 60 * 60 * 1000;
}
