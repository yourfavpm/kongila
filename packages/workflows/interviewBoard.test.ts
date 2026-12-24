import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  interviewTime, placeInterview, interviewMetrics, attentionGroups, attentionCount,
  nextInterviewAction, actionAllowed, meetingState, awaitingAttendanceRecord,
  EMPTY_INTERVIEW_FILTERS, hasInterviewFilters, matchesInterviewFilters, sortInterviews
} from './interviewBoard.ts';

const NOW = Date.parse('2026-12-22T14:00:00Z');
const at = (offsetHours: number) => new Date(NOW + offsetHours * 3600000).toISOString();

const iv = (extra: any = {}) => ({
  id: 'i1', title: 'Backend Engineer', talentName: 'Ada Nwosu',
  clientName: 'Harrison Bell', clientId: 'c1', status: 'confirmed', requestId: 'REQ-88',
  scheduledTime: at(24), ...extra
});

// ─── Lanes ───────────────────────────────────────────────────────────────────

test('a request sitting with operations needs attention', () => {
  const placed = placeInterview(iv({ status: 'client_requested' }), NOW);
  assert.equal(placed.lane, 'attention');
  assert.equal(placed.rank, 0);
});

test('an interview with the candidate is in flight, not on our desk', () => {
  assert.equal(placeInterview(iv({ status: 'sent_to_talent' }), NOW).lane, 'upcoming');
});

test('a confirmed interview in the future is upcoming', () => {
  assert.equal(placeInterview(iv({ scheduledTime: at(24) }), NOW).lane, 'upcoming');
});

test('a confirmed interview whose time has passed needs attention', () => {
  // Nobody has said whether it happened, and it cannot leave that state
  // on its own.
  const placed = placeInterview(iv({ scheduledTime: at(-3) }), NOW);
  assert.equal(placed.lane, 'attention');
  assert.match(placed.reason, /nobody has said whether it happened/);
});

test('a passed interview is never called overdue, because no target exists', () => {
  const placed = placeInterview(iv({ scheduledTime: at(-200) }), NOW);
  assert.ok(!/overdue|breach|late/i.test(placed.reason), placed.reason);
});

test('held is its own lane: it happened and needs a decision', () => {
  assert.equal(placeInterview(iv({ status: 'held' }), NOW).lane, 'evaluation');
});

test('completed is done, and every way of not going ahead is closed', () => {
  assert.equal(placeInterview(iv({ status: 'Completed' }), NOW).lane, 'completed');
  for (const status of ['cancelled', 'expired', 'admin_declined', 'talent_declined']) {
    assert.equal(placeInterview(iv({ status }), NOW).lane, 'closed', status);
  }
});

test('a no-show needs attention rather than quietly closing itself', () => {
  assert.equal(placeInterview(iv({ status: 'no_show' }), NOW).lane, 'attention');
});

test('a confirmed interview with no time at all is upcoming, not overdue', () => {
  const placed = placeInterview({ status: 'confirmed' }, NOW);
  assert.equal(placed.lane, 'upcoming');
});

// ─── Time ────────────────────────────────────────────────────────────────────

test('the instant is read from scheduledTime, and from a legacy wall clock', () => {
  assert.equal(interviewTime({ scheduledTime: at(0) }), NOW);
  assert.ok(interviewTime({ date: '2026-12-22', time: '14:00' }) !== null);
  assert.equal(interviewTime({}), null);
  assert.equal(interviewTime({ scheduledTime: 'not a date' }), null);
});

// ─── Metrics ─────────────────────────────────────────────────────────────────

test('every interview lands in exactly one lane', () => {
  const list = [
    iv({ status: 'client_requested' }), iv({ status: 'sent_to_talent' }),
    iv({ scheduledTime: at(24) }), iv({ scheduledTime: at(-2) }),
    iv({ status: 'held' }), iv({ status: 'Completed' }), iv({ status: 'cancelled' })
  ];
  const m = interviewMetrics(list, NOW);
  assert.equal(m.total, 7);
  assert.equal(m.attention + m.upcoming + m.evaluation + m.completed + m.closed, m.total);
});

test('today counts what is on today and still live, not what is cancelled', () => {
  const m = interviewMetrics([
    iv({ scheduledTime: at(2) }),
    iv({ scheduledTime: at(2), status: 'cancelled' }),
    iv({ scheduledTime: at(72) })
  ], NOW);
  assert.equal(m.today, 1);
});

test('an empty list is zeros, not a crash', () => {
  assert.equal(interviewMetrics([], NOW).total, 0);
  assert.equal(interviewMetrics(undefined as any, NOW).total, 0);
});

