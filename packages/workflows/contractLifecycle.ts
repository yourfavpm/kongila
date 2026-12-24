/**
 * Where a contract has got to, as one state.
 *
 * Two facts already exist and neither is the whole answer. `statusOf` in
 * contractUploads.ts says where each party's document is; `contracts.status`
 * says what the contract row thinks it is. An operator opening the Contracts
 * page wants one word per row, and until now there was nowhere that word
 * came from — so the page showed `contracts.status`, which is `pending` for
 * everything from "nothing attached" to "waiting on one signature".
 *
 * This derives that word from both. It is the brief's Part 5 table:
 *
 *   client      candidate    overall
 *   not sent    not sent     preparation
 *   sent        not sent     awaiting_signatures
 *   returned    sent         partially_executed
 *   approved    returned     pending_review
 *   approved    approved     ready_for_invoice (or invoiced, active, ended)
 *
 * Derived, never stored. A stored overall status is a fourth thing that can
 * disagree with the three it was derived from, and the document states are
 * already derived from their files for the same reason.
 *
 * This file imports nothing but the document states it builds on, so it can
 * be tested without a database.
 */

import {
  statusOf,
  type UploadAudience,
  type UploadStatus,
  type UploadedDocument
} from './contractUploads.ts';

export const CONTRACT_STATES = [
  'preparation',
  'awaiting_signatures',
  'partially_executed',
  'pending_review',
  'ready_for_invoice',
  'invoiced',
  'active',
  'ended',
  'terminated'
] as const;

export type ContractState = typeof CONTRACT_STATES[number];

const STATE_LABELS: Record<ContractState, string> = {
  preparation: 'Preparation',
  awaiting_signatures: 'Awaiting signatures',
  partially_executed: 'Partially executed',
  pending_review: 'Pending review',
  ready_for_invoice: 'Ready for invoice',
  invoiced: 'Invoiced',
  active: 'Active',
  ended: 'Ended',
  terminated: 'Terminated'
};

export function describeContractState(state: ContractState): string {
  return STATE_LABELS[state] || state;
}

/**
 * The states a contract has left behind, so the lifecycle tracker can show
 * progress without each step having to work it out.
 */
export const LIFECYCLE_STEPS = [
  'preparation',
  'awaiting_signatures',
  'partially_executed',
  'pending_review',
  'ready_for_invoice',
  'invoiced',
  'active'
] as const;

export interface ContractStateInput {
  /** `contracts.status`, which governs once a contract is live or over. */
  rowStatus?: string | null;
  documents?: UploadedDocument[] | null;
  /** True when an invoice already exists against this contract. */
  invoiced?: boolean;
}

function documentsByAudience(
  documents?: UploadedDocument[] | null
): Map<UploadAudience, UploadStatus> {
  const map = new Map<UploadAudience, UploadStatus>();
  for (const audience of ['client', 'talent'] as UploadAudience[]) {
    const row = (documents || []).find(d => d?.audience === audience);
    map.set(audience, statusOf(row));
  }
  return map;
}

/**
 * The one word for this contract.
 *
 * The row status wins for the three states that are facts about the
 * engagement rather than about paperwork. A contract that has ended has
 * ended whatever its documents say, and a terminated one is not "ready for
 * invoice" because both copies happen to be approved.
 */
export function contractState(input: ContractStateInput): ContractState {
  const row = String(input.rowStatus || '').trim().toLowerCase();
  if (row === 'terminated') return 'terminated';
  if (row === 'ended' || row === 'closed') return 'ended';
  if (row === 'active') return 'active';

  const byAudience = documentsByAudience(input.documents);
  const states = Array.from(byAudience.values());

  const approved = states.filter(s => s === 'approved').length;
  const returned = states.filter(s => s === 'returned').length;
  // A rejected copy is waiting on the party again, same as one just sent.
  const withParty = states.filter(s => s === 'sent' || s === 'rejected').length;

  if (approved === 2) return input.invoiced ? 'invoiced' : 'ready_for_invoice';

  // Anything sitting unreviewed outranks the rest: it is the only state
  // where the next move belongs to an operator rather than to a party.
  if (returned > 0) return 'pending_review';

  // One side done, the other still out.
  if (approved === 1) return 'partially_executed';

  if (withParty > 0) return 'awaiting_signatures';

  return 'preparation';
}

/**
 * Whose move it is, in words an operator can act on.
 *
 * `whatIsOutstanding` in contractUploads.ts says who is being waited on.
 * This says what the person reading the screen should do about it, which is
 * a different question and the one a worklist has to answer.
 */
