/**
 * The journey notifications.
 *
 * Zero of these were sent. Two were console.log mocks, the rest either
 * attempted an in-app row the schema rejected or had no code at all.
 *
 * One catalogue, because the alternative is email bodies written inline at
 * every call site, drifting apart. Each event declares who it
 * goes to, what the email says, what the in-app line says, and which part of
 * the product it belongs to, so a notification panel can group by it.
 *
 * This file imports nothing, so it can be tested on its own.
 */

export type NotificationEvent =
  // Account
  | 'email_verification'
  | 'password_reset'
  | 'team_invitation'
  // An account made with a password rather than a setup link. The password
  // is never in the email: it goes to whoever created the account, to pass
  // on however they already pass things on.
  | 'operator_account_created'
  // A placement is invoiced with the contract and begins when that invoice
  // is settled, so this is the moment work actually starts.
  | 'contract_activated_client'
  | 'contract_activated_talent'
  // One digest a few days before a month's recurring invoices fall due.
  | 'invoices_due_soon'
  // The moment an engagement starts: the contract is signed, the terms are
  // settled and somebody has said work begins.
  | 'engagement_activated'
  // A direct hire handed over to the client, with its one-time fee invoiced.
  | 'placement_released'
  | 'account_manager_assigned'
  | 'account_manager_assignment'
  | 'account_manager_removed'
  | 'request_assigned'
  | 'operator_role_changed'
  | 'operator_account_suspended'
  | 'operator_account_suspended_notice'
  | 'operator_account_restored'
  // Request
  | 'request_received'
  // The same arrival, read by operations rather than by the client.
  | 'new_request_for_ops'
  | 'candidates_ready'
  | 'all_candidates_rejected'
  | 'client_call_requested'
  | 'client_call_responded'
  | 'client_call_scheduled'
  | 'request_message_from_admin'
  | 'request_message_from_client'
  // Interview
  //
  // An interview with a matched candidate travels: the client asks, operations
  // puts it to the candidate, the candidate answers, and a counter-offer goes
  // back to the client. Each of those steps has a different reader, so each
  // has its own wording rather than one "interview scheduled" doing for all of
  // them regardless of whether anything was actually scheduled.
  | 'interview_requested'
  | 'interview_request_sent'
  | 'interview_request_declined'
  | 'interview_sent_to_talent'
  | 'interview_invitation'
  | 'interview_confirmed'
  | 'interview_declined_by_talent'
  | 'interview_new_time_proposed'
  | 'interview_reschedule_waiting_on_client'
  | 'interview_reschedule_submitted'
  | 'interview_reschedule_request_declined'
  | 'interview_counter_declined'
  | 'interview_scheduled'
  | 'interview_rescheduled'
  | 'interview_reminder'
  // After it has happened. An interview that nobody closes out leaves
  // the hire with nowhere to go, because the decision that follows is
  // only offered once the interview is known to be over.
  | 'interview_outcome_due'
  | 'interview_completed'
  | 'interview_did_not_happen'
  // Offer
  | 'offer_submitted_for_review'
  // The client's side of the review. Three of these are things the client
  // has to act on and the fourth is the one they have been waiting for;
  // until now Kongila made all four decisions in silence and the client
  // found out by refreshing a page.
  | 'offer_approved_by_kongila'
  | 'offer_revision_requested'
  | 'offer_rejected_by_kongila'
  | 'offer_sent_to_talent'
  | 'offer_extended'
  | 'offer_accepted'
  | 'offer_declined'
  | 'offer_withdrawn'
  | 'offer_expired'
  // Contract
  | 'contract_ready'
  | 'contract_signed'
  | 'contract_signature_recorded'
  | 'contract_renewal_due'
  | 'contract_terminated'
  | 'contract_voided'
  | 'contract_unsigned_chase'
  // ── Contracts by upload ───────────────────────────────────────────────
  // The wording is settled off the platform, so a party receives a file to
  // sign and returns a signed copy. These say that, rather than pointing at
  // a signing page that no longer exists for this flow.
  | 'contract_document_sent'
  | 'contract_document_reminder'
  | 'contract_copy_received'
  | 'contract_copy_rejected'
  | 'contract_executed'
  | 'compliance_document_expiring'
  // ── Operations telling operations ─────────────────────────────────────
  //
  // These were being sent as `stage_advanced`, which is written in a
  // candidate's voice. An operator assigned as somebody's talent manager was
  // emailed "Good news - your application has moved forward to Talent
  // manager", and the sentence explaining what had actually happened was
  // passed in `reason`, which that template does not render. So staff got
  // candidate mail and the real message was dropped.
  | 'ops_role_assigned'
  | 'ops_review_waiting'
  // Vetting
  | 'stage_advanced'
  | 'application_rejected'
  // ── Vetting, stage by stage ───────────────────────────────────────────
  //
  // `stage_advanced` was carrying all of these. It is deliberately vague —
  // "you have moved to the next stage" — so a candidate being assigned an
  // assessment, being given a deadline, and getting a mark back all read the
  // same and none of them said what to do. The talent FRD specifies each of
  // these as its own notification; they are their own events here.
  | 'assessment_assigned'
  | 'assessment_marked'
  // Stage 4 asks the candidate for four photographs of their setup. Two
  // moments need telling: the ask itself, and a reviewer sending it back.
  | 'remote_readiness_requested'
  | 'remote_readiness_changes_requested'
  | 'work_simulation_assigned'
  | 'work_simulation_marked'
  | 'vetting_stage_result'
  | 'vetting_complete'
  | 'profile_rereview_required'
  | 'certification_expiring'
  // Support
  | 'support_ticket_opened'
  | 'support_ticket_opened_for_ops'
  | 'support_ticket_reply'
  | 'support_ticket_reply_for_ops'
  | 'support_ticket_resolved'
  // ── Opportunities, talent side ────────────────────────────────────────
  | 'submitted_to_client'
  | 'talent_hired'
  | 'talent_not_selected'
  // ── Money ─────────────────────────────────────────────────────────────
  | 'invoice_issued'
  | 'invoice_overdue'
  | 'invoice_paid'
  | 'payout_sent'
  | 'payout_failed'
  // ── Operations, internal ──────────────────────────────────────────────
  | 'sla_breach'
  | 'client_at_risk'
  | 'sourcing_required'
  | 'critical_setting_changed';

export type NotificationModule =
  | 'account' | 'requests' | 'matches' | 'interviews'
  | 'offers' | 'contracts' | 'vetting' | 'finance' | 'support';

export interface NotificationContent {
  subject: string;
  /** Plain text. The email layer derives an HTML version. */
  body: string;
  /** The one line shown in the in-app panel. */
  inApp: string;
  module: NotificationModule;
  /** False for transactional mail nobody should see as an in-app row. */
  alsoInApp: boolean;
}

/** Everything a template may need. All optional: a missing field degrades. */
export interface NotificationContext {
  recipientName?: string;
  actionUrl?: string;
  /** Already formatted in the recipient's own timezone by the caller. */
  when?: string;
  roleTitle?: string;
  companyName?: string;
  talentName?: string;
  talentId?: string;
  clientId?: string;
  clientName?: string;
  signerName?: string;
  bothParties?: boolean;
  stageName?: string;
  reason?: string;
  joiningDetails?: string;
  expiresIn?: string;
  candidateCount?: number;
  rateSummary?: string;
  /** A short message from the team, shown under the body where a template uses it. */
  note?: string;
  inviterName?: string;
  previousRole?: string;
  newRole?: string;
  changedBy?: string;
  suspendedEmail?: string;

  // ── Scores and marks ──────────────────────────────────────────────────
  /** A mark as it should read, already formatted: "72%" or "18 of 25". */
  score?: string;
  /** What the pass mark was, where one applies. */
  passMark?: string;
  /** The reviewer's feedback, shown to the candidate with their result. */
  feedback?: string;
  /** The final grade, only ever set once vetting is actually complete. */
  grade?: string;

  // ── Deadlines ─────────────────────────────────────────────────────────
  /** Already formatted as a date the recipient will recognise. */
  deadline?: string;
  /** "3 days" — how long is left, where saying so adds urgency. */
  timeRemaining?: string;

