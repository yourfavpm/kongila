import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { apiFetch } from '../lib/apiFetch';

/**
 * My Team.
 *
 * What this replaces: one nav item called "My Team" that rendered contracts
 * waiting for signature above a list of cards of people already working. Two
 * different jobs on one screen — a contract to sign is a thing to do, and it
 * sat under a directory of people who need nothing from you. Contracts have
 * their own screen now; this is the workforce.
 *
 * Everything comes from /api/engagements, which returns the client's
 * activated assignments joined to their contract, project and group, plus
 * the contracts that are executed and not yet activated. No new endpoint:
 * the data was always there, shown as a flat list of cards.
 *
 * The four service lines are not the same shape and are not forced into one.
 * A direct hire is a person. Outsourced talent is a person Kongila manages.
 * A managed workforce is a team with seats. A project is a project. The tabs
 * exist because collapsing them into one table is what made the old screen
 * unreadable.
 */

type Tab = 'overview' | 'people' | 'teams' | 'projects' | 'engagements' | 'history';

const TABS: { key: Tab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'people', label: 'People' },
  { key: 'teams', label: 'Teams' },
  { key: 'projects', label: 'Projects' },
  { key: 'engagements', label: 'Engagements' },
  { key: 'history', label: 'History' }
];

const SERVICE_LABELS: Record<string, string> = {
  placement: 'Direct hire',
  outsourcing: 'Outsourced',
  managed_workforce: 'Managed workforce',
  project: 'Project'
};

