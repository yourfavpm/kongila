import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  candidateStanding, TALENT_STANDINGS, stageProgress, daysSince, candidateAgeLabel,
  talentMetrics, EMPTY_TALENT_FILTERS, hasTalentFilters, matchesTalentFilters,
  sortTalents, distinctTalentValues, talentsToCsv, talentCsvFileName
} from './talent.ts';

const STAGES = [
  'Application Screening', 'Skill Assessment', 'Behavioural Interview',
  'Personality Test', 'Remote Readiness', 'Work Simulation', 'Final Review'
];

const owned = (extra: any = {}) => ({
  id: 't1', name: 'Ada Nwosu', talentManagerId: 'mgr-1',
  vettingStatus: 'Applied', vettingStage: 'Application Screening', ...extra
});

// ─── Standing ────────────────────────────────────────────────────────────────

test('a candidate with no talent manager reads as unowned whatever their stage', () => {
  const standing = candidateStanding({ ...owned(), talentManagerId: '', vettingStatus: 'Vetted' });
  assert.equal(standing.key, 'unowned');
  assert.equal(standing.actionable, true);
  assert.ok(standing.reasons.some(r => r.includes('No talent manager')));
});

test('an empty-string manager id counts as unowned, not as an owner', () => {
  assert.equal(candidateStanding(owned({ talentManagerId: '   ' })).key, 'unowned');
});

test('a re-review flag outranks everything, because a person set it by hand', () => {
  const standing = candidateStanding(owned({ requiresReReview: true, vettingStatus: 'Deployed' }));
  assert.equal(standing.key, 'rereview');
  assert.equal(standing.rank, 0);
});

test('an inactive account outranks even the re-review flag and is not actionable', () => {
  const standing = candidateStanding(owned({ status: 'inactive', requiresReReview: true }));
  assert.equal(standing.key, 'inactive');
  assert.equal(standing.actionable, false);
});

test('Vetted with an owner is available, and the grade is given as a reason', () => {
  const standing = candidateStanding(owned({ vettingStatus: 'Vetted', grade: 'A' }));
  assert.equal(standing.key, 'available');
  assert.ok(standing.reasons.some(r => r.includes('Graded A')));
});

test('a grade of Ungraded is not reported as a grade', () => {
  const standing = candidateStanding(owned({ vettingStatus: 'Vetted', grade: 'Ungraded' }));
  assert.ok(!standing.reasons.some(r => r.toLowerCase().includes('graded ungraded')));
});

test('Matched and Deployed are distinct, and neither is waiting on Kongila', () => {
  assert.equal(candidateStanding(owned({ vettingStatus: 'Matched' })).key, 'matched');
  assert.equal(candidateStanding(owned({ vettingStatus: 'Deployed' })).key, 'deployed');
  assert.equal(candidateStanding(owned({ vettingStatus: 'Deployed' })).actionable, false);
});

test('anything still in vetting reads as screening and names the stage', () => {
  const standing = candidateStanding(owned({ vettingStatus: 'Review' }));
  assert.equal(standing.key, 'screening');
  assert.ok(standing.reasons.some(r => r.includes('Application Screening')));
});

test('a candidate with no status at all is treated as Applied, not as unknown', () => {
  assert.equal(candidateStanding({ talentManagerId: 'mgr-1' }).key, 'screening');
});

test('every standing key has a label, and no label is duplicated', () => {
  const keys = TALENT_STANDINGS.map(s => s.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(new Set(TALENT_STANDINGS.map(s => s.label)).size, keys.length);
});

test('ranks put the ones somebody must act on above the ones nobody need touch', () => {
  const rank = (t: any) => candidateStanding(t).rank;
  assert.ok(rank(owned({ requiresReReview: true })) < rank({ ...owned(), talentManagerId: '' }));
  assert.ok(rank({ ...owned(), talentManagerId: '' }) < rank(owned()));
  assert.ok(rank(owned()) < rank(owned({ vettingStatus: 'Deployed' })));
  assert.ok(rank(owned({ vettingStatus: 'Deployed' })) < rank(owned({ status: 'inactive' })));
});

// ─── Stage progress ──────────────────────────────────────────────────────────

test('a known stage reports its position in the pipeline', () => {
  const progress = stageProgress({ vettingStage: 'Personality Test' }, STAGES);
  assert.equal(progress.index, 3);
  assert.equal(progress.label, 'Stage 4 of 7');
});

test('an unrecognised stage gives index null, not stage one', () => {
  const progress = stageProgress({ vettingStage: 'Pending' }, STAGES);
  assert.equal(progress.index, null);
  assert.equal(progress.label, '');
});

test('stage matching ignores case', () => {
  assert.equal(stageProgress({ vettingStage: 'final review' }, STAGES).index, 6);
});

// ─── Age ─────────────────────────────────────────────────────────────────────

test('age is counted in whole days', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  assert.equal(daysSince('2026-12-20T12:00:00Z', now), 2);
  assert.equal(candidateAgeLabel('2026-12-21T12:00:00Z', now), '1 day');
  assert.equal(candidateAgeLabel('2026-12-22T01:00:00Z', now), 'Today');
});

