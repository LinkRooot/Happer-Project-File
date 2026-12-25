import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';

// Valid 1x1 PNG & 1x1 GIF binary fixtures passing server magic-byte validation
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAMPLE_GIF_BASE64 = 'R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

function makeTestFirebaseIdToken(uid: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'https://securetoken.google.com/electric-studio-c83b3',
      aud: 'electric-studio-c83b3',
      user_id: uid,
      sub: uid,
      email,
      email_verified: true,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
    'utf8'
  ).toString('base64url');
  return `${header}.${payload}.test_sig`;
}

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

async function apiJson<T = any>(
  baseUrl: string,
  route: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

test('Permanent Account, Profile, Server, Media & Multi-Account Persistence Suite (Tests 1–5)', async (t) => {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-persistence-test-'));
  let srv = await startTestServer(tempDataDir);

  t.after(async () => {
    await srv.stop();
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  let userAUid = '';
  let userAToken = '';
  let userBUid = '';
  let userBToken = '';
  let avatarUrlA = '';
  let bannerUrlA = '';
  let publicServerId = '';
  let privateServerId = '';
  let serverIconUrl = '';
  let serverBannerUrl = '';
  let customEmojiUrl = '';
  let customChannelId = '';
  let customRoleId = '';

  // =========================================================================
  // TEST 1 — Account Creation, Sign Out, Email/@Username Sign In & OAuth Link
  // =========================================================================
  await t.test('Test 1 — Permanent Account Creation, Sign Out, Email/@Username Sign In & Non-Destructive Link', async () => {
    const signupA = await apiJson(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'aria.vance@example.com',
        displayName: 'Aria Vance',
        username: 'aria_vance',
        password: 'StrongPassword!99',
        confirmPassword: 'StrongPassword!99',
        recaptchaVerified: true,
        agreeTerms: true,
      },
    });
    assert.equal(signupA.status, 201);
    assert.ok(signupA.data.user.uid.startsWith('u_'));
    userAUid = signupA.data.user.uid;
    userAToken = signupA.data.token;

    // Sign out User A — revokes session ONLY, never deletes user record
    const logout1 = await apiJson(srv.baseUrl, '/api/auth/logout', {
      method: 'POST',
      token: userAToken,
    });
    assert.equal(logout1.status, 200);

    // Old token must now return 401
    const oldMe = await apiJson(srv.baseUrl, '/api/auth/me', { token: userAToken });
    assert.equal(oldMe.status, 401);

    // Sign back in via EMAIL -> retrieves exact same permanent uid
    const loginByEmail = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: 'Aria.Vance@example.com', password: 'StrongPassword!99' },
    });
    assert.equal(loginByEmail.status, 200);
    assert.equal(loginByEmail.data.user.uid, userAUid);
    assert.equal(loginByEmail.data.user.username, 'aria_vance');

    // Sign out again and sign back in via "@username" with leading "@"
    await apiJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', token: loginByEmail.data.token });
    const loginByAtHandle = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: '@aria_vance', password: 'StrongPassword!99' },
    });
    assert.equal(loginByAtHandle.status, 200);
    assert.equal(loginByAtHandle.data.user.uid, userAUid);
    userAToken = loginByAtHandle.data.token;

    // Register User B as well for relationship & isolation tests
    const signupB = await apiJson(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'liam.chen@example.com',
        displayName: 'Liam Chen',
        username: 'liam_chen',
        password: 'StrongPassword!88',
        confirmPassword: 'StrongPassword!88',
        recaptchaVerified: true,
        agreeTerms: true,
      },
    });
    assert.equal(signupB.status, 201);
    userBUid = signupB.data.user.uid;
    userBToken = signupB.data.token;
    assert.notEqual(userAUid, userBUid);
  });

  // =========================================================================
  // TEST 2 — Permanent Profile Data & Uploaded Profile Media
  // =========================================================================
  await t.test('Test 2 — Permanent Profile Picture, Banner, Bio, Decorations, Theme, Settings & Friends', async () => {
    const upAvatar = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: userAToken,
      body: {
        fileName: 'avatar.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        purpose: 'profile',
      },
    });
    assert.equal(upAvatar.status, 200);
    avatarUrlA = upAvatar.data.url;
    assert.ok(avatarUrlA.startsWith('/uploads/'));

    const upBanner = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: userAToken,
      body: {
        fileName: 'banner.gif',
        mimeType: 'image/gif',
        dataUrl: `data:image/gif;base64,${SAMPLE_GIF_BASE64}`,
        purpose: 'profile',
      },
    });
    assert.equal(upBanner.status, 200);
    bannerUrlA = upBanner.data.url;
    assert.equal(upBanner.data.animated, true);

    const patchProfile = await apiJson(srv.baseUrl, '/api/profile', {
      method: 'PATCH',
      token: userAToken,
      body: {
        displayName: 'Aria Vance Prime',
        bio: ' Building liquid glass communities on Mastodon.',
        avatarUrl: avatarUrlA,
        bannerUrl: bannerUrlA,
        status: 'dnd',
        customActivity: ' shipping v2.0',
        displayFont: 'ORBITRON',
        nameEffect: 'Neon Glow',
        accentColor: '#FF4500',
        profileGradient: 'linear-gradient(135deg, #FF4500 0%, #FFB067 100%)',
        profileTheme: 'dark',
        namePlate: 'Obsidian Ember',
        avatarDecoration: 'Solar Halo',
        bannerDecoration: 'Starfield Shimmer',
        privacy: {
          profileVisibility: 'friends',
          showOnlineStatus: true,
          messagePermission: 'friends',
          friendRequestPermission: 'everyone',
        },
        chatPrefs: {
          bubbleStyle: 'minimal',
          chatBackground: 'warm-glow',
          accentColor: '#FF4500',
        },
        mediaPrefs: {
          favouriteEmojis: [':masto_fire:'],
          recentEmojis: ['🔥'],
          favouriteStickers: ['gstick_hype'],
          recentStickers: [],
          favouriteGifs: ['https://media.giphy.com/test.gif'],
          recentGifs: [],
        },
      },
    });
    assert.equal(patchProfile.status, 200);

    // Send & accept friend request between User A and User B
    const frReq = await apiJson(srv.baseUrl, '/api/friends/request', {
      method: 'POST',
      token: userAToken,
      body: { target: '@liam_chen' },
    });
    assert.equal(frReq.status, 201);

    const frAccept = await apiJson(srv.baseUrl, '/api/friends/respond', {
      method: 'POST',
      token: userBToken,
      body: { requestId: frReq.data.friendRequest.id, action: 'accept' },
    });
    assert.equal(frAccept.status, 200);

    // Simulate Google OAuth sync on same email -> MUST NOT overwrite customized displayName, avatarUrl, bannerUrl, bio, or uid!
    const googleSync = await apiJson(srv.baseUrl, '/api/auth/firebase-sync', {
      method: 'POST',
      body: {
        uid: 'firebase_google_uid_999',
        email: 'aria.vance@example.com',
        displayName: 'Overwritten Google Name',
        photoURL: 'https://lh3.googleusercontent.com/fake-overwrite.png',
        emailVerified: true,
        idToken: makeTestFirebaseIdToken('firebase_google_uid_999', 'aria.vance@example.com'),
      },
    });
    assert.equal(googleSync.status, 200);
    assert.equal(googleSync.data.user.uid, userAUid);
    assert.equal(googleSync.data.user.displayName, 'Aria Vance Prime');
    assert.equal(googleSync.data.user.avatarUrl, avatarUrlA);
    assert.equal(googleSync.data.user.bannerUrl, bannerUrlA);
    assert.equal(googleSync.data.user.emailVerified, true);

    // Sign out both tokens and sign back in with password
    await apiJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', token: userAToken });
    await apiJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', token: googleSync.data.token });

    const relogin = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: 'aria_vance', password: 'StrongPassword!99' },
    });
    assert.equal(relogin.status, 200);
    userAToken = relogin.data.token;

    const boot = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userAToken });
    assert.equal(boot.status, 200);
    const me = boot.data.currentUser;
    assert.equal(me.uid, userAUid);
    assert.equal(me.displayName, 'Aria Vance Prime');
    assert.equal(me.bio, ' Building liquid glass communities on Mastodon.');
    assert.equal(me.avatarUrl, avatarUrlA);
    assert.equal(me.bannerUrl, bannerUrlA);
    assert.equal(me.status, 'dnd'); // Custom status preserved across logout + login!
    assert.equal(me.displayFont, 'ORBITRON');
    assert.equal(me.nameEffect, 'Neon Glow');
    assert.equal(me.accentColor, '#FF4500');
    assert.equal(me.profileTheme, 'dark');
    assert.equal(me.namePlate, 'Obsidian Ember');
    assert.equal(me.avatarDecoration, 'Solar Halo');
    assert.equal(me.bannerDecoration, 'Starfield Shimmer');
    assert.equal(me.chatPrefs.bubbleStyle, 'minimal');
    assert.deepEqual(me.mediaPrefs.favouriteEmojis, [':masto_fire:']);
    assert.ok(boot.data.friendIds.includes(userBUid));
  });

  // =========================================================================
  // TEST 3 — Permanent Server Data, Channels, Roles, Media, Invites & Messages
  // =========================================================================
  await t.test('Test 3 — Permanent Server Creation, Icons/Banners, Channels, Roles, Invites, Emojis & Messages', async () => {
    // Upload server icon, server banner, and custom emoji image
    const upIcon = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: userAToken,
      body: {
        fileName: 'server-icon.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        purpose: 'server',
      },
    });
    assert.equal(upIcon.status, 200);
    serverIconUrl = upIcon.data.url;

    const upSrvBanner = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: userAToken,
      body: {
        fileName: 'server-banner.gif',
        mimeType: 'image/gif',
        dataUrl: `data:image/gif;base64,${SAMPLE_GIF_BASE64}`,
        purpose: 'server',
      },
    });
    assert.equal(upSrvBanner.status, 200);
    serverBannerUrl = upSrvBanner.data.url;

    const upEmoji = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: userAToken,
      body: {
        fileName: 'emoji.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        purpose: 'emoji',
      },
    });
    assert.equal(upEmoji.status, 200);
    customEmojiUrl = upEmoji.data.url;

    // Create Public Server with User B invited
    const createPub = await apiJson(srv.baseUrl, '/api/communities', {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'Solaris Architecture Guild',
        slug: 'solaris-guild',
        description: 'Permanent engineering & design collective',
        category: 'Technology',
        visibility: 'public',
        tagText: 'SOLAR',
        tagColor: '#FF6900',
      },
    });
    assert.equal(createPub.status, 201);
    publicServerId = createPub.data.community.id;

    // Customize server icon, banner, theme, background, custom emoji & sticker
    const customizePub = await apiJson(srv.baseUrl, '/api/communities/' + publicServerId, {
      method: 'PATCH',
      token: userAToken,
      body: {
        iconUrl: serverIconUrl,
        bannerUrl: serverBannerUrl,
        serverTheme: 'obsidian',
        serverBackground: 'frosted-amber',
        accentColor: '#FF5500',
        newEmoji: { shortcode: ':solaris_orb:', symbol: '☀️', imageUrl: customEmojiUrl },
        newSticker: { name: 'Solar Flare', symbol: '🔥', imageUrl: customEmojiUrl },
      },
    });
    assert.equal(customizePub.status, 200);

    // Create custom category, channel, and custom role with permissions
    const catRes = await apiJson(srv.baseUrl, `/api/communities/${publicServerId}/categories`, {
      method: 'POST',
      token: userAToken,
      body: { name: 'Core Engineering' },
    });
    assert.equal(catRes.status, 201);

    const chRes = await apiJson(srv.baseUrl, `/api/communities/${publicServerId}/channels`, {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'ship-log',
        type: 'text',
        categoryId: catRes.data.category.id,
        description: 'Release milestones',
        slowModeSeconds: 5,
      },
    });
    assert.equal(chRes.status, 201);
    customChannelId = chRes.data.channel.id;

    const roleRes = await apiJson(srv.baseUrl, `/api/communities/${publicServerId}/roles`, {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'Principal Architect',
        color: '#00C896',
        hoist: true,
        mentionable: true,
        permissions: {
          manage_channels: true,
          manage_messages: true,
          warn_members: true,
        },
      },
    });
    assert.equal(roleRes.status, 201);
    customRoleId = roleRes.data.role.id;

    // Create custom invite & have User B join via invite
    const invRes = await apiJson(srv.baseUrl, `/api/communities/${publicServerId}/invites`, {
      method: 'POST',
      token: userAToken,
      body: { customCode: 'SOLARIS2026', maxUses: 10 },
    });
    assert.equal(invRes.status, 201);

    const joinB = await apiJson(srv.baseUrl, '/api/invites/SOLARIS2026/accept', {
      method: 'POST',
      token: userBToken,
    });
    assert.equal(joinB.status, 200);

    // Assign custom role to User B & issue a moderation warning for audit persistence check
    const assignRole = await apiJson(srv.baseUrl, `/api/communities/${publicServerId}/members/${userBUid}/roles`, {
      method: 'POST',
      token: userAToken,
      body: { toggleRoleId: customRoleId },
    });
    assert.equal(assignRole.status, 200);

    // Post message in custom channel
    const msgRes = await apiJson(srv.baseUrl, '/api/messages', {
      method: 'POST',
      token: userAToken,
      body: {
        targetId: customChannelId,
        targetType: 'channel',
        content: 'Initial architecture blueprint deployed permanently!',
      },
    });
    assert.equal(msgRes.status, 201);

    // Also create a PRIVATE server owned solely by User A (for Test 5 isolation)
    const createPriv = await apiJson(srv.baseUrl, '/api/communities', {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'Aria Secret Vault',
        slug: 'aria-secret-vault',
        description: 'Strictly private research vault',
        category: 'Science',
        visibility: 'private',
      },
    });
    assert.equal(createPriv.status, 201);
    privateServerId = createPriv.data.community.id;

    // Sign out User A and sign back in -> verify all server customizations & records persist
    await apiJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', token: userAToken });
    const loginAgain = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: '@aria_vance', password: 'StrongPassword!99' },
    });
    assert.equal(loginAgain.status, 200);
    userAToken = loginAgain.data.token;

    const boot = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userAToken });
    assert.equal(boot.status, 200);
    const pubSrv = boot.data.communities.find((c: any) => c.id === publicServerId);
    assert.ok(pubSrv, 'Public server must exist after sign-out & sign-in');
    assert.equal(pubSrv.iconUrl, serverIconUrl);
    assert.equal(pubSrv.bannerUrl, serverBannerUrl);
    assert.equal(pubSrv.serverTheme, 'obsidian');
    assert.equal(pubSrv.serverBackground, 'frosted-amber');
    assert.ok(pubSrv.customEmojis.some((e: any) => e.shortcode === ':solaris_orb:'));
    assert.ok(pubSrv.customStickers.some((s: any) => s.name === 'Solar Flare'));
    assert.ok(boot.data.channels.some((ch: any) => ch.id === customChannelId && ch.name === 'ship-log'));
    assert.ok(boot.data.roles.some((r: any) => r.id === customRoleId && r.name === 'Principal Architect'));
    assert.ok(boot.data.messages.some((m: any) => m.targetId === customChannelId && m.content.includes('blueprint deployed')));
  });

  // =========================================================================
  // TEST 4 — Browser / Server Restart + Ephemeral Uploads Directory Wipe
  // =========================================================================
  await t.test('Test 4 — Server Restart & Uploads Cache Wipe Recovery', async () => {
    // Stop server completely
    await srv.stop();

    // Simulate container ephemeral cache loss: wipe all files in <tempDataDir>/uploads
    const uploadsDir = path.join(tempDataDir, 'uploads');
    if (fs.existsSync(uploadsDir)) {
      fs.rmSync(uploadsDir, { recursive: true, force: true });
    }
    assert.equal(fs.existsSync(uploadsDir), false);

    // Restart server pointing at the same persistent data directory
    srv = await startTestServer(tempDataDir);

    // 1. Existing session token (browser restart with saved token) MUST still work!
    const bootRestored = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userAToken });
    assert.equal(bootRestored.status, 200);
    assert.equal(bootRestored.data.currentUser.uid, userAUid);
    assert.equal(bootRestored.data.currentUser.displayName, 'Aria Vance Prime');
    assert.equal(bootRestored.data.currentUser.avatarUrl, avatarUrlA);
    assert.equal(bootRestored.data.currentUser.bannerUrl, bannerUrlA);

    const restoredSrv = bootRestored.data.communities.find((c: any) => c.id === publicServerId);
    assert.ok(restoredSrv, 'User-created server survived server restart');
    assert.equal(restoredSrv.iconUrl, serverIconUrl);
    assert.equal(restoredSrv.bannerUrl, serverBannerUrl);

    // 2. Uploaded profile & server media MUST return 200 OK with valid binary bytes even after uploads dir wipe!
    for (const mediaUrl of [avatarUrlA, bannerUrlA, serverIconUrl, serverBannerUrl, customEmojiUrl]) {
      const mediaRes = await fetch(`${srv.baseUrl}${mediaUrl}`);
      assert.equal(mediaRes.status, 200, `Expected 200 OK for ${mediaUrl} after restart`);
      const buf = Buffer.from(await mediaRes.arrayBuffer());
      assert.ok(buf.byteLength > 20, `Expected non-empty binary payload for ${mediaUrl}`);
    }
  });

  // =========================================================================
  // TEST 5 — Multiple Accounts Isolation & Cross-Account Integrity
  // =========================================================================
  await t.test('Test 5 — Multiple Accounts Isolation & Zero Cross-Account Leakage or Overwrite', async () => {
    // Sign in fresh as User B
    const loginB = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: '@liam_chen', password: 'StrongPassword!88' },
    });
    assert.equal(loginB.status, 200);
    userBToken = loginB.data.token;

    const bootB = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userBToken });
    assert.equal(bootB.status, 200);
    assert.equal(bootB.data.currentUser.uid, userBUid);

    // User B MUST NOT see User A's private server, private server channels, or private server roles
    assert.equal(
      bootB.data.communities.some((c: any) => c.id === privateServerId),
      false,
      'User B must not see User A private server'
    );
    assert.equal(
      bootB.data.channels.some((ch: any) => ch.communityId === privateServerId),
      false,
      'User B must not see channels of User A private server'
    );
    assert.equal(
      bootB.data.roles.some((r: any) => r.communityId === privateServerId),
      false,
      'User B must not see roles of User A private server'
    );

    // User B MUST NOT see User A's private account email
    assert.ok(!bootB.data.users[userAUid].email, 'User B must not see User A private email');

    // User B attempting to modify User A's private server or public server profile must get 403
    const unauthorizedPatch = await apiJson(srv.baseUrl, `/api/communities/${privateServerId}`, {
      method: 'PATCH',
      token: userBToken,
      body: { name: 'Hacked Vault' },
    });
    assert.equal(unauthorizedPatch.status, 403);

    // User B updates their own profile -> must NOT affect User A
    const patchB = await apiJson(srv.baseUrl, '/api/profile', {
      method: 'PATCH',
      token: userBToken,
      body: { displayName: 'Liam Chen Studio', bio: 'User B independent profile' },
    });
    assert.equal(patchB.status, 200);

    // Verify User A's account, profile, and private server are 100% intact
    const bootA = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userAToken });
    assert.equal(bootA.status, 200);
    assert.equal(bootA.data.currentUser.uid, userAUid);
    assert.equal(bootA.data.currentUser.displayName, 'Aria Vance Prime');
    assert.ok(bootA.data.communities.some((c: any) => c.id === privateServerId && c.name === 'Aria Secret Vault'));
  });

  // =========================================================================
  // TEST 6 — Tag Emojis, Role Icons, Avatar Decorations, Auto-Join, Demo Purge & Verified Official Badge
  // =========================================================================
  await t.test('Test 6 — Tag Emojis, Role Icons, Avatar Decorations, Auto-Join, Demo Purge & Verified Badge', async () => {
    // 1. Fake default server comm_liquid_lab must not exist anywhere
    const bootInitial = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userAToken });
    assert.equal(bootInitial.status, 200);
    assert.equal(
      bootInitial.data.communities.some((c: any) => c.id === 'comm_liquid_lab' || c.name === 'Mastodon Liquid Lab'),
      false,
      'Fake default server Mastodon Liquid Lab must be absent'
    );

    // 2. Upload an APNG custom Server Tag emoji and verify animation preservation + attachment + clean deletion
    const apngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
      0x00, 0x00, 0x00, 0x08, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
      0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0, 0, 0, 0,
      0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const apngDataUrl = `data:image/png;base64,${apngBytes.toString('base64')}`;
    const upTag = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: userAToken,
      body: { fileName: 'spark_flame.png', mimeType: 'image/png', dataUrl: apngDataUrl, purpose: 'tag_emoji' },
    });
    assert.equal(upTag.status, 200);
    assert.equal(upTag.data.animated, true, 'APNG animation must be preserved and detected');

    const createTagEmoji = await apiJson(srv.baseUrl, '/api/tag-emojis', {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'Spark Flame',
        imageUrl: upTag.data.url,
        mimeType: 'image/png',
        animated: true,
        sizeBytes: apngBytes.byteLength,
      },
    });
    assert.equal(createTagEmoji.status, 201);
    assert.equal(createTagEmoji.data.emoji.name, 'Spark Flame');
    assert.equal(createTagEmoji.data.emoji.animated, true);
    const tagEmojiId = createTagEmoji.data.emoji.id;

    // Save uploaded PNG/APNG Avatar Decoration + Server Tag Emoji on User A profile
    const patchDecor = await apiJson(srv.baseUrl, '/api/profile', {
      method: 'PATCH',
      token: userAToken,
      body: {
        avatarDecoration: 'Rift Butterfly',
        communityTagText: 'SOLAR',
        communityTagEmojiId: tagEmojiId,
        communityTagEmojiUrl: upTag.data.url,
        communityTagEmojiName: 'Spark Flame',
        communityTagEmojiAnimated: true,
      },
    });
    assert.equal(patchDecor.status, 200);
    assert.equal(patchDecor.data.user.avatarDecoration, 'Rift Butterfly');
    assert.equal(patchDecor.data.user.communityTagEmojiId, tagEmojiId);

    // User B cannot delete User A's tag emoji (403)
    const forbidDel = await apiJson(srv.baseUrl, `/api/tag-emojis/${tagEmojiId}`, {
      method: 'DELETE',
      token: userBToken,
    });
    assert.equal(forbidDel.status, 403);

    // User A deletes their tag emoji -> cleanly detached from profile without broken icon URL
    const okDel = await apiJson(srv.baseUrl, `/api/tag-emojis/${tagEmojiId}`, {
      method: 'DELETE',
      token: userAToken,
    });
    assert.equal(okDel.status, 200);
    const bootAfterDel = await apiJson(srv.baseUrl, '/api/bootstrap', { token: userAToken });
    assert.equal(bootAfterDel.data.currentUser.communityTagEmojiUrl, undefined);

    // 3. Create custom role with custom badge icon in User A's server; verify RBAC blocks User B
    const createRole = await apiJson(srv.baseUrl, `/api/communities/${publicServerId}/roles`, {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'Solar Guardian',
        color: '#FF6900',
        icon: 'crown',
        iconUrl: upTag.data.url,
        iconMimeType: 'image/png',
        iconAnimated: true,
        showRoleIcon: true,
      },
    });
    assert.equal(createRole.status, 201);
    assert.equal(createRole.data.role.iconUrl, upTag.data.url);
    assert.equal(createRole.data.role.iconAnimated, true);

    const forbidRolePatch = await apiJson(
      srv.baseUrl,
      `/api/communities/${publicServerId}/roles/${createRole.data.role.id}`,
      {
        method: 'PATCH',
        token: userBToken,
        body: { iconUrl: '' },
      }
    );
    assert.equal(forbidRolePatch.status, 403);

    // 4. Platform Admin (`minhajanimates@gmail.com`) grants Verified Official badge & enables Auto-Join New Users
    const adminSignup = await apiJson(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        displayName: 'Platform Admin',
        username: 'mastodon_admin',
        email: 'minhajanimates@gmail.com',
        password: 'StrongPassword!99',
        confirmPassword: 'StrongPassword!99',
        recaptchaVerified: true,
        agreeTerms: true,
      },
    });
    assert.equal(adminSignup.status, 201);
    const adminToken = adminSignup.data.token;

    // Non-admin User B cannot verify a server (403)
    const forbidVerify = await apiJson(srv.baseUrl, `/api/admin/communities/${publicServerId}/verify`, {
      method: 'PATCH',
      token: userBToken,
      body: { isVerified: true },
    });
    assert.equal(forbidVerify.status, 403);

    // Platform Admin grants Verified Official badge
    const verifyRes = await apiJson(srv.baseUrl, `/api/admin/communities/${publicServerId}/verify`, {
      method: 'PATCH',
      token: adminToken,
      body: { isVerified: true },
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.community.isVerified, true);

    // Platform Admin enables Auto-Join New Users
    const autoJoinRes = await apiJson(srv.baseUrl, `/api/admin/communities/${publicServerId}/auto-join`, {
      method: 'PATCH',
      token: adminToken,
      body: { autoJoinNewUsers: true },
    });
    assert.equal(autoJoinRes.status, 200);
    assert.equal(autoJoinRes.data.community.autoJoinNewUsers, true);

    // Newly registered User C automatically joins publicServerId as standard 'member' AND sees isVerified === true
    const signupC = await apiJson(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        displayName: 'Nora Lin',
        username: 'nora_lin',
        email: 'nora@example.com',
        password: 'StrongPassword!77',
        confirmPassword: 'StrongPassword!77',
        recaptchaVerified: true,
        agreeTerms: true,
      },
    });
    assert.equal(signupC.status, 201);
    const bootC = await apiJson(srv.baseUrl, '/api/bootstrap', { token: signupC.data.token });
    const memberC = bootC.data.communityMembers.find(
      (m: any) => m.communityId === publicServerId && m.uid === signupC.data.user.uid
    );
    assert.ok(memberC, 'Newly registered user must auto-join enabled community');
    assert.equal(memberC.baseRole, 'member', 'Auto-joined user must receive standard member role only');
    const verifiedCommC = bootC.data.communities.find((c: any) => c.id === publicServerId);
    assert.equal(verifiedCommC?.isVerified, true, 'Verified Official flag must be visible in bootstrap');
  });
});