const STATUS_TONES: Record<string, { bg: string; fg: string; border: string }> = {
  active: { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  contract_pending: { bg: '#FFFBEB', fg: '#92400E', border: '#FDE68A' },
  pending: { bg: '#FFFBEB', fg: '#92400E', border: '#FDE68A' },
  on_hold: { bg: '#FFF7ED', fg: '#9A3412', border: '#FED7AA' },
  completed: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' },
  ended: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' },
  terminated: { bg: '#FEF2F2', fg: '#991B1B', border: '#FECACA' }
};

// ─── Reading a row ───────────────────────────────────────────────────────────
//
// listEngagements spreads the assignment row and adds the joins, so the same
// fact can arrive under two names depending on whether the row came from an
// assignment or from the pending-contract gap-filler. These read either.

const serviceOf = (row: any): string =>
  String(row?.service_line || row?.contracts?.service_type || '').toLowerCase();

const statusOf = (row: any): string =>
  String(row?.status || '').toLowerCase();

const roleOf = (row: any): string =>
  row?.contracts?.role_title || row?.role || 'Engagement';

const nameOf = (row: any): string =>
  row?.talent?.full_name || row?.talent?.name || 'Awaiting assignment';

const startOf = (row: any): string | null =>
  row?.start_date || row?.contracts?.start_date || null;

/** Activated and running. A contract that is executed is not yet this. */
const isActive = (row: any) => statusOf(row) === 'active';

/** Finished, one way or another. */
const isHistory = (row: any) =>
  ['completed', 'ended', 'terminated', 'closed'].includes(statusOf(row));

/**
 * Both sides have signed and the contract is waiting on Kongila.
 *
 * This was `!isActive && !isHistory`, which is everything else: a draft, a
 * contract out for signature, one the client had not even opened. All of it
 * was listed under "These contracts are complete", so a client was told a
 * contract they had never signed was finished and waiting on us.
 */
const EXECUTED = ['pending_start', 'fully_signed', 'signed', 'executed', 'awaiting_activation'];
const isPending = (row: any) => EXECUTED.includes(statusOf(row));

/**
 * Still being agreed. Not signed, not Kongila's move, and not workforce.
 *
 * Shown rather than hidden, because a contract that disappears between
 * being drafted and being activated is a contract a client thinks was lost.
 */
const isBeingAgreed = (row: any) =>
  !isActive(row) && !isHistory(row) && !isPending(row);

function when(value?: string | null): string {
  if (!value) return '—';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function initials(name: string): string {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join('') || '?';
}

export default function MyTeamWorkspace({
  currentUser,
  onAddRequest,
  onOpenContracts
}: {
  currentUser?: any;
  onAddRequest?: () => void;
  /** Contracts live on their own screen now; this is the way across. */
  onOpenContracts?: () => void;
}) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [openPersonId, setOpenPersonId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/api/engagements');
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Your team could not be loaded.');
      setRows(Array.isArray(body.engagements) ? body.engagements : []);
    } catch (cause: any) {
      setError(cause?.message || 'Your team could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const active = useMemo(() => rows.filter(isActive), [rows]);
  const pending = useMemo(() => rows.filter(isPending), [rows]);
  const beingAgreed = useMemo(() => rows.filter(isBeingAgreed), [rows]);
  const history = useMemo(() => rows.filter(isHistory), [rows]);

  /**
   * One row per person, however many engagements they have had.
   *
   * Somebody outsourced for six months and then hired directly is one person
   * with two engagements, and listing them twice in a workforce directory is
   * how a client comes to believe they have more people than they do.
   */
  const people = useMemo(() => {
    const byTalent = new Map<string, { talent: any; engagements: any[] }>();
    for (const row of rows) {
      const id = String(row?.talent_id || row?.talent?.id || row?.contract_id || row.id);
      if (!byTalent.has(id)) byTalent.set(id, { talent: row.talent || null, engagements: [] });
      const entry = byTalent.get(id)!;
      entry.engagements.push(row);
      if (!entry.talent && row.talent) entry.talent = row.talent;
    }
    return Array.from(byTalent.entries()).map(([id, entry]) => {
      // The engagement that describes them now: the live one if there is one,
      // otherwise the most recent.
      const current = entry.engagements.find(isActive)
        || entry.engagements.find(isPending)
        || entry.engagements[0];
      return { id, talent: entry.talent, engagements: entry.engagements, current };
    });
  }, [rows]);

  const visiblePeople = useMemo(() => {
    const term = search.trim().toLowerCase();
    return people.filter(person => {
      const service = serviceOf(person.current);
      if (serviceFilter !== 'all' && service !== serviceFilter) return false;
      if (statusFilter === 'active' && !isActive(person.current)) return false;
      if (statusFilter === 'pending' && !isPending(person.current)) return false;
      if (statusFilter === 'past' && !isHistory(person.current)) return false;
      if (!term) return true;
      return [nameOf(person.current), roleOf(person.current), person.talent?.country]
        .filter(Boolean)
        .some((value: string) => String(value).toLowerCase().includes(term));
    });
  }, [people, search, serviceFilter, statusFilter]);

  const teams = useMemo(() => {
    const byGroup = new Map<string, { name: string; coverage?: string; lead?: any; rows: any[] }>();
    for (const row of rows) {
      const group = row.engagement_groups;
      if (!group?.name) continue;
      const key = String(row.group_id || group.name);
      if (!byGroup.has(key)) {
        byGroup.set(key, {
          name: group.name,
          coverage: group.coverage_type,
          lead: row.groupLead || null,
          rows: []
        });
      }
      byGroup.get(key)!.rows.push(row);
    }
    return Array.from(byGroup.entries()).map(([id, group]) => ({ id, ...group }));
  }, [rows]);

  const projects = useMemo(() => {
    const byProject = new Map<string, { name: string; description?: string; deadline?: string; status?: string; rows: any[]; milestones: any[] }>();
    for (const row of rows) {
      const project = row.projects;
      if (!project?.name) continue;
      const key = String(row.project_id || project.name);
      if (!byProject.has(key)) {
        byProject.set(key, {
          name: project.name,
          description: project.description,
          deadline: project.deadline,
          status: project.status,
          rows: [],
          milestones: []
        });
      }
      const entry = byProject.get(key)!;
      entry.rows.push(row);
      for (const milestone of row.milestones || []) {
        if (!entry.milestones.some((m: any) => m.sequence === milestone.sequence && m.title === milestone.title)) {
          entry.milestones.push(milestone);
        }
      }
    }
    return Array.from(byProject.entries()).map(([id, project]) => ({ id, ...project }));
  }, [rows]);

  const metrics = useMemo(() => {
    const byService = (service: string) =>
      active.filter(row => serviceOf(row) === service).length;
    return {
      activeTalent: active.length,
      placements: byService('placement'),
      outsourced: byService('outsourcing'),
      managed: byService('managed_workforce'),
      projects: projects.filter(project =>
        project.rows.some(isActive)).length,
      attention: pending.length
    };
  }, [active, pending, projects]);

  const openPerson = people.find(person => person.id === openPersonId) || null;

  // ── A person, on their own page ────────────────────────────────────────
  if (openPerson) {
    return (
      <PersonWorkspace
        person={openPerson}
        onBack={() => setOpenPersonId(null)}
        onOpenContracts={onOpenContracts}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h2 style={title}>My Team</h2>
        <p style={sub}>
          Your workforce, teams and projects engaged through Kongila, all in one place.
        </p>
      </div>

      {error && (
        <Banner tone="bad">
          {error}{' '}
          <button type="button" onClick={load} style={inlineButton}>Try again</button>
        </Banner>
      )}

      {loading && rows.length === 0 && <div style={emptyBox}>Loading your team…</div>}

      {!loading && rows.length === 0 && !error && (
        <div style={emptyBox}>
          <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: 8 }}>
            Nobody is working for you through Kongila yet.
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.7, maxWidth: 520, margin: '0 auto' }}>
            Someone appears here once their contract has been signed by both sides and Kongila
            has activated the engagement. Until then you will find them under Contracts &amp;
            agreements.
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
            {onAddRequest && (
              <button type="button" onClick={onAddRequest} style={primaryButton}>
                Raise a hiring request
              </button>
            )}
            {onOpenContracts && (
              <button type="button" onClick={onOpenContracts} style={secondaryButton}>
                Contracts &amp; agreements
              </button>
            )}
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div style={metricRow}>
            <Metric value={metrics.activeTalent} label="Active talent" />
            <Metric value={metrics.placements} label="Direct hires" />
            <Metric value={metrics.outsourced} label="Outsourced" />
            <Metric value={metrics.managed} label="Managed workforce" />
            <Metric value={metrics.projects} label="Active projects" />
            <Metric
              value={metrics.attention}
              label="Awaiting activation"
              tone={metrics.attention > 0 ? 'warn' : undefined}
            />
          </div>

          <div style={tabRow}>
            {TABS.map(entry => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setTab(entry.key)}
                style={{
                  ...tabButton,
                  color: tab === entry.key ? '#2563EB' : '#64748B',
                  borderBottomColor: tab === entry.key ? '#2563EB' : 'transparent'
                }}
              >
                {entry.label}
                {entry.key === 'people' && ` (${people.length})`}
                {entry.key === 'teams' && teams.length > 0 && ` (${teams.length})`}
                {entry.key === 'projects' && projects.length > 0 && ` (${projects.length})`}
              </button>
            ))}
          </div>

          {tab === 'overview' && (
            <OverviewTab
              active={active}
              pending={pending}
              beingAgreed={beingAgreed}
              history={history}
              teams={teams}
              projects={projects}
              onOpenPerson={setOpenPersonId}
              onOpenContracts={onOpenContracts}
              onSeePeople={() => setTab('people')}
            />
          )}

          {tab === 'people' && (
            <PeopleTab
              people={visiblePeople}
              total={people.length}
              search={search}
              setSearch={setSearch}
              serviceFilter={serviceFilter}
              setServiceFilter={setServiceFilter}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              onOpenPerson={setOpenPersonId}
            />
          )}

          {tab === 'teams' && <TeamsTab teams={teams} onOpenPerson={setOpenPersonId} />}
          {tab === 'projects' && <ProjectsTab projects={projects} />}
          {tab === 'engagements' && (
            <EngagementsTab rows={rows} onOpenContracts={onOpenContracts} />
          )}
          {tab === 'history' && <HistoryTab rows={history} onOpenPerson={setOpenPersonId} />}
        </>
      )}
    </div>
  );
}

