/**
 * The talent pipeline.
 *
 * What this replaces: a flat table of every candidate, ordered by whatever
 * the API returned, with a search box over three fields and five filter
 * chips — two of which (`Pending`, `Review`) filtered on status values the
 * platform does not use, while Matched and Deployed had no chip at all. A
 * placed candidate was unreachable from the filter row.
 *
 * Three rules this screen follows, in order of how much they matter.
 *
 * 1. The statuses offered are the statuses that exist. They come from
 *    `TALENT_STATUSES` in @kongila/workflows, which owns the transitions
 *    too, so a status cannot be added to the pipeline without appearing
 *    here and cannot be offered here without existing.
 *
 * 2. Every row says who owns the candidate. That is the question this
 *    screen is opened to answer, and it used to require opening each
 *    profile in turn.
 *
 * 3. Nothing is scored. A candidate's standing is a reading with its
 *    reasons attached — see the note in analytics/talent.ts.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  candidateStanding, TALENT_STANDINGS, talentMetrics, stageProgress, ageLabel,
  EMPTY_TALENT_FILTERS, hasTalentFilters, matchesTalentFilters, sortTalents,
  distinctTalentValues, talentsToCsv, talentCsvFileName, readFilters, queryHasFilters
} from '@kongila/analytics';
import type { TalentFilters, TalentSort } from '@kongila/analytics';
import { TALENT_STATUSES } from '@kongila/workflows';
import { paginate, pageSummary } from '@kongila/analytics';
import {
  WorkspaceHeader, MetricRow, FilterBar, FilterSelect, ErrorBanner, EmptyState,
  TableSkeleton, TableShell, TableFooter, StandingPill, NotSet,
  input, quietButton, inlineLink, td, muted, WARN
} from './workspace/kit';
import type { Tone } from './workspace/kit';

const PAGE_SIZE = 25;

const STANDING_TONE: Record<string, Tone> = {
  rereview: { fg: '#9A3412', bg: '#FFF7ED', border: '#FDBA74' },
  unowned: { fg: '#92400E', bg: '#FFFBEB', border: '#FCD34D' },
  screening: { fg: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' },
  available: { fg: '#047857', bg: '#ECFDF5', border: '#A7F3D0' },
  matched: { fg: '#6D28D9', bg: '#F5F3FF', border: '#DDD6FE' },
  deployed: { fg: '#334155', bg: '#F1F5F9', border: '#CBD5E1' },
  inactive: { fg: '#64748B', bg: '#F8FAFC', border: '#E2E8F0' }
};

export default function TalentPipelineWorkspace({
  talents,
  managers = [],
  stages,
  loading,
  error,
  onReload,
  onOpenTalent,
  renderUnassignedPrompt,
  formatMoney,
  urlQuery,
  onQueryConsumed
}: {
  talents: any[];
  managers?: any[];
  /** The vetting pipeline, supplied by the caller so there is one copy of it. */
  stages: string[];
  loading?: boolean;
  error?: string | null;
  onReload: () => void | Promise<void>;
  onOpenTalent: (talent: any) => void;
  /** The assignment block, rendered only where it is the thing being done. */
  renderUnassignedPrompt?: () => React.ReactNode;
  formatMoney: (value: number) => string;
  /** The page's query string, so a link can arrive carrying a filter. */
  urlQuery?: Record<string, unknown>;
  /** Called once after the filters have been seeded, to clear them from the URL. */
  onQueryConsumed?: () => void;
}) {
  /**
   * Filters start from the URL.
   *
   * The dashboard links here carrying the filter its number stood for.
   * This screen used to start empty and drop it, so the link landed the
   * operator on an unfiltered list and left them to find the rows
   * themselves.
   */
  const [filters, setFilters] = useState<TalentFilters>(
    () => readFilters(EMPTY_TALENT_FILTERS, (urlQuery || {}) as any)
  );

  /*
   * Then the parameters are cleared, once.
   *
   * They have done their job the moment the filters are seeded. Leaving
   * them in the address bar means that after the operator changes a
   * filter the URL describes a view they are no longer looking at — and a
   * refresh would quietly put the old one back.
   */
  useEffect(() => {
    if (onQueryConsumed && queryHasFilters(EMPTY_TALENT_FILTERS, (urlQuery || {}) as any)) onQueryConsumed();
    // Once, on arrival: re-running on every query change would fight the
    // clear it performs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sort, setSort] = useState<TalentSort>('standing');
  const [page, setPage] = useState(0);

  useEffect(() => { setPage(0); }, [filters, sort]);

  const managerName = useMemo(() => {
    const index: Record<string, string> = {};
    for (const manager of managers || []) {
      if (manager?.id) index[String(manager.id)] = manager.name || manager.email || String(manager.id);
    }
    return index;
  }, [managers]);

  // The owner's name is joined on here rather than in the model, so the
  // model stays free of the user directory and the CSV still carries a name
  // instead of an id.
  const rows = useMemo(
    () => (talents || []).map(talent => ({
      ...talent,
      managerName: talent?.talentManagerId ? managerName[String(talent.talentManagerId)] || '' : ''
    })),
    [talents, managerName]
  );

  const metrics = useMemo(() => talentMetrics(rows), [rows]);
  const countries = useMemo(() => distinctTalentValues(rows, 'country'), [rows]);
  const grades = useMemo(() => distinctTalentValues(rows, 'grade'), [rows]);

  const visible = useMemo(
    () => sortTalents(rows.filter(talent => matchesTalentFilters(talent, filters)), sort),
    [rows, filters, sort]
  );

  // Clamped in the calculation rather than reset in an effect, so filtering
  // while on a later page never paints an empty table for a render.
  const paged = paginate(visible, page, PAGE_SIZE);
  const patch = (next: Partial<TalentFilters>) => setFilters(current => ({ ...current, ...next }));

  /** Exports what is on screen. Somebody who filtered wants the filtered set. */
  const exportCsv = () => {
    const blob = new Blob([`\ufeff${talentsToCsv(visible)}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = talentCsvFileName();
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const showingUnowned = filters.standing === 'unowned';

  return (
    <div>
      <WorkspaceHeader
        title="Talent Pipeline"
        subtitle="Every registered candidate, ordered so the ones waiting on somebody here come first."
        actions={
          <>
            <button type="button" onClick={() => void onReload()} style={quietButton}>Refresh</button>
            <button type="button" onClick={exportCsv} disabled={visible.length === 0} style={{
              ...quietButton,
              opacity: visible.length === 0 ? 0.5 : 1,
              cursor: visible.length === 0 ? 'not-allowed' : 'pointer'
            }}>
              Export {visible.length === rows.length ? 'all' : `these ${visible.length}`}
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void onReload()} />}

      {/* Each tile is the filter for the thing it counts. */}
      <MetricRow
        activeKey={hasTalentFilters(filters) ? filters.standing || '' : 'all'}
        onPick={key => (key === 'all'
          ? setFilters(EMPTY_TALENT_FILTERS)
          : patch({ standing: filters.standing === key ? '' : key }))}
        metrics={[
          { key: 'all', label: 'All candidates', value: metrics.total },
          { key: 'rereview', label: 'Flagged for re-review', value: metrics.flagged,
            warn: metrics.flagged > 0, hint: 'An operator asked for a second look' },
          { key: 'unowned', label: 'No owner', value: metrics.unowned,
            warn: metrics.unowned > 0, hint: 'Nobody is working these' },
          { key: 'screening', label: 'In vetting', value: metrics.screening },
          { key: 'available', label: 'Available', value: metrics.available,
            hint: 'Vetted, not yet put forward' },
          { key: 'matched', label: 'With a client', value: metrics.matched },
          { key: 'deployed', label: 'Deployed', value: metrics.deployed }
        ]}
      />

      {/* The assignment block appears where assigning is the job, and
          nowhere else. It used to sit above the table on every visit,
          pushing the pipeline itself below the fold. */}
      {showingUnowned && renderUnassignedPrompt && (
        <div style={{ marginBottom: 18 }}>{renderUnassignedPrompt()}</div>
      )}

      <FilterBar>
        <input
          value={filters.search}
          onChange={e => patch({ search: e.target.value })}
          placeholder="Name, email, role, skill, country…"
          aria-label="Search candidates"
          style={{ ...input, flex: '1 1 260px', minWidth: 220 }}
        />

        <FilterSelect label="Any standing" value={filters.standing}
          onChange={value => patch({ standing: value })}
          options={TALENT_STANDINGS.map(entry => ({ value: entry.key, label: entry.label }))} />

        {/* The five that exist, from the module that owns the transitions
            between them — not a list typed out here. */}
        <FilterSelect label="Any status" value={filters.status}
          onChange={value => patch({ status: value })}
          options={[...TALENT_STATUSES]} />

        <FilterSelect label="Any stage" value={filters.stage}
          onChange={value => patch({ stage: value })} options={stages} maxWidth={190} />

        <FilterSelect label="Any talent manager" value={filters.manager}
          onChange={value => patch({ manager: value })}
          extra={{ value: 'unassigned', label: 'Unassigned' }}
          options={(managers || []).map((manager: any) => ({
            value: String(manager.id), label: manager.name || manager.email
          }))} />

        <FilterSelect label="Any grade" value={filters.grade} hideWhenSingle
          onChange={value => patch({ grade: value })} options={grades} maxWidth={140} />

        <FilterSelect label="Any country" value={filters.country} hideWhenSingle
          onChange={value => patch({ country: value })} options={countries} maxWidth={160} />

        <select value={sort} onChange={e => setSort(e.target.value as TalentSort)}
          aria-label="Sort" style={{ ...input, width: 'auto' }}>
          <option value="standing">Needs doing first</option>
          <option value="oldest">Longest waiting</option>
          <option value="newest">Newest</option>
          <option value="name">Name</option>
          <option value="grade">Grade</option>
          <option value="experience">Experience</option>
          <option value="rate">Rate expectation</option>
        </select>

        {hasTalentFilters(filters) && (
          <button type="button" onClick={() => setFilters(EMPTY_TALENT_FILTERS)} style={quietButton}>
            Clear filters
          </button>
        )}
      </FilterBar>

      {loading && rows.length === 0 && !error ? (
        <TableSkeleton />
      ) : rows.length === 0 && !error ? (
        <EmptyState
          title="No candidates yet"
          body="A candidate appears here as soon as they finish signing up on the talent portal."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="Nothing matches those filters"
          body="Widen the search, or clear the filters to see every candidate again."
          action={{ label: 'Clear filters', onClick: () => setFilters(EMPTY_TALENT_FILTERS) }}
        />
      ) : (
        <>
          <TableShell minWidth={1080} headers={[
            'Candidate', 'Role', 'Standing', 'Vetting', 'Grade',
            'Talent manager', 'Waiting', 'Rate', ''
          ]}>
            {paged.rows.map(talent => {
                  const standing = candidateStanding(talent);
                  const tone = STANDING_TONE[standing.key] || STANDING_TONE.inactive;
                  const progress = stageProgress(talent, stages);
                  return (
                    <tr key={talent.id} style={{ borderTop: '1px solid var(--border-glass)' }}>
                      <td style={td}>
                        <button type="button" onClick={() => onOpenTalent(talent)}
                          style={{ ...inlineLink, fontWeight: 700, fontSize: 13.5, textAlign: 'left' }}>
                          {talent.name || 'Unnamed candidate'}
                        </button>
                        <div style={muted}>
                          {[talent.country, talent.timezone].filter(Boolean).join(' · ') || '—'}
                        </div>
                        {talent.email && (
                          <div style={muted}>
                            <a href={`mailto:${talent.email}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                              {talent.email}
                            </a>
                          </div>
                        )}
                      </td>

                      <td style={td}>
                        {talent.title || <NotSet />}
                        {(talent.seniorityLevel || talent.experienceYears != null) && (
                          <div style={muted}>
                            {[
                              talent.seniorityLevel,
                              talent.experienceYears != null ? `${talent.experienceYears}y experience` : ''
                            ].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>

                      <td style={td}>
                        <StandingPill label={standing.label} reasons={standing.reasons} tone={tone} />
                      </td>

                      <td style={td}>
                        {talent.vettingStatus || '—'}
                        {/* An unrecognised stage shows its own name rather
                            than a position it was never placed in. */}
                        <div style={muted}>
                          {progress.label || (progress.name ? progress.name : 'Stage not recorded')}
                        </div>
                        {progress.label && <div style={muted}>{progress.name}</div>}
                      </td>

                      <td style={{ ...td, fontWeight: 800 }}>
                        {talent.grade && String(talent.grade).toLowerCase() !== 'ungraded'
                          ? talent.grade
                          : <NotSet>Ungraded</NotSet>}
                      </td>

                      <td style={td}>
                        {talent.managerName
                          ? talent.managerName
                          : talent.talentManagerId
                            ? <NotSet>Assigned</NotSet>
                            : <span style={{ color: WARN, fontWeight: 700 }}>Unassigned</span>}
                      </td>

                      <td style={td}>{ageLabel(talent.createdAt || talent.dateJoined)}</td>

                      <td style={td}>
                        {talent.salaryExpectation
                          ? formatMoney(Number(talent.salaryExpectation))
                          : <NotSet>—</NotSet>}
                      </td>

                      <td style={{ ...td, textAlign: 'right' }}>
                        <button type="button" onClick={() => onOpenTalent(talent)} style={quietButton}>
                          Open
                        </button>
                      </td>
                    </tr>
                  );
            })}
          </TableShell>

          <TableFooter
            summary={pageSummary(paged, rows.length)}
            page={paged.page}
            pageCount={paged.pageCount}
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}
