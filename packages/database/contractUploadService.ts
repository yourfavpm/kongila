/**
 * Contracts as uploaded documents.
 *
 * An operator uploads the contract each party is to sign, sends it, and the
 * party returns a signed copy as a file. There is no template, no merge
 * field and no generated wording in this path: the document is settled
 * between people before it reaches the product, which is how the business
 * actually works today.
 *
 * A contract row exists from the moment the flow starts, so the engagement,
 * invoicing and payroll machinery downstream is unchanged. What differs is
 * that it sits at `pending` and does not appear in the contracts table until
 * both parties' documents are approved.
 *
 * The lifecycle rules live in `@kongila/workflows/contractUploads`, which
 * imports nothing and is tested on its own. This is the part that talks to
 * the database and sends the email.
 */

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';
import { recordAudit } from './audit';
import { notifyUsers, notifyAccountManagers, clientPortalUrl, talentPortalUrl, adminPortalUrl } from './notify';
import { parseStorageUrl } from './signedUrls';
import { storedFileProblem } from './storagePaths';
import { complianceGate } from './signatureService';
import { ownFoldersFor } from './uploadService';
import {
  statusOf,
  uploadTransition,
  partyCanSee,
  partyCanReturn,
  isExecuted,
  whatIsOutstanding,
  nextAction,
  daysWithParty,
  describeStatus,
  contractState,
  describeContractState,
  nextStepFor,
  canGenerateInvoice,
  invoiceBlockedReason,
  stateCounts,
  serviceLineOf,
  offerHeadlineAmount,
  type UploadAudience,
  type UploadedDocument
} from '@kongila/workflows';

/**
 * What the headline figure on this contract means.
 *
 * A separate column from rate_type, which can only be Hourly or Monthly and
 * is compared against those strings elsewhere. Without this, a project fee
 * and an annual salary are both recorded as monthly rates.
 */
function basisFor(line: string | null, offer: any): string {
  if (line === 'placement') return offer?.annual_salary ? 'annual' : 'monthly';
  if (line === 'project') return 'project_fee';
  if (line === 'managed_workforce') return 'per_seat';
  const period = String(offer?.payment_period || 'monthly').toLowerCase();
  return ['hourly', 'daily', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'annual']
    .includes(period) ? period : 'monthly';
}

export interface UploadContractResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): UploadContractResult {
  return { ok: false, status, error };
}

function missingSchema(error: any): boolean {
  const message = String(error?.message || '');
  return /does not exist/i.test(message)
    || /schema cache/i.test(message)
    || error?.code === '42P01'
    || error?.code === '42703';
}

/** How long a download link is good for. Long enough to read, short enough to expire. */
const DOWNLOAD_TTL_SECONDS = 60 * 30;

function toDocument(row: any): UploadedDocument & Record<string, any> {
  return {
    id: String(row.id),
    contractId: String(row.contract_id),
    audience: String(row.audience) as UploadAudience,
    status: row.status,
    issuedFileUrl: row.issued_file_url || null,
    issuedFileName: row.issued_file_name || null,
    issuedFileSize: row.issued_file_size == null ? null : Number(row.issued_file_size),
    issuedAt: row.issued_at || null,
    sentAt: row.sent_at || null,
    signedFileUrl: row.signed_file_url || null,
    signedFileName: row.signed_file_name || null,
    signedFileSize: row.signed_file_size == null ? null : Number(row.signed_file_size),
    returnedAt: row.returned_at || null,
    approvedAt: row.approved_at || null,
    approvedBy: row.approved_by || null,
    rejectionReason: row.rejection_reason || null,
    reminderCount: Number(row.reminder_count || 0),
    remindedAt: row.reminded_at || null
  };
}

/**
 * A short-lived link to one stored file.
 *
 * Issued per request to the party entitled to it, rather than storing a
 * public URL anywhere. A contract is not a thing that should be readable by
 * anyone who ends up with the link.
 */