export function nextStepFor(input: ContractStateInput): string {
  const state = contractState(input);
  const byAudience = documentsByAudience(input.documents);

  const naming: Record<UploadAudience, string> = {
    client: 'the client',
    talent: 'the candidate'
  };

  switch (state) {
    case 'preparation': {
      const missing = (['client', 'talent'] as UploadAudience[])
        .filter(a => byAudience.get(a) === 'awaiting_upload')
        .map(a => naming[a]);
      if (missing.length === 2) return 'Attach both contracts';
      if (missing.length === 1) return `Attach the contract for ${missing[0]}`;
      return 'Send the contracts';
    }

    case 'awaiting_signatures':
    case 'partially_executed': {
      const ready = (['client', 'talent'] as UploadAudience[])
        .filter(a => byAudience.get(a) === 'ready_to_send')
        .map(a => naming[a]);
      if (ready.length > 0) return `Send the contract to ${ready.join(' and ')}`;

      const waiting = (['client', 'talent'] as UploadAudience[])
        .filter(a => byAudience.get(a) === 'sent' || byAudience.get(a) === 'rejected')
        .map(a => naming[a]);
      if (waiting.length > 0) return `Waiting on a signed copy from ${waiting.join(' and ')}`;

      const notAttached = (['client', 'talent'] as UploadAudience[])
        .filter(a => byAudience.get(a) === 'awaiting_upload')
        .map(a => naming[a]);
      if (notAttached.length > 0) return `Attach the contract for ${notAttached[0]}`;
      return 'Nothing to do';
    }

    case 'pending_review': {
      const toReview = (['client', 'talent'] as UploadAudience[])
        .filter(a => byAudience.get(a) === 'returned')
        .map(a => naming[a]);
      return `Review the signed copy from ${toReview.join(' and ')}`;
    }

    case 'ready_for_invoice':
      return 'Generate the invoice';

    case 'invoiced':
      return 'Activate the contract';

    case 'active':
      return 'Nothing to do';

    case 'ended':
    case 'terminated':
      return 'Nothing to do';
  }
}

/**
 * Whether an invoice may be raised.
 *
 * Both parties approved, and not already invoiced. The server enforces this
 * independently in manualInvoiceService — it refuses a contract that is not
 * executed — so this is what the screen uses to explain itself rather than
 * what stops anybody.
 */
export function canGenerateInvoice(input: ContractStateInput): boolean {
  return contractState(input) === 'ready_for_invoice';
}

/** Why the invoice button is unavailable, naming the party still outstanding. */
export function invoiceBlockedReason(input: ContractStateInput): string | null {
  const state = contractState(input);
  if (state === 'ready_for_invoice') return null;
  if (state === 'invoiced') return 'An invoice already exists for this contract.';
  if (state === 'active') return 'This contract is already active.';
  if (state === 'ended') return 'This contract has ended.';
  if (state === 'terminated') return 'This contract was terminated.';

  const byAudience = documentsByAudience(input.documents);
  const outstanding = (['client', 'talent'] as UploadAudience[])
    .filter(a => byAudience.get(a) !== 'approved')
    .map(a => (a === 'client' ? 'client' : 'candidate'));

  if (outstanding.length === 0) return null;
  const who = outstanding.length === 2
    ? 'both the client and candidate contracts have'
    : `the ${outstanding[0]} contract has`;

  return `Invoice generation becomes available once ${who} been approved.`;
}

/** How far along, for the lifecycle tracker. -1 before it starts. */
export function lifecycleIndex(input: ContractStateInput): number {
  const state = contractState(input);
  if (state === 'ended' || state === 'terminated') return LIFECYCLE_STEPS.length;
  return (LIFECYCLE_STEPS as readonly string[]).indexOf(state);
}

/** Which overview filter a contract belongs under. */
export function matchesFilter(input: ContractStateInput, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  if (filter === 'open') {
    const state = contractState(input);
    return state !== 'ended' && state !== 'terminated';
  }
  return contractState(input) === filter;
}

/** The counts the overview puts at the top, from the contracts themselves. */
export function stateCounts(rows: ContractStateInput[]): Record<string, number> {
  const counts: Record<string, number> = { all: (rows || []).length };
  for (const state of CONTRACT_STATES) counts[state] = 0;
  for (const row of rows || []) counts[contractState(row)] += 1;
  return counts;
}
