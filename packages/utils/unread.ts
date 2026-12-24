/**
 * Unread counts.
 *
 * There were three different computations of "unread" across the two
 * portals, and the message badge was simply wrong: it read `m.read`, but a
 * message row carries `isRead`, so the test was true for every message in the
 * database. Every user saw a badge counting every message ever sent, their
 * own included.
 *
 * One implementation, used by both dashboards and both notification panels.
 *
 * This file imports nothing, so it can be tested on its own.
 */

/** A message is unread when somebody else sent it and you have not read it. */
export function isUnreadMessage(message: any, viewerId?: string | null): boolean {
  if (!message) return false;

  // Your own message is never unread for you. The old count did not check
  // the sender, so sending a message raised your own badge.
  const senderId = message.senderId ?? message.sender_id;
  if (viewerId && senderId && String(senderId) === String(viewerId)) return false;

  // isRead is the field on a message row. `read` is the field on a
  // notification row, and reading it here is what broke the badge.
  const read = message.isRead ?? message.is_read ?? message.read_status;
  return !read;
}

export function countUnreadMessages(messages: any[] | null | undefined, viewerId?: string | null): number {
  return (messages || []).filter(m => isUnreadMessage(m, viewerId)).length;
}

/** Only messages in one thread, for a per-conversation badge. */
export function countUnreadInConversation(
  messages: any[] | null | undefined,
  conversationId: string,
  viewerId?: string | null
): number {
  return (messages || []).filter(m => {
    const id = m?.conversationId ?? m?.conversation_id;
    return String(id) === String(conversationId) && isUnreadMessage(m, viewerId);
  }).length;
}

export function isUnreadNotification(notification: any): boolean {
  if (!notification) return false;
  // read is the notification field; read_status is the older column name.
  const read = notification.read ?? notification.read_status;
  return !read;
}

export function countUnreadNotifications(notifications: any[] | null | undefined): number {
  return (notifications || []).filter(isUnreadNotification).length;
}

/**
 * Unread notifications per section of the product, for sidebar badges.
 *
 * Both dashboards used to guess the section by searching the title and
 * message for words like "interview" and "contract", so a notification whose
 * text happened to mention another section counted against the wrong badge,
 * and the first matching branch won. module_type is written by the
 * notification service, so the guessing is only a fallback for older rows.
 */
const MODULE_ALIASES: Record<string, string> = {
  account: 'notifications',
  requests: 'requests',
  matches: 'opportunities',
  interviews: 'interviews',
  offers: 'opportunities',
  contracts: 'contracts',
  vetting: 'vetting_progress'
};

/** The module each keyword guess stands for, so the guess can be re-aliased. */
const FALLBACK_TO_MODULE: Record<string, string> = {
  interviews: 'interviews',
  contracts: 'contracts',
  opportunities: 'matches',
  vetting_progress: 'vetting',
  requests: 'requests'
};

const KEYWORD_FALLBACK: Array<[RegExp, string]> = [
  [/interview/i, 'interviews'],
  [/contract/i, 'contracts'],
  [/offer|match|shortlist|opportunit/i, 'opportunities'],
  [/task/i, 'tasks'],
  [/stage|vetting|vetted/i, 'vetting_progress'],
  [/score|grade/i, 'scores_grades'],
  [/document|compliance/i, 'compliance'],
  [/request/i, 'requests']
];

/**
 * `aliases` maps a notification's module to the id of the screen that shows
 * it. The default is the candidate portal's naming, which is where this
 * started, and the client portal calls the same screens something else: its
 * interviews live under `scheduling` and its matches under `radar`. So every
 * interview notification counted against a section id that portal does not
 * have, and the Interviews badge was permanently zero while notifications
 * piled up behind it. A portal whose names differ passes its own map.
 */
export function sectionForNotification(
  notification: any,
  aliases: Record<string, string> = MODULE_ALIASES
): string | undefined {
  const moduleType = notification?.module ?? notification?.module_type ?? notification?.moduleType;
  const section = moduleType ? aliases[String(moduleType)] : undefined;
  if (section) return section;

  const text = `${notification?.title || ''} ${notification?.message || ''}`;
  const guessed = KEYWORD_FALLBACK.find(([pattern]) => pattern.test(text))?.[1];
  if (!guessed) return undefined;

  // The fallback guesses in the default vocabulary, so it is translated too.
  // Without this an older row with no module_type counted against the wrong
  // id on any portal using its own names.
  if (aliases === MODULE_ALIASES) return guessed;
  const canonical = FALLBACK_TO_MODULE[guessed];
  return canonical ? aliases[canonical] : undefined;
}

export function countUnreadByModule(
  notifications: any[] | null | undefined,
  aliases: Record<string, string> = MODULE_ALIASES
): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const notification of notifications || []) {
    if (!isUnreadNotification(notification)) continue;
    const section = sectionForNotification(notification, aliases);
    if (section) counts[section] = (counts[section] || 0) + 1;
  }

  return counts;
}

/**
 * The unread notifications a section is answerable for.
 *
 * Nothing ever marked a notification read except the "Mark all as read"
 * button on the notifications screen itself. Opening the screen a
 * notification was about — the interview it announced, the shortlist it
 * pointed at — cleared nothing, so a badge only ever counted up. Seventeen
 * beside Interviews after reading every one of them is the badge working
 * exactly as it was built, which is the problem.
 *
 * Reading the section is what reading the notification means, so the portal
 * calls this when a section opens and marks what comes back.
 *
 * `viewerId` is checked when a notification carries a user id, so a stray
 * row belonging to somebody else is never cleared on their behalf.
 */
export function unreadNotificationIdsForSection(
  notifications: any[] | null | undefined,
  section: string,
  aliases: Record<string, string> = MODULE_ALIASES,
  viewerId?: string | null
): string[] {
  if (!section) return [];

  return (notifications || [])
    .filter(notification => {
      if (!isUnreadNotification(notification)) return false;
      if (viewerId) {
        const owner = notification?.userId ?? notification?.user_id;
        if (owner && String(owner) !== String(viewerId)) return false;
      }
      return sectionForNotification(notification, aliases) === section;
    })
    .map(notification => String(notification.id))
    .filter(Boolean);
}

/** Exposed so a portal can start from the default naming and adjust it. */
export const NOTIFICATION_MODULE_ALIASES = MODULE_ALIASES;
