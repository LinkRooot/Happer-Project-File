import type { CommunityInviteItem, CommunityModerationConfig } from '../types/mastodon.ts';

export interface AutoModConfig {
  spamDetection: boolean;
  blockedWords: string[];
  linkFiltering: boolean;
  inviteProtection: boolean;
}

export interface AutoModResult {
  allowed: boolean;
  reason?: string;
  ruleTriggered?: 'blocked_word' | 'link_filter' | 'invite_protection' | 'spam_rate';
}

export type ParsedSlashModerationAction =
  | 'ban'
  | 'temp_ban'
  | 'unban'
  | 'kick'
  | 'suspend'
  | 'unsuspend'
  | 'warn';

export interface ParsedModerationCommand {
  action: ParsedSlashModerationAction;
  targetIdentifier: string; // username without '@' or display name/uid
  durationMinutes?: number;
  reason: string;
}

export function parseDurationMinutes(token: string | undefined): number | null {
  if (!token) return null;
  const clean = token.trim().toLowerCase();
  if (clean === 'perm' || clean === 'permanent' || clean === 'forever') {
    return 0;
  }
  const match = clean.match(/^(\d+)(m|min|mins|h|hr|hrs|d|day|days|w|wk|wks)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2];
  if (unit.startsWith('m')) return Math.min(amount, 525600);
  if (unit.startsWith('h')) return Math.min(amount * 60, 525600);
  if (unit.startsWith('d')) return Math.min(amount * 1440, 525600);
  if (unit.startsWith('w')) return Math.min(amount * 10080, 525600);
  return null;
}

export function parseModerationSlashCommand(rawContent: string): {
  isModerationCommand: boolean;
  parsed?: ParsedModerationCommand;
  error?: string;
} {
  const trimmed = rawContent.trim();
  if (!trimmed.startsWith('/')) {
    return { isModerationCommand: false };
  }

  const tokens = trimmed.split(/\s+/);
  const cmd = tokens[0].toLowerCase();

  const supported = new Set([
    '/ban',
    '/tempban',
    '/unban',
    '/kick',
    '/suspend',
    '/timeout',
    '/unsuspend',
    '/untimeout',
    '/warning',
    '/warn',
  ]);

  if (!supported.has(cmd)) {
    return { isModerationCommand: false };
  }

  const rawTarget = tokens[1];
  if (!rawTarget) {
    return {
      isModerationCommand: true,
      error: `Usage: ${cmd} @username ${(cmd === '/suspend' || cmd === '/timeout' || cmd === '/tempban') ? '[duration e.g. 30m, 2h, 7d] ' : ''}[reason]`,
    };
  }

  const targetIdentifier = rawTarget.replace(/^@+/, '').trim();
  if (!targetIdentifier) {
    return {
      isModerationCommand: true,
      error: `Please specify a valid @username for ${cmd}.`,
    };
  }

  const rest = tokens.slice(2);

  if (cmd === '/ban' || cmd === '/tempban') {
    const maybeDur = parseDurationMinutes(rest[0]);
    if (cmd === '/tempban') {
      const dur = maybeDur && maybeDur > 0 ? maybeDur : 60 * 24;
      const reason = (maybeDur !== null ? rest.slice(1) : rest).join(' ').trim() || 'Temporary server ban';
      return {
        isModerationCommand: true,
        parsed: {
          action: 'temp_ban',
          targetIdentifier,
          durationMinutes: dur,
          reason,
        },
      };
    }
    if (maybeDur !== null && maybeDur > 0) {
      const reason = rest.slice(1).join(' ').trim() || `Temporary ban (${rest[0]})`;
      return {
        isModerationCommand: true,
        parsed: {
          action: 'temp_ban',
          targetIdentifier,
          durationMinutes: maybeDur,
          reason,
        },
      };
    }
    const reason = (maybeDur === 0 ? rest.slice(1) : rest).join(' ').trim() || 'Permanent server ban';
    return {
      isModerationCommand: true,
      parsed: {
        action: 'ban',
        targetIdentifier,
        reason,
      },
    };
  }

  if (cmd === '/unban') {
    return {
      isModerationCommand: true,
      parsed: {
        action: 'unban',
        targetIdentifier,
        reason: rest.join(' ').trim() || 'Ban lifted by moderator',
      },
    };
  }

  if (cmd === '/kick') {
    return {
      isModerationCommand: true,
      parsed: {
        action: 'kick',
        targetIdentifier,
        reason: rest.join(' ').trim() || 'Removed from server by moderator',
      },
    };
  }

  if (cmd === '/suspend' || cmd === '/timeout') {
    const maybeDur = parseDurationMinutes(rest[0]);
    const durationMinutes = maybeDur && maybeDur > 0 ? maybeDur : 60; // Default 60m suspension if omitted
    const reason = (maybeDur !== null ? rest.slice(1) : rest).join(' ').trim() || `Suspended for ${durationMinutes} minutes`;
    return {
      isModerationCommand: true,
      parsed: {
        action: 'suspend',
        targetIdentifier,
        durationMinutes,
        reason,
      },
    };
  }

  if (cmd === '/unsuspend' || cmd === '/untimeout') {
    return {
      isModerationCommand: true,
      parsed: {
        action: 'unsuspend',
        targetIdentifier,
        reason: rest.join(' ').trim() || 'Suspension lifted by moderator',
      },
    };
  }

  // /warning or /warn
  return {
    isModerationCommand: true,
    parsed: {
      action: 'warn',
      targetIdentifier,
      reason: rest.join(' ').trim() || 'Issued formal community warning',
    },
  };
}

