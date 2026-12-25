import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOtpAuthUri,
  consumeBackupCode,
  formatTotpSecretForDisplay,
  generateBackupCodes,
  generateTotpCode,
  generateTotpSecret,
  shouldShowTwoFactorReminder,
  THREE_DAYS_MS,
  verifyTotpCode,
} from './totp.ts';
import { buildAppUrl, getSafeNextPath, parseRoute } from '../lib/router.ts';

test('RFC-6238 TOTP generates and verifies 6-digit codes with ±1 window tolerance', () => {
  const secret = generateTotpSecret(20);
  const formatted = formatTotpSecretForDisplay(secret);
  assert.ok(formatted.includes(' '));

  const now = 1_750_000_000_000;
  const code = generateTotpCode(secret, now);
  assert.match(code, /^\d{6}$/);

  const exact = verifyTotpCode(secret, code, { timestampMs: now });
  assert.equal(exact.valid, true);
  assert.equal(typeof exact.matchedStep, 'number');

  // Replay prevention rejects same step
  const replay = verifyTotpCode(secret, code, {
    timestampMs: now,
    lastUsedStep: exact.matchedStep,
  });
  assert.equal(replay.valid, false);

  // Adjacent 30-second window passes
  const skew = verifyTotpCode(secret, code, { timestampMs: now + 29_000 });
  assert.equal(skew.valid, true);

  // Far-off code fails
  const wrong = verifyTotpCode(secret, '000000', { timestampMs: now });
  assert.equal(wrong.valid, code === '000000');
});

test('otpauth URI encodes issuer, account label, secret, digits, and period', () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  const uri = buildOtpAuthUri({ secret, accountName: 'user@happer.ai.studio', issuer: 'Happer' });
  assert.ok(uri.startsWith('otpauth://totp/'));
  assert.ok(uri.includes('issuer=Happer'));
  assert.ok(uri.includes(`secret=${secret}`));
  assert.ok(uri.includes('digits=6'));
  assert.ok(uri.includes('period=30'));
});

test('backup codes are hashed and single-use', () => {
  const { plainCodes, hashedCodes } = generateBackupCodes(6);
  assert.equal(plainCodes.length, 6);
  assert.equal(hashedCodes.length, 6);
  assert.notEqual(plainCodes[0], hashedCodes[0]);

  const firstUse = consumeBackupCode(hashedCodes, plainCodes[0]);
  assert.equal(firstUse.valid, true);
  assert.equal(firstUse.remainingHashes.length, 5);

  const reuse = consumeBackupCode(firstUse.remainingHashes, plainCodes[0]);
  assert.equal(reuse.valid, false);
  assert.equal(reuse.remainingHashes.length, 5);
});

test('2FA reminder obeys 3-day snooze and stops once enabled', () => {
  const base = Date.parse('2026-12-01T00:00:00.000Z');
  assert.equal(shouldShowTwoFactorReminder({ twoFactorEnabled: true, dismissedAt: null, nowMs: base }), false);
  assert.equal(shouldShowTwoFactorReminder({ twoFactorEnabled: false, dismissedAt: null, nowMs: base }), true);
  assert.equal(
    shouldShowTwoFactorReminder({
      twoFactorEnabled: false,
      dismissedAt: new Date(base).toISOString(),
      nowMs: base + THREE_DAYS_MS - 1000,
    }),
    false
  );
  assert.equal(
    shouldShowTwoFactorReminder({
      twoFactorEnabled: false,
      dismissedAt: new Date(base).toISOString(),
      nowMs: base + THREE_DAYS_MS + 1000,
    }),
    true
  );
});

