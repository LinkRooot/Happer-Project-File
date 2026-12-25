import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';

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
): Promise<{ status: number; data: T; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data, headers: res.headers };
}

test('PC Shutdown Cold-Start Persistence, 3-Email Platform Admin & 4-Account RBAC Security Suite', async (t) => {
  let currentDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-pcrestart-1-'));
  let srv = await startTestServer(currentDataDir);

  t.after(async () => {
    await srv.stop();
    fs.rmSync(currentDataDir, { recursive: true, force: true });
  });

  // Simulated browser IndexedDB multi-account vault keyed by uid
  const browserVaultByUid = new Map<
    string,
    { uid: string; email: string; username: string; recoveryToken: string; leanRecoveryToken?: string }
  >();

  // =========================================================================
  // 1. PC SHUTDOWN + COLD CONTAINER WIPE (ACTIVE SESSION + MEDIA + SERVERS)
  // =========================================================================
  await t.test('1. Survives PC Shutdown + Full Backend .data Wipe (UID, Profile, Gradients, Media & Servers)', async () => {
    const signup = await apiJson(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'persistent.creator@example.com',
        displayName: 'Persistent Creator',
        username: 'persist_creator',
        password: 'UltraSafePassword!2026',
        confirmPassword: 'UltraSafePassword!2026',
        recaptchaVerified: true,
        agreeTerms: true,
        firebaseUid: 'fb_uid_persistent_creator_01',
      },
    });
    assert.equal(signup.status, 201);
    const permanentUid = signup.data.user.uid;
    assert.equal(permanentUid, 'fb_uid_persistent_creator_01');
    const sessionToken = signup.data.token as string;

    // Upload custom avatar & custom tag emoji
    const avatarUp = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: sessionToken,
      body: {
        fileName: 'creator_avatar.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        purpose: 'profile',
      },
    });
    assert.equal(avatarUp.status, 200);
    const avatarUrl = avatarUp.data.url as string;

    const emojiUp = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: sessionToken,
      body: {
        fileName: 'spark.gif',
        mimeType: 'image/gif',
        dataUrl: `data:image/gif;base64,${SAMPLE_GIF_BASE64}`,
        purpose: 'tag_emoji',
      },
    });
    assert.equal(emojiUp.status, 200);

    const tagEmojiRes = await apiJson(srv.baseUrl, '/api/tag-emojis', {
      method: 'POST',
      token: sessionToken,
      body: {
        name: 'SparkFire',
        imageUrl: emojiUp.data.url,
        mimeType: 'image/gif',
        animated: true,
        sizeBytes: 42,
      },
    });
    assert.equal(tagEmojiRes.status, 201);

    // Customize profile, gradient stops, and settings
    const profilePatch = await apiJson(srv.baseUrl, '/api/profile', {
      method: 'PATCH',
      token: sessionToken,
      body: {
        displayName: 'Persistent Creator Pro',
        bio: 'My profile and servers never disappear after PC shutdown.',
        avatarUrl,
        accentColor: '#7C3AED',
        profileGradient: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 50%, #F97316 100%)',
        gradientPresetId: 'custom',
        gradientDirection: '135deg',
        gradientIsCustom: true,
        gradientStops: [
          { color: '#7C3AED', position: 0 },
          { color: '#EC4899', position: 50 },
          { color: '#F97316', position: 100 },
        ],
        communityTagText: 'FOUNDER',
        communityTagColor: '#F97316',
        communityTagEmojiId: tagEmojiRes.data.emoji.id,
        communityTagEmojiUrl: emojiUp.data.url,
        communityTagEmojiName: 'SparkFire',
        privacy: {
          profileVisibility: 'public',
          showOnlineStatus: true,
          messagePermission: 'friends',
          friendRequestPermission: 'everyone',
        },
      },
    });
    assert.equal(profilePatch.status, 200);
    assert.ok(profilePatch.headers.get('x-mastodon-lean-recovery'));

    // Create a custom server + custom channel + custom role
    const createSrv = await apiJson(srv.baseUrl, '/api/communities', {
      method: 'POST',
      token: sessionToken,
      body: {
        name: ' Citadel Eternal',
        slug: 'citadel-eternal',
        description: 'Permanent community surviving PC restarts and cold container wipes.',
        visibility: 'public',
        category: 'Technology',
        accentColor: '#7C3AED',
        tagText: 'CTDL',
      },
    });
    assert.equal(createSrv.status, 201);
    const commId = createSrv.data.community.id as string;

    // Upload server icon with server scope
    const srvIconUp = await apiJson(srv.baseUrl, '/api/upload', {
      method: 'POST',
      token: sessionToken,
      body: {
        fileName: 'citadel_icon.png',
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        purpose: 'server',
        communityId: commId,
        scope: 'server',
      },
    });
    assert.equal(srvIconUp.status, 200);

    await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
      method: 'PATCH',
      token: sessionToken,
      body: { iconUrl: srvIconUp.data.url },
    });

    const createCh = await apiJson(srv.baseUrl, `/api/communities/${commId}/channels`, {
      method: 'POST',
      token: sessionToken,
      body: { name: 'engineering-vault', type: 'text', description: 'Persistent engineering chat' },
    });
    assert.equal(createCh.status, 201);

    // Fetch full recovery bundle (what IndexedDB accountVault stores automatically)
    const bundleRes = await apiJson(srv.baseUrl, '/api/auth/recovery-bundle', {
      token: sessionToken,
    });
    assert.equal(bundleRes.status, 200);
    assert.ok(bundleRes.data.recoveryToken);
    browserVaultByUid.set(permanentUid, {
      uid: permanentUid,
      email: 'persistent.creator@example.com',
      username: 'persist_creator',
      recoveryToken: bundleRes.data.recoveryToken,
      leanRecoveryToken: bundleRes.data.leanRecoveryToken,
    });

    // Register a second account on the same PC to verify multi-account vault isolation
    const signup2 = await apiJson(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'second.account@example.com',
        displayName: 'Second Account',
        username: 'second_acc',
        password: 'SecondPassword!2026',
        confirmPassword: 'SecondPassword!2026',
        recaptchaVerified: true,
        agreeTerms: true,
      },
    });
    assert.equal(signup2.status, 201);
    const secondUid = signup2.data.user.uid as string;
    browserVaultByUid.set(secondUid, {
      uid: secondUid,
      email: 'second.account@example.com',
      username: 'second_acc',
      recoveryToken: signup2.data.recoveryToken,
    });

    // SIMULATE PC SHUTDOWN + CLOUD RUN COLD CONTAINER WIPE (delete entire data directory!)
    await srv.stop();
    fs.rmSync(currentDataDir, { recursive: true, force: true });
    currentDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-pcrestart-cold-'));
    srv = await startTestServer(currentDataDir);

    // PC turns back on -> App.tsx runs session-rehydrate using Creator's vault bundle
    const creatorVault = browserVaultByUid.get(permanentUid)!;
    const rehydrate = await apiJson(srv.baseUrl, '/api/auth/session-rehydrate', {
      method: 'POST',
      body: { recoveryToken: creatorVault.recoveryToken },
    });
    assert.equal(rehydrate.status, 200);
    assert.equal(rehydrate.data.user.uid, permanentUid);
    assert.equal(rehydrate.data.user.username, 'persist_creator');
    assert.equal(rehydrate.data.user.displayName, 'Persistent Creator Pro');
    assert.equal(rehydrate.data.user.bio, 'My profile and servers never disappear after PC shutdown.');
    assert.equal(rehydrate.data.user.gradientIsCustom, true);
    assert.equal(rehydrate.data.user.gradientStops?.length, 3);
    assert.equal(rehydrate.data.user.privacy.messagePermission, 'friends');

    const newSessionToken = rehydrate.data.token as string;
    const boot = await apiJson(srv.baseUrl, '/api/bootstrap', { token: newSessionToken });
    assert.equal(boot.status, 200);

    const restoredComm = boot.data.communities.find((c: any) => c.id === commId);
    assert.ok(restoredComm, 'Owned server must survive cold wipe');
    assert.equal(restoredComm.ownerId, permanentUid);
    assert.equal(restoredComm.iconUrl, srvIconUp.data.url);

    const restoredCh = boot.data.channels.find(
      (ch: any) => ch.communityId === commId && ch.name === 'engineering-vault'
    );
    assert.ok(restoredCh, 'Custom channel must survive cold wipe');
    assert.equal(boot.data.userTagEmojis.length, 1);

    // Verify uploaded media files are served HTTP 200 after cold wipe!
    const avatarFetch = await fetch(`${srv.baseUrl}${avatarUrl}`);
    assert.equal(avatarFetch.status, 200);
    const iconFetch = await fetch(`${srv.baseUrl}${srvIconUp.data.url}`);
    assert.equal(iconFetch.status, 200);

    // Now test EXPLICIT SIGN OUT -> ANOTHER COLD WIPE -> SIGN IN WITH EMAIL & PASSWORD!
    await apiJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', token: newSessionToken });
    await srv.stop();
    fs.rmSync(currentDataDir, { recursive: true, force: true });
    currentDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-pcrestart-after-logout-'));
    srv = await startTestServer(currentDataDir);

    // Both accounts can sign back in with their passwords & individual vault bundles without overwriting each other!
    const loginCreator = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'persistent.creator@example.com',
        password: 'UltraSafePassword!2026',
        recoveryToken: creatorVault.recoveryToken,
      },
    });
    assert.equal(loginCreator.status, 200);
    assert.equal(loginCreator.data.user.uid, permanentUid);
    assert.equal(loginCreator.data.user.displayName, 'Persistent Creator Pro');

    const secondVault = browserVaultByUid.get(secondUid)!;
    const loginSecond = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'second_acc',
        password: 'SecondPassword!2026',
        recoveryToken: secondVault.recoveryToken,
      },
    });
    assert.equal(loginSecond.status, 200);
    assert.equal(loginSecond.data.user.uid, secondUid);
  });

  // =========================================================================
  // 2. ALL 3 DESIGNATED PLATFORM ADMIN EMAILS + NO CROSS-SERVER HIJACKING
  // =========================================================================
  await t.test('2. Grants Platform Admin Panel access to all 3 designated emails without cross-server edit bypass', async () => {
    const adminEmails = [
      'minhajanimates@gmail.com',
      'johndispatcher121@gmail.com',
      'thexenozdevz@gmail.com',
    ];

    // Missing or mismatched idToken MUST return 401
    const unverifiedSync = await apiJson(srv.baseUrl, '/api/auth/firebase-sync', {
      method: 'POST',
      body: {
        uid: 'fb_spoof',
        email: 'minhajanimates@gmail.com',
        displayName: 'Spoofer',
        emailVerified: true,
      },
    });
    assert.equal(unverifiedSync.status, 401, 'Missing Firebase idToken must be rejected with 401');

    for (let i = 0; i < adminEmails.length; i++) {
      const email = adminEmails[i];
      const adminUid = `fb_admin_${i + 1}`;
      const syncRes = await apiJson(srv.baseUrl, '/api/auth/firebase-sync', {
        method: 'POST',
        body: {
          uid: adminUid,
          firebaseUid: adminUid,
          email,
          displayName: `Admin ${i + 1}`,
          emailVerified: true,
          idToken: makeTestFirebaseIdToken(adminUid, email),
        },
      });
      assert.equal(syncRes.status, 200);
      assert.equal(syncRes.data.user.isPlatformAdmin, true, `${email} must have isPlatformAdmin = true`);

      const adminOverview = await apiJson(srv.baseUrl, '/api/admin/overview', {
        token: syncRes.data.token,
      });
      assert.equal(adminOverview.status, 200, `${email} must access /api/admin/overview`);
    }
  });

  // =========================================================================
  // 3. 4-ACCOUNT SERVER OWNERSHIP & PERMISSION SECURITY MATRIX
  // =========================================================================
  await t.test('3. Enforces 4-Account Server Ownership, Restricted Admin, Privilege Escalation & Owner-Only Actions', async () => {
    const mkUser = async (uname: string, email: string) => {
      const r = await apiJson(srv.baseUrl, '/api/auth/signup', {
        method: 'POST',
        body: {
          email,
          displayName: uname,
          username: uname,
          password: 'RoleTestPassword!99',
          confirmPassword: 'RoleTestPassword!99',
          recaptchaVerified: true,
          agreeTerms: true,
        },
      });
      assert.equal(r.status, 201);
      return { uid: r.data.user.uid as string, token: r.data.token as string };
    };

    const owner = await mkUser('srv_owner_1', 'srv.owner1@example.com');
    const restrictedAdmin = await mkUser('srv_radmin_2', 'srv.radmin2@example.com');
    const regularMember = await mkUser('srv_member_3', 'srv.member3@example.com');
    const nonMember = await mkUser('srv_outsider_4', 'srv.outsider4@example.com');

    // Also login as Platform Admin (thexenozdevz@gmail.com) to confirm Platform Admin CANNOT hijack user server!
    const platAdminSync = await apiJson(srv.baseUrl, '/api/auth/firebase-sync', {
      method: 'POST',
      body: {
        uid: 'fb_admin_3',
        firebaseUid: 'fb_admin_3',
        email: 'thexenozdevz@gmail.com',
        displayName: 'Xenoz Admin',
        emailVerified: true,
        idToken: makeTestFirebaseIdToken('fb_admin_3', 'thexenozdevz@gmail.com'),
      },
    });
    assert.equal(platAdminSync.status, 200);
    const platAdminToken = platAdminSync.data.token as string;

    // Owner creates server
    const srvRes = await apiJson(srv.baseUrl, '/api/communities', {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Fortress Alpha',
        slug: 'fortress-alpha',
        description: 'Strict RBAC test server',
        visibility: 'public',
        category: 'Gaming',
      },
    });
    assert.equal(srvRes.status, 201);
    const commId = srvRes.data.community.id as string;

    // Restricted Admin & Regular Member join server
    await apiJson(srv.baseUrl, `/api/communities/${commId}/join`, {
      method: 'POST',
      token: restrictedAdmin.token,
    });
    await apiJson(srv.baseUrl, `/api/communities/${commId}/join`, {
      method: 'POST',
      token: regularMember.token,
    });

    // Owner creates a custom "Channel Manager" role granting ONLY manage_channels
    const roleCreate = await apiJson(srv.baseUrl, `/api/communities/${commId}/roles`, {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Channel Manager',
        color: '#10B981',
        permissions: {
          view_channel: true,
          send_messages: true,
          manage_channels: true,
          edit_server_profile: false,
          manage_community: false,
          manage_roles: false,
          ban_members: false,
        },
      },
    });
    assert.equal(roleCreate.status, 201);
    const chMgrRoleId = roleCreate.data.role.id as string;

    // Assign Channel Manager role to restrictedAdmin
    const assignRes = await apiJson(
      srv.baseUrl,
      `/api/communities/${commId}/members/${restrictedAdmin.uid}/roles`,
      {
        method: 'POST',
        token: owner.token,
        body: { toggleRoleId: chMgrRoleId },
      }
    );
    assert.equal(assignRes.status, 200);

    // --- Account 4 (Non-Member), Account 3 (Regular Member), and Platform Admin on someone else's server ---
    for (const [label, tok] of [
      ['Non-Member', nonMember.token],
      ['Regular Member', regularMember.token],
      ['Unrelated Platform Admin', platAdminToken],
    ] as const) {
      const p1 = await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
        method: 'PATCH',
        token: tok,
        body: { name: 'Hacked Name' },
      });
      assert.equal(p1.status, 403, `${label} must be 403 on PATCH /api/communities/:id`);

      const p2 = await apiJson(srv.baseUrl, `/api/communities/${commId}/channels`, {
        method: 'POST',
        token: tok,
        body: { name: 'hacked-channel', type: 'text' },
      });
      assert.equal(p2.status, 403, `${label} must be 403 on POST /channels`);

      const p3 = await apiJson(srv.baseUrl, `/api/communities/${commId}/roles`, {
        method: 'POST',
        token: tok,
        body: { name: 'Hacked Role' },
      });
      assert.equal(p3.status, 403, `${label} must be 403 on POST /roles`);

      const p4 = await apiJson(srv.baseUrl, '/api/upload', {
        method: 'POST',
        token: tok,
        body: {
          fileName: 'hack.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
          purpose: 'server',
          communityId: commId,
          scope: 'server',
        },
      });
      assert.equal(p4.status, 403, `${label} must be 403 on server media upload`);

      const p5 = await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
        method: 'DELETE',
        token: tok,
      });
      assert.equal(p5.status, 403, `${label} must be 403 on DELETE server`);
    }

    // --- Account 2 (Restricted Admin with ONLY manage_channels) ---
    const allowedChannel = await apiJson(srv.baseUrl, `/api/communities/${commId}/channels`, {
      method: 'POST',
      token: restrictedAdmin.token,
      body: { name: 'announcements-2', type: 'text' },
    });
    assert.equal(allowedChannel.status, 201, 'Restricted admin CAN create channel when granted manage_channels');

    const deniedRename = await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
      method: 'PATCH',
      token: restrictedAdmin.token,
      body: { name: 'Unauthorized Rename' },
    });
    assert.equal(deniedRename.status, 403, 'Restricted admin CANNOT edit server profile without edit_server_profile');

    const deniedBan = await apiJson(srv.baseUrl, `/api/communities/${commId}/moderate`, {
      method: 'POST',
      token: restrictedAdmin.token,
      body: { targetUid: regularMember.uid, actionType: 'ban', reason: 'Unpermitted ban' },
    });
    assert.equal(deniedBan.status, 403, 'Restricted admin CANNOT ban without ban_members');

    const deniedPromoteAdmin = await apiJson(
      srv.baseUrl,
      `/api/communities/${commId}/members/${regularMember.uid}/roles`,
      {
        method: 'POST',
        token: restrictedAdmin.token,
        body: { baseRole: 'admin' },
      }
    );
    assert.equal(deniedPromoteAdmin.status, 403, 'Non-owner CANNOT grant admin baseRole');

    const deniedDeleteSrv = await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
      method: 'DELETE',
      token: restrictedAdmin.token,
    });
    assert.equal(deniedDeleteSrv.status, 403, 'Non-owner CANNOT delete server');

    // Grant manage_roles (without ban_members) to restrictedAdmin, then test privilege escalation block!
    await apiJson(srv.baseUrl, `/api/communities/${commId}/roles/${chMgrRoleId}`, {
      method: 'PATCH',
      token: owner.token,
      body: {
        permissions: {
          view_channel: true,
          send_messages: true,
          manage_channels: true,
          manage_roles: true,
          ban_members: false,
        },
      },
    });

    const escalationAttempt = await apiJson(srv.baseUrl, `/api/communities/${commId}/roles`, {
      method: 'POST',
      token: restrictedAdmin.token,
      body: {
        name: 'Escalated Role',
        permissions: { ban_members: true },
      },
    });
    assert.equal(escalationAttempt.status, 403, 'Role manager CANNOT grant ban_members they do not possess');

    // --- Account 1 (Owner): Transfer Ownership to Account 2, then Account 2 Deletes Server ---
    const transferRes = await apiJson(srv.baseUrl, `/api/communities/${commId}/transfer-ownership`, {
      method: 'POST',
      token: owner.token,
      body: { newOwnerUid: restrictedAdmin.uid },
    });
    assert.equal(transferRes.status, 200);
    assert.equal(transferRes.data.community.ownerId, restrictedAdmin.uid);

    // Former owner can no longer delete server!
    const formerOwnerDelete = await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
      method: 'DELETE',
      token: owner.token,
    });
    assert.equal(formerOwnerDelete.status, 403);

    // New owner CAN delete server!
    const newOwnerDelete = await apiJson(srv.baseUrl, `/api/communities/${commId}`, {
      method: 'DELETE',
      token: restrictedAdmin.token,
    });
    assert.equal(newOwnerDelete.status, 200);
  });
});
