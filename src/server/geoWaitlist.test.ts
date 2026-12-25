import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';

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

async function apiWithIp<T = any>(
  baseUrl: string,
  route: string,
  clientIp: string,
  options: { method?: string; body?: unknown; extraHeaders?: Record<string, string> } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'X-Forwarded-For': `${clientIp}, 34.102.136.180`,
    ...(options.extraHeaders || {}),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

test('Worldwide Geo Availability (All Countries Worldwide Except Israel) & Waitlist Enforcement Suite', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mastodon-geo-waitlist-'));
  let srv = await startTestServer(tempDir);

  t.after(async () => {
    await srv.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await t.test('1. Allows real public IPs worldwide across Americas, Europe, Asia, Middle East, and Oceania', async () => {
    const allowedSamples = [
      { ip: '39.32.104.22', expectedCode: 'PK' }, // Pakistan
      { ip: '8.8.8.8', expectedCode: 'US' }, // United States
      { ip: '24.114.28.10', expectedCode: 'CA' }, // Canada
      { ip: '5.160.12.34', expectedCode: 'IR' }, // Iran
      { ip: '81.2.69.142', expectedCode: 'GB' }, // United Kingdom
      { ip: '85.214.132.117', expectedCode: 'DE' }, // Germany
      { ip: '49.36.128.1', expectedCode: 'IN' }, // India
      { ip: '1.128.0.1', expectedCode: 'AU' }, // Australia
    ];

    for (const sample of allowedSamples) {
      const geoRes = await apiWithIp(srv.baseUrl, '/api/geo-access', sample.ip);
      assert.equal(geoRes.status, 200);
      assert.equal(geoRes.data.allowed, true, `Country ${sample.expectedCode} (${sample.ip}) must be allowed`);
      assert.equal(geoRes.data.countryCode, sample.expectedCode);

      // Verify full API access works for allowed countries worldwide
      const checkUname = await apiWithIp(
        srv.baseUrl,
        '/api/auth/check-username?username=valid_handle',
        sample.ip
      );
      assert.equal(checkUname.status, 200);
      assert.equal(checkUname.data.available, true);
    }
  });

  await t.test('2. Waitlists Israeli public IPs (IL), blocks auth/app APIs, and resists cf-ipcountry header spoofing', async () => {
    const blockedSamples = [
      { ip: '84.108.12.34', expectedCode: 'IL', expectedName: 'Israel' },
      { ip: '147.235.200.1', expectedCode: 'IL', expectedName: 'Israel' },
    ];

    for (const sample of blockedSamples) {
      const geoRes = await apiWithIp(srv.baseUrl, '/api/geo-access', sample.ip, {
        extraHeaders: { 'cf-ipcountry': 'US', 'x-appengine-country': 'GB' },
      });
      assert.equal(geoRes.status, 200);
      assert.equal(geoRes.data.allowed, false, `IP ${sample.ip} (${sample.expectedCode}) must be waitlisted`);
      assert.equal(geoRes.data.countryCode, sample.expectedCode);
      assert.equal(geoRes.data.countryName, sample.expectedName);

      // Attempting signup, login, or username check from Israel returns 403 REGIONAL_WAITLIST
      const blockedSignup = await apiWithIp(srv.baseUrl, '/api/auth/signup', sample.ip, {
        method: 'POST',
        body: {
          email: 'blocked@example.org',
          displayName: 'Blocked Visitor',
          username: 'blocked_visitor',
          password: 'StrongPassword!99',
          confirmPassword: 'StrongPassword!99',
          recaptchaVerified: true,
          agreeTerms: true,
        },
      });
      assert.equal(blockedSignup.status, 403);
      assert.equal(blockedSignup.data.code, 'REGIONAL_WAITLIST');
    }
  });

  await t.test('3. Allows waitlisted visitors from Israel to join the persistent waitlist with deduplicated queue positions', async () => {
    const ilIp1 = '84.108.12.34';
    const ilIp2 = '147.235.200.1';

    const join1 = await apiWithIp(srv.baseUrl, '/api/waitlist', ilIp1, {
      method: 'POST',
      body: { email: 'visitor1@example.org', name: 'Visitor One' },
    });
    assert.equal(join1.status, 201);
    assert.equal(join1.data.joined, true);
    assert.equal(join1.data.alreadyJoined, false);
    assert.equal(join1.data.entry.position, 1);
    assert.equal(join1.data.entry.countryCode, 'IL');

    // Duplicate submission returns existing position #1 without creating duplicates
    const join1Dup = await apiWithIp(srv.baseUrl, '/api/waitlist', ilIp1, {
      method: 'POST',
      body: { email: 'VISITOR1@example.org' },
    });
    assert.equal(join1Dup.status, 200);
    assert.equal(join1Dup.data.alreadyJoined, true);
    assert.equal(join1Dup.data.entry.position, 1);

    const join2 = await apiWithIp(srv.baseUrl, '/api/waitlist', ilIp2, {
      method: 'POST',
      body: { email: 'visitor2@example.org', name: 'Visitor Two' },
    });
    assert.equal(join2.status, 201);
    assert.equal(join2.data.entry.position, 2);
    assert.equal(join2.data.entry.countryCode, 'IL');

    // Restart server and verify waitlist positions persist!
    await srv.stop();
    srv = await startTestServer(tempDir);

    const recheck1 = await apiWithIp(srv.baseUrl, '/api/waitlist', ilIp1, {
      method: 'POST',
      body: { email: 'visitor1@example.org' },
    });
    assert.equal(recheck1.status, 200);
    assert.equal(recheck1.data.alreadyJoined, true);
    assert.equal(recheck1.data.entry.position, 1);
    assert.equal(recheck1.data.totalWaitlistCount, 2);
  });
});
