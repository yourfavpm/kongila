import { apiFetch } from '../lib/apiFetch';
import React, { useState, useEffect, useRef } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, LineChart, Line, AreaChart, Area, Cell, PieChart, Pie, Sector } from 'recharts';
import { supabase } from '../lib/supabaseClient';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { GlassCard, Badge, NeonButton, AgentBadge, Chip, KongilaLoader, confirmInApp, promptInApp } from '@kongila/ui';
import UnassignedTalentPrompt from '../components/UnassignedTalentPrompt';
import ContractsManager from '../components/ContractsManager';
import EngagementsManager from '../components/EngagementsManager';
import ContractPreparation from '../components/ContractPreparation';
import ComplianceManager from '../components/ComplianceManager';
import FinanceManager from '../components/FinanceManager';
import AdminLogin from '../components/AdminLogin';
import { formatCurrency, formatDate, getGradeColor, viewerTimeZone, wallClockToUtc, interviewInstant, formatInstantInZone } from '@kongila/utils';
import {
  coerceRequestStatus,
  normalizeInterviewStage,
  describeInterviewStage,
  isConfirmedInterview
} from '@kongila/workflows';
import { calculateCompositeVettingGrade, vettingScoreState, calculateMatchScore, reconcileMatchesForRequest, VETTING_STAGES, advanceTalentStage, validateStageDecision, buildDefaultVettingPipeline } from '@kongila/matching-engine';
import { computePlatformMetrics } from '@kongila/analytics';
import {
  TalentProfile, ServiceRequest, Match, AuditLog, AgentLog, Interview, RehireRequest,
  VettingStageRecord, VettingDecision, Assessment, AssessmentCategory, AssessmentQuestion, AssessmentAssignment,
  requestTitle, requestRoles, requestHeadcount, isMultiRoleRequest
} from '@kongila/shared-types';
import AssessmentWizard from '../components/AssessmentWizard';
import DeleteAccountButton from '../components/DeleteAccountButton';
import {
  resolveRole,
  isAdminRole,
  ADMIN_ROLES,
  ROLE_LABELS,
  ROLE_DESCRIPTIONS,
  PERMISSION_GROUPS
} from '@kongila/auth';

// The role model lives in @kongila/auth, with its own tests. This file used
// to keep its own list of seven accepted strings, the database CHECK allowed
// twelve, and none of it was enforced: every accepted role opened the same
// thirteen tabs.
const normalizeAdminRole = (role: any) => resolveRole(role) || '';

// The caller's own role, resolved server-side.
//
// This read public.users from the browser, twice: once by Auth id and
// once by email. getRequestUser already does the lookup properly, taking
// the id from the verified token, refusing a suspended account whose
// token has not expired yet, and normalising the role. /api/session
// returns that result, so the browser never touches the users table.
/**
 * Who the caller is, and what they may do.
 *
 * The permissions come from the server rather than from a table compiled
 * into this bundle. That is the whole point: a super admin changing what
 * Finance can see used to have no effect until the next deploy, because the
 * browser was answering the question from its own copy of the rules.
 */
async function getAdminSession(_user: any): Promise<{ role: string; permissions: string[] }> {
  try {
    const res = await apiFetch('/api/session');
    if (!res.ok) return { role: '', permissions: [] };
    const me = await res.json();
    return {
      role: normalizeAdminRole(me.role),
      permissions: Array.isArray(me.permissions) ? me.permissions : []
    };
  } catch {
    return { role: '', permissions: [] };
  }
}

// ─── TYPE DEFINITIONS ───────────────────────────────────────────────────────

type AdminTab =
  | 'overview'
  | 'talent-pipeline'
  | 'client-pipeline'
  | 'hiring-requests'
  | 'interviews'
  | 'vetting'
  | 'matching'
  | 'offers'
  | 'contracts'
  | 'engagements'
  | 'templates'
  | 'compliance'
  | 'assessments'
  | 'support'
  | 'audit'
  | 'notifications'
  | 'users'
  | 'messages'
  | 'settings'
  | 'finance'
  | 'payroll'
  | 'remotan-overview'
  | 'remotan-clients'
  | 'remotan-talent'
  | 'remotan-payroll';

const ADMIN_TABS: AdminTab[] = ['overview', 'talent-pipeline', 'client-pipeline', 'hiring-requests', 'interviews', 'vetting', 'matching', 'offers', 'contracts', 'engagements', 'templates', 'compliance', 'assessments', 'support', 'audit', 'notifications', 'users', 'messages', 'settings', 'finance', 'payroll', 'remotan-overview', 'remotan-clients', 'remotan-talent', 'remotan-payroll'];

interface SupportTicket {
  id: string;
  talentId?: string;
  clientId?: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  createdAt: string;
  lastActivity: string;
}

interface SupportMessage {
  id: string;
  ticketId: string;
  senderName: string;
  senderRole: string;
  isSupport: boolean;
  text: string;
  timestamp: string;
  createdAt: string;
}

interface ComplianceDoc {
  id: string;
  userId?: string;
  name: string;
  type: string;
  fileSize?: string;
  status: string;
  uploadedAt: string;
  adminNotes?: string;
  isMandatory?: boolean;
  isHidden?: boolean;
  signedByTalentIds?: string[];
  fileUrl?: string;
  fileName?: string;
}

// Removing local Assessment type, importing from shared-types instead

// ─── Marks on a submitted assessment ────────────────────────────────────────
//
// A mark is { score, notes }. The old score box stored a bare number, and
// rows written then still hold one, so both shapes are read and only the
// object shape is written.

/** Normalises either shape to an object, or undefined when there is no mark. */
const toMark = (raw: any): { score?: number; notes?: string } | undefined => {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') return Number.isFinite(raw) ? { score: raw } : undefined;
  if (typeof raw === 'object') return raw;
  return undefined;
};

const normalizeVettingPipeline = (pipeline?: VettingStageRecord[] | null) => {
  const incoming = Array.isArray(pipeline) ? pipeline : [];
  const defaults = buildDefaultVettingPipeline();
  return defaults.map((stage, index) => ({
    ...stage,
    ...(incoming[index] || {}),
    stageIndex: index,
    stageName: incoming[index]?.stageName || stage.stageName,
  }));
};

const getFileUrl = (doc: any) => doc?.fileUrl || doc?.file_url || doc?.url || doc?.href || '';

const getTalentUploadedDocuments = (talent: any) => {
  const docs: any[] = [];
  if (talent?.cvUrl) {
    docs.push({
      id: 'cv',
      name: talent.cvName || 'CV / Resume',
      type: 'CV',
      category: 'CV / Resume',
      fileUrl: talent.cvUrl,
      fileSize: talent.cvSize ? `${Math.round(Number(talent.cvSize) / 1024)} KB` : '',
      uploadedAt: talent.createdAt || '',
      status: 'uploaded',
    });
  }
  if (Array.isArray(talent?.certificationFiles)) {
    talent.certificationFiles.forEach((file: any, index: number) => {
      docs.push({
        id: file?.id || `cert_${index}`,
        name: file?.name || `Certification ${index + 1}`,
        type: 'certification',
        category: 'Certifications',
        fileUrl: file?.url || file?.fileUrl || '',
        fileSize: file?.size ? `${Math.round(Number(file.size) / 1024)} KB` : '',
        uploadedAt: file?.uploadedAt || talent.createdAt || '',
        status: 'uploaded',
      });
    });
  }
  if (Array.isArray(talent?.documents)) {
    talent.documents.forEach((doc: any) => {
      docs.push({
        ...doc,
        fileUrl: getFileUrl(doc),
        category: doc?.category || doc?.type || 'Document',
      });
    });
  }
  return docs.filter((doc, index, all) => {
    const key = getFileUrl(doc) || `${doc.name}-${doc.type || doc.category}`;
    return key && all.findIndex(item => (getFileUrl(item) || `${item.name}-${item.type || item.category}`) === key) === index;
  });
};

interface AssessmentResult {
  id: string;
  assessmentId: string;
  talentId: string;
  talentSkillAssessmentId?: string;
  score?: number;
  autoScore?: number | null;
  manualScore?: number | null;
  maxScore?: number;
  needsReview?: boolean;
  passed?: boolean;
  completedAt?: string;
  submittedAt?: string;
  answers?: Record<string, any>;
  subjectiveAnswers?: Record<string, any>;
  hasSubjective?: boolean;
  timeTakenSeconds?: number;
  autoSubmitted?: boolean;
}

// ─── SIDEBAR NAV CONFIG ──────────────────────────────────────────────────────

const KONGILA_NAV = [
  { key: 'overview', label: 'Dashboard' },
  { key: 'talent-pipeline', label: 'Talent Pipeline' },
  { key: 'vetting', label: 'Talent Vetting' },
  { key: 'client-pipeline', label: 'Client Pipeline' },
  { key: 'hiring-requests', label: 'Hiring Requests' },
  { key: 'interviews', label: 'Interviews' },
  { key: 'offers', label: 'Offer Queue' },
  { key: 'contracts', label: 'Contracts' },
  { key: 'engagements', label: 'Active Work' },
  { key: 'compliance', label: 'Compliance Docs' },
  { key: 'assessments', label: 'Skill Assessments' },
  { key: 'finance', label: 'Financial System' },
  { key: 'support', label: 'Support Center' },
  { key: 'payroll', label: 'Payroll' },
  { key: 'messages', label: 'Messages' },
  { key: 'users', label: 'Users & Roles' },
  { key: 'settings', label: 'Platform Settings' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'audit', label: 'Audit Logs' },
] as const;

const REMOTAN_NAV = [
  { key: 'remotan-overview', label: 'Remotan Overview' },
  { key: 'remotan-clients', label: 'Remotan Clients' },
  { key: 'remotan-talent', label: 'Remotan Talent' },
  { key: 'remotan-payroll', label: 'Payroll & EOR' },
] as const;

// ─── MAIN COMPONENT ──────────────────────────────────────────────────────────

