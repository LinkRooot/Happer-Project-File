/**
 * Discord-style Notification Audio & PC Document Title Manager
 *
 * Plays /assets/aistudio/mastodon_notification_sound_effect_053a2fe6.mp3 on incoming
 * messages when not actively viewing the channel, and displays "Happer (1)" in the title.
 */

const NOTIFICATION_SOUND_URL = '/assets/aistudio/mastodon_notification_sound_effect_053a2fe6.mp3';

let audioInstance: HTMLAudioElement | null = null;
let unreadMessageCount = 0;
let baseDocumentTitle = 'Happer';

function getOrCreateAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (!audioInstance) {
    try {
      audioInstance = new Audio(NOTIFICATION_SOUND_URL);
      audioInstance.preload = 'auto';
      audioInstance.volume = 0.75;
    } catch {
      audioInstance = null;
    }
  }
  return audioInstance;
}

/**
 * Plays the notification sound effect.
 */
export function playNotificationSound(): void {
  try {
    const audio = getOrCreateAudio();
    if (!audio) return;
    audio.currentTime = 0;
    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // Autoplay policy prevented playback until user interaction
      });
    }
  } catch {
    // Ignore audio errors
  }
}

/**
 * Updates the document title with the unread count.
 * Formats as "Happer (1)" or "Happer" when count is 0.
 */
export function setNotificationUnreadCount(count: number): void {
  unreadMessageCount = Math.max(0, count);
  if (typeof document === 'undefined') return;

  if (unreadMessageCount > 0) {
    document.title = `Happer (${unreadMessageCount})`;
  } else {
    document.title = baseDocumentTitle;
  }
}

/**
 * Increments the unread count and updates title.
 */
export function incrementNotificationUnreadCount(): void {
  setNotificationUnreadCount(unreadMessageCount + 1);
}

/**
 * Clears unread count and restores default title.
 */
export function clearNotificationUnreadCount(): void {
  setNotificationUnreadCount(0);
}

/**
 * Registers window focus listener to automatically clear notifications when the user returns.
 */
export function initNotificationFocusListener(baseTitle: string = 'Happer'): () => void {
  if (typeof window === 'undefined') return () => {};
  baseDocumentTitle = baseTitle;

  const handleFocus = () => {
    clearNotificationUnreadCount();
  };

  window.addEventListener('focus', handleFocus);
  return () => {
    window.removeEventListener('focus', handleFocus);
  };
}
