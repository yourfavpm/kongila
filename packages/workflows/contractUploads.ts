/**
 * Contracts that are uploaded rather than generated.
 *
 * The wording of a contract is settled between people, in a document, before
 * anything reaches this product. Asking the product to assemble it from merge
 * fields was solving a problem the business does not have yet, and it put a
 * template manager between an operator and the thing they actually wanted to
 * do: send this file to that person and find out whether they signed it.
 *
 * So each party's contract is a file an operator uploads, sends, and then
 * receives back signed. Five states, in the order they happen:
 *
 *   awaiting_upload  nothing has been attached yet
 *   ready_to_send    a file is attached; the party cannot see it
 *   sent             the party has it and can download and return it
 *   returned         the party has uploaded a signed copy, unchecked
 *   approved         an operator has looked at the signed copy and accepted it
 *
 * plus `rejected`, which is a returned copy sent back for another go, and
 * `void`, which is a document withdrawn.
 *
 * A contract is executed when both parties' documents are approved, and only
 * then does it appear in the contracts table or earn an invoice.
 *
 * This file imports nothing, so it can be tested on its own.
 */

export const UPLOAD_AUDIENCES = ['client', 'talent'] as const;
export type UploadAudience = typeof UPLOAD_AUDIENCES[number];

export const UPLOAD_STATUSES = [
  'awaiting_upload',
  'ready_to_send',
  'sent',
  'returned',
  'approved',
  'rejected',
  'void'
] as const;

export type UploadStatus = typeof UPLOAD_STATUSES[number];

export interface UploadedDocument {
  audience: UploadAudience;
  status?: UploadStatus | string | null;
  issuedFileUrl?: string | null;
  issuedFileName?: string | null;
  signedFileUrl?: string | null;
  signedFileName?: string | null;
  issuedAt?: string | null;
  sentAt?: string | null;
  returnedAt?: string | null;
  approvedAt?: string | null;
  rejectionReason?: string | null;
  reminderCount?: number | null;
}

/**
 * The state a row is in, worked out from what is on it.
 *
 * Derived rather than trusted, because the status column and the files can
 * disagree: a row marked `ready_to_send` with nothing attached is a row
 * somebody cleared the file from, and treating it as ready would send an
 * empty email.
 */
export function statusOf(document?: UploadedDocument | null): UploadStatus {
  if (!document) return 'awaiting_upload';

  const stored = String(document.status || '').trim().toLowerCase();
  if (stored === 'void' || stored === 'rejected') return stored as UploadStatus;
  if (stored === 'approved' && document.signedFileUrl) return 'approved';
  if (document.signedFileUrl) return 'returned';
  if (!document.issuedFileUrl) return 'awaiting_upload';
  if (document.sentAt) return 'sent';
  return 'ready_to_send';
}

const LABELS: Record<UploadStatus, string> = {
  awaiting_upload: 'No contract attached',
  ready_to_send: 'Ready to send',
  sent: 'Sent, waiting for the signed copy',
  returned: 'Signed copy received, waiting on you',
  approved: 'Approved',
  rejected: 'Sent back for another copy',
  void: 'Withdrawn'
};

/** The state in the words an operator would use. */
export function describeStatus(status: UploadStatus): string {
  return LABELS[status] || status;
}

export const UPLOAD_TRANSITIONS: Record<UploadStatus, UploadStatus[]> = {
  // Attaching a file is what makes it ready. Withdrawing before anything is
  // attached is allowed, because an offer can fall through at any point.
  awaiting_upload: ['ready_to_send', 'void'],
  // The file can be swapped for a better one right up until it is sent.
  ready_to_send: ['ready_to_send', 'sent', 'awaiting_upload', 'void'],
  // A party returns a copy; an operator can also re-send a corrected file,
  // which puts it back to ready rather than leaving a stale one out there.
  sent: ['returned', 'ready_to_send', 'sent', 'void'],
  // Checked and accepted, or sent back.
  returned: ['approved', 'rejected', 'void'],
  // Final. A change to the terms means a new contract, not an edit to this.
  approved: [],
  // The party has another go, so they need the document again.
  rejected: ['returned', 'ready_to_send', 'sent', 'void'],
  void: []
};

export interface UploadTransition {
  ok: boolean;
  status?: UploadStatus;
  error?: string;
}

