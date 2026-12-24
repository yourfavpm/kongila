import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { salaryConsistency } from '@kongila/workflows';

import { apiFetch } from '../lib/apiFetch';
import { uploadFile, fileSizeLabel } from '../lib/uploadFile';

/**
 * Create Offer.
 *
 * A full page, not a drawer. An offer is the commercial agreement behind an
 * engagement that may run for years, and it was being typed into a panel the
 * width of a phone, with one rate field standing in for four different
 * commercial models.
 *
 * Five steps, and only the fields the chosen service actually uses. A direct
 * hire is agreed as an annual salary; a project is a fee against milestones;
 * a managed workforce is priced per seat. Showing all of those at once is how
 * a client ends up entering a monthly rate for a project.
 *
 * The draft is a row on the server, saved as the client types. Closing the
 * tab, losing the connection or moving to another machine all find the offer
 * where it was left. Nothing about a draft reaches operations or the
 * candidate: it has status 'draft' and both queues filter it out.
 *
 * Submission goes to Kongila, not to the candidate. That is said on the page
 * because a client who believes the candidate already has the offer will not
 * chase it, and because it is the single most common misunderstanding in the
 * whole flow.
 */

// ─── Palette ────────────────────────────────────────────────────────────────
// Solid colours. Depth comes from layout and spacing.

const NAVY = '#14213D';
const BLUE = '#1455C0';
const PALE = '#EFF6FF';
const CHARCOAL = '#334155';
const MUTED = '#64748B';
const LINE = '#E2E8F0';
const OFF_WHITE = '#F8FAFC';

type ServiceLine = 'placement' | 'outsourcing' | 'managed_workforce' | 'project' | null;

function serviceLineOf(serviceType?: string | null): ServiceLine {
  const key = String(serviceType || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['hire_talent', 'direct_hire', 'placement'].includes(key)) return 'placement';
  if (['outsource_talent', 'talent_outsourcing', 'outsourcing'].includes(key)) return 'outsourcing';
  if (['managed_workforce', 'managed_service'].includes(key)) return 'managed_workforce';
  if (['project_execution', 'project_management', 'project'].includes(key)) return 'project';
  return null;
}

const SERVICE_LABELS: Record<string, string> = {
  placement: 'Direct hire',
  outsourcing: 'Outsourced talent',
  managed_workforce: 'Managed workforce',
  project: 'Project execution'
};

const STEPS = [
  { key: 'engagement', label: 'Engagement' },
  { key: 'compensation', label: 'Compensation' },
  { key: 'specifics', label: 'Service terms' },
  { key: 'extras', label: 'Additional terms' },
  { key: 'review', label: 'Review & submit' }
] as const;

type StepKey = typeof STEPS[number]['key'];

const CURRENCIES = ['USD', 'NGN', 'GBP', 'EUR', 'KES', 'ZAR', 'GHS'];

const PAYMENT_PERIODS: Record<string, { value: string; label: string }[]> = {
  placement: [
    { value: 'annual', label: 'Annual salary' },
    { value: 'monthly', label: 'Monthly salary' }
  ],
  outsourcing: [
    { value: 'monthly', label: 'Monthly' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'fortnightly', label: 'Fortnightly' },
    { value: 'hourly', label: 'Hourly' }
  ],
  managed_workforce: [
    { value: 'monthly', label: 'Per seat, monthly' },
    { value: 'quarterly', label: 'Per seat, quarterly' }
  ],
  project: [
    { value: 'milestone', label: 'Against milestones' },
    { value: 'on_completion', label: 'On completion' },
    { value: 'monthly', label: 'Monthly instalments' }
  ]
};

const DEFAULT_PERIOD: Record<string, string> = {
  placement: 'annual',
  outsourcing: 'monthly',
  managed_workforce: 'monthly',
  project: 'milestone'
};

const DEFAULT_MODEL: Record<string, string> = {
  placement: 'annual_salary',
  outsourcing: 'flat_rate',
  managed_workforce: 'per_seat',
  project: 'project_fee'
};

interface Milestone {
  name: string;
  description?: string;
  dueDate?: string;
  percent?: number | '';
  amountUsd?: number | '';
}

