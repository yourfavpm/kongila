/**
 * Reading the interview board.
 *
 * The five questions an operator opens this screen to answer, from the
 * brief, and what answers each one here:
 *
 *   What interviews do we have?          interviewMetrics
 *   Which need attention?                attentionGroups
 *   What is happening next?              sortInterviews('soonest')
 *   Which held but need a decision?      the 'evaluation' group
 *   What should I do now?                nextInterviewAction
 *
 * The stage vocabulary and the transitions are not redefined here. They
 * live in ./interviews.ts, which owns the only legal moves, so a board that
 * offers an action the service would refuse cannot be written by accident:
 * every action this file names comes from an event in that table.
 *
 * ── On attendance ────────────────────────────────────────────────────────
 *
 * `meetingState` deliberately reports a generated room and a held interview
 * as different things. Kongila builds a Jitsi room from the interview id
 * (generateMeetingLink in interviewService.ts) against MEETING_ROOM_HOST,
 * which defaults to the public meet.jit.si. That instance emits no webhooks
 * and exposes no attendance API, so there is no signal anywhere in this
 * platform that says anybody joined. A link means a room exists. Whether
 * the interview happened is something a person states, and
 * `attendance_status` records that as 'manually_confirmed'.
 *
 * Nothing here infers attendance from a link, from the time passing, or
 * from both. The brief asks for that distinction explicitly and it is the
 * easiest thing in this file to get wrong.
 *
 * The converse matters too, and was got wrong first time round: an
 * interview that has not happened yet has no attendance to be unconfirmed
 * about. `awaitingRecord` is the state where the question is live — its
 * time has passed and nobody has answered it — and only there should a
 * screen ask.
 *
 * Covered by interviewBoard.test.ts.
 */

import {
  normalizeInterviewStage, describeInterviewStage, interviewTransition
} from './interviews.ts';
import type { InterviewStage, InterviewEvent } from './interviews.ts';

const text = (value: unknown) => String(value ?? '').trim();
const lower = (value: unknown) => text(value).toLowerCase();

/** The instant an interview is set for, or null when it has no usable time. */
export function interviewTime(interview: any): number | null {
  const raw = interview?.scheduledTime || interview?.scheduled_time || interview?.confirmedSlot;
  const parsed = Date.parse(String(raw ?? ''));
  if (Number.isFinite(parsed)) return parsed;
  // A legacy row with only a wall clock and no zone. Its date alone is
  // enough to order a queue by, and ordering is all it is used for.
  const fallback = Date.parse(`${text(interview?.date)} ${text(interview?.time)}`);
  return Number.isFinite(fallback) ? fallback : null;
}

// ─── Where an interview sits on the board ────────────────────────────────────

export type Lane =
  | 'attention'      // somebody at Kongila has to move it
  | 'upcoming'       // agreed, in the future, nothing to do yet
  | 'evaluation'     // it happened, no decision recorded
  | 'completed'      // decided
  | 'closed';        // not going ahead, by any route

export interface Placement {
  lane: Lane;
  stage: InterviewStage;
  /** Why it is in this lane, in words an operator can check. */
  reason: string;
  /** Lower sorts first within the attention lane. */
  rank: number;
}

/**
 * Which lane an interview belongs in.
 *
 * `waitingOn: 'admin'` from the stage table is what puts something in the
 * attention lane, rather than a list of stages repeated here — so a stage
 * whose ownership changes moves lanes without this file being edited.
 */
