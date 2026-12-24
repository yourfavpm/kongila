import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  sectionForNotification,
  countUnreadByModule,
  unreadNotificationIdsForSection,
  NOTIFICATION_MODULE_ALIASES
} from './unread.ts';

/**
 * Clearing a badge by reading what it points at.
 *
 * Nothing marked a notification read except the button on the notifications
 * screen, so every sidebar badge counted up for ever. These cover the part
 * that decides which notifications a section is answerable for.
 */

/** The client portal's own names for its screens. */
const CLIENT = {
  account: 'notifications',
  requests: 'requests',
  matches: 'radar',
  interviews: 'scheduling',
  offers: 'radar',
  contracts: 'contracts',
  finance: 'billing',
  vetting: 'radar'
};

function notification(over: any = {}) {
  return { id: 'n1', userId: 'me', read: false, ...over };
}

// ─── Which screen a notification belongs to ──────────────────────────────────

test('module_type decides, in whichever portal is asking', () => {
  const interview = notification({ module: 'interviews' });
  assert.equal(sectionForNotification(interview), 'interviews');
  assert.equal(sectionForNotification(interview, CLIENT), 'scheduling');
});

test('the two names for a shortlist land on the same client screen', () => {
  assert.equal(sectionForNotification(notification({ module: 'matches' }), CLIENT), 'radar');
  assert.equal(sectionForNotification(notification({ module: 'offers' }), CLIENT), 'radar');
});

test('a row with no module_type is guessed from its words', () => {
  const old = notification({ title: 'Interview confirmed', message: 'Friday 9am' });
  assert.equal(sectionForNotification(old), 'interviews');
  assert.equal(sectionForNotification(old, CLIENT), 'scheduling');
});

test('a row nothing recognises belongs to no section rather than to the first one', () => {
  assert.equal(sectionForNotification(notification({ title: 'Welcome' })), undefined);
  assert.equal(sectionForNotification(notification({ title: 'Welcome' }), CLIENT), undefined);
});

// ─── What a section clears ───────────────────────────────────────────────────

const inbox = [
  notification({ id: 'i1', module: 'interviews' }),
  notification({ id: 'i2', module: 'interviews' }),
  notification({ id: 'i3', module: 'interviews', read: true }),
  notification({ id: 'm1', module: 'matches' }),
  notification({ id: 'o1', module: 'offers' }),
  notification({ id: 'c1', module: 'contracts' }),
  notification({ id: 'x1', title: 'Welcome aboard' })
];

test('opening a section clears what that section is about, and nothing else', () => {
  assert.deepEqual(
    unreadNotificationIdsForSection(inbox, 'scheduling', CLIENT, 'me'),
    ['i1', 'i2']
  );
});

test('one already read is not cleared again', () => {
  const ids = unreadNotificationIdsForSection(inbox, 'scheduling', CLIENT, 'me');
  assert.ok(!ids.includes('i3'));
});

test('a screen that covers two kinds clears both', () => {
  assert.deepEqual(
    unreadNotificationIdsForSection(inbox, 'radar', CLIENT, 'me'),
    ['m1', 'o1']
  );
});

test('a notification belonging to somebody else is never cleared', () => {
  const mixed = [
    notification({ id: 'mine', module: 'interviews', userId: 'me' }),
    notification({ id: 'theirs', module: 'interviews', userId: 'someone-else' })
  ];
  assert.deepEqual(
    unreadNotificationIdsForSection(mixed, 'scheduling', CLIENT, 'me'),
    ['mine']
  );
});

test('with no viewer named, ownership is not second-guessed', () => {
  const mixed = [notification({ id: 'a', module: 'interviews', userId: 'whoever' })];
  assert.deepEqual(unreadNotificationIdsForSection(mixed, 'scheduling', CLIENT), ['a']);
});

test('a section nothing maps to clears nothing', () => {
  assert.deepEqual(unreadNotificationIdsForSection(inbox, 'support', CLIENT, 'me'), []);
  assert.deepEqual(unreadNotificationIdsForSection(inbox, '', CLIENT, 'me'), []);
});

test('an empty or absent inbox is not an error', () => {
  assert.deepEqual(unreadNotificationIdsForSection([], 'scheduling', CLIENT, 'me'), []);
  assert.deepEqual(unreadNotificationIdsForSection(null, 'scheduling', CLIENT, 'me'), []);
});

// ─── The badge and the clearing agree ────────────────────────────────────────

test('what a badge counts is exactly what opening it clears', () => {
  const counts = countUnreadByModule(inbox, CLIENT);
  for (const section of Object.keys(counts)) {
    assert.equal(
      unreadNotificationIdsForSection(inbox, section, CLIENT, 'me').length,
      counts[section],
      `${section} counts ${counts[section]} but clears a different number`
    );
  }
});

test('the same holds for the candidate portal, which uses the default names', () => {
  const counts = countUnreadByModule(inbox, NOTIFICATION_MODULE_ALIASES);
  for (const section of Object.keys(counts)) {
    assert.equal(
      unreadNotificationIdsForSection(inbox, section, NOTIFICATION_MODULE_ALIASES, 'me').length,
      counts[section]
    );
  }
});

test('clearing every section empties the badges', () => {
  const cleared = new Set<string>();
  for (const section of Object.keys(countUnreadByModule(inbox, CLIENT))) {
    for (const id of unreadNotificationIdsForSection(inbox, section, CLIENT, 'me')) {
      cleared.add(id);
    }
  }
  const after = inbox.map(n => (cleared.has(n.id) ? { ...n, read: true } : n));
  assert.deepEqual(countUnreadByModule(after, CLIENT), {});
});