export default function AdminPanel() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  // The signed-in operator's role, which decides every tab they can reach.
  const [currentRole, setCurrentRole] = useState<string>('');
  // What this operator may do, as the server resolved it for this request.
  // Everything that shows, hides or refuses reads this, not the role name.
  const [currentPermissions, setCurrentPermissions] = useState<string[]>([]);
  /** The accepted offer whose contract is being prepared, if any. */
  const [preparingOffer, setPreparingOffer] = useState<any | null>(null);
  const can = (permission: string) => currentPermissions.includes(permission);
  const canSeeTab = (tab: string) => currentPermissions.includes(`view:${tab}`);
  const [currentAdminId, setCurrentAdminId] = useState<string>('');
  const [authChecking, setAuthChecking] = useState(true);

  // ── Core data
  const [talents, setTalents] = useState<TalentProfile[]>([]);
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [contractTemplates, setContractTemplates] = useState<any[]>([]);
  // Offer queue. Read from its own endpoint rather than readDbAsync, which
  // does not read the offers table at all.
  const [offers, setOffers] = useState<any[]>([]);
  const [offersLoading, setOffersLoading] = useState(false);

  const loadOffers = async () => {
    setOffersLoading(true);
    try {
      const res = await apiFetch('/api/offers');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error('[offers] load failed:', data?.error);
        return;
      }
      setOffers(data.offers || []);
    } finally {
      setOffersLoading(false);
    }
  };

  const decideOffer = async (offerId: string, action: string, note?: string) => {
    const res = await apiFetch('/api/offers/decide', {
      method: 'POST',
      body: JSON.stringify({ offerId, action, note })
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok || !result?.ok) {
      alert(result?.error || 'Could not update the offer.');
      return;
    }
    if (result.respondBy) {
      alert(`Offer sent. The candidate has until ${new Date(result.respondBy).toLocaleDateString()} to respond.`);
    }
    await loadOffers();
  };
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [agentLogs, setAgentLogs] = useState<AgentLog[]>([]);
  const [interviews, setInterviews] = useState<Interview[]>([]);
  /** The client request being put to a candidate, while the operator reviews it. */
  const [sendInterviewTarget, setSendInterviewTarget] = useState<{
    interview: any;
    slots: string[];
    chosenSlot: string;
    meetingLink: string;
    note: string;
  } | null>(null);
  const [rehireRequests, setRehireRequests] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [organizations, setOrganizations] = useState<any[]>([]);
  const [clientProfiles, setClientProfiles] = useState<any[]>([]);
  const [documents, setDocuments] = useState<ComplianceDoc[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [assessmentCategories, setAssessmentCategories] = useState<AssessmentCategory[]>([]);
  const [assessmentQuestions, setAssessmentQuestions] = useState<AssessmentQuestion[]>([]);
  const [assessmentAssignments, setAssessmentAssignments] = useState<AssessmentAssignment[]>([]);
  const [assessmentResultReceived, setAssessmentResultReceived] = useState(false);
  const [assessmentSearch, setAssessmentSearch] = useState('');
  const [assessmentDropdownOpen, setAssessmentDropdownOpen] = useState(false);
  const [assessmentResults, setAssessmentResults] = useState<AssessmentResult[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [talentPayouts, setTalentPayouts] = useState<any[]>([]);
  const [feeConfigs, setFeeConfigs] = useState<any[]>([]);
  const [feeAuditLogs, setFeeAuditLogs] = useState<any[]>([]);
  
  // New stage-specific collections
  const [skillAssessments, setSkillAssessments] = useState<any[]>([]);
  const [talentSkillAssessments, setTalentSkillAssessments] = useState<any[]>([]);
  const [workSimulationTasks, setWorkSimulationTasks] = useState<any[]>([]);
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  // True once the first load has come back, successfully or not. The portal
  // rendered as soon as authentication finished, with every list still an
  // empty array, so the first thing an operator saw was a workspace that
  // looked like it held no data — and then it filled in a second or two
  // later. Set in the finally below so a failed load shows the portal rather
  // than hanging on the loader for ever.
  const [dataReady, setDataReady] = useState(false);

  // A loading gate must never be able to trap someone.
  //
  // dataReady flips in exactly one place: when the first load finishes. If
  // that request hangs — a cold function, a route that never answers — it
  // never flips, and the person sits on a loading screen for ever with no
  // way forward. That is what took the admin portal down: not a failure to
  // sign in, but a sign-in that succeeded into a screen that never resolved.
  //
  // The portal now gives up waiting and renders regardless. Empty lists that
  // fill in a moment later are a far smaller problem than a door that will
  // not open, and the data layer reports its own errors.
  useEffect(() => {
    if (dataReady) return;
    const giveUp = setTimeout(() => setDataReady(true), 8000);
    return () => clearTimeout(giveUp);
  }, [dataReady]);


  // ── Navigation
  const initialTab = typeof router.query.tab === 'string' && ADMIN_TABS.includes(router.query.tab as AdminTab) ? router.query.tab as AdminTab : 'overview';
  const [activeTab, setActiveTabState] = useState<AdminTab>(initialTab);
  const setActiveTab = (tab: AdminTab) => {
    setActiveTabState(tab);
    void router.push({ pathname: '/', query: { tab } }, undefined, { shallow: true, scroll: false });
  };
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // ── Selection
  const [selectedTalent, setSelectedTalent] = useState<TalentProfile | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<ServiceRequest | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [selectedContract, setSelectedContract] = useState<any | null>(null);
  const [selectedClient, setSelectedClient] = useState<any | null>(null);

  // ── Search states
  const [talentSearchQuery, setTalentSearchQuery] = useState('');
  const [clientSearchQuery, setClientSearchQuery] = useState('');
  const [requestSearchQuery, setRequestSearchQuery] = useState('');

  // ── Vetting form
  // Five dimensions, matching the five that a vetting stage actually scores.
  // communication and experience were dropped from the model on 2 Nov 2026.
  const [editScores, setEditScores] = useState({ technical: 90, workSimulation: 90, behavioral: 85, personality: 80, remoteReadiness: 90 });

  // ── Vetting pipeline state
  const [activeVettingStageIdx, setActiveVettingStageIdx] = useState<number | null>(null);
  // Starts empty, not 80. It used to default to 80, and three buttons
  // submitted that 80 as a real technical or personality score with no
  // assessment behind it. An admin who deliberately typed 80 was also
  // ignored, because the code used `!== 80` to mean "the admin typed
  // something". undefined means nothing has been entered.
  const [stageScoreInput, setStageScoreInput] = useState<number | undefined>(undefined);
  const [stageRubricScores, setStageRubricScores] = useState<Record<string, number>>({});
  const [stageNotesInput, setStageNotesInput] = useState<string>('');
  const [stageDeadlineInput, setStageDeadlineInput] = useState<string>('');
  const [stageAssessmentId, setStageAssessmentId] = useState<string>('');
  const [stageInterviewDate, setStageInterviewDate] = useState<string>('');
  const [stageInterviewTime, setStageInterviewTime] = useState<string>('');
  const [stageInterviewLink, setStageInterviewLink] = useState<string>('');
  const [stageTaskTitle, setStageTaskTitle] = useState<string>('');
  // 'text', not 'essay': the server accepts file | link | text and rejects
  // anything else with a 422, so the picker wrote a value that could not be
  // stored.
  const [stageSubmissionType, setStageSubmissionType] = useState<'file' | 'text' | 'link'>('link');
  const [stageTaskDescription, setStageTaskDescription] = useState<string>('');
  const [editScoresMode, setEditScoresMode] = useState(false);
  const [pendingRejection, setPendingRejection] = useState<{ stageIdx: number; score?: number } | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');

  // ── Filter states
  const [talentFilter, setTalentFilter] = useState('All');
  const [requestFilter, setRequestFilter] = useState('All');
  const [ticketFilter, setTicketFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [contractFilter, setContractFilter] = useState('All');
  const [docFilter, setDocFilter] = useState('All');

  // ── Modal states
  const [showContractModal, setShowContractModal] = useState(false);
  const [showDocModal, setShowDocModal] = useState(false);
  const [showAssessmentModal, setShowAssessmentModal] = useState(false);
  const [showResultModal, setShowResultModal] = useState(false);
  const [showGradingModal, setShowGradingModal] = useState(false);
  const [selectedAssessmentResultForReview, setSelectedAssessmentResultForReview] = useState<any>(null);
  // Marks keyed by question id. A mark is { score, notes } so the reviewer's
  // reasoning travels with the number; a bare number is accepted too, which
  // is what the old score box produced.
  const [gradingScores, setGradingScores] = useState<Record<string, any>>({});
  const [gradingNotes, setGradingNotes] = useState('');

  /** The mark on one question, or undefined when it has not been marked. */
  const markValue = (questionId: string): number | undefined => {
    const mark = toMark(gradingScores[questionId]);
    const score = Number(mark?.score);
    return Number.isFinite(score) ? score : undefined;
  };
  const markNote = (questionId: string): string => toMark(gradingScores[questionId])?.notes || '';
  const [assessmentToEdit, setAssessmentToEdit] = useState<any>(null);

  // ── Form states
  const [contractForm, setContractForm] = useState({ clientId: '', clientName: '', talentId: '', talentName: '', role: '', rateType: 'Monthly', rateAmount: '', startDate: '', endDate: '', engagementModel: 'Remote / Full-time Retainer', status: 'Draft', currency: 'USD' });
  const [docForm, setDocForm] = useState({ name: '', type: 'NDA', userId: '', adminNotes: '', isMandatory: false, file: null as File | null });
  const [assessmentForm, setAssessmentForm] = useState({ title: '', description: '', skillTags: '', questionCount: '10', timeLimit: '60', passingScore: '70', assignedTalents: [] as string[] });
  const [resultForm, setResultForm] = useState({ assessmentId: '', talentId: '', score: '', passed: true });
  const [supportReply, setSupportReply] = useState('');

  // ── Submit loading
  const [saving, setSaving] = useState(false);

  // ─── DATA SYNC ──────────────────────────────────────────────────────────────

  const syncFromDb = async () => {
    try {
      const resourceNames = [
        'organizations', 'clientProfiles', 'users', 'talents', 'clientRequests',
        'matches', 'notifications', 'rehireRequests', 'supportTickets', 'supportMessages',
        'interviews', 'documents', 'requestActivityLogs', 'assessments',
        'assessmentCategories', 'assessmentQuestions', 'assessmentAssignments',
        'skillAssessmentResults', 'talentSkillAssessments', 'workSimulationTasks',
        'contracts', 'contractTemplates', 'auditLogs', 'agentLogs', 'invoices',
        'payments', 'talentPayouts'
      ];
      // One request, not twenty-seven.
      //
      // This asked for each resource separately, and every one of those
      // requests ran readDbAsync server side: a read of every table, the whole
      // snapshot scoped, every stored file URL signed, and then one array
      // returned and the rest discarded. Twenty-seven resources meant doing
      // all of that twenty-seven times, which is the wait after signing in.
      // The batch route does it once.
      const resourceRes = await apiFetch(`/api/resources?names=${resourceNames.join(',')}`);
      if (!resourceRes.ok) {
        const detail = await resourceRes.json().catch(() => ({}));
        throw new Error(detail?.error || `Could not load the console data: ${resourceRes.status}`);
      }
      const resourceBody = await resourceRes.json();
      if (!resourceBody?.data || typeof resourceBody.data !== 'object') {
        throw new Error('The resources API returned an invalid response.');
      }
      const db: Record<string, any[]> = Object.fromEntries(
        resourceNames.map(name => [name, Array.isArray(resourceBody.data[name]) ? resourceBody.data[name] : []])
      );
      const requestRes = await apiFetch('/api/requests').catch(() => ({ ok: false } as Response));
      const supportRes = await apiFetch('/api/support').catch(() => ({ ok: false } as Response));
      const ivRes = await apiFetch('/api/interviews').catch(() => ({ ok: false } as Response));

      // organizations, client_profiles, audit_logs and matches used to be
      // read straight from the tables here with the anon key. These
      // resource APIs enforce authorization and scope server-side.
        const requestApiBody = requestRes.ok ? await requestRes.json().catch(() => ({})) : {};
        const supportApiBody = supportRes.ok ? await supportRes.json().catch(() => ({})) : {};
        const freshTalents = (db.talents || []).map((talent: any) => {
          const scoreState = vettingScoreState(talent.vettingScores);
          const pipeline = Array.isArray(talent.vettingPipeline) ? talent.vettingPipeline : [];
          const hasVettingProgress = scoreState.isScored || pipeline.some((stage: any) =>
            ['passed', 'failed', 'rejected'].includes(String(stage.status || '').toLowerCase())
          );
          const hasUninitializedDatabaseDefaults =
            talent.vettingStatus === 'Vetted'
            && talent.grade === 'A'
            && !scoreState.isFullyScored;

          return {
            ...talent,
            vettingStage: hasUninitializedDatabaseDefaults && !hasVettingProgress
              ? 'Application Screening'
              : talent.vettingStage,
            vettingStatus: hasUninitializedDatabaseDefaults
              ? hasVettingProgress ? 'Review' : 'Applied'
              : talent.vettingStatus,
            grade: scoreState.grade
          };
        });
        setTalents(freshTalents);

        // The browser-side organizations query is subject to client RLS. For
        // seeded admin accounts the public.users ID can differ from the Auth
        // UUID, so that query may legitimately return no rows even though the
        // authenticated admin API has the data. Prefer the admin resource API.
        setOrganizations(db.organizations || []);

        const localRequests = (db.clientRequests || []).map((request: any) => ({
          ...request,
          status: coerceRequestStatus(request.status)
        }));
        const remoteRequests = (requestApiBody.requests || []).map((request: any) => ({
          ...request,
          status: coerceRequestStatus(request.status),
        }));
        const mergedRequests = new Map<string, any>();
        for (const request of localRequests) {
          if (request?.id) mergedRequests.set(request.id, request);
        }
        for (const request of remoteRequests) {
          if (request?.id) mergedRequests.set(request.id, { ...mergedRequests.get(request.id), ...request });
        }
        setRequests(Array.from(mergedRequests.values()));

        // ── Load matches from Supabase (primary source) so admin always sees submitted candidates ──
        const supaMatches = db.matches;
        if (supaMatches && supaMatches.length > 0) {
          setMatches(supaMatches.map((m: any) => ({
            ...m,
            requestId: m.request_id || m.requestId,
            talentId: m.talent_id || m.talentId,
          })));
        } else {
          setMatches(db.matches || []);
        }
        setClientProfiles(db.clientProfiles || []);
        setAuditLogs(db.auditLogs || []);
        
        setContracts(db.contracts || []);

        // Templates are deliberately not taken from here.
        //
        // /api/db has never returned contractTemplates: the table is not in
        // readDbAsync's Schema at all. So `db.contractTemplates` is always
        // undefined, and this line used to set the list to [] on every sync
        // — on mount, every poll, and on every realtime change to requests
        // or organisations. The templates screen loaded them from its own
        // route, showed them, and then had them wiped seconds later, which
        // is why they kept needing restoring.
        //
        // They come from /api/contracts/templates, which is the only thing
        // that knows about them.
        setAgentLogs(db.agentLogs || []);
        setRehireRequests(db.rehireRequests || []);
        setUsers(db.users || []);
        setDocuments(db.documents || []);
        setSupportTickets(supportApiBody.tickets || db.supportTickets || []);
        setSupportMessages(supportApiBody.messages || db.supportMessages || []);
        setAssessments(db.assessments || []);
        setAssessmentCategories(db.assessmentCategories || []);
        setAssessmentQuestions(db.assessmentQuestions || []);
        setAssessmentAssignments(db.assessmentAssignments || []);
        setAssessmentResults(db.skillAssessmentResults || []);
        setInvoices(db.invoices || []);
        setPayments(db.payments || []);
        setTalentPayouts(db.talentPayouts || []);
        setSkillAssessments(db.assessments || []);
        setTalentSkillAssessments(db.talentSkillAssessments || []);
        setWorkSimulationTasks(db.workSimulationTasks || []);

        // CRITICAL: keep selectedTalent in sync with the latest DB state.
        // This prevents the poll from resetting the vetting stage to the old value.
        setSelectedTalent(prev => {
          if (!prev) return prev;
          const freshMatch = freshTalents.find((t: any) => t.id === prev.id);
          if (!freshMatch) return prev;
          // Only update if pipeline has actually changed in DB, otherwise keep local state
          const dbPipeline = freshMatch.vettingPipeline;
          const localPipeline = prev.vettingPipeline;
          const dbStage = freshMatch.vettingStage;
          const localStage = prev.vettingStage;
          // If local is ahead (just saved), keep local to avoid snapback
          if (localStage !== dbStage || JSON.stringify(localPipeline) !== JSON.stringify(dbPipeline)) {
            // Only take DB version if DB is newer (has more passed stages)
            const dbPassed = (dbPipeline || []).filter((s: any) => s.status === 'passed').length;
            const localPassed = (localPipeline || []).filter((s: any) => s.status === 'passed').length;
            if (dbPassed >= localPassed) return freshMatch;
            return prev; // local is ahead, keep it
          }
          return { ...freshMatch, vettingPipeline: localPipeline || dbPipeline };
        });
      if (!ivRes.ok) {
        const errText = await ivRes.text();
        alert(`API /api/interviews failed! Status: ${ivRes.status}. Error: ${errText}`);
        console.error('API /api/interviews failed', errText);
      }
      
      if (ivRes.ok) {
        const ivData = await ivRes.json();
        setInterviews(Array.isArray(ivData) ? ivData : []);
      }
    } catch (e) {
      console.error('Failed to sync DB', e);
    } finally {
      setLoading(false);
      setDataReady(true);
      if (typeof window !== 'undefined') sessionStorage.setItem('kongila_admin_loaded', 'true');
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && sessionStorage.getItem('kongila_admin_loaded')) {
      setLoading(false);
    }
    const sessionCheck = Promise.race([
      supabase.auth.getSession(),
      new Promise<any>(resolve => setTimeout(() => resolve({ data: { session: null } }), 5000))
    ]);

    sessionCheck.then(async ({ data: { session } }) => {
      try {
        if (session?.user) {
          const { role, permissions } = await getAdminSession(session.user);
          // Admin access comes from an existing role in public.users and nothing
          // else. This branch used to auto-provision: any @kongila.co address
          // with no users row was written one with role 'admin' from the
          // browser, and admin@kongila.co was additionally given super_admin.
          // Anyone able to register on that domain became an administrator.
          // Admin accounts are now created deliberately, server-side or in the
          // SQL editor.
          if (isAdminRole(role)) {
            setIsAuthenticated(true);
            // Remembered, because every tab check needs it. The portal used
            // to show the same thirteen tabs to all seven accepted roles.
            setCurrentRole(role);
            setCurrentPermissions(permissions);
            setCurrentAdminId(session.user.id);
            if (typeof window !== 'undefined') sessionStorage.setItem('kongila_admin_auth', 'true');
          } else {
            await supabase.auth.signOut();
            setIsAuthenticated(false);
            setCurrentRole('');
            setCurrentPermissions([]);
            setCurrentAdminId('');
            if (typeof window !== 'undefined') sessionStorage.removeItem('kongila_admin_auth');
          }
        } else {
          setIsAuthenticated(false);
          setCurrentRole('');
          setCurrentPermissions([]);
          setCurrentAdminId('');
          if (typeof window !== 'undefined') sessionStorage.removeItem('kongila_admin_auth');
        }
      } catch (err) {
        console.error('Auth check failed', err);
      } finally {
        setAuthChecking(false);
      }
    }).catch(err => {
      console.error('getSession failed', err);
      setAuthChecking(false);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.user) {
        // Do not await Supabase work inside onAuthStateChange: the callback
        // runs while auth is updating its session, and getSession/signOut here
        // can wait on that same auth lock.
        setTimeout(() => {
          void (async () => {
            const { role, permissions } = await getAdminSession(session.user);
            // No auto-provisioning here either. See the note on the getSession
            // branch above.
            if (isAdminRole(role)) {
              setIsAuthenticated(true);
              setCurrentRole(role);
              setCurrentPermissions(permissions);
              setCurrentAdminId(session.user.id);
            } else {
              await supabase.auth.signOut();
              setIsAuthenticated(false);
              setCurrentRole('');
              setCurrentPermissions([]);
            }
          })();
        }, 0);
      } else if (event === 'SIGNED_OUT') {
        setIsAuthenticated(false);
        setCurrentRole('');
        setCurrentPermissions([]);
        setCurrentAdminId('');
        if (typeof window !== 'undefined') sessionStorage.removeItem('kongila_admin_auth');
      }
    });

    return () => authListener.subscription.unsubscribe();
  }, []);

  // Do not call protected APIs until authentication has completed. Previously
  // this ran on the login screen and repeatedly produced /api/interviews 401s.
  useEffect(() => {
    if (!isAuthenticated) return;

    syncFromDb();

    // Polling, and why it is no longer every four seconds.
    //
    // Each poll asks /api/resources for the whole database: fifty-seven
    // tables read, scoped per actor and file URLs signed, then sent. Doing
    // that every four seconds, in every open tab, for every signed-in
    // operator, kept the database permanently busy answering questions
    // nobody asked — and the first load after signing in had to queue behind
    // all of it. That is the wait.
    //
    // The realtime subscriptions below already push the tables that change
    // often, so the poll is a safety net for the rest. A safety net runs
    // rarely, and not at all behind a tab nobody is looking at.
    // One full read at a time, and bursts folded into one.
    //
    // Every realtime event started its own full read at once, so a burst of
    // messages or a bulk import meant a dozen overlapping reads of the whole
    // database from every open tab. Events now ask for a sync; the request
    // waits a moment for the burst to finish, never overlaps a read already
    // running, and is skipped while the tab is hidden (coming back to the
    // tab syncs anyway).
    let syncing = false;
    let syncAgain = false;
    let syncTimer: any = null;
    const runSync = async () => {
      if (syncing) { syncAgain = true; return; }
      syncing = true;
      try { await syncFromDb(); } finally {
        syncing = false;
        if (syncAgain) { syncAgain = false; requestSync(); }
      }
    };
    const requestSync = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (syncTimer !== null) return;
      syncTimer = setTimeout(() => { syncTimer = null; void runSync(); }, 1500);
    };

    const POLL_MS = 30000;
    let interval: any = null;
    const startPolling = () => {
      if (interval === null) interval = setInterval(() => { void runSync(); }, POLL_MS);
    };
    const stopPolling = () => {
      if (interval !== null) { clearInterval(interval); interval = null; }
    };
    const onVisibilityChange = () => {
      if (document.hidden) { stopPolling(); return; }
      // Back on the tab: show them current data at once, then resume.
      void runSync();
      startPolling();
    };
    if (!document.hidden) startPolling();
    document.addEventListener('visibilitychange', onVisibilityChange);
    const reqChannel = supabase.channel('admin_talent_requests')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'talent_requests' }, () => requestSync())
      .subscribe();
    const orgChannel = supabase.channel('admin_organizations')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'organizations' }, () => requestSync())
      .subscribe();

    return () => {
      stopPolling();
      if (syncTimer !== null) clearTimeout(syncTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      supabase.removeChannel(reqChannel);
      supabase.removeChannel(orgChannel);
    };
    // syncFromDb is intentionally the current render's authenticated loader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  useEffect(() => {
    if (selectedTalent) {
      setEditScores({
        technical: selectedTalent.vettingScores.technical,
        workSimulation: selectedTalent.vettingScores.workSimulation,
        behavioral: selectedTalent.vettingScores.behavioral,
        personality: selectedTalent.vettingScores.personality,
        remoteReadiness: selectedTalent.vettingScores.remoteReadiness,
      });
    }
  }, [selectedTalent]);

  useEffect(() => {
    if (!router.isReady) return;
    const requested = Array.isArray(router.query.tab) ? router.query.tab[0] : router.query.tab;
    if (requested && ADMIN_TABS.includes(requested as AdminTab)) setActiveTabState(requested as AdminTab);
    else if (requested) {
      setActiveTabState('overview');
      void router.replace({ pathname: '/', query: { tab: 'overview' } }, undefined, { shallow: true, scroll: false });
    } else setActiveTabState('overview');
  }, [router.query.tab]);

  // Land them somewhere they are allowed to be.
  //
  // Waits for the permissions to arrive: an empty list on the first render
  // would bounce every operator to the first tab before the server has said
  // what they may open.
  useEffect(() => {
    if (!isAuthenticated || !currentRole || currentPermissions.length === 0) return;
    if (canSeeTab(activeTab)) return;
    const firstAllowed = ADMIN_TABS.find(tab => canSeeTab(tab));
    if (firstAllowed) setActiveTab(firstAllowed);
  }, [isAuthenticated, currentRole, currentPermissions, activeTab]);

  useEffect(() => {
    if (!isAuthenticated || !router.isReady) return;
    const raw = Array.isArray(router.query.next) ? router.query.next[0] : router.query.next;
    if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw === '/') return;
    void router.replace(raw);
  }, [isAuthenticated, router.isReady, router.query.next, router]);

  // ── Messaging ───────────────────────────────────────────────────────────
  // The admin portal had none, so a candidate or client writing to support
  // was writing into a void.
  const [conversations, setConversations] = useState<any[]>([]);
  const [convoMessages, setConvoMessages] = useState<any[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string>('');
  const [messageDraft, setMessageDraft] = useState('');
  const [messagingLoading, setMessagingLoading] = useState(false);

  const loadMessaging = async () => {
    setMessagingLoading(true);
    try {
      const response = await apiFetch('/api/messages');
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not load messages (${response.status}).`);
      setConversations(payload.conversations || []);
      setConvoMessages(payload.messages || []);
    } catch (err) {
      console.error('[admin] messages not loaded:', err);
    } finally {
      setMessagingLoading(false);
    }
  };

  const sendAdminMessage = async () => {
    if (!messageDraft.trim() || !activeConversationId) return;
    const text = messageDraft.trim();
    setMessageDraft('');
    try {
      const response = await apiFetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: activeConversationId, content: text })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'Your message was not sent.');
      await loadMessaging();
    } catch (err: any) {
      setMessageDraft(text);
      alert(err?.message || 'Your message was not sent.');
    }
  };

  useEffect(() => {
    if (activeTab === 'messages' && isAuthenticated) loadMessaging();
  }, [activeTab, isAuthenticated]);

  useEffect(() => {
    if (!activeConversationId) return;
    apiFetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'markRead', conversationId: activeConversationId })
    }).catch(err => console.error('[admin] could not mark messages read:', err));
  }, [activeConversationId]);

  // ── Platform settings ───────────────────────────────────────────────────
  const [platformSettings, setPlatformSettings] = useState<any[]>([]);
  const [settingsLoading, setSettingsLoading] = useState(false);

  const loadPlatformSettings = async () => {
    setSettingsLoading(true);
    try {
      const response = await apiFetch('/api/settings');
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not load settings (${response.status}).`);
      setPlatformSettings(payload.settings || []);
    } catch (err) {
      console.error('[admin] settings not loaded:', err);
    } finally {
      setSettingsLoading(false);
    }
  };

  const saveSetting = async (key: string, raw: string) => {
    let value: any;
    try {
      value = JSON.parse(raw);
    } catch {
      // A bare string the operator typed without quotes.
      value = raw;
    }
    try {
      const response = await apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'That setting was not saved.');
      await loadPlatformSettings();
    } catch (err: any) {
      alert(err?.message || 'That setting was not saved.');
      await loadPlatformSettings();
    }
  };

  useEffect(() => {
    if (activeTab === 'settings' && isAuthenticated) loadPlatformSettings();
  }, [activeTab, isAuthenticated]);

  // ── Operator accounts ───────────────────────────────────────────────────
  const [operators, setOperators] = useState<any[]>([]);
  const [operatorsLoading, setOperatorsLoading] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<string>('ops_manager');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [operatorInviteLink, setOperatorInviteLink] = useState('');
  // How the new operator gets in: a setup link they answer themselves, or a
  // password set here and changed the first time they sign in.
  const [inviteMethod, setInviteMethod] = useState<'link' | 'password'>('link');
  const [invitePassword, setInvitePassword] = useState('');
  // Shown once, after the account is made. Never stored, never emailed.
  const [issuedCredential, setIssuedCredential] = useState<{ email: string; password: string } | null>(null);

  // ── Role permissions ────────────────────────────────────────────────────
  const [permissionCatalogue, setPermissionCatalogue] = useState<any[]>([]);
  const [rolePermissions, setRolePermissions] = useState<any[]>([]);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [editingRole, setEditingRole] = useState<string>('');
  // The working copy, so nothing is saved until they say so and Cancel
  // actually cancels.
  const [draftPermissions, setDraftPermissions] = useState<string[]>([]);
  const [permissionsSaving, setPermissionsSaving] = useState(false);

  const loadRolePermissions = async () => {
    setPermissionsLoading(true);
    try {
      const response = await apiFetch('/api/roles');
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not load permissions (${response.status}).`);
      setPermissionCatalogue(payload.permissions || []);
      setRolePermissions(payload.roles || []);
    } catch (err: any) {
      console.error('[admin] role permissions not loaded:', err);
      alert(err?.message || 'Could not load permissions.');
    } finally {
      setPermissionsLoading(false);
    }
  };

  const startEditingRole = (role: string) => {
    const entry = rolePermissions.find(r => r.role === role);
    setEditingRole(role);
    setDraftPermissions([...(entry?.permissions || [])]);
  };

  const toggleDraftPermission = (key: string) => {
    setDraftPermissions(current =>
      current.includes(key) ? current.filter(entry => entry !== key) : [...current, key]
    );
  };

  const saveRolePermissions = async (role: string, permissions: string[], action?: 'reset') => {
    setPermissionsSaving(true);
    try {
      const response = await apiFetch('/api/roles', {
        method: 'POST',
        body: JSON.stringify(action === 'reset' ? { action: 'reset', role } : { role, permissions })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `That did not save (${response.status}).`);

      if (payload.warnings?.length) alert(payload.warnings.join('\n\n'));
      setEditingRole('');
      await loadRolePermissions();

      // If they just changed their own role's permissions, the navigation
      // they are looking at is now out of date. Re-read rather than let
      // them click something the server will refuse.
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        const refreshed = await getAdminSession(data.session.user);
        setCurrentPermissions(refreshed.permissions);
      }
    } catch (err: any) {
      alert(err?.message || 'That did not save.');
    } finally {
      setPermissionsSaving(false);
    }
  };

  const loadOperators = async () => {
    setOperatorsLoading(true);
    try {
      const response = await apiFetch('/api/users');
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not load operators (${response.status}).`);
      setOperators(payload.operators || []);
    } catch (err: any) {
      console.error('[admin] operators not loaded:', err);
      alert(err?.message || 'Could not load operators.');
    } finally {
      setOperatorsLoading(false);
    }
  };

  const callUsersApi = async (body: any, successMessage: string) => {
    try {
      const response = await apiFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `That did not work (${response.status}).`);
      if (payload.setupLink) setOperatorInviteLink(payload.setupLink);
      // Shown once. There is no second chance to read it, which is the
      // point: it exists in the browser for as long as this card is open
      // and nowhere else.
      if (payload.temporaryPassword) {
        setIssuedCredential({ email: payload.email || body.email || '', password: payload.temporaryPassword });
      }
      if (payload.warnings?.length) alert(payload.warnings.join('\n'));
      else alert(successMessage);
      await loadOperators();
      return true;
    } catch (err: any) {
      alert(err?.message || 'That did not work.');
      return false;
    }
  };

  const submitInvite = async () => {
    if (!inviteEmail.trim()) return;
    setInviteBusy(true);
    setIssuedCredential(null);

    const email = inviteEmail.trim();
    const sent = await callUsersApi(
      {
        action: 'invite',
        email,
        name: inviteName.trim(),
        role: inviteRole,
        method: inviteMethod,
        ...(inviteMethod === 'password' && invitePassword.trim()
          ? { password: invitePassword.trim() }
          : {})
      },
      inviteMethod === 'password'
        ? `${email} can sign in now. Give them the password below — it is not in their email.`
        : `Operator account created and invitation sent to ${email}. They set their own password from the link.`
    );

    if (sent) { setInviteEmail(''); setInviteName(''); setInvitePassword(''); }
    setInviteBusy(false);
  };

  useEffect(() => {
    if (activeTab === 'users' && isAuthenticated) {
      loadOperators();
      loadRolePermissions();
    }
  }, [activeTab, isAuthenticated]);

  // The operations inbox. The admin portal never read the notifications
  // table, so everything addressed to operations — a replacement request, a
  // candidate declining an offer, a client rejecting a whole shortlist — was
  // written and then seen by nobody.
  const [adminNotifications, setAdminNotifications] = useState<any[]>([]);
  const [adminNotificationsLoading, setAdminNotificationsLoading] = useState(false);

  const loadAdminNotifications = async () => {
    setAdminNotificationsLoading(true);
    try {
      const response = await apiFetch('/api/notifications');
      if (!response.ok) throw new Error(`Could not load notifications (${response.status}).`);
      const payload = await response.json();
      setAdminNotifications(payload.notifications || []);
    } catch (err) {
      console.error('[admin] notifications not loaded:', err);
    } finally {
      setAdminNotificationsLoading(false);
    }
  };

  const markAdminNotificationsRead = async (ids?: string[]) => {
    const target = ids || adminNotifications.filter(n => !n.read).map(n => n.id);
    if (target.length === 0) return;
    setAdminNotifications(adminNotifications.map(n =>
      target.includes(n.id) ? { ...n, read: true } : n
    ));
    try {
      await apiFetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markRead: true, notificationIds: target })
      });
    } catch (err) {
      console.error('[admin] could not mark notifications read:', err);
    }
  };

  useEffect(() => {
    if (activeTab === 'notifications' && isAuthenticated) loadAdminNotifications();
  }, [activeTab, isAuthenticated]);

  // Refresh the offer queue when its tab is opened. It is not part of the
  // four-second whole-database poll, so it does not add to that load.
  //
  // This has to live up here with the other hooks. It was below the
  // `if (loading) return` guard, so on a render where loading was true React
  // saw one hook fewer than the render before and threw "Rendered more hooks
  // than during the previous render", taking the whole admin console down.
  useEffect(() => {
    // Contracts needs them too. The contracts screen lists accepted offers
    // that have no contract yet, and that list was always empty because
    // offers were only ever loaded when the Offer Queue tab was opened. So
    // the Generate contract button existed and never had anything to show.
    if ((activeTab === 'offers' || activeTab === 'contracts') && isAuthenticated) loadOffers();
  }, [activeTab, isAuthenticated]);

  // ─── METRICS ────────────────────────────────────────────────────────────────

  const metrics = computePlatformMetrics(talents, requests, matches, contracts);
  // Contract value under management, not "revenue". Revenue needs a
  // platform fee rate, which is not configured anywhere, so the old figure
  // was contract value times a hardcoded 1.25 presented as money earned.
  const mrrTotal = metrics.monthlyContractValue;
  const utilizationRate = metrics.utilizationRate;
  const activeTalentCount = metrics.activeTalentCount;
  /** Renders a metric that may not be computable, rather than showing 0. */
  const orNotAvailable = (value: number | null, suffix = '') =>
    value === null ? 'Not available' : `${value}${suffix}`;

  // ─── HANDLERS ───────────────────────────────────────────────────────────────

  // saveToDb is gone. It posted the browser's whole in-memory copy of the
  // database to /api/db, which upserts about twenty tables from it, so any
  // one action rewrote every row the screen was holding. Every write now
  // goes to the route that owns that thing.

  const updateRequestCollections = (requestId: string, nextStatus: string, patch: Record<string, any> = {}) => {
    const normalizedStatus = coerceRequestStatus(nextStatus);
    const updatedRequests = requests.map(request => (
      request.id === requestId
        ? { ...request, ...patch, status: normalizedStatus }
        : request
    ));
    const updatedSelectedRequest = selectedRequest?.id === requestId
      ? { ...selectedRequest, ...patch, status: normalizedStatus }
      : selectedRequest;
    setRequests(updatedRequests);
    if (updatedSelectedRequest) {
      setSelectedRequest(updatedSelectedRequest as any);
    }
    return updatedRequests;
  };

  /**
   * Status changes go through the server, which checks the move is legal
   * before writing and records who made it. A refused move returns 409 with
   * an explanation and nothing is written.
   *
   * Returns true when the status landed, so callers can avoid showing a
   * success message for a change that did not happen.
   */
  const persistTalentRequestStatus = async (requestId: string, status: string, patch: Record<string, any> = {}): Promise<boolean> => {
    const request = requests.find(r => r.id === requestId);
    if (!request) return false;

    const res = await apiFetch('/api/requests/status', {
      method: 'POST',
      body: JSON.stringify({
        requestId,
        status,
        patch: {
          assignedAccountManagerId: patch.assignedAccountManagerId,
          assignedTalentManagerId: patch.assignedTalentManagerId,
          accountManagerNotes: patch.accountManagerNotes,
          talentManagerNotes: patch.talentManagerNotes
        }
      })
    });
    const result = await res.json().catch(() => ({}));

    if (!res.ok) {
      console.error('[requests] status change refused:', result?.error);
      alert(result?.error || 'Could not update the request status.');
      return false;
    }

    return true;
  };

  // Vetting
  const handleVettingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTalent) return;
    setSaving(true);
    // Through the server. The grade and vetting status used to be computed
    // in the browser and posted with the whole talents array through
    // /api/db, which upserts every candidate's row from whatever the screen
    // was holding. The grade is computed server side from the scores now,
    // and only this candidate's row is written.
    try {
      const res = await apiFetch('/api/vetting', {
        method: 'POST',
        body: JSON.stringify({ action: 'scores', talentId: selectedTalent.id, scores: editScores })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(result?.error || 'Those scores were not saved.');
        setSaving(false);
        return;
      }

      const updatedTalents = talents.map(t =>
        t.id === selectedTalent.id
          ? { ...t, vettingScores: result.scores, grade: result.grade, vettingStatus: result.vettingStatus }
          : t
      );
      setTalents(updatedTalents);
      setSelectedTalent(updatedTalents.find(t => t.id === selectedTalent.id) || null);
    } catch (e: any) {
      console.error('Failed to save vetting scores', e);
      alert(e?.message || 'Those scores were not saved.');
    }

    setSaving(false);
  };

  /**
   * Tells both sides of an interview what happened, each in their own zone.
   *
   * Nothing used to notify anyone about a reschedule. The candidate set a
   * flag, the admin queue read it, and whatever the admin decided went back
   * into the database with no message to either party.
   */
  const notifyBothPartiesOfInterview = async (
    interview: any,
    kind: 'scheduled' | 'rescheduled' | 'declined'
  ) => {
    const iso = interviewInstant(interview);
    const recipients: Array<{ userId: string; zone: string | null }> = [];
    if (interview.talentId) {
      recipients.push({ userId: interview.talentId, zone: interview.talentTimezone || null });
    }
    if (interview.clientId) {
      recipients.push({ userId: interview.clientId, zone: interview.clientTimezone || null });
    }
    if (recipients.length === 0) return;

    // Through the server. The insert that used to be here wrote to the
    // notifications table from the browser, where RLS is on with no policy,
    // so every write was denied and neither side was ever told. The route
    // sends the email too, in each person's own timezone.
    const event = kind === 'rescheduled' ? 'interview_rescheduled' : 'interview_scheduled';

    try {
      const response = await apiFetch('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({
          event,
          userIds: recipients.map(r => r.userId),
          context: {
            roleTitle: interview.title || undefined,
            when: iso ? formatInstantInZone(iso, 'UTC') + ' (UTC)' : undefined,
            talentName: interview.talentName || undefined,
            joiningDetails: interview.meetingLink || undefined,
            reason: kind === 'declined' ? 'The reschedule request was declined.' : undefined
          }
        })
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        console.error('[interviews] notification not sent:', detail?.error);
      }
    } catch (e) {
      console.error('[interviews] notification not sent:', e);
    }
  };

  // Stage-level vetting decision handler
  const handleStageDecision = async (stageIdx: number, decision: VettingDecision, score: number | undefined, notes: string, forceReasonModal = false) => {
    if (!selectedTalent) return;
    if (decision === 'Reject' && (forceReasonModal || !notes.trim())) {
      setPendingRejection({ stageIdx, score });
      setRejectionReasonInput(notes.trim());
      return;
    }

    // Personality Test, Remote Readiness and Work Simulation used to pass with
    // no score. Between them they are 40% of the composite grade, so a
    // candidate who passed every stage reached 60 and was graded Reject.
    const currentPipelineForCheck: VettingStageRecord[] = normalizeVettingPipeline(selectedTalent.vettingPipeline);
    const scoreProblem = validateStageDecision(stageIdx, decision, score, currentPipelineForCheck);
    if (scoreProblem) {
      alert(scoreProblem);
      return;
    }
    if (stageIdx === 2 && decision === 'Proceed') {
      const rubricKeys = ['communication', 'behavioral', 'cultural', 'technical'];
      const complete = rubricKeys.every(key => Number.isInteger(stageRubricScores[key]) && stageRubricScores[key] >= 0 && stageRubricScores[key] <= 25);
      const rubricTotal = rubricKeys.reduce((sum, key) => sum + (stageRubricScores[key] || 0), 0);
      if (!complete || rubricTotal !== Number(score)) {
        alert('Enter all four interview rubric scores from 0 to 25. The total must match the interview score out of 100.');
        return;
      }
    }

    setSaving(true);
    const currentPipeline: VettingStageRecord[] = normalizeVettingPipeline(selectedTalent.vettingPipeline);
    if (stageIdx === 2 && !currentPipeline[stageIdx]?.interviewId) {
      const priorVettingInterview = interviews
        .filter((iv: any) =>
          String(iv.talentId) === String(selectedTalent.id) &&
          !iv.matchId && !iv.requestId &&
          (String(iv.title || '').toLowerCase().includes('behavioural interview') ||
            String(iv.clientName || '').toLowerCase() === 'kongila vetting panel')
        )
        .sort((a: any, b: any) =>
          new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime()
        )[0];
      if (priorVettingInterview) {
        currentPipeline[stageIdx] = {
          ...currentPipeline[stageIdx],
          interviewId: priorVettingInterview.id,
          interviewDate: priorVettingInterview.date,
          interviewTime: priorVettingInterview.time,
          meetingLink: priorVettingInterview.meetingLink
        } as any;
      }
    }
    let updatedPipeline: VettingStageRecord[];
    try {
      updatedPipeline = advanceTalentStage(currentPipeline, stageIdx, decision, score, notes);
    } catch (err: any) {
      setSaving(false);
      alert(err?.message || 'That stage decision could not be applied.');
      return;
    }
    if (!updatedPipeline[stageIdx]) {
      updatedPipeline[stageIdx] = { ...buildDefaultVettingPipeline()[stageIdx], status: 'in_progress' };
    }

    // AC-T-012: Store rejection reason securely
    if (decision === 'Reject') {
      (updatedPipeline[stageIdx] as any).rejectionReason = notes;
    }

    if (stageIdx === 2 && (decision === 'Proceed' || decision === 'Reject')) {
      (updatedPipeline[stageIdx] as any).interviewRubricScores = { ...stageRubricScores };
    }

    // Apply stage-specific deadline if set
    if (stageDeadlineInput) {
      updatedPipeline[stageIdx].deadline = stageDeadlineInput;
    }

    // `let payload: any = {}` used to live here. Three of this function's
    // side-effects wrote their new rows into it — the skill assessment
    // assignment, the vetting interview and the work simulation task — and
    // nothing ever sent it: the request at the end of this function carries
    // the pipeline, the stage, the status and the scores, and no part of
    // that object. Each one looked saved, pointed the stage at an id that
    // did not exist, and was gone on the next reload. They now go to their
    // own routes as they happen, and the variable is removed so nothing can
    // quietly accumulate into it again.
    const timestamp = new Date().toISOString();

    // Side-effects based on stage and decision
    if (decision === 'Assign' || (decision === 'Proceed' && !currentPipeline[stageIdx]?.assessmentId && !currentPipeline[stageIdx]?.taskId && !currentPipeline[stageIdx]?.interviewId && !currentPipeline[stageIdx]?.personalityLink)) {
      if (stageIdx === 1 && stageAssessmentId) {
        // Assign the assessment on the server.
        //
        // This used to build the row here, put it in local state and attach
        // it to `payload`, which is never sent — the request below carries
        // the pipeline and nothing else. So the stage pointed at a
        // talent_skill_assessments row that was never written, the candidate
        // had nothing to open, and the assignment vanished on reload. The
        // deadline went onto the stage record, which the candidate's portal
        // does not read, so it was shown to nobody and enforced by nothing.
        try {
          const assignRes = await apiFetch('/api/assessments/assign', {
            method: 'POST',
            body: JSON.stringify({
              talentId: selectedTalent.id,
              assessmentId: stageAssessmentId,
              deadline: stageDeadlineInput || null
            })
          });
          const assigned = await assignRes.json().catch(() => ({}));
          if (!assignRes.ok) {
            setSaving(false);
            alert(assigned?.error || 'That assessment was not assigned.');
            return;
          }
          // The id the server gave the row, so the stage points at something
          // that exists.
          updatedPipeline[stageIdx].assessmentId = assigned.id;
          updatedPipeline[stageIdx].deadline = stageDeadlineInput || undefined;
          setTalentSkillAssessments([
            ...talentSkillAssessments.filter((t: any) => t.id !== assigned.id),
            {
              id: assigned.id,
              talentId: selectedTalent.id,
              assessmentId: stageAssessmentId,
              assignedAt: timestamp,
              deadline: assigned.deadline || null,
              status: 'assigned'
            }
          ]);
        } catch (e: any) {
          setSaving(false);
          alert(e?.message || 'That assessment was not assigned.');
          return;
        }
      }
      if (stageIdx === 2 && stageInterviewDate && stageInterviewTime) {
        // The operator enters a wall-clock time in their own zone. Record the
        // instant it refers to, and which zone that was, so both portals can
        // show their own party the right time.
        const adminZone = viewerTimeZone();
        const newInstant = wallClockToUtc(stageInterviewDate, stageInterviewTime, adminZone);
        const matchingVettingInterview = interviews.find((iv: any) =>
          String(iv.talentId) === String(selectedTalent.id) &&
          !iv.matchId && !iv.requestId &&
          (String(iv.title || '').toLowerCase().includes('behavioural interview') ||
            String(iv.clientName || '').toLowerCase() === 'kongila vetting panel')
        );
        const existingId = currentPipeline[stageIdx]?.interviewId || matchingVettingInterview?.id;
        const existing = existingId
          ? interviews.find((i: any) => i.id === existingId)
          : null;

        if (existing) {
          // Rescheduling. This used to fall through to the create branch
          // below, so approving a reschedule minted a second interview row
          // and left the first one Scheduled forever — the admin queue showed
          // two live interviews for one conversation and the candidate got
          // two calendar entries.
          const moved = {
            ...existing,
            date: stageInterviewDate,
            time: stageInterviewTime,
            scheduledTime: newInstant,
            scheduledTimezone: adminZone,
            talentTimezone: existing.talentTimezone || (selectedTalent as any).timezone || null,
            rescheduledFrom: existing.scheduledTime || null,
            status: 'Rescheduled',
            meetingLink: stageInterviewLink || existing.meetingLink,
            rescheduleRequested: false,
            rescheduleReason: null,
            rescheduleRequestedBy: null,
            rescheduleRequestedAt: null,
            proposedNewDate: null,
            proposedNewTime: null,
            proposedTime: null,
            proposedTimezone: null
          };
          // On the server. This rewrote the interview in local state only, so
          // a rescheduled vetting interview kept its old time in the database
          // and the candidate was never moved.
          try {
            const moveRes = await apiFetch('/api/interviews/schedule', {
              method: 'POST',
              body: JSON.stringify({
                action: 'move',
                interviewId: existingId,
                date: stageInterviewDate,
                time: stageInterviewTime,
                timezone: adminZone,
                meetingLink: stageInterviewLink || null
              })
            });
            const moveBody = await moveRes.json().catch(() => ({}));
            if (!moveRes.ok) {
              setSaving(false);
              alert(moveBody?.error || 'That interview was not moved.');
              return;
            }
          } catch (e: any) {
            setSaving(false);
            alert(e?.message || 'That interview was not moved.');
            return;
          }

          setInterviews(interviews.map((i: any) => (i.id === existingId ? moved : i)));
          updatedPipeline[stageIdx].interviewDate = stageInterviewDate;
          updatedPipeline[stageIdx].interviewTime = stageInterviewTime;
          updatedPipeline[stageIdx].interviewScheduledTime = newInstant || undefined;
          updatedPipeline[stageIdx].interviewTimezone = adminZone;
          updatedPipeline[stageIdx].meetingLink = stageInterviewLink || updatedPipeline[stageIdx].meetingLink;
          updatedPipeline[stageIdx].rescheduleRequested = false;
          updatedPipeline[stageIdx].rescheduleReason = undefined;
          notifyBothPartiesOfInterview(moved, 'rescheduled');
        } else {

        // Scheduling for the first time, on the server.
        //
        // This used to build the row here, put it in local state and attach
        // it to `payload`, which is never sent. The stage recorded an
        // interviewId pointing at a row that was never written, the
        // candidate was never told, and the interview vanished on reload.
        // The route also checks the slot is not in the past and does not
        // clash with anything already in either diary, which the browser
        // version did not.
        try {
          const ivRes = await apiFetch('/api/interviews/schedule', {
            method: 'POST',
            body: JSON.stringify({
              talentId: selectedTalent.id,
              talentName: selectedTalent.name,
              talentTimezone: (selectedTalent as any).timezone || null,
              date: stageInterviewDate,
              time: stageInterviewTime,
              timezone: adminZone,
              meetingLink: stageInterviewLink || null
            })
          });
          const ivBody = await ivRes.json().catch(() => ({}));
          if (!ivRes.ok) {
            setSaving(false);
            alert(ivBody?.error || 'That interview was not scheduled.');
            return;
          }

          const interview = ivBody.interview || {};
          updatedPipeline[stageIdx].interviewScheduledTime = newInstant || undefined;
          updatedPipeline[stageIdx].interviewTimezone = adminZone;
          updatedPipeline[stageIdx].interviewId = interview.id;
          // Store these on the stage record so the waiting UI can display them
          updatedPipeline[stageIdx].interviewDate = stageInterviewDate;
          updatedPipeline[stageIdx].interviewTime = stageInterviewTime;
          updatedPipeline[stageIdx].meetingLink = stageInterviewLink;
          updatedPipeline[stageIdx].rescheduleRequested = false;
          updatedPipeline[stageIdx].rescheduleReason = undefined;

          setInterviews([...interviews.filter((i: any) => i.id !== interview.id), {
            id: interview.id,
            talentId: selectedTalent.id,
            talentName: selectedTalent.name,
            clientName: 'Kongila Vetting Panel',
            title: interview.title || `Behavioural Interview: ${selectedTalent.name}`,
            date: stageInterviewDate,
            time: stageInterviewTime,
            scheduledTime: interview.scheduled_time || newInstant,
            scheduledTimezone: adminZone,
            talentTimezone: (selectedTalent as any).timezone || null,
            // The route writes Proposed, not Scheduled: a candidate is asked,
            // not told. Reflecting what was stored rather than what this
            // screen used to assume.
            status: 'Proposed',
            meetingLink: stageInterviewLink,
            createdAt: timestamp
          }]);
        } catch (e: any) {
          setSaving(false);
          alert(e?.message || 'That interview was not scheduled.');
          return;
        }
        }
      }
      if (stageIdx === 5 && stageTaskTitle) {
        // Assign the work simulation on the server.
        //
        // There was no table, no service and no route for this. The task was
        // built here, put into local state and attached to `payload`, which
        // is never sent — so stage 6, a fifth of the composite grade,
        // recorded a taskId pointing at nothing, the candidate was never
        // shown a task, and it was gone on the next reload. The table
        // arrives with 2026-11-10b_work_simulation_tasks.sql.
        try {
          const taskRes = await apiFetch('/api/work-simulation', {
            method: 'POST',
            body: JSON.stringify({
              action: 'assign',
              talentId: selectedTalent.id,
              title: stageTaskTitle,
              description: stageTaskDescription || null,
              submissionType: stageSubmissionType || 'file',
              deadline: stageDeadlineInput || null
            })
          });
          const taskBody = await taskRes.json().catch(() => ({}));
          if (!taskRes.ok) {
            setSaving(false);
            alert(taskBody?.error || 'That task was not assigned.');
            return;
          }

          updatedPipeline[stageIdx].taskId = taskBody.id;
          updatedPipeline[stageIdx].deadline = stageDeadlineInput || undefined;
          setWorkSimulationTasks([
            ...workSimulationTasks.filter((t: any) => t.id !== taskBody.id),
            {
              id: taskBody.id,
              talentId: selectedTalent.id,
              title: stageTaskTitle,
              description: stageTaskDescription,
              submissionType: stageSubmissionType,
              assignedAt: timestamp,
              deadline: taskBody.deadline || null,
              maxScore: taskBody.maxScore ?? 100,
              status: 'assigned'
            }
          ]);
        } catch (e: any) {
          setSaving(false);
          alert(e?.message || 'That task was not assigned.');
          return;
        }
      }
    }

    // Map stage score to talent's vettingScores field
    const stageConfig = VETTING_STAGES[stageIdx];
    let updatedVettingScores = { ...selectedTalent.vettingScores };
    if (stageConfig?.scoreKey && score !== undefined) {
      updatedVettingScores = { ...updatedVettingScores, [stageConfig.scoreKey]: score };
    }

    // Close the interview out once the stage is decided.
    //
    // This changed the status in local state only, so a finished vetting
    // interview stayed Scheduled in the database and went on showing as live
    // in every queue that reads the table. A failure here does not block the
    // stage decision, which is the thing that matters — it is reported and
    // the decision carries on.
    // Scoring a work simulation has to reach the task row.
    //
    // The score went onto the stage and nowhere else, so the task stayed
    // "submitted" for ever, markWorkSimulationTask was never called, and the
    // candidate was never told their work had been marked. Same shape as the
    // assessment marking fix: the stage decision is the pipeline's business,
    // the score is the task's.
    const markingTaskId = stageIdx === 5 ? currentPipeline[stageIdx]?.taskId : null;
    if ((decision === 'Proceed' || decision === 'Reject') && markingTaskId && Number.isFinite(Number(score))) {
      try {
        const markRes = await apiFetch('/api/work-simulation', {
          method: 'POST',
          body: JSON.stringify({
            action: 'mark',
            taskId: markingTaskId,
            score: Number(score),
            reviewerNotes: notes || null
          })
        });
        if (!markRes.ok) {
          const markBody = await markRes.json().catch(() => ({}));
          // Reported, not fatal: the stage decision still stands.
          console.error('[work simulation] mark failed:', markBody?.error);
          alert(`The stage was updated, but the task score was not saved: ${markBody?.error || 'unknown error'}`);
        }
      } catch (e: any) {
        console.error('[work simulation] mark failed:', e?.message);
      }
    }

    const closingInterviewId = currentPipeline[stageIdx]?.interviewId;
    if ((decision === 'Proceed' || decision === 'Reject') && closingInterviewId) {
      try {
        const closeRes = await apiFetch('/api/interviews/schedule', {
          method: 'POST',
          body: JSON.stringify({
            action: 'complete',
            interviewId: closingInterviewId,
            outcome: decision
          })
        });
        if (!closeRes.ok) {
          const closeBody = await closeRes.json().catch(() => ({}));
          console.error('[admin] interview not closed out:', closeBody?.error);
        }
      } catch (e) {
        console.error('[admin] interview not closed out', e);
      }
      setInterviews(interviews.map((iv: any) =>
        iv.id === closingInterviewId ? { ...iv, status: 'Completed', outcome: decision } : iv
      ));
    }

    // Determine new vettingStage name
    const nextInProgressIdx = updatedPipeline.findIndex(s => s.status === 'in_progress');
    const newVettingStage = nextInProgressIdx >= 0
      ? updatedPipeline[nextInProgressIdx].stageName
      : decision === 'Reject' ? 'Application Screening' : 'Final Review';

    const calculation = calculateCompositeVettingGrade(updatedVettingScores);

    // Final Review used to grant Vetted unconditionally, so a composite below
    // the Reject line still produced a deployable candidate. A candidate who
    // finishes the pipeline below grade is held at Review for a human to look
    // at, not quietly passed.
    const passedFinalReview = stageIdx === 6 && calculation.grade !== 'Reject';
    const newVettingStatus = decision === 'Reject'
      ? 'Review' as const
      : stageIdx === 6
        ? (passedFinalReview ? 'Vetted' as const : 'Review' as const)
        : selectedTalent.vettingStatus;

    if (stageIdx === 6 && !passedFinalReview) {
      alert(
        `${selectedTalent.name} finished vetting with a composite of ${calculation.score}%, ` +
        `which grades as Reject. The pipeline is complete but the candidate is held at ` +
        `Review rather than marked Vetted. Reopen a stage to re-assess, or reject.`
      );
    }

    const updatedTalent: any = {
      ...selectedTalent,
      vettingPipeline: updatedPipeline,
      vettingScores: updatedVettingScores,
      vettingStage: newVettingStage,
      vettingStatus: newVettingStatus,
      grade: calculation.grade,
    };

    // Persist the decision before changing the visible admin state. Previously
    // the panel optimistically moved to the next stage and only saved at the
    // end; a rejected API request left the screen claiming the interview was
    // complete even though the database still held the old pipeline.
    try {
      const res = await apiFetch('/api/vetting', {
        method: 'POST',
        body: JSON.stringify({
          action: 'pipeline',
          talentId: selectedTalent.id,
          pipeline: updatedPipeline,
          vettingStage: newVettingStage,
          vettingStatus: newVettingStatus,
          scores: updatedVettingScores,
          auditAction: `Stage Decision: ${VETTING_STAGES[stageIdx]?.name}`,
          auditDetails: `Decision: ${decision}. Score: ${score ?? 'none'}. Notes: ${notes || 'none'}.`
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(result?.error || 'That decision was not saved. Your interview scores are still here; try again.');
        setSaving(false);
        return;
      }
    } catch (e: any) {
      console.error('Failed to save stage decision', e);
      alert(e?.message || 'That decision was not saved. Your interview scores are still here; try again.');
      setSaving(false);
      return;
    }

    // Successful advancement notifications are emitted by the server only
    // after it confirms a real stage transition. Sending one here as well
    // caused duplicate emails, and this client only knew the stage just passed.
    // Rejections do not use the advancement path, so retain their notification.
    if (decision === 'Reject') {
      apiFetch('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({
          event: 'application_rejected',
          userIds: [selectedTalent.id],
          context: { stageName: VETTING_STAGES[stageIdx]?.name, reason: notes }
        })
      }).catch(e => console.error('Notification failed:', e));
    }

    const updatedTalents = talents.map(t => t.id === selectedTalent.id ? updatedTalent : t);
    const newAuditLog: AuditLog = {
      id: `audit_${Date.now()}`,
      actor: 'Admin Operator',
      action: `Stage Decision: ${VETTING_STAGES[stageIdx]?.name}`,
      details: `Decision: ${decision} | Score: ${score ?? 'N/A'} | Notes: "${notes}" | New Grade: ${calculation.grade} (${calculation.score}%)`,
      timestamp: new Date().toISOString(),
    };
    const newAgentLog: AgentLog = {
      id: `alog_${Date.now()}`,
      agentName: 'Compliance Agent',
      message: `${selectedTalent.name} — Stage ${stageIdx + 1} (${VETTING_STAGES[stageIdx]?.name}): ${decision}.`,
      timestamp: new Date().toISOString(),
      type: decision === 'Reject' ? 'error' : decision === 'Proceed' ? 'success' : 'warning',
    };

    // This candidate's grade or vetting status may have just changed, so
    // every request they appear on is rescored and, if they are no longer
    // eligible, they come off the shortlist. Matches used to be built once at
    // intake and never revisited, so a candidate rejected at vetting stayed
    // in front of the client indefinitely.
    let reconciledMatches = matches;
    const affectedRequestIds = Array.from(new Set(
      matches.filter(m => m.talentId === selectedTalent.id).map(m => m.requestId)
    ));
    for (const reqId of affectedRequestIds) {
      const req = requests.find(r => r.id === reqId);
      if (!req) continue;
      const result = reconcileMatchesForRequest(req, updatedTalents, reconciledMatches);
      reconciledMatches = result.matches as typeof matches;
      if (result.removed > 0 || result.rescored > 0) {
        console.info(
          `[matching] request ${reqId}: ${result.rescored} rescored, ${result.removed} removed, ${result.added} added`
        );
      }
    }
    setMatches(reconciledMatches);

    setTalents(updatedTalents);
    setSelectedTalent(updatedTalent as TalentProfile);
    setAuditLogs([newAuditLog, ...auditLogs]);
    setAgentLogs([newAgentLog, ...agentLogs]);
    setActiveVettingStageIdx(null);
    setStageNotesInput('');
    setStageScoreInput(undefined);
    setStageRubricScores({});
    setStageAssessmentId('');
    setStageInterviewDate('');
    setStageInterviewTime('');
    setStageInterviewLink('');
    setStageTaskTitle('');
    setStageSubmissionType('link');
    setStageTaskDescription('');
    setStageDeadlineInput('');
    setPendingRejection(null);
    setRejectionReasonInput('');

    setSaving(false);
  };

  /**
   * Approving or declining a reschedule, through the server.
   *
   * Both of these used to patch the interviews array in the browser and push
   * it through saveToDb. That route could not check for a clash at the new
   * time, told neither party, and moved only the wall-clock text while
   * leaving the stored timestamp on the original slot, so the two disagreed.
   */
  const decideRescheduleRequest = async (iv: any, approve: boolean) => {
    setSaving(true);
    try {
      const response = await apiFetch('/api/interviews/reschedule-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interviewId: iv.id,
          approve,
          scheduledTime: approve ? (iv.proposedTime || null) : null,
          date: approve ? (iv.proposedNewDate || null) : null,
          time: approve ? (iv.proposedNewTime || null) : null,
          timezone: iv.proposedTimezone || iv.scheduledTimezone || null
        })
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(payload?.error || `Could not apply that decision (${response.status}).`);
        return;
      }

      const updated = payload.interview;
      setInterviews(interviews.map((i: any) => i.id === iv.id ? {
        ...i,
        status: approve ? 'Rescheduled' : i.status,
        date: updated?.date || (approve ? iv.proposedNewDate : i.date),
        time: updated?.time || (approve ? iv.proposedNewTime : i.time),
        scheduledTime: updated?.scheduled_time || (approve ? iv.proposedTime : i.scheduledTime),
        scheduledTimezone: updated?.scheduled_timezone || (approve ? iv.proposedTimezone : i.scheduledTimezone),
        meetingLink: updated?.meeting_link || i.meetingLink,
        rescheduledFrom: updated?.rescheduled_from || i.rescheduledFrom,
        rescheduleRequested: updated?.reschedule_requested ?? false,
        rescheduleReason: updated?.reschedule_reason ?? undefined,
        proposedNewDate: updated?.proposed_new_date ?? undefined,
        proposedNewTime: updated?.proposed_new_time ?? undefined,
        proposedTime: updated?.proposed_time ?? undefined,
        proposedTimezone: updated?.proposed_timezone ?? undefined
      } : i));

      if (payload.warnings?.length) {
        console.warn('[admin] reschedule decision warnings:', payload.warnings);
      }

      // The interview row is the source of truth. Keep the pipeline's legacy
      // display fields in sync as well so older talent overview panels do not
      // continue showing the first invitation after this one is moved.
      if (iv.talentId) {
        const talent = talents.find((t: any) => t.id === iv.talentId);
        if (talent?.vettingPipeline) {
          const newPipeline = talent.vettingPipeline.map((stage: any) =>
            stage.interviewId === iv.id
              ? {
                  ...stage,
                  ...(approve ? {
                    interviewDate: updated?.date || iv.proposedNewDate || stage.interviewDate,
                    interviewTime: updated?.time || iv.proposedNewTime || stage.interviewTime,
                    interviewScheduledTime: updated?.scheduled_time || iv.proposedTime || stage.interviewScheduledTime,
                    interviewTimezone: updated?.scheduled_timezone || iv.proposedTimezone || iv.scheduledTimezone || stage.interviewTimezone,
                    meetingLink: updated?.meeting_link || iv.meetingLink || stage.meetingLink
                  } : {}),
                  rescheduleRequested: false,
                  rescheduleReason: undefined
                }
              : stage
          );
          const updatedTalent = { ...talent, vettingPipeline: newPipeline };
          const updatedTalents = talents.map((t: any) => (t.id === talent.id ? updatedTalent : t));
          setTalents(updatedTalents);
          if (selectedTalent?.id === talent.id) setSelectedTalent(updatedTalent as TalentProfile);
          const res = await apiFetch('/api/vetting', {
            method: 'POST',
            body: JSON.stringify({
              action: 'pipeline',
              talentId: talent.id,
              pipeline: newPipeline,
              auditAction: 'Clear Reschedule Flag',
              auditDetails: `Reschedule flag cleared on interview ${iv.id}.`
            })
          });
          if (!res.ok) {
            const detail = await res.json().catch(() => ({}));
            console.error('[vetting] pipeline not saved:', detail?.error);
          }
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleGlobalApproveReschedule = (iv: any) => decideRescheduleRequest(iv, true);
  const handleGlobalRejectReschedule = (iv: any) => decideRescheduleRequest(iv, false);

  /**
   * Operations answers a client's interview request.
   *
   * Neither of these existed. A client's request went straight to the
   * candidate, so by the time it appeared on this board the candidate had
   * already been asked, and a request operations did not want to put forward
   * could only be left sitting with nobody telling the client why.
   *
   * Sending may move the time — that is usually the point of the review — so
   * the route re-checks both diaries before it goes out.
   */
  const answerInterviewRequest = async (
    iv: any,
    action: 'send' | 'decline',
    extra: {
      scheduledTime?: string;
      date?: string;
      time?: string;
      timezone?: string;
      meetingLink?: string;
      note?: string;
      reason?: string;
    } = {}
  ) => {
    if (saving) return;
    setSaving(true);
    try {
      const response = await apiFetch('/api/interviews/send-to-talent', {
        method: 'POST',
        body: JSON.stringify({ interviewId: iv.id, action, ...extra })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `That was not saved (${response.status}).`);

      setInterviews((current: any[]) => current.map((row: any) =>
        String(row.id) === String(iv.id)
          ? {
              ...row,
              status: payload.interview?.status || row.status,
              date: payload.interview?.date || row.date,
              time: payload.interview?.time || row.time,
              scheduledTime: payload.interview?.scheduled_time || row.scheduledTime,
              meetingLink: payload.interview?.meeting_link ?? row.meetingLink
            }
          : row
      ));
      // Shown, not logged. Every notification in the product reports a
      // failure as a warning on an action that otherwise succeeded — an
      // unverified sending domain, an address with no account behind it —
      // and every caller dropped them into the console. So an invitation
      // that was never emailed looked exactly like one that was, and the
      // only way to find out was to ask the candidate.
      if (payload.warnings?.length) {
        console.warn('[interviews]', payload.warnings.join(' '));
        alert(`Saved, but:\n\n${payload.warnings.join('\n')}`);
      }
    } catch (error: any) {
      console.error('[admin] interview request decision failed:', error);
      alert(error?.message || 'That was not saved.');
    } finally {
      setSaving(false);
    }
  };

  /**
   * Opening the review panel, rather than a browser prompt.
   *
   * This was `window.prompt` for a joining link. The one decision that
   * actually matters at this step — which of the times the client offered to
   * put to the candidate — could not be made at all: the first choice went
   * out and the backups sat in a note nobody read. A prompt also cannot show
   * what the client asked for, so the operator was answering a request they
   * could not see.
   */
  const handleSendInterviewToTalent = (iv: any) => {
    const slots: string[] = Array.isArray(iv.proposedSlots) && iv.proposedSlots.length > 0
      ? iv.proposedSlots
      : [iv.scheduledTime].filter(Boolean);
    setSendInterviewTarget({
      interview: iv,
      slots,
      chosenSlot: slots[0] || '',
      meetingLink: iv.meetingLink || '',
      note: ''
    });
  };

  const submitSendInterviewToTalent = async () => {
    if (!sendInterviewTarget) return;
    const { interview, chosenSlot, meetingLink, note } = sendInterviewTarget;
    await answerInterviewRequest(interview, 'send', {
      scheduledTime: chosenSlot || undefined,
      meetingLink: meetingLink.trim() || undefined,
      note: note.trim() || undefined
    });
    setSendInterviewTarget(null);
  };

  /**
   * Operations records whether an interview actually took place.
   *
   * Nothing did this. The only thing that ever set an interview to Completed
   * was a client opening the rating modal, and the client's next decision —
   * offer, or not a fit — is only offered once the interview is known to be
   * over. So an interview nobody rated left the hire with nowhere to go, and
   * the candidate heard nothing either.
   */
  const recordInterviewOutcome = async (iv: any, held: boolean) => {
    if (saving) return;
    const outcome = held
      ? window.prompt(
          'Your read on the interview — Proceed to Hire, No Fit or Hold. Leave blank if the client has not said yet.',
          ''
        )
      : window.prompt('What happened? The client and the candidate are both told.', '');
    if (outcome === null) return;

    setSaving(true);
    try {
      const response = await apiFetch('/api/interviews/schedule', {
        method: 'POST',
        body: JSON.stringify({
          action: 'complete',
          interviewId: iv.id,
          held,
          outcome: held ? (outcome.trim() || undefined) : undefined,
          note: held ? undefined : (outcome.trim() || undefined)
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `That was not saved (${response.status}).`);

      setInterviews((current: any[]) => current.map((row: any) =>
        String(row.id) === String(iv.id)
          ? { ...row, status: payload.interview?.status || row.status, outcome: payload.interview?.outcome }
          : row
      ));
      if (payload.warnings?.length) {
        console.warn('[interviews]', payload.warnings.join(' '));
        alert(`Saved, but:\n\n${payload.warnings.join('\n')}`);
      }
    } catch (error: any) {
      console.error('[admin] interview outcome failed:', error);
      alert(error?.message || 'That was not saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeclineInterviewRequest = async (iv: any) => {
    const reason = window.prompt('Why is this request not going forward? The client will be told.');
    if (reason === null) return;
    await answerInterviewRequest(iv, 'decline', { reason: reason.trim() });
  };

  const handleRejectReschedule = async () => {
    if (!selectedTalent) return;
    setSaving(true);
    const currentPipeline = [...(selectedTalent.vettingPipeline || [])];
    if (currentPipeline[2]) {
      currentPipeline[2].rescheduleRequested = false;
      currentPipeline[2].rescheduleReason = undefined;
    }
    
    const updatedTalent = { ...selectedTalent, vettingPipeline: currentPipeline };
    const updatedTalents = talents.map(t => t.id === selectedTalent.id ? updatedTalent : t);
    
    setTalents(updatedTalents);
    setSelectedTalent(updatedTalent as TalentProfile);

    try {
      const res = await apiFetch('/api/vetting', {
        method: 'POST',
        body: JSON.stringify({
          action: 'pipeline',
          talentId: selectedTalent.id,
          pipeline: currentPipeline,
          auditAction: 'Reject Reschedule Request',
          auditDetails: `Reschedule request declined for ${selectedTalent.name}.`
        })
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}));
        alert(detail?.error || 'That decision was not saved.');
      }
    } catch (e: any) {
      console.error('Failed to save pipeline', e);
      alert(e?.message || 'That decision was not saved.');
    }

    setSaving(false);
  };

  const handleReAssess = async (stageIdx: number) => {
    if (!selectedTalent || saving) return;
    setSaving(true);
    
    // Reset the target stage to in_progress, and all subsequent stages to pending.
    const updatedPipeline = (selectedTalent.vettingPipeline || []).map((s, idx) => {
      if (idx === stageIdx) return { ...s, status: 'in_progress', completedAt: undefined, decision: undefined };
      return s;
    });

    // Update vetting stage name based on the re-opened stage
    const newVettingStage = updatedPipeline[stageIdx].stageName;

    const updatedTalent: any = {
      ...selectedTalent,
      vettingPipeline: updatedPipeline,
      vettingStage: newVettingStage,
    };
    const updatedTalents = talents.map(t => t.id === selectedTalent.id ? updatedTalent : t);
    
    setTalents(updatedTalents);
    setSelectedTalent(updatedTalent as TalentProfile);

    // Through the server. This used to post the whole talents array and an
    // audit entry attributed to 'Ops Lead' through /api/db.
    try {
      const res = await apiFetch('/api/vetting', {
        method: 'POST',
        body: JSON.stringify({
          action: 'pipeline',
          talentId: selectedTalent.id,
          pipeline: updatedPipeline,
          vettingStage: newVettingStage,
          auditAction: `Re-assess Stage ${stageIdx + 1}`,
          auditDetails: `Reopened stage ${stageIdx + 1} for ${selectedTalent.name}.`
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(result?.error || 'That stage was not reopened.');
        setSaving(false);
        return;
      }
    } catch (e: any) {
      console.error('Failed to reopen stage', e);
      alert(e?.message || 'That stage was not reopened.');
    }

    setSaving(false);
  };

  /**
   * Saving the marks for a submitted assessment.
   *
   * This was `alert("Grading submitted!")` and closing the modal. The scores
   * an operator typed against each written answer went nowhere: not to the
   * server, not to local state, nowhere. A candidate whose assessment had any
   * question that was not multiple choice could not be given a result, and
   * the vetting stage behind it had no score to advance on.
   */
  const handleSubmitGrading = async (e: React.FormEvent) => {
    e.preventDefault();
    const result: any = selectedAssessmentResultForReview;
    if (!result) return;

    setSaving(true);
    try {
      const res = await apiFetch('/api/assessments/mark', {
        method: 'POST',
        body: JSON.stringify({
          resultId: result.id,
          marks: gradingScores,
          reviewerNotes: gradingNotes || undefined
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(body?.error || 'Those marks were not saved.');
        return;
      }

      // Put the server's figures back into the list, so the screen behind the
      // modal shows the result that was actually stored rather than waiting
      // for a reload.
      setAssessmentResults((prev: any[]) => prev.map((r: any) => (
        r.id === result.id
          ? {
              ...r,
              score: body.score,
              autoScore: body.autoEarned,
              manualScore: body.manualEarned,
              maxScore: body.autoMax + body.manualMax,
              passed: body.passed,
              needsReview: !body.isFullyMarked,
              subjectiveScores: gradingScores,
              reviewerNotes: gradingNotes || r.reviewerNotes
            }
          : r
      )));

      if (body.isFullyMarked) {
        alert(
          `Marked. ${body.autoEarned + body.manualEarned} of ${body.autoMax + body.manualMax} marks `
          + `— ${body.score}%${body.passed === null ? '' : body.passed ? ', a pass' : ', below the pass mark'}.`
        );
        setShowGradingModal(false);
      } else {
        // Partial marking is allowed; say what is left rather than implying
        // the candidate has a final result.
        alert(
          `Saved. ${body.unmarked.length} answer${body.unmarked.length === 1 ? '' : 's'} still to mark, `
          + `so this stays in the review queue. Running total ${body.score}%.`
        );
      }
    } catch (err: any) {
      alert(err?.message || 'Those marks were not saved.');
    } finally {
      setSaving(false);
    }
  };

  // Matching
  const handlePushMatch = async (matchId: string) => {
    const targetMatch = matches.find(m => m.id === matchId);
    if (!targetMatch) return;
    
    // Check compliance
    const pendingDocs = documents.filter((d: any) => d.isMandatory && !d.isHidden && !d.userId && (!d.signedByTalentIds || !d.signedByTalentIds.includes(targetMatch.talentId)));
    if (pendingDocs.length > 0) {
      alert(`Cannot push this match. The candidate has ${pendingDocs.length} pending mandatory compliance document(s) to sign.`);
      return;
    }

    const talentName = talents.find(t => t.id === targetMatch.talentId)?.name || 'Contractor';

    // Through the matching route, which writes the match as 'proposed',
    // moves the request and tells the client. This used to set the status
    // to 'Shortlisted' in title case, which matches_status_check does not
    // allow, and post the whole database through /api/db: the candidate's
    // notification went to a table that denies browser writes, and the
    // client id fell back to the literal string 'usr_horizon'.
    try {
      const res = await apiFetch('/api/matching/submit', {
        method: 'POST',
        body: JSON.stringify({
          requestId: targetMatch.requestId,
          candidates: [{
            talentId: targetMatch.talentId,
            score: (targetMatch as any).score,
            breakdown: (targetMatch as any).breakdown
          }]
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(result?.error || `${talentName} was not pushed to the client.`);
        return;
      }

      setMatches(matches.map(m => m.id === matchId ? { ...m, status: 'proposed' as any } : m));
      if (result.warnings?.length) console.warn('[matching]', result.warnings.join(' '));
      alert(`${talentName} is now in front of the client.`);
    } catch (e: any) {
      console.error('Failed to push match', e);
      alert(e?.message || `${talentName} was not pushed to the client.`);
    }
  };

  const handleRecordResult = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = { type: 'result', ...resultForm, score: Number(resultForm.score) };
    try {
      const res = await apiFetch('/api/assessments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (res.ok) {
        setShowResultModal(false);
        setResultForm({ assessmentId: '', talentId: '', score: '', passed: true });
        await syncFromDb();
      }
    } catch (e) { console.error(e); }
    setSaving(false);
  };

  const handleArchiveAssessment = async (assessmentId: string) => {
    try {
      await apiFetch('/api/assessments', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: assessmentId, status: 'archived' }) });
      await syncFromDb();
    } catch (e) { console.error(e); }
  };

  // Support
  const handleSupportReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !supportReply.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/support', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'message', ticketId: selectedTicket.id, senderName: 'Admin Support', senderRole: 'Support', text: supportReply }) });
      if (res.ok) {
        setSupportReply('');
        await syncFromDb();
      }
    } catch (e) { console.error(e); }
    setSaving(false);
  };

  const handleUpdateTicketStatus = async (ticketId: string, newStatus: string) => {
    try {
      const res = await apiFetch('/api/support', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: ticketId, status: newStatus }) });
      if (res.ok) {
        await syncFromDb();
        if (selectedTicket?.id === ticketId) setSelectedTicket({ ...selectedTicket, status: newStatus });
      }
    } catch (e) { console.error(e); }
  };

  const handleShortlistCandidate = async (talentId: string) => {
    if (!selectedRequest) return;
    const exists = matches.some(m => m.requestId === selectedRequest.id && m.talentId === talentId);
    if (exists) { alert('Candidate is already shortlisted for this request.'); return; }
    
    // Check compliance
    const pendingDocs = documents.filter((d: any) => d.isMandatory && !d.isHidden && !d.userId && (!d.signedByTalentIds || !d.signedByTalentIds.includes(talentId)));
    if (pendingDocs.length > 0) {
      alert(`Cannot shortlist this candidate. They have ${pendingDocs.length} pending mandatory compliance document(s) to sign.`);
      return;
    }

    const talent = talents.find(t => t.id === talentId);
    if (!talent) return;

    // A candidate who has changed something material since being vetted is
    // not shortlistable until an operator has looked again.
    if ((talent as any).requiresReReview) {
      alert(`${talent.name} has edited their profile since being vetted and is flagged for re-review. Clear the flag before shortlisting them.`);
      return;
    }
    // Was a random number between 84 and 98, with random breakdown bars to
    // match, shown to the client as a match score. It is now the real score
    // from the one scoring function, the same number automatic matching and
    // the matching screen produce.
    const { score: matchScore, breakdown: matchBreakdown } = calculateMatchScore(talent, selectedRequest);
    const newMatch: Match = {
      id: `match_${selectedRequest.id}_${talentId}`,
      requestId: selectedRequest.id,
      talentId,
      score: matchScore,
      breakdown: matchBreakdown,
      status: 'Shortlisted'
    };
    // Through the matching route. This built a match with status
    // 'Shortlisted' in title case, which matches_status_check does not
    // allow, and posted the whole database through /api/db: the client's
    // notification went to a table that denies browser writes, and the
    // client id fell back to the literal string 'usr_horizon'. The route
    // writes the match as 'proposed', which is what operations submitting
    // a candidate means, and tells the client.
    try {
      const res = await apiFetch('/api/matching/submit', {
        method: 'POST',
        body: JSON.stringify({
          requestId: selectedRequest.id,
          candidates: [{ talentId, score: matchScore, breakdown: matchBreakdown }]
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(result?.error || `${talent.name} was not shortlisted.`);
        return;
      }
      setMatches([...matches, ...(result.matches || [])]);
      if (result.warnings?.length) console.warn('[matching]', result.warnings.join(' '));
    } catch (e: any) {
      console.error('Failed to shortlist candidate', e);
      alert(e?.message || `${talent.name} was not shortlisted.`);
      return;
    }

    alert(`${talent.name} has been shortlisted successfully.`);
  };

  const handleAcceptInterviewRequest = async (matchId: string) => {
    const match = matches.find(m => m.id === matchId);
    if (!match || !selectedRequest) return;
    const talent = talents.find(t => t.id === match.talentId);
    if (!talent) return;
    const proposedDate = (match as any).requestedDate || new Date().toISOString().split('T')[0];
    const proposedTime = (match as any).requestedTime || '10:00';
    const adminZone = viewerTimeZone();
    const interviewResponse = await apiFetch('/api/interviews', {
      method: 'POST',
      body: JSON.stringify({
        requestId: selectedRequest.id,
        matchId: match.id,
        talentId: match.talentId,
        clientId: selectedRequest.clientId,
        talentName: talent.name,
        talentAvatar: talent.avatar || null,
        clientName: selectedRequest.clientName || null,
        title: `${selectedRequest.serviceType} - Interview with ${talent.name}`,
        date: proposedDate,
        time: proposedTime,
        timezone: adminZone,
        talentTimezone: (talent as any).timezone || null,
        meetingLink: null,
        notes: (match as any).requestedNotes || null
      })
    });
    const interviewBody = await interviewResponse.json().catch(() => ({}));
    if (!interviewResponse.ok || !interviewBody.interview) {
      alert(`Failed to schedule interview: ${interviewBody.error || interviewResponse.status}`);
      return;
    }
    setMatches(matches.map(m => m.id === matchId ? { ...m, status: 'Interview Scheduled' as const } : m));
    setInterviews([interviewBody.interview, ...interviews]);
    await persistTalentRequestStatus(selectedRequest.id, 'Client Interview', selectedRequest);
    alert(`Interview with ${talent.name} scheduled successfully.`);
    return;
  };

  const handleApproveRehire = async (rehireId: string) => {
    const rehire = rehireRequests.find(r => r.id === rehireId);
    if (!rehire) return;

    // Through the contract route. This used to mint a contract in the
    // browser with an id from a timestamp, a salary defaulting to 12400 and
    // status 'Signed', which contracts_status_check does not allow, then
    // post the whole database through /api/db. The contract was refused by
    // Postgres and the client's notification went to a table that denies
    // browser writes, so approving a re-hire did nothing at all.
    try {
      const res = await apiFetch('/api/contracts/status', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          talentId: rehire.talentId,
          clientId: rehire.clientId,
          serviceType: rehire.role,
          rateType: 'Monthly',
          rateAmount: rehire.proposedRate,
          startDate: rehire.proposedStartDate
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(result?.error || `The re-hire for ${rehire.talentName} was not approved.`);
        return;
      }

      setContracts([...contracts, result]);
      setRehireRequests(rehireRequests.map(r =>
        r.id === rehireId ? { ...r, status: 'Approved' as const } : r));

      // The request behind the re-hire moves on with it.
      await persistTalentRequestStatus(rehire.id, 'Onboarding');

      alert(`Re-hire for ${rehire.talentName} approved. The contract is drafted and waiting for signature.`);
    } catch (e: any) {
      console.error('Failed to approve re-hire', e);
      alert(e?.message || `The re-hire for ${rehire.talentName} was not approved.`);
    }
  };

  const handleUpdateRequestStatus = async (requestId: string, newStatus: string) => {
    const targetRequest = requests.find(r => r.id === requestId);
    if (!targetRequest) return;
    // The server decides whether this move is allowed and writes it. The
    // local collections are only updated once it has.
    const landed = await persistTalentRequestStatus(requestId, newStatus);
    if (!landed) return;

    const normalizedStatus = coerceRequestStatus(newStatus);
    updateRequestCollections(requestId, normalizedStatus, targetRequest);

    // The whole-database save that used to follow is gone. The status was
    // already written by the route above, which also records the audit
    // entry against the administrator who made the change; this posted the
    // browser's copy of every talent, request, match and contract back
    // through /api/db on top of it, with the audit entry attributed to
    // 'Admin Operator'.
  };

  // ─── HELPERS ─────────────────────────────────────────────────────────────────

  const getTalentForUser = (userId: string) => talents.find(t => t.id === userId);
  const getOrgForUser = (userId: string) => {
    const profile = clientProfiles.find(p => p.userId === userId);
    if (!profile) return null;
    return organizations.find(o => o.id === profile.organizationId);
  };

  const filteredTalents = talents.filter(t => 
    (talentFilter === 'All' || t.vettingStatus === talentFilter) &&
    (t.name.toLowerCase().includes(talentSearchQuery.toLowerCase()) || 
     t.title?.toLowerCase().includes(talentSearchQuery.toLowerCase()) ||
     t.tags?.some(tag => tag.toLowerCase().includes(talentSearchQuery.toLowerCase())))
  );

  const filteredRequests = requests.filter(r => 
    (requestFilter === 'All' || r.status === requestFilter) &&
    (r.serviceType?.toLowerCase().includes(requestSearchQuery.toLowerCase()) ||
     // Search the title as well as the description. An operator looking for
     // "Atlas Migration" was searching a field that request never filled in.
     requestTitle(r as any).toLowerCase().includes(requestSearchQuery.toLowerCase()) ||
     r.roleDescription?.toLowerCase().includes(requestSearchQuery.toLowerCase()) ||
     r.clientName?.toLowerCase().includes(requestSearchQuery.toLowerCase()))
  );

  const filteredOrganizations = organizations.filter(org => 
    org.name.toLowerCase().includes(clientSearchQuery.toLowerCase())
  );
  const filteredTickets = supportTickets.filter(t => {
    const matchStatus = ticketFilter === 'All' || t.status === ticketFilter;
    const matchPriority = priorityFilter === 'All' || t.priority === priorityFilter;
    return matchStatus && matchPriority;
  });
  const filteredContracts = contractFilter === 'All' ? contracts : contracts.filter(c => c.status === contractFilter);
  const filteredDocs = docFilter === 'All' ? documents : documents.filter(d => d.status === docFilter);

  const clientUsers = users.filter(u => u.role === 'client');
  const talentUsers = users.filter(u => u.role === 'talent');
  const ticketSource = (ticket: SupportTicket) => {
    if (ticket.clientId) {
      const client = users.find((u: any) => u.id === ticket.clientId);
      return `Client${client?.name ? ` · ${client.name}` : ''}`;
    }
    if (ticket.talentId) {
      const talent = talents.find((t: any) => t.id === ticket.talentId);
      return `Talent${talent?.name ? ` · ${talent.name}` : ''}`;
    }
    return 'Unknown source';
  };

  // ─── RENDER ──────────────────────────────────────────────────────────────────

  const statusColor = (status: string) => {
    const map: Record<string, string> = { 'Signed': '#10B981', 'Draft': '#6B7A99', 'Active': '#10B981', 'Open': '#3D7FFF', 'In Progress': '#F59E0B', 'Resolved': '#10B981', 'Closed': '#6B7A99', 'Scheduled': '#2563EB', 'Rescheduled': '#7C3AED', 'Completed': '#10B981', 'Cancelled': '#EF4444', 'Urgent': '#EF4444', 'High': '#F59E0B', 'Medium': '#3D7FFF', 'Low': '#10B981', 'pending_signature': '#F59E0B', 'signed': '#10B981', 'verified': '#0047CC', 'vetted': '#10B981', 'under_review': '#F59E0B' };
    return map[status] || '#6B7A99';
  };
  const statusBg = (status: string) => {
    const c = statusColor(status);
    return `${c}18`;
  };

  // Payroll hooks must run before the loading guard below on every render.
  const [payrollPeriod, setPayrollPeriod] = useState(() => {
    const now = new Date();
    const month = now.getUTCMonth();
    return month === 0
      ? `${now.getUTCFullYear() - 1}-12`
      : `${now.getUTCFullYear()}-${String(month).padStart(2, '0')}`;
  });
  const [payrollRun, setPayrollRun] = useState<any>(null);
  const [payrollBusy, setPayrollBusy] = useState(false);
  const [payrollError, setPayrollError] = useState<string | null>(null);
  const [payrollNotice, setPayrollNotice] = useState<string | null>(null);

  const loadPayroll = async (period: string) => {
    setPayrollBusy(true);
    setPayrollError(null);
    try {
      const res = await apiFetch(`/api/payroll?period=${encodeURIComponent(period)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setPayrollError(body.error || 'Could not load the run.'); return; }
      setPayrollRun(body);
    } catch (e: any) {
      setPayrollError(e?.message || 'Could not load the run.');
    } finally {
      setPayrollBusy(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'payroll') loadPayroll(payrollPeriod);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, payrollPeriod]);

  // Never hide the sign-in screen behind the data loader. If there is no
  // verified session, the user must be able to authenticate even when an API
  // request is slow or unavailable.
  if (authChecking || (isAuthenticated && loading && !dataReady)) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--bg-primary)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '32px', marginBottom: '12px', animation: 'spin 1s linear infinite', display: 'inline-block' }}>⚙️</div>
        <KongilaLoader text="Loading Admin Console..." />
        </div>
      </div>
    );
  }

  // ── PAYROLL ────────────────────────────────────────────────────────────────
  //
  // This replaces the workflow orchestration tab, which drove
  // `/api/workflows`: a mock hardcoded to fail every talent_onboarding run
  // at step 3 with "Network timeout contacting WhatsApp API". It
  // orchestrated Remotan, which is not in this launch, and the failures it
  // showed operators were invented.

  const runPayrollAction = async (action: 'generate' | 'approve') => {
    setPayrollBusy(true);
    setPayrollError(null);
    setPayrollNotice(null);
    try {
      const res = await apiFetch('/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, period: payrollPeriod })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setPayrollError(body.error || 'The action failed.'); return; }

      setPayrollNotice([body.summary, ...(body.warnings || [])].filter(Boolean).join(' '));
      await loadPayroll(payrollPeriod);
    } catch (e: any) {
      setPayrollError(e?.message || 'The action failed.');
    } finally {
      setPayrollBusy(false);
    }
  };

  const renderPayrollTab = () => {
    const run = payrollRun;
    const money = (amount: number, currency = run?.currency || 'USD') =>
      `${currency === 'MIXED' ? '' : currency + ' '}${Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Payroll</h1>
            <p className="page-subtitle">
              Monthly run for managed and outsourced contracts. Placement and project
              engagements are not paid here: a placement candidate is employed by the
              client, and a project is paid against its project fee.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
            <input
              type="month"
              value={payrollPeriod}
              onChange={e => setPayrollPeriod(e.target.value)}
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-glass)', background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            />
            <button onClick={() => runPayrollAction('generate')} disabled={payrollBusy} className="btn-secondary">
              {payrollBusy ? 'Working...' : run ? 'Regenerate' : 'Generate'}
            </button>
            {run?.status === 'draft' && (
              <button onClick={() => runPayrollAction('approve')} disabled={payrollBusy} className="btn-primary">Approve run</button>
            )}
            {run && run.status !== 'draft' && (
              <a href={`/api/payroll?period=${encodeURIComponent(payrollPeriod)}&view=export`} className="btn-secondary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Export CSV</a>
            )}
          </div>
        </div>

        {payrollError && (
          <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', fontSize: '13px' }}>{payrollError}</div>
        )}
        {payrollNotice && (
          <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', color: '#0C4A6E', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', fontSize: '13px' }}>{payrollNotice}</div>
        )}

        {!run ? (
          <GlassCard>
            <p style={{ color: 'var(--text-secondary)', fontSize: '14px', margin: 0 }}>
              No run exists for {payrollPeriod}. Generate one to see who is owed what.
            </p>
          </GlassCard>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
              {[
                { label: 'Status', value: run.status },
                { label: 'People', value: String(run.entryCount ?? run.entries.length) },
                { label: 'Gross', value: money(run.totalGross) },
                { label: 'Commission', value: money(run.totalCommission) },
                { label: 'Net to pay', value: money(run.totalNet) }
              ].map(tile => (
                <GlassCard key={tile.label}>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{tile.label}</div>
                  <div style={{ fontSize: '22px', fontWeight: 700 }}>{tile.value}</div>
                </GlassCard>
              ))}
            </div>

            {run.currency === 'MIXED' && (
              <div style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#92400E', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', fontSize: '13px' }}>
                This run spans more than one currency, so the totals above are a sum of
                different units. Check each entry before paying.
              </div>
            )}

            {run.skipped?.length > 0 && (
              <GlassCard style={{ marginBottom: '24px' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '12px', color: '#B45309' }}>
                  Left out of this run ({run.skipped.length})
                </h3>
                <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                  {run.skipped.map((entry: any, index: number) => (
                    <li key={index} style={{ marginBottom: '6px' }}>
                      <strong>{entry.talentName || entry.contractId}</strong>: {entry.reason}
                    </li>
                  ))}
                </ul>
              </GlassCard>
            )}

            <GlassCard>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-glass)', color: 'var(--text-secondary)' }}>
                      <th style={{ padding: '10px 8px' }}>Talent</th>
                      <th style={{ padding: '10px 8px' }}>Client</th>
                      <th style={{ padding: '10px 8px' }}>Rate</th>
                      <th style={{ padding: '10px 8px' }}>Days</th>
                      <th style={{ padding: '10px 8px' }}>Gross</th>
                      <th style={{ padding: '10px 8px' }}>Commission</th>
                      <th style={{ padding: '10px 8px' }}>Net</th>
                      <th style={{ padding: '10px 8px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.entries.map((entry: any) => (
                      <tr key={entry.id} style={{ borderBottom: '1px solid var(--border-glass)', opacity: entry.status === 'on_hold' ? 0.65 : 1 }}>
                        <td style={{ padding: '10px 8px', fontWeight: 600 }}>{entry.talentName}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>{entry.clientName || '—'}</td>
                        <td style={{ padding: '10px 8px' }}>{money(entry.monthlyRate, entry.currency)}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>
                          {entry.daysWorked}/{entry.daysInPeriod}
                          {entry.daysWorked !== entry.daysInPeriod && (
                            <span style={{ color: '#B45309', marginLeft: '4px' }}>prorated</span>
                          )}
                        </td>
                        <td style={{ padding: '10px 8px' }}>{money(entry.grossAmount, entry.currency)}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>
                          {money(entry.commissionAmount, entry.currency)}
                          <span style={{ fontSize: '11px', marginLeft: '4px' }}>
                            ({(Number(entry.commissionPct) * 100).toFixed(2).replace(/\.00$/, '')}%)
                          </span>
                        </td>
                        <td style={{ padding: '10px 8px', fontWeight: 700 }}>{money(entry.netAmount, entry.currency)}</td>
                        <td style={{ padding: '10px 8px' }}>
                          {entry.status}
                          {entry.holdReason && (
                            <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', maxWidth: '260px' }}>{entry.holdReason}</div>
                          )}
                          {entry.failureReason && (
                            <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px' }}>{entry.failureReason}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {run.entries.length === 0 && (
                      <tr><td colSpan={8} style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>Nobody is owed anything for {payrollPeriod}.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          </>
        )}
      </div>
    );
  };

  const renderTab = () => {
    switch (activeTab) {

      // ── OFFER QUEUE ────────────────────────────────────────────────────────
      case 'offers': return (
        <div>
          <div className="page-header">
            <div>
              <h1 className="page-title">Offer Queue</h1>
              <p className="page-subtitle">
                Offers from clients, through Kongila's approval to the candidate, and on to the
                contract. An accepted offer is where its contract is prepared.
              </p>
            </div>
            <button onClick={loadOffers} className="btn-secondary">
              {offersLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {offers.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: '#64748B' }}>
              {offersLoading ? 'Loading offers...' : 'No offers waiting. Submitted offers appear here.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {offers.map((offer: any) => (
                <div key={offer.id} style={{
                  background: '#fff',
                  border: offer.isOverdue ? '1px solid rgba(185,28,28,0.4)' : '1px solid rgba(15,23,42,0.1)',
                  borderRadius: '14px',
                  padding: '18px 20px'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '15px', color: '#0F172A' }}>
                        {offer.talentName} for {offer.role_title}
                      </div>
                      <div style={{ fontSize: '13px', color: '#475569', marginTop: '4px' }}>
                        {offer.clientName} · {offer.service_type} · ${Number(offer.proposed_rate_usd || 0).toLocaleString()}
                        {offer.payment_period === 'weekly' ? ' per week' : ' per month'}
                      </div>
                      {offer.client_note_to_admin && (
                        <div style={{ fontSize: '12px', color: '#64748B', marginTop: '6px', fontStyle: 'italic' }}>
                          Client note: {offer.client_note_to_admin}
                        </div>
                      )}
                      {offer.talent_response_deadline && (
                        <div style={{ fontSize: '12px', marginTop: '6px', fontWeight: 700, color: offer.isOverdue ? '#B91C1C' : '#64748B' }}>
                          {offer.isOverdue ? 'Response overdue since ' : 'Candidate must respond by '}
                          {new Date(offer.talent_response_deadline).toLocaleDateString()}
                        </div>
                      )}
                    </div>
                    <div style={{ fontSize: '12px', fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
                      {String(offer.status).replace(/_/g, ' ')}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap' }}>
                    {['submitted', 'revision_requested'].includes(offer.status) && (
                      <button onClick={() => decideOffer(offer.id, 'approve')} className="btn-secondary">Approve</button>
                    )}
                    {['submitted', 'admin_approved', 'revision_requested'].includes(offer.status) && (
                      <>
                        <button onClick={() => decideOffer(offer.id, 'send')} className="btn-primary">Send to candidate</button>
                        <button onClick={async () => {
                          const note = await promptInApp('What needs changing?', { title: 'Request a revision', placeholder: 'Describe the requested changes', required: true });
                          if (note?.trim()) await decideOffer(offer.id, 'request_revision', note.trim());
                        }} className="btn-secondary">Request revision</button>
                        <button onClick={async () => {
                          const note = await promptInApp('Why are you declining this offer?', { title: 'Decline offer', placeholder: 'Reason (optional)' });
                          if (note !== null) await decideOffer(offer.id, 'decline', note.trim() || undefined);
                        }} className="btn-secondary">Decline</button>
                      </>
                    )}
                    {offer.status === 'sent_to_talent' && (
                      <span style={{ fontSize: '12px', color: '#64748B' }}>Waiting on the candidate.</span>
                    )}

                    {/* The candidate has said yes, so the contract is the next
                        thing that happens. It is prepared here, against the
                        offer, rather than on a separate screen an operator has
                        to go and find. */}
                    {['accepted', 'contract_active'].includes(String(offer.status)) && (
                      <button
                        onClick={() => setPreparingOffer(
                          preparingOffer?.id === offer.id ? null : offer)}
                        className={preparingOffer?.id === offer.id ? 'btn-secondary' : 'btn-primary'}
                      >
                        {preparingOffer?.id === offer.id ? 'Close the contract' : 'Prepare the contract'}
                      </button>
                    )}
                  </div>

                  {preparingOffer?.id === offer.id && (
                    <div style={{
                      marginTop: 16, paddingTop: 16, borderTop: '1px solid rgba(15,23,42,0.08)'
                    }}>
                      <ContractPreparation
                        offerId={String(offer.id)}
                        roleTitle={offer.role_title}
                        onClose={() => setPreparingOffer(null)}
                        onExecuted={() => { void loadOffers(); }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      );

      // ── DASHBOARD ──────────────────────────────────────────────────────────
      case 'overview': return (
        <div>
          <div className="page-header">
            <div>
              <h1 className="page-title">Dashboard</h1>
              <p className="page-subtitle">Platform overview — MRR, talent activity, audit trail, and agent console.</p>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', background: 'var(--bg-tertiary)', border: '1px solid var(--border-glass)', borderRadius: '8px', padding: '6px 14px' }}>
              ● Live sync every 4s
            </div>
          </div>

          <div className="stats-card-grid" style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}>
            {[
              { label: 'Total Talents', val: talents.length, sub: `${activeTalentCount} active`, color: 'var(--accent-cyan)' },
              { label: 'Contract Value', val: formatCurrency(mrrTotal), sub: `${metrics.activeContractCount} active contracts`, color: 'var(--accent-green)' },
              { label: 'Active Contracts', val: contracts.filter(c => c.status === 'Signed' || c.status === 'Active').length, sub: 'Running now', color: 'var(--kongila-blue)' },
              { label: 'Open Requests', val: requests.filter(r => r.status === 'New Request').length, sub: `${requests.length} total`, color: 'var(--accent-gold)' },
              { label: 'Interviews', val: interviews.filter(iv => iv.status === 'Scheduled').length, sub: 'Scheduled', color: '#7C3AED' },
              { label: 'Support Tickets', val: supportTickets.filter(t => t.status === 'Open' || t.status === 'In Progress').length, sub: 'Open / Active', color: 'var(--accent-magenta)' },
            ].map(({ label, val, sub, color }) => (
              <GlassCard key={label}>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color, marginTop: '6px', letterSpacing: '-0.02em' }}>{val}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>{sub}</div>
              </GlassCard>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '24px', marginBottom: '24px' }}>
            <GlassCard>
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px' }}>Master Audit Trail</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '320px', overflowY: 'auto' }}>
                {auditLogs.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>No audit entries yet.</p>
                ) : auditLogs.slice(0, 20).map(log => (
                  <div key={log.id} style={{ borderBottom: '1px solid var(--border-glass)', paddingBottom: '10px', display: 'flex', gap: '10px', fontSize: '12px' }}>
                    <span style={{ color: 'var(--kongila-blue)', fontWeight: 700, flexShrink: 0 }}>[{log.actor}]</span>
                    <div style={{ flexGrow: 1 }}>
                      <strong>{log.action}:</strong> {log.details}
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>{formatDate(log.timestamp)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </GlassCard>

            <div className="agent-terminal">
              <div className="terminal-header">
                <div className="terminal-dots"><div className="dot dot-red" /><div className="dot dot-yellow" /><div className="dot dot-green" /></div>
                <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 700 }}>LIVE AGENT CONSOLE</span>
              </div>
              <div className="terminal-body">
                {agentLogs.length === 0 ? (
                  <div style={{ color: '#64748b', fontSize: '11px' }}>Awaiting agent activity...</div>
                ) : agentLogs.slice(0, 20).map(log => (
                  <div key={log.id} className="log-entry">
                    <span className="log-time">[{log.timestamp}]</span>
                    <div style={{ flexGrow: 1 }}>
                      <AgentBadge name={log.agentName} />
                      <span className={`log-text log-${log.type}`} style={{ marginLeft: '6px', fontSize: '11px' }}>{log.message}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Actions */}
          <GlassCard>
            <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px' }}>Quick Actions</h3>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
              {[
                { label: '+ New Contract', tab: 'contracts', action: () => { setActiveTab('contracts'); setShowContractModal(true); } },
                { label: '+ New Compliance Doc', tab: 'compliance', action: () => { setActiveTab('compliance'); setShowDocModal(true); } },
                { label: '+ New Assessment', tab: 'assessments', action: () => { setActiveTab('assessments'); setShowAssessmentModal(true); } },
                { label: 'View Hiring Requests', tab: 'hiring-requests', action: () => setActiveTab('hiring-requests') },
                { label: 'Support Center', tab: 'support', action: () => setActiveTab('support') },
              ].map(({ label, action }) => (
                <button key={label} onClick={action} className="btn-primary" style={{ height: '36px', padding: '0 16px', fontSize: '13px', borderRadius: '8px' }}>{label}</button>
              ))}
            </div>
          </GlassCard>
        </div>
      );

      // ── TALENT PIPELINE ────────────────────────────────────────────────────
      case 'talent-pipeline': return (
        <div>
          <div className="page-header">
            <div>
              <h1 className="page-title">Talent Pipeline</h1>
              <p className="page-subtitle">All registered talent — vetting status, grade, profiles, and details.</p>
            </div>
          </div>

          {/* Asks before a candidate is forgotten, and shows nothing when
              every candidate already has an owner. */}
          <UnassignedTalentPrompt
            talents={talents}
            users={users as any}
            onAssigned={syncFromDb}
          />
          <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input 
                  type="text" 
                  placeholder="Search by name, title, or tags..." 
                  value={talentSearchQuery} 
                  onChange={(e) => setTalentSearchQuery(e.target.value)}
                  style={{ padding: '8px 16px', borderRadius: '999px', border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)', color: 'var(--text-primary)', outline: 'none', minWidth: '250px', fontSize: '13px' }} 
                />
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {['All', 'Applied', 'Pending', 'Review', 'Vetted'].map(f => (
                    <button key={f} onClick={() => setTalentFilter(f)} style={{ padding: '6px 16px', borderRadius: '999px', border: `1px solid ${talentFilter === f ? 'var(--kongila-blue)' : 'var(--border-glass)'}`, background: talentFilter === f ? 'var(--kongila-blue-glow)' : 'var(--bg-secondary)', color: talentFilter === f ? 'var(--kongila-blue)' : 'var(--text-secondary)', fontWeight: talentFilter === f ? 600 : 400, fontSize: '13px', cursor: 'pointer', transition: 'all 0.2s' }}>{f}</button>
                  ))}
                </div>
                <span style={{ marginLeft: 'auto', fontSize: '12px', color: 'var(--text-muted)' }}>{filteredTalents.length} talent{filteredTalents.length !== 1 ? 's' : ''}</span>
              </div>
              <div className="table-container">
              <table className="custom-table">
                <thead>
                  <tr>
                    {['Talent', 'Title', 'Grade', 'Status', 'Exp', 'Rate/mo'].map(h => <th key={h}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {filteredTalents.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '32px' }}>No talent matching this filter.</td></tr>
                  ) : filteredTalents.map(t => (
                    <tr key={t.id} onClick={() => router.push(`/talents/${t.id}`)} style={{ cursor: 'pointer' }}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          {t.avatar ? <img src={t.avatar} alt="" style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} /> : <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', flexShrink: 0 }}>👤</div>}
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '13px' }}>{t.name}</div>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{t.timezone}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ fontSize: '12px' }}>{t.title}</td>
                      <td><span style={{ fontWeight: 800, fontSize: '14px', color: getGradeColor(t.grade || '') }}>{t.grade || '—'}</span></td>
                      <td><Chip label={t.vettingStatus} /></td>
                      <td style={{ fontSize: '12px' }}>{t.experienceYears}y</td>
                      <td style={{ fontSize: '12px', fontWeight: 600 }}>{t.salaryExpectation ? formatCurrency(t.salaryExpectation) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
      );

      // ── CLIENT PIPELINE ────────────────────────────────────────────────────
      case 'client-pipeline': {
        const adminUsers = users.filter(u => u.role === 'admin' || u.role === 'ops_manager');
        return (
        <div>
          <div className="page-header" style={{ marginBottom: '24px' }}>
            <div>
              <h1 className="page-title">Client Management</h1>
              <p className="page-subtitle">All registered client organizations — contracts, requests, billing, and CRM.</p>
            </div>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button className="btn-secondary" style={{ padding: '8px 16px', borderRadius: '8px', fontSize: '13px' }}>Export CSV</button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', alignItems: 'center' }}>
            <input 
                  type="text" 
                  placeholder="Search organizations..." 
                  value={clientSearchQuery} 
                  onChange={(e) => setClientSearchQuery(e.target.value)}
                  style={{ padding: '8px 16px', borderRadius: '999px', border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)', color: 'var(--text-primary)', outline: 'none', minWidth: '300px', fontSize: '13px' }} 
                />
            <select className="kongila-input" style={{ padding: '8px 16px', borderRadius: '999px', width: 'auto' }}>
              <option value="All">All Statuses</option>
              <option value="Active">Active</option>
              <option value="At Risk">At Risk</option>
              <option value="Inactive">Inactive</option>
            </select>
            <select className="kongila-input" style={{ padding: '8px 16px', borderRadius: '999px', width: 'auto' }}>
              <option value="All">All Account Managers</option>
              {adminUsers.map(u => (
                <option key={u.id} value={u.id}>{u.name || u.email}</option>
              ))}
            </select>
          </div>
          
          <GlassCard style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)' }}>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Organization</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Contact</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Account Manager</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Active Hires</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Monthly Rev.</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Health</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Last Activity</th>
                    <th style={{ padding: '16px', fontWeight: 600, color: 'var(--text-secondary)' }}></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrganizations.map(org => {
                    const orgClients = clientProfiles.filter(cp => cp.organizationId === org.id);
                    const orgUserIds = orgClients.map(cp => cp.userId);
                    const orgContracts = contracts.filter(c => orgUserIds.includes(c.clientId) || c.clientName === org.name);
                    const activeContracts = orgContracts.filter(c => c.status === 'Signed' || c.status === 'Active');
                    const isAtRisk = org.status === 'At Risk' || (org.healthScore && org.healthScore < 75);
                    return (
                      <tr key={org.id} style={{ borderBottom: '1px solid var(--border-glass)' }}>
                        <td style={{ padding: '16px' }}>
                          <div style={{ fontWeight: 600 }}>{org.name}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>ID: {org.id.split('-')[0]}...</div>
                        </td>
                        <td style={{ padding: '16px' }}>
                          <div>{org.contact_email || org.contactEmail || 'N/A'}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{org.contact_phone || org.contactPhone || ''}</div>
                        </td>
                        <td style={{ padding: '16px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px' }}>
                              {((adminUsers.find(u => u.id === org.account_manager_id)?.name || adminUsers.find(u => u.id === org.account_manager_id)?.email) || 'A')[0]}
                            </div>
                            <span>{adminUsers.find(u => u.id === org.account_manager_id)?.name || adminUsers.find(u => u.id === org.account_manager_id)?.email || 'Unassigned'}</span>
                          </div>
                        </td>
                        <td style={{ padding: '16px', fontWeight: 600, color: activeContracts.length > 0 ? 'var(--accent-green)' : 'var(--text-secondary)' }}>
                          {activeContracts.length}
                        </td>
                        <td style={{ padding: '16px', fontWeight: 600 }}>
                          {formatCurrency(org.monthlyRevenue || 0)}
                        </td>
                        <td style={{ padding: '16px' }}>
                          <span style={{ 
                            background: isAtRisk ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)', 
                            color: isAtRisk ? '#EF4444' : '#10B981', 
                            padding: '4px 10px', 
                            borderRadius: '999px', 
                            fontSize: '11px', 
                            fontWeight: 600 
                          }}>
                            {org.healthScore || 100} — {isAtRisk ? 'At Risk' : 'Healthy'}
                          </span>
                        </td>
                        <td style={{ padding: '16px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                          {formatDate(org.lastActivityAt || org.created_at)}
                        </td>
                        <td style={{ padding: '16px', textAlign: 'right' }}>
                          <button onClick={() => router.push(`/clients/${org.id}`)} className="btn-secondary" style={{ padding: '6px 12px', fontSize: '12px', borderRadius: '6px' }}>View CRM</button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredOrganizations.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No client organizations matching criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
        );
      }

      // ── SERVICE REQUESTS (KANBAN PIPELINE) ────────────────────────────────────────────────────
      case 'hiring-requests': {
        // Calculate SLA for a request
        const getSLA = (createdAt: string) => {
          const created = new Date(createdAt).getTime();
          const now = new Date().getTime();
          const hoursElapsed = (now - created) / (1000 * 60 * 60);
          return { hoursElapsed: hoursElapsed.toFixed(1), isBreached: hoursElapsed > 48, isAtRisk: hoursElapsed > 36 };
        };

        const urgentFilterActive = requestFilter === 'Urgent';

        const kanbanRequests = requests.filter(r => {
          const matchesSearch = r.serviceType?.toLowerCase().includes(requestSearchQuery.toLowerCase()) || r.clientName?.toLowerCase().includes(requestSearchQuery.toLowerCase());
          if (!matchesSearch) return false;
          if (urgentFilterActive) {
            const sla = getSLA(r.createdAt);
            return r.urgency === 'ASAP' || sla.isBreached || sla.isAtRisk;
          }
          return true;
        });

        // Onboarding is the terminal working stage: a request reaches it once
        // the contract is signed. It was missing, so any request moved there
        // vanished from the board entirely.
        const columns = ['New Request', 'Reviewing', 'Sourcing Talent', 'Candidates Ready', 'Client Interview', 'Offer Accepted', 'Onboarding'];

        return (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
            <div className="page-header" style={{ marginBottom: '24px', flexShrink: 0 }}>
              <div>
                <h1 className="page-title">Service Requests Pipeline</h1>
                <p className="page-subtitle">Cross-client operational view. Prioritize by urgency and SLA.</p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center', flexShrink: 0 }}>
              <input 
                type="text" 
                placeholder="Search by role or client..." 
                value={requestSearchQuery} 
                onChange={(e) => setRequestSearchQuery(e.target.value)}
                style={{ padding: '8px 16px', borderRadius: '999px', border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)', color: 'var(--text-primary)', outline: 'none', minWidth: '250px', fontSize: '13px' }} 
              />
              <button 
                onClick={() => setRequestFilter(requestFilter === 'Urgent' ? 'All' : 'Urgent')} 
                style={{ 
                  padding: '8px 16px', borderRadius: '999px', 
                  border: `1px solid ${requestFilter === 'Urgent' ? '#EF4444' : 'var(--border-glass)'}`, 
                  background: requestFilter === 'Urgent' ? 'rgba(239, 68, 68, 0.1)' : 'var(--bg-secondary)', 
                  color: requestFilter === 'Urgent' ? '#EF4444' : 'var(--text-secondary)', 
                  fontWeight: requestFilter === 'Urgent' ? 600 : 400, 
                  fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' 
                }}>
                <span style={{ fontSize: '14px' }}>🚨</span> {requestFilter === 'Urgent' ? 'Viewing Urgent/Overdue' : 'Filter Urgent/Overdue'}
              </button>
            </div>

            <div style={{ display: 'flex', gap: '16px', overflowX: 'auto', paddingBottom: '16px', flex: 1 }}>
              {columns.map(colStatus => {
                const colRequests = kanbanRequests.filter(r => r.status === colStatus)
                  .sort((a, b) => {
                    // Sort by urgency first, then SLA elapsed
                    if (a.urgency === 'ASAP' && b.urgency !== 'ASAP') return -1;
                    if (b.urgency === 'ASAP' && a.urgency !== 'ASAP') return 1;
                    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
                  });

                return (
                  <div key={colStatus} style={{ minWidth: '320px', maxWidth: '320px', background: 'var(--bg-secondary)', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px', border: '1px solid var(--border-glass)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <h3 style={{ fontSize: '14px', fontWeight: 600, margin: 0 }}>{colStatus}</h3>
                      <span style={{ background: 'var(--bg-tertiary)', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600 }}>{colRequests.length}</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', overflowY: 'auto', flex: 1, paddingRight: '4px' }}>
                      {colRequests.length === 0 ? (
                        <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px', border: '1px dashed var(--border-glass)', borderRadius: '8px' }}>
                          No requests
                        </div>
                      ) : (
                        colRequests.map(req => {
                          const sla = getSLA(req.createdAt);
                          const isASAP = req.urgency === 'ASAP';
                          return (
                            <div 
                              key={req.id} 
                              onClick={() => router.push(`/requests/${req.id}`)}
                              style={{ 
                                background: 'var(--bg-primary)', 
                                border: `1px solid ${isASAP ? 'rgba(239, 68, 68, 0.5)' : 'var(--border-glass)'}`, 
                                borderRadius: '10px', 
                                padding: '14px', 
                                cursor: 'pointer', 
                                transition: 'transform 0.1s, box-shadow 0.1s',
                                boxShadow: isASAP ? '0 4px 12px rgba(239, 68, 68, 0.1)' : '0 2px 8px rgba(0,0,0,0.2)'
                              }}
                              onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
                              onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                                <div style={{ fontSize: '13px', fontWeight: 700, lineHeight: 1.3, color: isASAP ? '#EF4444' : 'var(--text-primary)' }}>
                                  {isASAP && '🚩 '}{requestTitle(req as any)}
                                </div>
                              </div>
                              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                                {req.clientName || 'Unknown Client'}
                                {/* So a request for several roles is legible
                                    as one on the board, rather than appearing
                                    under its first role with nothing to say
                                    the others exist. */}
                                {isMultiRoleRequest(req as any) && (
                                  <> · {requestRoles(req as any).length} roles · {requestHeadcount(req as any)} people</>
                                )}
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '9px', fontWeight: 700, border: req.assignedAccountManagerId ? '1px solid var(--kongila-blue)' : '1px dashed var(--text-muted)' }}>
                                    {req.assignedAccountManagerId ? 'AM' : '?'}
                                  </div>
                                  <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '9px', fontWeight: 700, border: req.assignedTalentManagerId ? '1px solid var(--accent-gold)' : '1px dashed var(--text-muted)' }}>
                                    {req.assignedTalentManagerId ? 'TM' : '?'}
                                  </div>
                                </div>
                                <div style={{ 
                                  fontSize: '10px', 
                                  fontWeight: 600, 
                                  padding: '2px 6px', 
                                  borderRadius: '4px',
                                  background: sla.isBreached ? 'rgba(239, 68, 68, 0.1)' : (sla.isAtRisk ? 'rgba(245, 158, 11, 0.1)' : 'rgba(16, 185, 129, 0.1)'),
                                  color: sla.isBreached ? '#EF4444' : (sla.isAtRisk ? '#F59E0B' : '#10B981')
                                }}>
                                  {sla.hoursElapsed}h
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      }

      // ── INTERVIEWS ────────────────────────────────────────────────────────
      case 'interviews': return (
        <div>
          <div className="page-header">
            <div>
              <h1 className="page-title">Interviews</h1>
              <p className="page-subtitle">All interview sessions — scheduled, rescheduled, and completed.</p>
            </div>
          </div>
          <div className="stats-card-grid" style={{ marginBottom: '24px' }}>
            {[
              { label: 'Total', val: interviews.length, color: 'var(--kongila-blue)' },
              // Counted by stage rather than by matching one status string.
              // "Scheduled" and "Rescheduled" were the only two counted here,
              // so a request waiting on operations, one with the candidate and
              // one the candidate had countered all showed as nothing at all.
              { label: 'Waiting on you', val: interviews.filter(iv => normalizeInterviewStage(iv.status) === 'client_requested' || normalizeInterviewStage(iv.status) === 'admin_reviewing').length, color: '#C2410C' },
              { label: 'With candidate', val: interviews.filter(iv => normalizeInterviewStage(iv.status) === 'sent_to_talent').length, color: '#7C3AED' },
              { label: 'Scheduled', val: interviews.filter(iv => isConfirmedInterview(iv.status)).length, color: '#2563EB' },
              { label: 'Completed', val: interviews.filter(iv => normalizeInterviewStage(iv.status) === 'completed').length, color: 'var(--accent-green)' },
            ].map(({ label, val, color }) => (
              <GlassCard key={label}>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>{label}</div>
                <div style={{ fontSize: '28px', fontWeight: 700, color, marginTop: '6px' }}>{val}</div>
              </GlassCard>
            ))}
          </div>
          {/* The queue that did not exist.

              A client's interview request used to be written straight to the
              candidate, so there was nothing here for operations to act on
              and no way to turn one down. These are the requests sitting with
              Kongila: put each to the candidate, moving the time if it needs
              moving, or tell the client it is not going forward. */}
          {(() => {
            const awaitingOps = interviews.filter(iv =>
              ['client_requested', 'admin_reviewing'].includes(normalizeInterviewStage(iv.status))
            );
            if (awaitingOps.length === 0) return null;
            return (
              <GlassCard style={{ marginBottom: '24px', borderColor: '#FDBA74' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '4px' }}>
                  Waiting on you ({awaitingOps.length})
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '0 0 16px' }}>
                  Clients have asked for these. The candidate has not been contacted yet.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {awaitingOps.map(iv => (
                    <div key={iv.id} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      gap: '16px', flexWrap: 'wrap', padding: '14px 16px', borderRadius: '10px',
                      border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)'
                    }}>
                      <div style={{ minWidth: '240px', flex: 1 }}>
                        <div style={{ fontSize: '13px', fontWeight: 700 }}>{iv.title}</div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                          {iv.clientName || 'Client'} → {iv.talentName || 'candidate'} · {iv.date} {iv.time}
                          {iv.durationMinutes ? ` · ${iv.durationMinutes} min` : ''}
                        </div>
                        {Array.isArray(iv.proposedSlots) && iv.proposedSlots.length > 1 && (
                          <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '6px' }}>
                            Client also offered:{' '}
                            {iv.proposedSlots.slice(1).map((slot: string) =>
                              formatInstantInZone(slot, iv.clientTimezone || viewerTimeZone())
                            ).join(' · ')}
                          </div>
                        )}
                        {iv.notes && (
                          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px', lineHeight: 1.5 }}>
                            {iv.notes}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          onClick={() => handleSendInterviewToTalent(iv)}
                          disabled={saving}
                          style={{ padding: '8px 14px', borderRadius: '8px', background: '#2563EB', color: '#fff', border: 'none', cursor: saving ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: 700 }}
                        >
                          Send to candidate
                        </button>
                        <button
                          onClick={() => handleDeclineInterviewRequest(iv)}
                          disabled={saving}
                          style={{ padding: '8px 14px', borderRadius: '8px', background: 'transparent', color: '#DC2626', border: '1px solid #DC2626', cursor: saving ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: 700 }}
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </GlassCard>
            );
          })()}

          <GlassCard>
            <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px' }}>All Interviews</h3>
            {interviews.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '48px', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: '40px', marginBottom: '10px' }}>📅</div>
                <p>No interviews yet. They appear here once clients book from their Scheduling module.</p>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="custom-table">
                  <thead><tr>{['Title', 'Candidate', 'Client', 'Date & Time', 'Status', 'Actions'].map(h => <th key={h}>{h}</th>)}</tr></thead>
                  <tbody>
                    {interviews.map(iv => (
                      <tr key={iv.id}>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '13px' }}>{iv.title}</div>
                          {iv.notes && <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{iv.notes.slice(0, 50)}{iv.notes.length > 50 ? '…' : ''}</div>}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {iv.talentAvatar && <img src={iv.talentAvatar} alt="" style={{ width: '28px', height: '28px', borderRadius: '50%', objectFit: 'cover' }} />}
                            <span style={{ fontSize: '13px', fontWeight: 600 }}>{iv.talentName}</span>
                          </div>
                        </td>
                        <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{iv.clientName || '—'}</td>
                        <td>
                          <div style={{ fontSize: '13px', fontWeight: 600 }}>{iv.date}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{iv.time}</div>
                        </td>
                        <td>
                          <Chip label={describeInterviewStage(iv.status).label} />
                          {normalizeInterviewStage(iv.status) === 'talent_countered' && (
                            <div style={{ fontSize: '10px', color: '#92400E', marginTop: '4px', fontWeight: 700 }}>
                              Candidate proposed {iv.proposedNewDate} {iv.proposedNewTime} — with the client
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {iv.meetingLink && <a href={iv.meetingLink} target="_blank" rel="noreferrer" style={{ padding: '3px 8px', borderRadius: '6px', background: '#2563EB', color: '#fff', fontWeight: 600, fontSize: '10px', textDecoration: 'none' }}>Join</a>}
                            {/* Only once it is confirmed and its time has
                                passed. Before that there is nothing to
                                record, and offering the button anyway is how
                                interviews get closed out by mistake. */}
                            {isConfirmedInterview(iv.status)
                              && interviewInstant(iv)
                              && new Date(interviewInstant(iv) as string).getTime() < Date.now() && (
                              <>
                                <button onClick={() => recordInterviewOutcome(iv, true)} disabled={saving} style={{ padding: '3px 8px', borderRadius: '6px', background: '#13866F', color: '#fff', border: 'none', cursor: saving ? 'not-allowed' : 'pointer', fontSize: '10px', fontWeight: 700 }}>Mark as held</button>
                                <button onClick={() => recordInterviewOutcome(iv, false)} disabled={saving} style={{ padding: '3px 8px', borderRadius: '6px', background: 'transparent', color: '#BD4D58', border: '1px solid #BD4D58', cursor: saving ? 'not-allowed' : 'pointer', fontSize: '10px', fontWeight: 700 }}>Did not happen</button>
                              </>
                            )}
                            {iv.googleCalendarLink && <a href={iv.googleCalendarLink} target="_blank" rel="noreferrer" style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid var(--border-glass)', color: 'var(--text-secondary)', fontSize: '10px', textDecoration: 'none' }}>📅 Cal</a>}
                            {iv.rescheduleRequested && (
                              <div style={{ display: 'flex', gap: '4px', marginTop: '4px', width: '100%' }}>
                                {iv.rescheduleRequestedBy === 'talent' && iv.clientId ? (
                                  <span style={{ padding: '4px 7px', borderRadius: '6px', background: '#FEF3C7', color: '#92400E', fontSize: '10px', fontWeight: 700 }}>
                                    Sent to client · awaiting their decision
                                  </span>
                                ) : (
                                  <>
                                    <button onClick={() => handleGlobalApproveReschedule(iv)} style={{ padding: '3px 8px', borderRadius: '6px', background: '#10B981', color: '#fff', border: 'none', cursor: 'pointer', fontSize: '10px', fontWeight: 600 }}>Approve</button>
                                    <button onClick={() => handleGlobalRejectReschedule(iv)} style={{ padding: '3px 8px', borderRadius: '6px', background: '#EF4444', color: '#fff', border: 'none', cursor: 'pointer', fontSize: '10px', fontWeight: 600 }}>Reject</button>
                                  </>
                                )}
                                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{iv.proposedNewDate} {iv.proposedNewTime} - {iv.rescheduleReason}</div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </GlassCard>
        </div>
      );

      // ── VETTING ────────────────────────────────────────────────────────────
      case 'vetting': return (
        <div>
          <div className="page-header">
            <div>
              <h1 className="page-title">Talent Vetting Framework</h1>
              <p className="page-subtitle">7-stage pipeline — screen, assess, interview, and grade every applicant.</p>
            </div>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <input 
                type="text" 
                placeholder="Search by name, title, or tags..." 
                value={talentSearchQuery} 
                onChange={(e) => setTalentSearchQuery(e.target.value)}
                style={{ padding: '8px 16px', borderRadius: '999px', border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)', color: 'var(--text-primary)', outline: 'none', minWidth: '250px', fontSize: '13px' }} 
              />
              {(['All','Applied','Review','Vetted','Matched','Deployed'] as const).map(f => (
                <button key={f} onClick={() => setTalentFilter(f)} style={{
                  padding: '6px 14px', borderRadius: '20px', fontSize: '11px', fontWeight: 700, cursor: 'pointer',
                  background: talentFilter === f ? 'var(--kongila-blue)' : 'var(--bg-tertiary)',
                  color: talentFilter === f ? '#fff' : 'var(--text-secondary)',
                  border: `1px solid ${talentFilter === f ? 'var(--kongila-blue)' : 'var(--border-glass)'}`,
                  transition: 'all 0.2s'
                }}>{f}</button>
              ))}
            </div>
          </div>

          {!selectedTalent ? (
            /* ── LIST VIEW ─────────────────────────────────────────── */
            <div style={{ background: 'var(--bg-primary)', borderRadius: '12px', border: '1px solid var(--border-glass)', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-glass)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Talent</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Role</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Current Stage</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)' }}>Grade</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)', textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {talents.filter(t => talentFilter === 'All' || t.vettingStatus === talentFilter).map(t => {
                    // vettingScoreState, not calculateCompositeVettingGrade:
                    // an unscored candidate computes 0, which grades Reject,
                    // which painted their row red before anyone had assessed
                    // them.
                    const calc = vettingScoreState(t.vettingScores);
                    const pipeline = t.vettingPipeline || [];
                    let currentStageIdx = pipeline.findIndex(s => s.status !== 'passed');
                    if (currentStageIdx === -1 && pipeline.length > 0) currentStageIdx = pipeline.length - 1;
                    const currentStage = VETTING_STAGES[currentStageIdx >= 0 ? currentStageIdx : 0];
                    return (
                      <tr key={t.id} style={{ borderBottom: '1px solid var(--border-glass)', transition: 'background 0.2s', cursor: 'pointer' }} onClick={() => {
                        setSelectedTalent(t);
                        setActiveVettingStageIdx(null);
                        setStageNotesInput('');
                        setStageScoreInput(undefined);
                        setStageRubricScores({});
                      }}>
                        <td style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                          {t.avatar ? <img src={t.avatar} alt="" style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover' }} /> : <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>👤</div>}
                          <div>
                            <div style={{ fontWeight: 700 }}>{t.name}</div>
                            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{t.email}</div>
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>{t.title}</td>
                        <td style={{ padding: '12px 16px' }}><Chip label={t.vettingStatus} /></td>
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span>{currentStage?.icon}</span>
                            <span style={{ color: currentStage?.color, fontWeight: 600 }}>{currentStage?.name || t.vettingStage}</span>
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <span style={{ fontWeight: 800, color: getGradeColor(t.grade || '') }}>{t.grade || '—'}</span> {calc.isScored && <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>({calc.score}%{calc.isFullyScored ? '' : ' so far'})</span>}
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                          <button style={{ background: 'var(--kongila-blue)', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}>Review & Vet →</button>
                        </td>
                      </tr>
                    )
                  })}
                  {talents.filter(t => talentFilter === 'All' || t.vettingStatus === talentFilter).length === 0 && (
                    <tr><td colSpan={6} style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>No applicants match this filter.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            /* ── DETAIL VIEW ───────────────────────────────────────── */
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div>
                <button onClick={() => setSelectedTalent(null)} style={{ background: 'transparent', border: 'none', color: 'var(--kongila-blue)', cursor: 'pointer', fontSize: '13px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  ← Back to Pipeline List
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
                
                {/* ── TOP: HORIZONTAL PROFILE HEADER ── */}
                <GlassCard style={{ padding: '24px', display: 'flex', flexWrap: 'wrap', gap: '24px', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', gap: '20px', alignItems: 'center' }}>
                    {selectedTalent.avatar
                      ? <img src={selectedTalent.avatar} alt="" style={{ width: '80px', height: '80px', borderRadius: '50%', objectFit: 'cover', border: `3px solid var(--border-glass)` }} />
                      : <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'var(--bg-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '32px' }}>👤</div>
                    }
                    <div>
                      <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 4px 0' }}>{selectedTalent.name}</h2>
                      <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{selectedTalent.title}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>{selectedTalent.email}</div>
                      <div style={{ display: 'flex', gap: '12px', marginTop: '12px' }}>
                        <span style={{ fontSize: '11px', padding: '4px 10px', background: 'var(--bg-tertiary)', borderRadius: '20px', fontWeight: 600 }}>{selectedTalent.experienceYears} Years Exp.</span>
                        <span style={{ fontSize: '11px', padding: '4px 10px', background: 'var(--bg-tertiary)', borderRadius: '20px', fontWeight: 600 }}>${selectedTalent.salaryExpectation}/mo</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '20px', alignItems: 'center' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-end' }}>
                      <button onClick={() => router.push(`/talents/${selectedTalent.id}?return=vetting`)} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--kongila-blue)', background: 'var(--kongila-blue)', color: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}>Open Full Profile</button>
                      {selectedTalent.cvUrl && (
                        <a href={selectedTalent.cvUrl} target="_blank" rel="noopener noreferrer" style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--kongila-blue)', background: 'var(--kongila-blue-glow)', color: 'var(--kongila-blue)', fontSize: '11px', fontWeight: 700, cursor: 'pointer', textDecoration: 'none' }}>View Resume / CV</a>
                      )}
                      {selectedTalent.portfolioUrl && (
                        <a href={selectedTalent.portfolioUrl} target="_blank" rel="noopener noreferrer" style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)', color: 'var(--text-secondary)', fontSize: '11px', fontWeight: 700, cursor: 'pointer', textDecoration: 'none' }}>Open Portfolio</a>
                      )}
                    </div>

                    <div style={{ height: '60px', width: '1px', background: 'var(--border-glass)' }}></div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                        {(() => {
                          const calc = vettingScoreState(selectedTalent.vettingScores);
                          return (
                            <>
                              <div style={{
                                width: '70px', height: '70px', borderRadius: '50%',
                                background: `conic-gradient(${getGradeColor(calc.grade || '')} ${(calc.score ?? 0) * 3.6}deg, var(--border-glass) 0deg)`,
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                              }}>
                                <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'var(--bg-card)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: calc.isScored ? '18px' : '11px', fontWeight: 800, color: getGradeColor(calc.grade || '') }}>
                                    {calc.isScored ? calc.score : 'n/a'}
                                  </span>
                                </div>
                              </div>
                              <div>
                                <div style={{ fontSize: '18px', fontWeight: 900, color: getGradeColor(calc.grade || ''), marginBottom: '2px' }}>
                                  {!calc.isScored
                                    ? 'Not yet scored'
                                    : selectedTalent.vettingStatus === 'Vetted' || selectedTalent.vettingStatus === 'Matched' || selectedTalent.vettingStatus === 'Deployed'
                                      ? (calc.grade === 'A+' ? '⭐ A+' : calc.grade === 'A' ? '🏆 A' : calc.grade === 'B' ? '📈 B' : (calc.grade || 'Ungraded'))
                                      : `Score so far: ${calc.score}`}
                                </div>
                                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{selectedTalent.vettingStatus}</div>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                  </div>
                </GlassCard>

                {(() => {
                  const savedStages: any[] = Array.isArray(selectedTalent.vettingPipeline) ? selectedTalent.vettingPipeline : [];
                  const savedInterview = savedStages[2];
                  const savedPersonality = savedStages[3]?.personalityAssessment;
                  const showInterview = savedInterview?.status === 'passed' && savedInterview?.interviewRubricScores;
                  const showPersonality = savedStages[3]?.status === 'passed' && Boolean(savedPersonality?.completedAt);
                  if (!showInterview && !showPersonality) return null;
                  return (
                    <GlassCard style={{ padding: '18px 22px', display: 'grid', gridTemplateColumns: showInterview && showPersonality ? 'repeat(auto-fit, minmax(280px, 1fr))' : '1fr', gap: '20px' }}>
                      {showInterview && (
                        <div>
                          <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '10px' }}>Completed interview rubric · {savedInterview.score}/100</div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px' }}>
                            {[
                              ['Communication', savedInterview.interviewRubricScores.communication],
                              ['Behavioural', savedInterview.interviewRubricScores.behavioral],
                              ['Cultural', savedInterview.interviewRubricScores.cultural],
                              ['Domain knowledge', savedInterview.interviewRubricScores.technical],
                            ].map(([label, value]) => <div key={label} style={{ padding: '8px 10px', border: '1px solid var(--border-glass)', borderRadius: '7px', fontSize: '12px', color: 'var(--text-secondary)' }}>{label}<strong style={{ float: 'right', color: 'var(--text-primary)' }}>{value}/25</strong></div>)}
                          </div>
                        </div>
                      )}
                      {showPersonality && (
                        <div>
                          <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '5px' }}>Completed Big Five self-reflection</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '10px' }}>Descriptive normalized response scores. This is not a selection score or percentile.</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px' }}>
                            {[
                              ['Extraversion', 'extraversion'], ['Agreeableness', 'agreeableness'], ['Conscientiousness', 'conscientiousness'], ['Emotional sensitivity', 'emotionalSensitivity'], ['Openness', 'openness']
                            ].map(([label, key]) => <span key={key} style={{ padding: '7px 9px', borderRadius: '7px', background: 'var(--bg-tertiary)', color: 'var(--text-secondary)', fontSize: '11px' }}>{label}: <strong>{savedPersonality.scores?.[key]?.score ?? '—'}</strong></span>)}
                          </div>
                        </div>
                      )}
                    </GlassCard>
                  );
                })()}

                {/* ── MIDDLE: ACTIVE VETTING STEP ── */}
                <div>
                  {(() => {
                    const pipeline: any[] = selectedTalent.vettingPipeline || [];
                    const currentStageIdx = pipeline.findIndex((s: any) => s.status !== 'passed' && s.status !== 'skipped' && s.status !== 'failed');
                    const activeIdx = currentStageIdx === -1 && pipeline.length > 0 ? VETTING_STAGES.length : (currentStageIdx === -1 ? 0 : currentStageIdx);

                    if (activeIdx >= VETTING_STAGES.length) {
                      return (
                        <GlassCard style={{ textAlign: 'center', padding: '40px', background: '#10B98110', borderColor: '#10B98140' }}>
                          <div style={{ fontSize: '48px', marginBottom: '16px' }}>🎉</div>
                          <h3 style={{ fontSize: '24px', color: '#10B981', fontWeight: 800, marginBottom: '8px' }}>Vetting Complete!</h3>
                          <p style={{ color: 'var(--text-secondary)' }}>All required stages have been passed. This talent is ready for matching.</p>
                        </GlassCard>
                      );
                    }

                    const stageMeta = VETTING_STAGES[activeIdx];
                    const actType = stageMeta.activityType;
                    const rawStageRecord: any = pipeline[activeIdx] || { status: 'in_progress' };
                    const stageInterviewCandidates = actType === 'schedule_interview'
                      ? interviews.filter((iv: any) =>
                          String(iv.talentId) === String(selectedTalent.id) &&
                          !iv.matchId && !iv.requestId &&
                          (String(iv.title || '').toLowerCase().includes('behavioural interview') ||
                            String(iv.clientName || '').toLowerCase() === 'kongila vetting panel')
                        )
                      : [];
                    const stageInterview = stageInterviewCandidates.find((iv: any) => String(iv.id) === String(rawStageRecord.interviewId))
                      || [...stageInterviewCandidates].sort((a: any, b: any) =>
                        new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime()
                      )[0];
                    const stageRecord: any = stageInterview ? {
                      ...rawStageRecord,
                      interviewId: rawStageRecord.interviewId || stageInterview.id,
                      interviewDate: stageInterview.date || rawStageRecord.interviewDate,
                      interviewTime: stageInterview.time || rawStageRecord.interviewTime,
                      meetingLink: stageInterview.meetingLink || rawStageRecord.meetingLink,
                      rescheduleRequested: Boolean(stageInterview.rescheduleRequested || rawStageRecord.rescheduleRequested)
                    } : rawStageRecord;
                    // Determine sub-state within stage
                    //
                    // The stage holding an assessmentId is NOT proof that an
                    // assignment exists. Before the fix of 2026-11-10 the
                    // assign button only set React state: it minted an id,
                    // wrote it onto the stage, and never inserted the row. A
                    // stage left over from then points at nothing, and the
                    // old test (`!!stageRecord.assessmentId`) read that as
                    // "already assigned" — so the assign form was hidden, the
                    // candidate had no paper to sit, and there was no way back
                    // from either side. Assigned now means the row is there.
                    const assignmentForStage = talentSkillAssessments.find(
                      (t: any) => t.id === stageRecord.assessmentId
                    );
                    const danglingAssignment =
                      actType === 'assign_assessment' &&
                      !!stageRecord.assessmentId &&
                      !assignmentForStage;
                    const assessmentAssigned =
                      actType === 'assign_assessment' && !!assignmentForStage;
                    // The submitted paper for this stage.
                    //
                    // Three things were wrong here. It matched
                    // `r.assessmentId === stageRecord.assessmentId`, but the
                    // stage stores the *assignment* id, not the assessment
                    // id, so the match never found anything. The candidate
                    // check was `r.talentId === selectedTalent.id ||
                    // r.talentSkillAssessmentId`, and the second arm is
                    // truthy for every submitted result, so the whole
                    // condition passed for other candidates' papers. And it
                    // preferred `autoScore`, which is the multiple-choice
                    // half, over the final score.
                    const submittedResult = assessmentAssigned
                      ? assessmentResults.find((r: any) =>
                          String(r.talentId) === String(selectedTalent.id) &&
                          (
                            r.id === `sar_${stageRecord.assessmentId}` ||
                            r.talentSkillAssessmentId === stageRecord.assessmentId ||
                            (assignmentForStage && String(r.assessmentId) === String(assignmentForStage.assessmentId))
                          )
                        )
                      : null;

                    // Only once a person has finished marking it. A paper
                    // with written answers still in the queue has a running
                    // total, not a score, and a stage must not be passed on
                    // a figure that is going to change.
                    const awaitingMarking = Boolean(submittedResult?.needsReview);
                    if (submittedResult && !awaitingMarking && stageRecord.assessmentScore == null) {
                      stageRecord.assessmentScore = submittedResult.score ?? null;
                    }
                    const assessmentResultReceived =
                      assessmentAssigned && !awaitingMarking && stageRecord.assessmentScore != null;
                    const interviewScheduled = actType === 'schedule_interview' && Boolean(stageInterview || stageRecord.interviewId);
                    const uploadedDocs = getTalentUploadedDocuments(selectedTalent);

                    return (
                      <GlassCard style={{ padding: '0', overflow: 'hidden', border: `2px solid ${stageMeta.color}80`, background: `${stageMeta.color}05` }}>
                        {/* Stage Header */}
                        <div style={{ background: `${stageMeta.color}15`, padding: '16px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `1px solid ${stageMeta.color}30` }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                            <div style={{ fontSize: '28px' }}>{stageMeta.icon}</div>
                            <div>
                              <div style={{ fontSize: '11px', color: stageMeta.color, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                                Active Step — Stage {activeIdx + 1} of {VETTING_STAGES.length}
                              </div>
                              <h3 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-primary)', margin: '4px 0 0 0' }}>{stageMeta.name}</h3>
                            </div>
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', background: 'var(--bg-tertiary)', padding: '4px 10px', borderRadius: '20px', fontWeight: 600 }}>
                            {stageMeta.responsible}
                          </div>
                        </div>

                        <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
                          {/* Stage description */}
                          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', background: 'var(--bg-tertiary)', padding: '12px 16px', borderRadius: '8px', borderLeft: `3px solid ${stageMeta.color}` }}>
                            {stageMeta.description}
                          </div>

                          {/* ── STAGE 0: Application Screening ── No score */}
                          {actType === 'profile_review' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                {[
                                  { label: 'Skills', value: Array.isArray(selectedTalent.skills) ? selectedTalent.skills.slice(0, 4).join(', ') || 'N/A' : selectedTalent.skills || 'N/A' },
                                  { label: 'Experience', value: selectedTalent.experienceYears ? `${selectedTalent.experienceYears} years` : 'N/A' },
                                  { label: 'Availability', value: selectedTalent.availability ? `${selectedTalent.availability}%` : 'N/A' },
                                  { label: 'Salary Expectation', value: selectedTalent.salaryExpectation ? `${selectedTalent.currency || 'USD'} ${Number(selectedTalent.salaryExpectation).toLocaleString()}/mo` : 'N/A' },
                                  { label: 'Location', value: [selectedTalent.city, selectedTalent.country].filter(Boolean).join(', ') || 'N/A' },
                                  { label: 'Documents', value: uploadedDocs.length ? `${uploadedDocs.length} uploaded` : 'None uploaded' },
                                ].map((row, i) => (
                                  <div key={i} style={{ background: 'var(--bg-tertiary)', borderRadius: '8px', padding: '10px 14px' }}>
                                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 700, marginBottom: '4px', textTransform: 'uppercase' }}>{row.label}</div>
                                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>{row.value}</div>
                                  </div>
                                ))}
                              </div>
                              {uploadedDocs.length > 0 && (
                                <div style={{ background: 'var(--bg-tertiary)', border: '1px solid var(--border-glass)', borderRadius: '10px', padding: '14px' }}>
                                  <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '10px' }}>Uploaded Documents</div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    {uploadedDocs.map((doc: any) => {
                                      const fileUrl = getFileUrl(doc);
                                      return (
                                        <div key={doc.id || fileUrl || doc.name} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: 'var(--bg-primary)', border: '1px solid var(--border-glass)', borderRadius: '8px' }}>
                                          <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.name}</div>
                                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{doc.category || doc.type || 'Document'}{doc.fileSize ? ` · ${doc.fileSize}` : ''}</div>
                                          </div>
                                          {fileUrl ? (
                                            <>
                                              <a href={fileUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '11px', fontWeight: 800, color: 'var(--kongila-blue)', textDecoration: 'none' }}>View</a>
                                              <a href={fileUrl} download style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-secondary)', textDecoration: 'none' }}>Download</a>
                                            </>
                                          ) : (
                                            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>No file URL</span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                              <div>
                                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Screening Notes</label>
                                <textarea value={stageNotesInput} onChange={e => setStageNotesInput(e.target.value)} placeholder="Add profile review observations..." rows={3} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                              </div>
                              <div style={{ display: 'flex', gap: '12px' }}>
                                <button disabled={saving} onClick={() => handleStageDecision(0, 'Proceed', undefined, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: 'pointer', background: '#10B981', color: '#fff', fontSize: '14px', fontWeight: 800, boxShadow: '0 4px 12px rgba(16,185,129,0.3)', opacity: saving ? 0.6 : 1 }}>
                                  ✅ Profile Approved — Proceed to Skill Assessment
                                </button>
                                <button disabled={saving} onClick={() => handleStageDecision(0, 'Reject', undefined, stageNotesInput, true)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800, opacity: saving ? 0.6 : 1 }}>
                                  ❌ Reject
                                </button>
                              </div>
                            </div>
                          )}

                          {/* ── STAGE 1: Skill Assessment ── Assign → Wait for result → Score override → Mark done */}
                          {actType === 'assign_assessment' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                              {!assessmentAssigned ? (
                                <>
                                  {danglingAssignment && (
                                    <div style={{ padding: '14px 16px', borderRadius: '10px', background: '#F59E0B12', border: '1px solid #F59E0B40' }}>
                                      <div style={{ fontSize: '13px', fontWeight: 700, color: '#B45309', marginBottom: '4px' }}>
                                        The earlier assignment was never saved
                                      </div>
                                      <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                                        This stage refers to <code style={{ fontSize: '11.5px' }}>{String(stageRecord.assessmentId)}</code>, but no
                                        assignment with that reference exists, so the candidate has never had a paper to sit.
                                        Assigning again below will store it properly.
                                      </div>
                                    </div>
                                  )}
                                  <div style={{ position: 'relative' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Select Assessment to Assign</label>
                                    <div 
                                      onClick={() => setAssessmentDropdownOpen(!assessmentDropdownOpen)}
                                      className="form-input" 
                                      style={{ width: '100%', fontSize: '14px', padding: '12px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-secondary)', border: '1px solid var(--border-glass)' }}
                                    >
                                      <span style={{ color: stageAssessmentId ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                                        {stageAssessmentId ? skillAssessments.find((sa: any) => sa.id === stageAssessmentId)?.title : '-- Select Role-based Assessment --'}
                                      </span>
                                      <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>▼</span>
                                    </div>
                                    {assessmentDropdownOpen && (
                                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--bg-secondary)', border: '1px solid var(--border-glass)', borderRadius: '8px', marginTop: '4px', zIndex: 50, maxHeight: '250px', display: 'flex', flexDirection: 'column', boxShadow: '0 10px 25px rgba(0,0,0,0.1)' }}>
                                        <input 
                                          autoFocus
                                          type="text" 
                                          placeholder="Search assessments..." 
                                          value={assessmentSearch} 
                                          onChange={e => setAssessmentSearch(e.target.value)} 
                                          style={{ padding: '12px', borderBottom: '1px solid var(--border-glass)', borderTop: 'none', borderLeft: 'none', borderRight: 'none', background: 'transparent', color: 'var(--text-primary)', outline: 'none', width: '100%' }}
                                        />
                                        <div style={{ overflowY: 'auto', flex: 1 }}>
                                          {skillAssessments.filter((sa: any) => sa.title.toLowerCase().includes(assessmentSearch.toLowerCase())).map((sa: any) => (
                                            <div 
                                              key={sa.id} 
                                              onClick={() => { setStageAssessmentId(sa.id); setAssessmentDropdownOpen(false); setAssessmentSearch(''); }}
                                              style={{ padding: '10px 12px', cursor: 'pointer', fontSize: '14px', borderBottom: '1px solid var(--border-glass)' }}
                                              onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-tertiary)'}
                                              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                                            >
                                              {sa.title} ({sa.total_time_limit_minutes || 0}m)
                                            </div>
                                          ))}
                                          {skillAssessments.filter((sa: any) => sa.title.toLowerCase().includes(assessmentSearch.toLowerCase())).length === 0 && (
                                            <div style={{ padding: '10px 12px', fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center' }}>No assessments found</div>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Deadline for Submission</label>
                                    <input type="date" value={stageDeadlineInput} onChange={e => setStageDeadlineInput(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Notes to Candidate</label>
                                    <textarea value={stageNotesInput} onChange={e => setStageNotesInput(e.target.value)} placeholder="Optional message included in the notification email..." rows={2} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px' }}>
                                    <button disabled={saving || !stageAssessmentId} onClick={() => handleStageDecision(1, 'Assign', undefined, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: !stageAssessmentId ? 'not-allowed' : 'pointer', background: !stageAssessmentId ? '#94A3B8' : 'var(--kongila-blue)', color: '#fff', fontSize: '14px', fontWeight: 800, opacity: saving ? 0.6 : 1 }}>
                                      📋 Assign Assessment & Notify Candidate
                                    </button>
                                    <button disabled={saving} onClick={() => handleStageDecision(1, 'Reject', undefined, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800, opacity: saving ? 0.6 : 1 }}>❌ Reject</button>
                                  </div>
                                </>
                              ) : awaitingMarking ? (
                                /* Submitted, and waiting on us rather than on
                                   the candidate. Without this branch the panel
                                   below said "Awaiting Candidate Submission"
                                   to an operator whose candidate had already
                                   submitted, and the only way on was to mark
                                   the stage complete by hand. */
                                <div style={{ padding: '24px', background: 'rgba(139, 92, 246, 0.08)', borderRadius: '12px', border: '1px solid rgba(139, 92, 246, 0.3)' }}>
                                  <div style={{ fontSize: '15px', fontWeight: 800, color: '#6D28D9', marginBottom: '6px' }}>
                                    Submitted — waiting on your marking
                                  </div>
                                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px', lineHeight: 1.6 }}>
                                    The candidate sent this
                                    {submittedResult?.submittedAt ? ` on ${formatDate(submittedResult.submittedAt)}` : ''}.
                                    The multiple choice is marked; the written answers need a person.
                                    This stage cannot be scored until they have one, because the running
                                    total is not the candidate's score yet.
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                                    <button
                                      onClick={() => {
                                        setSelectedAssessmentResultForReview(submittedResult);
                                        setGradingScores((submittedResult as any)?.subjectiveScores || {});
                                        setGradingNotes((submittedResult as any)?.reviewerNotes || '');
                                        setShowGradingModal(true);
                                      }}
                                      style={{ padding: '12px 20px', borderRadius: '10px', border: 'none', cursor: 'pointer', background: '#6D28D9', color: '#fff', fontSize: '14px', fontWeight: 800 }}
                                    >
                                      Mark this submission
                                    </button>
                                    <button disabled={saving} onClick={() => handleStageDecision(1, 'Reject', undefined, stageNotesInput)} style={{ padding: '12px 20px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: 'transparent', color: '#EF4444', fontSize: '14px', fontWeight: 700 }}>
                                      ❌ Reject
                                    </button>
                                  </div>
                                </div>
                              ) : !assessmentResultReceived ? (
                                <div style={{ textAlign: 'center', padding: '32px 24px', background: 'var(--bg-tertiary)', borderRadius: '12px', border: '1px dashed var(--border-glass)' }}>
                                  <div style={{ fontSize: '36px', marginBottom: '12px' }}>⏳</div>
                                  <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '6px' }}>Assessment Assigned — Awaiting Candidate Submission</div>
                                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '20px' }}>The candidate has been notified. Results will appear here automatically once they complete the assessment.{stageRecord.deadline && ` Deadline: ${new Date(stageRecord.deadline).toLocaleDateString()}.`}</div>
                                  <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                                    <button disabled={saving} onClick={() => handleStageDecision(1, 'Proceed', stageScoreInput, 'Admin manually marked assessment as complete.')} style={{ padding: '10px 20px', borderRadius: '8px', border: 'none', cursor: 'pointer', background: '#10B981', color: '#fff', fontSize: '13px', fontWeight: 700 }}>
                                      ✅ Mark Complete Manually
                                    </button>
                                    <button disabled={saving} onClick={() => handleStageDecision(1, 'Reject', undefined, stageNotesInput)} style={{ padding: '10px 20px', borderRadius: '8px', border: '1px solid #EF4444', cursor: 'pointer', background: 'transparent', color: '#EF4444', fontSize: '13px', fontWeight: 700 }}>❌ Reject Talent</button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div style={{ background: '#10B98110', borderRadius: '10px', padding: '16px', border: '1px solid #10B98130' }}>
                                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#10B981', marginBottom: '8px' }}>📊 Assessment Submitted</div>
                                    {stageRecord.assessmentScore != null ? (
                                      <>
                                        <div style={{ fontSize: '28px', fontWeight: 900, color: 'var(--text-primary)' }}>{stageRecord.assessmentScore}%</div>
                                        {/* Said "Auto-scored from MCQ answers"
                                            whatever the paper was, including
                                            one a person had just marked by
                                            hand. */}
                                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                                          {submittedResult?.manualScore != null && submittedResult.manualScore > 0
                                            ? `${submittedResult.autoScore ?? 0} marks auto-scored, `
                                              + `${submittedResult.manualScore} awarded on review`
                                              + (submittedResult.maxScore ? `, out of ${submittedResult.maxScore}.` : '.')
                                            : 'Auto-scored from the multiple choice.'}
                                        </div>
                                      </>
                                    ) : (
                                      <div style={{ fontSize: '13px', color: '#F59E0B', fontWeight: 700 }}>📝 No MCQ — written answers require manual grading below.</div>
                                    )}
                                    {submittedResult?.timeTakenSeconds && (
                                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
                                        ⏱️ Time taken: {Math.floor(submittedResult.timeTakenSeconds / 60)}m {submittedResult.timeTakenSeconds % 60}s
                                        {submittedResult.autoSubmitted && <span style={{ color: '#EF4444', fontWeight: 700 }}> — Auto-submitted (time expired)</span>}
                                      </div>
                                    )}
                                  </div>

                                  {/* Subjective answers for admin review */}
                                  {submittedResult?.hasSubjective && submittedResult.subjectiveAnswers && Object.keys(submittedResult.subjectiveAnswers).length > 0 && (
                                    <div style={{ background: 'var(--bg-tertiary)', borderRadius: '10px', padding: '16px', border: '1px solid var(--border-glass)' }}>
                                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#8B5CF6', marginBottom: '12px' }}>📝 Written Answers — Requires Manual Grading</div>
                                      {Object.entries(submittedResult.subjectiveAnswers).map(([qId, answer]: [string, any]) => {
                                        const question = assessmentQuestions.find(q => q.id === qId);
                                        return (
                                          <div key={qId} style={{ marginBottom: '12px', paddingBottom: '12px', borderBottom: '1px solid var(--border-glass)' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '8px' }}>Q: {question?.question_text || qId}</div>
                                            <div style={{ fontSize: '13px', color: 'var(--text-primary)', background: 'var(--bg-primary)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-glass)' }}>
                                              {answer || <em style={{ color: 'var(--text-muted)' }}>No answer provided</em>}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {/* Detailed Answers Review */}
                                  {submittedResult?.answers && Object.keys(submittedResult.answers).length > 0 && (
                                    <div style={{ background: 'var(--bg-tertiary)', borderRadius: '10px', padding: '16px', border: '1px solid var(--border-glass)', marginTop: '16px' }}>
                                      <details>
                                        <summary style={{ fontSize: '14px', fontWeight: 800, color: '#10B981', cursor: 'pointer', outline: 'none', padding: '12px', background: 'var(--bg-primary)', borderRadius: '8px', border: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                          🔍 Click to View Question Breakdown & Correct Answers
                                        </summary>
                                        <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                                          {Object.entries(submittedResult.answers).map(([qId, answer]: [string, any]) => {
                                            const question = assessmentQuestions.find(q => q.id === qId);
                                            if (!question) return null;
                                            const isMCQ = question.type === 'multiple_choice';
                                            const correctAnswer: string[] = Array.isArray(question.correct_answer) ? question.correct_answer : (question.correct_answer ? [question.correct_answer] : []);
                                            const givenAnswer: string[] = Array.isArray(answer) ? answer : (answer ? [answer] : []);
                                            
                                            // Check correctness for MCQ
                                            let isCorrect = false;
                                            if (isMCQ) {
                                              isCorrect = correctAnswer.length === givenAnswer.length && correctAnswer.every((c: string) => givenAnswer.includes(c));
                                            }

                                            return (
                                              <div key={qId} style={{ padding: '16px', background: 'var(--bg-primary)', borderRadius: '8px', border: `1px solid ${isMCQ ? (isCorrect ? '#10B98140' : '#EF444440') : 'var(--border-glass)'}` }}>
                                                <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '12px' }}>
                                                  Q: {question.question_text || qId}
                                                </div>
                                                <div style={{ fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                  <div style={{ display: 'flex', gap: '8px', background: 'var(--bg-tertiary)', padding: '10px', borderRadius: '6px' }}>
                                                    <span style={{ color: 'var(--text-muted)', width: '100px', flexShrink: 0, fontWeight: 600 }}>Talent Answer:</span>
                                                    <span style={{ color: isMCQ ? (isCorrect ? '#10B981' : '#EF4444') : 'var(--text-primary)', fontWeight: 700 }}>
                                                      {givenAnswer.join(', ') || <em style={{ color: 'var(--text-muted)' }}>No answer</em>}
                                                      {isMCQ && (isCorrect ? ' ✅ (Correct)' : ' ❌ (Failed)')}
                                                    </span>
                                                  </div>
                                                  {isMCQ && !isCorrect && (
                                                    <div style={{ display: 'flex', gap: '8px', background: 'var(--bg-tertiary)', padding: '10px', borderRadius: '6px' }}>
                                                      <span style={{ color: 'var(--text-muted)', width: '100px', flexShrink: 0, fontWeight: 600 }}>Correct Answer:</span>
                                                      <span style={{ color: '#10B981', fontWeight: 700 }}>{correctAnswer.join(', ')}</span>
                                                    </div>
                                                  )}
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </details>
                                    </div>
                                  )}
                                  <div style={{ background: 'var(--bg-tertiary)', padding: '16px', borderRadius: '10px', border: '1px solid var(--border-glass)', marginTop: '16px' }}>
                                    <label style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '8px', display: 'block' }}>Final Assessment Score (0-100%)</label>
                                    <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '12px' }}>Review the auto-scored MCQ and the written answers above, then assign the final composite score for this assessment.</p>
                                    <input 
                                      type="number" 
                                      min="0" max="100" 
                                      value={stageScoreInput ?? stageRecord.assessmentScore ?? ''} 
                                      onChange={e => setStageScoreInput(e.target.value === '' ? undefined : (parseInt(e.target.value) || 0))} 
                                      className="form-input" 
                                      style={{ width: '100%', fontSize: '16px', fontWeight: 800, padding: '12px', border: '2px solid var(--kongila-blue)' }} 
                                      placeholder="e.g. 85" 
                                    />
                                  </div>

                                  <div style={{ display: 'flex', gap: '12px', marginTop: '16px' }}>
                                    <button disabled={saving} onClick={() => handleStageDecision(1, 'Proceed', stageScoreInput ?? stageRecord.assessmentScore, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: 'pointer', background: '#10B981', color: '#fff', fontSize: '14px', fontWeight: 800 }}>✅ Confirm Score & Move to Interview</button>
                                    <button disabled={saving} onClick={() => handleStageDecision(1, 'Reject', stageScoreInput ?? stageRecord.assessmentScore, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>❌ Reject</button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          {/* ── STAGE 2: Behavioural Interview ── Schedule → Enter rubric scores → Mark done */}
                          {actType === 'schedule_interview' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                              {!interviewScheduled ? (
                                <>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                                    <div>
                                      <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Interview Date</label>
                                      <input type="date" value={stageInterviewDate} onChange={e => setStageInterviewDate(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px' }} />
                                    </div>
                                    <div>
                                      <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Interview Time</label>
                                      <input type="time" value={stageInterviewTime} onChange={e => setStageInterviewTime(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px' }} />
                                    </div>
                                    <div style={{ gridColumn: '1 / -1' }}>
                                      <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Video Meeting Link</label>
                                      <input type="url" value={stageInterviewLink} onChange={e => setStageInterviewLink(e.target.value)} placeholder="https://meet.google.com/..." className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px' }} />
                                    </div>
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px' }}>
                                    <button disabled={saving || !stageInterviewDate || !stageInterviewTime} onClick={() => handleStageDecision(2, 'Assign', undefined, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: !stageInterviewDate || !stageInterviewTime ? 'not-allowed' : 'pointer', background: !stageInterviewDate || !stageInterviewTime ? '#94A3B8' : 'var(--kongila-blue)', color: '#fff', fontSize: '14px', fontWeight: 800, opacity: saving ? 0.6 : 1 }}>
                                      📅 Schedule Interview & Notify Candidate
                                    </button>
                                    <button disabled={saving} onClick={() => handleStageDecision(2, 'Reject', undefined, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800, opacity: saving ? 0.6 : 1 }}>❌ Reject</button>
                                  </div>
                                </>
                              ) : (
                                <>
                                  {stageRecord.rescheduleRequested && (
                                    <div style={{ background: '#FEF3C7', padding: '16px', borderRadius: '10px', border: '1px solid #F59E0B', marginBottom: '16px' }}>
                                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#D97706', marginBottom: '6px' }}>⚠️ Reschedule Requested by Candidate</div>
                                      <div style={{ fontSize: '13px', color: '#92400E', marginBottom: '12px' }}>Reason / Preferred Time: <strong>{stageRecord.rescheduleReason}</strong></div>
                                      
                                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                                        <div>
                                          <label style={{ fontSize: '12px', fontWeight: 700, color: '#92400E', marginBottom: '8px', display: 'block' }}>New Interview Date</label>
                                          <input type="date" value={stageInterviewDate} onChange={e => setStageInterviewDate(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '10px', borderColor: '#FCD34D', background: '#FFFBEB' }} />
                                        </div>
                                        <div>
                                          <label style={{ fontSize: '12px', fontWeight: 700, color: '#92400E', marginBottom: '8px', display: 'block' }}>New Interview Time</label>
                                          <input type="time" value={stageInterviewTime} onChange={e => setStageInterviewTime(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '10px', borderColor: '#FCD34D', background: '#FFFBEB' }} />
                                        </div>
                                        <div style={{ gridColumn: '1 / -1' }}>
                                          <label style={{ fontSize: '12px', fontWeight: 700, color: '#92400E', marginBottom: '8px', display: 'block' }}>Meeting Link</label>
                                          <input type="url" value={stageInterviewLink} onChange={e => setStageInterviewLink(e.target.value)} placeholder="https://meet.google.com/..." className="form-input" style={{ width: '100%', fontSize: '14px', padding: '10px', borderColor: '#FCD34D', background: '#FFFBEB' }} />
                                        </div>
                                      </div>
                                      <div style={{ marginTop: '12px', display: 'flex', gap: '8px' }}>
                                        <button disabled={saving || !stageInterviewDate || !stageInterviewTime} onClick={() => handleStageDecision(2, 'Assign', undefined, stageNotesInput)} style={{ flex: 2, padding: '12px', borderRadius: '8px', border: 'none', cursor: !stageInterviewDate || !stageInterviewTime ? 'not-allowed' : 'pointer', background: '#F59E0B', color: '#fff', fontSize: '13px', fontWeight: 800 }}>
                                          🔄 Reschedule & Notify Candidate
                                        </button>
                                        <button disabled={saving} onClick={handleRejectReschedule} style={{ flex: 1, padding: '12px', borderRadius: '8px', border: '1px solid #D97706', cursor: 'pointer', background: 'transparent', color: '#D97706', fontSize: '13px', fontWeight: 800 }}>
                                          Keep Original Time
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                  
                                  <div style={{ background: '#8B5CF610', borderRadius: '10px', padding: '16px', border: '1px solid #8B5CF630', display: 'flex', gap: '16px', alignItems: 'center', marginBottom: '16px' }}>
                                    <div style={{ fontSize: '28px' }}>📅</div>
                                    <div>
                                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#8B5CF6', marginBottom: '4px' }}>Interview Scheduled</div>
                                      <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>{stageInterview?.date || stageRecord.interviewDate} at {stageInterview?.time || stageRecord.interviewTime}</div>
                                      {(stageInterview?.meetingLink || stageRecord.meetingLink) && <a href={stageInterview?.meetingLink || stageRecord.meetingLink} target="_blank" rel="noopener noreferrer" style={{ fontSize: '12px', color: '#8B5CF6', textDecoration: 'none', fontWeight: 600 }}>🔗 Join Meeting</a>}
                                    </div>
                                  </div>
                                  <div>
                                    <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '12px' }}>Interview Rubric Scores</div>
                                    <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '0 0 12px' }}>Score each rubric from 0 to 25. The four scores add up to the interview percentage out of 100.</p>
                                    {[
                                      { key: 'communication', label: 'Communication & Clarity', hint: 'Fluency, articulation, listening' },
                                      { key: 'behavioral', label: 'Behavioural Competencies', hint: 'STAR responses, problem-solving' },
                                      { key: 'cultural', label: 'Cultural Fit & Attitude', hint: 'Values, collaboration, initiative' },
                                      { key: 'technical', label: 'Domain Knowledge', hint: 'Role-specific expertise depth' },
                                    ].map(rubric => (
                                      <div key={rubric.key} style={{ marginBottom: '14px' }}>
                                        <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                                          <span>{rubric.label} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>— {rubric.hint}</span></span>
                                        </label>
                                        <input type="number" min="0" max="25" value={stageRubricScores[rubric.key] !== undefined ? stageRubricScores[rubric.key] : ''} onChange={e => {
                                          const raw = e.target.value;
                                          const parsed = raw === '' ? undefined : Math.min(25, Math.max(0, parseInt(raw, 10) || 0));
                                          const newScores = { ...stageRubricScores };
                                          if (parsed === undefined) delete newScores[rubric.key];
                                          else newScores[rubric.key] = parsed;
                                          setStageRubricScores(newScores);
                                          const keys = ['communication', 'behavioral', 'cultural', 'technical'];
                                          const complete = keys.every(k => newScores[k] !== undefined);
                                          const total = keys.reduce((sum, key) => sum + (newScores[key] || 0), 0);
                                          setStageScoreInput(complete ? total : undefined);
                                        }} className="form-input" style={{ width: '100%', fontSize: '14px' }} placeholder="0-25" />
                                      </div>
                                    ))}
                                    <div style={{ fontSize: '13px', color: stageScoreInput !== undefined ? '#10B981' : 'var(--text-muted)', fontWeight: 700, padding: '12px', background: stageScoreInput !== undefined ? '#10B98115' : 'var(--bg-tertiary)', borderRadius: '8px', border: `1px solid ${stageScoreInput !== undefined ? '#10B98140' : 'var(--border-glass)'}` }}>
                                      Interview score: {Object.values(stageRubricScores).reduce((sum, value) => sum + value, 0)}/100{stageScoreInput !== undefined ? ` (${stageScoreInput}%) · contributes ${Math.round(stageScoreInput * 0.3)} points to the final composite score` : ' · complete all four rubrics to calculate the percentage'}
                                    </div>
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Interview Notes & Feedback</label>
                                    <textarea value={stageNotesInput} onChange={e => setStageNotesInput(e.target.value)} placeholder="Summarise interview performance, strengths, concerns..." rows={3} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px' }}>
                                    <button disabled={saving || stageScoreInput === undefined} onClick={() => handleStageDecision(2, 'Proceed', stageScoreInput, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: saving || stageScoreInput === undefined ? 'not-allowed' : 'pointer', background: '#10B981', color: '#fff', fontSize: '14px', fontWeight: 800, opacity: saving || stageScoreInput === undefined ? 0.6 : 1 }}>{saving ? 'Saving interview scores…' : 'Submit scores & move to Personality Test'}</button>
                                    <button disabled={saving} onClick={() => handleStageDecision(2, 'Reject', stageScoreInput, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>❌ Reject</button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          {/* Stage 3: Integrated Big Five assessment and human review */}
                          {actType === 'send_personality' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                              {stageRecord.personalityAssessment?.completedAt ? (
                                <>
                                  <div style={{ padding: '16px', background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '12px' }}>
                                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#166534' }}>IPIP-50 profile submitted</div>
                                    <div style={{ fontSize: '11px', color: '#52647A', marginTop: '4px' }}>Completed {new Date(stageRecord.personalityAssessment.completedAt).toLocaleString()}. Trait values are descriptive self-report results, not a selection score or population percentile.</div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: '8px', marginTop: '14px' }}>
                                      {[
                                        ['Extraversion', 'extraversion'], ['Agreeableness', 'agreeableness'], ['Conscientiousness', 'conscientiousness'], ['Emotional sensitivity', 'emotionalSensitivity'], ['Openness', 'openness']
                                      ].map(([label, key]) => {
                                        const value = Number(stageRecord.personalityAssessment?.scores?.[key]?.score);
                                        return <div key={key} style={{ background: '#fff', border: '1px solid #DCE7DF', borderRadius: '8px', padding: '10px' }}>
                                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)' }}><span>{label}</span><span>{Number.isFinite(value) ? value : '?'}</span></div>
                                          <div style={{ height: '5px', background: '#E2E8F0', borderRadius: '5px', marginTop: '7px', overflow: 'hidden' }}><div style={{ width: `${Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0}%`, height: '100%', background: '#16A34A' }} /></div>
                                        </div>;
                                      })}
                                    </div>
                                  </div>
                                  <div style={{ maxWidth: '420px' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px', display: 'block' }}>Stage review rating (0-100)</label>
                                    <input type="number" min="0" max="100" value={stageScoreInput ?? ''} onChange={e => setStageScoreInput(e.target.value === '' ? undefined : Number(e.target.value))} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '10px' }} placeholder="Enter the rating from your approved review rubric" />
                                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>This stage rating contributes to the composite vetting grade. Apply your review criteria; do not derive it by averaging personality traits.</div>
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px' }}>
                                    <button disabled={saving || stageScoreInput === undefined} onClick={() => handleStageDecision(3, 'Proceed', stageScoreInput, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: saving || stageScoreInput === undefined ? 'not-allowed' : 'pointer', background: '#10B981', color: '#fff', fontSize: '14px', fontWeight: 800, opacity: stageScoreInput === undefined ? .55 : 1 }}>Record review and continue</button>
                                    <button disabled={saving} onClick={() => handleStageDecision(3, 'Reject', undefined, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>Reject</button>
                                  </div>
                                </>
                              ) : stageRecord.personalityLink ? (
                                <div style={{ textAlign: 'center', padding: '28px 22px', background: 'var(--bg-tertiary)', borderRadius: '12px', border: '1px dashed var(--border-glass)' }}>
                                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '6px' }}>Legacy external assessment link</div>
                                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>This candidate was assigned an external assessment before the integrated IPIP-50 flow.</div>
                                  <a href={stageRecord.personalityLink} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', background: '#10B981', color: '#fff', padding: '10px 20px', borderRadius: '8px', textDecoration: 'none', fontSize: '13px', fontWeight: 700 }}>View assessment link</a>
                                  <div style={{ maxWidth: '320px', margin: '18px auto 12px', textAlign: 'left' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px', display: 'block' }}>Stage review rating (0-100)</label>
                                    <input type="number" min="0" max="100" value={stageScoreInput ?? ''} onChange={e => setStageScoreInput(e.target.value === '' ? undefined : Number(e.target.value))} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '10px' }} />
                                  </div>
                                  <button disabled={saving || stageScoreInput === undefined} onClick={() => handleStageDecision(3, 'Proceed', stageScoreInput, stageNotesInput)} style={{ padding: '10px 20px', border: '1px solid #10B981', borderRadius: '8px', background: 'transparent', color: '#10B981', fontSize: '13px', fontWeight: 700 }}>Record review and continue</button>
                                </div>
                              ) : (
                                <div style={{ textAlign: 'center', padding: '28px 22px', background: 'var(--bg-tertiary)', borderRadius: '12px', border: '1px dashed var(--border-glass)' }}>
                                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '6px' }}>Waiting for candidate assessment</div>
                                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '18px' }}>The candidate can complete the integrated IPIP-50 from Vetting Progress. The profile will appear here after submission.</div>
                                  <button disabled={saving} onClick={() => handleStageDecision(3, 'Reject', undefined, stageNotesInput)} style={{ padding: '10px 18px', borderRadius: '8px', border: '1px solid #EF4444', background: '#EF444415', color: '#EF4444', fontSize: '13px', fontWeight: 800 }}>Reject</button>
                                </div>
                              )}
                            </div>
                          )}

                          {/* ── STAGE 4: Remote Readiness ── Checklist + score */}
                          {actType === 'remote_readiness' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                              {stageRecord.remoteReadiness && (
                                <div style={{ border: '1px solid var(--border-glass)', borderRadius: '10px', padding: '14px', background: 'var(--surface)' }}>
                                  <div style={{ fontSize: '12px', fontWeight: 750, color: 'var(--text-primary)', marginBottom: '10px' }}>Candidate connection and device report</div>
                                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: '8px' }}>
                                    {[
                                      ['Download', stageRecord.remoteReadiness.downloadMbps == null ? 'Not provided' : `${stageRecord.remoteReadiness.downloadMbps} Mbps`],
                                      ['Upload', stageRecord.remoteReadiness.uploadMbps == null ? 'Not measured' : `${stageRecord.remoteReadiness.uploadMbps} Mbps`],
                                      ['Latency', stageRecord.remoteReadiness.latencyMs == null ? 'Not measured' : `${stageRecord.remoteReadiness.latencyMs} ms`],
                                      ['Jitter', stageRecord.remoteReadiness.jitterMs == null ? 'Not measured' : `${stageRecord.remoteReadiness.jitterMs} ms`],
                                    ].map(([label, value]) => <div key={label} style={{ padding: '9px', background: 'var(--surface-muted)', borderRadius: '7px' }}><div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{label}</div><div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', marginTop: '3px' }}>{value}</div></div>)}
                                  </div>
                                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '9px' }}>{stageRecord.remoteReadiness.deviceType} · {stageRecord.remoteReadiness.operatingSystem} · {stageRecord.remoteReadiness.browser} · {stageRecord.remoteReadiness.viewport}px · {stageRecord.remoteReadiness.provider === 'LibreSpeed' ? 'Measured with LibreSpeed' : 'Self-reported speed'} · {new Date(stageRecord.remoteReadiness.testedAt).toLocaleString()}</div>
                                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>Candidate confirmation: backup power and suitable hardware {stageRecord.remoteReadiness.hasBackupPowerAndSuitableHardware ? 'confirmed' : 'not confirmed'}; quiet workspace {stageRecord.remoteReadiness.hasQuietWorkspace ? 'confirmed' : 'not confirmed'}.</div>
                                </div>
                              )}
                              <div>
                                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '12px' }}>Remote Readiness Checklist</div>
                                {[
                                  { label: 'Stable Internet Connection (≥10 Mbps)', key: 'internet' },
                                  { label: 'Adequate Laptop / Desktop Hardware', key: 'hardware' },
                                  { label: 'Power Backup (UPS / Generator)', key: 'power' },
                                  { label: 'Quiet, Professional Workspace', key: 'workspace' },
                                  { label: 'Communication Tools Installed (Slack, Zoom, etc.)', key: 'comms' },
                                  { label: 'Available for Overlap Hours', key: 'hours' },
                                ].map((item, i) => (
                                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 0', borderBottom: i < 5 ? '1px solid var(--border-glass)' : 'none' }}>
                                    <input type="checkbox" id={`rr_${item.key}`} style={{ width: '16px', height: '16px', accentColor: '#F59E0B' }} />
                                    <label htmlFor={`rr_${item.key}`} style={{ fontSize: '13px', color: 'var(--text-secondary)', cursor: 'pointer' }}>{item.label}</label>
                                  </div>
                                ))}
                              </div>
                              <div>
                                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                                  <span>Remote Readiness Score (0–100)</span>
                                </label>
                                <input type="number" min="0" max="100" value={stageScoreInput ?? ''} onChange={e => setStageScoreInput(e.target.value === '' ? undefined : (parseInt(e.target.value) || 0))} className="form-input" style={{ width: '100%', fontSize: '14px' }} placeholder="0-100" />
                              </div>
                              <div>
                                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Notes</label>
                                <textarea value={stageNotesInput} onChange={e => setStageNotesInput(e.target.value)} placeholder="Note any concerns about remote readiness..." rows={3} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                              </div>
                              <div style={{ display: 'flex', gap: '12px' }}>
                                <button disabled={saving} onClick={() => handleStageDecision(4, 'Proceed', stageScoreInput, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: 'pointer', background: '#10B981', color: '#fff', fontSize: '14px', fontWeight: 800 }}>✅ Remote Ready — Move to Work Simulation</button>
                                <button disabled={saving} onClick={() => handleStageDecision(4, 'Reject', stageScoreInput, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>❌ Reject</button>
                              </div>
                            </div>
                          )}

                          {/* ── STAGE 5: Work Simulation ── Assign task → Wait for submission → Score → Mark done */}
                          {actType === 'assign_task' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                              {!stageRecord.taskId ? (
                                <>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Task Title</label>
                                    <input type="text" value={stageTaskTitle} onChange={e => setStageTaskTitle(e.target.value)} placeholder="e.g. Build a REST API for User Management" className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Task Requirements</label>
                                    <textarea value={stageTaskDescription} onChange={e => setStageTaskDescription(e.target.value)} placeholder="Describe what the candidate must build, deliver, or demonstrate..." rows={4} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Submission Type required</label>
                                    <select value={stageSubmissionType} onChange={e => setStageSubmissionType(e.target.value as any)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px', marginBottom: '16px' }}>
                                      <option value="link">Submission Link (e.g., GitHub, Figma, Google Drive)</option>
                                      <option value="text">Essay / Text Response</option>
                                      <option value="file">File Upload (PDF, Zip, Image, etc.)</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Submission Deadline</label>
                                    <input type="date" value={stageDeadlineInput} onChange={e => setStageDeadlineInput(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px' }}>
                                    <button disabled={saving || !stageTaskTitle} onClick={() => handleStageDecision(5, 'Assign', undefined, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: !stageTaskTitle ? 'not-allowed' : 'pointer', background: !stageTaskTitle ? '#94A3B8' : '#F97316', color: '#fff', fontSize: '14px', fontWeight: 800, opacity: saving ? 0.6 : 1 }}>
                                      📝 Assign Task & Notify Candidate
                                    </button>
                                    <button disabled={saving} onClick={() => handleStageDecision(5, 'Reject', undefined, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>❌ Reject</button>
                                  </div>
                                </>
                              ) : (
                                <>
                                  {/* The candidate's submission.
                                      advance.ts writes it to the stage record as
                                      submissionData and nothing anywhere read it, so a
                                      reviewer was asked to score work they could not see
                                      and the screen said "Awaiting Submission" even when
                                      one had arrived. */}
                                  {(() => {
                                    // The task row is the record now.
                                    //
                                    // The candidate's portal used to post the work to
                                    // /api/vetting/advance, which parked it on the stage
                                    // as submissionData. It goes to the work simulation
                                    // table instead, so read that first and keep
                                    // submissionData as the fallback for stages
                                    // submitted before the change.
                                    const taskRow = workSimulationTasks.find(
                                      (t: any) => String(t.id) === String(stageRecord.taskId)
                                    );
                                    const submission = (taskRow && taskRow.submittedAt)
                                      ? {
                                          text: taskRow.submissionText,
                                          link: /^https?:/i.test(String(taskRow.submissionUrl || ''))
                                            ? taskRow.submissionUrl : null,
                                          fileUrl: /^https?:/i.test(String(taskRow.submissionUrl || ''))
                                            ? null : taskRow.submissionUrl,
                                          submittedAt: taskRow.submittedAt
                                        }
                                      : (stageRecord as any).submissionData;
                                    if (!submission) {
                                      return (
                                        <div style={{ background: '#F9731610', borderRadius: '10px', padding: '16px', border: '1px solid #F9731630' }}>
                                          <div style={{ fontSize: '12px', fontWeight: 700, color: '#F97316', marginBottom: '4px' }}>📝 Task Assigned — Awaiting Submission</div>
                                          <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                                            Task ID: {stageRecord.taskId}{stageRecord.deadline && ` · Deadline: ${new Date(stageRecord.deadline).toLocaleDateString()}`}
                                          </div>
                                        </div>
                                      );
                                    }

                                    const text = submission.text || submission.essay || submission.response || submission.notes;
                                    const link = submission.link || submission.url || submission.submissionUrl;
                                    const file = submission.fileUrl || submission.file_url || submission.attachmentUrl;
                                    const submittedAt = submission.submittedAt || submission.submitted_at || stageRecord.completedAt;

                                    return (
                                      <div style={{ background: '#10B98110', borderRadius: '10px', padding: '18px', border: '1px solid #10B98130' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                          <div style={{ fontSize: '12px', fontWeight: 800, color: '#047857' }}>✅ Submission received</div>
                                          {submittedAt && (
                                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                              {new Date(submittedAt).toLocaleString()}
                                              {stageRecord.deadline && new Date(submittedAt) > new Date(stageRecord.deadline) && (
                                                <span style={{ color: '#DC2626', fontWeight: 700 }}> · after the deadline</span>
                                              )}
                                            </div>
                                          )}
                                        </div>

                                        {link && (
                                          <div style={{ marginBottom: '10px' }}>
                                            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>Submitted link</div>
                                            <a href={link} target="_blank" rel="noopener noreferrer" style={{ fontSize: '13px', color: 'var(--kongila-blue)', wordBreak: 'break-all' }}>{link}</a>
                                          </div>
                                        )}

                                        {file && (
                                          <div style={{ marginBottom: '10px' }}>
                                            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>Submitted file</div>
                                            <a href={file} target="_blank" rel="noopener noreferrer" style={{ fontSize: '13px', color: 'var(--kongila-blue)', wordBreak: 'break-all' }}>Open the file</a>
                                          </div>
                                        )}

                                        {text && (
                                          <div>
                                            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>Written response</div>
                                            <div style={{ fontSize: '13px', color: 'var(--text-primary)', whiteSpace: 'pre-wrap', background: 'var(--bg-tertiary)', padding: '12px', borderRadius: '8px', maxHeight: '280px', overflowY: 'auto' }}>
                                              {text}
                                            </div>
                                          </div>
                                        )}

                                        {!link && !file && !text && (
                                          <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                                            The candidate submitted, but the response is empty. Ask them to resubmit before scoring.
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                                      <span>Work Simulation Score (0–100)</span>
                                      <span style={{ color: '#F97316', fontWeight: 800 }}>{stageScoreInput ?? '\u2014'}</span>
                                    </label>
                                    <input type="range" min="0" max="100" value={stageScoreInput ?? 0} onChange={e => setStageScoreInput(parseInt(e.target.value))} style={{ width: '100%', accentColor: '#F97316' }} />
                                  </div>
                                  <div>
                                    <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Reviewer Notes</label>
                                    <textarea value={stageNotesInput} onChange={e => setStageNotesInput(e.target.value)} placeholder="Evaluate quality, correctness, approach..." rows={3} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                                  </div>
                                  <div style={{ display: 'flex', gap: '12px' }}>
                                    <button disabled={saving} onClick={() => handleStageDecision(5, 'Proceed', stageScoreInput, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: 'pointer', background: '#10B981', color: '#fff', fontSize: '14px', fontWeight: 800 }}>✅ Mark Submission Reviewed — Move to Final Review</button>
                                    <button disabled={saving} onClick={() => handleStageDecision(5, 'Reject', stageScoreInput, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>❌ Reject</button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          {/* ── STAGE 6: Final Review ── Compliance + lock grade */}
                          {actType === 'final_review' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                              <div>
                                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '12px' }}>Final Compliance Checklist</div>
                                {[
                                  'References checked and verified',
                                  'Identity documents validated',
                                  'No red flags in background check',
                                  'Talent Agreement signed',
                                  'Composite grade confirmed by review panel',
                                ].map((item, i) => (
                                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 0', borderBottom: i < 4 ? '1px solid var(--border-glass)' : 'none' }}>
                                    <input type="checkbox" id={`fr_${i}`} style={{ width: '16px', height: '16px', accentColor: '#EAB308' }} />
                                    <label htmlFor={`fr_${i}`} style={{ fontSize: '13px', color: 'var(--text-secondary)', cursor: 'pointer' }}>{item}</label>
                                  </div>
                                ))}
                              </div>
                              <div style={{ background: 'var(--bg-tertiary)', borderRadius: '10px', padding: '16px' }}>
                                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px' }}>Composite Vetting Score (Auto-calculated)</div>
                                {(() => {
                                  // The panel where the grade is locked. It
                                  // must say outright when a stage has not
                                  // been scored, because the composite counts
                                  // an unscored stage as zero and a grade
                                  // issued on a partial set is not a grade.
                                  const state = vettingScoreState(selectedTalent.vettingScores);
                                  return (
                                    <>
                                      <div style={{ fontSize: '28px', fontWeight: 900, color: getGradeColor(selectedTalent.grade) }}>
                                        {state.isScored ? `${state.score}/100` : 'Not scored'} — {selectedTalent.grade || 'Ungraded'}
                                      </div>
                                      {!state.isFullyScored && (
                                        <div style={{ fontSize: '12px', color: '#B45309', marginTop: '8px', lineHeight: 1.6 }}>
                                          Not every stage has a score yet. Still to be scored: {state.missingDimensions.join(', ')}. Each counts as zero until it is entered, so no grade is issued while any remain.
                                        </div>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                              <div>
                                <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Final Review Notes</label>
                                <textarea value={stageNotesInput} onChange={e => setStageNotesInput(e.target.value)} placeholder="Add final panel comments and recommendations..." rows={3} className="form-input" style={{ width: '100%', resize: 'none', fontSize: '14px', padding: '12px' }} />
                              </div>
                              <div style={{ display: 'flex', gap: '12px' }}>
                                <button disabled={saving} onClick={() => handleStageDecision(6, 'Proceed', undefined, stageNotesInput)} style={{ flex: 2, padding: '14px', borderRadius: '10px', border: 'none', cursor: 'pointer', background: 'linear-gradient(135deg, #EAB308, #D97706)', color: '#fff', fontSize: '14px', fontWeight: 800, boxShadow: '0 4px 12px rgba(234,179,8,0.3)' }}>
                                  ⭐ Mark Fully Vetted — Lock Grade & Status
                                </button>
                                <button disabled={saving} onClick={() => handleStageDecision(6, 'Reject', undefined, stageNotesInput)} style={{ flex: 1, padding: '14px', borderRadius: '10px', border: '1px solid #EF4444', cursor: 'pointer', background: '#EF444415', color: '#EF4444', fontSize: '14px', fontWeight: 800 }}>❌ Reject</button>
                              </div>
                            </div>
                          )}

                        </div>
                      </GlassCard>
                    );
                  })()}
                </div>




                {/* ── BOTTOM: HISTORY & BREAKDOWN ── */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: '24px', alignItems: 'start' }}>
                  {/* Left Column: History & Upcoming */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <h3 style={{ fontSize: '16px', fontWeight: 800, margin: '0' }}>Vetting Pipeline Journey</h3>
                    
                    <div style={{ background: 'var(--bg-primary)', borderRadius: '12px', border: '1px solid var(--border-glass)', padding: '20px' }}>
                      {VETTING_STAGES.map((stageMeta, idx) => {
                        const pipeline = selectedTalent.vettingPipeline || [];
                        const stageRecord = pipeline[idx];
                        const isPassed = stageRecord?.status === 'passed' || stageRecord?.status === 'skipped';
                        const isFailed = stageRecord?.status === 'failed';
                        const currentStageIdx = pipeline.findIndex(s => s.status !== 'passed' && s.status !== 'skipped');
                        const activeIdx = currentStageIdx === -1 && pipeline.length > 0 ? VETTING_STAGES.length : (currentStageIdx === -1 ? 0 : currentStageIdx);
                        const isUpcoming = idx > activeIdx;
                        const isActive = idx === activeIdx;

                        if (isActive) return null; // Don't show active in the history log, it's above

                        if (isUpcoming) {
                          // Greyed out locked item
                          return (
                            <div key={idx} style={{ display: 'flex', gap: '16px', padding: '12px 0', borderBottom: idx < VETTING_STAGES.length - 1 ? '1px solid var(--border-glass)' : 'none', opacity: 0.5 }}>
                              <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>🔒</div>
                              <div>
                                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>Stage {idx + 1}: {stageMeta.name}</div>
                                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Locked — Complete previous stages</div>
                              </div>
                            </div>
                          );
                        }

                        // Passed or Failed historical item
                        return (
                          <div key={idx} style={{ display: 'flex', gap: '16px', padding: '16px 0', borderBottom: idx < VETTING_STAGES.length - 1 ? '1px solid var(--border-glass)' : 'none' }}>
                            <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: isPassed ? '#10B98120' : '#EF444420', color: isPassed ? '#10B981' : '#EF4444', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: '14px' }}>
                              {isPassed ? '✅' : '❌'}
                            </div>
                            <div style={{ flex: 1 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                <div>
                                  <div style={{ fontSize: '14px', fontWeight: 800 }}>Stage {idx + 1}: {stageMeta.name}</div>
                                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                    {stageRecord?.completedAt ? new Date(stageRecord.completedAt).toLocaleDateString() : 'Completed'}
                                    {stageRecord?.score != null && <span style={{ marginLeft: '12px', fontWeight: 700, color: stageMeta.color }}>Score: {stageRecord.score}/100</span>}
                                  </div>
                                </div>
                                <Chip label={stageRecord?.status === 'skipped' ? 'Skipped' : isPassed ? 'Passed' : 'Rejected'} />
                              </div>
                                {stageRecord?.notes && (
                                  <div style={{ marginTop: '8px', fontSize: '12px', color: 'var(--text-secondary)', background: 'var(--bg-tertiary)', padding: '10px 12px', borderRadius: '8px', borderLeft: `3px solid ${isPassed ? '#10B981' : '#EF4444'}` }}>
                                    "{stageRecord.notes}"
                                  </div>
                                )}
                                {idx === 1 && stageRecord?.assessmentId && (
                                  (() => {
                                    const sResult = assessmentResults.find((r: any) =>
                                      r.assessmentId === stageRecord.assessmentId &&
                                      (r.talentId === selectedTalent.id || r.talentSkillAssessmentId)
                                    );
                                    if (!sResult) return null;
                                    return (
                                      <div style={{ marginTop: '12px', background: 'var(--bg-tertiary)', borderRadius: '10px', padding: '12px', border: '1px solid var(--border-glass)' }}>
                                        <details>
                                          <summary style={{ fontSize: '12px', fontWeight: 700, color: '#10B981', cursor: 'pointer', outline: 'none', padding: '8px', background: 'var(--bg-primary)', borderRadius: '6px', border: '1px solid var(--border-glass)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                            🔍 View Full Assessment Results
                                          </summary>
                                          <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                                            {/* Subjective Answers */}
                                            {sResult.subjectiveAnswers && Object.keys(sResult.subjectiveAnswers).length > 0 && (
                                              <div>
                                                <div style={{ fontSize: '11px', fontWeight: 800, color: '#8B5CF6', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Written Answers</div>
                                                {Object.entries(sResult.subjectiveAnswers).map(([qId, answer]: [string, any]) => {
                                                  const question = assessmentQuestions.find(q => q.id === qId);
                                                  return (
                                                    <div key={qId} style={{ marginBottom: '8px' }}>
                                                      <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '4px' }}>Q: {question?.question_text || qId}</div>
                                                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)', background: 'var(--bg-primary)', padding: '8px', borderRadius: '4px', border: '1px solid var(--border-glass)' }}>{answer || <em style={{color: 'var(--text-muted)'}}>No answer provided</em>}</div>
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            )}
                                            
                                            {/* MCQ Answers */}
                                            {sResult.answers && Object.keys(sResult.answers).length > 0 && (
                                              <div>
                                                <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Multiple Choice Answers</div>
                                                {Object.entries(sResult.answers).map(([qId, answer]: [string, any]) => {
                                                  const question = assessmentQuestions.find(q => q.id === qId);
                                                  if (!question || question.type !== 'multiple_choice') return null;
                                                  const correctAnswer: string[] = Array.isArray(question.correct_answer) ? question.correct_answer : (question.correct_answer ? [question.correct_answer] : []);
                                                  const givenAnswer: string[] = Array.isArray(answer) ? answer : (answer ? [answer] : []);
                                                  const isCorrect = correctAnswer.length === givenAnswer.length && correctAnswer.every((c: string) => givenAnswer.includes(c));
                                                  
                                                  return (
                                                    <div key={qId} style={{ padding: '8px', background: 'var(--bg-primary)', borderRadius: '6px', border: `1px solid ${isCorrect ? '#10B98140' : '#EF444440'}`, marginBottom: '6px' }}>
                                                      <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '4px' }}>Q: {question.question_text || qId}</div>
                                                      <div style={{ fontSize: '11px', display: 'flex', gap: '8px' }}>
                                                        <span style={{ color: 'var(--text-muted)' }}>Talent:</span>
                                                        <span style={{ color: isCorrect ? '#10B981' : '#EF4444', fontWeight: 700 }}>{givenAnswer.join(', ') || <em style={{color: 'var(--text-muted)'}}>No answer</em>}</span>
                                                        {!isCorrect && (
                                                          <>
                                                            <span style={{ color: 'var(--text-muted)', marginLeft: '8px' }}>Correct:</span>
                                                            <span style={{ color: '#10B981', fontWeight: 700 }}>{correctAnswer.join(', ')}</span>
                                                          </>
                                                        )}
                                                      </div>
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            )}
                                          </div>
                                        </details>
                                      </div>
                                    );
                                  })()
                                )}
                                <div style={{ marginTop: '12px' }}>
                                  <button onClick={() => handleReAssess(idx)} disabled={saving} style={{ background: 'transparent', border: '1px solid #DDE2EC', color: '#6B7A99', fontSize: '11px', fontWeight: 700, padding: '4px 8px', borderRadius: '4px', cursor: 'pointer' }}>
                                    🔄 Ops Lead Override: Re-Assess
                                  </button>
                                </div>
                              </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right Column: Score Breakdown */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <GlassCard style={{ padding: '20px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Manual Score Override</div>
                        <button onClick={() => {
                          if (!editScoresMode) {
                            setEditScores({ ...selectedTalent.vettingScores });
                            setEditScoresMode(true);
                          } else {
                            setSaving(true);
                            // Through the vetting route, which computes
                            // the grade from the scores. This posted the
                            // whole talents array to /api/db with a grade
                            // worked out in the browser.
                            apiFetch('/api/vetting', {
                              method: 'POST',
                              body: JSON.stringify({ action: 'scores', talentId: selectedTalent.id, scores: editScores })
                            })
                              .then(async (res) => {
                                const result = await res.json().catch(() => ({}));
                                if (!res.ok) {
                                  alert(result?.error || 'Those scores were not saved.');
                                  setSaving(false);
                                  return;
                                }
                                const updatedTalent = {
                                  ...selectedTalent,
                                  vettingScores: result.scores,
                                  grade: result.grade,
                                  vettingStatus: result.vettingStatus
                                } as any;
                                setTalents(prev => prev.map(t => t.id === selectedTalent.id ? updatedTalent : t));
                                setSelectedTalent(updatedTalent);
                                setEditScoresMode(false);
                                setSaving(false);
                              });
                          }
                        }} style={{ fontSize: '11px', fontWeight: 800, color: editScoresMode ? '#10B981' : 'var(--kongila-blue)', background: 'none', border: 'none', cursor: 'pointer', padding: '4px' }}>
                          {editScoresMode ? 'Save Scores' : 'Edit Override'}
                        </button>
                      </div>
                      <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '16px', lineHeight: 1.5 }}>
                        Scores are automatically updated when passing stages. You can manually override them below if needed.
                      </p>
                      {[
                        { label: 'Skill Assessment', key: 'technical', value: editScoresMode ? editScores.technical : selectedTalent.vettingScores.technical, weight: '30%', color: '#3B82F6' },
                        { label: 'Behavioural Interview', key: 'behavioral', value: editScoresMode ? editScores.behavioral : selectedTalent.vettingScores.behavioral, weight: '30%', color: '#8B5CF6' },
                        { label: 'Personality Test', key: 'personality', value: editScoresMode ? editScores.personality : selectedTalent.vettingScores.personality, weight: '10%', color: '#10B981' },
                        { label: 'Remote Readiness', key: 'remoteReadiness', value: editScoresMode ? editScores.remoteReadiness : selectedTalent.vettingScores.remoteReadiness, weight: '10%', color: '#F59E0B' },
                        { label: 'Work Simulation', key: 'workSimulation', value: editScoresMode ? editScores.workSimulation : selectedTalent.vettingScores.workSimulation, weight: '20%', color: '#F97316' },
                      ].map(({ label, key, value, weight, color }) => (
                        <div key={label} style={{ marginBottom: '10px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', marginBottom: '4px' }}>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{label} <span style={{ color: 'var(--text-muted)' }}>({weight})</span></span>
                            {editScoresMode ? (
                              <input type="number" min="0" max="100" value={value} onChange={e => setEditScores(prev => ({ ...prev, [key]: parseInt(e.target.value) || 0 }))} style={{ width: '40px', background: 'var(--bg-primary)', border: '1px solid var(--border-glass)', color: '#fff', fontSize: '11px', padding: '2px 4px', borderRadius: '4px', textAlign: 'right' }} />
                            ) : (
                              <span style={{ fontWeight: 800, color }}>{value ?? '—'}</span>
                            )}
                          </div>
                          <div style={{ height: '4px', background: 'var(--border-glass)', borderRadius: '2px', overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${value || 0}%`, background: color }} />
                          </div>
                        </div>
                      ))}
                    </GlassCard>

                    {/* Compliance Documents Summary */}
                    <GlassCard style={{ padding: '20px' }}>
                      <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '16px' }}>Compliance Documents</div>
                      {(() => {
                        const required = documents.filter(d => !d.userId && d.isMandatory && !d.isHidden);
                        const signedCount = required.filter(d => d.signedByTalentIds?.includes(selectedTalent.id)).length;
                        const compliant = signedCount === required.length;
                        return <div style={{ marginBottom: 12, fontSize: 12, fontWeight: 700, color: compliant ? '#047857' : '#B45309' }}>{signedCount}/{required.length} signed · {compliant ? 'All required documents complete' : 'Signature required'}</div>;
                      })()}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {documents.filter(d => d.userId === selectedTalent.id || (d.isMandatory && !d.userId)).length === 0 ? (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>No compliance documents assigned.</span>
                        ) : (
                          documents.filter(d => d.userId === selectedTalent.id || (d.isMandatory && !d.userId)).map(doc => {
                            const isSigned = doc.status === 'signed' || doc.status === 'verified' || Boolean(doc.signedByTalentIds?.includes(selectedTalent.id));
                            return (
                              <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px', background: 'var(--bg-tertiary)', borderRadius: '8px', fontSize: '11px' }}>
                                <span style={{ fontWeight: 600 }}>{doc.name}</span>
                                <Chip label={isSigned ? 'Signed' : 'Pending'} />
                              </div>
                            );
                          })
                        )}
                      </div>
                    </GlassCard>

                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      );

      // ── MATCHING ────────────────────────────────────────────────────────────
      case 'matching': return (
        <div>
          <div className="page-header"><div><h1 className="page-title">Intake Request & Shortlist Matcher</h1><p className="page-subtitle">Review client intakes, inspect matches, override shortlists.</p></div></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 2fr', gap: '32px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <GlassCard>
                <h2 style={{ fontSize: '16px', marginBottom: '14px' }}>Active Role Intakes</h2>
                {requests.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>No requests logged.</p> : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {requests.map(req => (
                      <div key={req.id} onClick={() => setSelectedRequest(selectedRequest?.id === req.id ? null : req as any)} style={{ padding: '12px', borderRadius: '10px', border: `1px solid ${selectedRequest?.id === req.id ? 'var(--kongila-blue)' : 'var(--border-glass)'}`, background: selectedRequest?.id === req.id ? 'var(--kongila-blue-glow)' : 'var(--bg-tertiary)', cursor: 'pointer' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}><strong>{req.serviceType}</strong><Chip label={req.status} /></div>
                        <div style={{ fontSize: '13px', fontWeight: 600 }}>{requestTitle(req as any)}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>Client: {req.clientName}</div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>

              <GlassCard>
                <h2 style={{ fontSize: '16px', marginBottom: '14px' }}>Pending Re-hire Requests</h2>
                {rehireRequests.filter(r => r.status === 'Pending').length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>None pending.</p> : rehireRequests.filter(r => r.status === 'Pending').map(rehire => (
                  <div key={rehire.id} style={{ padding: '14px', background: 'var(--bg-tertiary)', borderRadius: '10px', marginBottom: '10px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--accent-cyan)', fontWeight: 700, textTransform: 'uppercase', marginBottom: '4px' }}>Re-hire Proposal · {rehire.commitmentLevel}</div>
                    <div style={{ fontWeight: 700, fontSize: '14px' }}>{rehire.talentName}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Role: {rehire.role} · {formatCurrency(rehire.proposedRate)}/mo</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Start: {rehire.proposedStartDate}</div>
                    {rehire.notes && <div style={{ background: 'var(--bg-primary)', borderRadius: '6px', padding: '8px', fontSize: '11px', color: 'var(--text-muted)', marginTop: '8px' }}><em>Notes:</em> "{rehire.notes}"</div>}
                    <NeonButton onClick={() => handleApproveRehire(rehire.id)} style={{ width: '100%', marginTop: '12px', background: 'var(--accent-cyan)', color: '#000', padding: '7px', fontSize: '11px' }}>Approve & Schedule Re-hire</NeonButton>
                  </div>
                ))}
              </GlassCard>
            </div>

            <div>
              {!selectedRequest ? (
                <GlassCard style={{ textAlign: 'center', padding: '40px' }}><div style={{ fontSize: '40px', marginBottom: '12px' }}>🤝</div><p style={{ color: 'var(--text-secondary)' }}>Select a client request to audit matched candidates.</p></GlassCard>
              ) : (
                <div>
                  <h3 style={{ fontSize: '17px', fontWeight: 700, marginBottom: '16px' }}>Matches: {selectedRequest.serviceType}</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {matches.filter(m => m.requestId === selectedRequest.id).map(match => {
                      const talent = talents.find(t => t.id === match.talentId);
                      if (!talent) return null;
                      return (
                        <GlassCard key={match.id}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                            <div style={{ flex: 1, paddingRight: '16px' }}>
                              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '6px' }}>
                                {talent.avatar && <img src={talent.avatar} alt="" style={{ width: '36px', height: '36px', borderRadius: '50%', objectFit: 'cover' }} />}
                                <div>
                                  <div style={{ fontWeight: 700, fontSize: '14px' }}>{talent.name}</div>
                                  <div style={{ fontSize: '12px', color: 'var(--accent-cyan)' }}>{talent.title}</div>
                                </div>
                                <span style={{ fontWeight: 800, color: getGradeColor(talent.grade), fontSize: '13px' }}>Grade: {talent.grade}</span>
                                <Chip label={match.status} />
                              </div>
                              <div style={{ display: 'flex', gap: '16px', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '10px' }}>
                                <span>Skills: {match.breakdown.skillFit}%</span>
                                <span>Personality: {match.breakdown.personalityFit}%</span>
                                <span>Availability: {match.breakdown.availability}%</span>
                              </div>
                              {(match as any).status === 'Interview Requested' && (
                                <div style={{ padding: '10px', background: 'rgba(0,71,204,0.05)', border: '1px solid rgba(0,71,204,0.15)', borderRadius: '8px', fontSize: '12px', marginTop: '8px' }}>
                                  <strong style={{ color: 'var(--kongila-blue)' }}>📅 Proposed:</strong> {(match as any).requestedDate} at {(match as any).requestedTime} ({(match as any).requestedDuration} mins)
                                  {(match as any).requestedNotes && <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)' }}><em>Notes:</em> "{(match as any).requestedNotes}"</p>}
                                </div>
                              )}
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--accent-green)', marginBottom: '8px' }}>{match.score}% FIT</div>
                              {match.status === 'Applied' && <NeonButton onClick={() => handlePushMatch(match.id)}>Approve & Shortlist</NeonButton>}
                              {(match as any).status === 'Interview Requested' && <NeonButton onClick={() => handleAcceptInterviewRequest(match.id)} style={{ background: 'var(--accent-cyan)', color: '#000' }}>Accept & Schedule</NeonButton>}
                              {(match as any).status === 'Interview Scheduled' && <Chip label="✓ Scheduled" />}
                            </div>
                          </div>
                        </GlassCard>
                      );
                    })}
                    {matches.filter(m => m.requestId === selectedRequest.id).length === 0 && <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '16px' }}>No candidates shortlisted yet.</p>}
                  </div>

                  <div style={{ marginTop: '32px', borderTop: '1px solid var(--border-glass)', paddingTop: '24px' }}>
                    <h3 style={{ fontSize: '16px', marginBottom: '8px' }}>Vetted Candidates Directory</h3>
                    <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>Manually shortlist candidates for this request.</p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {talents.filter(t => (t.vettingStatus === 'Vetted' || t.grade === 'A' || t.grade === 'B' || t.grade === 'A+') && !matches.some(m => m.requestId === selectedRequest.id && m.talentId === t.id)).map(t => (
                        <GlassCard key={t.id} style={{ padding: '14px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              {t.avatar && <img src={t.avatar} alt="" style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover' }} />}
                              <div>
                                <div style={{ fontWeight: 600, fontSize: '13px' }}>{t.name}</div>
                                <div style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>{t.title}</div>
                                <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>{t.skills.slice(0, 4).join(', ')}</div>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <span style={{ fontWeight: 800, color: getGradeColor(t.grade), fontSize: '12px' }}>{t.grade}</span>
                              <NeonButton onClick={() => handleShortlistCandidate(t.id)} disabled={t.vettingStatus !== 'Vetted'} style={{ padding: '6px 12px', fontSize: '11px', opacity: t.vettingStatus !== 'Vetted' ? 0.5 : 1, cursor: t.vettingStatus !== 'Vetted' ? 'not-allowed' : 'pointer' }}>+ Shortlist</NeonButton>
                            </div>
                          </div>
                        </GlassCard>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      );

      // ── CONTRACTS ──────────────────────────────────────────────────────────
      case 'contracts': return (
        <ContractsManager
          contracts={contracts}
          contractTemplates={contractTemplates}
          talents={talents}
          organizations={organizations}
          requests={requests}
          offers={offers}
          permissions={currentPermissions}
          auditLogs={auditLogs}
          setContracts={setContracts}
          setContractTemplates={setContractTemplates}
          setAuditLogs={setAuditLogs}
        />
      );

      // ── ACTIVE WORK ────────────────────────────────────────────────────────
      // Its own module, not a tab inside Contracts. Contracts is paperwork;
      // this is the work itself, and an account manager opening it wants
      // their people rather than a contract queue.
      case 'engagements': return (
        <EngagementsManager
          currentAdminId={currentAdminId}
          permissions={currentPermissions}
        />
      );

      // ── CONTRACT TEMPLATES ─────────────────────────────────────────────────
      // Withdrawn, not deleted. Contracts are uploaded now: the wording is
      // settled between people in a document, so a template manager sits
      // between an operator and the thing they are trying to do. The module
      // and its tables are untouched, so putting the sidebar entry and this
      // case back is all it takes to return to generated contracts.

      // ── FINANCE MANAGER ────────────────────────────────────────────────────
      case 'payroll': return renderPayrollTab();
      case 'finance': return (
        <FinanceManager
          invoices={invoices}
          talentPayouts={talentPayouts}
          feeConfigs={feeConfigs}
          feeAuditLogs={feeAuditLogs}
          talents={talents}
          contracts={contracts}
          documents={documents}
          organizations={organizations}
          syncFromDb={syncFromDb}
        />
      );

      // ── COMPLIANCE DOCS ────────────────────────────────────────────────────

      // ── SKILL ASSESSMENTS ──────────────────────────────────────────────────
      case 'compliance': return (
        <ComplianceManager
          documents={documents}
          talents={talents}
          auditLogs={auditLogs}
          setDocuments={setDocuments}
          setAuditLogs={setAuditLogs}
          openCreate={showDocModal}
          onCloseCreate={() => setShowDocModal(false)}
        />
      );

      case 'assessments': return (
        <div>
          <div className="page-header">
            <div><h1 className="page-title">Skill Assessments</h1><p className="page-subtitle">Create and manage technical assessments — assign to talents, track results.</p></div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={() => setShowResultModal(true)} className="btn-secondary" style={{ fontSize: '13px', height: '40px', padding: '0 16px', borderRadius: '10px' }}>Record Result</button>
              <button onClick={() => setShowAssessmentModal(true)} className="btn-primary" style={{ fontSize: '13px', height: '40px', padding: '0 18px', borderRadius: '10px' }}>+ Create Assessment</button>
            </div>
          </div>

          {assessments.length === 0 ? (
            <GlassCard style={{ textAlign: 'center', padding: '60px' }}>
              <div style={{ fontSize: '48px', marginBottom: '12px' }}>🎯</div>
              <h3 style={{ fontSize: '17px', fontWeight: 600, marginBottom: '8px' }}>No Assessments Yet</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '20px' }}>Create skill assessments to evaluate talent technical proficiency.</p>
              <button onClick={() => setShowAssessmentModal(true)} className="btn-primary" style={{ height: '40px', padding: '0 20px', borderRadius: '10px' }}>Create First Assessment</button>
            </GlassCard>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '20px' }}>
              {assessments.map(assessment => {
                const results = assessmentResults.filter(r => r.assessmentId === assessment.id);
                const passed = results.filter(r => r.passed).length;
                
                // Calculate question count dynamically
                let qCount = 0;
                let totalTime = assessment.total_time_limit_minutes || 0;
                assessment.categories?.forEach(catId => {
                  const cat = assessmentCategories.find(c => c.id === catId);
                  if (cat && cat.questions) {
                    qCount += cat.questions.length;
                  } else {
                     // check questions list directly
                     qCount += assessmentQuestions.filter(q => q.category_id === catId).length;
                  }
                  if (!assessment.total_time_limit_minutes && cat) {
                    totalTime += cat.time_limit_minutes || 0;
                  }
                });

                return (
                  <GlassCard key={assessment.id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                      <div>
                        <h3 style={{ fontSize: '15px', fontWeight: 700 }}>{assessment.title}</h3>
                        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{assessment.description}</p>
                      </div>
                      <Chip label={assessment.status} />
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '12px' }}>
                      <span style={{ fontSize: '10px', padding: '2px 7px', borderRadius: '999px', background: 'var(--kongila-blue-glow)', color: 'var(--kongila-blue)', fontWeight: 500 }}>Target: {assessment.role_targeted}</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', fontSize: '11px', marginBottom: '14px' }}>
                      <div style={{ background: 'var(--bg-tertiary)', borderRadius: '6px', padding: '8px', textAlign: 'center' }}>
                        <div style={{ color: 'var(--text-muted)' }}>Questions</div>
                        <div style={{ fontWeight: 700, fontSize: '16px' }}>{qCount}</div>
                      </div>
                      <div style={{ background: 'var(--bg-tertiary)', borderRadius: '6px', padding: '8px', textAlign: 'center' }}>
                        <div style={{ color: 'var(--text-muted)' }}>Time Limit</div>
                        <div style={{ fontWeight: 700, fontSize: '16px' }}>{totalTime}m</div>
                      </div>
                      <div style={{ background: 'var(--bg-tertiary)', borderRadius: '6px', padding: '8px', textAlign: 'center' }}>
                        <div style={{ color: 'var(--text-muted)' }}>Pass Score</div>
                        <div style={{ fontWeight: 700, fontSize: '16px' }}>{assessment.passing_score}%</div>
                      </div>
                    </div>
                    {results.length > 0 && (
                      <div style={{ marginBottom: '12px', padding: '10px', background: 'var(--bg-tertiary)', borderRadius: '8px', fontSize: '12px' }}>
                        <strong>Results:</strong> {results.length} submitted · {passed} passed ({results.length > 0 ? Math.round((passed / results.length) * 100) : 0}% pass rate)
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={async () => {
                        // Check if it has results
                        if (results.length > 0) {
                           // If has results, we want to clone and archive
                           if (await confirmInApp("This assessment has already been taken. Editing it will create a new version and archive this one so that existing results are not affected. Proceed?", 'Create a new assessment version')) {
                             const newTitle = assessment.title + " (Edited)";
                             setAssessmentToEdit({ ...assessment, id: undefined, title: newTitle, status: 'draft' });
                             setShowAssessmentModal(true);
                           }
                        } else {
                          // No results, can edit directly
                          setAssessmentToEdit(assessment);
                          setShowAssessmentModal(true);
                        }
                      }} style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-glass)', cursor: 'pointer', color: 'var(--kongila-blue)' }}>Edit</button>
                      {assessment.status === 'published' && <button onClick={() => {}} style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-glass)', cursor: 'pointer', color: 'var(--text-secondary)' }}>Archive</button>}
                    </div>
                  </GlassCard>
                );
              })}
            </div>
          )}

          {/* Assessment Results Table */}
          {assessmentResults.length > 0 && (
            <div style={{ marginTop: '32px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '16px' }}>All Assessment Results</h3>
              <div className="table-container">
                <table className="custom-table">
                  <thead><tr>{['Talent', 'Assessment', 'Score', 'Passed', 'Completed', 'Actions'].map(h => <th key={h}>{h}</th>)}</tr></thead>
                  <tbody>
                    {assessmentResults.map(r => {
                      const talent = talents.find(t => t.id === r.talentId);
                      const assessment = assessments.find(a => a.id === r.assessmentId);
                      
                      // Calculate displayed score
                      let dispScore = r.score;
                      if (dispScore == null) {
                         dispScore = r.autoScore ?? undefined;
                      }

                      let isPassed = false;
                      if (r.passed != null) {
                        isPassed = r.passed;
                      } else if (r.autoScore != null && !r.hasSubjective) {
                         isPassed = r.autoScore >= (assessment?.passing_score || 70);
                      }

                      return (
                        <tr key={r.id}>
                          <td style={{ fontWeight: 600, fontSize: '13px' }}>{talent?.name || r.talentId}</td>
                          <td style={{ fontSize: '12px' }}>{assessment?.title || r.assessmentId}</td>
                          <td style={{ fontWeight: 700, color: (dispScore ?? 0) >= (assessment?.passing_score || 70) ? 'var(--accent-green)' : 'var(--accent-magenta)', fontSize: '14px' }}>{dispScore ?? '—'}%</td>
                          <td><Chip label={r.passed != null ? (r.passed ? 'Passed' : 'Failed') : (r.autoScore != null && !r.hasSubjective ? (isPassed ? 'Passed' : 'Failed') : 'Pending Review')} /></td>
                          <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{formatDate(r.submittedAt || r.completedAt || '')}</td>
                          <td>
                            <button 
                              onClick={() => {
                                setSelectedAssessmentResultForReview(r);
                                setGradingScores((r as any).subjectiveScores || {});
                                setGradingNotes((r as any).reviewerNotes || '');
                                setShowGradingModal(true);
                              }}
                              style={{ fontSize: '11px', padding: '4px 10px', borderRadius: '6px', background: 'var(--kongila-blue-glow)', color: 'var(--kongila-blue)', border: '1px solid rgba(0, 71, 204, 0.2)', cursor: 'pointer', fontWeight: 600 }}
                            >
                              Review Submission
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {showAssessmentModal && (
            <AssessmentWizard
              globalCategories={assessmentCategories}
              globalQuestions={assessmentQuestions}
              initialAssessment={assessmentToEdit}
              onClose={() => {
                setShowAssessmentModal(false);
                setAssessmentToEdit(null);
              }}
              onSuccess={() => {
                setShowAssessmentModal(false);
                setAssessmentToEdit(null);
                syncFromDb();
              }}
            />
          )}

          {/* Record Result Modal */}
          {showResultModal && (
            <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) setShowResultModal(false); }}>
              <div className="modal-content" style={{ padding: '32px', maxWidth: '480px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                  <h2 style={{ fontSize: '18px', fontWeight: 700 }}>Record Assessment Result</h2>
                  <button onClick={() => setShowResultModal(false)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: 'var(--text-secondary)' }}>✕</button>
                </div>
                <form onSubmit={handleRecordResult}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div>
                      <label className="form-label">Assessment</label>
                      <select className="form-select" value={resultForm.assessmentId} onChange={e => setResultForm({ ...resultForm, assessmentId: e.target.value })} required>
                        <option value="">Select assessment...</option>
                        {assessments.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="form-label">Talent</label>
                      <select className="form-select" value={resultForm.talentId} onChange={e => setResultForm({ ...resultForm, talentId: e.target.value })} required>
                        <option value="">Select talent...</option>
                        {talents.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="form-label">Score (%)</label>
                      <input type="number" className="form-input" value={resultForm.score} onChange={e => setResultForm({ ...resultForm, score: e.target.value, passed: Number(e.target.value) >= (assessments.find(a => a.id === resultForm.assessmentId)?.passing_score || 70) })} min="0" max="100" required />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input type="checkbox" id="passed" checked={resultForm.passed} onChange={e => setResultForm({ ...resultForm, passed: e.target.checked })} style={{ width: '16px', height: '16px' }} />
                      <label htmlFor="passed" style={{ fontSize: '13px', fontWeight: 500 }}>Mark as Passed</label>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
                    <button type="submit" className="btn-primary" style={{ flex: 1, opacity: saving ? 0.7 : 1 }}>{saving ? 'Saving...' : 'Record Result'}</button>
                    <button type="button" onClick={() => setShowResultModal(false)} className="btn-secondary" style={{ flex: 1 }}>Cancel</button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Grading Modal */}
          {showGradingModal && selectedAssessmentResultForReview && (() => {
             const r = selectedAssessmentResultForReview;
             const asmnt = assessments.find((a: any) => a.id === r.assessmentId);
             const talent = talents.find(t => t.id === r.talentId);
             const cats = asmnt?.categories?.map((catId: string) => assessmentCategories.find(c => c.id === catId)).filter(Boolean) || [];

             return (
              <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) setShowGradingModal(false); }}>
                <div className="modal-content" style={{ padding: '32px', maxWidth: '800px', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-secondary)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', borderBottom: '1px solid var(--border-glass)', paddingBottom: '16px' }}>
                    <div>
                      <h2 style={{ fontSize: '20px', fontWeight: 800 }}>Review Submission</h2>
                      <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                        {talent?.name} · {asmnt?.title}
                      </div>
                    </div>
                    <button onClick={() => setShowGradingModal(false)} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', color: 'var(--text-secondary)' }}>✕</button>
                  </div>
                  
                  <form onSubmit={handleSubmitGrading}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
                      {cats.map((cat: any, i: number) => {
                        const qs = assessmentQuestions.filter(q => q.category_id === cat.id);
                        return (
                          <div key={cat.id} style={{ background: 'var(--bg-primary)', padding: '20px', borderRadius: '12px', border: '1px solid var(--border-glass)' }}>
                            <div style={{ fontSize: '15px', fontWeight: 700, marginBottom: '16px', color: 'var(--kongila-blue)' }}>{i + 1}. {cat.name}</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                              {qs.map((q: any, j: number) => {
                                const isMCQ = q.type === 'multiple_choice';
                                // The answer may be under either key: objective
                                // answers are stored apart from written ones.
                                const userAns = r.answers?.[q.id] ?? r.subjectiveAnswers?.[q.id];
                                // correct_answer and question_text are the real
                                // column names. This read q.correct_options and
                                // q.text, which do not exist, so every multiple
                                // choice was drawn as wrong and every question
                                // showed a blank prompt.
                                const key = q.correct_answer ?? q.correct_options;
                                const keyList = Array.isArray(key) ? key : (key == null ? [] : [key]);
                                const given = Array.isArray(userAns) ? userAns : (userAns == null ? [] : [userAns]);
                                const isCorrect = isMCQ
                                  && keyList.length > 0
                                  && keyList.length === given.length
                                  && keyList.every((k: any) => given.map(String).includes(String(k)));
                                const questionText = q.question_text || q.text || '(this question has no text)';

                                return (
                                  <div key={q.id} style={{ padding: '16px', background: 'var(--bg-tertiary)', borderRadius: '8px' }}>
                                    <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '12px' }}>Q{j + 1}: {questionText}</div>
                                    
                                    {isMCQ ? (
                                      <div>
                                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Answers (Auto-scored):</div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                          {(q.options || []).map((opt: string) => {
                                            const isSelected = given.map(String).includes(String(opt));
                                            const isActualCorrect = keyList.map(String).includes(String(opt));
                                            let bg = 'transparent';
                                            let border = '1px solid var(--border-glass)';
                                            if (isSelected && isActualCorrect) { bg = 'rgba(16,185,129,0.1)'; border = '1px solid var(--accent-green)'; }
                                            else if (isSelected && !isActualCorrect) { bg = 'rgba(239,68,68,0.1)'; border = '1px solid var(--accent-magenta)'; }
                                            else if (!isSelected && isActualCorrect) { border = '1px dashed var(--accent-green)'; }
                                            
                                            return (
                                              <div key={opt} style={{ padding: '8px 12px', borderRadius: '6px', fontSize: '12px', background: bg, border }}>
                                                {opt} {isSelected && ' (Selected)'} {isActualCorrect && ' (Correct)'}
                                              </div>
                                            );
                                          })}
                                        </div>
                                        <div style={{ marginTop: '10px', fontSize: '12px', fontWeight: 600, color: isCorrect ? 'var(--accent-green)' : 'var(--accent-magenta)' }}>
                                          {userAns === undefined
                                            ? '— Not answered'
                                            : isCorrect ? '✅ Correct' : '❌ Incorrect'}
                                          {' '}(worth {q.scoring_weight || 1} mark{(q.scoring_weight || 1) === 1 ? '' : 's'})
                                        </div>
                                      </div>
                                    ) : (
                                      <div>
                                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Talent's Answer:</div>
                                        <div style={{ padding: '12px', background: 'var(--bg-primary)', borderRadius: '6px', fontSize: '13px', border: '1px solid var(--border-glass)', whiteSpace: 'pre-wrap', marginBottom: '12px' }}>
                                          {r.subjectiveAnswers?.[q.id] || r.answers?.[q.id] || <span style={{ color: 'var(--text-muted)' }}>No answer provided.</span>}
                                        </div>
                                        {/* A mark and the reasoning behind it.
                                            The mark alone is not reviewable and
                                            cannot be explained to a candidate
                                            who asks why they scored what they
                                            did, so the note travels with it. */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}>
                                          <label style={{ fontSize: '12px', fontWeight: 600 }}>Marks out of {q.max_score || 10}:</label>
                                          <input
                                            type="number"
                                            min="0"
                                            max={q.max_score || 10}
                                            value={markValue(q.id) ?? ''}
                                            onChange={e => {
                                              // An emptied box means "not
                                              // marked yet", which is a
                                              // different thing from zero and
                                              // has to stay different: zero is
                                              // a mark, and the paper is only
                                              // finished when every answer has
                                              // one.
                                              const raw = e.target.value;
                                              setGradingScores((prev: any) => {
                                                const next = { ...prev };
                                                if (raw === '') delete next[q.id];
                                                else next[q.id] = { ...(toMark(prev[q.id]) || {}), score: Number(raw) };
                                                return next;
                                              });
                                            }}
                                            style={{ width: '90px', padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-glass)', background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
                                          />
                                          {markValue(q.id) === undefined && (
                                            <span style={{ fontSize: '11px', color: 'var(--accent-gold)', fontWeight: 600 }}>Not marked</span>
                                          )}
                                        </div>
                                        <textarea
                                          placeholder="Why this mark — the candidate sees this with their result."
                                          rows={2}
                                          value={markNote(q.id)}
                                          onChange={e => setGradingScores((prev: any) => ({
                                            ...prev,
                                            [q.id]: { ...(toMark(prev[q.id]) || { score: undefined }), notes: e.target.value }
                                          }))}
                                          style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--border-glass)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: '12px', fontFamily: 'inherit', resize: 'vertical' }}
                                        />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    
                    {/* Overall feedback, and the paper adding up as it is
                        marked. The operator had no way to see what the marks
                        came to until the screen closed, and no way to say
                        anything to the candidate at all. */}
                    <div style={{ marginTop: '24px' }}>
                      <label style={{ fontSize: '13px', fontWeight: 700, display: 'block', marginBottom: '8px' }}>
                        Feedback for the candidate
                      </label>
                      <textarea
                        rows={3}
                        value={gradingNotes}
                        onChange={e => setGradingNotes(e.target.value)}
                        placeholder="How they did overall, and what would have made it stronger."
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-glass)', background: 'var(--bg-tertiary)', color: 'var(--text-primary)', fontSize: '13px', fontFamily: 'inherit', resize: 'vertical' }}
                      />
                    </div>

                    {(() => {
                      // The running total, from the same rule the server
                      // applies. An unmarked written answer counts towards
                      // the total and earns nothing, so this figure can only
                      // rise as marking goes on.
                      const inAssessment = new Set((asmnt?.categories || []).map((c: any) => String(c)));
                      const paper = assessmentQuestions.filter((q: any) => inAssessment.has(String(q.category_id)));
                      let earned = 0;
                      let max = 0;
                      const unmarked: string[] = [];

                      for (const q of paper) {
                        if (q.type === 'multiple_choice') {
                          const weight = Number(q.scoring_weight) > 0 ? Number(q.scoring_weight) : 1;
                          max += weight;
                          const key = q.correct_answer ?? q.correct_options;
                          const keyList = Array.isArray(key) ? key : (key == null ? [] : [key]);
                          const ansRaw = r.answers?.[q.id] ?? r.subjectiveAnswers?.[q.id];
                          const given = Array.isArray(ansRaw) ? ansRaw : (ansRaw == null ? [] : [ansRaw]);
                          if (keyList.length > 0 && keyList.length === given.length
                              && keyList.every((k: any) => given.map(String).includes(String(k)))) {
                            earned += weight;
                          }
                          continue;
                        }
                        const qMax = Number(q.max_score) > 0 ? Number(q.max_score) : 10;
                        max += qMax;
                        const mark = markValue(q.id);
                        if (mark === undefined) unmarked.push(q.id);
                        else earned += Math.max(0, Math.min(qMax, mark));
                      }

                      const pct = max === 0 ? 0 : Math.round((earned / max) * 100);
                      const passMark = asmnt?.passing_score;
                      const done = unmarked.length === 0;

                      return (
                        <div style={{
                          marginTop: '20px', padding: '16px 18px', borderRadius: '12px',
                          background: 'var(--bg-tertiary)', border: '1px solid var(--border-glass)',
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          gap: '16px', flexWrap: 'wrap'
                        }}>
                          <div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                              {done ? 'FINAL SCORE' : 'RUNNING TOTAL'}
                            </div>
                            <div style={{ fontSize: '24px', fontWeight: 800, marginTop: '2px' }}>
                              {pct}%
                              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-muted)' }}>
                                {' '}· {earned} of {max} marks
                              </span>
                            </div>
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', textAlign: 'right', maxWidth: '300px' }}>
                            {done
                              ? (passMark != null
                                  ? (pct >= passMark
                                      ? `At or above the ${passMark}% pass mark.`
                                      : `Below the ${passMark}% pass mark.`)
                                  : 'This assessment has no pass mark set.')
                              : `${unmarked.length} written answer${unmarked.length === 1 ? '' : 's'} still to mark. `
                                + 'Saving now keeps this in the review queue.'}
                          </div>
                        </div>
                      );
                    })()}

                    <div style={{ display: 'flex', gap: '12px', marginTop: '20px', position: 'sticky', bottom: '-32px', background: 'var(--bg-secondary)', padding: '16px 0', borderTop: '1px solid var(--border-glass)' }}>
                      <button type="submit" className="btn-primary" style={{ flex: 1, opacity: saving ? 0.7 : 1 }}>{saving ? 'Saving…' : 'Save marks'}</button>
                      <button type="button" onClick={() => setShowGradingModal(false)} className="btn-secondary" style={{ flex: 1 }}>Cancel</button>
                    </div>
                  </form>
                </div>
              </div>
             );
          })()}
        </div>
      );

      // ── SUPPORT CENTER ─────────────────────────────────────────────────────
      case 'support': return (
        <div>
          <div className="page-header">
            <div><h1 className="page-title">Support Center</h1><p className="page-subtitle">Manage all support tickets — reply, resolve, and escalate.</p></div>
          </div>

          <div className="stats-card-grid" style={{ marginBottom: '24px' }}>
            {[
              { label: 'Total Tickets', val: supportTickets.length, color: 'var(--kongila-blue)' },
              { label: 'Open', val: supportTickets.filter(t => t.status === 'Open').length, color: 'var(--accent-gold)' },
              { label: 'In Progress', val: supportTickets.filter(t => t.status === 'In Progress').length, color: '#3D7FFF' },
              { label: 'Resolved', val: supportTickets.filter(t => t.status === 'Resolved').length, color: 'var(--accent-green)' },
            ].map(({ label, val, color }) => (
              <GlassCard key={label}><div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>{label}</div><div style={{ fontSize: '28px', fontWeight: 700, color, marginTop: '6px' }}>{val}</div></GlassCard>
            ))}
          </div>

          <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
            {['All', 'Open', 'In Progress', 'Resolved', 'Closed'].map(f => (
              <button key={f} onClick={() => setTicketFilter(f)} style={{ padding: '5px 12px', borderRadius: '999px', border: `1px solid ${ticketFilter === f ? 'var(--kongila-blue)' : 'var(--border-glass)'}`, background: ticketFilter === f ? 'var(--kongila-blue-glow)' : 'var(--bg-secondary)', color: ticketFilter === f ? 'var(--kongila-blue)' : 'var(--text-secondary)', fontWeight: ticketFilter === f ? 600 : 400, fontSize: '12px', cursor: 'pointer' }}>{f}</button>
            ))}
            <div style={{ display: 'flex', gap: '6px', marginLeft: '4px' }}>
              {['All', 'Urgent', 'High', 'Medium', 'Low'].map(p => (
                <button key={p} onClick={() => setPriorityFilter(p)} style={{ padding: '5px 12px', borderRadius: '999px', border: `1px solid ${priorityFilter === p ? statusColor(p) : 'var(--border-glass)'}`, background: priorityFilter === p ? statusBg(p) : 'var(--bg-secondary)', color: priorityFilter === p ? statusColor(p) : 'var(--text-secondary)', fontWeight: priorityFilter === p ? 600 : 400, fontSize: '12px', cursor: 'pointer' }}>{p}</button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: '24px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '70vh', overflowY: 'auto' }}>
              {filteredTickets.length === 0 ? (
                <GlassCard style={{ textAlign: 'center', padding: '40px' }}>
                  <div style={{ fontSize: '32px', marginBottom: '8px' }}>🎧</div>
                  <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>No tickets match these filters.</p>
                </GlassCard>
              ) : filteredTickets.map(ticket => (
                <div key={ticket.id} onClick={() => setSelectedTicket(selectedTicket?.id === ticket.id ? null : ticket)} style={{ background: 'var(--bg-secondary)', border: `1px solid ${selectedTicket?.id === ticket.id ? 'var(--kongila-blue)' : 'var(--border-glass)'}`, borderLeft: `4px solid ${statusColor(ticket.priority)}`, borderRadius: '12px', padding: '14px', cursor: 'pointer', transition: 'all 0.2s' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--text-muted)', fontWeight: 600 }}>{ticket.id}</span>
                    <div style={{ display: 'flex', gap: '4px' }}><Chip label={ticket.status} /><Chip label={ticket.priority} /></div>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '4px' }}>{ticket.subject}</div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{ticket.category} · {ticketSource(ticket)} · {formatDate(ticket.createdAt)}</div>
                </div>
              ))}
            </div>

            <div>
              {!selectedTicket ? (
                <GlassCard style={{ textAlign: 'center', padding: '60px' }}>
                  <div style={{ fontSize: '40px', marginBottom: '12px' }}>🎧</div>
                  <p style={{ color: 'var(--text-secondary)' }}>Select a ticket to view the conversation and reply.</p>
                </GlassCard>
              ) : (
                <GlassCard style={{ padding: '0', overflow: 'hidden', display: 'flex', flexDirection: 'column', height: '70vh' }}>
                  {/* Ticket Header */}
                  <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-glass)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '14px' }}>{selectedTicket.subject}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>{selectedTicket.id} · {ticketSource(selectedTicket)} · {selectedTicket.category} · {formatDate(selectedTicket.createdAt)}</div>
                      </div>
                      <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                        <Chip label={selectedTicket.status} /><Chip label={selectedTicket.priority} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' }}>
                      {selectedTicket.status !== 'In Progress' && <button onClick={() => handleUpdateTicketStatus(selectedTicket.id, 'In Progress')} style={{ padding: '3px 10px', borderRadius: '6px', background: 'rgba(61,127,255,0.1)', color: '#3D7FFF', border: 'none', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}>In Progress</button>}
                      {selectedTicket.status !== 'Resolved' && <button onClick={() => handleUpdateTicketStatus(selectedTicket.id, 'Resolved')} style={{ padding: '3px 10px', borderRadius: '6px', background: 'rgba(16,185,129,0.1)', color: 'var(--accent-green)', border: 'none', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}>Resolve</button>}
                    </div>
                  </div>

                  {/* Messages */}
                  <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {supportMessages.filter(m => m.ticketId === selectedTicket.id).length === 0 ? (
                      <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', marginTop: '40px' }}>No messages yet.</div>
                    ) : supportMessages.filter(m => m.ticketId === selectedTicket.id).map(msg => (
                      <div key={msg.id} style={{ display: 'flex', gap: '10px', flexDirection: msg.isSupport ? 'row-reverse' : 'row' }}>
                        <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: msg.isSupport ? 'var(--kongila-blue)' : 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', flexShrink: 0, color: msg.isSupport ? '#fff' : 'var(--text-secondary)' }}>
                          {msg.isSupport ? '🛡' : '👤'}
                        </div>
                        <div style={{ maxWidth: '75%' }}>
                          <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginBottom: '4px', textAlign: msg.isSupport ? 'right' : 'left' }}>{msg.senderName} · {msg.timestamp}</div>
                          <div style={{ background: msg.isSupport ? 'var(--kongila-blue)' : 'var(--bg-tertiary)', color: msg.isSupport ? '#fff' : 'var(--text-primary)', padding: '10px 14px', borderRadius: msg.isSupport ? '12px 12px 2px 12px' : '12px 12px 12px 2px', fontSize: '13px', lineHeight: 1.5 }}>{msg.text}</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Reply Box */}
                  {selectedTicket.status !== 'Closed' && selectedTicket.status !== 'Resolved' && (
                    <form onSubmit={handleSupportReply} style={{ padding: '14px 20px', borderTop: '1px solid var(--border-glass)', display: 'flex', gap: '10px' }}>
                      <input type="text" className="form-input" style={{ flex: 1, height: '40px' }} value={supportReply} onChange={e => setSupportReply(e.target.value)} placeholder="Type your reply as admin support..." />
                      <button type="submit" className="btn-primary" style={{ height: '40px', padding: '0 18px', fontSize: '13px', borderRadius: '10px', flexShrink: 0, opacity: saving ? 0.7 : 1 }}>{saving ? '...' : 'Send'}</button>
                    </form>
                  )}
                </GlassCard>
              )}
            </div>
          </div>
        </div>
      );

      // ── AUDIT LOGS ─────────────────────────────────────────────────────────
      case 'messages': return (
        <div>
          <div style={{ marginBottom: '16px' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Messages</h2>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              Threads with candidates and clients. Operations is a participant in every conversation.
            </p>
          </div>

          {messagingLoading && <div style={{ padding: '20px', color: 'var(--text-secondary)' }}>Loading...</div>}

          {!messagingLoading && conversations.length === 0 && (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-secondary)', border: '1px dashed var(--border-glass)', borderRadius: '12px' }}>
              No conversations yet.
            </div>
          )}

          {conversations.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: '16px', height: '560px' }}>
              <div style={{ border: '1px solid var(--border-glass)', borderRadius: '12px', overflowY: 'auto' }}>
                {conversations.map(convo => {
                  const threadMessages = convoMessages.filter(m => m.conversationId === convo.id);
                  const last = threadMessages[threadMessages.length - 1];
                  const unread = threadMessages.filter(m => !m.isRead && m.senderId !== currentAdminId).length;
                  return (
                    <div
                      key={convo.id}
                      onClick={() => setActiveConversationId(convo.id)}
                      style={{
                        padding: '12px 14px',
                        borderBottom: '1px solid var(--border-glass)',
                        cursor: 'pointer',
                        background: activeConversationId === convo.id ? 'var(--bg-tertiary)' : 'transparent'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', textTransform: 'capitalize' }}>
                          {String(convo.type || '').replace(/_/g, ' ')}
                        </div>
                        {unread > 0 && (
                          <span style={{ background: 'var(--kongila-blue)', color: '#fff', borderRadius: '10px', padding: '1px 6px', fontSize: '10px', fontWeight: 700 }}>{unread}</span>
                        )}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {last?.content || 'No messages yet'}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={{ border: '1px solid var(--border-glass)', borderRadius: '12px', display: 'flex', flexDirection: 'column' }}>
                {!activeConversationId ? (
                  <div style={{ margin: 'auto', color: 'var(--text-secondary)', fontSize: '13px' }}>Pick a conversation.</div>
                ) : (
                  <>
                    <div style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {convoMessages.filter(m => m.conversationId === activeConversationId).map(m => {
                        const mine = m.senderId === currentAdminId;
                        return (
                          <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '70%' }}>
                            <div style={{
                              padding: '10px 14px', borderRadius: '12px', fontSize: '13px',
                              background: mine ? 'var(--kongila-blue)' : 'var(--bg-tertiary)',
                              color: mine ? '#fff' : 'var(--text-primary)'
                            }}>
                              {m.content}
                              {m.attachmentUrl && (
                                <div style={{ marginTop: '6px' }}>
                                  <a href={m.attachmentUrl} target="_blank" rel="noopener noreferrer" style={{ color: mine ? '#fff' : 'var(--kongila-blue)', fontSize: '12px' }}>
                                    {m.attachmentName || 'Attachment'}
                                  </a>
                                </div>
                              )}
                            </div>
                            <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '3px', textAlign: mine ? 'right' : 'left' }}>
                              {m.timestamp ? new Date(m.timestamp).toLocaleString() : ''}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div style={{ borderTop: '1px solid var(--border-glass)', padding: '12px', display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        value={messageDraft}
                        onChange={e => setMessageDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') sendAdminMessage(); }}
                        placeholder="Write a reply"
                        className="form-input"
                        style={{ flex: 1, fontSize: '13px' }}
                      />
                      <button
                        onClick={sendAdminMessage}
                        disabled={!messageDraft.trim()}
                        style={{
                          padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '13px', fontWeight: 700,
                          cursor: messageDraft.trim() ? 'pointer' : 'not-allowed',
                          background: messageDraft.trim() ? 'var(--kongila-blue)' : 'var(--bg-tertiary)',
                          color: messageDraft.trim() ? '#fff' : 'var(--text-muted)'
                        }}
                      >
                        Send
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      );

      case 'settings': return (
        <div>
          <div style={{ marginBottom: '20px' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Platform Settings</h2>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              Numbers the product used to hardcode. Only a super admin can change them, and every change is audited.
            </p>
          </div>

          {settingsLoading && <div style={{ padding: '20px', color: 'var(--text-secondary)' }}>Loading...</div>}

          {!settingsLoading && platformSettings.length === 0 && (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-secondary)', border: '1px dashed var(--border-glass)', borderRadius: '12px' }}>
              No settings found. Run migration 2026-11-02d, which creates the table and its seed values.
            </div>
          )}

          {['finance', 'vetting', 'interviews', 'notifications', 'general'].map(category => {
            const inCategory = platformSettings.filter(s => s.category === category);
            if (inCategory.length === 0) return null;
            return (
              <div key={category} style={{ marginBottom: '24px' }}>
                <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px' }}>
                  {category}
                </div>
                {inCategory.map(setting => (
                  <div key={setting.key} style={{ border: '1px solid var(--border-glass)', borderRadius: '10px', padding: '14px', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-start' }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', fontFamily: 'monospace' }}>{setting.key}</div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{setting.description}</div>
                        {setting.updatedBy && (
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
                            Last changed by {setting.updatedBy}{setting.updatedAt ? ` on ${new Date(setting.updatedAt).toLocaleDateString()}` : ''}
                          </div>
                        )}
                      </div>
                      <div style={{ width: '260px' }}>
                        <input
                          type="text"
                          defaultValue={JSON.stringify(setting.value)}
                          onBlur={e => {
                            if (e.target.value !== JSON.stringify(setting.value)) {
                              saveSetting(setting.key, e.target.value);
                            }
                          }}
                          disabled={!can('settings.manage')}
                          className="form-input"
                          style={{ width: '100%', fontSize: '12px', fontFamily: 'monospace' }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}

          {!can('settings.manage') && platformSettings.length > 0 && (
            <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              Read only: changing a platform setting needs a super admin.
            </p>
          )}
        </div>
      );

      case 'users': return (
        <div>
          <div style={{ marginBottom: '20px' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Users & Roles</h2>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              Invite an operator by email, or create the account with a password they change the
              first time they sign in. What each role may do is set below, and enforced on the server.
            </p>
          </div>

          {/* Invite */}
          <div style={{ border: '1px solid var(--border-glass)', borderRadius: '12px', padding: '20px', marginBottom: '24px' }}>
            <div style={{ fontSize: '14px', fontWeight: 800, marginBottom: '12px', color: 'var(--text-primary)' }}>Invite an operator</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1.2fr auto', gap: '10px', alignItems: 'end' }}>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Email</label>
                <input type="email" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="name@kongila.co" className="form-input" style={{ width: '100%', fontSize: '13px' }} />
              </div>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Name</label>
                <input type="text" value={inviteName} onChange={e => setInviteName(e.target.value)} placeholder="Optional" className="form-input" style={{ width: '100%', fontSize: '13px' }} />
              </div>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Role</label>
                <select value={inviteRole} onChange={e => setInviteRole(e.target.value)} className="form-input" style={{ width: '100%', fontSize: '13px' }}>
                  {ADMIN_ROLES.map(role => (
                    <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={submitInvite}
                disabled={inviteBusy || !inviteEmail.trim()}
                title={inviteMethod === 'password' ? 'Creates the account immediately' : 'Emails a single-use setup link'}
                style={{
                  padding: '10px 18px', borderRadius: '8px', border: 'none', fontSize: '13px', fontWeight: 800,
                  cursor: inviteBusy || !inviteEmail.trim() ? 'not-allowed' : 'pointer',
                  background: inviteBusy || !inviteEmail.trim() ? 'var(--bg-tertiary)' : 'var(--kongila-blue)',
                  color: inviteBusy || !inviteEmail.trim() ? 'var(--text-muted)' : '#fff'
                }}
              >
                {inviteBusy ? 'Sending...' : 'Send invitation'}
              </button>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '10px' }}>
              {ROLE_DESCRIPTIONS[inviteRole as keyof typeof ROLE_DESCRIPTIONS]}
            </div>

            {/* How they get in.

                The link is the safer default: no password ever exists
                outside the person's own head. The password path is here
                because invitation emails do not always arrive, and an
                operator sitting in the room needs to be working now. */}
            <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px dashed var(--border-glass)' }}>
              <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={inviteMethod === 'link'}
                    onChange={() => setInviteMethod('link')}
                  />
                  Email them a setup link
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={inviteMethod === 'password'}
                    onChange={() => setInviteMethod('password')}
                  />
                  Set a password now
                </label>

                {inviteMethod === 'password' && (
                  <input
                    type="text"
                    value={invitePassword}
                    onChange={e => setInvitePassword(e.target.value)}
                    placeholder="Leave blank to generate one"
                    className="form-input"
                    style={{ fontSize: '13px', minWidth: '260px' }}
                  />
                )}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '8px' }}>
                {inviteMethod === 'password'
                  ? 'They sign in with this and are made to choose their own password before anything loads. The password is shown to you once and is never emailed.'
                  : 'They choose their own password from a single-use link. Nobody else ever knows it.'}
              </div>
            </div>

            {issuedCredential && (
              <div style={{ marginTop: '14px', padding: '14px 16px', border: '1px solid #A7D3B0', borderRadius: '10px', background: '#F0FBF3', color: '#14532D', fontSize: '13px' }}>
                <strong>{issuedCredential.email} can sign in now.</strong>
                <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <code style={{ fontSize: '15px', fontWeight: 700, letterSpacing: '0.04em', background: '#fff', padding: '7px 12px', borderRadius: '8px', border: '1px solid #A7D3B0' }}>
                    {issuedCredential.password}
                  </code>
                  <button
                    type="button"
                    onClick={() => { void navigator.clipboard?.writeText(issuedCredential.password); }}
                    className="btn-secondary"
                    style={{ padding: '7px 10px', fontSize: '12px' }}
                  >
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => setIssuedCredential(null)}
                    className="btn-secondary"
                    style={{ padding: '7px 10px', fontSize: '12px' }}
                  >
                    Done
                  </button>
                </div>
                <div style={{ marginTop: '8px', fontSize: '12px' }}>
                  This is the only time it is shown. Pass it on the way you would pass on any other
                  credential, and they will be asked to change it immediately.
                </div>
              </div>
            )}
            {operatorInviteLink && (
              <div style={{ marginTop: '14px', padding: '12px 14px', border: '1px solid #F0D28A', borderRadius: '10px', background: '#FFFAEB', color: '#704B0E', fontSize: '12px' }}>
                <strong>Email could not be delivered.</strong> The operator account exists. Share this single-use setup link securely so they can set their password.
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
                  <a href={operatorInviteLink} target="_blank" rel="noreferrer" style={{ color: '#1455C0', overflowWrap: 'anywhere', flex: '1 1 280px' }}>{operatorInviteLink}</a>
                  <button type="button" onClick={() => { void navigator.clipboard?.writeText(operatorInviteLink); }} className="btn-secondary" style={{ padding: '7px 10px', fontSize: '12px' }}>Copy link</button>
                  <button type="button" onClick={() => setOperatorInviteLink('')} aria-label="Dismiss setup link" className="btn-secondary" style={{ padding: '7px 10px', fontSize: '12px' }}>Dismiss</button>
                </div>
              </div>
            )}
          </div>

          {/* The list */}
          {operatorsLoading && <div style={{ padding: '20px', color: 'var(--text-secondary)' }}>Loading...</div>}

          {!operatorsLoading && operators.length === 0 && (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-secondary)', border: '1px dashed var(--border-glass)', borderRadius: '12px' }}>
              No operator accounts yet.
            </div>
          )}

          {operators.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--text-secondary)', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  <th style={{ padding: '8px' }}>Name</th>
                  <th style={{ padding: '8px' }}>Email</th>
                  <th style={{ padding: '8px' }}>Role</th>
                  <th style={{ padding: '8px' }}>Status</th>
                  <th style={{ padding: '8px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {operators.map(op => (
                  <tr key={op.id} style={{ borderTop: '1px solid var(--border-glass)' }}>
                    <td style={{ padding: '10px 8px', fontWeight: 600 }}>{op.name || '—'}</td>
                    <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>{op.email}</td>
                    <td style={{ padding: '10px 8px' }}>
                      <select
                        value={op.role || ''}
                        onChange={e => callUsersApi(
                          { action: 'changeRole', userId: op.id, role: e.target.value },
                          `${op.email} is now ${ROLE_LABELS[e.target.value as keyof typeof ROLE_LABELS]}.`
                        )}
                        className="form-input"
                        style={{ fontSize: '12px', padding: '4px 8px' }}
                      >
                        {ADMIN_ROLES.map(role => (
                          <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: '10px 8px' }}>
                      <span style={{
                        fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '999px',
                        background: op.status === 'suspended' ? '#FEE2E2' : '#D1FAE5',
                        color: op.status === 'suspended' ? '#B91C1C' : '#047857'
                      }}>
                        {op.status}
                      </span>
                    </td>
                    <td style={{ padding: '10px 8px', display: 'flex', gap: '8px' }}>
                      <button
                        onClick={() => callUsersApi({ action: 'resendInvite', userId: op.id }, `Invitation resent to ${op.email}.`)}
                        style={{ fontSize: '11px', fontWeight: 700, padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--border-glass)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer' }}
                      >
                        Resend invite
                      </button>
                      {/* For the operator the setup link cannot help: locked
                          out, email never arrived, needed working today. */}
                      <button
                        onClick={async () => {
                          if (!await confirmInApp(
                            `Set a temporary password for ${op.email}? Their current password stops working immediately.`,
                            'Reset password'
                          )) return;
                          await callUsersApi(
                            { action: 'setPassword', userId: op.id },
                            `A temporary password was set for ${op.email}.`
                          );
                        }}
                        style={{ fontSize: '11px', fontWeight: 700, padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--border-glass)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer' }}
                      >
                        Reset password
                      </button>
                      <button
                        onClick={async () => {
                          const next = op.status === 'suspended' ? 'active' : 'suspended';
                          if (next === 'suspended' && !await confirmInApp(`Suspend ${op.email}? They will not be able to sign in.`, 'Suspend operator')) return;
                          await callUsersApi(
                            { action: 'setStatus', userId: op.id, status: next },
                            `${op.email} ${next === 'suspended' ? 'suspended' : 'restored'}.`
                          );
                        }}
                        style={{
                          fontSize: '11px', fontWeight: 700, padding: '4px 10px', borderRadius: '6px',
                          border: `1px solid ${op.status === 'suspended' ? '#10B981' : '#DC2626'}`,
                          background: 'transparent',
                          color: op.status === 'suspended' ? '#10B981' : '#DC2626',
                          cursor: 'pointer'
                        }}
                      >
                        {op.status === 'suspended' ? 'Restore' : 'Suspend'}
                      </button>
                      <DeleteAccountButton
                        compact
                        userId={op.id}
                        email={op.email}
                        name={op.name}
                        kind="operator"
                        onDeleted={() => { alert(`${op.email} was deleted.`); void loadOperators(); }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '20px' }}>
            Suspend an operator to stop them signing in while keeping everything as it is. Delete removes the account for good;
            the audit log keeps what they did, with their name and email removed.
          </p>

          {/* ── What each role may do ──────────────────────────────────────
              Editable, and checked on the server. Unticking a box here is
              not a hidden button: the API route that performs the action
              refuses it. */}
          <div style={{ marginTop: '36px', paddingTop: '28px', borderTop: '1px solid var(--border-glass)' }}>
            <div style={{ marginBottom: '18px' }}>
              <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 4px 0', color: 'var(--text-primary)' }}>
                Permissions
              </h2>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
                What each role may see and do. Changes take effect on the next request, for everyone
                holding the role, and every change is recorded in the audit log.
              </p>
            </div>

            {permissionsLoading && (
              <div style={{ padding: '20px', color: 'var(--text-secondary)' }}>Loading...</div>
            )}

            {!permissionsLoading && rolePermissions.map(entry => {
              const isEditing = editingRole === entry.role;
              const shown = isEditing ? draftPermissions : entry.permissions;
              const views = shown.filter((key: string) => key.startsWith('view:')).length;
              const actions = shown.length - views;

              return (
                <div
                  key={entry.role}
                  style={{
                    border: '1px solid var(--border-glass)',
                    borderRadius: '12px',
                    padding: '16px 18px',
                    marginBottom: '12px',
                    background: isEditing ? 'var(--bg-secondary)' : 'transparent'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
                        {entry.label}
                        {entry.customised && (
                          <span style={{ marginLeft: '8px', fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: '#EFF6FF', color: '#1D4ED8', letterSpacing: '0.04em' }}>
                            CHANGED
                          </span>
                        )}
                        {entry.role === 'super_admin' && (
                          <span style={{ marginLeft: '8px', fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: 'var(--bg-tertiary)', color: 'var(--text-muted)', letterSpacing: '0.04em' }}>
                            FIXED
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                        {entry.role === 'super_admin'
                          ? 'Everything, always. Somebody has to be able to get back in.'
                          : `${views} screen${views === 1 ? '' : 's'} · ${actions} action${actions === 1 ? '' : 's'}`}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px' }}>
                      {entry.editable && !isEditing && (
                        <button
                          onClick={() => startEditingRole(entry.role)}
                          className="btn-secondary"
                          style={{ padding: '7px 14px', fontSize: '12px', fontWeight: 700 }}
                        >
                          Edit
                        </button>
                      )}
                      {entry.editable && entry.customised && !isEditing && (
                        <button
                          onClick={async () => {
                            if (!await confirmInApp(
                              `Put ${entry.label} back to the permissions it shipped with?`,
                              'Reset permissions'
                            )) return;
                            await saveRolePermissions(entry.role, [], 'reset');
                          }}
                          className="btn-secondary"
                          style={{ padding: '7px 14px', fontSize: '12px', fontWeight: 700 }}
                        >
                          Reset to default
                        </button>
                      )}
                      {isEditing && (
                        <>
                          <button
                            onClick={() => { setEditingRole(''); setDraftPermissions([]); }}
                            className="btn-secondary"
                            style={{ padding: '7px 14px', fontSize: '12px', fontWeight: 700 }}
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => saveRolePermissions(entry.role, draftPermissions)}
                            disabled={permissionsSaving}
                            style={{
                              padding: '7px 16px', fontSize: '12px', fontWeight: 800, borderRadius: '8px', border: 'none',
                              cursor: permissionsSaving ? 'wait' : 'pointer',
                              background: 'var(--kongila-blue)', color: '#fff'
                            }}
                          >
                            {permissionsSaving ? 'Saving...' : 'Save'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isEditing && (
                    <div style={{ marginTop: '16px' }}>
                      {PERMISSION_GROUPS.map(group => {
                        const inGroup = permissionCatalogue.filter((permission: any) => permission.group === group);
                        if (!inGroup.length) return null;
                        return (
                          <div key={group} style={{ marginBottom: '16px' }}>
                            <div style={{ fontSize: '11px', fontWeight: 800, letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: '8px' }}>
                              {group.toUpperCase()}
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '8px' }}>
                              {inGroup.map((permission: any) => (
                                <label
                                  key={permission.key}
                                  title={permission.description}
                                  style={{
                                    display: 'flex', alignItems: 'flex-start', gap: '8px',
                                    fontSize: '13px', cursor: 'pointer', padding: '7px 9px',
                                    borderRadius: '8px',
                                    border: `1px solid ${permission.escalates ? '#F0D28A' : 'transparent'}`,
                                    background: permission.escalates ? '#FFFAEB' : 'transparent'
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={draftPermissions.includes(permission.key)}
                                    onChange={() => toggleDraftPermission(permission.key)}
                                    style={{ marginTop: '2px' }}
                                  />
                                  <span>
                                    {permission.label}
                                    {permission.escalates && (
                                      <span style={{ display: 'block', fontSize: '11px', color: '#92400E', marginTop: '2px' }}>
                                        Lets this role grant itself everything else.
                                      </span>
                                    )}
                                  </span>
                                </label>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {!permissionsLoading && rolePermissions.length > 0 && !can('users.manage') && (
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '12px' }}>
                You can see what each role may do, but only an operator who can manage users may change it.
              </p>
            )}
          </div>
        </div>
      );

      case 'notifications': return (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div>
              <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 4px 0', color: 'var(--text-primary)' }}>Notifications</h2>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
                Everything addressed to operations. Until now this table was written to and never read.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={loadAdminNotifications} className="btn-secondary" style={{ padding: '8px 14px', fontSize: '13px', fontWeight: 700 }}>
                Refresh
              </button>
              <button
                onClick={() => markAdminNotificationsRead()}
                disabled={adminNotifications.every(n => n.read)}
                style={{
                  padding: '8px 14px', fontSize: '13px', fontWeight: 700, borderRadius: '8px', border: 'none',
                  cursor: adminNotifications.every(n => n.read) ? 'not-allowed' : 'pointer',
                  background: adminNotifications.every(n => n.read) ? 'var(--bg-tertiary)' : 'var(--kongila-blue)',
                  color: adminNotifications.every(n => n.read) ? 'var(--text-muted)' : '#fff'
                }}
              >
                Mark all read
              </button>
            </div>
          </div>

          {adminNotificationsLoading && (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading...</div>
          )}

          {!adminNotificationsLoading && adminNotifications.length === 0 && (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-secondary)', border: '1px dashed var(--border-glass)', borderRadius: '12px' }}>
              Nothing for operations yet.
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {adminNotifications.map(n => (
              <div
                key={n.id}
                onClick={() => !n.read && markAdminNotificationsRead([n.id])}
                style={{
                  padding: '14px 16px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-glass)',
                  background: n.read ? 'transparent' : 'var(--bg-tertiary)',
                  cursor: n.read ? 'default' : 'pointer',
                  display: 'flex',
                  gap: '12px',
                  alignItems: 'flex-start'
                }}
              >
                {!n.read && (
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--kongila-blue)', marginTop: '6px', flexShrink: 0 }} />
                )}
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '14px', fontWeight: n.read ? 600 : 800, color: 'var(--text-primary)' }}>
                    {n.title}
                  </div>
                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    {n.message}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px', display: 'flex', gap: '10px' }}>
                    {n.module && <span style={{ textTransform: 'capitalize' }}>{n.module}</span>}
                    <span>{n.createdAt ? new Date(n.createdAt).toLocaleString() : ''}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      );

      case 'audit': return (
        <div>
          <div className="page-header"><div><h1 className="page-title">Audit Logs</h1><p className="page-subtitle">Full chronological audit trail of all platform actions.</p></div></div>
          <GlassCard>
            <div style={{ overflowX: 'auto' }}>
              <table className="custom-table">
                <thead><tr>{['Actor', 'Action', 'Details', 'Timestamp'].map(h => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {auditLogs.length === 0 ? (
                    <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '40px' }}>No audit entries yet.</td></tr>
                  ) : auditLogs.map(log => (
                    <tr key={log.id}>
                      <td><span style={{ fontWeight: 600, color: 'var(--kongila-blue)', fontSize: '12px' }}>{log.actor}</span></td>
                      <td><span style={{ fontWeight: 600, fontSize: '12px' }}>{log.action}</span></td>
                      <td style={{ fontSize: '12px', color: 'var(--text-secondary)', maxWidth: '400px' }}>{log.details}</td>
                      <td style={{ fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{formatDate(log.timestamp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      );

      // ── REMOTAN OVERVIEW ───────────────────────────────────────────────────
      case 'remotan-overview': return (
        <div>
          <div className="page-header">
            <div>
              <h1 className="page-title" style={{ color: 'var(--accent-teal)' }}>Remotan Overview</h1>
              <p className="page-subtitle">Remotan Employer-of-Record OS — platform metrics and global talent coverage.</p>
            </div>
            <div style={{ fontSize: '12px', background: 'rgba(10,191,188,0.1)', border: '1px solid rgba(10,191,188,0.3)', color: 'var(--accent-teal)', borderRadius: '8px', padding: '6px 14px', fontWeight: 600 }}>
              Remotan OS
            </div>
          </div>
          <div className="stats-card-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            {[
              { label: 'EOR Talent Pool', val: talents.length, sub: 'Globally managed', color: 'var(--accent-teal)' },
              { label: 'Active EOR Contracts', val: contracts.filter(c => c.status === 'Signed' || c.status === 'Active').length, sub: 'Running now', color: 'var(--accent-green)' },
              { label: 'Monthly Contract Value', val: formatCurrency(mrrTotal), sub: metrics.monthlyRevenue === null ? 'Revenue needs a fee rate' : `Revenue ${formatCurrency(metrics.monthlyRevenue)}`, color: 'var(--accent-teal)' },
              { label: 'Active Clients', val: organizations.length, sub: 'Client orgs', color: '#7C3AED' },
            ].map(({ label, val, sub, color }) => (
              <GlassCard key={label}>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>{label}</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color, marginTop: '6px' }}>{val}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>{sub}</div>
              </GlassCard>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
            <GlassCard>
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '14px' }}>EOR Coverage by Region</h3>
              {[
                { region: 'West Africa', count: talents.filter(t => t.timezone?.includes('Lagos') || t.timezone?.includes('Accra') || t.timezone?.includes('Dakar')).length, color: 'var(--accent-teal)' },
                { region: 'East Africa', count: talents.filter(t => t.timezone?.includes('Nairobi')).length, color: '#2563EB' },
                { region: 'Southern Africa', count: talents.filter(t => t.timezone?.includes('Johannesburg')).length, color: '#7C3AED' },
                { region: 'GMT+1 (Europe)', count: talents.filter(t => t.timezone?.includes('GMT+1') && !t.timezone?.includes('Lagos')).length, color: 'var(--accent-gold)' },
              ].map(({ region, count, color }) => (
                <div key={region} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--border-glass)' }}>
                  <span style={{ fontSize: '13px' }}>{region}</span>
                  <span style={{ fontWeight: 700, color, fontSize: '16px' }}>{count}</span>
                </div>
              ))}
            </GlassCard>
            <GlassCard>
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '14px' }}>Recent Payouts</h3>
              {talentPayouts.length === 0 ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>No payout records yet.</p>
              ) : talentPayouts.slice(0, 8).map(payout => {
                const talent = talents.find(t => t.id === payout.talentId);
                return (
                  <div key={payout.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--border-glass)' }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600 }}>{talent?.name || payout.talentId}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{formatDate(payout.paidAt)}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: 'var(--accent-teal)' }}>{formatCurrency(payout.amount)}</div>
                      <Chip label={payout.status} />
                    </div>
                  </div>
                );
              })}
            </GlassCard>
          </div>
        </div>
      );

      // ── REMOTAN CLIENTS ────────────────────────────────────────────────────
      case 'remotan-clients': return (
        <div>
          <div className="page-header"><div><h1 className="page-title" style={{ color: 'var(--accent-teal)' }}>Remotan Clients</h1><p className="page-subtitle">Client organizations under Remotan EOR management.</p></div></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '20px' }}>
            {organizations.map(org => {
              const orgContracts = contracts.filter(c => c.clientName === org.name);
              const active = orgContracts.filter(c => c.status === 'Signed' || c.status === 'Active');
              return (
                <GlassCard key={org.id} style={{ borderTop: '3px solid var(--accent-teal)' }}>
                  <h3 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '4px' }}>{org.name}</h3>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '14px' }}>Client since {formatDate(org.created_at)}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '12px' }}>
                    <div style={{ background: 'rgba(10,191,188,0.08)', borderRadius: '8px', padding: '10px', textAlign: 'center' }}>
                      <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>Active Contracts</div>
                      <div style={{ fontWeight: 700, fontSize: '20px', color: 'var(--accent-teal)' }}>{active.length}</div>
                    </div>
                    <div style={{ background: 'var(--bg-tertiary)', borderRadius: '8px', padding: '10px', textAlign: 'center' }}>
                      <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>Total Contracts</div>
                      <div style={{ fontWeight: 700, fontSize: '20px' }}>{orgContracts.length}</div>
                    </div>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        </div>
      );

      // ── REMOTAN TALENT ─────────────────────────────────────────────────────
      case 'remotan-talent': return (
        <div>
          <div className="page-header"><div><h1 className="page-title" style={{ color: 'var(--accent-teal)' }}>Remotan Talent</h1><p className="page-subtitle">EOR-managed talent network across Africa and beyond.</p></div></div>
          <div className="table-container">
            <table className="custom-table">
              <thead><tr>{['Talent', 'Title', 'Grade', 'Status', 'Timezone', 'Rate/mo'].map(h => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {talents.map(t => (
                  <tr key={t.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {t.avatar ? <img src={t.avatar} alt="" style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover' }} /> : <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>👤</div>}
                        <span style={{ fontWeight: 600, fontSize: '13px' }}>{t.name}</span>
                      </div>
                    </td>
                    <td style={{ fontSize: '12px' }}>{t.title}</td>
                    <td><span style={{ fontWeight: 800, color: getGradeColor(t.grade) }}>{t.grade}</span></td>
                    <td><Chip label={t.vettingStatus} /></td>
                    <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{t.timezone}</td>
                    <td style={{ fontWeight: 600, fontSize: '12px' }}>{t.salaryExpectation ? formatCurrency(t.salaryExpectation) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

      // ── REMOTAN PAYROLL ────────────────────────────────────────────────────
      case 'remotan-payroll': return (
        <div>
          <div className="page-header"><div><h1 className="page-title" style={{ color: 'var(--accent-teal)' }}>Payroll & EOR</h1><p className="page-subtitle">Talent payout records, invoice tracking, and payment history.</p></div></div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginBottom: '24px' }}>
            <GlassCard>
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '14px' }}>Talent Payouts</h3>
              {talentPayouts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                  <div style={{ fontSize: '32px', marginBottom: '8px' }}>💸</div>
                  <p style={{ fontSize: '13px' }}>No payout records yet.</p>
                </div>
              ) : (
                <div className="table-container" style={{ margin: 0, border: 'none', borderRadius: 0, boxShadow: 'none' }}>
                  <table className="custom-table" style={{ margin: 0 }}>
                    <thead><tr>{['Talent', 'Amount', 'Status', 'Date'].map(h => <th key={h} style={{ padding: '8px 12px' }}>{h}</th>)}</tr></thead>
                    <tbody>
                      {talentPayouts.map(p => {
                        const talent = talents.find(t => t.id === p.talentId);
                        return (
                          <tr key={p.id}>
                            <td style={{ padding: '8px 12px', fontSize: '12px', fontWeight: 600 }}>{talent?.name || p.talentId}</td>
                            <td style={{ padding: '8px 12px', fontWeight: 700, color: 'var(--accent-teal)' }}>{formatCurrency(p.amount)}</td>
                            <td style={{ padding: '8px 12px' }}><Chip label={p.status} /></td>
                            <td style={{ padding: '8px 12px', fontSize: '11px', color: 'var(--text-muted)' }}>{formatDate(p.paidAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassCard>

            <GlassCard>
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '14px' }}>Invoices & Payments</h3>
              {invoices.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                  <div style={{ fontSize: '32px', marginBottom: '8px' }}>🧾</div>
                  <p style={{ fontSize: '13px' }}>No invoice records yet.</p>
                </div>
              ) : invoices.map(inv => {
                const payment = payments.find(p => p.invoiceId === inv.id);
                return (
                  <div key={inv.id} style={{ padding: '12px', background: 'var(--bg-tertiary)', borderRadius: '10px', marginBottom: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontWeight: 700, fontSize: '14px' }}>{formatCurrency(inv.amount)}</span>
                      <Chip label={inv.status} />
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Due: {formatDate(inv.dueDate)}</div>
                    {payment && <div style={{ fontSize: '12px', color: 'var(--accent-green)', marginTop: '4px' }}>✓ Paid via {payment.paymentMethod} on {formatDate(payment.paidAt)}</div>}
                  </div>
                );
              })}
            </GlassCard>
          </div>

          <GlassCard>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600 }}>EOR Financial Summary</h3>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', fontSize: '13px' }}>
              <div style={{ background: 'rgba(10,191,188,0.08)', borderRadius: '12px', padding: '16px', textAlign: 'center' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginBottom: '4px' }}>Total Talent Payouts</div>
                <div style={{ fontWeight: 700, fontSize: '22px', color: 'var(--accent-teal)' }}>{formatCurrency(talentPayouts.reduce((s, p) => s + (p.amount || 0), 0))}</div>
              </div>
              <div style={{ background: 'rgba(56,161,105,0.08)', borderRadius: '12px', padding: '16px', textAlign: 'center' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginBottom: '4px' }}>Total Invoiced</div>
                <div style={{ fontWeight: 700, fontSize: '22px', color: 'var(--accent-green)' }}>{formatCurrency(invoices.reduce((s, i) => s + (i.amount || 0), 0))}</div>
              </div>
              <div style={{ background: 'var(--kongila-blue-glow)', borderRadius: '12px', padding: '16px', textAlign: 'center' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginBottom: '4px' }}>Gross MRR</div>
                <div style={{ fontWeight: 700, fontSize: '22px', color: 'var(--kongila-blue)' }}>{formatCurrency(mrrTotal)}</div>
              </div>
            </div>
          </GlassCard>
        </div>
      );

      default: return <div style={{ padding: '40px', color: 'var(--text-muted)' }}>Tab not found.</div>;
    }
  };

  // ─── SIDEBAR ──────────────────────────────────────────────────────────────

  // Helper to render high-fidelity monochrome SVG icons for the sidebar
  const renderSidebarIcon = (key: string) => {
    const props = {
      width: 16,
      height: 16,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2,
      strokeLinecap: "round" as const,
      strokeLinejoin: "round" as const,
      style: { display: 'inline-block', verticalAlign: 'middle' }
    };

    switch (key) {
      case 'overview':
        return (
          <svg {...props}>
            <line x1="18" y1="20" x2="18" y2="10" />
            <line x1="12" y1="20" x2="12" y2="4" />
            <line x1="6" y1="20" x2="6" y2="14" />
          </svg>
        );
      case 'talent-pipeline':
        return (
          <svg {...props}>
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        );
      case 'client-pipeline':
      case 'remotan-clients':
        return (
          <svg {...props}>
            <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
            <line x1="9" y1="22" x2="9" y2="16" />
            <line x1="15" y1="22" x2="15" y2="16" />
            <line x1="9" y1="16" x2="15" y2="16" />
            <path d="M8 6h2v2H8V6zm0 4h2v2H8v-2zm0 4h2v2H8v-2zm8-8h2v2h-2V6zm0 4h2v2h-2v-2zm0 4h2v2h-2v-2z" />
          </svg>
        );
      case 'hiring-requests':
        return (
          <svg {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
            <polyline points="10 9 9 9 8 9" />
          </svg>
        );
      case 'interviews':
        return (
          <svg {...props}>
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        );
      case 'vetting':
        return (
          <svg {...props}>
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 11 2 2 4-4" />
          </svg>
        );
      case 'matching':
        return (
          <svg {...props}>
            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <polyline points="16 11 18 13 22 9" />
          </svg>
        );
      case 'offers':
      case 'contracts':
        return (
          <svg {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
            <polyline points="10 9 9 9 8 9" />
          </svg>
        );
      case 'finance':
        return (
          <svg {...props}>
            <line x1="12" y1="1" x2="12" y2="23" />
            <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
          </svg>
        );
      case 'payroll':
        return (
          <svg {...props}>
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <circle cx="12" cy="12" r="3" />
            <line x1="6" y1="12" x2="6" y2="12" />
            <line x1="18" y1="12" x2="18" y2="12" />
          </svg>
        );
      case 'compliance':
        return (
          <svg {...props}>
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        );
      case 'assessments':
        return (
          <svg {...props}>
            <circle cx="12" cy="12" r="10" />
            <circle cx="12" cy="12" r="6" />
            <circle cx="12" cy="12" r="2" />
          </svg>
        );
      case 'support':
        return (
          <svg {...props}>
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        );
      case 'messages':
        return (
          <svg {...props}>
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
        );
      case 'settings':
        return (
          <svg {...props}>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        );
      case 'users':
        return (
          <svg {...props}>
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        );
      case 'notifications':
        return (
          <svg {...props}>
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
        );
      case 'audit':
        return (
          <svg {...props}>
            <line x1="8" y1="6" x2="21" y2="6" />
            <line x1="8" y1="12" x2="21" y2="12" />
            <line x1="8" y1="18" x2="21" y2="18" />
            <line x1="3" y1="6" x2="3.01" y2="6" />
            <line x1="3" y1="12" x2="3.01" y2="12" />
            <line x1="3" y1="18" x2="3.01" y2="18" />
          </svg>
        );
      case 'remotan-overview':
        return (
          <svg {...props}>
            <circle cx="12" cy="12" r="10" />
            <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
            <path d="M2 12h20" />
          </svg>
        );
      case 'remotan-talent':
        return (
          <svg {...props}>
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
        );
      case 'remotan-payroll':
        return (
          <svg {...props}>
            <rect x="1" y="4" width="22" height="16" rx="2" ry="2" />
            <line x1="1" y1="10" x2="23" y2="10" />
          </svg>
        );
      default:
        return null;
    }
  };

  const SidebarContent = () => (
    <>
        <div className="sidebar-logo" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '1px' }}>
          <img src="/images/kongilalogo-cropped.png" alt="Kongila" style={{ width: '140px', height: 'auto', objectFit: 'contain', display: 'block' }} />
        <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase' }}>Admin Portal</span>
      </div>

      <div className="sidebar-menu">
        {/* KONGILA Section */}
        <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', padding: '4px 8px 6px', marginTop: '4px' }}>KONGILA</div>
        {KONGILA_NAV.filter(({ key }) => canSeeTab(key)).map(({ key, label }) => {
          let badge = 0;
          if (key === 'interviews') {
            const rescheduleCount = interviews.filter((iv: any) => iv.rescheduleRequested).length;
            badge = rescheduleCount > 0 ? rescheduleCount : 0;
          }
          else if (key === 'support') badge = supportTickets.filter((t: any) => t.status === 'Open').length;
          else if (key === 'hiring-requests') badge = requests.filter((r: any) => r.status === 'New Request').length;
          else if (key === 'contracts') badge = contracts.filter((c: any) => c.status === 'pending_signatures').length;
          else if (key === 'compliance') {
            const vettedCount = talents.filter((t: any) => t.vettingStatus === 'Vetted' || t.vettingStage === 'Vetted' || t.vettingStage === 'Vetted & Available').length;
            badge = documents.filter((d: any) => d.isMandatory && !d.isHidden && !d.userId && (d.signedByTalentIds?.length || 0) < vettedCount).length;
          }
          else if (key === 'vetting') badge = talents.filter((t: any) => t.vettingStage === 'Application Under Review').length;
          else if ((key as string) === 'matching') badge = matches.filter((m: any) => m.status === 'Draft' || m.status === 'Matched').length;
          else if (key === 'assessments') badge = assessmentResults.filter((r: any) => r.passed == null).length;
          return (
            <div key={key} className={`menu-item ${activeTab === key ? 'active' : ''}`} onClick={() => { setActiveTab(key as AdminTab); setMobileSidebarOpen(false); }}>
              <span style={{ fontSize: '15px', display: 'flex', alignItems: 'center' }}>{renderSidebarIcon(key)}</span>
              <span style={{ flex: 1 }}>{label}</span>
              {badge > 0 && <span style={{ background: key === 'interviews' && interviews.some((iv: any) => iv.rescheduleRequested) ? '#EF4444' : 'var(--kongila-blue)', color: '#fff', borderRadius: '10px', padding: '1px 6px', fontSize: '10px', fontWeight: 700 }}>{badge}</span>}
            </div>
          );
        })}

        {/* REMOTAN Section */}
        <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--accent-teal)', textTransform: 'uppercase', letterSpacing: '0.08em', padding: '12px 8px 6px', marginTop: '8px', borderTop: '1px solid var(--border-glass)' }}>REMOTAN</div>
        {REMOTAN_NAV.filter(({ key }) => canSeeTab(key)).map(({ key, label }) => (
          <div key={key} className={`menu-item ${activeTab === key ? 'active' : ''}`} onClick={() => { setActiveTab(key as AdminTab); setMobileSidebarOpen(false); }} style={{ color: activeTab === key ? 'var(--accent-teal)' : undefined, background: activeTab === key ? 'rgba(10,191,188,0.08)' : undefined, borderColor: activeTab === key ? 'rgba(10,191,188,0.2)' : undefined }}>
            <span style={{ fontSize: '15px', display: 'flex', alignItems: 'center' }}>{renderSidebarIcon(key)}</span>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Logged in as</div>
        {/* Was hardcoded "Super Admin" for everyone, whatever they actually were. */}
        <div style={{ fontSize: '13px', fontWeight: 600, marginTop: '2px' }}>
          {ROLE_LABELS[currentRole as keyof typeof ROLE_LABELS] || 'Operator'}
        </div>
        <div style={{ fontSize: '11px', color: 'var(--accent-teal)', marginTop: '2px' }}>Kongila + Remotan</div>
        <button
          onClick={async () => {
            await supabase.auth.signOut();
            setIsAuthenticated(false);
          }}
          style={{
            marginTop: '12px',
            background: 'none',
            border: '1px solid rgba(255,255,255,0.1)',
            color: 'var(--text-secondary)',
            padding: '6px 12px',
            borderRadius: '6px',
            fontSize: '11px',
            cursor: 'pointer',
            width: '100%'
          }}
        >
          Sign Out
        </button>
      </div>
    </>
  );

  // Render check
  if (isAuthenticated && currentRole && currentPermissions.length > 0 && !canSeeTab(activeTab)) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary, #0B0F19)' }}>
        <KongilaLoader text="Checking module access..." />
      </div>
    );
  }

  if (authChecking) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary, #0B0F19)' }}>
        <KongilaLoader text="Loading Admin Portal..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AdminLogin
        onLoginSuccess={(role, userId) => {
          setIsAuthenticated(true);
          setCurrentRole(role);
          setCurrentAdminId(userId);
          if (typeof window !== 'undefined') sessionStorage.setItem('kongila_admin_auth', 'true');
        }}
      />
    );
  }

  if (!dataReady) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary, #0B0F19)' }}>
        <KongilaLoader text="Loading your workspace..." />
      </div>
    );
  }

  return (
    <div className="app-shell admin-dashboard-shell">
      <Head>
        <title>Kongila Admin — Dashboard</title>
        <meta name="description" content="Full admin powerhouse managing Kongila and Remotan — vetting, matching, contracts, compliance, support, and payroll." />
      </Head>

      {/* Mobile Top Bar */}
      <div className="mobile-nav-bar" style={{ display: 'none' }}>
        <div className="sidebar-logo" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px' }}>
          <img src="/images/kongilalogo-cropped.png" alt="Kongila" style={{ width: '120px', height: 'auto', objectFit: 'contain', display: 'block' }} />
          <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase' }}>Admin Portal</span>
        </div>
        <button className="mobile-hamburger" onClick={() => setMobileSidebarOpen(true)}>
          <span /><span /><span />
        </button>
      </div>

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div className="mobile-sidebar-overlay" style={{ display: 'block' }} onClick={() => setMobileSidebarOpen(false)}>
          <div className="mobile-sidebar-drawer open" onClick={e => e.stopPropagation()} style={{ padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <SidebarContent />
          </div>
        </div>
      )}

      {/* Desktop Sidebar */}
      <div className="sidebar">
        <SidebarContent />
      </div>

      {pendingRejection && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.72)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
          <div style={{ width: '100%', maxWidth: '520px', background: 'var(--bg-card)', border: '1px solid var(--border-glass)', borderRadius: '12px', padding: '24px', boxShadow: '0 24px 80px rgba(0,0,0,0.35)' }}>
            <div style={{ fontSize: '12px', color: '#EF4444', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '8px' }}>Reject Application</div>
            <h3 style={{ fontSize: '20px', fontWeight: 900, color: 'var(--text-primary)', margin: '0 0 8px 0' }}>
              Add rejection reason
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.6, margin: '0 0 16px 0' }}>
              This reason will be stored on the stage record and included in the talent notification.
            </p>
            <textarea
              value={rejectionReasonInput}
              onChange={e => setRejectionReasonInput(e.target.value)}
              rows={5}
              placeholder="Explain why this application is being rejected..."
              className="form-input"
              style={{ width: '100%', resize: 'vertical', fontSize: '14px', padding: '12px', marginBottom: '16px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => {
                  setPendingRejection(null);
                  setRejectionReasonInput('');
                }}
                style={{ padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border-glass)', background: 'transparent', color: 'var(--text-secondary)', fontSize: '13px', fontWeight: 800, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                disabled={saving || !rejectionReasonInput.trim()}
                onClick={() => {
                  const pending = pendingRejection;
                  if (!pending || !rejectionReasonInput.trim()) return;
                  handleStageDecision(pending.stageIdx, 'Reject', pending.score, rejectionReasonInput.trim(), false);
                }}
                style={{ padding: '10px 16px', borderRadius: '8px', border: 'none', background: !rejectionReasonInput.trim() ? '#94A3B8' : '#EF4444', color: '#fff', fontSize: '13px', fontWeight: 900, cursor: !rejectionReasonInput.trim() ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1 }}
              >
                {saving ? 'Rejecting...' : 'Reject and Notify Talent'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Putting a client's interview request to the candidate.

          The operator can see what the client actually asked for, pick which
          of their times to put forward, and set the joining link before it
          goes out. Before this it was a window.prompt for a link, so the one
          decision this step exists for could not be made. */}
      {sendInterviewTarget && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 1300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'var(--bg-primary, #FFFFFF)', borderRadius: '16px', padding: '26px', width: '100%', maxWidth: '520px', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box' }}>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Send to candidate</h3>
            <p style={{ margin: '6px 0 18px', fontSize: '13px', color: 'var(--text-secondary)' }}>
              {sendInterviewTarget.interview.clientName || 'The client'} asked to interview{' '}
              {sendInterviewTarget.interview.talentName || 'this candidate'}.
            </p>

            <div style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: '8px' }}>
              Times the client offered
            </div>
            <div style={{ display: 'grid', gap: '8px', marginBottom: '18px' }}>
              {sendInterviewTarget.slots.length === 0 && (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                  No times were recorded on this request.
                </div>
              )}
              {sendInterviewTarget.slots.map((slot, index) => {
                const active = sendInterviewTarget.chosenSlot === slot;
                return (
                  <button
                    key={slot}
                    onClick={() => setSendInterviewTarget({ ...sendInterviewTarget, chosenSlot: slot })}
                    style={{
                      textAlign: 'left', padding: '12px 14px', borderRadius: '10px', cursor: 'pointer',
                      border: `2px solid ${active ? 'var(--kongila-blue, #2563EB)' : 'var(--border-glass, #E2E8F0)'}`,
                      background: active ? 'rgba(37,99,235,0.08)' : 'transparent'
                    }}
                  >
                    <div style={{ fontSize: '14px', fontWeight: 800 }}>
                      {formatInstantInZone(slot, sendInterviewTarget.interview.clientTimezone || viewerTimeZone())}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      {index === 0 ? "Client's first choice" : 'Backup'}
                      {sendInterviewTarget.interview.talentTimezone
                        ? ` · ${formatInstantInZone(slot, sendInterviewTarget.interview.talentTimezone)} for the candidate`
                        : ''}
                    </div>
                  </button>
                );
              })}
            </div>

            {sendInterviewTarget.interview.notes && (
              <div style={{ padding: '11px 13px', borderRadius: '10px', background: 'var(--bg-tertiary)', fontSize: '12.5px', lineHeight: 1.55, marginBottom: '18px' }}>
                <strong>Client's note: </strong>{sendInterviewTarget.interview.notes}
              </div>
            )}

            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: '6px' }}>
              Joining link
            </label>
            <input
              value={sendInterviewTarget.meetingLink}
              onChange={event => setSendInterviewTarget({ ...sendInterviewTarget, meetingLink: event.target.value })}
              placeholder="Leave blank and we create a video room automatically"
              style={{ width: '100%', padding: '11px 13px', borderRadius: '10px', border: '1px solid var(--border-glass, #CBD5E1)', fontSize: '13px', boxSizing: 'border-box' }}
            />
            <p style={{ margin: '6px 0 16px', fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Paste a Google Meet or Zoom link if you have one. If you do not, a Kongila video room
              is created and sent with the invitation, so the candidate is never asked to hold a
              time with nowhere to be.
            </p>

            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: '6px' }}>
              Note for the candidate <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>(optional)</span>
            </label>
            <textarea
              value={sendInterviewTarget.note}
              onChange={event => setSendInterviewTarget({ ...sendInterviewTarget, note: event.target.value })}
              rows={2}
              style={{ width: '100%', padding: '11px 13px', borderRadius: '10px', border: '1px solid var(--border-glass, #CBD5E1)', fontSize: '13px', fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' }}
            />

            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
              <button
                onClick={() => setSendInterviewTarget(null)}
                style={{ padding: '11px 18px', borderRadius: '10px', border: '1px solid var(--border-glass, #E2E8F0)', background: 'transparent', fontWeight: 700, fontSize: '13px', cursor: 'pointer', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
              <button
                onClick={submitSendInterviewToTalent}
                disabled={saving || !sendInterviewTarget.chosenSlot}
                style={{
                  flex: 1, padding: '11px 18px', borderRadius: '10px', border: 'none',
                  background: (saving || !sendInterviewTarget.chosenSlot) ? '#94A3B8' : '#2563EB',
                  color: '#FFFFFF', fontWeight: 800, fontSize: '13px',
                  cursor: (saving || !sendInterviewTarget.chosenSlot) ? 'not-allowed' : 'pointer'
                }}
              >
                {saving ? 'Sending…' : 'Send invitation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="main-content">
        {renderTab()}
      </div>
    </div>
  );
}

// Keep the requested admin tab available during server rendering. The data
// and access decision remain client-session based; SSR only restores the URL
// state so a refresh does not briefly select the overview tab.
export async function getServerSideProps() {
  return { props: {} };
}