async function downloadLink(storedUrl?: string | null): Promise<string | null> {
  if (!storedUrl) return null;
  const parsed = parseStorageUrl(storedUrl);
  if (!parsed) return storedUrl;

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage
      .from(parsed.bucket)
      .createSignedUrl(parsed.path, DOWNLOAD_TTL_SECONDS);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

/** The contract, the offer behind it, and the people on both sides. */
async function loadContext(contractId: string) {
  const supabase = getSupabaseClient();

  const { data: contract } = await supabase
    .from('contracts').select('*').eq('id', String(contractId)).maybeSingle();
  if (!contract) return null;

  const [{ data: talent }, { data: client }] = await Promise.all([
    supabase.from('talent_profiles').select('id, user_id, full_name, email')
      .eq('id', contract.talent_id).maybeSingle(),
    supabase.from('users').select('id, name, email').eq('id', contract.client_id).maybeSingle()
  ]);

  return { contract, talent, client };
}

// ─── Starting the flow ───────────────────────────────────────────────────────

/**
 * Opens the contract flow for an accepted offer.
 *
 * Creates the contract row and the two empty documents. Deliberately
 * separate from uploading anything: an operator opens it when the offer is
 * accepted, and the documents arrive when legal has them, which is often a
 * different day.
 *
 * Safe to call again. An offer that already has a contract returns it rather
 * than making a second one, because two contracts for one offer is the kind
 * of mess that is discovered at invoicing.
 */
export async function startContractForOffer(
  actor: Actor,
  input: { offerId: string }
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only Kongila opens a contract.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('contracts.manage')) return fail(403, 'Your role cannot open a contract.');
  if (!input.offerId) return fail(400, 'Which offer?');

  const supabase = getSupabaseClient();

  const { data: offer } = await supabase
    .from('offers').select('*').eq('id', String(input.offerId)).maybeSingle();
  if (!offer) return fail(404, 'That offer does not exist.');

  const status = String(offer.status || '').toLowerCase();
  if (!['accepted', 'contract_active'].includes(status)) {
    return fail(409, status === 'sent_to_talent'
      ? 'The candidate has not accepted this offer yet.'
      : `An offer that is ${status.replace(/_/g, ' ')} has no contract to prepare.`);
  }

  const { data: existing } = await supabase
    .from('contracts').select('*').eq('offer_id', String(input.offerId)).maybeSingle();

  const now = new Date().toISOString();
  let contract = existing;

  if (!contract) {
    /**
     * The contract carries what was agreed, not a flattened version of it.
     *
     * This used to put `proposed_rate_usd` into rate_amount and
     * monthly_rate_usd, label it Monthly, and hardcode the currency to USD.
     * That is right for one of the four service lines and destroys the
     * other three at the moment of acceptance: a direct hire's annual
     * salary was not carried at all, a project's fee became a monthly rate,
     * and a managed workforce's seat count vanished.
     *
     * `rate_type` stays inside its existing CHECK of Hourly or Monthly,
     * because things downstream compare against those two strings. The true
     * basis goes in rate_basis.
     */
    const line = serviceLineOf(offer.service_type);
    const headline = offerHeadlineAmount(offer);
    const hourly = String(offer.payment_period || '').toLowerCase() === 'hourly';

    const row: Record<string, any> = {
      offer_id: offer.id,
      client_id: offer.client_id,
      talent_id: offer.talent_id,
      service_type: offer.service_type,
      role_title: offer.role_title,
      status: 'pending',

      // ── Money ──────────────────────────────────────────────────────
      currency: headline.currency,
      rate_type: hourly ? 'Hourly' : 'Monthly',
      rate_basis: basisFor(line, offer),
      rate_amount: headline.amount,
      // Only a line that is genuinely billed monthly gets a monthly rate.
      // Writing a project fee here is how a 48,000 project became 48,000 a
      // month on the invoice run.
      monthly_rate_usd:
        line === 'outsourcing' && !hourly ? Number(offer.proposed_rate_usd) || null : null,
      hourly_rate_usd: hourly ? Number(offer.proposed_rate_usd) || null : null,
      annual_salary: line === 'placement' ? Number(offer.annual_salary) || null : null,
      project_fee_usd: line === 'project'
        ? Number(offer.project_fee_usd ?? offer.proposed_rate_usd) || null
        : null,
      seats: line === 'managed_workforce' ? Number(offer.seats) || null : null,
      payment_period: offer.payment_period || null,
      payment_due_day: offer.payment_due_day || null,

      // ── The engagement, as the client described it ─────────────────
      start_date: offer.proposed_start_date || null,
      end_date: offer.proposed_end_date || null,
      department: offer.department || null,
      reporting_to: offer.reporting_to || null,
      work_arrangement: offer.work_arrangement || null,
      work_location: offer.work_location || null,
      time_zone: offer.time_zone || null,
      working_hours: offer.working_hours || null,
      hours_per_week: offer.hours_per_week || null,
      engagement_description: offer.engagement_description || null,
      responsibilities: offer.responsibilities || null,
      scope_of_work: offer.scope_of_work || null,
      deliverables: offer.deliverables || null,
      coverage_requirements: offer.coverage_requirements || null,
      probation_months: offer.probation_months || null,
      benefits: offer.benefits || null,
      special_instructions: offer.special_instructions || null,

      entry_point: 'offer',
      auto_generated: false,
      document_source: 'upload'
      // Not created_at. The contracts table has never had that column, and
      // naming it in an insert fails the whole statement — so opening a
      // contract from an accepted offer would have failed on any database
      // where it is genuinely absent. If a later migration adds it with a
      // default, omitting it here is still right.
    };

    const { data: created, error } = await supabase
      .from('contracts').insert(row).select('*').maybeSingle();

    if (error) {
      /**
       * A column this database does not have yet.
       *
       * Postgres fails the whole insert on the first unknown column, so a
       * deploy landing ahead of its migration would refuse to open any
       * contract at all. Drop the columns the 2026-12-17b migration adds
       * and keep the contract: an engagement that exists with fewer fields
       * recorded is recoverable, and one that was never opened because a
       * column was missing is a hire that silently stalls.
       */
      const unknownColumn = /column .* does not exist|document_source/i.test(String(error.message));
      if (unknownColumn) {
        const fallback: Record<string, any> = { ...row };
        for (const column of [
          'document_source', 'currency', 'rate_basis', 'annual_salary', 'project_fee_usd',
          'seats', 'role_title', 'department', 'reporting_to', 'work_arrangement',
          'work_location', 'time_zone', 'working_hours', 'hours_per_week',
          'engagement_description', 'responsibilities', 'scope_of_work', 'deliverables',
          'coverage_requirements', 'probation_months', 'benefits', 'special_instructions'
        ]) delete fallback[column];

        const retried = await supabase.from('contracts').insert(fallback).select('*').maybeSingle();
        if (retried.error) return fail(500, `That contract was not opened: ${retried.error.message}`);
        contract = retried.data;
        console.warn('[contracts] opened without the offer terms: run the 2026-12-17b migration.');
      } else {
        return fail(500, `That contract was not opened: ${error.message}`);
      }
    } else {
      contract = created;
    }
  }

  if (!contract) return fail(500, 'That contract was not opened.');

  // The two documents, empty. One per party, created together so neither can
  // be forgotten, and left at awaiting_upload until somebody attaches a file.
  const { data: documents, error: readError } = await supabase
    .from('contract_documents').select('audience').eq('contract_id', contract.id);

  if (readError && missingSchema(readError)) {
    return fail(503, 'This database has no contract_documents table yet. '
      + 'Run the 2026-11-20b and 2026-12-01 migrations.');
  }

  const have = new Set((documents || []).map((row: any) => String(row.audience)));
  const missing = (['client', 'talent'] as UploadAudience[]).filter(audience => !have.has(audience));

  if (missing.length > 0) {
    const { error } = await supabase.from('contract_documents').insert(
      missing.map(audience => ({
        contract_id: contract.id,
        audience,
        status: 'draft',
        created_at: now,
        updated_at: now
      })));
    if (error) return fail(500, `The contract documents were not created: ${error.message}`);
  }

  await recordAudit(actor, {
    action: existing ? 'Open Contract (existing)' : 'Open Contract',
    details: `Contract opened for offer ${input.offerId} (${offer.role_title || 'role'}).`,
    entityType: 'contract',
    entityId: String(contract.id)
  });

  return { ok: true, status: existing ? 200 : 201, data: { contract, created: !existing } };
}