export default function CreateOfferWorkspace({
  currentUser,
  talent,
  request,
  matchId,
  existingOffer,
  onClose,
  onSubmitted
}: {
  currentUser?: any;
  talent: any;
  request: any;
  matchId: string;
  /** Reopening a draft, or an offer Kongila sent back for a change. */
  existingOffer?: any;
  onClose: () => void;
  onSubmitted: (offer: any) => void;
}) {
  const serviceType = existingOffer?.service_type
    || request?.serviceType || request?.service_type || request?.payload?.serviceType;
  const line = serviceLineOf(serviceType);

  const [step, setStep] = useState<StepKey>('engagement');
  const [offerId, setOfferId] = useState<string | null>(existingOffer?.id ? String(existingOffer.id) : null);
  const [fields, setFields] = useState<Record<string, any>>(() => seedFields(existingOffer, request, talent, line));
  const [milestones, setMilestones] = useState<Milestone[]>(() => seedMilestones(existingOffer));

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [touched, setTouched] = useState(false);

  const set = useCallback((patch: Record<string, any>) => {
    setFields(current => ({ ...current, ...patch }));
    setTouched(true);
  }, []);

  // ── Draft persistence ───────────────────────────────────────────────
  //
  // Debounced, because a keystroke is not a save and a request per keystroke
  // is how a form becomes unusable on a slow connection. A failure is shown
  // and the typing is kept: the one thing that must never happen is the
  // client losing what they wrote because a request did not land.

  const latest = useRef({ fields, milestones, offerId });
  latest.current = { fields, milestones, offerId };

  const saveDraft = useCallback(async (): Promise<string | null> => {
    const { fields: now, milestones: plan, offerId: id } = latest.current;
    setSaveState('saving');
    try {
      const response = await apiFetch('/api/offers', {
        method: 'POST',
        body: JSON.stringify({
          action: 'draft',
          offerId: id,
          requestId: request?.id,
          matchId,
          talentId: talent?.id,
          fields: now,
          milestones: line === 'project' ? plan : undefined
        })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The draft was not saved.');
      const savedId = body?.offer?.id ? String(body.offer.id) : id;
      if (savedId && savedId !== id) setOfferId(savedId);
      setSaveState('saved');
      return savedId;
    } catch (cause: any) {
      console.warn('[create offer] draft not saved:', cause?.message);
      setSaveState('failed');
      return null;
    }
  }, [request?.id, matchId, talent?.id, line]);

  useEffect(() => {
    if (!touched) return;
    const timer = setTimeout(() => { void saveDraft(); }, 1200);
    return () => clearTimeout(timer);
  }, [fields, milestones, touched, saveDraft]);

  // ── Validation ──────────────────────────────────────────────────────
  //
  // The same rules the server applies, so the client is told before they
  // press submit rather than after. The server is still the one that
  // decides; this is a courtesy, not the check.

  const problems = useMemo(() => validate(fields, milestones, line), [fields, milestones, line]);
  const stepProblems = (which: StepKey) => problems.filter(problem => problem.step === which);
  const ready = problems.length === 0;

  const stepIndex = STEPS.findIndex(entry => entry.key === step);
  const goTo = (next: StepKey) => { setStep(next); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const submit = async () => {
    setError('');
    setSubmitting(true);
    try {
      const id = await saveDraft();
      if (!id) throw new Error('Your offer could not be saved, so it has not been submitted. Nothing you typed has been lost — try again in a moment.');

      const response = await apiFetch('/api/offers', {
        method: 'POST',
        body: JSON.stringify({ action: 'submit', offerId: id, note: fields.client_note_to_admin || null })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The offer was not submitted.');
      onSubmitted(body.offer);
    } catch (cause: any) {
      setError(cause?.message || 'The offer was not submitted.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ background: OFF_WHITE, minHeight: '100%', paddingBottom: 48 }}>
      <button type="button" onClick={onClose} style={backLink}>← Back</button>

      <header style={{ marginBottom: 24 }}>
        <h1 style={{ margin: 0, color: NAVY, fontSize: 28, fontWeight: 850 }}>Create Offer</h1>
        <p style={{ margin: '8px 0 0', color: MUTED, fontSize: 14, lineHeight: 1.65, maxWidth: 680 }}>
          {talent?.full_name || talent?.name || 'This candidate'}
          {request?.title ? ` · ${request.title}` : ''}
          {line ? ` · ${SERVICE_LABELS[line]}` : ''}
        </p>
        <p style={{ margin: '12px 0 0', color: CHARCOAL, fontSize: 13.5, lineHeight: 1.65, maxWidth: 680 }}>
          Your Kongila team reviews every offer before it reaches the candidate. Nothing on this page
          is sent to them until we have checked it with you.
        </p>
      </header>

      <ProgressTrail
        steps={STEPS}
        activeIndex={stepIndex}
        problemCount={(key: StepKey) => stepProblems(key).length}
        onJump={goTo}
      />

      <div style={twoColumn}>
        <main style={{ minWidth: 0 }}>
          <SaveState state={saveState} onRetry={saveDraft} />

          {step === 'engagement' && (
            <EngagementStep fields={fields} set={set} line={line} problems={stepProblems('engagement')} />
          )}
          {step === 'compensation' && (
            <CompensationStep fields={fields} set={set} line={line} problems={stepProblems('compensation')} />
          )}
          {step === 'specifics' && (
            <SpecificsStep
              fields={fields} set={set} line={line}
              milestones={milestones}
              setMilestones={(next: Milestone[]) => { setMilestones(next); setTouched(true); }}
              problems={stepProblems('specifics')}
            />
          )}
          {step === 'extras' && (
            <ExtrasStep fields={fields} set={set} offerId={offerId} />
          )}
          {step === 'review' && (
            <ReviewStep
              fields={fields} milestones={milestones} line={line}
              talent={talent} request={request}
              problems={problems} onJump={goTo}
            />
          )}

          {error && <div style={errorBox}>{error}</div>}

          <nav style={navRow}>
            <button
              type="button"
              onClick={() => goTo(STEPS[Math.max(0, stepIndex - 1)].key)}
              disabled={stepIndex === 0}
              style={{ ...secondaryButton, opacity: stepIndex === 0 ? 0.4 : 1 }}
            >
              Back
            </button>

            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" onClick={() => { void saveDraft(); onClose(); }} style={secondaryButton}>
                Save and close
              </button>
              {step === 'review' ? (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!ready || submitting}
                  style={{ ...primaryButton, opacity: !ready || submitting ? 0.5 : 1 }}
                >
                  {submitting ? 'Submitting…' : 'Submit offer to Kongila'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => goTo(STEPS[Math.min(STEPS.length - 1, stepIndex + 1)].key)}
                  style={primaryButton}
                >
                  Continue
                </button>
              )}
            </div>
          </nav>
        </main>

        <aside style={{ minWidth: 0 }}>
          <OfferSummary
            fields={fields} line={line} talent={talent} request={request} milestones={milestones}
          />
        </aside>
      </div>
    </div>
  );
}

// ─── Seeding ────────────────────────────────────────────────────────────────

function seedFields(offer: any, request: any, talent: any, line: ServiceLine): Record<string, any> {
  if (offer) return { ...offer };

  const payload = request?.payload || request || {};
  return {
    role_title: payload.title || request?.title || '',
    service_type: payload.serviceType || request?.service_type || '',
    currency: 'USD',
    payment_period: line ? DEFAULT_PERIOD[line] : 'monthly',
    payment_model: line ? DEFAULT_MODEL[line] : 'flat_rate',
    // Carried across from the hiring request so the client is reviewing
    // what they already told us rather than typing it again.
    work_arrangement: payload.workArrangement || payload.work_arrangement || 'remote',
    work_location: payload.location || '',
    time_zone: payload.timezone || payload.timeZone || '',
    engagement_description: payload.description || '',
    responsibilities: payload.responsibilities || '',
    required_skills: Array.isArray(payload.skills) ? payload.skills.join(', ') : (payload.skills || ''),
    hours_per_week: payload.hoursPerWeek || null,
    seats: line === 'managed_workforce' ? (Number(payload.numberOfHires) || 1) : null,
    contract_duration_type: 'ongoing'
  };
}

function seedMilestones(offer: any): Milestone[] {
  const rows = offer?.milestones;
  if (!Array.isArray(rows) || rows.length === 0) {
    return [{ name: '', description: '', dueDate: '', percent: '', amountUsd: '' }];
  }
  return rows.map((row: any) => ({
    name: row.name || '',
    description: row.description || '',
    dueDate: row.due_date || row.dueDate || '',
    percent: row.percent ?? '',
    amountUsd: row.amount_usd ?? row.amountUsd ?? ''
  }));
}

// ─── Validation ─────────────────────────────────────────────────────────────

interface Problem { step: StepKey; message: string }

function validate(fields: Record<string, any>, milestones: Milestone[], line: ServiceLine): Problem[] {
  const problems: Problem[] = [];
  const positive = (value: any) => Number.isFinite(Number(value)) && Number(value) > 0;

  if (!String(fields.role_title || '').trim()) {
    problems.push({ step: 'engagement', message: 'The offer needs a job title.' });
  }
  if (!line) {
    problems.push({ step: 'engagement', message: 'The offer needs a service type.' });
  }
  if (!fields.proposed_start_date) {
    problems.push({
      step: 'compensation',
      message: line === 'project' ? 'The project needs a start date.' : 'The offer needs a proposed start date.'
    });
  }

  if (line === 'placement' && !positive(fields.annual_salary)) {
    problems.push({ step: 'compensation', message: 'A direct hire needs an annual gross salary.' });
  }

  // A candidate weighing up whether to leave a job is weighing up what
  // reaches their account, not a yearly gross they have to work backwards
  // from. Required, so no offer goes out without it.
  if (line === 'placement' && !positive(fields.monthly_net_salary)) {
    problems.push({
      step: 'compensation',
      message: 'A direct hire needs the monthly take-home salary, so the candidate can see what they are paid each month.'
    });
  }

  if (line === 'outsourcing') {
    if (!positive(fields.proposed_rate_usd)) {
      problems.push({ step: 'compensation', message: 'The offer needs the agreed compensation.' });
    }
    if (!fields.payment_period) {
      problems.push({ step: 'compensation', message: 'The offer needs a payment frequency.' });
    }
  }

  if (line === 'managed_workforce') {
    if (!positive(fields.seats)) {
      problems.push({ step: 'specifics', message: 'A managed workforce offer needs a number of seats.' });
    }
    if (!positive(fields.proposed_rate_usd)) {
      problems.push({ step: 'compensation', message: 'A managed workforce offer needs a rate per seat.' });
    }
  }

  if (line === 'project') {
    if (!positive(fields.project_fee_usd)) {
      problems.push({ step: 'compensation', message: 'A project needs an agreed project fee.' });
    }
    if (!String(fields.scope_of_work || '').trim()) {
      problems.push({ step: 'specifics', message: 'A project needs a scope of work.' });
    }
    if (!fields.proposed_end_date) {
      problems.push({ step: 'specifics', message: 'A project needs an expected completion date.' });
    }

    const real = milestones.filter(entry => String(entry.name || '').trim());
    if (real.length === 0) {
      problems.push({ step: 'specifics', message: 'A project needs at least one milestone.' });
    }

    // Allocations have to add up, or the invoices that follow cannot.
    const fee = Number(fields.project_fee_usd) || 0;
    const allocated = real.reduce((total, entry) => {
      if (positive(entry.amountUsd)) return total + Number(entry.amountUsd);
      if (positive(entry.percent)) return total + (fee * Number(entry.percent)) / 100;
      return total;
    }, 0);

    if (real.length > 0 && fee > 0 && Math.abs(allocated - fee) > 1) {
      problems.push({
        step: 'specifics',
        message: `The milestones allocate ${allocated.toLocaleString()} of a ${fee.toLocaleString()} fee. They should add up to the whole fee.`
      });
    }
  }

  return problems;
}

// ─── Steps ──────────────────────────────────────────────────────────────────

function EngagementStep({ fields, set, line, problems }: any) {
  return (
    <Section
      title="Engagement information"
      hint="What the role is and how it will be worked. We have filled in what you told us on the hiring request; change anything that has moved on."
      problems={problems}
    >
      <Field label="Job or engagement title" required>
        <input style={input} value={fields.role_title || ''} onChange={e => set({ role_title: e.target.value })} />
      </Field>

      <Row>
        <Field label="Department or business unit">
          <input style={input} value={fields.department || ''} onChange={e => set({ department: e.target.value })} />
        </Field>
        <Field label="Reports to">
          <input style={input} value={fields.reporting_to || ''} onChange={e => set({ reporting_to: e.target.value })}
            placeholder="Name or job title" />
        </Field>
      </Row>

      <Row>
        <Field label="Work arrangement">
          <select style={input} value={fields.work_arrangement || 'remote'} onChange={e => set({ work_arrangement: e.target.value })}>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">On-site</option>
          </select>
        </Field>
        <Field label="Work location">
          <input style={input} value={fields.work_location || ''} onChange={e => set({ work_location: e.target.value })}
            placeholder="City and country" />
        </Field>
      </Row>

      {line !== 'project' && (
        <Row>
          <Field label="Working hours" hint="For example, 9am to 5pm">
            <input style={input} value={fields.working_hours || ''} onChange={e => set({ working_hours: e.target.value })} />
          </Field>
          <Field label="Time zone to work to">
            <input style={input} value={fields.time_zone || ''} onChange={e => set({ time_zone: e.target.value })}
              placeholder="West Africa Time" />
          </Field>
        </Row>
      )}

      <Field label={line === 'project' ? 'Project summary' : 'Engagement description'}>
        <textarea style={{ ...input, minHeight: 110, resize: 'vertical' }}
          value={fields.engagement_description || ''}
          onChange={e => set({ engagement_description: e.target.value })} />
      </Field>

      {line !== 'project' && (
        <Field label="Key responsibilities">
          <textarea style={{ ...input, minHeight: 110, resize: 'vertical' }}
            value={fields.responsibilities || ''}
            onChange={e => set({ responsibilities: e.target.value })} />
        </Field>
      )}
    </Section>
  );
}

function CompensationStep({ fields, set, line, problems }: any) {
  const periods = PAYMENT_PERIODS[line || 'outsourcing'] || PAYMENT_PERIODS.outsourcing;

  return (
    <Section
      title="Compensation and commercial terms"
      hint={
        line === 'placement' ? 'A direct hire is agreed as an annual salary. That figure is what the contract and our placement fee are both based on.'
        : line === 'project' ? 'A project is agreed as a fee for the whole piece of work, paid against the milestones you set on the next step.'
        : line === 'managed_workforce' ? 'A managed workforce is priced per seat. Enter the rate for one seat; the seat count is on the next step.'
        : 'What the candidate is paid, and how often.'
      }
      problems={problems}
    >
      <Row>
        <Field label="Currency" required>
          <select style={input} value={fields.currency || 'USD'} onChange={e => set({ currency: e.target.value })}>
            {CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}
          </select>
        </Field>

        {line === 'placement' && (
          <Field label="Annual gross salary" required>
            <input style={input} type="number" min={0} inputMode="decimal"
              value={fields.annual_salary ?? ''}
              onChange={e => set({ annual_salary: e.target.value })} />
          </Field>
        )}

        {line === 'placement' && (
          <Field label="Monthly take-home salary" required
            hint={takeHomeHint(fields)}>
            <input style={input} type="number" min={0} inputMode="decimal"
              value={fields.monthly_net_salary ?? ''}
              onChange={e => set({ monthly_net_salary: e.target.value })} />
          </Field>
        )}

        {line === 'project' && (
          <Field label="Agreed project fee" required>
            <input style={input} type="number" min={0} inputMode="decimal"
              value={fields.project_fee_usd ?? ''}
              onChange={e => set({ project_fee_usd: e.target.value })} />
          </Field>
        )}

        {(line === 'outsourcing' || line === 'managed_workforce') && (
          <Field label={line === 'managed_workforce' ? 'Rate per seat' : 'Proposed compensation'} required>
            <input style={input} type="number" min={0} inputMode="decimal"
              value={fields.proposed_rate_usd ?? ''}
              onChange={e => set({ proposed_rate_usd: e.target.value })} />
          </Field>
        )}
      </Row>

      <Row>
        <Field label="Payment frequency" required>
          <select style={input} value={fields.payment_period || ''} onChange={e => set({ payment_period: e.target.value })}>
            <option value="">Choose…</option>
            {periods.map(period => <option key={period.value} value={period.value}>{period.label}</option>)}
          </select>
        </Field>
        <Field label="Expected start date" required>
          <input style={input} type="date"
            value={String(fields.proposed_start_date || '').slice(0, 10)}
            onChange={e => set({ proposed_start_date: e.target.value })} />
        </Field>
      </Row>

      {line !== 'project' && (
        <Row>
          <Field label="Engagement length">
            <select style={input} value={fields.contract_duration_type || 'ongoing'}
              onChange={e => set({ contract_duration_type: e.target.value })}>
              <option value="ongoing">Ongoing</option>
              <option value="fixed_term">Fixed term</option>
            </select>
          </Field>
          {fields.contract_duration_type === 'fixed_term' && (
            <Field label="Length in months">
              <input style={input} type="number" min={1}
                value={fields.contract_months ?? ''}
                onChange={e => set({ contract_months: e.target.value })} />
            </Field>
          )}
        </Row>
      )}

      {line === 'placement' && (
        <Row>
          <Field label="Probation period in months" hint="Leave blank if there is none">
            <input style={input} type="number" min={0}
              value={fields.probation_months ?? ''}
              onChange={e => set({ probation_months: e.target.value })} />
          </Field>
          <Field label="Employment type">
            <select style={input} value={fields.engagement_type || 'full_time'}
              onChange={e => set({ engagement_type: e.target.value })}>
              <option value="full_time">Full time</option>
              <option value="part_time">Part time</option>
            </select>
          </Field>
        </Row>
      )}

      <Field label="Benefits or allowances agreed" hint="Anything on top of the headline figure">
        <textarea style={{ ...input, minHeight: 80, resize: 'vertical' }}
          value={fields.benefits || ''} onChange={e => set({ benefits: e.target.value })} />
      </Field>
    </Section>
  );
}

function SpecificsStep({ fields, set, line, milestones, setMilestones, problems }: any) {
  if (line === 'project') {
    return (
      <>
        <Section
          title="Project terms"
          hint="What is being delivered, by when, and what each payment point is."
          problems={problems}
        >
          <Field label="Scope of work" required>
            <textarea style={{ ...input, minHeight: 120, resize: 'vertical' }}
              value={fields.scope_of_work || ''} onChange={e => set({ scope_of_work: e.target.value })} />
          </Field>
          <Field label="Deliverables">
            <textarea style={{ ...input, minHeight: 100, resize: 'vertical' }}
              value={fields.deliverables || ''} onChange={e => set({ deliverables: e.target.value })} />
          </Field>
          <Field label="Expected completion date" required>
            <input style={input} type="date"
              value={String(fields.proposed_end_date || '').slice(0, 10)}
              onChange={e => set({ proposed_end_date: e.target.value })} />
          </Field>
        </Section>

        <MilestoneEditor
          milestones={milestones}
          setMilestones={setMilestones}
          fee={Number(fields.project_fee_usd) || 0}
          currency={fields.currency || 'USD'}
        />
      </>
    );
  }

  if (line === 'managed_workforce') {
    return (
      <Section
        title="Managed workforce terms"
        hint="How large the team is and what you need it to cover."
        problems={problems}
      >
        <Row>
          <Field label="Number of seats" required hint="How many people you need in the team">
            <input style={input} type="number" min={1}
              value={fields.seats ?? ''} onChange={e => set({ seats: e.target.value })} />
          </Field>
          <Field label="Coverage required" hint="For example, 8am to 8pm, Monday to Saturday">
            <input style={input} value={fields.coverage_requirements || ''}
              onChange={e => set({ coverage_requirements: e.target.value })} />
          </Field>
        </Row>
        <Field label="Roles in the team">
          <textarea style={{ ...input, minHeight: 90, resize: 'vertical' }}
            value={fields.responsibilities || ''} onChange={e => set({ responsibilities: e.target.value })} />
        </Field>
        <Field label="Required skills">
          <textarea style={{ ...input, minHeight: 80, resize: 'vertical' }}
            value={fields.required_skills || ''} onChange={e => set({ required_skills: e.target.value })} />
        </Field>
        <Field label="Management and supervision" hint="Who manages the team day to day, and how you expect it to work">
          <textarea style={{ ...input, minHeight: 90, resize: 'vertical' }}
            value={fields.supervision_expectations || ''}
            onChange={e => set({ supervision_expectations: e.target.value })} />
        </Field>
      </Section>
    );
  }

  if (line === 'placement') {
    return (
      <Section
        title="Direct hire terms"
        hint="The candidate becomes your employee. These are the terms that go into their contract."
        problems={problems}
      >
        <Field label="Reporting structure" hint="Who they report to and who reports to them">
          <textarea style={{ ...input, minHeight: 90, resize: 'vertical' }}
            value={fields.supervision_expectations || ''}
            onChange={e => set({ supervision_expectations: e.target.value })} />
        </Field>
        <Field label="Required skills or qualifications">
          <textarea style={{ ...input, minHeight: 80, resize: 'vertical' }}
            value={fields.required_skills || ''} onChange={e => set({ required_skills: e.target.value })} />
        </Field>
      </Section>
    );
  }

  return (
    <Section
      title="Outsourcing terms"
      hint="The candidate stays with Kongila and works for you. These are the working arrangements."
      problems={problems}
    >
      <Row>
        <Field label="Hours per week">
          <input style={input} type="number" min={1} max={80}
            value={fields.hours_per_week ?? ''} onChange={e => set({ hours_per_week: e.target.value })} />
        </Field>
        <Field label="Engagement type">
          <select style={input} value={fields.engagement_type || 'full_time'}
            onChange={e => set({ engagement_type: e.target.value })}>
            <option value="full_time">Full time</option>
            <option value="part_time">Part time</option>
          </select>
        </Field>
      </Row>
      <Field label="Required skills">
        <textarea style={{ ...input, minHeight: 80, resize: 'vertical' }}
          value={fields.required_skills || ''} onChange={e => set({ required_skills: e.target.value })} />
      </Field>
      <Field label="Reporting arrangements" hint="Who they report to on your side">
        <textarea style={{ ...input, minHeight: 90, resize: 'vertical' }}
          value={fields.supervision_expectations || ''}
          onChange={e => set({ supervision_expectations: e.target.value })} />
      </Field>
    </Section>
  );
}

function ExtrasStep({ fields, set, offerId }: any) {
  return (
    <>
      <Section
        title="Additional terms"
        hint="Anything else that should be part of the agreement."
      >
        <Field label="Special instructions or agreed conditions">
          <textarea style={{ ...input, minHeight: 110, resize: 'vertical' }}
            value={fields.special_instructions || ''}
            onChange={e => set({ special_instructions: e.target.value })} />
        </Field>
        <Field
          label="Note for your Kongila team"
          hint="Only your Kongila team sees this. The candidate does not."
        >
          <textarea style={{ ...input, minHeight: 100, resize: 'vertical' }}
            value={fields.client_note_to_admin || ''}
            onChange={e => set({ client_note_to_admin: e.target.value })} />
        </Field>
      </Section>

      <OfferAttachments offerId={offerId} />
    </>
  );
}

function ReviewStep({ fields, milestones, line, talent, request, problems, onJump }: any) {
  const headline = headlineOf(fields, line);

  return (
    <>
      {problems.length > 0 && (
        <div style={warnBox}>
          <strong style={{ display: 'block', marginBottom: 8 }}>
            {problems.length === 1 ? 'One thing is missing' : `${problems.length} things are missing`}
          </strong>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            {problems.map((problem: Problem, index: number) => (
              <li key={index} style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                {problem.message}{' '}
                <button type="button" onClick={() => onJump(problem.step)} style={inlineLink}>Fix it</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Section title="Candidate and company" action={{ label: 'Edit', onClick: () => onJump('engagement') }}>
        <Facts rows={[
          ['Candidate', talent?.full_name || talent?.name],
          ['Hiring request', request?.title],
          ['Service', line ? SERVICE_LABELS[line] : null],
          ['Job title', fields.role_title]
        ]} />
      </Section>

      <Section title="Engagement" action={{ label: 'Edit', onClick: () => onJump('engagement') }}>
        <Facts rows={[
          ['Department', fields.department],
          ['Reports to', fields.reporting_to],
          ['Work arrangement', fields.work_arrangement],
          ['Location', fields.work_location],
          ['Working hours', fields.working_hours],
          ['Time zone', fields.time_zone]
        ]} />
        {fields.engagement_description && (
          <p style={prose}>{fields.engagement_description}</p>
        )}
      </Section>

      <Section title="Compensation" action={{ label: 'Edit', onClick: () => onJump('compensation') }}>
        <Facts rows={[
          [headline.label, headline.display],
          ['Payment frequency', fields.payment_period],
          ['Start date', fields.proposed_start_date],
          ['End date', fields.proposed_end_date],
          ['Length', fields.contract_duration_type === 'fixed_term'
            ? `${fields.contract_months || '?'} months` : 'Ongoing'],
          ['Probation', fields.probation_months ? `${fields.probation_months} months` : null],
          ['Benefits', fields.benefits]
        ]} />
      </Section>

      {line === 'managed_workforce' && (
        <Section title="Team" action={{ label: 'Edit', onClick: () => onJump('specifics') }}>
          <Facts rows={[
            ['Seats', fields.seats],
            ['Coverage', fields.coverage_requirements],
            ['Supervision', fields.supervision_expectations]
          ]} />
        </Section>
      )}

      {line === 'project' && (
        <>
          <Section title="Project" action={{ label: 'Edit', onClick: () => onJump('specifics') }}>
            <Facts rows={[
              ['Scope', fields.scope_of_work],
              ['Deliverables', fields.deliverables],
              ['Completion', fields.proposed_end_date]
            ]} />
          </Section>
          <Section title="Milestones" action={{ label: 'Edit', onClick: () => onJump('specifics') }}>
            <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 10 }}>
              {milestones.filter((entry: Milestone) => entry.name).map((entry: Milestone, index: number) => (
                <li key={index} style={{ fontSize: 13.5, lineHeight: 1.6, color: CHARCOAL }}>
                  <strong style={{ color: NAVY }}>{entry.name}</strong>
                  {entry.dueDate ? ` · due ${entry.dueDate}` : ''}
                  {entry.amountUsd ? ` · ${fields.currency || 'USD'} ${Number(entry.amountUsd).toLocaleString()}` : ''}
                  {!entry.amountUsd && entry.percent ? ` · ${entry.percent}%` : ''}
                  {entry.description && <div style={{ color: MUTED, fontSize: 12.5 }}>{entry.description}</div>}
                </li>
              ))}
            </ol>
          </Section>
        </>
      )}

      {(fields.special_instructions || fields.client_note_to_admin) && (
        <Section title="Additional terms" action={{ label: 'Edit', onClick: () => onJump('extras') }}>
          {fields.special_instructions && <p style={prose}>{fields.special_instructions}</p>}
          {fields.client_note_to_admin && (
            <div style={{ ...noteBox, marginTop: 12 }}>
              <strong style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: MUTED }}>
                For your Kongila team only
              </strong>
              <p style={{ ...prose, marginBottom: 0 }}>{fields.client_note_to_admin}</p>
            </div>
          )}
        </Section>
      )}

      <div style={noteBox}>
        <strong style={{ color: NAVY, display: 'block', marginBottom: 6 }}>What happens next</strong>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7, color: CHARCOAL }}>
          This goes to your Kongila team, not to {talent?.full_name || 'the candidate'}. We check the
          terms, come back to you if anything needs changing, and put it to the candidate once it is
          approved. You will see every step of that on your Offers screen.
        </p>
      </div>
    </>
  );
}

// ─── Milestones ─────────────────────────────────────────────────────────────

function MilestoneEditor({ milestones, setMilestones, fee, currency }: any) {
  const allocated = milestones.reduce((total: number, entry: Milestone) => {
    if (Number(entry.amountUsd) > 0) return total + Number(entry.amountUsd);
    if (Number(entry.percent) > 0) return total + (fee * Number(entry.percent)) / 100;
    return total;
  }, 0);

  const remaining = fee - allocated;
  const update = (index: number, patch: Partial<Milestone>) =>
    setMilestones(milestones.map((entry: Milestone, i: number) => i === index ? { ...entry, ...patch } : entry));

  return (
    <Section
      title="Milestones"
      hint="Each milestone is a payment point. Set either an amount or a share of the fee, not both — the amount wins if you set both."
    >
      <div style={{ display: 'grid', gap: 14 }}>
        {milestones.map((entry: Milestone, index: number) => (
          <div key={index} style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: 16, background: '#FFF' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <strong style={{ color: NAVY, fontSize: 13 }}>Milestone {index + 1}</strong>
              {milestones.length > 1 && (
                <button
                  type="button"
                  onClick={() => setMilestones(milestones.filter((_: any, i: number) => i !== index))}
                  style={inlineLink}
                >
                  Remove
                </button>
              )}
            </div>

            <Field label="Name">
              <input style={input} value={entry.name}
                onChange={e => update(index, { name: e.target.value })}
                placeholder="Discovery and design sign-off" />
            </Field>
            <Field label="What is delivered">
              <textarea style={{ ...input, minHeight: 70, resize: 'vertical' }}
                value={entry.description || ''}
                onChange={e => update(index, { description: e.target.value })} />
            </Field>
            <Row>
              <Field label="Due date">
                <input style={input} type="date" value={entry.dueDate || ''}
                  onChange={e => update(index, { dueDate: e.target.value })} />
              </Field>
              <Field label={`Amount (${currency})`}>
                <input style={input} type="number" min={0} value={entry.amountUsd ?? ''}
                  onChange={e => update(index, { amountUsd: e.target.value as any, percent: '' })} />
              </Field>
              <Field label="or share of fee (%)">
                <input style={input} type="number" min={0} max={100} value={entry.percent ?? ''}
                  onChange={e => update(index, { percent: e.target.value as any, amountUsd: '' })} />
              </Field>
            </Row>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setMilestones([...milestones, { name: '', description: '', dueDate: '', percent: '', amountUsd: '' }])}
        style={{ ...secondaryButton, marginTop: 14 }}
      >
        Add a milestone
      </button>

      {fee > 0 && (
        <div style={{
          marginTop: 16, padding: '12px 14px', borderRadius: 8,
          background: Math.abs(remaining) <= 1 ? PALE : '#FFFBEB',
          border: `1px solid ${Math.abs(remaining) <= 1 ? '#BFDBFE' : '#FDE68A'}`,
          fontSize: 13, color: Math.abs(remaining) <= 1 ? BLUE : '#92400E'
        }}>
          {Math.abs(remaining) <= 1
            ? `All ${currency} ${fee.toLocaleString()} is allocated.`
            : remaining > 0
              ? `${currency} ${remaining.toLocaleString()} of the fee is not yet allocated to a milestone.`
              : `The milestones allocate ${currency} ${Math.abs(remaining).toLocaleString()} more than the fee.`}
        </div>
      )}
    </Section>
  );
}

// ─── Attachments ────────────────────────────────────────────────────────────

function OfferAttachments({ offerId }: { offerId: string | null }) {
  const [files, setFiles] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    if (!offerId) return;
    try {
      const response = await apiFetch(`/api/offers/attachments?offerId=${encodeURIComponent(offerId)}`);
      const body = await response.json().catch(() => ({}));
      if (response.ok) setFiles(body.attachments || []);
    } catch { /* The list is a convenience; the upload is the thing. */ }
  }, [offerId]);

  useEffect(() => { void load(); }, [load]);

  if (!offerId) {
    return (
      <Section title="Supporting documents">
        <p style={{ ...prose, marginBottom: 0 }}>
          Fill in a little of the offer first and it will be saved as a draft. You can attach
          documents to it from then on.
        </p>
      </Section>
    );
  }

  const upload = async (file: File) => {
    setBusy(true);
    setProblem('');
    try {
      // uploadFile issues a signed URL for one upload to one path built from
      // the session, then PUTs the bytes straight to storage. A browser
      // choosing its own object path is a browser that can write into
      // somebody else's folder, and a 15MB file would not survive an API
      // route's body limit anyway.
      const stored = await uploadFile('offer_attachment', file);

      const response = await apiFetch('/api/offers/attachments', {
        method: 'POST',
        body: JSON.stringify({
          offerId,
          fileUrl: stored.url,
          fileName: stored.name,
          fileSize: stored.size,
          contentType: stored.contentType
        })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'That file was not attached.');
      await load();
    } catch (cause: any) {
      setProblem(cause?.message || 'That file was not attached.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Supporting documents"
      hint="Anything your Kongila team should see alongside the offer. These are not sent to the candidate."
    >
      <input
        type="file"
        disabled={busy}
        onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }}
        style={{ fontSize: 13.5 }}
      />
      {busy && <p style={{ ...prose, marginTop: 10 }}>Uploading…</p>}
      {problem && <div style={errorBox}>{problem}</div>}

      {files.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
          {files.map((file: any) => (
            <li key={file.id} style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 8, background: '#FFF'
            }}>
              <span style={{ fontSize: 13.5, color: CHARCOAL }}>
                {file.file_name}
                {fileSizeLabel(file.file_size) && (
                  <span style={{ color: MUTED, marginLeft: 8 }}>{fileSizeLabel(file.file_size)}</span>
                )}
              </span>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/offers/attachments', {
                    method: 'DELETE',
                    body: JSON.stringify({ offerId, attachmentId: file.id })
                  });
                  await load();
                }}
                style={inlineLink}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ─── The running summary ────────────────────────────────────────────────────

function OfferSummary({ fields, line, talent, request, milestones }: any) {
  const headline = headlineOf(fields, line);

  return (
    <div style={{
      position: 'sticky', top: 16, background: '#FFF',
      border: `1px solid ${LINE}`, borderRadius: 12, padding: 20
    }}>
      <div style={{
        fontSize: 11, fontWeight: 800, textTransform: 'uppercase',
        letterSpacing: '0.06em', color: MUTED, marginBottom: 14
      }}>
        Offer summary
      </div>

      <div style={{ paddingBottom: 14, borderBottom: `1px solid ${LINE}`, marginBottom: 14 }}>
        <div style={{ fontSize: 16, fontWeight: 800, color: NAVY, lineHeight: 1.35 }}>
          {fields.role_title || 'Untitled offer'}
        </div>
        <div style={{ fontSize: 13, color: MUTED, marginTop: 4 }}>
          {talent?.full_name || talent?.name || 'Candidate'}
          {line ? ` · ${SERVICE_LABELS[line]}` : ''}
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: MUTED }}>
          {headline.label}
        </div>
        <div style={{ fontSize: 22, fontWeight: 850, color: NAVY, marginTop: 3, lineHeight: 1.2 }}>
          {headline.display}
        </div>
        {headline.sub && <div style={{ fontSize: 12.5, color: MUTED, marginTop: 3 }}>{headline.sub}</div>}
      </div>

      <Facts compact rows={[
        ['Start', fields.proposed_start_date],
        ['End', fields.proposed_end_date],
        ['Arrangement', fields.work_arrangement],
        ['Seats', line === 'managed_workforce' ? fields.seats : null],
        ['Milestones', line === 'project'
          ? milestones.filter((entry: Milestone) => entry.name).length || null
          : null],
        ['Request', request?.title]
      ]} />

      <div style={{
        marginTop: 16, padding: 12, borderRadius: 8,
        background: PALE, border: '1px solid #BFDBFE',
        fontSize: 12.5, lineHeight: 1.6, color: BLUE
      }}>
        Reviewed by Kongila before the candidate sees it.
      </div>
    </div>
  );
}

function headlineOf(fields: Record<string, any>, line: ServiceLine) {
  const currency = String(fields.currency || 'USD').toUpperCase();
  const show = (value: any) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0
      ? `${currency} ${number.toLocaleString()}`
      : 'Not set';
  };

  if (line === 'placement') {
    return { label: 'Annual salary', display: show(fields.annual_salary), sub: 'Gross, per year' };
  }
  if (line === 'project') {
    return { label: 'Project fee', display: show(fields.project_fee_usd), sub: 'For the whole project' };
  }
  if (line === 'managed_workforce') {
    const seats = Number(fields.seats);
    const rate = Number(fields.proposed_rate_usd);
    return {
      label: 'Rate per seat',
      display: show(fields.proposed_rate_usd),
      sub: Number.isFinite(seats) && seats > 0 && Number.isFinite(rate) && rate > 0
        ? `${currency} ${(rate * seats).toLocaleString()} across ${seats} seat${seats === 1 ? '' : 's'}`
        : undefined
    };
  }
  return {
    label: 'Compensation',
    display: show(fields.proposed_rate_usd),
    sub: fields.payment_period ? `Per ${String(fields.payment_period).replace(/_/g, ' ')}` : undefined
  };
}

// ─── Shared pieces ──────────────────────────────────────────────────────────

function ProgressTrail({ steps, activeIndex, problemCount, onJump }: any) {
  return (
    <ol style={{
      listStyle: 'none', margin: '0 0 24px', padding: 0,
      display: 'flex', gap: 2, overflowX: 'auto',
      borderBottom: `1px solid ${LINE}`
    }}>
      {steps.map((entry: any, index: number) => {
        const active = index === activeIndex;
        const done = index < activeIndex;
        const problems = problemCount(entry.key);
        return (
          <li key={entry.key}>
            <button
              type="button"
              onClick={() => onJump(entry.key)}
              style={{
                border: 'none', background: 'none', cursor: 'pointer',
                padding: '12px 16px', whiteSpace: 'nowrap',
                borderBottom: `2px solid ${active ? BLUE : 'transparent'}`,
                marginBottom: -1,
                color: active ? BLUE : done ? CHARCOAL : MUTED,
                fontWeight: active ? 800 : 600, fontSize: 13.5
              }}
            >
              <span style={{ opacity: 0.7, marginRight: 7 }}>{index + 1}</span>
              {entry.label}
              {problems > 0 && index !== activeIndex && (
                <span style={{
                  marginLeft: 7, fontSize: 11, fontWeight: 800,
                  color: '#92400E', background: '#FEF3C7',
                  borderRadius: 999, padding: '1px 7px'
                }}>
                  {problems}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function SaveState({ state, onRetry }: any) {
  if (state === 'idle') return null;

  if (state === 'failed') {
    return (
      <div style={warnBox}>
        Your draft has not saved in the last few seconds. Nothing you have typed is lost — it is still
        on this page.{' '}
        <button type="button" onClick={onRetry} style={inlineLink}>Try saving again</button>
      </div>
    );
  }

  return (
    <div style={{ fontSize: 12.5, color: MUTED, marginBottom: 14 }}>
      {state === 'saving' ? 'Saving…' : 'Draft saved'}
    </div>
  );
}

function Section({ title, hint, action, problems, children }: any) {
  return (
    <section style={{
      background: '#FFF', border: `1px solid ${LINE}`,
      borderRadius: 12, padding: 24, marginBottom: 18
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: NAVY }}>{title}</h2>
        {action && <button type="button" onClick={action.onClick} style={inlineLink}>{action.label}</button>}
      </div>
      {hint && (
        <p style={{ margin: '8px 0 0', fontSize: 13, color: MUTED, lineHeight: 1.65, maxWidth: 620 }}>
          {hint}
        </p>
      )}

      {problems && problems.length > 0 && (
        <ul style={{ margin: '14px 0 0', paddingLeft: 18, color: '#92400E', fontSize: 13, display: 'grid', gap: 4 }}>
          {problems.map((problem: Problem, index: number) => <li key={index}>{problem.message}</li>)}
        </ul>
      )}

      <div style={{ marginTop: 20, display: 'grid', gap: 16 }}>{children}</div>
    </section>
  );
}

function Row({ children }: any) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
      {children}
    </div>
  );
}

/**
 * What to say under the take-home field.
 *
 * Usually what the figure means. Where it cannot sit alongside the gross,
 * the warning instead: shown, not enforced, because deductions differ by
 * employer and an odd-looking pair is sometimes the right one.
 */
function takeHomeHint(fields: Record<string, any>) {
  const warning = salaryConsistency({
    service_type: 'hire_talent',
    annual_salary: fields.annual_salary,
    monthly_net_salary: fields.monthly_net_salary
  });
  if (warning) {
    return <strong style={{ color: '#B45309', fontWeight: 650 }}>{warning}</strong>;
  }
  return "What reaches the candidate's account each month, after tax, pension and any other deductions.";
}

function Field({ label, hint, required, children }: any) {
  return (
    <label style={{ display: 'block' }}>
      <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: CHARCOAL, marginBottom: 6 }}>
        {label}
        {required && <span style={{ color: '#B91C1C', marginLeft: 3 }}>*</span>}
      </span>
      {children}
      {hint && <span style={{ display: 'block', fontSize: 12, color: MUTED, marginTop: 5, lineHeight: 1.5 }}>{hint}</span>}
    </label>
  );
}

function Facts({ rows, compact }: { rows: [string, any][]; compact?: boolean }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== '');
  if (shown.length === 0) return <p style={{ ...prose, marginBottom: 0 }}>Nothing entered yet.</p>;

  return (
    <dl style={{
      margin: 0, display: 'grid',
      gridTemplateColumns: compact ? '1fr' : 'repeat(auto-fit, minmax(170px, 1fr))',
      gap: compact ? 10 : 16
    }}>
      {shown.map(([label, value]) => (
        <div key={label} style={compact ? { display: 'flex', justifyContent: 'space-between', gap: 10 } : undefined}>
          <dt style={{
            fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
            letterSpacing: '0.05em', color: MUTED, marginBottom: compact ? 0 : 3
          }}>
            {label}
          </dt>
          <dd style={{
            margin: 0, fontSize: compact ? 13 : 14, fontWeight: 600,
            color: NAVY, textTransform: 'capitalize',
            textAlign: compact ? 'right' : 'left'
          }}>
            {String(value).replace(/_/g, ' ')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const twoColumn: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(260px, 320px)',
  gap: 24,
  alignItems: 'start'
};

const input: React.CSSProperties = {
  width: '100%', padding: '10px 12px', borderRadius: 8,
  border: `1px solid #CBD5E1`, fontSize: 14, color: NAVY,
  background: '#FFF', boxSizing: 'border-box', fontFamily: 'inherit'
};

const prose: React.CSSProperties = {
  fontSize: 13.5, lineHeight: 1.7, color: CHARCOAL, margin: '12px 0 0'
};

const navRow: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', gap: 12,
  marginTop: 24, flexWrap: 'wrap'
};

const primaryButton: React.CSSProperties = {
  background: BLUE, color: '#FFF', border: 'none',
  padding: '12px 22px', borderRadius: 8, fontSize: 14,
  fontWeight: 700, cursor: 'pointer'
};

const secondaryButton: React.CSSProperties = {
  background: '#FFF', color: NAVY, border: `1px solid #CBD5E1`,
  padding: '12px 20px', borderRadius: 8, fontSize: 14,
  fontWeight: 600, cursor: 'pointer'
};

const inlineLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0,
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const backLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, marginBottom: 18,
  color: BLUE, fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const errorBox: React.CSSProperties = {
  marginTop: 16, padding: 14, borderRadius: 8,
  background: '#FEF2F2', border: '1px solid #FECACA',
  color: '#991B1B', fontSize: 13.5, lineHeight: 1.6
};

const warnBox: React.CSSProperties = {
  marginBottom: 18, padding: 16, borderRadius: 10,
  background: '#FFFBEB', border: '1px solid #FDE68A',
  color: '#92400E', fontSize: 13.5, lineHeight: 1.6
};

const noteBox: React.CSSProperties = {
  padding: 16, borderRadius: 10, background: PALE,
  border: '1px solid #BFDBFE'
};