export function placeInterview(interview: any, now: number = Date.now()): Placement {
  const stage = normalizeInterviewStage(interview?.status);
  const description = describeInterviewStage(stage, 'client');

  if (stage === 'completed') {
    return { lane: 'completed', stage, reason: 'Evaluation recorded.', rank: 9 };
  }
  if (stage === 'cancelled' || stage === 'expired'
    || stage === 'admin_declined' || stage === 'talent_declined') {
    return { lane: 'closed', stage, reason: description.label + '.', rank: 9 };
  }
  if (stage === 'no_show') {
    return { lane: 'attention', stage, reason: 'Recorded as a no-show. Decide what happens next.', rank: 3 };
  }
  if (stage === 'held') {
    return { lane: 'evaluation', stage, reason: 'Held. No evaluation recorded yet.', rank: 1 };
  }

  if (stage === 'confirmed') {
    const at = interviewTime(interview);
    // A confirmed interview whose time has passed and which nobody has
    // marked either way. Not "overdue" — no target was ever set — just
    // sitting in a state it cannot leave on its own.
    if (at !== null && at < now) {
      return {
        lane: 'attention', stage, rank: 2,
        reason: 'The time has passed and nobody has said whether it happened.'
      };
    }
    return { lane: 'upcoming', stage, reason: 'Agreed and in the diary.', rank: 8 };
  }

  if (description.waitingOn === 'admin') {
    return { lane: 'attention', stage, reason: description.detail || description.label, rank: 0 };
  }

  // With the candidate or with the client: real work in flight that nobody
  // here has to touch yet.
  return { lane: 'upcoming', stage, reason: description.label + '.', rank: 7 };
}

// ─── The numbers across the top ──────────────────────────────────────────────

export interface InterviewMetrics {
  total: number;
  attention: number;
  upcoming: number;
  evaluation: number;
  completed: number;
  closed: number;
  /** Agreed and happening today. A context figure, not a sixth lane. */
  today: number;
}

export function interviewMetrics(interviews: any[], now: number = Date.now()): InterviewMetrics {
  const counts: InterviewMetrics = {
    total: 0, attention: 0, upcoming: 0, evaluation: 0, completed: 0, closed: 0, today: 0
  };
  const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);

  for (const interview of interviews || []) {
    counts.total += 1;
    const { lane } = placeInterview(interview, now);
    counts[lane] += 1;
    const at = interviewTime(interview);
    if (at !== null && at >= startOfDay.getTime() && at <= endOfDay.getTime()
      && lane !== 'closed' && lane !== 'completed') {
      counts.today += 1;
    }
  }
  return counts;
}

// ─── What needs doing, grouped ───────────────────────────────────────────────

export interface AttentionGroup {
  key: string;
  label: string;
  /** What this group is, in a sentence. */
  detail: string;
  interviews: any[];
}

/**
 * The attention lane, split by what the operator would actually do.
 *
 * One list of nineteen things all marked "needs attention" is a list nobody
 * works through. These are the distinct jobs behind it, so each group has
 * one answer rather than nineteen.
 *
 * What is deliberately NOT here: a candidate's counter-offer. The stage
 * table in ./interviews.ts puts `talent_countered` with the client, because
 * the time on the table came from the candidate and operations accepting or
 * refusing it on the client's behalf would be deciding the client's own
 * interview for them. Operations can still put a third time forward, but it
 * is not work waiting on this desk, so it does not belong in a queue that
 * says it is.
 */
export function attentionGroups(interviews: any[], now: number = Date.now()): AttentionGroup[] {
  const of = (predicate: (stage: InterviewStage, interview: any) => boolean) =>
    (interviews || []).filter(interview => {
      const placed = placeInterview(interview, now);
      return placed.lane === 'attention' && predicate(placed.stage, interview);
    });

  const groups: AttentionGroup[] = [
    {
      key: 'requests',
      label: 'Requests to review',
      detail: 'A client has asked for an interview. Put it to the candidate, or turn it down.',
      interviews: of(stage => stage === 'client_requested' || stage === 'admin_reviewing')
    },
    {
      key: 'unconfirmed',
      label: 'Did these happen?',
      detail: 'Agreed, the time has passed, and nobody has marked them held or missed.',
      interviews: of(stage => stage === 'confirmed')
    },
    {
      key: 'no_show',
      label: 'No-shows to resolve',
      detail: 'Recorded as missed. Rebook, or close the interview out.',
      interviews: of(stage => stage === 'no_show')
    }
  ];

  return groups.filter(group => group.interviews.length > 0);
}