// ─── Reading where things are ────────────────────────────────────────────────

/**
 * Both documents on a contract, with what to do next.
 *
 * An operator sees both and the files on them. A party sees only their own,
 * and only once it has been sent to them: a contract sitting in draft is not
 * something the other side should know exists.
 */
/**
 * Operators who may read contract documents: those who work contracts, or
 * whose role has the Contracts tab. Both documents carry the commercial
 * terms and each party's signature, so "any operator" was too wide.
 */
function canSeeContracts(actor: Actor): boolean {
  const held = Array.isArray(actor?.permissions) ? actor.permissions : [];
  return held.includes('contracts.manage') || held.includes('view:contracts');
}

export async function getContractUploads(
  actor: Actor,
  contractId: string
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (!contractId) return fail(400, 'Which contract?');

  const context = await loadContext(contractId);
  if (!context) return fail(404, 'That contract does not exist.');

  const { contract, talent } = context;
  const isTalent = String(contract.talent_id) === String(actor.talentProfileId || actor.userId)
    || (talent?.user_id && String(talent.user_id) === String(actor.userId));
  const isClient = String(contract.client_id) === String(actor.userId);

  if (actor.kind !== 'admin' && !isTalent && !isClient) {
    return fail(403, 'That contract is not yours.');
  }
  if (actor.kind === 'admin' && !canSeeContracts(actor)) {
    return fail(403, 'Your role cannot see contracts.');
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('contract_documents').select('*').eq('contract_id', String(contractId));

  if (error) {
    if (missingSchema(error)) {
      return {
        ok: true, status: 200, data: { contractId, documents: [], outstanding: null, executed: false },
        warnings: ['Contract documents are not set up on this database yet. '
          + 'Run the 2026-11-20b and 2026-12-01 migrations.']
      };
    }
    return fail(500, error.message);
  }

  const all = (data || []).map(toDocument);
  const mine: UploadAudience = isTalent ? 'talent' : 'client';
  const visible = actor.kind === 'admin'
    ? all
    : all.filter((row: any) => row.audience === mine && partyCanSee(row));

  // Signed download links, only for the documents this caller may open.
  const withLinks = await Promise.all(visible.map(async (row: any) => ({
    ...row,
    // Never hand out the stored URL itself: it is a path, and a path is a
    // thing people paste to each other.
    issuedFileUrl: undefined,
    signedFileUrl: undefined,
    issuedDownloadUrl: await downloadLink(row.issuedFileUrl),
    signedDownloadUrl: actor.kind === 'admin' || row.audience === mine
      ? await downloadLink(row.signedFileUrl)
      : null,
    state: statusOf(row),
    stateLabel: describeStatus(statusOf(row)),
    canReturn: actor.kind !== 'admin' && partyCanReturn(row),
    daysWithParty: daysWithParty(row),
    nextAction: actor.kind === 'admin' ? nextAction(row) : null
  })));

  return {
    ok: true,
    status: 200,
    data: {
      contractId: String(contractId),
      roleTitle: contract.role_title,
      serviceType: contract.service_type,
      startDate: contract.start_date,
      documents: withLinks,
      outstanding: actor.kind === 'admin' ? whatIsOutstanding(all) : null,
      executed: isExecuted(all),
      executedAt: contract.executed_at || null
    }
  };
}

// ─── Attaching and sending ───────────────────────────────────────────────────

/**
 * Attaches the contract an operator has uploaded.
 *
 * Takes the stored URL the upload returned rather than the file itself: the
 * browser uploads straight to storage with a signed URL, so the file never
 * passes through here.
 */
export async function attachContractFile(
  actor: Actor,
  input: {
    contractId: string;
    audience: UploadAudience;
    fileUrl: string;
    fileName: string;
    fileSize?: number | null;
  }
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only Kongila issues a contract.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('contracts.manage')) return fail(403, 'Your role cannot issue a contract.');

  if (!input.contractId) return fail(400, 'Which contract?');
  if (!['client', 'talent'].includes(String(input.audience))) {
    return fail(400, 'A contract goes either to the client or to the candidate.');
  }
  if (!input.fileUrl || !input.fileName) return fail(422, 'Attach a file first.');

  // The file has to be one an operator issued, in the bucket contracts live
  // in. Any operator's issued/ folder will do; a party's signed/ copy will not.
  const parsed = parseStorageUrl(input.fileUrl);
  if (!parsed || parsed.bucket !== 'contract-files') {
    return fail(422, 'That file was not uploaded here.');
  }
  const issuedProblem = storedFileProblem(input.fileUrl, [{ bucket: 'contract-files', prefixes: ['issued'] }]);
  if (issuedProblem) return fail(422, 'Upload the contract with the issue button, then attach it.');

  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('contract_documents').select('*')
    .eq('contract_id', String(input.contractId))
    .eq('audience', String(input.audience))
    .maybeSingle();

  if (!row) return fail(404, 'There is no such document on that contract.');

  const current = statusOf(toDocument(row));
  const move = uploadTransition(current, 'ready_to_send');
  if (!move.ok) return fail(409, move.error as string);

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('contract_documents')
    .update({
      issued_file_url: input.fileUrl,
      issued_file_name: input.fileName,
      issued_file_size: input.fileSize ?? null,
      issued_at: now,
      issued_by: actor.userId,
      status: 'draft',
      // Replacing the file after it went out means the party has an old one,
      // so the send is cleared and has to happen again.
      sent_at: null,
      updated_at: now
    })
    .eq('id', row.id);

  if (error) {
    if (missingSchema(error)) {
      return fail(503, 'This database has not had the 2026-12-01 migration run against it yet, '
        + 'so a contract file cannot be attached. Run it and try again.');
    }
    return fail(500, `That file was not attached: ${error.message}`);
  }

  await recordAudit(actor, {
    action: 'Attach Contract File',
    details: `${input.audience === 'talent' ? 'Candidate' : 'Client'} contract attached: ${input.fileName}`
      + (current === 'sent' ? ' (replacing one already sent, which has to be sent again)' : ''),
    entityType: 'contract',
    entityId: String(input.contractId)
  });

  return {
    ok: true,
    status: 200,
    data: { contractId: String(input.contractId), audience: input.audience, replaced: current === 'sent' },
    warnings: current === 'sent'
      ? ['This replaces a contract the party already has. Send it again so they get the new one.']
      : []
  };
}