/** Checks a state change, with a reason a person can read. */
export function uploadTransition(
  from: UploadStatus | string | null | undefined,
  to: UploadStatus | string | null | undefined
): UploadTransition {
  const current = String(from || 'awaiting_upload').toLowerCase() as UploadStatus;
  const next = String(to || '').toLowerCase() as UploadStatus;

  if (!(UPLOAD_STATUSES as readonly string[]).includes(next)) {
    return { ok: false, error: `"${to}" is not a state a contract document can be in.` };
  }
  if (!(UPLOAD_STATUSES as readonly string[]).includes(current)) {
    return { ok: false, error: `"${from}" is not a state a contract document can be in.` };
  }

  if (!UPLOAD_TRANSITIONS[current].includes(next)) {
    if (current === 'approved') {
      return { ok: false, error: 'That document is approved. Issue a new contract to change it.' };
    }
    if (current === 'void') {
      return { ok: false, error: 'That document has been withdrawn.' };
    }
    if (next === 'sent' && current === 'awaiting_upload') {
      return { ok: false, error: 'Attach the contract before sending it.' };
    }
    if (next === 'approved') {
      return { ok: false, error: 'There is no signed copy to approve yet.' };
    }
    return { ok: false, error: `A document that is ${describeStatus(current).toLowerCase()} cannot become ${next.replace(/_/g, ' ')}.` };
  }

  return { ok: true, status: next };
}

/** Whether the party can see and download their document. */
export function partyCanSee(document?: UploadedDocument | null): boolean {
  const status = statusOf(document);
  return status === 'sent' || status === 'returned' || status === 'approved' || status === 'rejected';
}

/** Whether the party can still upload a signed copy. */
export function partyCanReturn(document?: UploadedDocument | null): boolean {
  const status = statusOf(document);
  return status === 'sent' || status === 'rejected';
}

/**
 * Whether both parties are done.
 *
 * Both, always. A contract where the client has signed and the candidate has
 * not is not a contract anybody can work under, and the whole point of the
 * contracts table holding only executed ones is that an operator looking at
 * it does not have to check.
 */
export function isExecuted(documents: UploadedDocument[]): boolean {
  const byAudience = new Map<string, UploadedDocument>();
  for (const row of documents || []) {
    if (row?.audience) byAudience.set(String(row.audience), row);
  }

  if (byAudience.size < 2) return false;
  return (['client', 'talent'] as UploadAudience[])
    .every(audience => statusOf(byAudience.get(audience)) === 'approved');
}

/**
 * What the contract as a whole is waiting on, in one line.
 *
 * Written for the operator who opens an offer three weeks later and wants to
 * know, without reading two rows, whose desk it is sitting on.
 */
export function whatIsOutstanding(documents: UploadedDocument[]): string | null {
  const byAudience = new Map<string, UploadedDocument>();
  for (const row of documents || []) {
    if (row?.audience) byAudience.set(String(row.audience), row);
  }

  const waiting: string[] = [];

  for (const [audience, who] of [['client', 'the client'], ['talent', 'the candidate']] as const) {
    const row = byAudience.get(audience);
    const status = statusOf(row);

    if (status === 'approved' || status === 'void') continue;
    if (status === 'awaiting_upload') waiting.push(`${who}'s contract has not been attached`);
    else if (status === 'ready_to_send') waiting.push(`${who}'s contract is attached but not sent`);
    else if (status === 'sent') waiting.push(`${who} has not returned a signed copy`);
    else if (status === 'returned') waiting.push(`${who}'s signed copy is waiting to be approved`);
    else if (status === 'rejected') waiting.push(`${who} has been asked for another copy`);
  }

  if (waiting.length === 0) return null;
  if (waiting.length === 1) return waiting[0];
  return `${waiting[0]}, and ${waiting[1]}`;
}

/**
 * What an operator should do next, if anything.
 *
 * One action, named for the job rather than for the state machine. Returning
 * null means the ball is in somebody else's court, which is itself worth
 * saying on screen rather than showing a disabled button.
 */
export function nextAction(document?: UploadedDocument | null): { action: string; label: string } | null {
  switch (statusOf(document)) {
    case 'awaiting_upload': return { action: 'upload', label: 'Attach the contract' };
    case 'ready_to_send': return { action: 'send', label: 'Send it' };
    case 'returned': return { action: 'approve', label: 'Approve the signed copy' };
    case 'sent': return { action: 'remind', label: 'Chase it' };
    case 'rejected': return { action: 'remind', label: 'Chase the new copy' };
    default: return null;
  }
}

/** How long a document has sat with a party, in whole days. */
export function daysWithParty(document: UploadedDocument, asOf: Date = new Date()): number | null {
  const status = statusOf(document);
  if (status !== 'sent' && status !== 'rejected') return null;
  if (!document.sentAt) return null;

  const sent = new Date(document.sentAt).getTime();
  if (!Number.isFinite(sent)) return null;
  return Math.max(0, Math.floor((asOf.getTime() - sent) / 86400000));
}
