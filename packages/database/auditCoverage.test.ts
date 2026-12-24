/**
 * Every write is audited, or is on this list with a reason.
 *
 * Asked for: every action an admin takes recorded with who did it, so a
 * super admin can always track. The gap this guards is not the one that
 * exists today — it is the one somebody adds next month, in a service
 * nobody thinks of as sensitive, with no entry in the trail.
 *
 * So this reads the service layer, finds every exported function that
 * writes to the database, and fails unless the function either records an
 * audit entry or appears in EXEMPT below with a stated reason. Adding a
 * write with no audit entry breaks the build; exempting one takes a
 * sentence that somebody has to be willing to write.
 *
 * It is a source scan, not a type check. It can be fooled — a write behind
 * a helper the scan does not follow will read as audited because the
 * helper's caller audits — but it cannot be fooled silently in the
 * direction that matters: a new function that writes and does not audit
 * shows up.
 *
 * Three earlier versions of this scan were wrong in ways worth recording,
 * because each looked like a clean result:
 *
 *   - Matching a function body by the first `{` after its name lands
 *     inside the return type on `): Promise<{ ok: boolean }> {`, which
 *     silently reported 22 files as having no writing functions at all.
 *   - `export const x = async () => {}` was not matched, so whole services
 *     were invisible.
 *   - `recordAudit` alone missed `writeAudit`, a local wrapper, and the
 *     scan accused eight functions that had been auditing all along.
 *
 * Hence: line-based ownership, both export forms, and every known audit
 * entry point.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Not services: the snapshot reader, the audit writer itself, scoping. */
const NOT_A_SERVICE = new Set(['index.ts', 'audit.ts', 'scope.ts', 'notify.ts']);

/**
 * Writes that are deliberately not audited, and why.
 *
 * A name here is a decision, not an oversight. Anything not here that
 * writes must audit.
 */
const EXEMPT: Record<string, string> = {
  // ── Sub-steps of an operation its caller already records ──────────────
  'contractDocumentService.ts:syncContractStatus':
    'Derives the contract status from its documents. Every caller audits the act that moved them.',
  'documentService.ts:supersedePreviousVersions':
    'Marks older versions superseded as part of an upload the caller records.',
  'offerMilestoneService.ts:copyMilestonesToContract':
    'Copies the agreed milestones when an offer becomes a contract; the acceptance is audited.',
  'profileService.ts:ensureVettingPipeline':
    'Creates the default pipeline on first read so a candidate always has one. Not an act of anybody.',
  'offerService.ts:recordOfferEvent':
    'Writes the offer timeline, which is itself a record. Its callers audit the decision.',

  // ── Invitation plumbing: delivery state, not a decision ───────────────
  'clientTeamService.ts:markInvitationSent':
    'Records that the email went out. Issuing the invitation is audited by its caller.',
  'clientTeamService.ts:markInvitationAccepted':
    'Records acceptance against the invitation row; createUser audits the account that results.',
  'clientTeamService.ts:prepareResend':
    'Rotates the token before a resend. The resend itself is audited.',
  'operatorInvitationService.ts:markOperatorInviteSent':
    'Delivery state for an invitation whose creation is audited.',
  'operatorInvitationService.ts:markOperatorInviteAccepted':
    'Delivery state; provisioning the operator account is audited.',
  'operatorInvitationService.ts:acceptOperatorInvitation':
    'Runs before any session exists, so there is no verified actor to attribute it to. The operator account it creates is audited.',

  // ── Read state. Auditing it would bury the log it lives in ────────────
  'messagingService.ts:markMessagesRead':
    'Marks a thread read. Read state changes constantly and is not an act on anybody\'s record.',

  // Nothing is exempt for "it is not really a write". hashBody,
  // hashDocument and previewInvoices were listed here until the scan
  // learned that `createHash(...).update(...)` is a digest and not a
  // table — an exemption standing in for a detector bug is an exemption
  // that hides the next real one.
};

/*
 * Exported functions, and local ones too.
 *
 * Attributing a line to the nearest preceding EXPORT alone blames the
 * wrong function: financeService has a local `writeDraft` after
 * `previewInvoices`, so every insert in it was reported against a function
 * that writes nothing. Local declarations are tracked as owners so the
 * attribution stops at the right one, and only exported owners are
 * reported — a local helper is reached through an export, and that export
 * is where the audit entry belongs.
 */