  // ── Money ─────────────────────────────────────────────────────────────
  /** Formatted with its currency symbol by the caller: "$4,500". */
  amount?: string;
  reference?: string;
  /** Formatted date the money is or was due. */
  dueDate?: string;
  /** The name of a file a party has been sent or has returned. */
  fileName?: string;
  /** How long a document has been with a party, in whole days. */
  daysWaiting?: number;
  daysOverdue?: number;
  /** When an engagement begins, already formatted. */
  startDate?: string;
  /** placement, outsourcing, managed_workforce or project. */
  serviceLine?: string;
  /** client_managed, kongila_managed or hybrid. */
  managementMode?: string;
  /** How many invoices or items a summary covers. */
  itemCount?: number;

  // ── Operations ────────────────────────────────────────────────────────
  /** What was missed, for an SLA breach: "Application Screening". */
  breachedStage?: string;
  /** How late it is: "2 days". */
  overdueBy?: string;
  settingName?: string;
  previousValue?: string;
  newValue?: string;
  documentName?: string;
}

const SIGN_OFF = 'The Kongila team';

function greeting(ctx: NotificationContext): string {
  return `Hi ${ctx.recipientName || 'there'},`;
}

function withAction(body: string, ctx: NotificationContext, label: string): string {
  return ctx.actionUrl ? `${body}\n\n${label}: ${ctx.actionUrl}` : body;
}

/**
 * Builds the content for an event.
 *
 * Never throws on a missing field — a notification that cannot be perfectly
 * worded is still better than silence, which is what the product did before.
 */