// ─── Attention groups ────────────────────────────────────────────────────────

test('attention is split by the job, not served as one undifferentiated list', () => {
  const groups = attentionGroups([
    iv({ status: 'client_requested' }),
    iv({ scheduledTime: at(-2) }),
    iv({ status: 'no_show' })
  ], NOW);
  assert.deepEqual(groups.map(g => g.key), ['requests', 'unconfirmed', 'no_show']);
  assert.ok(groups.every(g => g.detail.length > 20), 'every group explains itself');
});

test('a candidate counter is NOT our work: it is sitting with the client', () => {
  // The stage table owns this. Operations accepting or refusing a time the
  // candidate put forward would be deciding the client's own interview for
  // them, so it is not in a queue that says somebody here must act.
  const counter = iv({ status: 'talent_countered' });
  assert.equal(placeInterview(counter, NOW).lane, 'upcoming');
  assert.equal(attentionGroups([counter], NOW).length, 0);
  // Operations can still put a third time forward if it stalls.
  assert.equal(actionAllowed(counter, 'admin_sends_to_talent'), true);
});

test('a group with nothing in it is not shown', () => {
  const groups = attentionGroups([iv({ status: 'client_requested' })], NOW);
  assert.deepEqual(groups.map(g => g.key), ['requests']);
});

test('the headline count equals what the groups hold', () => {
  const list = [
    iv({ status: 'client_requested' }), iv({ status: 'no_show' }),
    iv({ scheduledTime: at(-1) }), iv({ status: 'Completed' })
  ];
  const inGroups = attentionGroups(list, NOW).reduce((n, g) => n + g.interviews.length, 0);
  assert.equal(inGroups, attentionCount(list, NOW));
  assert.equal(inGroups, interviewMetrics(list, NOW).attention);
});

// ─── The one action ──────────────────────────────────────────────────────────

test('each state offers the one thing to do in it', () => {
  assert.equal(nextInterviewAction(iv({ status: 'client_requested' }), NOW)?.key, 'send');
  assert.equal(nextInterviewAction(iv({ status: 'held' }), NOW)?.key, 'evaluate');
  assert.equal(nextInterviewAction(iv({ scheduledTime: at(-2) }), NOW)?.key, 'held');
  assert.equal(nextInterviewAction(iv({ scheduledTime: at(2) }), NOW)?.key, 'join');
});

test('a finished interview offers nothing, rather than a disabled button', () => {
  assert.equal(nextInterviewAction(iv({ status: 'Completed' }), NOW), null);
  assert.equal(nextInterviewAction(iv({ status: 'cancelled' }), NOW), null);
});

test('every action that names an event names one the transition table has', () => {
  // The guard against offering a button the service would refuse.
  const states = ['client_requested', 'admin_reviewing', 'talent_countered', 'held'];
  for (const status of states) {
    const action = nextInterviewAction(iv({ status }), NOW);
    if (!action?.event) continue;
    assert.equal(actionAllowed(iv({ status }), action.event), true,
      `${status} offers ${action.event}, which its stage does not allow`);
  }
});

test('marking a passed interview held is a move the transition table permits', () => {
  const interview = iv({ scheduledTime: at(-2) });
  const action = nextInterviewAction(interview, NOW);
  assert.equal(action?.event, 'complete');
  assert.equal(actionAllowed(interview, 'complete'), true);
});

test('an illegal move is reported as illegal', () => {
  assert.equal(actionAllowed(iv({ status: 'cancelled' }), 'complete'), false);
});

// ─── The room, and what it does not prove ────────────────────────────────────

test('a joining link means a room exists, never that anybody attended', () => {
  const meeting = meetingState(iv({ meetingLink: 'https://meet.jit.si/kongila-i1' }), NOW);
  assert.equal(meeting.state, 'ready');
  assert.equal(meeting.attendanceConfirmed, false);
  assert.ok(!/held|attended|took place/i.test(meeting.label), meeting.label);
});

test('a link plus a time in the past still does not mean it happened', () => {
  // The single most tempting wrong inference on this screen.
  const meeting = meetingState(
    iv({ scheduledTime: at(-5), meetingLink: 'https://meet.jit.si/kongila-i1' }), NOW);
  assert.equal(meeting.attendanceConfirmed, false);
  assert.equal(meeting.state, 'awaiting_record');
});