export function attentionCount(interviews: any[], now: number = Date.now()): number {
  return (interviews || []).filter(i => placeInterview(i, now).lane === 'attention').length;
}

// ─── The one thing to do now ─────────────────────────────────────────────────

export interface Action {
  key: string;
  label: string;
  /** The event in ./interviews.ts this action performs, where it maps to one. */
  event?: InterviewEvent;
  tone: 'primary' | 'secondary' | 'danger';
}

/**
 * The single primary action for an interview in its current state, plus the
 * secondary ones worth offering.
 *
 * The brief asks for one primary action per record rather than every button
 * on every card, and for actions that the record's state actually permits.
 * Each entry carrying an event means `interviewTransition` can be asked
 * whether the move is legal before the button is drawn.
 */
export function nextInterviewAction(interview: any, now: number = Date.now()): Action | null {
  const { lane, stage } = placeInterview(interview, now);
  if (lane === 'closed' || lane === 'completed') return null;

  switch (stage) {
    case 'client_requested':
    case 'admin_reviewing':
      return { key: 'send', label: 'Send to candidate', event: 'admin_sends_to_talent', tone: 'primary' };
    case 'talent_countered':
      return { key: 'send', label: 'Put a time forward', event: 'admin_sends_to_talent', tone: 'primary' };
    case 'confirmed':
      return interviewTime(interview) !== null && (interviewTime(interview) as number) < now
        ? { key: 'held', label: 'Mark as held', event: 'complete', tone: 'primary' }
        : { key: 'join', label: 'Join', tone: 'secondary' };
    case 'held':
      return { key: 'evaluate', label: 'Record evaluation', event: 'finalize_evaluation', tone: 'primary' };
    case 'no_show':
      return { key: 'close', label: 'Close out', tone: 'secondary' };
    default:
      return null;
  }
}

/**
 * Whether an action is legal for this interview, asked of the transition
 * table rather than decided here.
 *
 * `interviewTransition` answers with the stage the move lands on, or null
 * when the move is not permitted from where the interview is now.
 */
export function actionAllowed(interview: any, event: InterviewEvent): boolean {
  return interviewTransition(interview?.status, event) !== null;
}

// ─── The joining room ────────────────────────────────────────────────────────

export type MeetingState =
  | 'none'            // no link, and the interview is not agreed yet
  | 'missing'         // agreed, and still nowhere to join
  | 'ready'           // a room exists, and the interview is still to come
  | 'awaiting_record' // its time has passed and nobody has said what happened
  | 'held_confirmed'  // a person confirmed it took place
  | 'missed';         // recorded as a no-show

export interface Meeting {
  state: MeetingState;
  link: string | null;
  /** Plain words for the interface. Never claims attendance from a link. */
  label: string;
  /** True only when a person recorded it. There is no automatic signal. */
  attendanceConfirmed: boolean;
}