/**
 * Sends a party their contract, or chases one already sent.
 *
 * One party at a time, because the two documents are usually ready at
 * different moments and waiting for both is how neither goes out.
 */
export async function sendContractFile(
  actor: Actor,
  input: { contractId: string; audience: UploadAudience; deadline?: string | null }
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only Kongila sends a contract out.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('contracts.manage')) return fail(403, 'Your role cannot send a contract out.');

  const context = await loadContext(String(input.contractId));
  if (!context) return fail(404, 'That contract does not exist.');
  const { contract, talent, client } = context;

  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('contract_documents').select('*')
    .eq('contract_id', String(input.contractId))
    .eq('audience', String(input.audience))
    .maybeSingle();

  if (!row) return fail(404, 'There is no such document on that contract.');

  const document = toDocument(row);
  const current = statusOf(document);

  if (current === 'awaiting_upload') {
    return fail(409, 'Attach the contract before sending it.');
  }

  // The same gate the generated-contract flow used before issuing: the
  // candidate's mandatory compliance documents signed. The upload flow
  // skipped it, so a contract could go out, be signed and be executed for a
  // candidate who had not cleared compliance, and only activation would
  // stop it. Checked on first send and on reminders alike, since a
  // reminder asks for the same signature.
  const complianceRefusal = await complianceGate('issue_contract', String(contract.talent_id));
  if (complianceRefusal) return fail(409, `Compliance: ${complianceRefusal}`);

  const isReminder = current === 'sent' || current === 'rejected';
  if (!isReminder) {
    const move = uploadTransition(current, 'sent');
    if (!move.ok) return fail(409, move.error as string);
  }

  const now = new Date().toISOString();
  const recipient = input.audience === 'talent'
    ? (talent?.user_id || contract.talent_id)
    : contract.client_id;

  if (!recipient) {
    return fail(409, input.audience === 'talent'
      ? 'That candidate has no account to send the contract to.'
      : 'That client has no account to send the contract to.');
  }

  const portal = input.audience === 'talent'
    ? talentPortalUrl('/contracts')
    : clientPortalUrl('/contracts');
  const sent = await notifyUsers(
    recipient,
    isReminder ? 'contract_document_reminder' : 'contract_document_sent',
    {
      roleTitle: contract.role_title || undefined,
      fileName: document.issuedFileName || undefined,
      deadline: input.deadline || undefined,
      daysWaiting: daysWithParty(document) ?? undefined,
      actionUrl: portal
    }
  );

  const { error } = await supabase
    .from('contract_documents')
    .update({
      status: isReminder ? row.status : 'sent',
      sent_at: isReminder ? row.sent_at : now,
      sent_by: actor.userId,
      reminded_at: isReminder ? now : row.reminded_at,
      reminder_count: isReminder ? Number(row.reminder_count || 0) + 1 : Number(row.reminder_count || 0),
      updated_at: now
    })
    .eq('id', row.id);

  if (error) return fail(500, `That contract was not sent: ${error.message}`);

  // Out for signature, from the contract's point of view.
  if (!isReminder && String(contract.status) === 'pending') {
    await supabase.from('contracts')
      .update({ status: 'pending_signatures' }).eq('id', contract.id);
  }

  await recordAudit(actor, {
    action: isReminder ? 'Chase Contract Signature' : 'Send Contract',
    details: `${input.audience === 'talent' ? 'Candidate' : 'Client'} contract `
      + `${isReminder ? 'chased' : 'sent'}: ${document.issuedFileName || 'file'}.`,
    entityType: 'contract',
    entityId: String(input.contractId)
  });

  const warnings = [...sent.warnings];
  if (sent.delivered === 0) {
    warnings.push(input.audience === 'talent'
      ? 'The contract is marked sent, but no email reached the candidate. Check their address.'
      : 'The contract is marked sent, but no email reached the client. Check their address.');
  }

  return {
    ok: true,
    status: 200,
    data: {
      contractId: String(input.contractId),
      audience: input.audience,
      reminder: isReminder,
      emailed: sent.delivered,
      recipientName: input.audience === 'talent' ? talent?.full_name : client?.name
    },
    warnings
  };
}

// ─── The party's side ────────────────────────────────────────────────────────

/**
 * A party returning their signed copy.
 *
 * Only the party themselves: an operator uploading a signed copy on somebody
 * else's behalf is the one thing this flow must not quietly allow, because
 * the file is the evidence that the party agreed.
 */
