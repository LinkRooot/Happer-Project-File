import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  discardPendingAvatarCustomization,
  flushAvatarCustomizationSave,
  getAvatarSaveSnapshot,
  mergeFreshestUserProfile,
  queueAvatarCustomizationPatch,
  resumeDurableAvatarSyncForUser,
  retryFailedAvatarCustomizationSave,
} from '../lib/avatarCustomizationSync';
import {
  compareRecoveryFreshness,
  inspectRecoveryToken,
  lookupBestRecoveryBundle,
  saveRecoveryBundleToVault,
} from '../lib/accountVault';
import { getStoredToken, setStoredRecoveryToken, setStoredToken } from '../lib/api';
import { normalizeNameColor } from '../utils/profileStyles';
import type { UserProfileData } from '../types/mastodon';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error('Could not determine free port')));
      }
    });
    srv.on('error', reject);
  });
}

async function startTestServer(dataDir: string): Promise<{
  port: number;
  baseUrl: string;
  stop: () => Promise<void>;
}> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');

  const proc: ChildProcess = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      MASTODON_DATA_DIR: dataDir,
      MASTODON_DISABLE_TMP_MIRROR: '1',
      MASTODON_API_ONLY: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('Timed out waiting for test server to listen'));
    }, 15_000);

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('listening on')) {
        clearTimeout(timeout);
        resolve();
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited prematurely with code ${code}`));
    });
  });

  const stop = async () => {
    if (proc.exitCode !== null || proc.killed) return;
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3000);
      proc.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      proc.kill('SIGTERM');
    });
  };

  return { port, baseUrl, stop };
}

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

function installClientBrowserMock(getActiveBaseUrl: () => string, isOfflineRef: { offline: boolean }) {
  const localStore = new MemoryStorage();
  const sessionStore = new MemoryStorage();
  const realFetch = globalThis.fetch;

  (globalThis as Record<string, unknown>).localStorage = localStore;
  (globalThis as Record<string, unknown>).sessionStorage = sessionStore;
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      get onLine() {
        return !isOfflineRef.offline;
      },
    },
    configurable: true,
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (isOfflineRef.offline) {
      throw new TypeError('Failed to fetch (simulated offline network)');
    }
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('/')) {
      return realFetch(`${getActiveBaseUrl()}${urlStr}`, init);
    }
    return realFetch(input as any, init);
  }) as typeof fetch;

  return {
    localStore,
    sessionStore,
    restore() {
      globalThis.fetch = realFetch;
    },
  };
}

const CUSTOM_AVATAR_SVG_DATA_URI =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="60" fill="#FF6900"/><circle cx="64" cy="52" r="22" fill="#FFF"/></svg>',
    'utf8'
  ).toString('base64');

const CUSTOM_BANNER_SVG_DATA_URI =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><rect width="600" height="200" fill="#0F172A"/><circle cx="480" cy="100" r="90" fill="#FF6900"/></svg>',
    'utf8'
  ).toString('base64');

test('Avatar Customization Permanent Storage, Autosave, Sync Protection & Leave Server Suite', async (t) => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-avatar-primary-'));
  const dirColdContainer = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-avatar-cold-'));
  const offlineRef = { offline: false };
  let activeBaseUrl = '';

  const srvA = await startTestServer(dirA);
  activeBaseUrl = srvA.baseUrl;
  const browserMock = installClientBrowserMock(() => activeBaseUrl, offlineRef);

  t.after(async () => {
    browserMock.restore();
    await srvA.stop();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirColdContainer, { recursive: true, force: true });
  });

  let createdUser!: UserProfileData;
  let joinedCommunityId = '';

  await t.test('1. Creates account, customizes all avatar/profile properties, and persists full configuration', async () => {
    const signupRes = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'aria.avatar@example.com',
        displayName: 'Aria Studio',
        username: 'aria_avatar',
        password: 'StrongPassword!99',
        confirmPassword: 'StrongPassword!99',
        recaptchaVerified: true,
        agreeTerms: true,
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupBody = (await signupRes.json()) as {
      token: string;
      user: UserProfileData;
      recoveryToken: string;
      leanRecoveryToken: string;
    };
    assert.ok(signupBody.token.startsWith('masto_st_v2.'));
    setStoredToken(signupBody.token, true, false, { caller: 'test:signup', uid: signupBody.user.uid });
    setStoredRecoveryToken(signupBody.recoveryToken, signupBody.leanRecoveryToken);
    createdUser = signupBody.user;

    // Queue full avatar customization via client autosave engine & flush immediately (simulating ProfileView unmount / navigation)
    queueAvatarCustomizationPatch(
      createdUser.uid,
      createdUser,
      {
        displayName: 'Aria Cyber Prism',
        bio: 'Testing permanent avatar customization across container recycles.',
        customActivity: 'Designing Liquid Glass Avatars',
        avatarUrl: CUSTOM_AVATAR_SVG_DATA_URI,
        bannerUrl: CUSTOM_BANNER_SVG_DATA_URI,
        avatarDecoration: 'Cyber Ring',
        bannerDecoration: 'Glass Waves',
        displayFont: 'Mainframe',
        nameEffect: 'Prism',
        namePlate: 'Obsidian Ember',
        accentColor: '#7C3AED',
        profileTheme: 'obsidian',
        gradientPresetId: 'cyberpunk-pulse',
        gradientDirection: '135deg',
        gradientIsCustom: true,
        gradientStops: [
          { color: '#7C3AED', position: 0 },
          { color: '#EC4899', position: 50 },
          { color: '#FF6900', position: 100 },
        ],
        profileGradient: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 50%, #FF6900 100%)',
        communityTagText: 'PRISM',
        communityTagColor: '#EC4899',
        communityTagEmojiName: 'spark',
        communityTagEmojiAnimated: true,
      },
      { debounceMs: 5000 } // Deliberately long debounce — flushAvatarCustomizationSave must flush immediately without cancelling!
    );

    const flushed = await flushAvatarCustomizationSave(createdUser.uid);
    assert.ok(flushed, 'Expected flushAvatarCustomizationSave to complete pending debounced save');
    assert.equal(flushed.displayName, 'Aria Cyber Prism');
    assert.equal(flushed.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI);
    assert.equal(flushed.bannerUrl, CUSTOM_BANNER_SVG_DATA_URI);
    assert.equal(flushed.avatarDecoration, 'Cyber Ring');
    assert.equal(flushed.bannerDecoration, 'Glass Waves');
    assert.equal(flushed.displayFont, 'Mainframe');
    assert.equal(flushed.nameEffect, 'Prism');
    assert.equal(flushed.namePlate, 'Obsidian Ember');
    assert.equal(flushed.accentColor, '#7C3AED');
    assert.equal(flushed.profileTheme, 'obsidian');
    assert.equal(flushed.gradientIsCustom, true);
    assert.equal(flushed.gradientStops?.length, 3);
    assert.equal(flushed.communityTagText, 'PRISM');
    assert.equal(flushed.communityTagEmojiAnimated, true);
    assert.ok((flushed.profileRevision || 0) >= 1, 'Expected monotonic profileRevision >= 1');
    assert.equal(getAvatarSaveSnapshot(createdUser.uid).status, 'saved');
    createdUser = flushed;
  });

  await t.test('2. Rapid back-to-back customization clicks serialize cleanly without older writes overwriting newer selections', async () => {
    // Fire 4 rapid back-to-back customization changes
    queueAvatarCustomizationPatch(createdUser.uid, createdUser, { avatarDecoration: 'Solar Halo' }, { immediate: true });
    queueAvatarCustomizationPatch(createdUser.uid, createdUser, { nameEffect: 'Neon' }, { debounceMs: 10 });
    queueAvatarCustomizationPatch(createdUser.uid, createdUser, { displayFont: '8Bit' }, { debounceMs: 10 });
    queueAvatarCustomizationPatch(
      createdUser.uid,
      createdUser,
      { avatarDecoration: 'Prism Crown', namePlate: 'Cyber Grid' },
      { debounceMs: 10 }
    );

    const finalSaved = await flushAvatarCustomizationSave(createdUser.uid);
    assert.ok(finalSaved);
    assert.equal(finalSaved.avatarDecoration, 'Prism Crown', 'Latest decoration click must win');
    assert.equal(finalSaved.nameEffect, 'Neon', 'Intermediate effect click must be preserved');
    assert.equal(finalSaved.displayFont, '8Bit', 'Intermediate font click must be preserved');
    assert.equal(finalSaved.namePlate, 'Cyber Grid', 'Latest namePlate click must win');
    assert.equal(finalSaved.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI, 'Uploaded custom avatar data URI must remain intact');
    assert.ok((finalSaved.profileRevision || 0) > (createdUser.profileRevision || 0));
    createdUser = finalSaved;
  });

  await t.test('3. Survives 30-min / 1–2-hour cold container recycle WITHOUT resetting avatar or clobbering client vault', async () => {
    const preRecycleBundle = await lookupBestRecoveryBundle({ uid: createdUser.uid });
    assert.ok(preRecycleBundle.primaryToken, 'Vault must hold signed primary recovery token');
    const primaryMeta = inspectRecoveryToken(preRecycleBundle.primaryToken);
    assert.ok(primaryMeta, 'Primary recovery token must be valid');
    assert.equal(
      primaryMeta.hasMediaBlobs || Boolean(preRecycleBundle.mediaFallbackToken),
      true,
      'Vault recovery bundle must retain full media blobs (either inside primaryToken or mediaFallbackToken)'
    );

    // Switch traffic to a brand-new cold container (empty disk, simulating Cloud Run scale-to-zero / recycle after 45 mins while user stays logged in)
    const srvCold = await startTestServer(dirColdContainer);
    try {
      activeBaseUrl = srvCold.baseUrl;

      // Background `GET /api/bootstrap` hits cold container with user's existing `masto_st_v2` bearer token
      const bootRes = await fetch('/api/bootstrap', {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      assert.equal(bootRes.status, 200, 'Session must remain logged in on cold container');
      assert.equal(
        bootRes.headers.get('x-mastodon-needs-vault-sync'),
        '1',
        'Cold container must signal X-Mastodon-Needs-Vault-Sync: 1'
      );
      const coldBoot = (await bootRes.json()) as {
        currentUser: UserProfileData;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      };

      // CRITICAL ROOT CAUSE CHECK #1: Cold container must NOT emit blank recovery tokens that overwrite the client vault!
      assert.equal(coldBoot.recoveryToken, undefined, 'Cold container must suppress blank recoveryToken');
      assert.equal(coldBoot.leanRecoveryToken, undefined, 'Cold container must suppress blank leanRecoveryToken');

      // CRITICAL ROOT CAUSE CHECK #2: Even before vault hydration finishes, stateless `masto_st_v2` snap preserves decorations/fonts/plates
      assert.equal(coldBoot.currentUser.avatarDecoration, 'Prism Crown');
      assert.equal(coldBoot.currentUser.displayFont, '8Bit');
      assert.equal(coldBoot.currentUser.nameEffect, 'Neon');
      assert.equal(coldBoot.currentUser.namePlate, 'Cyber Grid');
      assert.equal(coldBoot.currentUser.needsVaultHydration, true);

      // CRITICAL ROOT CAUSE CHECK #3: Client `mergeFreshestUserProfile` keeps full data-URI avatarUrl & bannerUrl during the brief window before vault sync finishes!
      const mergedOnClient = mergeFreshestUserProfile(createdUser, coldBoot.currentUser);
      assert.equal(mergedOnClient.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI);
      assert.equal(mergedOnClient.bannerUrl, CUSTOM_BANNER_SVG_DATA_URI);
      assert.equal(mergedOnClient.avatarDecoration, 'Prism Crown');

      // CRITICAL ROOT CAUSE CHECK #4: Active user sending an emoji/sticker in chat (`PATCH /api/profile` with `{ mediaPrefs }`)
      // while the cold container is still awaiting vault hydration MUST NOT clear `needsVaultHydration`, MUST NOT bump
      // `profileRevision`, and MUST NOT emit a blank `recoveryToken`!
      const preChatRev = coldBoot.currentUser.profileRevision;
      const emojiPrefsRes = await fetch('/api/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getStoredToken()}`,
        },
        body: JSON.stringify({
          mediaPrefs: {
            favouriteEmojis: ['🔥'],
            recentEmojis: ['🔥', '✨'],
            favouriteStickers: [],
            recentStickers: [],
            favouriteGifs: [],
            recentGifs: [],
          },
        }),
      });
      assert.equal(emojiPrefsRes.status, 200);
      assert.equal(
        emojiPrefsRes.headers.get('x-mastodon-needs-vault-sync'),
        '1',
        'Preference-only PATCH must NOT clear cold-container vault hydration requirement'
      );
      const emojiPrefsBody = (await emojiPrefsRes.json()) as {
        user: UserProfileData;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      };
      assert.equal(emojiPrefsBody.user.needsVaultHydration, true);
      assert.equal(
        emojiPrefsBody.user.profileRevision,
        preChatRev,
        'Preference-only PATCH must NOT bump profileRevision ahead of vault!'
      );
      assert.equal(emojiPrefsBody.recoveryToken, undefined);
      assert.equal(emojiPrefsBody.leanRecoveryToken, undefined);

      // Verify cold container restored full data-URI avatar & banner
      const rehydRes = await fetch('/api/auth/session-rehydrate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getStoredToken()}`,
        },
        body: JSON.stringify({
          recoveryToken: preRecycleBundle.primaryToken,
          mediaFallbackToken: preRecycleBundle.mediaFallbackToken,
          preserveCurrentSession: true,
        }),
      });
      assert.equal(rehydRes.status, 200);
      const rehydBody = (await rehydRes.json()) as {
        user: UserProfileData;
        recoveryToken?: string;
      };
      assert.equal(rehydBody.user.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI, 'Cold container must restore full data-URI avatar');
      assert.equal(rehydBody.user.bannerUrl, CUSTOM_BANNER_SVG_DATA_URI, 'Cold container must restore full data-URI banner');
      assert.equal(rehydBody.user.avatarDecoration, 'Prism Crown');
      assert.equal(rehydBody.user.displayFont, '8Bit');
      assert.ok(!rehydBody.user.needsVaultHydration, 'needsVaultHydration must be false/cleared after rehydration');

      // Subsequent bootstrap on the hydrated container now returns the complete avatar and cleared X-Mastodon-Needs-Vault-Sync
      const postHydrateBootRes = await fetch('/api/bootstrap', {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      assert.equal(postHydrateBootRes.status, 200);
      assert.equal(postHydrateBootRes.headers.get('x-mastodon-needs-vault-sync'), null);
      const postHydrateBoot = (await postHydrateBootRes.json()) as { currentUser: UserProfileData };
      assert.equal(postHydrateBoot.currentUser.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI);
      assert.equal(postHydrateBoot.currentUser.avatarDecoration, 'Prism Crown');
      assert.equal(postHydrateBoot.currentUser.profileTheme, 'obsidian');
    } finally {
      activeBaseUrl = srvA.baseUrl;
      await srvCold.stop();
    }
  });

  await t.test('4. Offline customization queues durably, surfaces Save Failed state, and succeeds on Retry / reconnect', async () => {
    offlineRef.offline = true;
    try {
      queueAvatarCustomizationPatch(
        createdUser.uid,
        createdUser,
        {
          bio: 'Edited while offline — must never be lost!',
          avatarDecoration: 'Ember Pulse',
        },
        { immediate: true }
      );
      await flushAvatarCustomizationSave(createdUser.uid);

      const failedSnap = getAvatarSaveSnapshot(createdUser.uid);
      assert.equal(failedSnap.status, 'error');
      assert.equal(failedSnap.hasPendingChanges, true);
      assert.ok(
        browserMock.localStore.getItem(`mastodon_pending_profile_patch_v1_${createdUser.uid}`),
        'Pending offline patch must be persisted durably in localStorage across refreshes'
      );
    } finally {
      offlineRef.offline = false;
    }

    // Retry once back online (or resumeDurableAvatarSyncForUser after refresh)
    resumeDurableAvatarSyncForUser(createdUser);
    const recovered = await retryFailedAvatarCustomizationSave(createdUser.uid, createdUser);
    assert.ok(recovered);
    assert.equal(recovered.bio, 'Edited while offline — must never be lost!');
    assert.equal(recovered.avatarDecoration, 'Ember Pulse');
    assert.equal(recovered.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI);
    assert.equal(getAvatarSaveSnapshot(createdUser.uid).status, 'saved');
    assert.equal(
      browserMock.localStore.getItem(`mastodon_pending_profile_patch_v1_${createdUser.uid}`),
      null,
      'Durable pending queue must clear once saved'
    );
    createdUser = recovered;
  });

  await t.test('5. Survives explicit logout and relogin with 100% of avatar customizations intact', async () => {
    const logoutRes = await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    assert.equal(logoutRes.status, 200);
    setStoredToken(null, true, true, { caller: 'test:logout', uid: createdUser.uid });

    // Log back in with @username + password
    const loginRes = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'aria_avatar',
        password: 'StrongPassword!99',
        rememberDevice: true,
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as { token: string; user: UserProfileData };
    setStoredToken(loginBody.token, true, false, { caller: 'test:relogin', uid: loginBody.user.uid });

    assert.equal(loginBody.user.uid, createdUser.uid);
    assert.equal(loginBody.user.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI);
    assert.equal(loginBody.user.bannerUrl, CUSTOM_BANNER_SVG_DATA_URI);
    assert.equal(loginBody.user.avatarDecoration, 'Ember Pulse');
    assert.equal(loginBody.user.bannerDecoration, 'Glass Waves');
    assert.equal(loginBody.user.displayFont, '8Bit');
    assert.equal(loginBody.user.nameEffect, 'Neon');
    assert.equal(loginBody.user.namePlate, 'Cyber Grid');
    assert.equal(loginBody.user.profileTheme, 'obsidian');
    assert.equal(loginBody.user.bio, 'Edited while offline — must never be lost!');
  });

  await t.test('6. Synchronization protection rejects stale revisions while accepting newer cross-device updates', async () => {
    const stalePayload: UserProfileData = {
      ...createdUser,
      avatarUrl: '',
      avatarDecoration: 'None',
      displayFont: 'GG SANS',
      profileRevision: 1,
      profileUpdatedAt: '2020-01-01T00:00:00.000Z',
    };
    const protectedMerge = mergeFreshestUserProfile(createdUser, stalePayload);
    assert.equal(protectedMerge.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI, 'Stale revision must NOT wipe custom avatarUrl');
    assert.equal(protectedMerge.avatarDecoration, 'Ember Pulse', 'Stale revision must NOT reset avatarDecoration');
    assert.equal(protectedMerge.displayFont, '8Bit', 'Stale revision must NOT reset displayFont');

    const newerCrossDevicePayload: UserProfileData = {
      ...createdUser,
      avatarDecoration: 'Frost Crystal',
      nameEffect: 'Aurora',
      profileRevision: (createdUser.profileRevision || 1) + 5,
      profileUpdatedAt: new Date(Date.now() + 60_000).toISOString(),
    };
    assert.ok(compareRecoveryFreshness(newerCrossDevicePayload, createdUser) > 0);
    const crossDeviceMerged = mergeFreshestUserProfile(createdUser, newerCrossDevicePayload);
    assert.equal(crossDeviceMerged.avatarDecoration, 'Frost Crystal', 'Newer cross-device revision must apply cleanly');
    assert.equal(crossDeviceMerged.nameEffect, 'Aurora');

    // Unversioned rev-0 default profile (e.g. initial login fallback) must NEVER overwrite a customized profile
    const unversionedDefaultPayload: UserProfileData = {
      ...createdUser,
      avatarUrl: 'https://lh3.googleusercontent.com/a/default-user',
      bannerUrl: '',
      avatarDecoration: 'None',
      bannerDecoration: 'None',
      displayFont: 'GG SANS',
      nameEffect: 'Gradient',
      namePlate: 'Liquid Sunset',
      profileTheme: 'light',
      gradientIsCustom: false,
      gradientStops: undefined,
      communityTagText: '',
      profileRevision: 0,
      profileUpdatedAt: new Date(Date.now() + 120_000).toISOString(),
    };
    const defaultProtectedMerge = mergeFreshestUserProfile(createdUser, unversionedDefaultPayload);
    assert.equal(defaultProtectedMerge.avatarUrl, CUSTOM_AVATAR_SVG_DATA_URI, 'Default rev-0 profile must NEVER wipe customized avatarUrl');
    assert.equal(defaultProtectedMerge.avatarDecoration, 'Ember Pulse');
    assert.equal(defaultProtectedMerge.displayFont, '8Bit');

    // Long (>280-char) Firebase Storage HTTPS URLs with signed tokens must survive stateless masto_st_v2 claims without truncation
    const longFirebaseStorageAvatarUrl =
      'https://firebasestorage.googleapis.com/v0/b/electric-studio-c83b3.firebasestorage.app/o/avatars%2F' +
      createdUser.uid +
      '%2F1762259999999_ultra_high_definition_custom_avatar_portrait_v2.webp?alt=media&token=9f8e7d6c-5b4a-3f2e-1d0c-abcdef0123456789abcdef0123456789';
    assert.ok(longFirebaseStorageAvatarUrl.length > 250, 'URL must exceed legacy 240-char slice limit');

    queueAvatarCustomizationPatch(
      createdUser.uid,
      createdUser,
      { avatarUrl: longFirebaseStorageAvatarUrl },
      { immediate: true }
    );
    const savedLongUrlUser = await flushAvatarCustomizationSave(createdUser.uid);
    assert.ok(savedLongUrlUser);
    assert.equal(savedLongUrlUser.avatarUrl, longFirebaseStorageAvatarUrl);

    const dirColdUrl = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-avatar-longurl-'));
    const srvColdUrl = await startTestServer(dirColdUrl);
    try {
      activeBaseUrl = srvColdUrl.baseUrl;
      const bootLongRes = await fetch('/api/bootstrap', {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      assert.equal(bootLongRes.status, 200);
      const bootLongBody = (await bootLongRes.json()) as { currentUser: UserProfileData };
      assert.equal(
        bootLongBody.currentUser.avatarUrl,
        longFirebaseStorageAvatarUrl,
        'Stateless masto_st_v2 reconstruction must preserve full >250-char Firebase Storage avatarUrl intact!'
      );
    } finally {
      activeBaseUrl = srvA.baseUrl;
      await srvColdUrl.stop();
      fs.rmSync(dirColdUrl, { recursive: true, force: true });
    }

    // Vault also refuses to overwrite a newer recovery token with an older one
    const snapRes = await fetch('/api/auth/recovery-bundle', {
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    const snapBody = (await snapRes.json()) as { recoveryToken: string; leanRecoveryToken: string };
    const inspected = inspectRecoveryToken(snapBody.recoveryToken);
    assert.ok(inspected);
    assert.ok((inspected.profileRevision || 0) >= (createdUser.profileRevision || 1));
    await saveRecoveryBundleToVault({
      fullRecoveryToken: snapBody.recoveryToken,
      leanRecoveryToken: snapBody.leanRecoveryToken,
      markActive: true,
    });
    discardPendingAvatarCustomization(createdUser.uid);
  });

  await t.test('7. Right-click Leave Server endpoint removes member cleanly and protects server owners', async () => {
    // User B creates a public server; Aria joins it, then leaves via POST /api/communities/:id/leave
    const ownerSignup = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'host.server@example.com',
        displayName: 'Server Host',
        username: 'server_host',
        password: 'StrongPassword!99',
        confirmPassword: 'StrongPassword!99',
        recaptchaVerified: true,
        agreeTerms: true,
      }),
    });
    assert.equal(ownerSignup.status, 201);
    const ownerBody = (await ownerSignup.json()) as { token: string };

    const createCommRes = await fetch('/api/communities', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerBody.token}`,
      },
      body: JSON.stringify({
        name: 'Nebula Lounge',
        description: 'Community for testing right-click Leave Server',
        category: 'Gaming',
        visibility: 'public',
      }),
    });
    assert.equal(createCommRes.status, 201);
    const createCommBody = (await createCommRes.json()) as { community: { id: string } };
    joinedCommunityId = createCommBody.community.id;

    // Owner attempting to leave their own server gets clean 400 validation error
    const ownerLeaveRes = await fetch(`/api/communities/${joinedCommunityId}/leave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerBody.token}` },
    });
    assert.equal(ownerLeaveRes.status, 400);

    // Aria joins Nebula Lounge
    const joinRes = await fetch(`/api/communities/${joinedCommunityId}/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    assert.equal(joinRes.status, 200);

    // Aria right-clicks -> Leave Server
    const leaveRes = await fetch(`/api/communities/${joinedCommunityId}/leave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    assert.equal(leaveRes.status, 200);
    const leaveBody = (await leaveRes.json()) as { left: boolean; recoveryToken?: string };
    assert.equal(leaveBody.left, true);
    assert.ok(leaveBody.recoveryToken, 'Leave Server returns updated recovery token');

    // Verify Aria is no longer a member of Nebula Lounge in bootstrap
    const bootAfterLeave = await fetch('/api/bootstrap', {
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    const bootAfterBody = (await bootAfterLeave.json()) as {
      communityMembers: Array<{ communityId: string; uid: string }>;
    };
    const stillMember = bootAfterBody.communityMembers.some(
      (m) => m.communityId === joinedCommunityId && m.uid === createdUser.uid
    );
    assert.equal(stillMember, false, 'Member record must be removed after Leave Server');
  });

  await t.test('8. Custom nameColor & animated text effects persist across autosave, cold-container masto_st_v2 reconstruction, and reset to Default', async () => {
    // 8a. Hex color normalization
    assert.equal(normalizeNameColor('#abc'), '#AABBCC');
    assert.equal(normalizeNameColor('#8b5cf6'), '#8B5CF6');
    assert.equal(normalizeNameColor(''), '');
    assert.equal(normalizeNameColor('not-a-color'), '');

    // 8b. Autosave custom nameColor + Prism animated effect
    queueAvatarCustomizationPatch(createdUser.uid, createdUser, {
      nameColor: '#8b5cf6',
      nameEffect: 'Prism',
    });
    const saved = await flushAvatarCustomizationSave(createdUser.uid);
    assert.ok(saved, 'Autosave with custom nameColor must succeed');
    assert.equal(saved.nameColor, '#8B5CF6');
    assert.equal(saved.nameEffect, 'Prism');
    createdUser = saved;

    const bootRes = await fetch('/api/bootstrap', {
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    assert.equal(bootRes.status, 200);
    const bootBody = (await bootRes.json()) as { currentUser: UserProfileData };
    assert.equal(bootBody.currentUser.nameColor, '#8B5CF6');
    assert.equal(bootBody.currentUser.nameEffect, 'Prism');

    // 8c. Cold server reconstruction from masto_st_v2 nc claim preserves nameColor immediately
    const dirColdColor = fs.mkdtempSync(path.join(os.tmpdir(), 'masto-avatar-nc-cold-'));
    const srvColdColor = await startTestServer(dirColdColor);
    try {
      activeBaseUrl = srvColdColor.baseUrl;
      const coldBoot = await fetch('/api/bootstrap', {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      assert.equal(coldBoot.status, 200);
      const coldBootBody = (await coldBoot.json()) as { currentUser: UserProfileData };
      assert.equal(
        coldBootBody.currentUser.nameColor,
        '#8B5CF6',
        'Stateless masto_st_v2 nc claim must preserve custom nameColor across cold container restarts'
      );
      assert.equal(coldBootBody.currentUser.nameEffect, 'Prism');
    } finally {
      activeBaseUrl = srvA.baseUrl;
      await srvColdColor.stop();
      fs.rmSync(dirColdColor, { recursive: true, force: true });
    }

    // 8d. Resetting nameColor to Default ('') persists cleanly
    queueAvatarCustomizationPatch(createdUser.uid, createdUser, {
      nameColor: '',
    });
    const resetSaved = await flushAvatarCustomizationSave(createdUser.uid);
    assert.ok(resetSaved);
    assert.equal(resetSaved.nameColor || '', '');
    createdUser = resetSaved;

    // 8e. Verify all 7 animated name effect classes in src/index.css declare @keyframes animations and support --name-color
    const cssSource = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    assert.ok(cssSource.includes('.name-effect-solid') && cssSource.includes('var(--name-color'), 'Solid effect must honor --name-color');
    for (const cls of [
      '.name-effect-gradient',
      '.name-effect-neon',
      '.name-effect-toon',
      '.name-effect-gummy',
      '.name-effect-prism',
      '.name-effect-aurora',
      '.name-effect-chrome',
    ]) {
      assert.ok(cssSource.includes(cls), `CSS must define ${cls}`);
    }
    for (const kf of [
      '@keyframes name-gradient-flow',
      '@keyframes name-neon-pulse',
      '@keyframes name-toon-pop',
      '@keyframes name-gummy-shine',
      '@keyframes name-prism-flow',
      '@keyframes name-aurora-wave',
      '@keyframes name-chrome-gleam',
    ]) {
      assert.ok(cssSource.includes(kf), `CSS must define animated keyframes ${kf}`);
    }
  });
});