test('URL router matches public, app, server, user, comms, admin, redirect, and error routes', () => {
  assert.equal(parseRoute('/').publicPage, 'landing');
  assert.equal(parseRoute('/login').publicPage, 'login');
  assert.equal(parseRoute('/signup').publicPage, 'signup');
  assert.equal(parseRoute('/register').redirectTo, '/signup');
  assert.equal(parseRoute('/logout').kind, 'logout');
  assert.equal(parseRoute('/invite/abc123').params.code, 'abc123');
  assert.equal(parseRoute('/app').appSection, 'home');
  assert.equal(parseRoute('/app/happing').appSection, 'happing');
  assert.equal(parseRoute('/channels/srv1/ch1').params.channelId, 'ch1');
  assert.equal(parseRoute('/channels/srv1/ch1/threads/t1').params.threadId, 't1');
  assert.equal(parseRoute('/servers/srv1/roles').appSection, 'server-roles');
  assert.equal(parseRoute('/users/@me/settings/security').params.settingsTab, 'security');
  assert.equal(parseRoute('/dm/u_123').params.userId, 'u_123');
  assert.equal(parseRoute('/admin/users').params.adminTab, 'users');
  assert.equal(parseRoute('/unknown/route/xyz').publicPage, 'not-found');
  assert.equal(parseRoute('/500').publicPage, 'server-error');
  assert.equal(getSafeNextPath('?next=%2Fapp%2Fhapping'), '/app/happing');
  assert.equal(getSafeNextPath('?next=https%3A%2F%2Fevil.example'), '/app');
});

test('buildAppUrl generates canonical slugs for every app view, tab, and entity', () => {
  assert.equal(buildAppUrl({ nav: 'home' }), '/app');
  assert.equal(buildAppUrl({ nav: 'friends' }), '/app/friends');
  assert.equal(buildAppUrl({ nav: 'discover' }), '/app/discover');
  assert.equal(buildAppUrl({ nav: 'notifications' }), '/app/notifications');
  assert.equal(buildAppUrl({ nav: 'events' }), '/app/activity');
  assert.equal(buildAppUrl({ nav: 'saved' }), '/users/@me/messages');
  assert.equal(buildAppUrl({ nav: 'happing' }), '/app/happing');
  assert.equal(buildAppUrl({ nav: 'profile' }), '/users/@me/profile');
  assert.equal(buildAppUrl({ nav: 'dms' }), '/app/messages');
  assert.equal(buildAppUrl({ nav: 'dms', conversationId: 'conv1', conversationType: 'dm', otherUserId: 'u42' }), '/dm/u42');
  assert.equal(buildAppUrl({ nav: 'dms', conversationId: 'conv1', conversationType: 'dm' }), '/dm/conv1');
  assert.equal(buildAppUrl({ nav: 'dms', conversationId: 'grp9', conversationType: 'group' }), '/group/grp9');
  assert.equal(buildAppUrl({ nav: 'communities' }), '/app/servers');
  assert.equal(buildAppUrl({ nav: 'communities', communityId: 'srv1' }), '/servers/srv1');
  assert.equal(buildAppUrl({ nav: 'communities', communityId: 'srv1', communityManagerOpen: true }), '/servers/srv1/settings');
  assert.equal(buildAppUrl({ nav: 'communities', communityId: 'srv1', channelId: 'ch2' }), '/channels/srv1/ch2');
  assert.equal(buildAppUrl({ nav: 'settings' }), '/users/@me/settings/account');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'account' }), '/users/@me/settings/account');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'security' }), '/users/@me/settings/security');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'privacy' }), '/users/@me/settings/privacy');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'appearance' }), '/users/@me/settings/appearance');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'notifications' }), '/users/@me/settings/notifications');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'infrastructure' }), '/users/@me/settings/connections');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'connections' }), '/users/@me/settings/connections');
  assert.equal(buildAppUrl({ nav: 'settings', settingsTab: 'billing' }), '/users/@me/settings/billing');
  assert.equal(buildAppUrl({ nav: 'admin' }), '/admin/dashboard');
  assert.equal(buildAppUrl({ nav: 'admin', adminTab: 'users' }), '/admin/users');
  assert.equal(buildAppUrl({ nav: 'home', viewingVoiceStage: true, voiceRoomId: 'room1', voiceIsStage: false }), '/calls/room1');
  assert.equal(buildAppUrl({ nav: 'home', viewingVoiceStage: true, voiceRoomId: 'stage1', voiceIsStage: true }), '/stage/stage1');
  assert.equal(buildAppUrl({ nav: 'home', inspectedUserId: 'u99' }), '/users/u99');
});