export async function submitSignedContract(
  actor: Actor,
  input: { contractId: string; fileUrl: string; fileName: string; fileSize?: number | null }
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind === 'admin') {
    return fail(403, 'A signed copy is uploaded by the party who signed it, not by Kongila.');
  }
  if (!input.fileUrl || !input.fileName) return fail(422, 'Attach your signed contract first.');

  const parsed = parseStorageUrl(input.fileUrl);
  if (!parsed || parsed.bucket !== 'contract-files') {
    return fail(422, 'That file was not uploaded here.');
  }
  // Their own signed/ folder, not just the right bucket. The bucket check
  // alone let a party "return" the other party's signed copy, or the issued
  // original, and receive a link to it.
  const notTheirs = storedFileProblem(input.fileUrl, [ownFoldersFor(actor, 'contract_signed')]);
  if (notTheirs) return fail(422, notTheirs);

  const context = await loadContext(String(input.contractId));
  if (!context) return fail(404, 'That contract does not exist.');
  const { contract, talent, client } = context;

  const isTalent = String(contract.talent_id) === String(actor.talentProfileId || actor.userId)
    || (talent?.user_id && String(talent.user_id) === String(actor.userId));
  const isClient = String(contract.client_id) === String(actor.userId);
  if (!isTalent && !isClient) return fail(403, 'That contract is not yours.');

  const audience: UploadAudience = isTalent ? 'talent' : 'client';

  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('contract_documents').select('*')
    .eq('contract_id', String(input.contractId))
    .eq('audience', audience)
    .maybeSingle();

  if (!row) return fail(404, 'There is no contract waiting for you here.');

  const document = toDocument(row);
  if (!partyCanReturn(document)) {
    const state = statusOf(document);
    return fail(409,
      state === 'approved' ? 'This contract is already complete.'
      : state === 'returned' ? 'You have already returned a signed copy. It is being checked.'
      : 'This contract has not been sent to you yet.');
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('contract_documents')
    .update({
      signed_file_url: input.fileUrl,
      signed_file_name: input.fileName,
      signed_file_size: input.fileSize ?? null,
      returned_at: now,
      returned_by: actor.userId,
      status: 'returned',
      // A fresh upload after a rejection clears the reason, so the party is
      // not still being shown why the previous one was turned down.
      rejection_reason: null,
      updated_at: now
    })
    .eq('id', row.id);

  if (error) {
    if (missingSchema(error)) {
      return fail(503, 'This database has not had the 2026-12-01 migration run against it yet.');
    }
    return fail(500, `Your signed contract was not saved: ${error.message}`);
  }

  // Tell whoever looks after this client, not every operator.
  const signerName = isTalent ? (talent?.full_name || 'The candidate') : (client?.name || 'The client');
  const told = await notifyAccountManagers('contract_copy_received', {
    clientId: String(contract.client_id),
    signerName,
    roleTitle: contract.role_title || undefined,
    fileName: input.fileName,
    actionUrl: adminPortalUrl('/?tab=contracts')
  } as any).catch(() => ({ delivered: 0, warnings: [] as string[] }));

  await recordAudit(actor, {
    action: 'Return Signed Contract',
    details: `${signerName} returned a signed contract: ${input.fileName}.`,
    entityType: 'contract',
    entityId: String(input.contractId)
  });

  return {
    ok: true,
    status: 200,
    data: { contractId: String(input.contractId), audience, fileName: input.fileName },
    warnings: told.warnings || []
  };
}

// ─── Approving ───────────────────────────────────────────────────────────────

/**
 * Accepts a returned copy, and executes the contract when both are in.
 *
 * Executing is what puts the contract in the contracts table and makes it
 * invoiceable, so it happens here and nowhere else: there is exactly one
 * moment a contract becomes real.
 */
export async function approveSignedContract(
  actor: Actor,
  input: { contractId: string; audience: UploadAudience }
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only Kongila approves a signed contract.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('contracts.manage')) return fail(403, 'Your role cannot approve a contract.');

  const context = await loadContext(String(input.contractId));
  if (!context) return fail(404, 'That contract does not exist.');
  const { contract, talent } = context;

  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('contract_documents').select('*')
    .eq('contract_id', String(input.contractId))
    .eq('audience', String(input.audience))
    .maybeSingle();

  if (!row) return fail(404, 'There is no such document on that contract.');

  const move = uploadTransition(statusOf(toDocument(row)), 'approved');
  if (!move.ok) return fail(409, move.error as string);

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('contract_documents')
    .update({ status: 'approved', approved_at: now, approved_by: actor.userId, updated_at: now })
    .eq('id', row.id);

  if (error) return fail(500, `That copy was not approved: ${error.message}`);

  // Both in?
  const { data: all } = await supabase
    .from('contract_documents').select('*').eq('contract_id', String(input.contractId));
  const documents = (all || []).map(toDocument);
  const executed = isExecuted(documents);

  const warnings: string[] = [];

  if (executed) {
    // Executed means fully_signed, whatever the start date.
    //
    // This used to set 'active' when the start date had passed or was
    // missing. Active is what the activation step produces: it records the
    // service line, the supervisor and the checklist, and creates the
    // assignment that payroll, Active Work and monthly billing read. The
    // activation RPC only accepts a fully_signed contract, so one marked
    // active here could never be activated: no assignment, no payroll, and an
    // empty Active Work screen. Operations activates it from the engagements
    // queue, which lists fully_signed contracts.
    const { error: contractError } = await supabase
      .from('contracts')
      .update({ status: 'fully_signed', signed_at: now, executed_at: now })
      .eq('id', contract.id);

    if (contractError) {
      if (/executed_at/.test(String(contractError.message))) {
        await supabase.from('contracts')
          .update({ status: 'fully_signed', signed_at: now })
          .eq('id', contract.id);
        warnings.push('This database cannot record when the contract was executed. '
          + 'Run the 2026-12-01 migration.');
      } else {
        warnings.push(`Both copies are approved but the contract status was not updated: ${contractError.message}`);
      }
    }

    // The offer is done with.
    if (contract.offer_id) {
      await supabase.from('offers')
        .update({ status: 'contract_active' }).eq('id', contract.offer_id);
    }

    const startDate = contract.start_date
      ? new Date(contract.start_date).toLocaleDateString('en-GB', {
        day: 'numeric', month: 'long', year: 'numeric'
      })
      : undefined;

    const recipients = [contract.client_id, talent?.user_id || contract.talent_id].filter(Boolean);
    const told = await notifyUsers(recipients as string[], 'contract_executed', {
      roleTitle: contract.role_title || undefined,
      startDate
    });
    warnings.push(...told.warnings);
  }

  await recordAudit(actor, {
    action: executed ? 'Contract Executed' : 'Approve Signed Contract',
    details: `${input.audience === 'talent' ? 'Candidate' : 'Client'} copy approved.`
      + (executed ? ' Both parties are in; the contract is signed and ready to activate.' : ''),
    entityType: 'contract',
    entityId: String(input.contractId)
  });

  return {
    ok: true,
    status: 200,
    data: {
      contractId: String(input.contractId),
      audience: input.audience,
      executed,
      outstanding: whatIsOutstanding(documents)
    },
    warnings
  };
}

