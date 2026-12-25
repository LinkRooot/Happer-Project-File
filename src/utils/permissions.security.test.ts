import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultRolePermissions,
  canAccessServerSettings,
  canModerateTarget,
  clampPermissionsToActor,
  getHighestRolePosition,
  hasPermission,
  isTrueServerOwner,
  resolveMemberPermissions,
  validateOverridePermissionEscalation,
  validateRolePermissionEscalation,
} from './permissions';
import { createDefaultCommunityRoles } from '../shared/seedData';
import type { CommunityMemberRecord, CommunityRole, CommunitySpace } from '../types/mastodon';

function makeCommunity(overrides: Partial<CommunitySpace> = {}): CommunitySpace {
  return {
    id: 'comm_alpha',
    slug: 'alpha-server',
    name: 'Alpha Server',
    description: 'Test server',
    category: 'Technology',
    visibility: 'public',
    language: 'English',
    ownerId: 'uid_owner',
    ownerFirebaseUid: 'uid_owner',
    iconUrl: '',
    bannerUrl: '',
    accentColor: '#FF6900',
    tagText: 'ALPHA',
    tagColor: '#FF6900',
    welcomeMessage: 'Welcome',
    rules: [],
    customEmojis: [],
    customStickers: [],
    autoMod: {
      spamDetection: true,
      blockedWords: [],
      linkFiltering: false,
      inviteProtection: false,
    },
    bannedUserIds: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

test('Server Owner has unconditional permissions, rank 1000, and full Server Settings access', () => {
  const comm = makeCommunity();
  const roles = createDefaultCommunityRoles(comm.id);
  const ownerMember: CommunityMemberRecord = {
    uid: 'uid_owner',
    communityId: comm.id,
    baseRole: 'owner',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };

  assert.equal(isTrueServerOwner('uid_owner', comm), true);
  assert.equal(isTrueServerOwner('uid_admin', comm), false);
  assert.equal(getHighestRolePosition(ownerMember, comm.ownerId, roles), 1000);
  assert.equal(canAccessServerSettings('uid_owner', ownerMember, comm, roles), true);
  assert.equal(hasPermission(ownerMember, comm.ownerId, roles, 'manage_community'), true);
  assert.equal(hasPermission(ownerMember, comm.ownerId, roles, 'manage_roles'), true);
});

test('Stale baseRole="owner" on a non-owner never grants owner rank 1000 or unrevocable owner powers', () => {
  const comm = makeCommunity();
  const roles = createDefaultCommunityRoles(comm.id);
  // Owner restricts the default Admin role so manage_roles and manage_community are false
  const adminRole = roles.find((r) => r.baseType === 'admin')!;
  adminRole.permissions.manage_community = false;
  adminRole.permissions.manage_roles = false;

  const spoofedMember: CommunityMemberRecord = {
    uid: 'uid_spoof',
    communityId: comm.id,
    baseRole: 'owner', // Stale or forged baseRole on someone who is NOT comm.ownerId
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };

  assert.equal(isTrueServerOwner('uid_spoof', comm), false);
  assert.equal(getHighestRolePosition(spoofedMember, comm.ownerId, roles), 800);
  assert.equal(hasPermission(spoofedMember, comm.ownerId, roles, 'manage_community'), false);
  assert.equal(hasPermission(spoofedMember, comm.ownerId, roles, 'manage_roles'), false);
});

test('Authorized Administrator only receives permissions explicitly enabled by Server Owner on that server', () => {
  const comm = makeCommunity();
  const roles = createDefaultCommunityRoles(comm.id);
  const adminRole = roles.find((r) => r.baseType === 'admin')!;
  // Owner grants edit_server_profile & manage_channels to Admin, but revokes manage_roles & manage_community
  for (const key of Object.keys(adminRole.permissions) as Array<keyof typeof adminRole.permissions>) {
    adminRole.permissions[key] = false;
  }
  adminRole.permissions.view_channel = true;
  adminRole.permissions.send_messages = true;
  adminRole.permissions.edit_server_profile = true;
  adminRole.permissions.manage_channels = true;

  const adminMember: CommunityMemberRecord = {
    uid: 'uid_admin',
    communityId: comm.id,
    baseRole: 'admin',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };

  const resolved = resolveMemberPermissions(adminMember, comm.ownerId, roles);
  assert.equal(resolved.edit_server_profile, true);
  assert.equal(resolved.manage_channels, true);
  assert.equal(resolved.manage_roles, false);
  assert.equal(resolved.manage_community, false);
  assert.equal(resolved.ban_members, false);
  assert.equal(canAccessServerSettings('uid_admin', adminMember, comm, roles), true);

  // Same user has ZERO access on another server where they are not an admin
  const otherComm = makeCommunity({ id: 'comm_beta', ownerId: 'uid_other_owner' });
  const otherRoles = createDefaultCommunityRoles(otherComm.id);
  assert.equal(canAccessServerSettings('uid_admin', undefined, otherComm, otherRoles), false);
});

test('Regular Member and Unrelated Non-Member have zero Server Settings configuration access', () => {
  const comm = makeCommunity();
  const roles = createDefaultCommunityRoles(comm.id);
  const regularMember: CommunityMemberRecord = {
    uid: 'uid_member',
    communityId: comm.id,
    baseRole: 'member',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };

  // Regular member holds create_invitations & send_messages, NOT server settings access
  assert.equal(hasPermission(regularMember, comm.ownerId, roles, 'send_messages'), true);
  assert.equal(hasPermission(regularMember, comm.ownerId, roles, 'create_invitations'), true);
  assert.equal(hasPermission(regularMember, comm.ownerId, roles, 'edit_server_profile'), false);
  assert.equal(hasPermission(regularMember, comm.ownerId, roles, 'manage_channels'), false);
  assert.equal(hasPermission(regularMember, comm.ownerId, roles, 'manage_roles'), false);
  assert.equal(canAccessServerSettings('uid_member', regularMember, comm, roles), false);

  // Unrelated non-member
  assert.equal(canAccessServerSettings('uid_outsider', undefined, comm, roles), false);

  // Cross-server role ID injection cannot grant permissions on comm_alpha
  const foreignRole: CommunityRole = {
    id: 'role_foreign_admin',
    communityId: 'comm_foreign',
    name: 'Foreign Admin',
    color: '#FF0000',
    icon: 'shield',
    description: 'Admin on another server',
    position: 900,
    hoist: true,
    permissions: buildDefaultRolePermissions('admin'),
  };
  const injectedMember: CommunityMemberRecord = {
    ...regularMember,
    roleIds: ['role_foreign_admin'],
  };
  assert.equal(canAccessServerSettings('uid_member', injectedMember, comm, [...roles, foreignRole]), false);
});

test('Orphaned/flagged server (ownershipReviewRequired=true) locks all configuration access safely', () => {
  const orphanComm = makeCommunity({ ownerId: '', ownershipReviewRequired: true });
  const roles = createDefaultCommunityRoles(orphanComm.id);
  const adminMember: CommunityMemberRecord = {
    uid: 'uid_admin',
    communityId: orphanComm.id,
    baseRole: 'admin',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };

  assert.equal(isTrueServerOwner('uid_admin', orphanComm), false);
  assert.equal(canAccessServerSettings('uid_admin', adminMember, orphanComm, roles), false);
  assert.equal(
    hasPermission(adminMember, orphanComm.ownerId, roles, 'manage_community', Date.now(), true),
    false
  );
});

test('Privilege escalation guards block non-owners from granting permissions or overrides they lack', () => {
  const comm = makeCommunity();
  const roles = createDefaultCommunityRoles(comm.id);

  // Custom role Manager: has manage_roles + manage_channels, does NOT have ban_members or manage_community
  const roleManagerPerms = buildDefaultRolePermissions('member');
  roleManagerPerms.manage_roles = true;
  roleManagerPerms.manage_channels = true;
  const roleManagerRole: CommunityRole = {
    id: 'role_manager',
    communityId: comm.id,
    name: 'Role Manager',
    color: '#00AAFF',
    icon: 'wrench',
    description: 'Manages lower roles',
    position: 600,
    hoist: true,
    permissions: roleManagerPerms,
  };
  const allRoles = [...roles, roleManagerRole];

  const managerMember: CommunityMemberRecord = {
    uid: 'uid_manager',
    communityId: comm.id,
    baseRole: 'member',
    roleIds: ['role_manager'],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };

  // Attempt to create a role granting manage_community & ban_members -> BLOCKED
  const escalationAttempt = validateRolePermissionEscalation(
    managerMember,
    comm.ownerId,
    allRoles,
    undefined,
    { manage_channels: true, manage_community: true, ban_members: true }
  );
  assert.equal(escalationAttempt.ok, false);
  assert.deepEqual(escalationAttempt.forbiddenKeys.sort(), ['ban_members', 'manage_community']);

  // Creating a role granting only manage_channels (which actor holds) -> ALLOWED
  const validSubRole = validateRolePermissionEscalation(
    managerMember,
    comm.ownerId,
    allRoles,
    undefined,
    { manage_channels: true, send_messages: true }
  );
  assert.equal(validSubRole.ok, true);

  // Duplicating an admin role clamps permissions to only what managerMember personally holds
  const clamped = clampPermissionsToActor(
    managerMember,
    comm.ownerId,
    allRoles,
    buildDefaultRolePermissions('admin')
  );
  assert.equal(clamped.manage_channels, true);
  assert.equal(clamped.manage_community, false);
  assert.equal(clamped.ban_members, false);

  // Channel override escalation guard blocks adding manage_community override when actor lacks manage_community
  const overrideEscalation = validateOverridePermissionEscalation(
    managerMember,
    comm.ownerId,
    allRoles,
    [],
    [{ targetType: 'member', targetId: 'uid_manager', allow: ['manage_community'], deny: [] }]
  );
  assert.equal(overrideEscalation.ok, false);
  assert.deepEqual(overrideEscalation.forbiddenKeys, ['manage_community']);

  // Moderation rank hierarchy prevents moderating Owner or higher/equal ranked members
  const ownerMember: CommunityMemberRecord = {
    uid: 'uid_owner',
    communityId: comm.id,
    baseRole: 'owner',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };
  const adminMember: CommunityMemberRecord = {
    uid: 'uid_admin',
    communityId: comm.id,
    baseRole: 'admin',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00.000Z',
  };
  assert.equal(canModerateTarget(adminMember, ownerMember, comm.ownerId, allRoles, 'ban_members'), false);
  assert.equal(canModerateTarget(ownerMember, adminMember, comm.ownerId, allRoles, 'ban_members'), true);
});