// ─── Overview ────────────────────────────────────────────────────────────────

function OverviewTab({ active, pending, beingAgreed, history, teams, projects, onOpenPerson, onOpenContracts, onSeePeople }: any) {
  const startingSoon = active
    .filter((row: any) => {
      const start = startOf(row);
      if (!start) return false;
      const at = new Date(start).getTime();
      return Number.isFinite(at) && at > Date.now();
    })
    .sort((a: any, b: any) =>
      new Date(startOf(a) || 0).getTime() - new Date(startOf(b) || 0).getTime());

  const recent = [...active]
    .sort((a, b) => new Date(startOf(b) || 0).getTime() - new Date(startOf(a) || 0).getTime())
    .slice(0, 5);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {pending.length > 0 && (
        <Card
          title={`Waiting on Kongila (${pending.length})`}
          hint="These contracts are complete. They join your team once Kongila activates them."
        >
          <div style={{ display: 'grid', gap: 8 }}>
            {pending.map((row: any) => (
              <div key={row.id} style={listRow}>
                <div>
                  <div style={rowTitle}>{nameOf(row)}</div>
                  <div style={rowSub}>
                    {roleOf(row)} · {SERVICE_LABELS[serviceOf(row)] || serviceOf(row) || 'Engagement'}
                    {startOf(row) ? ` · starts ${when(startOf(row))}` : ''}
                  </div>
                </div>
                <StatusChip status={statusOf(row)} label="Awaiting activation" />
              </div>
            ))}
          </div>
          {onOpenContracts && (
            <button type="button" onClick={onOpenContracts} style={{ ...inlineButton, marginTop: 12 }}>
              See the agreements
            </button>
          )}
        </Card>
      )}

      {beingAgreed.length > 0 && (
        <Card
          title={`Still being agreed (${beingAgreed.length})`}
          hint="Not signed yet. These are not part of your team until both sides have signed and Kongila activates them."
        >
          <div style={{ display: 'grid', gap: 8 }}>
            {beingAgreed.map((row: any) => (
              <div key={row.id} style={listRow}>
                <div>
                  <div style={rowTitle}>{nameOf(row)}</div>
                  <div style={rowSub}>
                    {roleOf(row)} · {SERVICE_LABELS[serviceOf(row)] || serviceOf(row) || 'Engagement'}
                    {startOf(row) ? ` · would start ${when(startOf(row))}` : ''}
                  </div>
                </div>
                <StatusChip status={statusOf(row)} label="Being agreed" />
              </div>
            ))}
          </div>
          {onOpenContracts && (
            <button type="button" onClick={onOpenContracts} style={{ ...inlineButton, marginTop: 12 }}>
              Open Contracts &amp; Agreements
            </button>
          )}
        </Card>
      )}

      {startingSoon.length > 0 && (
        <Card title="Starting soon">
          <div style={{ display: 'grid', gap: 8 }}>
            {startingSoon.slice(0, 5).map((row: any) => (
              <div key={row.id} style={listRow}>
                <div>
                  <div style={rowTitle}>{nameOf(row)}</div>
                  <div style={rowSub}>{roleOf(row)}</div>
                </div>
                <span style={rowSub}>{when(startOf(row))}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card
        title={`Currently working (${active.length})`}
        action={active.length > 5 ? { label: 'See all', onClick: onSeePeople } : undefined}
      >
        {active.length === 0 ? (
          <div style={placeholder}>Nobody is active yet.</div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {recent.map((row: any) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onOpenPerson(String(row.talent_id || row.talent?.id || row.id))}
                style={{ ...listRow, cursor: 'pointer', textAlign: 'left', width: '100%' }}
              >
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <Avatar name={nameOf(row)} url={row.talent?.avatar_url} />
                  <div>
                    <div style={rowTitle}>{nameOf(row)}</div>
                    <div style={rowSub}>
                      {roleOf(row)} · {SERVICE_LABELS[serviceOf(row)] || 'Engagement'}
                    </div>
                  </div>
                </div>
                <StatusChip status="active" />
              </button>
            ))}
          </div>
        )}
      </Card>

      {teams.length > 0 && (
        <Card title={`Teams (${teams.length})`}>
          <div style={{ display: 'grid', gap: 8 }}>
            {teams.map((team: any) => (
              <div key={team.id} style={listRow}>
                <div>
                  <div style={rowTitle}>{team.name}</div>
                  <div style={rowSub}>
                    {team.rows.length} {team.rows.length === 1 ? 'person' : 'people'}
                    {team.coverage ? ` · ${team.coverage}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {projects.length > 0 && (
        <Card title={`Projects (${projects.length})`}>
          <div style={{ display: 'grid', gap: 8 }}>
            {projects.map((project: any) => (
              <div key={project.id} style={listRow}>
                <div>
                  <div style={rowTitle}>{project.name}</div>
                  <div style={rowSub}>
                    {project.rows.length} assigned
                    {project.deadline ? ` · due ${when(project.deadline)}` : ''}
                  </div>
                </div>
                {project.status && <StatusChip status={String(project.status).toLowerCase()} />}
              </div>
            ))}
          </div>
        </Card>
      )}

      {history.length > 0 && (
        <Card title={`Recently completed (${history.length})`}>
          <div style={{ display: 'grid', gap: 8 }}>
            {history.slice(0, 4).map((row: any) => (
              <div key={row.id} style={listRow}>
                <div>
                  <div style={rowTitle}>{nameOf(row)}</div>
                  <div style={rowSub}>{roleOf(row)}</div>
                </div>
                <StatusChip status={statusOf(row)} />
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

// ─── People ──────────────────────────────────────────────────────────────────

function PeopleTab({
  people, total, search, setSearch, serviceFilter, setServiceFilter,
  statusFilter, setStatusFilter, onOpenPerson
}: any) {
  return (
    <div>
      <div style={controlRow}>
        <input
          type="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder="Search by name or role"
          style={{ ...input, minWidth: 240, flex: '1 1 240px' }}
        />
        <select value={serviceFilter} onChange={e => setServiceFilter(e.target.value)} style={{ ...input, width: 'auto' }}>
          <option value="all">All services</option>
          <option value="placement">Direct hires</option>
          <option value="outsourcing">Outsourced</option>
          <option value="managed_workforce">Managed workforce</option>
          <option value="project">Project</option>
        </select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ ...input, width: 'auto' }}>
          <option value="all">Any status</option>
          <option value="active">Active</option>
          <option value="pending">Awaiting activation</option>
          <option value="past">Past</option>
        </select>
      </div>

      {people.length === 0 ? (
        <div style={emptyBox}>
          {total === 0 ? 'Nobody here yet.' : 'Nobody matches that.'}
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={table}>
            <thead>
              <tr style={headRow}>
                <th style={th}>Person</th>
                <th style={th}>Role</th>
                <th style={th}>Service</th>
                <th style={th}>Team</th>
                <th style={th}>Started</th>
                <th style={th}>Status</th>
                <th style={{ ...th, textAlign: 'right' }}></th>
              </tr>
            </thead>
            <tbody>
              {people.map((person: any) => (
                <tr key={person.id} style={bodyRow}>
                  <td style={td}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <Avatar name={nameOf(person.current)} url={person.talent?.avatar_url} />
                      <div>
                        <div style={{ fontWeight: 700 }}>{nameOf(person.current)}</div>
                        {person.engagements.length > 1 && (
                          <div style={rowSub}>{person.engagements.length} engagements</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td style={td}>{roleOf(person.current)}</td>
                  <td style={td}>
                    {SERVICE_LABELS[serviceOf(person.current)] || serviceOf(person.current) || '—'}
                  </td>
                  <td style={td}>{person.current?.engagement_groups?.name || '—'}</td>
                  <td style={td}>{when(startOf(person.current))}</td>
                  <td style={td}><StatusChip status={statusOf(person.current)} /></td>
                  <td style={{ ...td, textAlign: 'right' }}>
                    <button
                      type="button"
                      onClick={() => onOpenPerson(person.id)}
                      style={linkButton}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Teams ───────────────────────────────────────────────────────────────────

function TeamsTab({ teams, onOpenPerson }: any) {
  if (teams.length === 0) {
    return (
      <div style={emptyBox}>
        <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: 6 }}>No teams yet.</div>
        <div style={{ fontSize: 13, lineHeight: 1.7, maxWidth: 500, margin: '0 auto' }}>
          Teams appear here for managed workforce and outsourcing engagements. A direct hire is a
          person rather than a team, so they are not grouped into one.
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {teams.map((team: any) => {
        const live = team.rows.filter(isActive);
        return (
          <Card
            key={team.id}
            title={team.name}
            hint={[
              team.coverage ? String(team.coverage).replace(/_/g, ' ') : null,
              team.lead?.name ? `Kongila lead: ${team.lead.name}` : null
            ].filter(Boolean).join(' · ') || undefined}
          >
            <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginBottom: 14 }}>
              <Metric value={live.length} label="Working" compact />
              <Metric value={team.rows.length} label="Seats filled" compact />
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {team.rows.map((row: any) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => onOpenPerson(String(row.talent_id || row.talent?.id || row.id))}
                  style={{ ...listRow, cursor: 'pointer', textAlign: 'left', width: '100%' }}
                >
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <Avatar name={nameOf(row)} url={row.talent?.avatar_url} />
                    <div>
                      <div style={rowTitle}>{nameOf(row)}</div>
                      <div style={rowSub}>{roleOf(row)}</div>
                    </div>
                  </div>
                  <StatusChip status={statusOf(row)} />
                </button>
              ))}
            </div>
            <p style={{ ...rowSub, marginTop: 12, marginBottom: 0 }}>
              Seats and commercial terms come from your agreement. To change them, speak to your
              account manager.
            </p>
          </Card>
        );
      })}
    </div>
  );
}

// ─── Projects ────────────────────────────────────────────────────────────────

function ProjectsTab({ projects }: any) {
  if (projects.length === 0) {
    return (
      <div style={emptyBox}>
        <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: 6 }}>No projects yet.</div>
        <div style={{ fontSize: 13, lineHeight: 1.7, maxWidth: 500, margin: '0 auto' }}>
          Project execution engagements appear here with their delivery team and milestones.
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {projects.map((project: any) => (
        <Card
          key={project.id}
          title={project.name}
          hint={project.deadline ? `Due ${when(project.deadline)}` : undefined}
        >
          {project.description && (
            <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.7, marginTop: 0 }}>
              {project.description}
            </p>
          )}

          <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '14px 0 8px' }}>
            Delivery team
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {project.rows.map((row: any) => (
              <div key={row.id} style={listRow}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <Avatar name={nameOf(row)} url={row.talent?.avatar_url} />
                  <div>
                    <div style={rowTitle}>{nameOf(row)}</div>
                    <div style={rowSub}>{roleOf(row)}</div>
                  </div>
                </div>
                <StatusChip status={statusOf(row)} />
              </div>
            ))}
          </div>

          {project.milestones.length > 0 && (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '18px 0 8px' }}>
                Milestones
              </div>
              <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                {[...project.milestones]
                  .sort((a: any, b: any) => (a.sequence || 0) - (b.sequence || 0))
                  .map((milestone: any, index: number) => (
                    <li key={index} style={{ fontSize: 13, color: '#334155' }}>
                      <strong>{milestone.title}</strong>
                      {milestone.dueDate ? ` · due ${when(milestone.dueDate)}` : ''}
                      {milestone.description && (
                        <div style={rowSub}>{milestone.description}</div>
                      )}
                    </li>
                  ))}
              </ol>
            </>
          )}
        </Card>
      ))}
    </div>
  );
}

// ─── Engagements ─────────────────────────────────────────────────────────────

function EngagementsTab({ rows, onOpenContracts }: any) {
  return (
    <div>
      <p style={{ ...sub, marginTop: 0, marginBottom: 14 }}>
        Every engagement across all four Kongila services, whatever stage it has reached. An
        engagement becomes active only once both contracts are signed, approved, and Kongila has
        activated it.
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table style={table}>
          <thead>
            <tr style={headRow}>
              <th style={th}>Reference</th>
              <th style={th}>Service</th>
              <th style={th}>Talent / team</th>
              <th style={th}>Role or project</th>
              <th style={th}>Started</th>
              <th style={th}>Status</th>
              <th style={th}>Account manager</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row: any) => (
              <tr key={row.id} style={bodyRow}>
                <td style={td}>
                  <div style={{ fontWeight: 700 }}>{String(row.id).replace(/^contract:/, '')}</div>
                  {row.contract_id && <div style={rowSub}>Contract {row.contract_id}</div>}
                </td>
                <td style={td}>{SERVICE_LABELS[serviceOf(row)] || serviceOf(row) || '—'}</td>
                <td style={td}>{row.engagement_groups?.name || nameOf(row)}</td>
                <td style={td}>{row.projects?.name || roleOf(row)}</td>
                <td style={td}>{when(startOf(row))}</td>
                <td style={td}><StatusChip status={statusOf(row)} /></td>
                <td style={td}>{row.accountManager?.name || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onOpenContracts && (
        <button type="button" onClick={onOpenContracts} style={{ ...inlineButton, marginTop: 14 }}>
          See the agreements behind these
        </button>
      )}
    </div>
  );
}

// ─── History ─────────────────────────────────────────────────────────────────

function HistoryTab({ rows, onOpenPerson }: any) {
  if (rows.length === 0) {
    return <div style={emptyBox}>No completed engagements yet.</div>;
  }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map((row: any) => (
        <button
          key={row.id}
          type="button"
          onClick={() => onOpenPerson(String(row.talent_id || row.talent?.id || row.id))}
          style={{ ...listRow, cursor: 'pointer', textAlign: 'left', width: '100%' }}
        >
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Avatar name={nameOf(row)} url={row.talent?.avatar_url} />
            <div>
              <div style={rowTitle}>{nameOf(row)}</div>
              <div style={rowSub}>
                {roleOf(row)} · {SERVICE_LABELS[serviceOf(row)] || 'Engagement'}
                {startOf(row) ? ` · from ${when(startOf(row))}` : ''}
                {row.end_date ? ` to ${when(row.end_date)}` : ''}
              </div>
            </div>
          </div>
          <StatusChip status={statusOf(row)} />
        </button>
      ))}
    </div>
  );
}

// ─── One person ──────────────────────────────────────────────────────────────

function PersonWorkspace({ person, onBack, onOpenContracts }: any) {
  const [section, setSection] = useState<'overview' | 'engagement' | 'history'>('overview');
  const current = person.current;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <button type="button" onClick={onBack} style={backLink}>← Back to My Team</button>

      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <Avatar name={nameOf(current)} url={person.talent?.avatar_url} size={56} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <h2 style={{ ...title, marginBottom: 4 }}>{nameOf(current)}</h2>
          <div style={sub}>
            {roleOf(current)} · {SERVICE_LABELS[serviceOf(current)] || 'Engagement'}
            {person.talent?.country ? ` · ${person.talent.country}` : ''}
          </div>
        </div>
        <StatusChip status={statusOf(current)} />
      </div>

      <div style={tabRow}>
        {([
          ['overview', 'Overview'],
          ['engagement', 'Engagement details'],
          ['history', `History (${person.engagements.length})`]
        ] as [typeof section, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            style={{
              ...tabButton,
              color: section === key ? '#2563EB' : '#64748B',
              borderBottomColor: section === key ? '#2563EB' : 'transparent'
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'overview' && (
        <div style={factGrid}>
          <Fact label="Role" value={roleOf(current)} />
          <Fact label="Service" value={SERVICE_LABELS[serviceOf(current)] || serviceOf(current)} />
          <Fact label="Status" value={statusOf(current).replace(/_/g, ' ')} />
          <Fact label="Started" value={when(startOf(current))} />
          <Fact label="Team" value={current?.engagement_groups?.name} />
          <Fact label="Project" value={current?.projects?.name} />
          <Fact label="Kongila supervisor" value={current?.supervisor?.name} />
          <Fact label="Account manager" value={current?.accountManager?.name} />
        </div>
      )}

      {section === 'engagement' && (
        <Card title="Engagement details">
          <div style={factGrid}>
            <Fact label="Engagement reference" value={String(current?.id || '').replace(/^contract:/, '')} />
            <Fact label="Contract reference" value={current?.contract_id} />
            <Fact label="Rate" value={
              current?.contracts?.rate_amount == null
                ? null
                : `${current.contracts.currency || ''} ${Number(current.contracts.rate_amount).toLocaleString()}`.trim()
            } />
            <Fact label="Rate basis" value={current?.contracts?.rate_type} />
            <Fact label="Start date" value={when(startOf(current))} />
            <Fact label="End date" value={current?.end_date ? when(current.end_date) : 'Open ended'} />
          </div>
          {/* The contract itself lives on the Contracts screen. Duplicating
              the document here would mean two places to look and two places
              to keep the permissions right. */}
          {onOpenContracts && (
            <button type="button" onClick={onOpenContracts} style={{ ...inlineButton, marginTop: 16 }}>
              Open the agreement
            </button>
          )}
        </Card>
      )}

      {section === 'history' && (
        <div style={{ display: 'grid', gap: 8 }}>
          {person.engagements.map((row: any) => (
            <div key={row.id} style={listRow}>
              <div>
                <div style={rowTitle}>{roleOf(row)}</div>
                <div style={rowSub}>
                  {SERVICE_LABELS[serviceOf(row)] || 'Engagement'}
                  {startOf(row) ? ` · from ${when(startOf(row))}` : ''}
                  {row.end_date ? ` to ${when(row.end_date)}` : ''}
                </div>
              </div>
              <StatusChip status={statusOf(row)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Small pieces ────────────────────────────────────────────────────────────

function Metric({ value, label, tone, compact }: any) {
  return (
    <div style={{
      padding: compact ? 0 : '12px 14px',
      borderRadius: compact ? 0 : 10,
      border: compact ? 'none' : '1px solid #E2E8F0',
      background: compact ? 'transparent' : tone === 'warn' ? '#FFFBEB' : '#FFF'
    }}>
      <div style={{
        fontSize: compact ? 18 : 22, fontWeight: 800, lineHeight: 1.1,
        color: tone === 'warn' ? '#92400E' : '#0F172A'
      }}>
        {value}
      </div>
      <div style={{
        fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
        letterSpacing: '0.04em', color: '#64748B', marginTop: 3
      }}>
        {label}
      </div>
    </div>
  );
}

function StatusChip({ status, label }: { status: string; label?: string }) {
  const tone = STATUS_TONES[status] || STATUS_TONES.pending;
  return (
    <span style={{
      fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
      background: tone.bg, color: tone.fg, border: `1px solid ${tone.border}`,
      whiteSpace: 'nowrap', textTransform: 'capitalize'
    }}>
      {label || String(status || 'unknown').replace(/_/g, ' ')}
    </span>
  );
}

function Avatar({ name, url, size = 36 }: { name: string; url?: string | null; size?: number }) {
  if (url) {
    return (
      <img
        src={url}
        alt=""
        style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
      />
    );
  }
  return (
    <span style={{
      width: size, height: size, borderRadius: '50%', background: '#E2E8F0',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.36, fontWeight: 800, color: '#475569', flexShrink: 0
    }}>
      {initials(name)}
    </span>
  );
}

function Card({ title, hint, action, children }: any) {
  return (
    <div style={{ background: '#FFF', border: '1px solid #E2E8F0', borderRadius: 12, padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: hint ? 4 : 14 }}>
        <h3 style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', margin: 0 }}>{title}</h3>
        {action && (
          <button type="button" onClick={action.onClick} style={linkButton}>{action.label}</button>
        )}
      </div>
      {hint && <p style={{ ...rowSub, marginTop: 0, marginBottom: 14 }}>{hint}</p>}
      {children}
    </div>
  );
}

function Fact({ label, value }: { label: string; value?: any }) {
  return (
    <div>
      <div style={{
        fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
        letterSpacing: '0.05em', color: '#64748B', marginBottom: 3
      }}>
        {label}
      </div>
      <div style={{ fontSize: 14, fontWeight: 600, color: '#0F172A', textTransform: 'capitalize' }}>
        {value == null || value === '' ? '—' : String(value)}
      </div>
    </div>
  );
}

function Banner({ tone, children }: any) {
  const palette: Record<string, [string, string, string]> = {
    bad: ['#FEF2F2', '#FECACA', '#991B1B'],
    warn: ['#FFFBEB', '#FDE68A', '#92400E']
  };
  const [background, border, color] = palette[tone] || palette.warn;
  return (
    <div style={{
      padding: 14, borderRadius: 8, background, border: `1px solid ${border}`,
      color, fontSize: 13, lineHeight: 1.6
    }}>
      {children}
    </div>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const title: React.CSSProperties = { fontSize: 22, fontWeight: 700, color: '#0F172A', margin: '0 0 6px 0' };
const sub: React.CSSProperties = { fontSize: 14, color: '#64748B', margin: 0, lineHeight: 1.6 };
const rowTitle: React.CSSProperties = { fontSize: 14, fontWeight: 700, color: '#0F172A' };
const rowSub: React.CSSProperties = { fontSize: 12.5, color: '#64748B', lineHeight: 1.5 };

const metricRow: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10
};

const tabRow: React.CSSProperties = {
  display: 'flex', gap: 4, borderBottom: '1px solid #E2E8F0', overflowX: 'auto'
};
const tabButton: React.CSSProperties = {
  padding: '10px 14px', border: 'none', background: 'none', cursor: 'pointer',
  fontSize: 14, fontWeight: 600, borderBottom: '2px solid transparent',
  marginBottom: -1, whiteSpace: 'nowrap'
};

const controlRow: React.CSSProperties = {
  display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14
};

const input: React.CSSProperties = {
  padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1',
  fontSize: 14, color: '#0F172A', background: '#FFF', boxSizing: 'border-box'
};

const listRow: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  gap: 14, padding: '12px 14px', border: '1px solid #E2E8F0',
  borderRadius: 8, background: '#FFF', flexWrap: 'wrap'
};

const table: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', fontSize: 13.5, minWidth: 760
};
const headRow: React.CSSProperties = {
  textAlign: 'left', color: '#64748B', fontSize: 11,
  textTransform: 'uppercase', letterSpacing: '0.05em'
};
const th: React.CSSProperties = { padding: '8px 10px', whiteSpace: 'nowrap' };
const bodyRow: React.CSSProperties = { borderTop: '1px solid #E2E8F0' };
const td: React.CSSProperties = { padding: '12px 10px', verticalAlign: 'middle' };

const factGrid: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 16
};

const emptyBox: React.CSSProperties = {
  padding: 40, textAlign: 'center', color: '#64748B',
  border: '1px dashed #CBD5E1', borderRadius: 12, background: '#FFF'
};

const placeholder: React.CSSProperties = {
  padding: 20, textAlign: 'center', color: '#64748B', fontSize: 13.5
};

const backLink: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, alignSelf: 'flex-start',
  color: '#2563EB', fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const linkButton: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, color: '#2563EB',
  fontSize: 13, fontWeight: 700, cursor: 'pointer'
};

const inlineButton: React.CSSProperties = {
  background: 'none', border: '1px solid #CBD5E1', padding: '8px 14px',
  borderRadius: 8, color: '#0F172A', fontSize: 13, fontWeight: 600, cursor: 'pointer'
};

const primaryButton: React.CSSProperties = {
  background: '#2563EB', color: '#FFF', border: 'none', padding: '11px 20px',
  borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer'
};

const secondaryButton: React.CSSProperties = {
  background: '#FFF', color: '#0F172A', border: '1px solid #CBD5E1',
  padding: '11px 20px', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer'
};