/**
 * Sends a returned copy back for another go.
 *
 * Needs a reason, which the party is shown. "Rejected" on its own tells
 * somebody to try again without telling them what to change.
 */
export async function rejectSignedContract(
  actor: Actor,
  input: { contractId: string; audience: UploadAudience; reason: string }
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Only Kongila reviews a signed contract.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (!held.includes('contracts.manage')) return fail(403, 'Your role cannot review a contract.');

  const reason = String(input.reason || '').trim();
  if (!reason) return fail(422, 'Say what is wrong with it, so they know what to fix.');

  const context = await loadContext(String(input.contractId));
  if (!context) return fail(404, 'That contract does not exist.');
  const { contract, talent } = context;

  const supabase = getSupabaseClient();
  const { data: row } = await supabase
    .from('contract_documents').select('*')
    .eq('contract_id', String(input.contractId))
    .eq('audience', String(input.audience))
    .maybeSingle();

  if (!row) return fail(404, 'There is no such document on that contract.');

  const move = uploadTransition(statusOf(toDocument(row)), 'rejected');
  if (!move.ok) return fail(409, move.error as string);

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('contract_documents')
    .update({
      status: 'rejected',
      rejection_reason: reason,
      // The copy that was turned down is cleared, so the party is asked for
      // one rather than seeing their rejected file as though it counted.
      signed_file_url: null,
      signed_file_name: null,
      signed_file_size: null,
      returned_at: null,
      updated_at: now
    })
    .eq('id', row.id);

  if (error) return fail(500, `That copy was not sent back: ${error.message}`);

  const recipient = input.audience === 'talent'
    ? (talent?.user_id || contract.talent_id)
    : contract.client_id;
  const portal = input.audience === 'talent'
    ? talentPortalUrl('/contracts')
    : clientPortalUrl('/contracts');

  const told = recipient
    ? await notifyUsers(recipient, 'contract_copy_rejected', {
      roleTitle: contract.role_title || undefined,
      reason,
      actionUrl: portal
    })
    : { delivered: 0, warnings: ['There is nobody on the contract to tell.'] };

  await recordAudit(actor, {
    action: 'Reject Signed Contract',
    details: `${input.audience === 'talent' ? 'Candidate' : 'Client'} copy sent back: ${reason}`,
    entityType: 'contract',
    entityId: String(input.contractId)
  });

  return {
    ok: true,
    status: 200,
    data: { contractId: String(input.contractId), audience: input.audience },
    warnings: told.warnings
  };
}

// ─── The queue ───────────────────────────────────────────────────────────────

/**
 * Contracts being prepared: everything that is not executed yet.
 *
 * This is the working list. The contracts table holds the executed ones, so
 * an operator looking at it is looking at agreements in force rather than at
 * paperwork in flight, and this is where the paperwork lives.
 */
/**
 * Every contract, wherever it has got to, for the Contracts overview.
 *
 * The Contracts page listed the `contracts` table, which holds only executed
 * agreements — everything earlier was paperwork in flight, reachable solely
 * through the offer it came from. That made the table scannable and made the
 * page unable to answer the question an operator actually opens it with:
 * where is everything.
 *
 * So this returns both, each carrying its derived state, the next step, and
 * whether an invoice exists. One call rather than one per contract: the
 * documents and the invoices come back in two queries and are matched in
 * memory.
 *
 * listContractsInProgress stays as it is. The Offer Queue uses it and does
 * not want executed contracts in the list.
 */
/**
 * What has happened to this contract, in order.
 *
 * Every action already writes an audit entry — opening the contract,
 * attaching a file, sending it, a party returning a signed copy, approval,
 * rejection, execution — and nothing has ever read them back. An operator
 * picking a contract up three weeks later could see the state it is in and
 * not how it got there, which is the question that actually comes up when
 * something looks wrong.
 *
 * The invoice entries are included when there is one, because "invoice
 * generated" belongs in a contract's history and is recorded against the
 * invoice rather than the contract.
 *
 * Read-only, and from the existing audit log rather than a second one.
 */