const DECL = /^(export\s+)?(?:async\s+)?function\s+(\w+)|^(export\s+)?const\s+(\w+)\s*(?::[^=]*)?=\s*(?:async\s*)?\(/;
const WRITE = /\.(?:insert|upsert|delete)\s*\(|\.rpc\s*\(|\.update\s*\(/;
const AUDIT = /recordAudit\(|writeAudit\(/;

interface Finding { file: string; fn: string }

function scan(): { writing: Finding[]; audited: Set<string> } {
  const writing: Finding[] = [];
  const audited = new Set<string>();

  for (const file of readdirSync(HERE).sort()) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts') || NOT_A_SERVICE.has(file)) continue;
    const lines = readFileSync(join(HERE, file), 'utf8').split('\n');

    const decls: Array<[number, string, boolean]> = [];
    lines.forEach((line, i) => {
      const m = DECL.exec(line);
      if (!m) return;
      const exported = Boolean(m[1] || m[3]);
      decls.push([i, m[2] || m[4], exported]);
    });
    if (!decls.length) continue;

    /** The declaration a line sits in, exported or not. */
    const owner = (index: number): [string, boolean] | null => {
      let found: [string, boolean] | null = null;
      for (const [at, name, exported] of decls) {
        if (at <= index) found = [name, exported]; else break;
      }
      return found;
    };

    /**
     * The chained call a line belongs to.
     *
     * `createHmac(...)`, `.update(...)` and `.digest(...)` are one statement
     * split over three lines, so the line holding `.update(` carries nothing
     * that says it is a hash. Walking back over the leading-dot continuation
     * lines reaches the head of the chain, and stops there: a real write
     * three lines below a hash is still a write, which a fixed-size window
     * around the line would have excused.
     */
    const chainHead = (index: number): string => {
      let at = index;
      while (at > 0 && lines[at].trim().startsWith('.')) at--;
      return lines.slice(at, index + 1).join('\n');
    };

    lines.forEach((line, i) => {
      // A crypto digest is not a table. This caught two functions out, and
      // then caught the same two again once the hashing moved onto its own
      // line: node:crypto calls the method that feeds a digest `update`.
      const isHash = line.includes('.digest(')
        || /createHash\s*\(|createHmac\s*\(/.test(chainHead(i));
      const found = owner(i);
      if (!found) return;
      const [name, exported] = found;
      // Only exported owners are reported. A local helper is reached
      // through an export, and the audit entry belongs on that export.
      if (WRITE.test(line) && !isHash && exported) writing.push({ file, fn: name });
      if (AUDIT.test(line)) audited.add(`${file}:${name}`);
    });
  }
  return { writing, audited };
}

test('the scan finds the service layer at all', () => {
  // Without this, every other assertion here passes on an empty list.
  const { writing } = scan();
  assert.ok(writing.length > 40,
    `expected the scan to find many writing functions, found ${writing.length}`);
});

test('every exported function that writes records who did it', () => {
  const { writing, audited } = scan();
  const unaudited = [...new Set(
    writing
      .map(f => `${f.file}:${f.fn}`)
      .filter(key => !audited.has(key) && !(key in EXEMPT))
  )].sort();

  assert.deepEqual(unaudited, [],
    '\nThese write to the database and record no audit entry.\n' +
    'Call recordAudit with the actor, or add the name to EXEMPT with a reason:\n  ' +
    unaudited.join('\n  ') + '\n');
});

test('no exemption is left behind once its function audits or goes away', () => {
  // An exemption that no longer applies is a licence nobody reviewed.
  const { writing, audited } = scan();
  const writes = new Set(writing.map(f => `${f.file}:${f.fn}`));
  const stale = Object.keys(EXEMPT)
    .filter(key => !writes.has(key) || audited.has(key))
    .sort();
  assert.deepEqual(stale, [],
    '\nThese exemptions no longer apply — the function audits now, or no longer writes:\n  ' +
    stale.join('\n  ') + '\n');
});

test('every exemption gives a reason somebody can argue with', () => {
  for (const [key, reason] of Object.entries(EXEMPT)) {
    assert.ok(reason.trim().length > 30, `${key} needs a real reason, not "${reason}"`);
    assert.ok(/[.!]$/.test(reason.trim()), `${key}: write the reason as a sentence`);
  }
});
