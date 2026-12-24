import React, { useState, useMemo } from 'react';
import {
  ACCENT, SOFT, LINE, INK, SUBTLE, FAINT, WARN, DANGER,
  surface, input, quietButton, inlineLink, muted, StandingPill, NotSet, type Tone
} from './workspace/kit';
import {
  finalAssessmentScore, questionsForResult, answerMatches, isObjective
} from '@kongila/workflows';
import { resultStanding, displayScore, STANDING_LABELS } from '@kongila/analytics';

/**
 * Skill assessments inside a candidate's vetting record.
 *
 * This is where a submission is evaluated. It used to happen on the Skill
 * Assessments screen, at the bottom of a table listing every result in the
 * system — so a reviewer marked a paper with no sight of the candidate it
 * belonged to, and the assessment module was doing two unrelated jobs.
 *
 * The score is never decided here. The reviewer awards marks per written
 * answer and the server computes the total from the questions, because an
 * operator says what an answer earned and the arithmetic is not theirs to
 * post. Partial marking is expected: a long paper gets marked across more
 * than one sitting, and the submission stays in the queue until every written
 * answer has a mark.
 *
 * The assessment outcome is deliberately not the vetting decision. A
 * candidate can pass an assessment and still fail vetting, and the reverse,
 * so this section reports the result and leaves the stage decision to the
 * controls that own it.
 */

const STANDING_TONES: Record<string, Tone> = {
  passed:          { fg: '#065F46', bg: 'rgba(6,95,70,0.08)',  border: 'rgba(6,95,70,0.2)' },
  failed:          { fg: DANGER,    bg: 'rgba(185,28,28,0.07)', border: 'rgba(185,28,28,0.2)' },
  awaiting_review: { fg: WARN,      bg: 'rgba(180,83,9,0.08)',  border: 'rgba(180,83,9,0.2)' },
  not_scored:      { fg: FAINT,     bg: 'transparent',          border: LINE }
};