export async function contractActivity(
  actor: Actor,
  contractId: string
): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');
  if (!canSeeContracts(actor)) return fail(403, 'Your role cannot see contracts.');
  if (!contractId) return fail(400, 'Which contract?');

  const supabase = getSupabaseClient();

  const { data: invoices } = await supabase
    .from('invoices').select('id').eq('contract_id', String(contractId));

  const ids = [String(contractId), ...(invoices || []).map((row: any) => String(row.id))];

  const { data, error } = await supabase
    .from('audit_logs')
    .select('*')
    .in('entity_id', ids)
    .order('timestamp', { ascending: false })
    .limit(200);

  if (error) {
    // An audit table that is not there should not take the contract page
    // down with it. The history is the one part of this screen that is
    // about the past rather than about what to do next.
    console.warn('[contracts] activity not read:', error.message);
    return {
      ok: true,
      status: 200,
      data: { activity: [] },
      warnings: ['The activity history could not be read.']
    };
  }

  return {
    ok: true,
    status: 200,
    data: {
      activity: (data || []).map((row: any) => ({
        id: row.id,
        action: row.action,
        details: row.details,
        actor: row.actor,
        actorRole: row.actor_role,
        at: row.timestamp,
        // So the panel can mark the invoice entries apart from the contract's.
        subject: String(row.entity_id) === String(contractId) ? 'contract' : 'invoice'
      }))
    }
  };
}

export async function listAllContracts(actor: Actor): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');
  if (!canSeeContracts(actor)) return fail(403, 'Your role cannot see contracts.');

  const supabase = getSupabaseClient();

  // No ORDER BY. The contracts table has never had a created_at column in
  // any environment — the same column that broke the accepted-hires list in
  // engagementService — and Postgres rejects a whole query over one unknown
  // column. Sorted below on a date that exists.
  const { data: contracts, error } = await supabase
    .from('contracts')
    .select('*')
    .limit(500);

  if (error) {
    // Only a missing table means "not set up". A missing column is a bug in
    // this query, and reporting it as a migration somebody has to run sends
    // them to the SQL editor to run something they have already run.
    if (String(error.code) === '42P01') {
      return {
        ok: true,
        status: 200,
        data: { contracts: [], counts: { all: 0 } },
        warnings: ['Contracts are not set up on this database yet. '
          + 'Run the 2026-11-20b and 2026-12-01 migrations.']
      };
    }
    return fail(500, `Contracts could not be read: ${error.message}`);
  }

  const ids = (contracts || []).map((row: any) => String(row.id));
  if (ids.length === 0) {
    return { ok: true, status: 200, data: { contracts: [], counts: { all: 0 } } };
  }

  const clientIds = Array.from(new Set(
    (contracts || []).map((row: any) => row.client_id).filter(Boolean).map(String)));
  const talentIds = Array.from(new Set(
    (contracts || []).map((row: any) => row.talent_id).filter(Boolean).map(String)));

  const [{ data: documents }, { data: invoices }, { data: clients }, { data: talents },
         { data: assignments }] =
    await Promise.all([
    supabase.from('contract_documents').select('*').in('contract_id', ids),
    // Only whether one exists, and what it is. The overview shows a
    // reference and a status; the invoice itself belongs to Finance.
    // select('*') rather than naming columns: issued_at and invoice_number
    // arrive with later migrations, and naming one that is not there yet
    // would take the whole overview down for the sake of a reference.
    supabase.from('invoices').select('*').in('contract_id', ids),

    // Who these contracts are between. The contracts table carries
    // client_id and talent_id and no names — there is no client_name,
    // client_company or talent_name column on it — so a list built from
    // the row alone showed a dash in both columns. Two queries for the
    // whole page, not one per contract.
    clientIds.length
      ? supabase.from('users').select('id, name, email').in('id', clientIds)
      : Promise.resolve({ data: [] as any[] }),
    talentIds.length
      ? supabase.from('talent_profiles').select('id, full_name').in('id', talentIds)
      : Promise.resolve({ data: [] as any[] }),

    // Whether the engagement has been set up, and whether it has started.
    //
    // A contract activated ahead of its start date keeps the row status
    // `fully_signed` on purpose — the work has not begun — while its
    // assignment sits at `pending_start`. Without this the overview could
    // not tell that apart from a contract nobody had activated at all, so
    // it went on offering an Activate button that does nothing: the
    // activation function sees the assignment, returns early and changes
    // nothing, while the screen reports success.
    //
    // Tolerates the table not being there. Contracts are the older module
    // and a database without the 2026-11-19 engagement migration should
    // show the overview, not an error.
    supabase.from('assignments')
      .select('id, contract_id, status, start_date, service_line')
      .in('contract_id', ids)
      .then((result: any) => (result.error ? { data: [] as any[] } : result))
  ]);

  const clientById = new Map<string, any>();
  for (const row of clients || []) clientById.set(String(row.id), row);
  const talentById = new Map<string, any>();
  for (const row of talents || []) talentById.set(String(row.id), row);

  const docsByContract = new Map<string, UploadedDocument[]>();
  for (const row of documents || []) {
    const key = String(row.contract_id);
    if (!docsByContract.has(key)) docsByContract.set(key, []);
    docsByContract.get(key)!.push(toDocument(row));
  }

  const assignmentByContract = new Map<string, any>();
  for (const row of assignments || []) {
    const key = String(row.contract_id);
    if (!assignmentByContract.has(key)) assignmentByContract.set(key, row);
  }

  const invoiceByContract = new Map<string, any>();
  for (const row of invoices || []) {
    const key = String(row.contract_id);
    // The first is the newest: invoices come back in insertion order and a
    // contract should only ever have one, but a duplicate should show as
    // one rather than silently pick at random.
    if (!invoiceByContract.has(key)) invoiceByContract.set(key, row);
  }

  /** The most recent date this contract actually carries. */
  const sortKey = (contract: any) => {
    const value = contract.executed_at || contract.signed_at
      || contract.updated_at || contract.start_date || null;
    const at = value ? Date.parse(String(value)) : NaN;
    return Number.isFinite(at) ? at : 0;
  };

  const rows = (contracts || []).sort((a: any, b: any) => sortKey(b) - sortKey(a)).map((contract: any) => {
    const docs = docsByContract.get(String(contract.id)) || [];
    const invoice = invoiceByContract.get(String(contract.id)) || null;
    const assignment = assignmentByContract.get(String(contract.id)) || null;
    const input = {
      rowStatus: contract.status,
      documents: docs,
      invoiced: Boolean(invoice)
    };
    const state = contractState(input);

    return {
      id: contract.id,
      // There is no contract_number column. The id is the reference, and
      // saying so beats a field that silently falls back to it.
      reference: contract.id,
      offerId: contract.offer_id,
      clientId: contract.client_id,
      clientName: clientById.get(String(contract.client_id))?.name
        || clientById.get(String(contract.client_id))?.email
        || null,
      talentId: contract.talent_id,
      talentName: talentById.get(String(contract.talent_id))?.full_name || null,
      roleTitle: contract.role_title,
      serviceType: contract.service_type,
      startDate: contract.start_date,
      // Not created_at: the column does not exist. The nearest honest thing
      // is when the contract was last meaningfully touched.
      updatedAt: contract.executed_at || contract.signed_at
        || contract.updated_at || contract.start_date || null,
      executedAt: contract.executed_at || null,
      rowStatus: contract.status,

      // What the row shows, and what to do about it.
      state,
      stateLabel: describeContractState(state),
      nextStep: nextStepFor(input),
      outstanding: whatIsOutstanding(docs),
      canInvoice: canGenerateInvoice(input),
      invoiceBlockedReason: invoiceBlockedReason(input),

      // The engagement behind this contract, when one has been set up.
      // `scheduled` is the case the screen could not see: activated, with a
      // start date still ahead of it.
      engagement: assignment
        ? {
            id: assignment.id,
            status: assignment.status,
            startDate: assignment.start_date,
            serviceLine: assignment.service_line,
            scheduled: String(assignment.status) === 'pending_start'
          }
        : null,

      // What the engagement is worth, as the row already records it. Not
      // computed: no fee rule is applied anywhere since invoices became
      // manual, and a figure invented here would be the one thing on the
      // screen nobody could trace.
      rateAmount: contract.rate_amount ?? null,
      rateType: contract.rate_type ?? null,
      currency: contract.currency ?? null,

      invoice: invoice
        ? {
            id: invoice.id,
            reference: invoice.invoice_number || invoice.id,
            status: invoice.status,
            total: invoice.total_amount,
            currency: invoice.currency,
            issuedAt: invoice.issued_at
          }
        : null,

      documents: (['client', 'talent'] as UploadAudience[]).map(audience => {
        const doc = docs.find(d => d.audience === audience);
        return {
          audience,
          state: statusOf(doc),
          stateLabel: describeStatus(statusOf(doc)),
          issuedFileName: doc?.issuedFileName || null,
          signedFileName: doc?.signedFileName || null,
          sentAt: doc?.sentAt || null,
          returnedAt: doc?.returnedAt || null,
          approvedAt: doc?.approvedAt || null,
          rejectionReason: doc?.rejectionReason || null,
          daysWithParty: doc ? daysWithParty(doc) : null,
          nextAction: doc ? nextAction(doc) : null
        };
      })
    };
  });

  return {
    ok: true,
    status: 200,
    data: {
      contracts: rows,
      // Computed from the same rows the list shows, so a metric and the
      // list it filters to cannot disagree.
      counts: stateCounts(rows.map((row: any) => ({
        rowStatus: row.rowStatus,
        documents: docsByContract.get(String(row.id)) || [],
        invoiced: Boolean(row.invoice)
      })))
    }
  };
}

