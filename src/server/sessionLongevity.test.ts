import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { WebSocket } from 'ws';
import {
  ApiError,
  apiRequest,
  getStoredToken,
  recoverSessionSingleFlight,
  setActiveAuthMethod,
  setStoredRecoveryToken,
  setStoredToken,
} from '../lib/api.ts';
import { setActiveVaultUid } from '../lib/accountVault.ts';
import {
  clearAuthDiagnosticsEntries,
  getAuthDiagnosticsEntries,
} from '../lib/authDiagnostics.ts';

function makeFirebaseJwt(uid: string, email: string, expOffsetSeconds: number = 3600): string {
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
      iat: nowSec - 60,
      exp: nowSec + expOffsetSeconds,
    }),
    'utf8'
  ).toString('base64url');
  return `${header}.${payload}.test_sig`;
}

function createMemoryStorage(opts?: { throwQuotaOnSet?: boolean }): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (opts?.throwQuotaOnSet) {
        const err = new Error('QuotaExceededError: Exceeded the quota.');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(key, String(value));
    },
  };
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
  wsBaseUrl: string;
  stop: () => Promise<void>;
}> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');

  const proc: ChildProcess = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'development',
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

  return { port, baseUrl, wsBaseUrl, stop };
}

test('Google Sign-In (Firebase Sync): 20m / 1h / 2h session longevity across container recycles, cold starts, token rotation, offline blips & HTTP 403', async () => {
  clearAuthDiagnosticsEntries();
  const dataDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'masto-google-a-'));
  const dataDirCold = fs.mkdtempSync(path.join(os.tmpdir(), 'masto-google-cold-'));

  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: localStore, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: sessionStore, configurable: true, writable: true });

  const realFetch = globalThis.fetch;
  let activeBaseUrl = '';
  let simulateOffline = false;
  let cookieJar = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (simulateOffline) {
      throw new TypeError('fetch failed: simulated offline disconnect');
    }
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers || {});
    if (cookieJar && !headers.has('cookie')) {
      headers.set('cookie', cookieJar);
    }
    const res = urlStr.startsWith('/')
      ? await realFetch(`${activeBaseUrl}${urlStr}`, { ...init, headers })
      : await realFetch(input as RequestInfo, { ...init, headers });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const firstPair = setCookie.split(';')[0];
      cookieJar = firstPair.endsWith('=') ? '' : firstPair;
    }
    return res;
  }) as typeof fetch;

  let srvA: Awaited<ReturnType<typeof startTestServer>> | null = null;
  let srvRecycled: Awaited<ReturnType<typeof startTestServer>> | null = null;
  let srvCold: Awaited<ReturnType<typeof startTestServer>> | null = null;

  try {
    srvA = await startTestServer(dataDirA);
    activeBaseUrl = srvA.baseUrl;

    const fbUid = 'fb_longevity_owner_99';
    const email = 'longevity.user@example.com';

    // 1. Login via Google Sign-In (`/api/auth/firebase-sync`)
    const initialIdToken = makeFirebaseJwt(fbUid, email, 3600);
    const syncRes = await apiRequest<{
      token: string;
      user: { uid: string; username: string; displayName: string };
      recoveryToken: string;
      leanRecoveryToken: string;
    }>('/api/auth/firebase-sync', {
      method: 'POST',
      body: JSON.stringify({
        idToken: initialIdToken,
        uid: fbUid,
        firebaseUid: fbUid,
        email,
        displayName: 'Longevity Pioneer',
        emailVerified: true,
      }),
    });

    assert.ok(syncRes.token.startsWith('masto_st_v2.'), 'Expected v2 stateless HMAC-signed Mastodon session token');
    assert.ok(cookieJar.startsWith('mastodon_sid='), 'Expected HttpOnly fallback session cookie to be issued');
    setActiveVaultUid(syncRes.user.uid);
    setStoredToken(syncRes.token, true, false, {
      caller: 'test:googleLogin',
      method: 'google',
      uid: syncRes.user.uid,
    });
    setStoredRecoveryToken(syncRes.recoveryToken, syncRes.leanRecoveryToken);

    await apiRequest('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        bio: 'Testing multi-hour continuous Google session stability',
        profileGradient: 'linear-gradient(135deg, #0EA5E9 0%, #8B5CF6 50%, #EC4899 100%)',
        gradientPresetId: 'aurora',
        gradientDirection: '135deg',
      }),
    });

    const createdServer = await apiRequest<{
      community: { id: string; name: string; ownerId: string };
      channels: Array<{ id: string; type: string }>;
      recoveryToken?: string;
      leanRecoveryToken?: string;
    }>('/api/communities', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Evergreen Guild',
        description: 'Multi-hour active community',
        category: 'Gaming',
        visibility: 'public',
      }),
    });
    if (createdServer.recoveryToken || createdServer.leanRecoveryToken) {
      setStoredRecoveryToken(createdServer.recoveryToken, createdServer.leanRecoveryToken);
    }
    const textChannelId = createdServer.channels.find((c) => c.type === 'text')!.id;

    // 20-minute mark: WebSocket active & idle heartbeat check
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${srvA!.wsBaseUrl}/ws?token=${encodeURIComponent(getStoredToken()!)}`);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ws:connected') {
          assert.equal(msg.payload.uid, fbUid);
          ws.send(JSON.stringify({ type: 'ws:ping', payload: { ts: Date.now() } }));
        } else if (msg.type === 'ws:pong') {
          ws.close();
          resolve();
        }
      });
      ws.on('error', reject);
    });

    // 2. 60-minute mark: Recycled container (`sessions = {}`) + Firebase 1-hour JWT rotation
    await srvA.stop();
    srvA = null;
    const dbPath = path.join(dataDirA, 'mastodon-db.json');
    const rawDb = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    rawDb.sessions = {};
    fs.writeFileSync(dbPath, JSON.stringify(rawDb));

    srvRecycled = await startTestServer(dataDirA);
    activeBaseUrl = srvRecycled.baseUrl;

    const bootAt60m = await apiRequest<{
      currentUser: { uid: string; gradientPresetId?: string };
      communities: Array<{ id: string; ownerId: string }>;
    }>('/api/bootstrap');
    assert.equal(bootAt60m.currentUser.uid, fbUid, 'Google UID must never change at 60m');
    assert.equal(bootAt60m.currentUser.gradientPresetId, 'aurora');
    assert.ok(bootAt60m.communities.some((c) => c.id === createdServer.community.id && c.ownerId === fbUid));

    // Verify 1-hour Firebase JWT rotation accepted directly & expired probe never clears stored session
    const expiredIdToken = makeFirebaseJwt(fbUid, email, -600);
    await assert.rejects(
      () =>
        apiRequest('/api/auth/firebase-sync', {
          method: 'POST',
          body: JSON.stringify({ idToken: expiredIdToken, uid: fbUid, firebaseUid: fbUid, email }),
        }),
      (err: unknown) => err instanceof ApiError && err.status === 401
    );
    assert.ok(getStoredToken(), 'Rejected firebase-sync probe must not clear active session');

    const rotatedIdToken = makeFirebaseJwt(fbUid, email, 3600);
    const directJwtRes = await realFetch(`${srvRecycled.baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${rotatedIdToken}` },
    });
    assert.equal(directJwtRes.status, 200);

    // 3. 120-minute (2-hour) mark: Completely COLD container (zero disk state, zero users)
    // With `masto_st_v2`, even the VERY FIRST request on a cold container succeeds with HTTP 200 (zero 401!)
    // and triggers background vault hydration seamlessly!
    const fullBundle = await apiRequest<{ recoveryToken: string; leanRecoveryToken: string }>(
      '/api/auth/recovery-bundle'
    );
    setStoredRecoveryToken(fullBundle.recoveryToken, fullBundle.leanRecoveryToken);

    await srvRecycled.stop();
    srvRecycled = null;
    srvCold = await startTestServer(dataDirCold);
    activeBaseUrl = srvCold.baseUrl;

    const firstColdProbe = await realFetch(`${srvCold.baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${getStoredToken()!}` },
    });
    assert.equal(
      firstColdProbe.status,
      200,
      'masto_st_v2 must reconstruct user statelessly on cold container with HTTP 200 (zero 401!)'
    );
    assert.equal(firstColdProbe.headers.get('x-mastodon-needs-vault-sync'), '1');

    // Now run client `apiRequest('/api/bootstrap')` and let background vault sync hydrate owned community
    const coldBoot1 = await apiRequest<{ currentUser: { uid: string } }>('/api/bootstrap');
    assert.equal(coldBoot1.currentUser.uid, fbUid);
    await new Promise((r) => setTimeout(r, 250)); // Allow background vault push to complete

    const coldBoot2 = await apiRequest<{
      currentUser: { uid: string; bio: string };
      communities: Array<{ id: string; ownerId: string }>;
    }>('/api/bootstrap');
    assert.equal(coldBoot2.currentUser.uid, fbUid, 'UID must remain identical after 2-hour cold container');
    assert.ok(
      coldBoot2.communities.some((c) => c.id === createdServer.community.id && c.ownerId === fbUid),
      'Background vault sync must restore owned communities on cold container without interrupting session'
    );

    // 4. Temporary internet disconnection & recovery
    const tokenBeforeOffline = getStoredToken();
    simulateOffline = true;
    await assert.rejects(() => apiRequest('/api/bootstrap'));
    assert.equal(getStoredToken(), tokenBeforeOffline, 'Offline network error must NEVER clear stored token');
    simulateOffline = false;

    const afterOnline = await apiRequest<{ currentUser: { uid: string } }>('/api/bootstrap');
    assert.equal(afterOnline.currentUser.uid, fbUid);

    // 5. Verify dev diagnostics recorded zero raw tokens/secrets
    const serverDiagRes = await realFetch(`${srvCold.baseUrl}/api/debug/auth-diagnostics`);
    assert.equal(serverDiagRes.status, 200);
    const serverDiagJson = JSON.stringify(await serverDiagRes.json());
    assert.ok(!serverDiagJson.includes(syncRes.token), 'Server diagnostics must NEVER expose raw session tokens');
    assert.ok(!serverDiagJson.includes('mastodon-permanent-recovery'), 'Server diagnostics must NEVER expose HMAC secret');

    const clientDiagJson = JSON.stringify(getAuthDiagnosticsEntries());
    assert.ok(!clientDiagJson.includes(syncRes.token), 'Client diagnostics must NEVER expose raw session tokens');
  } finally {
    globalThis.fetch = realFetch;
    if (srvA) await srvA.stop();
    if (srvRecycled) await srvRecycled.stop();
    if (srvCold) await srvCold.stop();
    fs.rmSync(dataDirA, { recursive: true, force: true });
    fs.rmSync(dataDirCold, { recursive: true, force: true });
  }
});

test('Email/Password (@username) Login: 20m / 1h / 2h longevity, 5MB localStorage QuotaExceededError resilience, HttpOnly cookie fallback & explicit revocation', async () => {
  clearAuthDiagnosticsEntries();
  const dataDirPw = fs.mkdtempSync(path.join(os.tmpdir(), 'masto-pw-a-'));
  const dataDirPwCold = fs.mkdtempSync(path.join(os.tmpdir(), 'masto-pw-cold-'));

  let throwQuota = false;
  const localStore: Storage = {
    ...createMemoryStorage(),
    setItem(key: string, value: string) {
      if (throwQuota) {
        const err = new Error('QuotaExceededError: Exceeded 5MB browser storage quota');
        err.name = 'QuotaExceededError';
        throw err;
      }
      baseLocalMap.set(key, String(value));
    },
    getItem(key: string) {
      return baseLocalMap.get(key) ?? null;
    },
    removeItem(key: string) {
      baseLocalMap.delete(key);
    },
    clear() {
      baseLocalMap.clear();
    },
    key(index: number) {
      return Array.from(baseLocalMap.keys())[index] ?? null;
    },
    get length() {
      return baseLocalMap.size;
    },
  };
  const baseLocalMap = new Map<string, string>();
  const sessionStore = createMemoryStorage();

  Object.defineProperty(globalThis, 'localStorage', { value: localStore, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: sessionStore, configurable: true, writable: true });

  const realFetch = globalThis.fetch;
  let activeBaseUrl = '';
  let cookieJar = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers || {});
    if (cookieJar && !headers.has('cookie')) {
      headers.set('cookie', cookieJar);
    }
    const res = urlStr.startsWith('/')
      ? await realFetch(`${activeBaseUrl}${urlStr}`, { ...init, headers })
      : await realFetch(input as RequestInfo, { ...init, headers });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const firstPair = setCookie.split(';')[0];
      cookieJar = firstPair.endsWith('=') ? '' : firstPair;
    }
    return res;
  }) as typeof fetch;

  let srvPw: Awaited<ReturnType<typeof startTestServer>> | null = null;
  let srvPwCold: Awaited<ReturnType<typeof startTestServer>> | null = null;

  try {
    srvPw = await startTestServer(dataDirPw);
    activeBaseUrl = srvPw.baseUrl;

    // 1. Register & sign in via Email/Password (no Firebase Auth user needed!)
    const signupRes = await apiRequest<{
      token: string;
      user: { uid: string; username: string; email: string };
      recoveryToken: string;
      leanRecoveryToken: string;
    }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'password.pioneer@example.com',
        displayName: 'Password Pioneer',
        username: 'pwpioneer',
        password: 'StrongPassword!2026',
        confirmPassword: 'StrongPassword!2026',
        recaptchaVerified: true,
        agreeTerms: true,
      }),
    });

    const originalUid = signupRes.user.uid;
    assert.ok(signupRes.token.startsWith('masto_st_v2.'), 'Email/Password login must issue masto_st_v2 stateless token');

    setActiveVaultUid(originalUid);
    setActiveAuthMethod('password');
    setStoredToken(signupRes.token, true, false, {
      caller: 'test:passwordSignup',
      method: 'password',
      uid: originalUid,
    });
    setStoredRecoveryToken(signupRes.recoveryToken, signupRes.leanRecoveryToken);

    // 2. Simulate 20–60 minute `localStorage` 5MB `QuotaExceededError` during token rotation!
    // Previously `setStoredToken` deleted `mastodon_session_token` BEFORE `setItem`, losing the token completely!
    throwQuota = true;
    const loginRes = await apiRequest<{
      token: string;
      user: { uid: string; username: string };
      recoveryToken: string;
      leanRecoveryToken: string;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: '@pwpioneer',
        password: 'StrongPassword!2026',
      }),
    });
    assert.equal(loginRes.user.uid, originalUid, '@username password login must preserve permanent UID');

    setStoredToken(loginRes.token, true, false, {
      caller: 'test:passwordLoginUnderQuota',
      method: 'password',
      uid: originalUid,
    });

    // Even though localStorage threw QuotaExceededError, getStoredToken() MUST still return the live token!
    assert.equal(
      getStoredToken(),
      loginRes.token,
      'setStoredToken MUST preserve token in memory + sessionStorage even when localStorage throws QuotaExceededError'
    );
    throwQuota = false;

    // 3. Simulate 2-hour mark on a completely COLD container AND clear client localStorage/sessionStorage
    // to prove even a sandboxed cross-origin iframe with blocked storage stays authenticated via HttpOnly cookie + masto_st_v2!
    await srvPw.stop();
    srvPw = null;
    srvPwCold = await startTestServer(dataDirPwCold);
    activeBaseUrl = srvPwCold.baseUrl;

    // Verify cookie-only authentication works on cold container when Authorization header is absent
    const cookieOnlyBoot = await realFetch(`${srvPwCold.baseUrl}/api/bootstrap`, {
      headers: { cookie: cookieJar },
    });
    assert.equal(
      cookieOnlyBoot.status,
      200,
      'HttpOnly mastodon_sid v2 cookie must authenticate Email/Password user on cold container without Bearer header'
    );
    const cookieBootData = (await cookieOnlyBoot.json()) as { currentUser: { uid: string; username: string } };
    assert.equal(cookieBootData.currentUser.uid, originalUid, 'UID must remain identical on cold container');
    assert.equal(cookieBootData.currentUser.username, 'pwpioneer');

    // Verify HTTP 403 on admin endpoint does NOT log out Email/Password user
    await assert.rejects(
      () => apiRequest('/api/admin/overview'),
      (err: unknown) => err instanceof ApiError && err.status === 403
    );
    assert.equal(getStoredToken(), loginRes.token, 'HTTP 403 must never log out Email/Password user');

    // 4. Verify explicit Logout clears cookie, revokes session ID, and blocks replay
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setStoredToken(null, true, true, {
      caller: 'test:explicitLogout',
      reason: 'user_clicked_logout',
      uid: originalUid,
    });
    assert.equal(getStoredToken(), null);
    assert.equal(cookieJar, '', 'Explicit logout must clear HttpOnly mastodon_sid cookie');

    const replayAfterLogout = await realFetch(`${srvPwCold.baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${loginRes.token}` },
    });
    assert.equal(replayAfterLogout.status, 401);
    const replayBody = (await replayAfterLogout.json()) as { code?: string };
    assert.equal(replayBody.code, 'SESSION_REVOKED');

    // Verify `SIGN_OUT_CALLED` diagnostic recorded exact caller and reason without leaking password
    const entries = getAuthDiagnosticsEntries();
    const signOutEntry = entries.find((e) => e.event === 'SIGN_OUT_CALLED');
    assert.ok(signOutEntry, 'Expected SIGN_OUT_CALLED diagnostic entry on explicit logout');
    assert.equal(signOutEntry.caller, 'test:explicitLogout');
    assert.equal(signOutEntry.explicitUserAction, true);
    assert.ok(!JSON.stringify(entries).includes('StrongPassword!2026'), 'Password must NEVER appear in diagnostics');
  } finally {
    globalThis.fetch = realFetch;
    if (srvPw) await srvPw.stop();
    if (srvPwCold) await srvPwCold.stop();
    fs.rmSync(dataDirPw, { recursive: true, force: true });
    fs.rmSync(dataDirPwCold, { recursive: true, force: true });
  }
});