export function meetingState(interview: any, now: number = Date.now()): Meeting {
  const link = text(interview?.meetingLink || interview?.meeting_link) || null;
  const stage = normalizeInterviewStage(interview?.status);
  const attendance = lower(interview?.attendanceStatus || interview?.attendance_status);

  if (stage === 'no_show' || attendance.endsWith('no_show')) {
    return { state: 'missed', link, label: 'Recorded as missed', attendanceConfirmed: true };
  }
  if (stage === 'held' || stage === 'completed') {
    return {
      state: 'held_confirmed', link,
      // Said by a person, and labelled as such. The platform has no other
      // way of knowing, and a label that implies otherwise would be a claim
      // about something nobody measured.
      label: attendance === 'manually_confirmed' ? 'Confirmed held by operations' : 'Marked as held',
      attendanceConfirmed: true
    };
  }
  if (link) {
    // Only once the time has passed is there anything to confirm. Saying
    // "attendance not confirmed" against an interview that has not happened
    // yet reads as a problem with a record that is perfectly in order — it
    // was the first thing an operator asked about.
    const at = interviewTime(interview);
    if (at !== null && at < now) {
      return {
        state: 'awaiting_record', link,
        label: 'Not yet recorded', attendanceConfirmed: false
      };
    }
    return { state: 'ready', link, label: 'Room ready', attendanceConfirmed: false };
  }
  if (stage === 'confirmed') {
    return { state: 'missing', link: null, label: 'No joining link yet', attendanceConfirmed: false };
  }
  return { state: 'none', link: null, label: 'Not scheduled yet', attendanceConfirmed: false };
}

/**
 * Whether "did this happen?" is a live question for this interview.
 *
 * False for anything still in the future, and for anything already
 * answered. The attendance line on a screen should appear only when this
 * is true, or when an answer exists to show.
 */
export function awaitingAttendanceRecord(interview: any, now: number = Date.now()): boolean {
  return meetingState(interview, now).state === 'awaiting_record';
}

// ─── Filtering and sorting ───────────────────────────────────────────────────

export interface InterviewFilters {
  search: string;
  lane: string;
  stage: string;
  client: string;
}

export const EMPTY_INTERVIEW_FILTERS: InterviewFilters = {
  search: '', lane: '', stage: '', client: ''
};

export function hasInterviewFilters(filters: InterviewFilters): boolean {
  return Object.values(filters || {}).some(value => text(value) !== '');
}

export function matchesInterviewFilters(
  interview: any, filters: InterviewFilters, now: number = Date.now()
): boolean {
  const f = { ...EMPTY_INTERVIEW_FILTERS, ...(filters || {}) };
  const placed = placeInterview(interview, now);

  if (text(f.search)) {
    const needle = lower(f.search);
    const haystack = [
      interview?.title, interview?.talentName, interview?.talent_name,
      interview?.clientName, interview?.client_name, interview?.notes,
      // The request reference, because an operator holding one from a
      // client's email has nothing else to search by.
      interview?.requestId, interview?.request_id,
      describeInterviewStage(placed.stage, 'client').label
    ].map(lower).filter(Boolean);
    if (!haystack.some(value => value.includes(needle))) return false;
  }

  if (text(f.lane) && placed.lane !== f.lane) return false;
  if (text(f.stage) && placed.stage !== f.stage) return false;
  if (text(f.client) && text(interview?.clientId || interview?.client_id) !== f.client) return false;
  return true;
}

export type InterviewSort = 'board' | 'soonest' | 'latest' | 'candidate';

export function sortInterviews(
  interviews: any[], key: InterviewSort, now: number = Date.now()
): any[] {
  const list = [...(interviews || [])];
  const byName = (a: any, b: any) =>
    text(a?.talentName || a?.talent_name).localeCompare(text(b?.talentName || b?.talent_name));

  // A missing time sorts last whichever direction is asked for. An unknown
  // time is not evidence of being soon, and not evidence of being far off.
  const by = (direction: 1 | -1) => (a: any, b: any) => {
    const at = interviewTime(a), bt = interviewTime(b);
    if (at === null && bt === null) return byName(a, b);
    if (at === null) return 1;
    if (bt === null) return -1;
    return (at - bt) * direction;
  };

  switch (key) {
    case 'soonest': return list.sort(by(1));
    case 'latest': return list.sort(by(-1));
    case 'candidate': return list.sort(byName);
    case 'board':
    default:
      return list.sort((a, b) => {
        const pa = placeInterview(a, now), pb = placeInterview(b, now);
        if (pa.rank !== pb.rank) return pa.rank - pb.rank;
        return by(1)(a, b);
      });
  }
}