test('an interview still to come has no attendance to be unconfirmed about', () => {
  // Reported from the portal: a confirmed, future interview read
  // "Attendance — Not confirmed", which looks like a fault in a record
  // that is perfectly in order.
  const meeting = meetingState(iv({ scheduledTime: at(26), meetingLink: 'https://meet.jit.si/x' }), NOW);
  assert.equal(meeting.state, 'ready');
  assert.equal(awaitingAttendanceRecord(iv({ scheduledTime: at(26), meetingLink: 'https://meet.jit.si/x' }), NOW), false);
});

test('once its time has passed, the question becomes live', () => {
  assert.equal(awaitingAttendanceRecord(iv({ scheduledTime: at(-1), meetingLink: 'https://meet.jit.si/x' }), NOW), true);
});

test('an answered interview is not still awaiting a record', () => {
  assert.equal(awaitingAttendanceRecord(iv({ status: 'held', scheduledTime: at(-9) }), NOW), false);
  assert.equal(awaitingAttendanceRecord(iv({ status: 'no_show', scheduledTime: at(-9) }), NOW), false);
});

test('attendance is confirmed only once a person records it', () => {
  const meeting = meetingState(iv({ status: 'held', attendanceStatus: 'manually_confirmed' }), NOW);
  assert.equal(meeting.attendanceConfirmed, true);
  assert.match(meeting.label, /operations/);
});

test('a no-show is recorded as missed, from either field', () => {
  assert.equal(meetingState(iv({ status: 'no_show' }), NOW).state, 'missed');
  assert.equal(meetingState(iv({ status: 'held', attendanceStatus: 'candidate_no_show' }), NOW).state, 'missed');
});

test('an agreed interview with nowhere to join says so plainly', () => {
  assert.equal(meetingState(iv({ meetingLink: '' }), NOW).state, 'missing');
});

test('an interview not yet agreed is not missing a link', () => {
  assert.equal(meetingState(iv({ status: 'client_requested' }), NOW).state, 'none');
});

test('snake_case rows from the database read the same as camelCase', () => {
  const row = { status: 'held', attendance_status: 'manually_confirmed', meeting_link: 'https://x.test/r' };
  const meeting = meetingState(row, NOW);
  assert.equal(meeting.attendanceConfirmed, true);
  assert.equal(meeting.link, 'https://x.test/r');
});

// ─── Filters and order ───────────────────────────────────────────────────────

test('no filters means nothing is filtered out', () => {
  assert.equal(hasInterviewFilters(EMPTY_INTERVIEW_FILTERS), false);
  assert.equal(matchesInterviewFilters(iv(), EMPTY_INTERVIEW_FILTERS, NOW), true);
});

test('search covers the candidate, the client, the title, the reference and the status words', () => {
  for (const needle of ['ada', 'harrison', 'backend', 'scheduled', 'req-88']) {
    assert.equal(matchesInterviewFilters(iv(), { ...EMPTY_INTERVIEW_FILTERS, search: needle }, NOW), true, needle);
  }
  assert.equal(matchesInterviewFilters(iv(), { ...EMPTY_INTERVIEW_FILTERS, search: 'zzz' }, NOW), false);
});

test('filters stack rather than replacing one another', () => {
  const interview = iv({ status: 'held' });
  assert.equal(matchesInterviewFilters(interview, { ...EMPTY_INTERVIEW_FILTERS, lane: 'evaluation', client: 'c1' }, NOW), true);
  assert.equal(matchesInterviewFilters(interview, { ...EMPTY_INTERVIEW_FILTERS, lane: 'evaluation', client: 'c2' }, NOW), false);
});

test('the default order puts what needs doing above what does not', () => {
  const list = [
    iv({ id: 'done', status: 'Completed' }),
    iv({ id: 'upcoming', scheduledTime: at(48) }),
    iv({ id: 'request', status: 'client_requested' }),
    iv({ id: 'held', status: 'held' })
  ];
  assert.deepEqual(sortInterviews(list, 'board', NOW).map(i => i.id),
    ['request', 'held', 'upcoming', 'done']);
});

test('soonest first is soonest first, and an unknown time sorts last either way', () => {
  const list = [
    iv({ id: 'late', scheduledTime: at(72) }),
    iv({ id: 'none', scheduledTime: null }),
    iv({ id: 'soon', scheduledTime: at(1) })
  ];
  assert.deepEqual(sortInterviews(list, 'soonest', NOW).map(i => i.id), ['soon', 'late', 'none']);
  assert.deepEqual(sortInterviews(list, 'latest', NOW).map(i => i.id), ['late', 'soon', 'none']);
});

test('sorting never mutates the list it was given', () => {
  const list = [iv({ id: 'b' }), iv({ id: 'a' })];
  sortInterviews(list, 'candidate', NOW);
  assert.equal(list[0].id, 'b');
});