export function buildNotification(
  event: NotificationEvent,
  ctx: NotificationContext = {}
): NotificationContent {
  const hi = greeting(ctx);
  const role = ctx.roleTitle || 'the role';
  const company = ctx.companyName || 'the client';

  switch (event) {
    // ── Account ─────────────────────────────────────────────────────────────
    case 'email_verification':
      return {
        module: 'account',
        alsoInApp: false,
        subject: 'Confirm your email address',
        body: withAction(
          `${hi}\n\nConfirm your email address to finish setting up your Kongila account.` +
          (ctx.expiresIn ? `\n\nThis link expires in ${ctx.expiresIn}.` : ''),
          ctx, 'Confirm your email'
        ) + `\n\nIf you did not create an account, ignore this message.\n\n${SIGN_OFF}`,
        inApp: 'Confirm your email address.'
      };

    case 'password_reset':
      return {
        module: 'account',
        alsoInApp: false,
        subject: 'Reset your Kongila password',
        body: withAction(
          `${hi}\n\nSomeone asked to reset the password on this account.` +
          (ctx.expiresIn ? ` The link below expires in ${ctx.expiresIn}.` : ''),
          ctx, 'Reset your password'
        ) + `\n\nIf this was not you, ignore this message and your password stays as it is.\n\n${SIGN_OFF}`,
        inApp: 'Password reset requested.'
      };

    case 'engagement_activated': {
      const line = String(ctx.serviceLine || '').replace(/_/g, ' ').trim();
      const managed = String(ctx.managementMode || '') === 'kongila_managed';
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: 'The engagement is live',
        body: withAction(
          `${hi}\n\nThe engagement is active${line ? ` (${line})` : ''}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.` +
          `${ctx.startDate ? ` Work starts ${ctx.startDate}.` : ''}\n\n` +
          (managed
            ? 'Kongila is running the day to day. Your supervisor is named in the portal and is ' +
              'the person to go to when something needs changing.'
            : 'Everything you need is in the portal: who is working, from when, and who to ' +
              'speak to if anything needs changing.'),
          ctx, 'Open the portal'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Engagement active${line ? `: ${line}` : ''}` +
          `${ctx.startDate ? `, starting ${ctx.startDate}` : ''}.`
      };
    }

    case 'placement_released':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: 'Direct hire confirmed',
        body: withAction(
          `${hi}\n\nThe placement is confirmed${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}, ` +
          `and the placement fee has been invoiced${ctx.amount ? ` (${ctx.amount})` : ''}.\n\n` +
          `From here they are employed by the client directly, so Kongila does not run the ` +
          `engagement or pay them. Your account manager stays available if anything needs ` +
          `sorting out.`,
          ctx, 'View in the portal'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Direct hire confirmed and the placement fee invoiced.'
      };

    case 'invoices_due_soon':
      return {
        module: 'finance',
        alsoInApp: true,
        subject: `${ctx.itemCount || 'Several'} recurring invoice${ctx.itemCount === 1 ? '' : 's'} fall due shortly`,
        body: withAction(
          `${hi}\n\n${ctx.itemCount || 'Several'} recurring invoice${ctx.itemCount === 1 ? '' : 's'}` +
          `${ctx.amount ? `, ${ctx.amount} in total,` : ''} fall due` +
          `${ctx.dueDate ? ` from ${ctx.dueDate}` : ''}` +
          `${ctx.timeRemaining ? `, within the next ${ctx.timeRemaining}` : ''}.\n\n` +
          `Nothing has gone out yet. Run the billing for the period and review the drafts before ` +
          `they are sent.`,
          ctx, 'Open finance'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.itemCount || 'Several'} recurring invoice${ctx.itemCount === 1 ? '' : 's'} due`
          + `${ctx.dueDate ? ` from ${ctx.dueDate}` : ''}.`
      };

    case 'contract_activated_client':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: 'Your placement is confirmed',
        body: withAction(
          `${hi}\n\nThank you. We have received payment against ` +
          `${ctx.reference || 'your invoice'}, and the placement is now confirmed.` +
          `${ctx.startDate ? `\n\nStart date: ${ctx.startDate}.` : ''}\n\n` +
          `From here they are your employee directly. Your Kongila account manager stays ` +
          `available if anything needs sorting out.`,
          ctx, 'View in your portal'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Placement confirmed${ctx.startDate ? `, starting ${ctx.startDate}` : ''}.`
      };

    case 'contract_activated_talent':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: 'Your contract is now active',
        body: withAction(
          `${hi}\n\nYour contract is active.` +
          `${ctx.startDate ? ` You start on ${ctx.startDate}.` : ''}\n\n` +
          `Everything you need is in your portal: the signed contract, who you report to, ` +
          `and how to reach them.`,
          ctx, 'Open your portal'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your contract is active${ctx.startDate ? `, starting ${ctx.startDate}` : ''}.`
      };

    case 'operator_account_created':
      return {
        module: 'account',
        alsoInApp: false,
        subject: 'Your Kongila administrator account is ready',
        body: withAction(
          `${hi}\n\n${ctx.inviterName || 'A colleague'} has created a Kongila administrator account for you` +
          `${ctx.roleTitle ? ` as ${ctx.roleTitle}` : ''}.\n\n` +
          `Sign in with this email address and the temporary password they gave you. ` +
          `You will be asked to choose your own password straight away.`,
          ctx, 'Sign in'
        ) + `\n\nIf you were not expecting this, contact your Kongila administrator ` +
          `rather than signing in.\n\n${SIGN_OFF}`,
        inApp: `Your administrator account is ready${ctx.roleTitle ? ` (${ctx.roleTitle})` : ''}.`
      };

    case 'team_invitation':
      return {
        module: 'account',
        alsoInApp: false,
        subject: `${ctx.inviterName || 'A colleague'} invited you to join Kongila`,
        body: withAction(
          `${hi}\n\n${ctx.inviterName || 'A colleague'} has invited you to join Kongila` +
          `${ctx.roleTitle ? ` as ${ctx.roleTitle}` : ''}. ` +
          `Use the secure link below to set your password and activate your account.`,
          ctx, 'Accept the invitation'
        ) + `\n\nThe link is single use${ctx.expiresIn ? ` and expires in ${ctx.expiresIn}` : ' and expires after a limited period'}. ` +
          `If you were not expecting this invitation, contact your Kongila administrator.\n\n${SIGN_OFF}`,
        inApp: `You were invited to join Kongila${ctx.roleTitle ? ` as ${ctx.roleTitle}` : ''}.`
      };

    // Who at Kongila is looking after this account. Assigning one used to
    // notify the manager and nobody at the company, so a client's dashboard
    // simply started naming a stranger — or, before the lookup was fixed, went
    // on saying "Unassigned" indefinitely.
    case 'account_manager_assigned':
      return {
        module: 'account',
        alsoInApp: true,
        subject: `${ctx.inviterName || 'Your account manager'} is looking after ${company}`,
        body: withAction(
          `${hi}\n\n${ctx.inviterName || 'An account manager'} is now your account manager at Kongila. ` +
          `They are your first point of contact for your requests, your candidates and anything else ` +
          `about the account, and you can message them from your dashboard.`,
          ctx, 'Open your dashboard'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.inviterName || 'An account manager'} is now your account manager.`
      };

    case 'account_manager_assignment':
      return {
        module: 'account',
        alsoInApp: true,
        subject: `You are now the account manager for ${company}`,
        body: withAction(
          `${hi}\n\nYou are now responsible for the Kongila account for ${company}. ` +
          `You are the primary contact for this client's requests, candidates and hiring progress.`,
          ctx, 'Open the admin dashboard'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `You are now the account manager for ${company}.`
      };

    case 'account_manager_removed':
      return {
        module: 'account',
        alsoInApp: true,
        subject: `Account ownership updated for ${company}`,
        body: withAction(
          `${hi}\n\nYou are no longer the account manager for ${company}. ` +
          `Your previous activity remains in the audit history.`,
          ctx, 'Open the admin dashboard'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Account ownership changed for ${company}.`
      };

    case 'request_assigned':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `You have been assigned ${role}`,
        body: withAction(
          `${hi}\n\nYou have been assigned to ${role}${ctx.companyName ? ` for ${ctx.companyName}` : ''}. ` +
          `Please review the request and follow its progress in the admin dashboard.`,
          ctx, 'Open the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `You have been assigned ${role}.`
      };

    case 'operator_role_changed':
      return {
        module: 'account',
        alsoInApp: true,
        subject: 'Your Kongila administrator role has changed',
        body: withAction(
          `${hi}\n\nYour Kongila administrator role changed from ${ctx.previousRole || 'your previous role'} ` +
          `to ${ctx.newRole || 'your new role'}.` +
          (ctx.changedBy ? `\n\nChanged by ${ctx.changedBy}.` : '') +
          `\n\nYour access to administrator tools now reflects this role.`,
          ctx, 'Sign in to Kongila'
        ) + `\n\nIf you did not expect this change, contact your Super Admin.\n\n${SIGN_OFF}`,
        inApp: `Your administrator role changed to ${ctx.newRole || 'a new role'}.`
      };

    case 'operator_account_suspended':
      return {
        module: 'account',
        alsoInApp: false,
        subject: 'Your Kongila administrator access has been suspended',
        body:
          `${hi}\n\nYour Kongila administrator access has been suspended.` +
          (ctx.reason ? `\n\nReason: ${ctx.reason}` : '') +
          `\n\nIf you believe this is a mistake, contact your Kongila administrator.\n\n${SIGN_OFF}`,
        inApp: 'Administrator access suspended.'
      };

    case 'operator_account_suspended_notice':
      return {
        module: 'account',
        alsoInApp: true,
        subject: 'An operator account was suspended',
        body:
          `${hi}\n\n${ctx.suspendedEmail || 'An operator'}'s Kongila administrator access was suspended.` +
          (ctx.reason ? `\n\nReason: ${ctx.reason}` : '') +
          `\n\n${SIGN_OFF}`,
        inApp: `${ctx.suspendedEmail || 'An operator'} was suspended.`
      };

    case 'operator_account_restored':
      return {
        module: 'account',
        alsoInApp: true,
        subject: 'Your Kongila administrator access has been restored',
        body: withAction(
          `${hi}\n\nYour Kongila administrator access has been restored. You can sign in using your existing account.`,
          ctx, 'Sign in to Kongila'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Administrator access restored.'
      };

    // ── Request ─────────────────────────────────────────────────────────────
    case 'request_received':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `We have your request for ${role}`,
        body: withAction(
          `${hi}\n\nYour request for ${role} is with our talent team. ` +
          `We will come back to you with a shortlist, and you will get an email when candidates are ready to review.`,
          ctx, 'View your request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Request received: ${role}. Our team is sourcing candidates.`
      };

    case 'new_request_for_ops':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `New request — ${role}${ctx.companyName ? ` from ${ctx.companyName}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.companyName || ctx.clientName || 'A client'} has filed a request for ${role}. ` +
          'It is sitting in the request queue waiting to be picked up and sourced.' +
          (ctx.reason ? `\n\n${ctx.reason}` : ''),
          ctx, 'Open the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `New request: ${role}${ctx.companyName ? ` from ${ctx.companyName}` : ''}.`
      };

    case 'candidates_ready':
      return {
        module: 'matches',
        alsoInApp: true,
        subject: `${ctx.candidateCount ? `${ctx.candidateCount} candidates` : 'Candidates'} ready for ${role}`,
        body: withAction(
          `${hi}\n\n` +
          `${ctx.candidateCount ? `${ctx.candidateCount} candidates are` : 'Candidates are'} ready for you to review for ${role}. ` +
          `You can read their profiles and request an interview with anyone who looks right.`,
          ctx, 'Review candidates'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.candidateCount ? `${ctx.candidateCount} candidates` : 'Candidates'} ready for ${role}.`
      };

    case 'client_call_requested':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `Can we discuss ${role}?`,
        body: withAction(
          `${hi}\n\nYour Kongila team would like to discuss your request for ${role}.` +
          (ctx.reason ? `\n\nAgenda: ${ctx.reason}` : '') +
          `\n\nPlease share a time that works for you from the request page.`,
          ctx, 'Open your request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your Kongila team requested a call about ${role}.`
      };

    case 'client_call_responded':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `The client suggested times for ${role}`,
        body: withAction(
          `${hi}\n\nThe client has shared preferred times to discuss ${role}.` +
          (ctx.when ? `\n\n${ctx.when}` : ''),
          ctx, 'Review the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `The client suggested times for a call about ${role}.`
      };

    case 'client_call_scheduled':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `Call scheduled for ${role}`,
        body: withAction(
          `${hi}\n\nYour call about ${role} is scheduled${ctx.when ? ` for ${ctx.when}` : ''}.` +
          (ctx.joiningDetails ? `\n\n${ctx.joiningDetails}` : ''),
          ctx, 'Open your request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Call about ${role} scheduled${ctx.when ? ` for ${ctx.when}` : ''}.`
      };

    case 'request_message_from_admin':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `A message from Kongila about ${role}`,
        body: withAction(
          `${hi}\n\nYour Kongila team sent you a message about ${role}.` +
          (ctx.reason ? `\n\nMessage: ${ctx.reason}` : ''),
          ctx, 'Open your request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `New message from Kongila about ${role}.`
      };

    case 'request_message_from_client':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `A client sent a message about ${role}`,
        body: withAction(
          `${hi}\n\nA client sent a message about ${role}.` +
          (ctx.reason ? `\n\nMessage: ${ctx.reason}` : ''),
          ctx, 'Open the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `New client message about ${role}.`
      };

    // ── Interview ───────────────────────────────────────────────────────────
    case 'interview_requested':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview requested — ${ctx.talentName || 'a candidate'}${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.companyName || ctx.clientName || 'A client'} has asked to interview ` +
          `${ctx.talentName || 'a candidate'}${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.\n\n` +
          `Proposed: ${ctx.when || 'no time given'}.\n\n` +
          (ctx.reason ? `Note from the client: ${ctx.reason}\n\n` : '') +
          'Review it and put it to the candidate, or decline it.',
          ctx, 'Open the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview requested with ${ctx.talentName || 'a candidate'}${ctx.when ? ` — ${ctx.when}` : ''}.`
      };

    case 'interview_request_sent':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `We have your interview request${ctx.talentName ? ` for ${ctx.talentName}` : ''}`,
        body: withAction(
          `${hi}\n\nYour request to interview ${ctx.talentName || 'this candidate'}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is with your Kongila team.\n\n` +
          `Proposed: ${ctx.when || 'no time given'}.\n\n` +
          'We will put it to the candidate and come back to you as soon as they answer. ' +
          'You do not need to contact them yourself.',
          ctx, 'Track the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview request sent${ctx.talentName ? ` for ${ctx.talentName}` : ''}. We will confirm shortly.`
      };

    case 'interview_request_declined':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview request not proceeding${ctx.talentName ? ` — ${ctx.talentName}` : ''}`,
        body: withAction(
          `${hi}\n\nYour Kongila team has not taken your interview request with ` +
          `${ctx.talentName || 'this candidate'} forward.` +
          (ctx.reason ? `\n\nReason: ${ctx.reason}` : '') +
          '\n\nYour account manager will be in touch about what happens next.',
          ctx, 'Open the role'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview request with ${ctx.talentName || 'a candidate'} is not proceeding.`
      };

    case 'interview_sent_to_talent':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Your interview request is with ${ctx.talentName || 'the candidate'}`,
        body: withAction(
          `${hi}\n\nYour Kongila team has put your interview request to ` +
          `${ctx.talentName || 'the candidate'}${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.\n\n` +
          `Proposed: ${ctx.when || 'no time given'}.\n\n` +
          'We will let you know as soon as they accept or come back with another time. ' +
          'Nothing is in anyone\'s diary until they do.',
          ctx, 'Track the interview'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview request is with ${ctx.talentName || 'the candidate'}${ctx.when ? ` — ${ctx.when}` : ''}.`
      };

    case 'interview_invitation':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview invitation${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}${ctx.when ? ` on ${ctx.when}` : ''}`,
        body: withAction(
          `${hi}\n\nYou have been invited to an interview` +
          `${ctx.companyName ? ` with ${ctx.companyName}` : ''}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.\n\n` +
          `Proposed: ${ctx.when || 'a time will be confirmed with you'}.\n\n` +
          (ctx.reason ? `${ctx.reason}\n\n` : '') +
          'You can accept it, propose a time that suits you better, or turn it down. ' +
          'Nothing is in your diary until you answer.',
          ctx, 'Answer the invitation'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview invitation${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}${ctx.when ? ` — ${ctx.when}` : ''}. Please answer.`
      };

    case 'interview_confirmed':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview confirmed${ctx.when ? ` — ${ctx.when}` : ''}`,
        body: withAction(
          `${hi}\n\nThis interview is confirmed by both sides` +
          `${ctx.talentName ? ` with ${ctx.talentName}` : ''}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.\n\n` +
          `${ctx.when || 'A time has not been recorded.'}\n\n` +
          `${ctx.joiningDetails || 'Joining details will follow before the call.'}\n\n` +
          'The attached calendar file adds this at the correct local time.',
          ctx, 'Open the interview'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview confirmed${ctx.when ? ` — ${ctx.when}` : ''}.`
      };

    case 'interview_declined_by_talent':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview declined${ctx.talentName ? ` — ${ctx.talentName}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'The candidate'} has turned down this interview` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.` +
          (ctx.reason ? `\n\nReason: ${ctx.reason}` : '') +
          '\n\nYour Kongila team will come back to you with other candidates for this role.',
          ctx, 'Open the role'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.talentName || 'The candidate'} declined the interview.`
      };

    case 'interview_new_time_proposed':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `New interview time proposed${ctx.talentName ? ` by ${ctx.talentName}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'The candidate'} has requested a change to the interview time` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} and suggested an alternative.\n\n` +
          `Proposed: ${ctx.when || 'no time given'}.\n\n` +
          (ctx.reason ? `Their note: ${ctx.reason}\n\n` : '') +
          'Please accept or decline the proposed time. The interview will not be moved to this time unless you accept; if it does not work, Kongila can coordinate another option.',
          ctx, 'Accept or decline the new time'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.talentName || 'The candidate'} requested a reschedule${ctx.when ? ` to ${ctx.when}` : ''}. Your answer is needed.`
      };

    case 'interview_reschedule_submitted':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: 'Your interview reschedule request was sent',
        body: withAction(
          `${hi}\n\nYour request to change the interview time` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} has been sent to the client for a decision.` +
          `${ctx.when ? `\n\nProposed time: ${ctx.when}.` : ''}` +
          (ctx.reason ? `\n\nYour note: ${ctx.reason}` : '') +
          '\n\nThe current invitation remains in place until the client accepts a new time. We will let you know when they respond.',
          ctx, 'View interview'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your reschedule request${ctx.when ? ` for ${ctx.when}` : ''} was sent to the client.`
      };

    case 'interview_reschedule_waiting_on_client':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Talent reschedule request sent to client${ctx.talentName ? ` — ${ctx.talentName}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'The talent'} has requested a change to the interview time` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.` +
          `${ctx.when ? `\n\nProposed time: ${ctx.when}.` : ''}` +
          (ctx.reason ? `\n\nTalent note: ${ctx.reason}` : '') +
          '\n\nThe request has been sent to the client. Please coordinate if needed; the client must accept or decline the proposed time.',
          ctx, 'Open interviews'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Talent reschedule request sent to the client${ctx.when ? ` for ${ctx.when}` : ''}.`
      };

    case 'interview_reschedule_request_declined':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: 'Your interview reschedule request was declined',
        body: withAction(
          `${hi}\n\nThe client could not accept the proposed time` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.` +
          (ctx.reason ? `\n\nClient note: ${ctx.reason}` : '') +
          '\n\nYour original interview time is still scheduled. Kongila can help coordinate another option if needed.',
          ctx, 'View interview'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `The client declined your proposed reschedule. Your original interview time remains scheduled.`
      };

    case 'interview_counter_declined':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Proposed interview time turned down${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThe time proposed for this interview does not work for ` +
          `${ctx.companyName || ctx.clientName || 'the client'}.` +
          (ctx.reason ? `\n\nReason: ${ctx.reason}` : '') +
          '\n\nYour Kongila team is finding a time that suits both sides and will come back to you.',
          ctx, 'Open the interview'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `The proposed time was turned down. Kongila is finding another.`
      };

    case 'interview_scheduled':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview ${ctx.when ? `— ${ctx.when}` : 'scheduled'}`,
        body:
          `${hi}\n\nAn interview has been proposed${ctx.talentName ? ` with ${ctx.talentName}` : ''}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.\n\n` +
          `${ctx.when || 'A time has not been confirmed yet.'}\n\n` +
          `${ctx.joiningDetails || 'Joining details will follow before the call.'}\n\n` +
          `The attached calendar file adds this at the correct local time.\n\n${SIGN_OFF}`,
        inApp: `Interview proposed${ctx.when ? ` — ${ctx.when}` : ''}.`
      };

    case 'interview_rescheduled':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview moved${ctx.when ? ` — ${ctx.when}` : ''}`,
        body:
          `${hi}\n\nThis interview has been moved.\n\n` +
          `${ctx.when || 'A new time has not been confirmed yet.'}\n\n` +
          (ctx.reason ? `Reason: ${ctx.reason}\n\n` : '') +
          `${ctx.joiningDetails || 'Joining details will follow before the call.'}\n\n` +
          `The attached calendar file replaces the previous entry.\n\n${SIGN_OFF}`,
        inApp: `Interview moved${ctx.when ? ` to ${ctx.when}` : ''}.`
      };

    case 'interview_reminder':
      // `timeRemaining` is how long is left in the reader's own words:
      // 'tomorrow', 'in about an hour', 'in 15 minutes', 'starting now'. A
      // reminder sent as the call begins cannot say it is coming up.
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: ctx.timeRemaining
          ? `Reminder: your interview is ${ctx.timeRemaining}`
          : `Reminder: interview ${ctx.when ? `— ${ctx.when}` : 'coming up'}`,
        body:
          `${hi}\n\nA reminder that your interview is ${ctx.timeRemaining || 'coming up'}.\n\n` +
          `${ctx.when || ''}\n\n` +
          `${ctx.joiningDetails || 'Joining details will follow before the call.'}\n\n${SIGN_OFF}`,
        inApp: `Interview reminder${ctx.timeRemaining ? ` — ${ctx.timeRemaining}` : ctx.when ? ` — ${ctx.when}` : ''}.`
      };

    case 'interview_outcome_due':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `How did the interview with ${ctx.talentName || 'the candidate'} go?`,
        body: withAction(
          `${hi}\n\nYour interview with ${ctx.talentName || 'the candidate'}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is marked as held.\n\n` +
          'Tell us what you would like to do next: make them an offer, or let us know they are ' +
          'not the right fit so we can keep looking. Either way we take it from there.',
          ctx, 'Make the decision'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview with ${ctx.talentName || 'a candidate'} is done. Make an offer, or tell us they are not a fit.`
      };

    case 'interview_completed':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Thanks for interviewing${ctx.companyName ? ` with ${ctx.companyName}` : ''}`,
        body: withAction(
          `${hi}\n\nYour interview${ctx.companyName ? ` with ${ctx.companyName}` : ''}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is marked as held.\n\n` +
          'They are deciding now. We will come back to you either way, and you do not need to ' +
          'chase anyone in the meantime.',
          ctx, 'Open your opportunities'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview marked as held. You will hear back either way.`
      };

    case 'interview_did_not_happen':
      return {
        module: 'interviews',
        alsoInApp: true,
        subject: `Interview did not take place${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThis interview has been recorded as not having taken place.` +
          (ctx.reason ? `\n\n${ctx.reason}` : '') +
          '\n\nYour Kongila team will be in touch to set up another time.',
          ctx, 'Open the interview'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Interview did not take place. Kongila will arrange another time.`
      };

    // ── Offer ───────────────────────────────────────────────────────────────
    case 'offer_submitted_for_review':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `Offer submitted for review${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.clientName || 'A client'} submitted an offer for ${ctx.talentName || 'a candidate'}` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}. Review the proposed terms before sending anything to the candidate.` +
          (ctx.rateSummary ? `\n\n${ctx.rateSummary}` : ''),
          ctx, 'Review offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.clientName || 'A client'} submitted an offer for ${ctx.talentName || 'a candidate'}${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}. Review it before sending to the candidate.`
      };

    case 'offer_approved_by_kongila':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `Your offer has been approved${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nWe have reviewed your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}` +
          `${ctx.talentName ? ` to ${ctx.talentName}` : ''} and the terms are approved.` +
          (ctx.rateSummary ? `\n\n${ctx.rateSummary}` : '') +
          `\n\nIt has not gone to the candidate yet. We will send it shortly and let you know ` +
          `the moment it is with them.`,
          ctx, 'View the offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} was approved. It goes to the candidate next.`
      };

    case 'offer_sent_to_talent':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `Your offer is with ${ctx.talentName || 'the candidate'}`,
        body: withAction(
          `${hi}\n\nWe have put your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} to ` +
          `${ctx.talentName || 'the candidate'}. They have it now and we will tell you as soon ` +
          `as they answer.`,
          ctx, 'Track the offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is with ${ctx.talentName || 'the candidate'}.`
      };

    case 'offer_revision_requested':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `We need a change to your offer${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nBefore we put your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} to ` +
          `${ctx.talentName || 'the candidate'}, we need something changed.` +
          (ctx.reason ? `\n\n${ctx.reason}` : '') +
          `\n\nUpdate the offer and send it back to us, and we will review it again straight away.`,
          ctx, 'Update the offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} needs a change before it can go out.`
      };

    case 'offer_rejected_by_kongila':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `We are not taking this offer forward${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nWe have not taken your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}` +
          `${ctx.talentName ? ` to ${ctx.talentName}` : ''} forward.` +
          (ctx.reason ? `\n\n${ctx.reason}` : '') +
          `\n\nYour account manager will be in touch to talk through the options.`,
          ctx, 'View the offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} was not taken forward.`
      };

    case 'offer_expired':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `Your offer expired${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'The candidate'} did not answer your offer` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} before the deadline, so it has closed.` +
          `\n\nThe role is open again. Your account manager can reissue the offer or put ` +
          `another candidate forward.`,
          ctx, 'View the offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Your offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} expired without an answer.`
      };

    case 'offer_withdrawn':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `An offer has been withdrawn${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThe offer you were sent${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} has been ` +
          `withdrawn and is no longer open.` +
          (ctx.reason ? `\n\n${ctx.reason}` : '') +
          `\n\nWe are sorry for the change. Your profile stays with us and we will be in touch ` +
          `about other roles.`,
          ctx, 'Open your portal'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `The offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} was withdrawn.`
      };

    case 'offer_extended':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `You have an offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\n${company} has made you an offer${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.` +
          (ctx.rateSummary ? `\n\n${ctx.rateSummary}` : '') +
          (ctx.expiresIn ? `\n\nPlease respond within ${ctx.expiresIn}.` : ''),
          ctx, 'Review the offer'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Offer from ${company}${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.`
      };

    case 'offer_accepted':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `${ctx.talentName || 'The candidate'} accepted your offer`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'The candidate'} has accepted the offer` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}. We are preparing the contract now ` +
          `and will send it to both sides to sign.`,
          ctx, 'View the placement'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.talentName || 'The candidate'} accepted the offer.`
      };

    case 'all_candidates_rejected':
      // Operations only. A request with nobody left on it stalls silently
      // otherwise: the client has stopped clicking and nobody is told.
      return {
        module: 'matches',
        alsoInApp: true,
        subject: `Every candidate rejected for ${role}`,
        body: withAction(
          `${hi}\n\n${ctx.clientName || 'The client'} has rejected every candidate submitted ` +
          `for ${role}. There is nobody left on the request.` +
          `${ctx.reason ? `\n\nThe last reason given: ${ctx.reason}` : ''}\n\n` +
          `A discovery call is the usual next step, to find out what the shortlist is missing.`,
          ctx, 'Open the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Every candidate for ${role} was rejected. A discovery call is needed.`
      };

    case 'offer_declined':
      return {
        module: 'offers',
        alsoInApp: true,
        subject: `${ctx.talentName || 'The candidate'} declined the offer`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'The candidate'} has declined the offer` +
          `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}.` +
          (ctx.reason ? `\n\nReason given: ${ctx.reason}` : '') +
          `\n\nYour account manager will be in touch about the other candidates on your shortlist.`,
          ctx, 'View your shortlist'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.talentName || 'The candidate'} declined the offer.`
      };

    // ── Contract ────────────────────────────────────────────────────────────
    case 'contract_ready':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `Your contract is ready to sign${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThe contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is ready for your signature. ` +
          `Please read it in full before signing.` +
          (ctx.rateSummary ? `\n\n${ctx.rateSummary}` : ''),
          ctx, 'Read and sign'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Contract ready to sign${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}.`
      };

    case 'contract_signed':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: 'Contract signed',
        body: withAction(
          `${hi}\n\nThe contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} has been signed by both sides` +
          `${ctx.talentName ? ` and ${ctx.talentName} is confirmed` : ''}. Onboarding starts next.`,
          ctx, 'View the contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Contract signed. Onboarding starts next.'
      };

    // ── Contracts by upload ─────────────────────────────────────────────────
    case 'contract_document_sent':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `Your contract is ready to sign${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nYour contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is ready. `
          + 'Download it, read it in full, sign it, and upload the signed copy in your portal.'
          + (ctx.rateSummary ? `\n\n${ctx.rateSummary}` : '')
          + (ctx.deadline ? `\n\nPlease return it by ${ctx.deadline}.` : ''),
          ctx, 'Open your contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Contract ready to sign${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}. Download it and upload your signed copy.`
      };

    case 'contract_document_reminder':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `A reminder: your contract is waiting${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nYour contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} is still waiting for a signed copy`
          + `${ctx.daysWaiting ? `, ${ctx.daysWaiting} day${ctx.daysWaiting === 1 ? '' : 's'} after it was sent` : ''}. `
          + 'Download it, sign it, and upload the signed copy in your portal.'
          + (ctx.deadline ? `\n\nPlease return it by ${ctx.deadline}.` : ''),
          ctx, 'Open your contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Your signed contract is still outstanding.'
      };

    case 'contract_copy_received':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `Signed contract returned${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.signerName || 'A party'} has returned their signed contract`
          + `${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}`
          + `${ctx.fileName ? ` (${ctx.fileName})` : ''}. It is waiting for you to check and approve it.`,
          ctx, 'Review the signed copy'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.signerName || 'A party'} returned their signed contract. It needs approving.`
      };

    case 'contract_copy_rejected':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `Your signed contract needs re-sending${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThe signed copy you uploaded${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} could not be accepted.`
          + (ctx.reason ? `\n\n${ctx.reason}` : '')
          + '\n\nPlease download the contract again, sign it, and upload a new copy.',
          ctx, 'Upload another copy'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Your signed contract was not accepted. Please upload another copy.'
      };

    case 'contract_executed':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `Contract complete${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nBoth parties have signed${ctx.roleTitle ? ` the contract for ${ctx.roleTitle}` : ''} `
          + 'and it is now in force. A copy is in your portal whenever you need it.'
          + (ctx.startDate ? `\n\nThe engagement starts on ${ctx.startDate}.` : ''),
          ctx, 'View the contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Your contract is complete and in force.'
      };

    case 'contract_signature_recorded':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `${ctx.signerName || 'A party'} signed${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.signerName || 'A party'} signed the contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}. ` +
          (ctx.bothParties ? 'Both parties have now signed; review the contract and continue the activation steps.' : 'The other party still needs to sign.'),
          ctx, 'Review contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.signerName || 'A party'} signed${ctx.roleTitle ? ` the contract for ${ctx.roleTitle}` : ''}${ctx.bothParties ? '; both signatures are complete.' : '; awaiting the other signature.'}`
      };

    // ── Operations telling operations ───────────────────────────────────────
    case 'ops_role_assigned': {
      // Nobody in operations is advancing anywhere. This says who has been
      // put in their care and leaves it at that.
      const assigned = ctx.talentName || ctx.companyName || '';
      const asRole = ctx.stageName ? ` as their ${String(ctx.stageName).toLowerCase()}` : '';
      return {
        module: 'account',
        alsoInApp: true,
        subject: assigned
          ? `${assigned} has been assigned to you`
          : 'Something has been assigned to you to manage',
        body: withAction(
          `${hi}\n\n` +
          (ctx.reason
            || (assigned
              ? `${assigned} has been assigned to you${asRole}.`
              : 'Something has been assigned to you to manage.')) +
          '\n\nFrom now on their updates come to you. Open the portal when you can ' +
          'and see where they are.',
          ctx, 'Open the admin portal'
        ) + `\n\n${SIGN_OFF}`,
        inApp: assigned
          ? `${assigned} has been assigned to you${asRole}.`
          : (ctx.reason || 'Something has been assigned to you to manage.')
      };
    }

    case 'ops_review_waiting':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: ctx.stageName
          ? `${ctx.stageName}: a submission is waiting to be marked`
          : 'A submission is waiting to be marked',
        body: withAction(
          `${hi}\n\n` +
          (ctx.reason || 'A candidate submitted work that is waiting for a mark.'),
          ctx, 'Open it'
        ) + `\n\n${SIGN_OFF}`,
        inApp: ctx.reason || 'A submission is waiting to be marked.'
      };

    // ── Vetting ─────────────────────────────────────────────────────────────
    case 'stage_advanced':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: ctx.stageName ? `You have advanced to ${ctx.stageName}` : 'Your application has advanced',
        body: withAction(
          `${hi}\n\nGood news — your application has moved forward` +
          `${ctx.stageName ? ` to ${ctx.stageName}` : ''}. ` +
          `Log in to see what happens next and anything we need from you.`,
          ctx, 'View your progress'
        ) + `\n\n${SIGN_OFF}`,
        inApp: ctx.stageName ? `Advanced to ${ctx.stageName}.` : 'Your application advanced.'
      };

    case 'application_rejected':
      // Worth being careful with. A rejection is a real moment for someone,
      // so it is short, direct, and does not pretend to be good news.
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: 'An update on your Kongila application',
        body:
          `${hi}\n\nThank you for the time you put into your application. ` +
          `We are not taking it further at this stage.\n\n` +
          (ctx.reason ? `${ctx.reason}\n\n` : '') +
          `You are welcome to apply again in future, and we keep your profile on file.\n\n${SIGN_OFF}`,
        inApp: 'An update on your application.'
      };

    // ── Vetting, stage by stage ───────────────────────────────────────────

    case 'assessment_assigned':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `Your skill assessment is ready${ctx.deadline ? ` — due ${ctx.deadline}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.stageName || 'A skill assessment'} has been assigned to you as part of your Kongila vetting.` +
          (ctx.deadline
            ? `\n\nIt is due by ${ctx.deadline}${ctx.timeRemaining ? `, which is ${ctx.timeRemaining} from now` : ''}. ` +
              'You can start it whenever suits you before then.'
            : '\n\nThere is no deadline on this one, but the sooner you sit it the sooner we can move you on.'),
          ctx, 'Start the assessment'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Skill assessment assigned${ctx.deadline ? `, due ${ctx.deadline}` : ''}.`
      };

    case 'assessment_marked':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `Your skill assessment has been marked${ctx.score ? ` — ${ctx.score}` : ''}`,
        body: withAction(
          `${hi}\n\nYour skill assessment has been marked.` +
          (ctx.score ? `\n\nYou scored ${ctx.score}${ctx.passMark ? ` against a pass mark of ${ctx.passMark}` : ''}.` : '') +
          (ctx.feedback ? `\n\nFrom the reviewer:\n${ctx.feedback}` : ''),
          ctx, 'See your result'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Skill assessment marked${ctx.score ? `: ${ctx.score}` : ''}.`
      };

    case 'remote_readiness_requested':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: 'Show us your remote working setup',
        body: withAction(
          `${hi}\n\nYou have reached the Remote Readiness stage. We need four photographs ` +
          'of where and what you work with.\n\n' +
          '  1. Your workspace, taken from far enough back to see the room\n' +
          '  2. The computer you will work on, switched on\n' +
          '  3. Your power backup — inverter, generator, UPS or power bank\n' +
          '  4. Your router or modem, or a speed test taken where you work' +
          (ctx.note ? `\n\nFrom the team:\n${ctx.note}` : '') +
          '\n\nPhotographs from your phone are fine. We are checking that the setup ' +
          'holds up over a working day, not photography.',
          ctx, 'Upload your setup'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Remote readiness evidence requested: four photos of your setup.'
      };

    case 'remote_readiness_changes_requested':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: 'We need another look at part of your setup',
        body: withAction(
          `${hi}\n\nThank you for sending those through. We need one or more of them again ` +
          'before we can move you on.' +
          (ctx.feedback ? `\n\nWhat we need:\n${ctx.feedback}` : '') +
          '\n\nOnly the items listed need replacing; the rest are fine as they are.',
          ctx, 'Upload again'
        ) + `\n\n${SIGN_OFF}`,
        inApp: 'Remote readiness: some evidence needs uploading again.'
      };

    case 'work_simulation_assigned':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `A work simulation has been set for you${ctx.deadline ? ` — due ${ctx.deadline}` : ''}`,
        body: withAction(
          `${hi}\n\n${ctx.stageName || 'A work simulation'} has been set for you. ` +
          'This is a piece of real work rather than a test, so take the time it deserves.' +
          (ctx.deadline
            ? `\n\nIt is due by ${ctx.deadline}${ctx.timeRemaining ? `, which is ${ctx.timeRemaining} from now` : ''}.`
            : ''),
          ctx, 'Open the task'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Work simulation assigned${ctx.deadline ? `, due ${ctx.deadline}` : ''}.`
      };

    case 'work_simulation_marked':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `Your work simulation has been marked${ctx.score ? ` — ${ctx.score}` : ''}`,
        body: withAction(
          `${hi}\n\nYour work simulation has been reviewed.` +
          (ctx.score ? `\n\nYou scored ${ctx.score}.` : '') +
          (ctx.feedback ? `\n\nFrom the reviewer:\n${ctx.feedback}` : ''),
          ctx, 'See your result'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Work simulation marked${ctx.score ? `: ${ctx.score}` : ''}.`
      };

    case 'vetting_stage_result':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `${ctx.stageName || 'A vetting stage'} — your result`,
        body: withAction(
          `${hi}\n\nWe have finished reviewing ${ctx.stageName || 'this stage'} of your vetting.` +
          (ctx.score ? `\n\nYou scored ${ctx.score}.` : '') +
          (ctx.feedback ? `\n\n${ctx.feedback}` : '') +
          '\n\nYour dashboard shows what happens next.',
          ctx, 'Open your dashboard'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.stageName || 'Stage'} result is in${ctx.score ? `: ${ctx.score}` : ''}.`
      };

    case 'vetting_complete':
      // Only ever sent once every stage is actually settled. A grade with no
      // finished assessment behind it is not a grade.
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: 'Your Kongila vetting is complete',
        body: withAction(
          `${hi}\n\nYou have finished Kongila's vetting.` +
          (ctx.grade ? `\n\nYour classification is ${ctx.grade}.` : '') +
          '\n\nYou are now visible to clients looking for people with your skills, and we will be ' +
          'in touch as soon as there is an opportunity worth your time.',
          ctx, 'See your scorecard'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Vetting complete${ctx.grade ? ` — ${ctx.grade}` : ''}.`
      };

    case 'profile_rereview_required':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `${ctx.talentName || 'A candidate'} changed their profile after classification`,
        body: withAction(
          `${hi}\n\n${ctx.talentName || 'A vetted candidate'} has edited part of their profile that ` +
          'their classification was based on, so it needs re-reviewing before the change is reflected to clients.' +
          (ctx.reason ? `\n\nWhat changed: ${ctx.reason}` : ''),
          ctx, 'Review the change'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.talentName || 'A candidate'} needs re-review after a profile change.`
      };

    case 'support_ticket_opened':
      return {
        module: 'support', alsoInApp: true,
        subject: `We received your support request: ${role}`,
        body: withAction(`${hi}\n\nYour support request has been received.` + (ctx.reason ? `\n\n${ctx.reason}` : ''), ctx, 'View support requests') + `\n\n${SIGN_OFF}`,
        inApp: `Support request received: ${role}.`
      };

    case 'support_ticket_opened_for_ops':
      return {
        module: 'support', alsoInApp: true,
        subject: `New support request: ${role}`,
        body: withAction(`${hi}\n\n${ctx.talentName || ctx.clientName || 'A user'} opened a support request.` + (ctx.reason ? `\n\n${ctx.reason}` : ''), ctx, 'Open support') + `\n\n${SIGN_OFF}`,
        inApp: `New support request: ${role}.`
      };

    case 'support_ticket_reply':
      return {
        module: 'support', alsoInApp: true,
        subject: `${role} — new reply`,
        body: withAction(`${hi}\n\nThere is a new reply on your support request.` + (ctx.reason ? `\n\n${ctx.reason}` : ''), ctx, 'View reply') + `\n\n${SIGN_OFF}`,
        inApp: `New reply on ${role}.`
      };

    case 'support_ticket_reply_for_ops':
      return {
        module: 'support', alsoInApp: true,
        subject: `${role} — requester replied`,
        body: withAction(`${hi}\n\n${ctx.talentName || ctx.clientName || 'The requester'} replied to a support ticket.` + (ctx.reason ? `\n\n${ctx.reason}` : ''), ctx, 'Open support') + `\n\n${SIGN_OFF}`,
        inApp: `Requester replied to ${role}.`
      };

    case 'support_ticket_resolved':
      return {
        module: 'support', alsoInApp: true,
        subject: `${role} — resolved`,
        body: withAction(`${hi}\n\nYour support request has been marked resolved. Reply to the ticket if you still need help.`, ctx, 'View support requests') + `\n\n${SIGN_OFF}`,
        inApp: `${role} was resolved.`
      };

    case 'certification_expiring':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `${ctx.documentName || 'A certification'} expires ${ctx.deadline || 'soon'}`,
        body: withAction(
          `${hi}\n\n${ctx.documentName || 'One of your certifications'} on file with Kongila expires ` +
          `${ctx.deadline ? `on ${ctx.deadline}` : 'in the next 30 days'}. ` +
          'Upload the renewed certificate when you have it so your profile stays current for clients.',
          ctx, 'Update your documents'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.documentName || 'A certification'} expires ${ctx.deadline || 'soon'}.`
      };

    // ── Opportunities, talent side ────────────────────────────────────────

    case 'submitted_to_client':
      return {
        module: 'matches',
        alsoInApp: true,
        subject: `You have been put forward for ${role}`,
        body: withAction(
          `${hi}\n\nWe have submitted your profile to ${company} for ${role}.` +
          '\n\nThere is nothing you need to do yet. If they want to meet you we will come back with ' +
          'interview times, and you can accept or propose another slot.',
          ctx, 'See the opportunity'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Submitted to ${company} for ${role}.`
      };

    case 'talent_hired':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `${company} would like to hire you — ${role}`,
        body: withAction(
          `${hi}\n\n${company} has chosen you for ${role}.` +
          (ctx.rateSummary ? `\n\n${ctx.rateSummary}` : '') +
          '\n\nYour contract is the next step. Read it in full before you sign.',
          ctx, 'Read your contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${company} wants to hire you for ${role}.`
      };

    case 'talent_not_selected':
      // In-app only by design, per the FRD. A rejection for one opportunity
      // is not worth an email to someone who is still on the books.
      return {
        module: 'matches',
        alsoInApp: true,
        subject: `An update on ${role}`,
        body:
          `${hi}\n\n${company} has gone with someone else for ${role}.` +
          '\n\nThis does not affect your standing with Kongila and you stay in the pool for ' +
          `everything else that fits.\n\n${SIGN_OFF}`,
        inApp: `Not selected for ${role}.`
      };

    // ── Money ─────────────────────────────────────────────────────────────

    case 'invoice_issued':
      return {
        module: 'finance',
        alsoInApp: true,
        subject: `Invoice ${ctx.reference || ''} from Kongila`.trim(),
        body: withAction(
          `${hi}\n\nYour invoice${ctx.reference ? ` ${ctx.reference}` : ''} is ready.` +
          (ctx.amount ? `\n\nAmount: ${ctx.amount}` : '') +
          (ctx.dueDate ? `\nDue: ${ctx.dueDate}` : ''),
          ctx, 'View the invoice'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Invoice ${ctx.reference || ''} issued${ctx.amount ? ` — ${ctx.amount}` : ''}.`.trim()
      };

    case 'invoice_overdue':
      return {
        module: 'finance',
        alsoInApp: true,
        subject: `Invoice ${ctx.reference || ''} is overdue`.replace('  ', ' '),
        body: withAction(
          `${hi}\n\nInvoice${ctx.reference ? ` ${ctx.reference}` : ''}` +
          (ctx.amount ? ` for ${ctx.amount}` : '') +
          ` was due${ctx.dueDate ? ` on ${ctx.dueDate}` : ''}` +
          (ctx.daysOverdue ? `, which is ${ctx.daysOverdue} day${ctx.daysOverdue === 1 ? '' : 's'} ago` : '') +
          '.\n\nIf it has already been paid, ignore this and let us know so we can reconcile it.',
          ctx, 'Settle the invoice'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Invoice ${ctx.reference || ''} is overdue.`.replace('  ', ' ')
      };

    case 'invoice_paid':
      return {
        module: 'finance',
        alsoInApp: true,
        subject: `Payment received${ctx.reference ? ` — ${ctx.reference}` : ''}`,
        body:
          `${hi}\n\nWe have received your payment${ctx.amount ? ` of ${ctx.amount}` : ''}` +
          `${ctx.reference ? ` against ${ctx.reference}` : ''}. Thank you.\n\n${SIGN_OFF}`,
        inApp: `Payment received${ctx.amount ? ` — ${ctx.amount}` : ''}.`
      };

    case 'payout_sent':
      return {
        module: 'finance',
        alsoInApp: true,
        subject: `Your payout is on its way${ctx.amount ? ` — ${ctx.amount}` : ''}`,
        body: withAction(
          `${hi}\n\nWe have sent your payout${ctx.amount ? ` of ${ctx.amount}` : ''}` +
          `${ctx.reference ? ` (${ctx.reference})` : ''}.` +
          '\n\nHow long it takes to land depends on your bank.',
          ctx, 'See your earnings'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Payout sent${ctx.amount ? ` — ${ctx.amount}` : ''}.`
      };

    case 'payout_failed':
      return {
        module: 'finance',
        alsoInApp: true,
        subject: 'A payout did not go through',
        body: withAction(
          `${hi}\n\nA payout${ctx.amount ? ` of ${ctx.amount}` : ''}` +
          `${ctx.reference ? ` (${ctx.reference})` : ''} did not complete.` +
          (ctx.reason ? `\n\n${ctx.reason}` : '') +
          '\n\nNothing has been lost. Check the payment details on file and we will try again.',
          ctx, 'Check your details'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `A payout did not go through${ctx.amount ? ` — ${ctx.amount}` : ''}.`
      };

    // ── Contracts, the rest of the lifecycle ──────────────────────────────

    case 'contract_renewal_due':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `A contract is up for renewal${ctx.deadline ? ` on ${ctx.deadline}` : ''}`,
        body: withAction(
          `${hi}\n\nThe contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}` +
          `${ctx.companyName ? ` with ${ctx.companyName}` : ''} ends ` +
          `${ctx.deadline ? `on ${ctx.deadline}` : 'in the next 30 days'}.` +
          '\n\nIf it should continue, now is the time to say so.',
          ctx, 'Open the contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Contract renewal due${ctx.deadline ? ` ${ctx.deadline}` : ''}.`
      };

    case 'contract_terminated':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `A contract has ended${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThe contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}` +
          `${ctx.companyName ? ` with ${ctx.companyName}` : ''} has ended.` +
          (ctx.reason ? `\n\n${ctx.reason}` : '') +
          '\n\nThe signed contract stays in your records.',
          ctx, 'Open your contracts'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Contract ended${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}.`
      };

    case 'contract_voided':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `A contract has been voided${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}`,
        body: withAction(
          `${hi}\n\nThe contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''} has been voided and is ` +
          'no longer in force.' +
          (ctx.reason ? `\n\nWhy: ${ctx.reason}` : '') +
          '\n\nA voided contract is never edited. If a corrected version is needed it will be reissued ' +
          'as a new one.',
          ctx, 'Open your contracts'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Contract voided${ctx.roleTitle ? ` — ${ctx.roleTitle}` : ''}.`
      };

    case 'contract_unsigned_chase':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `A contract has been waiting ${ctx.overdueBy || 'a while'} for signature`,
        body: withAction(
          `${hi}\n\nThe contract${ctx.roleTitle ? ` for ${ctx.roleTitle}` : ''}` +
          `${ctx.talentName ? ` with ${ctx.talentName}` : ''} has been unsigned for ` +
          `${ctx.overdueBy || 'over two weeks'}.` +
          '\n\nWorth a direct follow-up rather than another automated nudge.',
          ctx, 'Open the contract'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Contract unsigned for ${ctx.overdueBy || 'over two weeks'}.`
      };

    case 'compliance_document_expiring':
      return {
        module: 'contracts',
        alsoInApp: true,
        subject: `${ctx.documentName || 'A compliance document'} expires ${ctx.deadline || 'soon'}`,
        body: withAction(
          `${hi}\n\n${ctx.documentName || 'A compliance document'}` +
          `${ctx.talentName ? ` for ${ctx.talentName}` : ''} expires ` +
          `${ctx.deadline ? `on ${ctx.deadline}` : 'within 30 days'}.`,
          ctx, 'Open compliance'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${ctx.documentName || 'A document'} expires ${ctx.deadline || 'soon'}.`
      };

    // ── Operations, internal ──────────────────────────────────────────────

    case 'sla_breach':
      return {
        module: 'vetting',
        alsoInApp: true,
        subject: `SLA breach — ${ctx.breachedStage || 'a stage'} is ${ctx.overdueBy || 'overdue'}`,
        body: withAction(
          `${hi}\n\n${ctx.breachedStage || 'A stage'}` +
          `${ctx.talentName ? ` for ${ctx.talentName}` : ''}` +
          `${ctx.companyName ? ` at ${ctx.companyName}` : ''} has passed its SLA` +
          `${ctx.overdueBy ? ` by ${ctx.overdueBy}` : ''}.`,
          ctx, 'Open it'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `SLA breach on ${ctx.breachedStage || 'a stage'}${ctx.overdueBy ? ` — ${ctx.overdueBy} over` : ''}.`
      };

    case 'client_at_risk':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `${company} has moved to At Risk`,
        body: withAction(
          `${hi}\n\n${company}'s health score has dropped to the At Risk threshold.` +
          (ctx.reason ? `\n\n${ctx.reason}` : ''),
          ctx, 'Open the client'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `${company} is now At Risk.`
      };

    case 'sourcing_required':
      return {
        module: 'requests',
        alsoInApp: true,
        subject: `Sourcing needed — ${role}${ctx.companyName ? ` for ${ctx.companyName}` : ''}`,
        body: withAction(
          `${hi}\n\n${role}${ctx.companyName ? ` for ${ctx.companyName}` : ''} has been flagged as ` +
          'needing sourcing: the vetted pool does not currently hold anyone who fits.' +
          (ctx.reason ? `\n\n${ctx.reason}` : ''),
          ctx, 'Open the request'
        ) + `\n\n${SIGN_OFF}`,
        inApp: `Sourcing needed for ${role}.`
      };

    case 'critical_setting_changed':
      return {
        module: 'account',
        alsoInApp: true,
        subject: `${ctx.settingName || 'A platform setting'} was changed`,
        body:
          `${hi}\n\n${ctx.changedBy || 'Someone'} changed ${ctx.settingName || 'a platform setting'}` +
          (ctx.previousValue !== undefined && ctx.newValue !== undefined
            ? ` from ${ctx.previousValue} to ${ctx.newValue}`
            : '') +
          '.\n\nYou are getting this because changes to fees and integrations affect every account ' +
          `on the platform.\n\n${SIGN_OFF}`,
        inApp: `${ctx.settingName || 'A setting'} changed${ctx.changedBy ? ` by ${ctx.changedBy}` : ''}.`
      };

    default: {
      // A new event added to the union without a template lands here rather
      // than sending an empty email.
      const unreachable: never = event;
      throw new Error(`No notification template for "${unreachable}".`);
    }
  }
}

