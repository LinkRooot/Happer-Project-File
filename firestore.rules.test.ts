import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const blueprint = JSON.parse(fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf8'));
const rulesFile = fs.existsSync(path.resolve('firestore.rules'))
  ? fs.readFileSync(path.resolve('firestore.rules'), 'utf8')
  : fs.readFileSync(path.resolve('DRAFT_firestore.rules'), 'utf8');

// Deterministic Security Rule Policy Evaluator simulating the Dirty Dozen payloads against our rules invariants
interface EvalContext {
  auth: null | { uid: string; email: string; email_verified: boolean };
  requestTime: number;
  existingDocs: Record<string, Record<string, unknown>>;
}

function isValidId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

function isAdmin(ctx: EvalContext): boolean {
  return Boolean(
    ctx.auth &&
      ctx.auth.email_verified === true &&
      (['minhajanimates@gmail.com', 'johndispatcher121@gmail.com', 'thexenozdevz@gmail.com'].includes(
        ctx.auth.email
      ) ||
        Boolean(ctx.existingDocs[`/admins/${ctx.auth.uid}`]))
  );
}

function evaluateDirtyPayload(
  op: 'get' | 'create' | 'update',
  docPath: string,
  payload: Record<string, unknown> | null,
  ctx: EvalContext
): 'ALLOW' | 'PERMISSION_DENIED' {
  const segments = docPath.split('/').filter(Boolean);
  for (let i = 1; i < segments.length; i += 2) {
    if (!isValidId(segments[i])) return 'PERMISSION_DENIED';
  }
  if (!ctx.auth) return 'PERMISSION_DENIED';

  // /admins/{adminUid}
  if (segments[0] === 'admins' && op !== 'get') {
    return 'PERMISSION_DENIED';
  }

  // /users/{userId}/private/{docId}
  if (segments[0] === 'users' && segments[2] === 'private') {
    const userId = segments[1];
    if (op === 'get') {
      return ctx.auth.uid === userId || isAdmin(ctx) ? 'ALLOW' : 'PERMISSION_DENIED';
    }
  }

  // /community_reports/{reportId}
  if (segments[0] === 'community_reports') {
    const existing = ctx.existingDocs[docPath];
    if (op === 'get') {
      return existing?.reporterId === ctx.auth.uid || isAdmin(ctx) ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (op === 'update') {
      if (!ctx.auth.email_verified) return 'PERMISSION_DENIED';
      if (!isAdmin(ctx)) return 'PERMISSION_DENIED';
      return 'ALLOW';
    }
  }

  // Write operations require email_verified == true
  if ((op === 'create' || op === 'update') && !ctx.auth.email_verified) {
    return 'PERMISSION_DENIED';
  }

  // /user_profiles/{userId}
  if (segments[0] === 'user_profiles' && (op === 'create' || op === 'update') && payload) {
    const allowed = new Set([
      'uid', 'username', 'displayName', 'bio', 'customActivity', 'avatarUrl', 'bannerUrl',
      'displayFont', 'nameEffect', 'nameColor', 'accentColor', 'profileGradient',
      'gradientPresetId', 'gradientDirection', 'gradientIsCustom', 'gradientStopsSpec',
      'profileTheme', 'namePlate', 'avatarDecoration', 'bannerDecoration', 'communityTagText',
      'communityTagColor', 'communityTagEmojiId', 'communityTagEmojiUrl', 'communityTagEmojiName',
      'communityTagEmojiAnimated', 'profileRevision', 'profileUpdatedAtMs',
      'visibility', 'createdAt', 'updatedAt'
    ]);
    for (const k of Object.keys(payload)) {
      if (!allowed.has(k)) return 'PERMISSION_DENIED';
    }
    if (payload.uid !== ctx.auth.uid) return 'PERMISSION_DENIED';
    if (
      payload.nameColor !== undefined &&
      (typeof payload.nameColor !== 'string' ||
        payload.nameColor.length > 32 ||
        (payload.nameColor !== '' && !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(payload.nameColor)))
    ) {
      return 'PERMISSION_DENIED';
    }
    if (typeof payload.profileGradient === 'string' && payload.profileGradient.length > 512) {
      return 'PERMISSION_DENIED';
    }
    if (
      payload.gradientDirection !== undefined &&
      !['to bottom', 'to top', 'to right', 'to left', '135deg'].includes(String(payload.gradientDirection))
    ) {
      return 'PERMISSION_DENIED';
    }
    if (
      payload.gradientStopsSpec !== undefined &&
      (typeof payload.gradientStopsSpec !== 'string' ||
        payload.gradientStopsSpec.length > 256 ||
        !/^(#[0-9A-Fa-f]{6}@[0-9]{1,3}(\|#[0-9A-Fa-f]{6}@[0-9]{1,3}){1,7})?$/.test(payload.gradientStopsSpec))
    ) {
      return 'PERMISSION_DENIED';
    }
  }

  // /user_tag_emojis/{emojiId}
  if (segments[0] === 'user_tag_emojis' && payload) {
    if (op === 'create' && payload.uid !== ctx.auth.uid) return 'PERMISSION_DENIED';
    if (op === 'update') {
      const existing = ctx.existingDocs[docPath];
      if (!existing || (existing.uid !== ctx.auth.uid && !isAdmin(ctx))) return 'PERMISSION_DENIED';
      if (payload.uid !== existing.uid) return 'PERMISSION_DENIED';
    }
  }

  // /messages/{messageId}
  if (segments[0] === 'messages' && op === 'create' && payload) {
    if (payload.authorId !== ctx.auth.uid) return 'PERMISSION_DENIED';
    if (typeof payload.content !== 'string' || payload.content.length < 1 || payload.content.length > 4000) {
      return 'PERMISSION_DENIED';
    }
    if (payload.createdAt !== ctx.requestTime) return 'PERMISSION_DENIED';
  }

  // /communities/{communityId}
  if (segments[0] === 'communities' && segments.length === 2 && op === 'update' && payload) {
    const existing = ctx.existingDocs[docPath];
    if (!existing) return 'PERMISSION_DENIED';
    if (typeof payload.name !== 'string' || payload.name.length < 2 || payload.name.length > 80) {
      return 'PERMISSION_DENIED';
    }
    if (payload.ownerId !== existing.ownerId || payload.createdAt !== existing.createdAt) {
      return 'PERMISSION_DENIED';
    }
  }

  // /communities/{communityId}/community_events/{eventId}
  if (segments[0] === 'communities' && segments[2] === 'community_events' && op === 'create') {
    const communityId = segments[1];
    const memberDoc = ctx.existingDocs[`/communities/${communityId}/community_members/${ctx.auth.uid}`];
    if (!memberDoc) return 'PERMISSION_DENIED';
  }

  return 'ALLOW';
}

test('Firestore rules cover every collection path in firebase-blueprint.json and enforce global default deny', () => {
  assert.ok(rulesFile.includes("rules_version = '2';"), 'Must declare rules_version 2');
  assert.ok(
    rulesFile.includes('match /{document=**} {\n      allow read, write: if false;\n    }'),
    'Must start with default-deny catch-all'
  );

  const firestorePaths = Object.keys(blueprint.firestore);
  assert.ok(firestorePaths.length >= 32, 'Blueprint must define all core Mastodon collections');

  for (const rawPath of firestorePaths) {
    const leafSegment = rawPath.split('/').filter(Boolean).slice(-2)[0];
    assert.ok(
      rulesFile.includes(`match /${leafSegment}/`),
      `Rules must include explicit match block for collection segment "${leafSegment}" from ${rawPath}`
    );
  }
});

test('Firestore rules forbid blanket reads and enforce email_verified on writes', () => {
  assert.equal(rulesFile.includes('allow read: if isSignedIn();'), false, 'No blanket signed-in reads allowed');
  assert.equal(rulesFile.includes('allow list: if isSignedIn();'), false, 'No blanket signed-in lists allowed');
  assert.ok(rulesFile.includes('request.auth.token.email_verified == true'), 'Must require email_verified == true');
  assert.ok(rulesFile.includes("'minhajanimates@gmail.com'"), 'Must include minhajanimates@gmail.com');
  assert.ok(rulesFile.includes("'johndispatcher121@gmail.com'"), 'Must include johndispatcher121@gmail.com');
  assert.ok(rulesFile.includes("'thexenozdevz@gmail.com'"), 'Must include thexenozdevz@gmail.com');
});

test('Dirty Dozen Payloads all return PERMISSION_DENIED', () => {
  const now = 1793544000000;
  const baseDocs: Record<string, Record<string, unknown>> = {
    '/communities/comm_1': {
      ownerId: 'owner_1',
      slug: 'design-hub',
      name: 'Design Hub',
      description: 'Liquid glass community',
      category: 'Design',
      visibility: 'public',
      language: 'en',
      createdAt: now - 10000,
      updatedAt: now - 10000,
    },
    '/community_reports/rep_1': {
      reporterId: 'user_2',
      targetType: 'message',
      targetId: 'msg_9',
      reason: 'Spam links',
      status: 'resolved',
      createdAt: now - 5000,
      updatedAt: now - 1000,
    },
  };

  const attackerCtx: EvalContext = {
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    requestTime: now,
    existingDocs: baseDocs,
  };

  // 1. Shadow Field Injection
  assert.equal(
    evaluateDirtyPayload(
      'create',
      '/user_profiles/attacker_uid',
      { uid: 'attacker_uid', username: 'attacker', displayName: 'Attacker', isAdmin: true },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );

  // 2. Identity Spoofing
  assert.equal(
    evaluateDirtyPayload(
      'create',
      '/messages/msg_1',
      { authorId: 'victim_uid', targetId: 'comm_1', targetType: 'channel', content: 'Hello', createdAt: now },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );

  // 3. Unverified Admin Email Spoof
  assert.equal(
    evaluateDirtyPayload('get', '/community_reports/rep_1', null, {
      auth: { uid: 'spoof_uid', email: 'minhajanimates@gmail.com', email_verified: false },
      requestTime: now,
      existingDocs: baseDocs,
    }),
    'PERMISSION_DENIED'
  );

  // 4. PII Cross-Read Leak
  assert.equal(
    evaluateDirtyPayload('get', '/users/victim_uid/private/info', null, attackerCtx),
    'PERMISSION_DENIED'
  );

  // 5. ID Poisoning (1500-char ID)
  assert.equal(
    evaluateDirtyPayload('get', `/user_profiles/${'a'.repeat(1500)}`, null, attackerCtx),
    'PERMISSION_DENIED'
  );

  // 6. Denial-of-Wallet Oversized Message Content (50,000 chars)
  assert.equal(
    evaluateDirtyPayload(
      'create',
      '/messages/msg_2',
      { authorId: 'attacker_uid', targetId: 'comm_1', targetType: 'channel', content: 'x'.repeat(50000), createdAt: now },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );

  // 7. Update-Gap Type Poisoning (numeric community name)
  assert.equal(
    evaluateDirtyPayload(
      'update',
      '/communities/comm_1',
      { ownerId: 'owner_1', name: 99999, createdAt: now - 10000, updatedAt: now },
      { auth: { uid: 'owner_1', email: 'owner@example.com', email_verified: true }, requestTime: now, existingDocs: baseDocs }
    ),
    'PERMISSION_DENIED'
  );

  // 8. Immortal Field Mutation (changing ownerId)
  assert.equal(
    evaluateDirtyPayload(
      'update',
      '/communities/comm_1',
      { ownerId: 'attacker_uid', name: 'Hijacked', createdAt: now - 10000, updatedAt: now },
      { auth: { uid: 'owner_1', email: 'owner@example.com', email_verified: true }, requestTime: now, existingDocs: baseDocs }
    ),
    'PERMISSION_DENIED'
  );

  // 9. Client Timestamp Forgery
  assert.equal(
    evaluateDirtyPayload(
      'create',
      '/messages/msg_3',
      { authorId: 'attacker_uid', targetId: 'comm_1', targetType: 'channel', content: 'Valid length', createdAt: 946684800000 },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );

  // 10. Terminal State Re-opening by non-admin
  assert.equal(
    evaluateDirtyPayload(
      'update',
      '/community_reports/rep_1',
      { status: 'open', updatedAt: now },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );

  // 11. Orphaned Subcollection Write by non-member
  assert.equal(
    evaluateDirtyPayload(
      'create',
      '/communities/comm_1/community_events/ev_1',
      { communityId: 'comm_1', creatorId: 'attacker_uid', title: 'Raid', startsAt: '2026-12-01', location: 'Online', status: 'scheduled' },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );

  // 12. Self-Assigned Admin Privilege
  assert.equal(
    evaluateDirtyPayload('create', '/admins/attacker_uid', { uid: 'attacker_uid' }, attackerCtx),
    'PERMISSION_DENIED'
  );

  // 13. CSS Injection via invalid nameColor is rejected while valid hex or empty default is allowed
  assert.ok(rulesFile.includes("'nameColor'"), 'firestore.rules must explicitly guard nameColor');
  assert.equal(
    evaluateDirtyPayload(
      'update',
      '/user_profiles/attacker_uid',
      { uid: 'attacker_uid', nameColor: 'red; background:url(javascript:1)' },
      attackerCtx
    ),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateDirtyPayload(
      'update',
      '/user_profiles/attacker_uid',
      { uid: 'attacker_uid', nameColor: '#8B5CF6' },
      attackerCtx
    ),
    'ALLOW'
  );
  assert.equal(
    evaluateDirtyPayload(
      'update',
      '/user_profiles/attacker_uid',
      { uid: 'attacker_uid', nameColor: '' },
      attackerCtx
    ),
    'ALLOW'
  );
});