export function evaluateWarningThresholdAction(
  totalActivePoints: number,
  config: CommunityModerationConfig | undefined
): { autoAction: 'none' | 'suspend' | 'ban'; durationMinutes?: number } {
  if (!config) return { autoAction: 'none' };
  if (config.autoBanAtPoints > 0 && totalActivePoints >= config.autoBanAtPoints) {
    return { autoAction: 'ban' };
  }
  if (config.autoSuspendAtPoints > 0 && totalActivePoints >= config.autoSuspendAtPoints) {
    return {
      autoAction: 'suspend',
      durationMinutes: Math.max(5, config.autoSuspendMinutes || 60),
    };
  }
  return { autoAction: 'none' };
}

export function evaluateAutoModeration(
  content: string,
  config: AutoModConfig,
  recentTimestampsMs: number[],
  nowMs: number = Date.now(),
  bypassModeration: boolean = false
): AutoModResult {
  if (bypassModeration) {
    return { allowed: true };
  }

  // 1. Spam burst detection (>= 5 messages in 4 seconds)
  if (config.spamDetection) {
    const recentCount = recentTimestampsMs.filter((t) => nowMs - t <= 4000).length;
    if (recentCount >= 5) {
      return {
        allowed: false,
        reason: 'Slow down! Auto-moderation detected rapid message bursts.',
        ruleTriggered: 'spam_rate',
      };
    }
  }

  const lower = content.toLowerCase();

  // 2. Blocked words check
  for (const rawWord of config.blockedWords) {
    const word = rawWord.trim().toLowerCase();
    if (!word) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|\\b|\\s)${escaped}(\\b|\\s|$)`, 'i');
    if (regex.test(lower)) {
      return {
        allowed: false,
        reason: `Message blocked by community word filter ("${word}").`,
        ruleTriggered: 'blocked_word',
      };
    }
  }

  // 3. Invite link protection
  if (config.inviteProtection) {
    if (/(happer\.ai\.studio\/invite\/|mastodon\.app\/invite\/|discord\.gg\/|invite\/[a-zA-Z0-9_-]{4,})/i.test(content)) {
      return {
        allowed: false,
        reason: 'External invite links are restricted in this community.',
        ruleTriggered: 'invite_protection',
      };
    }
  }

  // 4. Suspicious external link filter
  if (config.linkFiltering) {
    if (/https?:\/\/[^\s]+/i.test(content)) {
      return {
        allowed: false,
        reason: 'External links are disabled in this channel by auto-moderation.',
        ruleTriggered: 'link_filter',
      };
    }
  }

  return { allowed: true };
}

export function validateInviteAcceptance(
  invite: CommunityInviteItem | undefined,
  nowMs: number = Date.now()
): { valid: boolean; error?: string } {
  if (!invite) {
    return { valid: false, error: 'Invitation code does not exist.' };
  }
  if (invite.revoked) {
    return { valid: false, error: 'This invitation has been revoked.' };
  }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() <= nowMs) {
    return { valid: false, error: 'This invitation has expired.' };
  }
  if (invite.maxUses > 0 && invite.uses >= invite.maxUses) {
    return { valid: false, error: 'This invitation has reached its maximum usage limit.' };
  }
  return { valid: true };
}