function formatDate(value: unknown): string {
  const at = Date.parse(String(value ?? ''));
  return Number.isNaN(at) ? '' : new Date(at).toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

export interface TalentAssessmentReviewProps {
  talentId: string;
  /** Every result for this candidate, newest first is not assumed. */
  results: any[];
  assessments: any[];
  /** The live bank, used only for submissions recorded before snapshots. */
  questions: any[];
  canMark?: boolean;
  saving?: boolean;
  /** POSTs to /api/assessments/mark. Resolves with the updated result. */
  onMark?: (resultId: string, marks: Record<string, { score: number; notes?: string }>, reviewerNotes: string) => Promise<any> | void;
  /** Opens the assessment in the Skill Assessments module. */
  onOpenAssessment?: (assessmentId: string) => void;
  /** Pre-selects a submission when arriving from a link. */
  focusResultId?: string;
}

export default function TalentAssessmentReview(props: TalentAssessmentReviewProps) {
  const {
    talentId, results = [], assessments = [], questions = [],
    canMark, saving, onMark, onOpenAssessment, focusResultId
  } = props;

  const mine = useMemo(() => {
    const rows = results.filter(r => String(r?.talentId) === String(talentId));
    return rows.sort((a, b) => {
      const at = Date.parse(String(b?.submittedAt || b?.completedAt || ''));
      const bt = Date.parse(String(a?.submittedAt || a?.completedAt || ''));
      return (Number.isNaN(at) ? 0 : at) - (Number.isNaN(bt) ? 0 : bt);
    });
  }, [results, talentId]);

  const [openId, setOpenId] = useState<string>(() => String(focusResultId || mine[0]?.id || ''));
  const [marks, setMarks] = useState<Record<string, { score: string; notes: string }>>({});
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [notice, setNotice] = useState('');

  const open = useMemo(
    () => mine.find(r => String(r?.id) === openId) || mine[0] || null,
    [mine, openId]
  );

  if (mine.length === 0) {
    return (
      <section style={{ ...surface, padding: 20 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: INK, margin: '0 0 6px' }}>Skill assessment</h3>
        <p style={{ fontSize: 13, color: FAINT, margin: 0 }}>
          This candidate has not submitted an assessment. Assign one from the stage that calls for it.
        </p>
      </section>
    );
  }

  const assessment = assessments.find(a => String(a?.id) === String(open?.assessmentId));
  const live = questions.filter(q =>
    (assessment?.categories || []).map(String).includes(String(q?.category_id)));
  const { questions: paper, fromSnapshot } = questionsForResult(open?.questionSnapshot, live as any);

  const answers = { ...(open?.answers || {}), ...(open?.subjectiveAnswers || {}) } as Record<string, unknown>;
  const stored = (open?.subjectiveScores && typeof open.subjectiveScores === 'object')
    ? open.subjectiveScores as Record<string, any> : {};

  // What the total would be with the marks currently on screen, so the
  // reviewer sees the effect of a mark before saving it. The server computes
  // the figure that is stored; this is the same function, so they agree.
  const pending: Record<string, { score: number }> = {};
  for (const [questionId, entry] of Object.entries(marks)) {
    const score = Number(entry.score);
    if (Number.isFinite(score) && String(entry.score).trim() !== '') pending[questionId] = { score };
  }
  const combined = { ...stored, ...pending };
  const projected = finalAssessmentScore(
    paper as any, answers, combined,
    (assessment?.categories || []) as unknown[],
    assessment?.passing_score
  );

  const standing = resultStanding(open);
  const shown = displayScore(open);
  const written = paper.filter(q => !isObjective(q.type));
  const objective = paper.filter(q => isObjective(q.type));

  function markOf(questionId: string) {
    if (marks[questionId]) return marks[questionId];
    const existing = stored[questionId];
    if (existing === undefined || existing === null) return { score: '', notes: '' };
    const score = typeof existing === 'number' ? existing : Number(existing?.score);
    return { score: Number.isFinite(score) ? String(score) : '', notes: String(existing?.notes || '') };
  }

  async function save() {
    const payload: Record<string, { score: number; notes?: string }> = {};
    for (const [questionId, entry] of Object.entries(marks)) {
      const score = Number(entry.score);
      if (!Number.isFinite(score) || String(entry.score).trim() === '') continue;
      payload[questionId] = entry.notes.trim() ? { score, notes: entry.notes.trim() } : { score };
    }
    if (Object.keys(payload).length === 0 && !reviewerNotes.trim()) {
      setNotice('Nothing to save yet — award a mark against at least one written answer.');
      return;
    }
    try {
      const outcome: any = await onMark?.(String(open.id), payload, reviewerNotes);
      if (outcome?.error) { setNotice(outcome.error); return; }
      setMarks({});
      setNotice(projected.isFullyMarked
        ? 'Marked. The candidate has been told their result.'
        : `Saved. ${projected.unmarked.length} written answer${projected.unmarked.length === 1 ? '' : 's'} still to mark.`);
    } catch (problem: any) {
      setNotice(problem?.message || 'Those marks were not saved.');
    }
  }

  return (
    <section style={{ ...surface, padding: 20, display: 'grid', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: INK, margin: 0 }}>Skill assessment</h3>
          <p style={{ ...muted, marginTop: 4 }}>
            The assessment result is one input to vetting, not the vetting decision.
          </p>
        </div>
        {assessment && (
          <button type="button" style={inlineLink} onClick={() => onOpenAssessment?.(String(assessment.id))}>
            Open the assessment
          </button>
        )}
      </div>

      {mine.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {mine.map((result, at) => {
            const title = assessments.find(a => String(a?.id) === String(result?.assessmentId))?.title;
            const active = String(result.id) === String(open?.id);
            return (
              <button
                key={String(result.id || at)}
                type="button"
                onClick={() => { setOpenId(String(result.id)); setMarks({}); setNotice(''); }}
                style={{
                  ...quietButton,
                  borderColor: active ? ACCENT : LINE,
                  color: active ? ACCENT : SUBTLE,
                  fontWeight: active ? 700 : 500
                }}
              >
                {String(title || result.assessmentId)} · {formatDate(result.submittedAt) || 'undated'}
              </button>
            );
          })}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px,1fr))', gap: 1, background: LINE, border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
        {[
          ['Assessment', String(assessment?.title || open?.assessmentId || '—')],
          ['Submitted', formatDate(open?.submittedAt) || '—'],
          ['Score', shown.score === null ? '—' : `${shown.score}%${shown.provisional ? ' (provisional)' : ''}`],
          ['Pass mark', assessment?.passing_score == null ? 'Not set' : `${assessment.passing_score}%`],
          ['Marks', `${projected.autoEarned + projected.manualEarned} of ${projected.autoMax + projected.manualMax}`]
        ].map(([label, value]) => (
          <div key={label} style={{ background: 'var(--bg-secondary)', padding: '11px 13px' }}>
            <div style={{ fontSize: 10.5, color: FAINT, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
            <div style={{ fontSize: 14, fontWeight: 650, color: INK, marginTop: 3 }}>{value}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <StandingPill label={STANDING_LABELS[standing]} tone={STANDING_TONES[standing]} />
        {!projected.isFullyMarked && (
          <span style={{ fontSize: 12.5, color: WARN }}>
            {projected.unmarked.length} written answer{projected.unmarked.length === 1 ? '' : 's'} still to mark.
            The score shown can only rise.
          </span>
        )}
        {open?.reviewedBy && (
          <span style={{ fontSize: 12, color: FAINT }}>
            Last marked by {String(open.reviewedBy)} {formatDate(open.reviewedAt)}
          </span>
        )}
      </div>

      {!fromSnapshot && (
        <div style={{
          border: '1px solid rgba(180,83,9,0.25)', background: 'rgba(180,83,9,0.06)',
          borderRadius: 10, padding: '11px 14px', fontSize: 12.5, color: INK
        }}>
          This submission predates stored question snapshots, so the questions below are read from the
          current bank. If any has been edited since the sitting, the wording may not be what this
          candidate saw.
        </div>
      )}

      {notice && (
        <div style={{ border: `1px solid ${LINE}`, background: SOFT, borderRadius: 10, padding: '10px 13px', fontSize: 13 }}>
          {notice}
        </div>
      )}

      <section>
        <h4 style={{ fontSize: 12.5, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, margin: '0 0 10px' }}>
          MACHINE-MARKED ({objective.length})
        </h4>
        {objective.length === 0 ? (
          <p style={{ fontSize: 13, color: FAINT, margin: 0 }}>This assessment has no machine-marked questions.</p>
        ) : (
          <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8 }}>
            {objective.map((question: any) => {
              const given = answers[question.id];
              const right = given !== undefined && answerMatches(question.correct_answer, given);
              return (
                <li key={String(question.id)} style={{ fontSize: 13, color: INK }}>
                  <div>{question.question_text}</div>
                  <div style={{ ...muted, color: given === undefined ? FAINT : (right ? '#065F46' : DANGER) }}>
                    {given === undefined
                      ? 'Not answered'
                      : `Answered ${JSON.stringify(given)} · ${right ? 'correct' : `expected ${JSON.stringify(question.correct_answer)}`}`}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section>
        <h4 style={{ fontSize: 12.5, fontWeight: 700, color: SUBTLE, letterSpacing: 0.3, margin: '0 0 10px' }}>
          NEEDS A PERSON ({written.length})
        </h4>
        {written.length === 0 ? (
          <p style={{ fontSize: 13, color: FAINT, margin: 0 }}>
            Nothing on this paper needs marking by hand.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 14 }}>
            {written.map((question: any) => {
              const given = answers[question.id];
              const entry = markOf(String(question.id));
              const max = Number(question.max_score) || 10;
              return (
                <div key={String(question.id)} style={{ border: `1px solid ${LINE}`, borderRadius: 10, padding: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: INK }}>{question.question_text}</div>
                  {question.expected_answer && (
                    <div style={{ ...muted, marginTop: 5 }}>Guidance: {question.expected_answer}</div>
                  )}
                  <div style={{
                    marginTop: 10, padding: '10px 12px', background: SOFT, borderRadius: 8,
                    fontSize: 13, color: given === undefined ? FAINT : INK, whiteSpace: 'pre-wrap'
                  }}>
                    {given === undefined ? 'Not answered.' : String(given)}
                  </div>
                  {canMark && (
                    <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      <label style={{ fontSize: 12, color: SUBTLE, display: 'flex', alignItems: 'center', gap: 6 }}>
                        Marks
                        <input
                          type="number" min={0} max={max} value={entry.score}
                          onChange={e => setMarks({
                            ...marks,
                            [String(question.id)]: { score: e.target.value, notes: entry.notes }
                          })}
                          style={{ ...input, width: 76 }}
                          aria-label={`Marks out of ${max}`}
                        />
                        <span style={{ color: FAINT }}>of {max}</span>
                      </label>
                      <input
                        value={entry.notes}
                        onChange={e => setMarks({
                          ...marks,
                          [String(question.id)]: { score: entry.score, notes: e.target.value }
                        })}
                        placeholder="Why this mark (shown to the candidate)"
                        aria-label="Reason for the mark"
                        style={{ ...input, flex: '1 1 240px' }}
                      />
                    </div>
                  )}
                  {!canMark && stored[String(question.id)] && (
                    <div style={{ ...muted, marginTop: 8 }}>
                      Marked {typeof stored[String(question.id)] === 'number'
                        ? stored[String(question.id)]
                        : stored[String(question.id)]?.score} of {max}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {canMark && written.length > 0 && (
        <div style={{ display: 'grid', gap: 10 }}>
          <textarea
            value={reviewerNotes || String(open?.reviewerNotes || '')}
            onChange={e => setReviewerNotes(e.target.value)}
            placeholder="Overall comments on this submission"
            aria-label="Reviewer comments"
            rows={3}
            style={{ ...input, width: '100%', resize: 'vertical' }}
          />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button" onClick={save} disabled={saving}
              style={{ ...quietButton, background: ACCENT, color: '#fff', borderColor: ACCENT, height: 36, padding: '0 16px' }}
            >
              {saving ? 'Saving…' : (projected.isFullyMarked ? 'Complete the review' : 'Save progress')}
            </button>
            <span style={{ fontSize: 12, color: FAINT }}>
              {projected.isFullyMarked
                ? `This completes the review. Final score ${projected.score}%.`
                : 'Partial marks are kept. The submission stays in the queue until every answer has a mark.'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