/** Every event, for tests and for a settings screen that lists them. */
export const ALL_NOTIFICATION_EVENTS: NotificationEvent[] = [
  'email_verification', 'password_reset', 'team_invitation', 'account_manager_assigned',
  'account_manager_assignment', 'account_manager_removed', 'request_assigned',
  'operator_role_changed', 'operator_account_suspended', 'operator_account_suspended_notice',
  'operator_account_restored',
  // all_candidates_rejected had a template and was never in this list, so
  // anything iterating the events — settings screens, tests — did not know
  // it existed.
  'request_received', 'new_request_for_ops', 'candidates_ready', 'all_candidates_rejected',
  'client_call_requested', 'client_call_responded', 'client_call_scheduled',
  'request_message_from_admin', 'request_message_from_client',
  'interview_requested', 'interview_request_sent', 'interview_request_declined',
  'interview_sent_to_talent',
  'interview_invitation', 'interview_confirmed', 'interview_declined_by_talent',
  'interview_new_time_proposed', 'interview_reschedule_waiting_on_client', 'interview_reschedule_submitted',
  'interview_reschedule_request_declined', 'interview_counter_declined',
  'interview_scheduled', 'interview_rescheduled', 'interview_reminder',
  'interview_outcome_due', 'interview_completed', 'interview_did_not_happen',
  'offer_submitted_for_review', 'offer_approved_by_kongila', 'offer_revision_requested',
  'offer_rejected_by_kongila', 'offer_sent_to_talent', 'offer_extended', 'offer_accepted',
  'offer_declined', 'offer_withdrawn', 'offer_expired',
  'contract_ready', 'contract_signed', 'contract_signature_recorded', 'contract_renewal_due', 'contract_terminated',
  'contract_voided', 'contract_unsigned_chase', 'compliance_document_expiring',
  'contract_document_sent', 'contract_document_reminder', 'contract_copy_received',
  'contract_copy_rejected', 'contract_executed',
  'ops_role_assigned', 'ops_review_waiting',
  'stage_advanced', 'application_rejected',
  'assessment_assigned', 'assessment_marked',
  'remote_readiness_requested', 'remote_readiness_changes_requested',
  'work_simulation_assigned', 'work_simulation_marked',
  'vetting_stage_result', 'vetting_complete',
  'profile_rereview_required', 'certification_expiring',
  'support_ticket_opened', 'support_ticket_opened_for_ops', 'support_ticket_reply',
  'support_ticket_reply_for_ops', 'support_ticket_resolved',
  'submitted_to_client', 'talent_hired', 'talent_not_selected',
  'invoice_issued', 'invoice_overdue', 'invoice_paid',
  'payout_sent', 'payout_failed',
  'sla_breach', 'client_at_risk', 'sourcing_required', 'critical_setting_changed'
];
