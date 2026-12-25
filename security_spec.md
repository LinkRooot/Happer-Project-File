# Mastodon Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Default Deny**: All unmatched paths under `/databases/{database}/documents/{document=**}` deny all reads and writes (`allow read, write: if false;`).
2. **PII Split Isolation**: User emails, recovery emails, and 2FA settings live exclusively in `/users/{userId}/private/{docId}` and are readable ONLY by `request.auth.uid == userId || isAdmin()`. Public `/users/{userId}` and `/user_profiles/{userId}` never contain `email` or `password`.
3. **Verified Identity Write Gate**: Every write operation requires `request.auth != null && request.auth.token.email_verified == true`. Bootstrapped admin (`minhajanimates@gmail.com`) also requires `request.auth.token.email_verified == true`.
4. **Path Variable Hardening**: Every single-document target (`get`, `create`, `update`, `delete`) validates path IDs via `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
5. **Master Gate Relational Sync**: Subcollection operations under `/communities/{communityId}/...` verify parent community existence and membership (`/communities/{communityId}/community_members/{uid}`) via `exists()`/`get()` so revoked members lose access synchronously.
6. **Anti-Update-Gap & Action-Based Updates**: Every `allow update` begins with `isValid[Entity](incoming())`, locks immutable fields (`uid`, `ownerId`, `authorId`, `createdAt`), enforces `incoming().updatedAt == request.time`, and restricts modified keys with `incoming().diff(existing()).affectedKeys().hasOnly(...)`.
7. **Terminal State Locking**: Entities with terminal status (`CommunityEvent` `completed`, `CommunityPoll` `closed`, `CommunityReport` `resolved`/`dismissed`, `FriendRequest` `accepted`/`rejected`) reject further non-admin mutations once terminal.
8. **Zero Blanket List Queries**: Every `allow list` enforces `resource.data` predicates (such as `resource.data.visibility == 'public'` or `resource.data.recipientId == request.auth.uid`) with zero `get()`/`exists()` inside `list`.
9. **Personal Server Tag Emoji Ownership**: `/user_tag_emojis/{emojiId}` strictly enforces `uid == request.auth.uid` on create/list/get/update/delete (`|| isAdmin()`), bounding `sizeBytes <= 4194304` and `name.size() <= 32`.
10. **Role Icon & Auto-Join Privilege Boundaries**: Role badge icon fields (`iconUrl`, `iconMimeType`, `iconAnimated`, `showRoleIcon`, `iconPriority`) require `isCommunityOwnerOrAdmin` or `isAdmin()`, and `autoJoinNewUsers` / `autoJoinedCount` on `Community` can only be mutated by `isAdmin()`.
11. **Profile Custom Gradient Validation**: `/user_profiles/{userId}` bounds `profileGradient <= 512`, `gradientPresetId <= 48`, restricts `gradientDirection` to `['to bottom', 'to top', 'to right', 'to left', '135deg']`, and validates `gradientStopsSpec` (`<= 256` chars) against `^(#[0-9A-Fa-f]{6}@[0-9]{1,3}(\|#[0-9A-Fa-f]{6}@[0-9]{1,3}){1,7})?$` (blocking JSON strings and oversized stops).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Payload 1 (Shadow Field Injection)**: `POST /user_profiles/user_1` with `{ ..., "isAdmin": true }` -> Rejected by `.keys().hasOnly(...)`.
2. **Payload 2 (Identity Spoofing)**: `POST /messages/msg_1` where `authorId: "victim_uid"` while `auth.uid == "attacker_uid"` -> Rejected by `data.authorId == request.auth.uid`.
3. **Payload 3 (Unverified Admin Email Spoof)**: `auth.token.email == "minhajanimates@gmail.com"` with `email_verified: false` reading `/community_reports/rep_1` -> Rejected by `email_verified == true`.
4. **Payload 4 (PII Cross-Read Leak)**: Authenticated `attacker_uid` calling `get /users/victim_uid/private/info` -> Rejected by owner/admin gate.
5. **Payload 5 (ID Poisoning / 2KB Path ID)**: Document ID of 1,500 `'a'` characters or containing `$` / `/` -> Rejected by `isValidId()`.
6. **Payload 6 (Denial-of-Wallet Oversized Content)**: `Message.content` of 50,000 characters -> Rejected by `data.content.size() <= 4000`.
7. **Payload 7 (Update-Gap Type Poisoning)**: `PATCH /communities/comm_1` setting `name: 99999` (number instead of string) -> Rejected because `isValidCommunity(incoming())` wraps `allow update`.
8. **Payload 8 (Immortal Field Mutation)**: `PATCH /communities/comm_1` changing `ownerId` or `createdAt` -> Rejected by immutability check.
9. **Payload 9 (Client Timestamp Forgery)**: `POST /messages/msg_1` setting `createdAt` to year 1999 instead of `request.time` -> Rejected by `data.createdAt == request.time`.
10. **Payload 10 (Terminal State Re-opening)**: Non-admin updating a `CommunityReport` whose `existing().status == 'resolved'` back to `'open'` -> Rejected by terminal state lock.
11. **Payload 11 (Orphaned Subcollection Write)**: Non-member writing to `/communities/comm_1/community_events/ev_1` -> Rejected by Master Gate membership `exists()` check.
12. **Payload 12 (Self-Assigned Admin Privilege & Cross-User Tag Emoji Hijack)**: User attempting `POST /admins/attacker_uid` or `PATCH /user_tag_emojis/emoji_victim` -> Rejected because `/admins/{adminUid}` denies client writes and `/user_tag_emojis` enforces `existing().uid == request.auth.uid`.