export async function listContractsInProgress(actor: Actor): Promise<UploadContractResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  if (actor.kind !== 'admin') return fail(403, 'Not authorised.');
  if (!canSeeContracts(actor)) return fail(403, 'Your role cannot see contracts.');

  const supabase = getSupabaseClient();

  // Same as above: there is no created_at on this table, and ordering by it
  // made this fail with "column contracts.created_at does not exist" rather
  // than return the list.
  const { data: contracts, error } = await supabase
    .from('contracts')
    .select('*')
    .not('status', 'in', '("active","ended","terminated","closed")')
    .limit(200);

  if (error) return fail(500, error.message);

  const ids = (contracts || []).map((row: any) => String(row.id));
  if (ids.length === 0) return { ok: true, status: 200, data: { contracts: [] } };

  const { data: documents } = await supabase
    .from('contract_documents').select('*').in('contract_id', ids);

  const byContract = new Map<string, UploadedDocument[]>();
  for (const row of documents || []) {
    const key = String(row.contract_id);
    if (!byContract.has(key)) byContract.set(key, []);
    byContract.get(key)!.push(toDocument(row));
  }

  const rows = (contracts || [])
    .map((contract: any) => {
      const docs = byContract.get(String(contract.id)) || [];
      return {
        id: contract.id,
        offerId: contract.offer_id,
        clientId: contract.client_id,
        // Same as above: no name column on contracts. The Offer Queue shows
        // the role, so this was a dash nobody noticed.
        clientName: null,
        talentId: contract.talent_id,
        talentName: null,
        roleTitle: contract.role_title,
        serviceType: contract.service_type,
        startDate: contract.start_date,
        status: contract.status,
        outstanding: whatIsOutstanding(docs),
        executed: isExecuted(docs),
        documents: docs.map(doc => ({
          audience: doc.audience,
          state: statusOf(doc),
          stateLabel: describeStatus(statusOf(doc)),
          issuedFileName: doc.issuedFileName,
          signedFileName: doc.signedFileName,
          daysWithParty: daysWithParty(doc),
          rejectionReason: doc.rejectionReason,
          nextAction: nextAction(doc)
        }))
      };
    })
    .filter((row: any) => !row.executed);

  return { ok: true, status: 200, data: { contracts: rows } };
}
