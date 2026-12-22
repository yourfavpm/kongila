import React, { useState, useMemo } from "react";
import { apiFetch } from "../lib/apiFetch";
import { requestTitle } from "@kongila/shared-types";
import { isOpenInterview, isConfirmedInterview, normalizeInterviewStage } from "@kongila/workflows";
import TalentProfileDrawer from "./TalentProfileDrawer";
import { interviewTrail } from "../lib/interviewTrail";

/**
 * A match is rejected when its status is "rejected". Rows written before the
 * status vocabulary was fixed may still read "rejected_by_client", so both
 * are recognised here. Only "rejected" is ever written.
 */
function isRejectedMatch(status: unknown): boolean {
  const s = String(status || "").toLowerCase();
  return s === "rejected" || s === "rejected_by_client";
}

interface MatchedTalentPanelProps {
  currentUser: any;
  requests: any[];
  matches: any[];
  interviews: any[];
  talents: any[];
  setMatches?: (matches: any[]) => void;
  onRequestUpdated?: (request: any) => void;
  onScheduleMeeting?: (talent: any, request: any, match: any) => void;
  onExtendOffer?: (talent: any, request: any, match: any) => void;
  /** Opens the interview already running with this candidate. */
  onViewInterview?: (interview: any) => void;
}

export default function MatchedTalentPanel({
  currentUser,
  requests,
  matches,
  interviews,
  talents,
  setMatches,
  onRequestUpdated,
  onScheduleMeeting,
  onExtendOffer,
  onViewInterview,
}: MatchedTalentPanelProps) {
  const [sortOption, setSortOption] = useState<"matchScore" | "vettingScore" | "recent">("matchScore");
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [candidateFilter, setCandidateFilter] = useState<'all' | 'shortlisted' | 'interview' | 'hired'>('all');
  // The candidate whose profile is open in the drawer, with the role and the
  // match they are being read against. "View Full Profile" used to be an
  // anchor whose click handler was alert("Full Profile Modal integration
  // point") — the one link on the card that opens the thing the client is
  // deciding on did nothing at all.
  const [profileTarget, setProfileTarget] = useState<{
    talent: any; request: any; match: any;
  } | null>(null);
  const [rejectionModalOpen, setRejectionModalOpen] = useState(false);
  const [rejectionCandidate, setRejectionCandidate] = useState<any>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionError, setRejectionError] = useState("");
  const [isSubmittingRejection, setIsSubmittingRejection] = useState(false);

  const eligibleRequests = requests.filter((request) =>
    !['closed', 'closed/cancelled', 'cancelled'].includes(
      String(request.status || '').toLowerCase().replace(/[_-]+/g, ' ')
    )
  );

  const getTalentGrade = (talent: any) => {
    return talent.grade || null;
  };

  const getVettingScore = (talent: any) => {
    return talent.vettingScore ?? talent.vettingScores?.composite ?? null;
  };

  // Pre-process and filter matches
  const processedGroups = useMemo(() => {
    return eligibleRequests.map(req => {
      const requestMatches = matches.filter(m =>
        String(m.requestId) === String(req.id) &&
        // Must not be rejected
        !isRejectedMatch(m.status)
      ).map(m => {
        const talent = talents.find(t => t.id === m.talentId) || { name: "Unknown", id: m.talentId, primarySkills: [], title: "Unknown Role" };
        return { match: m, talent };
      });

      // Sort matches
      const sortedMatches = [...requestMatches].sort((a, b) => {
        if (sortOption === "matchScore") return (b.match.score || 0) - (a.match.score || 0);
        if (sortOption === "vettingScore") return getVettingScore(b.talent) - getVettingScore(a.talent);
        if (sortOption === "recent") return new Date(b.match.createdAt || 0).getTime() - new Date(a.match.createdAt || 0).getTime();
        return 0;
      });

      const finalList = [
        ...sortedMatches.filter(x => String(x.match.status).toLowerCase() === 'shortlisted'),
        ...sortedMatches.filter(x => String(x.match.status).toLowerCase() !== 'shortlisted')
      ];

      return { request: req, candidates: finalList };
    }).filter(group => group.candidates.length > 0);
  }, [eligibleRequests, matches, talents, sortOption]);

  const selectedGroup = processedGroups.find((group) => String(group.request.id) === String(selectedRoleId)) || processedGroups[0];
  const shortlistedCount = processedGroups.reduce((total, group) => total + group.candidates.filter(({ match }) => String(match.status).toLowerCase() === 'shortlisted').length, 0);
  const interviewCount = processedGroups.reduce((total, group) => total + group.candidates.filter(({ match, talent }) => interviews.some((item) => String(item.requestId) === String(group.request.id) && (String(item.matchId || '') === String(match.id) || String(item.talentId) === String(talent.id)))).length, 0);
  const hasHire = (request: any, match: any, talent: any) => String(match.status).toLowerCase() === 'accepted' || (request.offers || []).some((offer: any) => String(offer.talentId ?? offer.talent_id) === String(talent.id) && String(offer.matchId ?? offer.match_id) === String(match.id) && ['accepted', 'contract_active'].includes(String(offer.status || '').toLowerCase()));
  const hiredCount = processedGroups.reduce((total, group) => total + group.candidates.filter(({ match, talent }) => hasHire(group.request, match, talent)).length, 0);
  const visibleCandidates = selectedGroup?.candidates.filter(({ match, talent }) => {
    if (candidateFilter === 'shortlisted') return String(match.status).toLowerCase() === 'shortlisted';
    const related = interviews.filter((item) => String(item.requestId) === String(selectedGroup.request.id) && (String(item.matchId || '') === String(match.id) || String(item.talentId) === String(talent.id)));
    if (candidateFilter === 'interview') return related.length > 0;
    if (candidateFilter === 'hired') return hasHire(selectedGroup.request, match, talent);
    return true;
  }) || [];

  const toggleShortlist = async (match: any) => {
    if (String(match.status).toLowerCase() === 'shortlisted') return;
    try {
      const response = await apiFetch('/api/matches', {
        method: 'PATCH',
        body: JSON.stringify({ matchId: match.id, status: 'shortlisted' })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'The candidate could not be shortlisted.');
      if (setMatches) {
        setMatches(matches.map((item) => item.id === match.id ? { ...item, ...body.match } : item));
      }
    } catch (error: any) {
      console.error('[MatchedTalentPanel] shortlist not saved:', error);
      alert(error?.message || 'The candidate could not be shortlisted.');
    }
  };

  const handleRequestInterview = (talent: any, req: any, match: any) => {
    onScheduleMeeting?.(talent, req, match);
  };

  const openRejection = (match: any, talent: any, request: any) => {
    setRejectionCandidate({ match, talent, request });
    setRejectionReason("");
    setRejectionError("");
    setRejectionModalOpen(true);
  };

  const confirmRejection = async () => {
    if (!rejectionCandidate || !rejectionReason || isSubmittingRejection) return;
    const { match, request } = rejectionCandidate;
    setRejectionError("");
    setIsSubmittingRejection(true);

    try {
      // Through the server. matches_status_check allows only
      // proposed/shortlisted/rejected/accepted; "rejected_by_client" was
      // rejected by the database and the error was logged and swallowed, so
      // no rejection was ever recorded while the screen said otherwise.
      const response = await apiFetch('/api/matches', {
        method: 'PATCH',
        body: JSON.stringify({
          matchId: match.id,
          status: 'rejected',
          rejectionReason
        })
      });

      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'The rejection was not saved.');

      // Optimistic UI update
      if (setMatches) {
        const updated = matches.map(m => m.id === match.id ? { ...m, ...body.match } : m);
        setMatches(updated);
      }
      const currentRequest = requests.find((item) => String(item.id) === String(request.id));
      if (currentRequest && body.match?.requestStatus && onRequestUpdated) {
        onRequestUpdated({ ...currentRequest, status: body.match.requestStatus });
      }

      // Operations is told by the route when the request runs out of
      // candidates. The insert here addressed user_id "admin_team",
      // which is not a row in users, so the foreign key refused it
      // every time and nobody was ever told.

      setRejectionModalOpen(false);
      setRejectionCandidate(null);
      setRejectionReason("");
    } catch(err: any) {
      console.error('[MatchedTalentPanel] candidate rejection failed:', err);
      setRejectionError(err?.message || "Failed to reject candidate.");
    } finally {
      setIsSubmittingRejection(false);
    }
  };

  return (
    <div className="matched-talent-page" style={{ maxWidth: "1280px", margin: "0 auto", padding: "clamp(18px, 3vw, 36px)", display: "flex", flexDirection: "column", gap: "24px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <h1 style={{ fontSize: "28px", fontWeight: 800, color: "#0F172A", margin: "0 0 8px 0" }}>Matched Talent</h1>
          <p style={{ color: "#64748B", margin: 0, fontSize: "15px" }}>Review, shortlist, and interview top-tier candidates handpicked for your roles.</p>
        </div>
        
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <span style={{ fontSize: "14px", fontWeight: 600, color: "#475569" }}>Sort by:</span>
          <select 
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value as any)}
            style={{ padding: "8px 12px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "14px", fontWeight: 500, outline: "none", cursor: "pointer" }}
          >
            <option value="matchScore">Match % (Highest First)</option>
            <option value="vettingScore">Vetting Score</option>
            <option value="recent">Most Recently Submitted</option>
          </select>
        </div>
      </div>

      <section className="mt-overview" aria-label="Matching overview">
        {[{ label: 'Open roles with matches', value: processedGroups.length, tone: 'blue' }, { label: 'Matched candidates', value: processedGroups.reduce((sum, group) => sum + group.candidates.length, 0), tone: 'sky' }, { label: 'Shortlisted', value: shortlistedCount, tone: 'teal' }, { label: 'Interview activity', value: interviewCount, tone: 'lavender' }, { label: 'Hired', value: hiredCount, tone: 'green' }].map((metric) => <div className={`mt-metric mt-metric--${metric.tone}`} key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong></div>)}
      </section>

      {processedGroups.length > 0 && <section className="mt-role-section" aria-label="Roles with matched candidates">
        <div className="mt-section-heading"><div><span className="mt-eyebrow">YOUR OPEN ROLES</span><h2>Choose a role to explore</h2></div><span>{processedGroups.length} {processedGroups.length === 1 ? 'role' : 'roles'} with matches</span></div>
        <div className="mt-role-list" role="tablist" aria-label="Matched roles">
          {processedGroups.map((group) => <button key={group.request.id} type="button" role="tab" aria-selected={String(selectedGroup?.request.id) === String(group.request.id)} className={`mt-role-tab${String(selectedGroup?.request.id) === String(group.request.id) ? ' is-active' : ''}`} onClick={() => { setSelectedRoleId(String(group.request.id)); setCandidateFilter('all'); }}><span>{requestTitle(group.request)}</span><strong>{group.candidates.length}</strong></button>)}
        </div>
      </section>}

      {processedGroups.length === 0 ? (
        <div style={{ textAlign: "center", padding: "80px 20px", background: "#F8FAFC", borderRadius: "16px", border: "1px dashed #CBD5E1" }}>
          <div style={{ fontSize: "48px", marginBottom: "16px", opacity: 0.5 }}>👥</div>
          <h3 style={{ fontSize: "18px", fontWeight: 700, color: "#0F172A", margin: "0 0 8px 0" }}>{eligibleRequests.length ? 'Your roles are being matched' : 'No open roles yet'}</h3>
          <p style={{ color: "#64748B", margin: 0 }}>{eligibleRequests.length ? "We're reviewing candidates for your open roles. New matches will appear here when they're ready." : 'Create a role request to start finding candidates for your team.'}</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "40px" }}>
          {selectedGroup && (() => { const group = selectedGroup; return (
            <div key={group.request.id}>
              <div className="mt-role-overview" style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "20px", paddingBottom: "12px", borderBottom: "1px solid var(--border-glass)" }}>
                <h2 style={{ fontSize: "20px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
                  {requestTitle(group.request)}
                </h2>
                <span style={{ padding: "4px 10px", background: "#EEF2FF", color: "#4F46E5", borderRadius: "20px", fontSize: "12px", fontWeight: 700 }}>
                  {group.candidates.length} Candidates
                </span>
              </div>

              <div className="mt-filter-row"><span>{visibleCandidates.length} of {group.candidates.length} candidates</span><select aria-label="Filter candidates" value={candidateFilter} onChange={(event) => setCandidateFilter(event.target.value as any)}><option value="all">All candidates</option><option value="shortlisted">Shortlisted</option><option value="interview">Interview activity</option><option value="hired">Hired</option></select><button type="button" className="mt-reset" onClick={() => setCandidateFilter('all')} disabled={candidateFilter === 'all'}>Reset filters</button></div>
              {visibleCandidates.length ? <div className="mt-candidate-grid">
                {visibleCandidates.map(({ match, talent }) => {
                  const isShortlisted = String(match.status).toLowerCase() === 'shortlisted';
                  const offer = (group.request.offers || []).find((candidateOffer: any) =>
                    String(candidateOffer.talentId ?? candidateOffer.talent_id) === String(talent.id)
                    && String(candidateOffer.matchId ?? candidateOffer.match_id) === String(match.id)
                  );
                  const offerStatus = String(offer?.status || '').toLowerCase();
                  const offerInProgress = ['draft', 'submitted', 'revision_requested', 'admin_approved', 'sent_to_talent'].includes(offerStatus);
                  const hasAcceptedOffer = ['accepted', 'contract_active'].includes(offerStatus);
                  const breakdown = match.breakdown || {} as any;
                  const fitAreas = [
                    ['Skills', breakdown.skillFit],
                    ['Behaviour', breakdown.behaviourFit],
                    ['Personality', breakdown.personalityFit]
                  ].filter(([, value]) => Number(value) > 0);
                  const candidateSkills = talent.primarySkills || [];
                  const matchScore = match.score === null || match.score === undefined ? null : Number(match.score);
                  const candidateInterviews = interviews.filter((interview) =>
                    String(interview.requestId) === String(group.request.id)
                    && (String(interview.matchId || '') === String(match.id)
                      || String(interview.talentId) === String(talent.id))
                  );
                  const hasCompletedInterview = candidateInterviews.some((interview) =>
                    normalizeInterviewStage(interview.status) === 'completed'
                  );
                  const isTerminalMatch = ['rejected', 'accepted'].includes(String(match.status).toLowerCase());

                  // An interview already running with this candidate on this
                  // role. The button used to stay live through all of it, so
                  // a client who had asked on Monday and heard nothing by
                  // Wednesday asked again — and again — and operations ended
                  // up with three requests for one conversation. One is open
                  // at a time; the button becomes the way to go and look at
                  // it.
                  const liveInterview = candidateInterviews
                    .filter((interview) =>
                      isOpenInterview(interview.status)
                      || (isConfirmedInterview(interview.status)
                        && normalizeInterviewStage(interview.status) !== 'completed')
                    )
                    .sort((a: any, b: any) =>
                      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
                    )[0] || null;
                  const liveTrail = liveInterview ? interviewTrail(liveInterview.status, 'client') : null;
                  
                  return (
                    <div 
                      key={match.id}
                      className="mt-candidate-card"
                      style={{
                        background: "#FFF",
                        borderRadius: "16px",
                        border: isShortlisted ? "1px solid #8CB7A5" : "1px solid #E2E8F0",
                        boxShadow: isShortlisted ? "0 4px 12px rgba(37, 99, 235, 0.1)" : "0 2px 4px rgba(0,0,0,0.02)",
                        overflow: "hidden",
                        position: "relative",
                        transition: "all 0.2s"
                      }}
                    >
                      {/* Shortlist Star */}
                      <button
                        type="button"
                        className={`mt-shortlist-toggle${isShortlisted ? ' is-shortlisted' : ''}`}
                        onClick={() => toggleShortlist(match)}
                        disabled={isShortlisted || isTerminalMatch}
                        title={isShortlisted ? "Shortlisted" : "Shortlist candidate"}
                        aria-label={isShortlisted ? 'Candidate shortlisted' : 'Shortlist candidate'}
                        style={{
                          position: "absolute",
                          top: "16px",
                          right: "16px",
                          background: "#FFF",
                          border: "none",
                          width: "36px",
                          height: "36px",
                          borderRadius: "10px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                          color: isShortlisted ? "#28745B" : "#7A8798",
                          fontSize: "18px",
                          zIndex: 2,
                          transition: "color 0.2s"
                        }}
                      >
                        ★
                      </button>

                      <div className="mt-card-content" style={{ padding: "20px" }}>
                        <div className="mt-candidate-identity" style={{ display: "flex", gap: "14px", marginBottom: "15px" }}>
                          {talent.profilePhotoUrl || talent.avatar ? <img
                            src={talent.profilePhotoUrl || talent.avatar}
                            alt={talent.name}
                            style={{ width: "68px", height: "68px", borderRadius: "17px", objectFit: "cover", flexShrink: 0 }}
                          /> : <div aria-label={`${talent.name} profile`} className="mt-avatar-fallback">{String(talent.name || '?').split(/\s+/).slice(0, 2).map((part: string) => part[0]).join('').toUpperCase()}</div>}
                          <div className="mt-candidate-copy">
                            <h3 style={{ margin: 0, fontSize: "17px", fontWeight: 760, color: "#17233A" }}>{talent.name}</h3>
                            <div className="mt-candidate-title">
                              {[talent.title || talent.primaryRoleCategory, talent.seniorityLevel].filter(Boolean).join(' · ')}
                            </div>
                            <div className="mt-candidate-location">
                              <span>{[talent.country, talent.timezone].filter(Boolean).join(' · ') || 'Location not provided'}</span>
                            </div>
                            {(isShortlisted || offerInProgress || hasAcceptedOffer) && <span className={`mt-candidate-status${hasAcceptedOffer ? ' is-hired' : isShortlisted ? ' is-shortlisted' : ' is-offer'}`}>{hasAcceptedOffer ? 'Hired' : isShortlisted ? 'Shortlisted' : 'Offer in progress'}</span>}
                          </div>
                        </div>

                        {matchScore !== null && <div className="mt-match-score"><div><strong>{matchScore}%</strong><span>Match</span></div><div className="mt-match-track" role="meter" aria-label="Candidate match score" aria-valuenow={matchScore} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(0, Math.min(100, matchScore))}%` }} /></div>{getVettingScore(talent) !== null && <span className="mt-vetting-score">Vetting {getVettingScore(talent)}</span>}{getTalentGrade(talent) && <span className="mt-vetting-score">Grade {getTalentGrade(talent)}</span>}</div>}

                        {fitAreas.length > 0 && <div className="mt-fit-areas">{fitAreas.map(([name, value]) => <span key={String(name)}>{name} {Number(value)}%</span>)}</div>}

                        {candidateSkills.length > 0 && <div className="mt-skills-list">
                          {candidateSkills.slice(0, 3).map((skill: string, idx: number) => (
                            <span key={`${skill}-${idx}`}>
                              {skill}
                            </span>
                          ))}
                          {candidateSkills.length > 3 && <span className="mt-more-skills">+{candidateSkills.length - 3} more</span>}
                        </div>}

                        {/* Actions */}
                        <div className="mt-card-actions">
                          {liveInterview && liveTrail ? <button type="button" className="mt-interview-state-button" onClick={() => onViewInterview?.(liveInterview)}><span>Interview · {liveTrail.label}</span><small>{liveTrail.waitingOn === 'Your move' ? 'Needs your answer →' : 'View status →'}</small></button> : <button type="button" className="mt-request-interview-button" onClick={() => handleRequestInterview(talent, group.request, match)} disabled={isTerminalMatch}>Request Interview</button>}
                          <button type="button" className="mt-profile-button" onClick={() => setProfileTarget({ talent, request: group.request, match })}>View Profile</button>
                          {hasCompletedInterview && onExtendOffer && !isTerminalMatch && !offer && <button type="button" className="mt-start-offer-button" onClick={() => onExtendOffer(talent, group.request, match)}>Start Offer</button>}
                          <button type="button" className="mt-not-fit-button" onClick={() => openRejection(match, talent, group.request)} disabled={isTerminalMatch}>Not a Fit</button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div> : <div className="mt-role-empty"><strong>No candidates match this filter</strong><span>Choose another filter to see candidates for this role.</span></div>}
            </div>
          ); })()}
        </div>
      )}

      {/* Rejection Modal */}
      {rejectionModalOpen && rejectionCandidate && (
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(15, 23, 42, 0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
          <div style={{ background: "#FFF", borderRadius: "20px", padding: "32px", width: "100%", maxWidth: "400px", boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)" }}>
            <h3 style={{ fontSize: "20px", fontWeight: 800, margin: "0 0 16px 0", color: "#0F172A" }}>Remove Candidate</h3>
            <p style={{ fontSize: "14px", color: "#475569", margin: "0 0 24px 0" }}>
              Please let us know why <strong>{rejectionCandidate.talent.name}</strong> isn't the right fit. This helps your Account Manager refine future matches.
            </p>
            
            <select 
              value={rejectionReason}
              onChange={e => {
                setRejectionReason(e.target.value);
                setRejectionError("");
              }}
              style={{ width: "100%", padding: "12px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "14px", outline: "none", marginBottom: "24px" }}
            >
              <option value="" disabled>Select a reason...</option>
              <option value="Time zone mismatch">Time zone mismatch</option>
              <option value="Skill level insufficient">Skill level insufficient</option>
              <option value="Missing specific tool/technology">Missing specific tool/technology</option>
              <option value="Budget mismatch">Budget mismatch</option>
              <option value="Other">Other</option>
            </select>

            {rejectionError && (
              <div role="alert" style={{ color: "#B91C1C", fontSize: "13px", marginBottom: "16px" }}>
                {rejectionError}
              </div>
            )}

            <div style={{ display: "flex", gap: "12px" }}>
              <button 
                onClick={() => {
                  setRejectionModalOpen(false);
                  setRejectionCandidate(null);
                  setRejectionReason("");
                  setRejectionError("");
                }}
                disabled={isSubmittingRejection}
                style={{ flex: 1, padding: "10px", border: "1px solid #CBD5E1", background: "transparent", borderRadius: "8px", fontWeight: 600, color: "#475569", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button 
                onClick={confirmRejection}
                disabled={!rejectionReason || isSubmittingRejection}
                style={{ flex: 1, padding: "10px", border: "none", background: rejectionReason && !isSubmittingRejection ? "#B91C1C" : "#F87171", borderRadius: "8px", fontWeight: 700, color: "#FFF", cursor: rejectionReason && !isSubmittingRejection ? "pointer" : "not-allowed" }}
              >
                {isSubmittingRejection ? "Saving..." : "Confirm Removal"}
              </button>
            </div>
          </div>
        </div>
      )}

      {profileTarget && (() => {
        // The drawer's button follows the same rule as the card's: one open
        // interview per candidate per role.
        const open = interviews.find((interview) =>
          String(interview.requestId) === String(profileTarget.request?.id)
          && String(interview.talentId) === String(profileTarget.talent?.id)
          && (isOpenInterview(interview.status)
            || (isConfirmedInterview(interview.status)
              && normalizeInterviewStage(interview.status) !== 'completed'))
        );
        const terminal = ['rejected', 'rejected_by_client', 'accepted'].includes(
          String(profileTarget.match?.status || '').toLowerCase()
        );
        return (
          <TalentProfileDrawer
            talent={profileTarget.talent}
            request={profileTarget.request}
            match={profileTarget.match}
            onClose={() => setProfileTarget(null)}
            onRequestInterview={() => {
              const target = profileTarget;
              setProfileTarget(null);
              if (open) {
                onViewInterview?.(open);
                return;
              }
              handleRequestInterview(target.talent, target.request, target.match);
            }}
            interviewDisabled={terminal}
            interviewDisabledReason="This candidate is no longer open on this role"
            interviewLabel={open ? `Interview ${interviewTrail(open.status, 'client').label.toLowerCase()} — view it` : undefined}
          />
        );
      })()}
    </div>
  );
}