test('an unparseable or future date gives null rather than a number', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  assert.equal(daysSince('not a date', now), null);
  assert.equal(daysSince('2027-01-01T00:00:00Z', now), null);
  assert.equal(candidateAgeLabel(undefined, now), 'Date unknown');
});

test('age carries no verdict — it never says overdue, because no target exists', () => {
  const label = candidateAgeLabel('2026-01-01T00:00:00Z', new Date('2026-12-22T12:00:00Z'));
  assert.match(label, /^\d+ days$/);
});

// ─── Metrics ─────────────────────────────────────────────────────────────────

test('every candidate lands in exactly one tile', () => {
  const list = [
    owned(), owned({ vettingStatus: 'Vetted' }), owned({ vettingStatus: 'Matched' }),
    owned({ vettingStatus: 'Deployed' }), owned({ requiresReReview: true }),
    { ...owned(), talentManagerId: '' }, owned({ status: 'inactive' })
  ];
  const m = talentMetrics(list);
  assert.equal(m.total, 7);
  assert.equal(
    m.flagged + m.unowned + m.screening + m.available + m.matched + m.deployed + m.inactive,
    m.total
  );
});

test('an empty list gives zeros rather than throwing', () => {
  assert.equal(talentMetrics([]).total, 0);
  assert.equal(talentMetrics(undefined as any).total, 0);
});

// ─── Filters ─────────────────────────────────────────────────────────────────

test('no filters set means nothing is filtered out', () => {
  assert.equal(hasTalentFilters(EMPTY_TALENT_FILTERS), false);
  assert.equal(matchesTalentFilters(owned(), EMPTY_TALENT_FILTERS), true);
});

test('search finds a candidate by email, which the old box could not', () => {
  const talent = owned({ email: 'ada@example.com' });
  assert.equal(matchesTalentFilters(talent, { ...EMPTY_TALENT_FILTERS, search: 'ada@example' }), true);
});

test('search covers skills, country and city as well as the name', () => {
  const talent = owned({ primarySkills: ['Rust'], country: 'Kenya', city: 'Nairobi' });
  for (const needle of ['rust', 'kenya', 'nairobi', 'ada']) {
    assert.equal(matchesTalentFilters(talent, { ...EMPTY_TALENT_FILTERS, search: needle }), true, needle);
  }
  assert.equal(matchesTalentFilters(talent, { ...EMPTY_TALENT_FILTERS, search: 'haskell' }), false);
});

test('the manager filter has a real option for unassigned', () => {
  const unassigned = { ...owned(), talentManagerId: '' };
  assert.equal(matchesTalentFilters(unassigned, { ...EMPTY_TALENT_FILTERS, manager: 'unassigned' }), true);
  assert.equal(matchesTalentFilters(owned(), { ...EMPTY_TALENT_FILTERS, manager: 'unassigned' }), false);
  assert.equal(matchesTalentFilters(owned(), { ...EMPTY_TALENT_FILTERS, manager: 'mgr-1' }), true);
});

test('filters combine rather than replace one another', () => {
  const talent = owned({ vettingStatus: 'Vetted', country: 'Nigeria', grade: 'A' });
  assert.equal(matchesTalentFilters(talent, {
    ...EMPTY_TALENT_FILTERS, status: 'Vetted', country: 'Nigeria', grade: 'A'
  }), true);
  assert.equal(matchesTalentFilters(talent, {
    ...EMPTY_TALENT_FILTERS, status: 'Vetted', country: 'Kenya'
  }), false);
});

test('a standing filter uses the same reading the row shows', () => {
  const unassigned = { ...owned(), talentManagerId: '', vettingStatus: 'Vetted' };
  assert.equal(matchesTalentFilters(unassigned, { ...EMPTY_TALENT_FILTERS, standing: 'unowned' }), true);
  assert.equal(matchesTalentFilters(unassigned, { ...EMPTY_TALENT_FILTERS, standing: 'available' }), false);
});

// ─── Sorting ─────────────────────────────────────────────────────────────────

test('the default order puts work needing a person above work that does not', () => {
  const list = [
    owned({ id: 'deployed', vettingStatus: 'Deployed' }),
    { ...owned({ id: 'unowned' }), talentManagerId: '' },
    owned({ id: 'flagged', requiresReReview: true })
  ];
  assert.deepEqual(sortTalents(list, 'standing').map(t => t.id), ['flagged', 'unowned', 'deployed']);
});

test('within one standing, the longest waiting comes first', () => {
  const list = [
    owned({ id: 'new', createdAt: '2026-12-20T00:00:00Z' }),
    owned({ id: 'old', createdAt: '2026-09-01T00:00:00Z' })
  ];
  assert.deepEqual(sortTalents(list, 'standing').map(t => t.id), ['old', 'new']);
});

test('a candidate with no date sorts last, never first', () => {
  const list = [
    owned({ id: 'nodate' }),
    owned({ id: 'dated', createdAt: '2026-09-01T00:00:00Z' })
  ];
  assert.deepEqual(sortTalents(list, 'standing').map(t => t.id), ['dated', 'nodate']);
  assert.deepEqual(sortTalents(list, 'newest').map(t => t.id), ['dated', 'nodate']);
  assert.deepEqual(sortTalents(list, 'oldest').map(t => t.id), ['dated', 'nodate']);
});

test('ungraded sorts below every graded candidate', () => {
  const list = [
    owned({ id: 'ungraded', grade: 'Ungraded' }),
    owned({ id: 'c', grade: 'C' }),
    owned({ id: 'aplus', grade: 'A+' })
  ];
  assert.deepEqual(sortTalents(list, 'grade').map(t => t.id), ['aplus', 'c', 'ungraded']);
});

test('sorting never mutates the list it was given', () => {
  const list = [owned({ id: 'b', name: 'B' }), owned({ id: 'a', name: 'A' })];
  sortTalents(list, 'name');
  assert.equal(list[0].id, 'b');
});

test('distinct values are the ones that exist, deduplicated and sorted', () => {
  const list = [owned({ country: 'Nigeria' }), owned({ country: 'Kenya' }), owned({ country: 'Nigeria' }), owned({})];
  assert.deepEqual(distinctTalentValues(list, 'country'), ['Kenya', 'Nigeria']);
});

// ─── Export ──────────────────────────────────────────────────────────────────

test('the export carries the standing and the reasons behind it', () => {
  const csv = talentsToCsv([owned({ name: 'Ada', vettingStatus: 'Vetted' })]);
  const [header, row] = csv.split('\r\n');
  assert.ok(header.includes('"Standing"') && header.includes('"Why"'));
  assert.ok(row.includes('Available'));
});

test('a name that a spreadsheet would run as a formula is exported as text', () => {
  const csv = talentsToCsv([owned({ name: '=cmd|calc' })]);
  assert.ok(csv.includes(`"'=cmd|calc"`));
});

test('a comma or a quote in a field does not shift the columns', () => {
  const csv = talentsToCsv([owned({ name: 'Nwosu, Ada "Ace"' })]);
  assert.ok(csv.includes(`"Nwosu, Ada ""Ace"""`));
});

test('an unassigned candidate says so in the export rather than exporting blank', () => {
  const csv = talentsToCsv([{ ...owned(), talentManagerId: '' }]);
  assert.ok(csv.includes('Unassigned'));
});

test('the file name carries the date', () => {
  assert.equal(talentCsvFileName(new Date('2026-12-22T09:00:00Z')), 'kongila-talent-2026-12-22.csv');
});
