import { clientStatusView, CLIENT_JOURNEY_STEPS, clientJourneyStepPct } from '@kongila/workflows';
import { requestTitle, requestHeadcount } from '@kongila/shared-types';
import { apiFetch } from '../lib/apiFetch';
import { uploadFile } from '../lib/uploadFile';
import { viewerTimeZone, wallClockToUtc, interviewInstant, formatForBothParties, formatInstantInZone, countUnreadMessages, countUnreadNotifications, countUnreadByModule, unreadNotificationIdsForSection } from '@kongila/utils';
import { isOpenInterview, isConfirmedInterview, normalizeInterviewStage } from '@kongila/workflows';
import { interviewTrail } from '../lib/interviewTrail';
import React, { useState, useEffect } from "react";
import { useRouter } from 'next/router';
import { GlassCard, Badge, NeonButton } from "@kongila/ui";
import { supabase } from "../lib/supabaseClient";
import SmartIntakeForm from "./SmartIntakeForm";
import BulkRoleImport from "./BulkRoleImport";
import MyCompanyPanel from "./MyCompanyPanel";
import {
  CLIENT_SECTION_PERMISSIONS,
  CLIENT_ROLE_LABELS,
  CLIENT_ROLE_DESCRIPTIONS,
  type ClientRole
} from "@kongila/auth";
import MyRequestsPanel from "./MyRequestsPanel";
import MatchedTalentPanel from "./MatchedTalentPanel";
import ClientInterviewsPanel from "./ClientInterviewsPanel";
import RequestInterviewDrawer from "./RequestInterviewDrawer";
import { candidateProgress, forPairing } from "@kongila/workflows";
import TalentProfileDrawer from "./TalentProfileDrawer";
import MyTeamWorkspace from "./MyTeamWorkspace";
import ClientOffersPanel from "./ClientOffersPanel";
import CreateOfferWorkspace from "./CreateOfferWorkspace";
import ContractDetailsWorkspace from "./ContractDetailsWorkspace";
import ClientSettingsPanel from "./ClientSettingsPanel";
import ClientNotificationsPanel from "./ClientNotificationsPanel";
import ClientSupportPanel from "./ClientSupportPanel";

/**
 * Vetting scores shown to a client. These used to fall back to invented
 * numbers when a dimension had not been scored: technical 94, behavioural 90,
 * remote readiness 98. A candidate part-way through vetting looked like a
 * finished A+, which is the opposite of what a client needs to see.
 */
const formatVettingScore = (value: unknown): string => {
  const score = Number(value);
  return Number.isFinite(score) && score > 0 ? `${Math.round(score)}%` : 'Not scored';
};

// ─── SVG Navigation Icons Component ──────────────────────────────────────────
const SidebarIcon = ({
  id,
  color = "currentColor",
  size = 18,
}: {
  id: string;
  color?: string;
  size?: number;
}) => {
  switch (id) {
    case "dashboard":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="3" width="7" height="9" />
          <rect x="14" y="3" width="7" height="5" />
          <rect x="14" y="12" width="7" height="9" />
          <rect x="3" y="16" width="7" height="5" />
        </svg>
      );
    case "company":
      // A building: the client's own organisation.
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 21h18" />
          <path d="M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" />
          <path d="M16 21V9h3a2 2 0 0 1 2 2v10" />
          <line x1="9" y1="7" x2="12" y2="7" />
          <line x1="9" y1="11" x2="12" y2="11" />
          <line x1="9" y1="15" x2="12" y2="15" />
        </svg>
      );
    case "team":
      // People: the workforce engaged through Kongila.
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "offers":
      // A hand holding a document: terms put to somebody.
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 12h6" />
          <path d="M9 16h4" />
          <path d="M15 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6z" />
          <polyline points="15 2 15 6 19 6" />
        </svg>
      );
    case "requests":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
      );
    case "radar":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 2a10 10 0 0 1 10 10" />
          <path d="M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
          <path d="M12 12l4 4" />
        </svg>
      );
    case "contracts":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <path d="m9 15 2 2 4-4" />
        </svg>
      );
    case "billing":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2" y="5" width="20" height="14" rx="2" ry="2" />
          <line x1="2" y1="10" x2="22" y2="10" />
        </svg>
      );
    case "messaging":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "scheduling":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      );
    case "reviews":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
      );
    case "profile":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      );
    case "settings":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case "logout":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
      );
    case "remotan":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
      );
    case "support":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15.05 5A5 5 0 0 1 19 8.95M15.05 1A9 9 0 0 1 23 8.94m-1 7.98v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
        </svg>
      );
    case "notifications":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
      );
    default:
      return null;
  }
};

// ─── Section Type Union ──────────────────────────────────────────────────────
type ClientSection =
  | 'dashboard'
  | 'company'
  | 'requests'
  | 'radar'
  | 'scheduling'
  | 'offers'
  | 'team'
  | 'contracts'
  | 'billing'
  | 'remotan'
  | 'messaging'
  | 'notifications'
  | 'profile'
  | 'support';

const CLIENT_SECTIONS: ClientSection[] = ['dashboard', 'company', 'requests', 'radar', 'scheduling', 'offers', 'team', 'contracts', 'billing', 'remotan', 'messaging', 'notifications', 'profile', 'support'];

/** Which screen each kind of notification belongs to, in this portal's names. */
const CLIENT_NOTIFICATION_SECTIONS: Record<string, ClientSection> = {
  account: 'notifications',
  requests: 'requests',
  matches: 'radar',
  interviews: 'scheduling',
  offers: 'offers',
  contracts: 'contracts',
  finance: 'billing',
  vetting: 'radar'
};

const NAV_ITEMS: { id: ClientSection; label: string }[] = [
  { id: 'dashboard',     label: 'Home/Overview' },
  { id: 'requests',      label: 'My requests' },
  { id: 'radar',         label: 'Matched talents' },
  { id: 'scheduling',    label: 'Interviews' },
  { id: 'offers',        label: 'Offers' },
  { id: 'team',          label: 'My Team' },
  { id: 'contracts',     label: 'Contracts & Agreements' },
  { id: 'billing',       label: 'Billing' },
  { id: 'remotan',       label: 'Remotan' },
  { id: 'messaging',     label: 'Messages' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'profile',       label: 'Settings' },
  { id: 'company',       label: 'My company' },
  { id: 'support',       label: 'Support' },
];

interface ClientDashboardProps {
  currentUser: any;
  organizations?: any[];
  setOrganizations?: (organizations: any[]) => void;
  clientProfiles?: any[];
  setClientProfiles?: (profiles: any[]) => void;
  users?: any[];
  requestActivityLogs?: any[];
  requests: any[];
  matches: any[];
  contracts: any[];
  contractsError?: string | null;
  onRetryContracts?: () => void;
  talents: any[];
  invoices: any[];
  messages: any[];
  notifications: any[];
  interviews?: any[];
  setInterviews?: (interviews: any[]) => void;
  onSignOut: () => void;
  setActiveTab?: (tab: "home" | "talent" | "client") => void;
  setClientIntakeActive: (active: boolean) => void;
  setClientIntakeStep: (step: number) => void;
  onScheduleMeeting: () => void;
  onExtendOffer: (talent: any) => void;
  onSignContract: (result?: any) => void;
  showCalendar: boolean;
  setShowCalendar: (show: boolean) => void;
  selectedTalent: any;
  setSelectedTalent: (talent: any) => void;
  meetingTime: string;
  setMeetingTime: (time: string) => void;
  meetingDate: string;
  setMeetingDate: (date: string) => void;
  showSignModal: boolean;
  setShowSignModal: (show: boolean) => void;
  activeNDA: string;
  signingContractId: string | null;
  selectedRequest: any;
  setSelectedRequest: (request: any) => void;
  setRequests?: (requests: any[]) => void;
  setMatches?: (matches: any[]) => void;
  setInvoices?: (invoices: any[]) => void;
  setMessages?: (messages: any[]) => void;
  conversations?: any[];
  setConversations?: (conversations: any[]) => void;
  setNotifications?: (notifications: any[]) => void;
  onAddRequest?: (newReq: any) => Promise<void>;
  /** Puts a request the server has just confirmed back into the list. */
  onRequestUpdated?: (request: any) => void;
  rehireRequests?: any[];
  setRehireRequests?: (rehireRequests: any[]) => void;
  supportTickets?: any[];
  setSupportTickets?: (supportTickets: any[]) => void;
}

// ─── Styled Components ────────────────────────────────────────────────────────
const Card = ({
  children,
  style = {},
  onClick,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
  onClick?: () => void;
}) => (
  <div
    className={`client-portal-surface${onClick ? ' client-portal-surface--interactive' : ''}`}
    onClick={onClick}
    style={{
      background: "#FFFFFF",
      border: "1px solid #E2E8F0",
      borderRadius: "16px",
      padding: "24px",
      boxShadow:
        "0 4px 20px -2px rgba(148, 163, 184, 0.08), 0 2px 8px -1px rgba(148, 163, 184, 0.04)",
      transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
      ...style,
    }}
  >
    {children}
  </div>
);

const SectionHeader = ({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) => (
  <div style={{ marginBottom: "32px" }}>
    <h2
      style={{
        fontSize: "24px",
        fontWeight: 800,
        color: "#0F172A",
        marginBottom: "8px",
        letterSpacing: "-0.02em",
      }}
    >
      {title}
    </h2>
    {subtitle && (
      <p style={{ fontSize: "15px", color: "#64748B", margin: 0 }}>
        {subtitle}
      </p>
    )}
  </div>
);

const formatCurrency = (amount: number) => {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: "12px",
  fontWeight: 700,
  color: "#475569",
  marginBottom: "6px",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px",
  borderRadius: "8px",
  border: "1px solid #CBD5E1",
  outline: "none",
  fontSize: "14px",
};

export default function ClientDashboard({
  currentUser,
  organizations = [],
  setOrganizations,
  clientProfiles = [],
  setClientProfiles,
  users = [],
  requestActivityLogs = [],
  requests,
  matches,
  contracts,
  contractsError = null,
  onRetryContracts,
  talents,
  invoices,
  messages = [],
  conversations = [],
  notifications,
  onSignOut,
  setActiveTab,
  setClientIntakeActive,
  setClientIntakeStep,
  onScheduleMeeting,
  onExtendOffer,
  onSignContract,
  showCalendar,
  setShowCalendar,
  selectedTalent,
  setSelectedTalent,
  meetingTime,
  setMeetingTime,
  meetingDate,
  setMeetingDate,
  showSignModal,
  setShowSignModal,
  activeNDA,
  signingContractId,
  selectedRequest,
  setSelectedRequest,
  setConversations,
  setInvoices,
  setMessages,
  setNotifications,
  onAddRequest,
  onRequestUpdated,
  setMatches,
  interviews = [],
  setInterviews,
  rehireRequests,
  setRehireRequests,
  supportTickets = [],
  setSupportTickets,
}: ClientDashboardProps) {
  const router = useRouter();
  // Billing States
  // Removed injected invoices state
  const [selectedInvoice, setSelectedInvoice] = React.useState<any>(null);
  const [selectedContractId, setSelectedContractId] = React.useState<string | null>(null);
  const [contractsTab, setContractsTab] = React.useState<'action' | 'approval' | 'active' | 'past'>('action');
  const [showPaymentModal, setShowPaymentModal] = React.useState(false);
  const [showDisputeModal, setShowDisputeModal] = React.useState(false);
  const [paymentMethod, setPaymentMethod] = React.useState<string>("card");
  const [disputeReason, setDisputeReason] = React.useState<string>("");

  // Messaging States
  const [selectedThreadId, setSelectedThreadId] =
    React.useState<string>("general");
  const [msgInput, setMsgInput] = React.useState("");
  const [msgAttachment, setMsgAttachment] = React.useState<File | null>(null);
  const [uploadingAttachment, setUploadingAttachment] = React.useState(false);

  React.useEffect(() => {
    const markRead = async () => {
      const myConvos = conversations.filter(c => c.client_id === currentUser?.id);
      const activeConvo = myConvos.find(c => c.id === selectedThreadId);
      const convo = activeConvo;
      if (!convo) return;
      
      const unreadMsgIds = messages
        .filter(m => m.conversation_id === convo.id && m.sender_id !== currentUser?.id && !m.is_read)
        .map(m => m.id);
        
      if (unreadMsgIds.length > 0) {
        // Scoped to the thread, server-side. A browser update keyed only on
        // message ids let anyone mark another person's messages read.
        await apiFetch('/api/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'markRead', conversationId: convo.id })
        });
      }
    };
    markRead();
  }, [messages, selectedThreadId, currentUser?.id, conversations]);

  // Scheduling State
  const [scheduleModalData, setScheduleModalData] = React.useState<{ talent: any, request: any, matchId?: string } | null>(null);

  // What this colleague may open.
  //
  // Every section was rendered for every member of a client company. The
  // access level chosen on the invitation went into client_profiles and was
  // read by nothing, so a colleague invited to look at invoices got the
  // candidate shortlists, the interview feedback and the rates as well.
  //
  // The permissions come from the server, which is also what enforces them.
  // Hiding a nav item is a courtesy; the API refusing the call is the
  // control. Until the fetch answers, `null` means "not known yet" and the
  // nav shows everything, because blanking it on arrival and filling it in a
  // moment later reads as a broken account.
  const [clientAccess, setClientAccess] = useState<
    { role: ClientRole; permissions: string[]; isPrimaryContact: boolean } | null
  >(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/company');
        if (!res.ok) return;
        const body = await res.json().catch(() => ({}));
        if (!cancelled && body?.access) setClientAccess(body.access);
      } catch {
        // Leave it unknown. The routes still refuse what they should.
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id]);

  const mayOpen = React.useCallback(
    (section: string) => {
      if (!clientAccess) return true;
      const required = (CLIENT_SECTION_PERMISSIONS as Record<string, string>)[section];
      if (!required) return true;
      return clientAccess.permissions.includes(required);
    },
    [clientAccess]
  );

  const visibleNavItems = React.useMemo(
    () => NAV_ITEMS.filter(item => mayOpen(item.id)),
    [mayOpen]
  );


  const routeSection = Array.isArray(router.query.section) ? router.query.section[0] : router.query.section;
  const initialSection = router.query.portal === 'client' && CLIENT_SECTIONS.includes(routeSection as ClientSection) ? routeSection as ClientSection : 'dashboard';
  const [activeSection, setActiveSectionState] = useState<ClientSection>(initialSection);
  const setActiveSection = (section: ClientSection) => {
    setActiveSectionState(section);
    void router.push({ pathname: '/', query: { portal: 'client', section } }, undefined, { shallow: true, scroll: false });
  };

  /**
   * Reading a section is what reading its notifications means.
   *
   * Nothing marked a notification read except the button on the
   * notifications screen, so a badge only ever counted up. Seventeen beside
   * Interviews after reading every one of them was the badge working as
   * built — it was counting notifications nobody had any way to clear
   * short of the catch-all button on another screen entirely.
   *
   * Opening a section now clears what that section is answerable for, and
   * nothing else. The notifications screen is deliberately not in this:
   * seeing a list of headlines is not reading them, and it has its own
   * button for the person who wants the lot gone.
   */
  const clearedSectionsRef = React.useRef<Set<string>>(new Set());
  useEffect(() => {
    if (activeSection === 'notifications') return;
    if (!currentUser?.id) return;

    const ids = unreadNotificationIdsForSection(
      notifications,
      activeSection,
      CLIENT_NOTIFICATION_SECTIONS,
      currentUser.id
    );
    if (ids.length === 0) return;

    // One request per batch. Without this guard the local update re-runs the
    // effect, the ids are already read, and it settles — but a slow round
    // trip would fire a second call for the same ids in the meantime.
    const key = `${activeSection}:${ids.join(',')}`;
    if (clearedSectionsRef.current.has(key)) return;
    clearedSectionsRef.current.add(key);

    (async () => {
      try {
        // Through the server, which scopes the update to the caller.
        const res = await apiFetch('/api/notifications', {
          method: 'POST',
          body: JSON.stringify({ notificationIds: ids })
        });
        if (!res.ok) throw new Error(String(res.status));
        // Locally too, so the badge goes down now rather than at the next
        // poll thirty seconds later.
        if (setNotifications) {
          setNotifications(
            notifications.map((n: any) => (ids.includes(String(n.id)) ? { ...n, read: true } : n))
          );
        }
      } catch {
        // A badge that stays up is a small thing next to a screen that
        // breaks. Let it be retried on the next visit.
        clearedSectionsRef.current.delete(key);
      }
    })();
  }, [activeSection, notifications, currentUser?.id, setNotifications]);

  useEffect(() => {
    if (!router.isReady) return;
    const routePortal = Array.isArray(router.query.portal) ? router.query.portal[0] : router.query.portal;
    const requested = Array.isArray(router.query.section) ? router.query.section[0] : router.query.section;
    if (routePortal === 'client' && CLIENT_SECTIONS.includes(requested as ClientSection)) {
      setActiveSectionState(requested as ClientSection);
    } else if (routePortal === 'client') {
      setActiveSectionState('dashboard');
      void router.replace({ pathname: '/', query: { portal: 'client', section: 'dashboard' } }, undefined, { shallow: true, scroll: false });
    } else {
      void router.replace({ pathname: '/', query: { portal: 'client', section: 'dashboard' } }, undefined, { shallow: true, scroll: false });
    }
  }, [router.isReady, router.query.portal, router.query.section, router]);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");

  // Filter States
  const [searchRequestsFilter, setSearchRequestsFilter] = useState("");
  const [statusRequestsFilter, setStatusRequestsFilter] = useState("All");
  const [typeRequestsFilter, setTypeRequestsFilter] = useState("All");
  const [searchHiresFilter, setSearchHiresFilter] = useState("");

  // Messaging & Reviews Premium States
  // Removed old selectedThreadId
  const [searchChatFilter, setSearchChatFilter] = useState("");
  const [selectedReviewTalentId, setSelectedReviewTalentId] = useState("alex");
  const [reviewRating, setReviewRating] = useState(0);
  const [techSkillValue, setTechSkillValue] = useState(4);
  const [commValue, setCommValue] = useState(5);
  const [reliabilityValue, setReliabilityValue] = useState(5);
  const [publicFeedbackText, setPublicFeedbackText] = useState("");
  const [privateFeedbackText, setPrivateFeedbackText] = useState("");
  const [isAnonymousPost, setIsAnonymousPost] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewTalentDetails, setReviewTalentDetails] = useState<{
    id: string;
    name: string;
    role: string;
    contract?: string;
    avatar?: string;
  } | null>(null);

  // Local Within-Dashboard Smart Intake Wizard State
  const [showIntakeModal, setShowIntakeModal] = useState(false);
  // Filing a spreadsheet of roles instead of the wizard, for a client
  // hiring several people at once.
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [intakeStep, setIntakeStep] = useState(1);
  const [intakeForm, setIntakeForm] = useState({
    serviceType: "",
    roleDescription: "",
    requiredSkills: "",
    duration: "",
    commitmentLevel: "",
    numberOfHires: 1,
    timezone: "",
    startDate: "",
    budget: "",
    priority: "",
  });

  // Talent Matching Premium States
  const [selectedMatchingRequestId, setSelectedMatchingRequestId] =
    useState("");
  const [matchingShortlistedState, setMatchingShortlistedState] = useState<
    Record<string, boolean>
  >({ mk: true });
  const [detailsViewRequestId, setDetailsViewRequestId] = useState<
    string | null
  >(null);

  // Notifications and Messages badge calculations
  const effectiveNotifications = notifications || [];
  const unreadNotifsCount = countUnreadNotifications(effectiveNotifications);
  // Was a keyword search over the title and message, so a notification that
  // happened to mention another section counted against the wrong badge.
  // The client portal's own names for its screens. The counts used to come
  // back keyed by the candidate portal's names — `interviews`, `opportunities`
  // — and this portal's nav ids are `scheduling` and `radar`, so every
  // interview notification counted against a section that does not exist here
  // and the Interviews badge read zero however many were waiting behind it.
  const unreadByModule = countUnreadByModule(effectiveNotifications, CLIENT_NOTIFICATION_SECTIONS);
  // Was messages.filter(m => !m.read). A message row carries isRead, so the
  // badge counted every message ever sent, including the client's own.
  const unreadMessagesCount = countUnreadMessages(messages, currentUser?.id);

  // Viewing Talent Profile Detail State
  const [viewingTalentProfile, setViewingTalentProfile] = useState<any | null>(
    null,
  );

  // Job Offer / Hire State
  const [showHireModal, setShowHireModal] = useState(false);
  const [hireTarget, setHireTarget] = useState<any | null>(null);
  const [hireForm, setHireForm] = useState({
    salary: "",
    startDate: "",
    notes: "",
  });

  // Invoices & Re-hiring States
  const [showAllInvoicesModal, setShowAllInvoicesModal] = useState(false);
  const [showRehireModal, setShowRehireModal] = useState(false);
  const [rehireTarget, setRehireTarget] = useState<{
    id: string;
    talentName: string;
    role: string;
    avatar: string;
    talentId?: string;
  } | null>(null);
  const [rehireForm, setRehireForm] = useState({
    role: "",
    rate: "12400",
    startDate: "",
    commitmentLevel: "Full-Time" as "Full-Time" | "Part-Time",
    notes: "",
  });

  const handleRequestInterviewClick = (
    matchId: string,
    talentId: string,
    talentName: string,
    request: any = selectedRequest
  ) => {
    const activeRequest = request;
    if (!activeRequest) return;
    const candidateInterviewCount = interviews.filter((interview) =>
      String(interview.requestId) === String(activeRequest.id)
      && String(interview.talentId) === String(talentId)
      && !['cancelled', 'declined', 'expired'].includes(String(interview.status).toLowerCase())
    ).length;
    if (candidateInterviewCount >= 3) {
      alert('You have reached the maximum of three interview requests for this candidate on this role.');
      return;
    }

    // The buttons are disabled where this does not apply, but a disabled
    // button is a suggestion: a stale render or a second tab still reaches
    // this handler. The rule lives here as well as on the buttons.
    const progress = candidateProgress(
      { status: '', talentId },
      forPairing(interviews as any[], activeRequest.id, talentId),
      forPairing((activeRequest as any).offers || [], activeRequest.id, talentId)
    );
    if (!progress.canRequestInterview && progress.blockedReason) {
      alert(progress.blockedReason);
      return;
    }

    // One way in, one screen.
    //
    // There were two: this opened a date-and-time form built inline here,
    // while the shortlist opened ScheduleInterviewModal. Two screens for the
    // same action, posting different fields to the same route, and a client
    // got whichever one they happened to reach. Both are now the request
    // drawer, which also says what happens to the request after they send it.
    setScheduleModalData({
      talent: (talents || []).find((t: any) => String(t.id) === String(talentId))
        || { id: talentId, name: talentName },
      request: activeRequest,
      matchId,
    });
  };


  const submitRehireRequest = async () => {
    if (
      !rehireTarget ||
      !rehireForm.role ||
      !rehireForm.rate ||
      !rehireForm.startDate
    ) {
      alert("Please fill in all required fields.");
      return;
    }

    const rehireId = `rehire_${Date.now()}`;
    const newRehireRequest = {
      id: rehireId,
      clientId: currentUser?.id,
      clientName: `${currentUser?.name || "Client"} (${currentUser?.companyName || "Horizon Fintech"})`,
      talentId: rehireTarget.talentId || "talent_chidi",
      talentName: rehireTarget.talentName,
      role: rehireForm.role,
      proposedRate: Number(rehireForm.rate),
      proposedStartDate: rehireForm.startDate,
      commitmentLevel: rehireForm.commitmentLevel,
      notes: rehireForm.notes,
      status: "Pending" as const,
      createdAt: new Date().toISOString(),
    };

    const newAuditLog = {
      id: `audit_${Date.now()}`,
      actor: currentUser?.name || "Client",
      action: "Submit Re-hire Request",
      details: `Submitted request to re-hire ${rehireTarget.talentName} as ${rehireForm.role} starting ${rehireForm.startDate}.`,
      timestamp: new Date().toISOString(),
    };

    const newAgentLog = {
      id: `alog_${Date.now()}`,
      agentName: "Workflow Agent" as const,
      message: `Re-hire proposal for ${rehireTarget.talentName} drafted. Forwarded to admin operations.`,
      timestamp: new Date().toLocaleTimeString(),
      type: "info" as const,
    };

    const updatedRehireRequests = [...(rehireRequests || []), newRehireRequest];

    try {
      // Through the request route, like every other service request. The
      // browser insert skipped the service-type check, the reference number
      // and the audit entry, and nothing told operations it had arrived.
      const response = await apiFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          request: { ...newRehireRequest, serviceType: 'Re-hire' }
        })
      });

      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail?.error || 'The re-hire request was not submitted.');
      }

      if (setRehireRequests) {
        setRehireRequests(updatedRehireRequests);
      }

      setShowRehireModal(false);
      setRehireTarget(null);
      setRehireForm({
        role: "",
        rate: "12400",
        startDate: "",
        commitmentLevel: "Full-Time",
        notes: "",
      });

      alert(
        `Re-hire request for ${rehireTarget.talentName} has been successfully submitted to Admin operations.`,
      );
    } catch {
      alert("Failed to submit re-hire request. Please try again.");
    }
  };

  const handleSubmitReview = async () => {
    if (!reviewTalentDetails) return;
    if (reviewRating === 0) {
      alert("Please select a star rating first.");
      return;
    }

    const targetName = reviewTalentDetails.name;
    const targetRole = reviewTalentDetails.role;

    try {
      // A review has a table of its own now. It used to be written as two
      // notification rows with the rating inside the message text, and the
      // notifications table denies every browser write, so nothing was ever
      // stored while the modal reported success.
      const response = await apiFetch('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          talentId: reviewTalentDetails.id,
          rating: reviewRating,
          technicalScore: techSkillValue,
          communicationScore: commValue,
          reliabilityScore: reliabilityValue,
          publicFeedback: publicFeedbackText,
          privateFeedback: privateFeedbackText,
          isAnonymous: isAnonymousPost
        })
      });

      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail?.error || 'Your review was not saved.');
      }

      // Update local state notifications so it displays in UI logs
      if (setNotifications && notifications) {
        const newNotifs = [
          {
            id: `notif_${Date.now()}_pub`,
            userId: currentUser?.id || "client_unknown",
            title: "Review Submitted",
            message: `Review successfully posted for ${targetName} (${targetRole}) - Rating: ${reviewRating} Stars.`,
            read: false,
            createdAt: new Date().toISOString(),
          },
        ];
        if (privateFeedbackText.trim()) {
          newNotifs.push({
            id: `notif_${Date.now()}_priv`,
            userId: currentUser?.id || "client_unknown",
            title: "Confidential Admin Review Logged",
            message: `Private feedback for ${targetName} successfully transmitted to administrators.`,
            read: false,
            createdAt: new Date().toISOString(),
          });
        }
        setNotifications([...(notifications || []), ...newNotifs]);
      }
    } catch (e: any) {
      console.error("Review not saved:", e);
      // The success alert used to fire whether or not anything was stored.
      alert(e?.message || "Your review was not saved. Please try again.");
      return;
    }

    alert(`Thank you. Your review of ${targetName} has been recorded.`);

    // Reset inputs & close modal
    setReviewRating(0);
    setTechSkillValue(4);
    setCommValue(5);
    setReliabilityValue(5);
    setPublicFeedbackText("");
    setPrivateFeedbackText("");
    setIsAnonymousPost(false);
    setShowReviewModal(false);
    setReviewTalentDetails(null);
  };

  const handleShortlistToggle = async (
    candId: string,
    candName: string,
    requestId?: string,
  ) => {
    const match = matches.find((item) =>
      String(item.talentId) === String(candId)
      && (!requestId || String(item.requestId) === String(requestId))
    );
    if (!match) {
      alert(`Could not find ${candName}'s match on this role.`);
      return;
    }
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
      console.error('[ClientDashboard] shortlist not saved:', error);
      alert(error?.message || 'The candidate could not be shortlisted.');
    }
  };

  const handleRejectCandidate = async (match: any, reason: string) => {
    const response = await apiFetch('/api/matches', {
      method: 'PATCH',
      body: JSON.stringify({
        matchId: match.id,
        status: 'rejected',
        rejectionReason: reason
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'The candidate rejection could not be saved.');

    if (setMatches) {
      setMatches(matches.map((item) => item.id === match.id ? { ...item, ...body.match } : item));
    }
    const roleRequest = requests.find((request) =>
      String(request.id) === String(match.requestId)
    );
    if (roleRequest && body.match?.requestStatus && onRequestUpdated) {
      onRequestUpdated({ ...roleRequest, status: body.match.requestStatus });
    }
  };

  // Dynamic stats calculation from real backend telemetry
  const clientContracts = contracts.filter(
    (c: any) => c.clientId === currentUser?.id,
  );
  const actionRequiredContracts = (contracts || []).filter((contract: any) => {
    return contract.workflow?.available && ['sent', 'rejected'].includes(String(contract.workflow.ownDocumentStatus || '').toLowerCase());
  });
  const activeClientContracts = (contracts || []).filter((contract: any) => String(contract.status || '').toLowerCase() === 'active');
  const pastClientContracts = (contracts || []).filter((contract: any) => ['completed', 'ended', 'terminated', 'closed'].includes(String(contract.status || '').toLowerCase()));
  // Everything the other three tabs do not claim.
  //
  // The four filters between them did not cover every contract, so one that
  // matched none of them appeared on no tab at all while the contract existed
  // and showed on My Team.
  const pendingApprovalContracts = (contracts || []).filter((contract: any) => {
    if (actionRequiredContracts.includes(contract)) return false;
    if (activeClientContracts.includes(contract)) return false;
    if (pastClientContracts.includes(contract)) return false;
    return true;
  });
  useEffect(() => {
    setContractsTab(actionRequiredContracts.length ? 'action' : activeClientContracts.length ? 'active' : pendingApprovalContracts.length ? 'approval' : 'action');
  }, [contracts]);
  const activeContracts = clientContracts.filter(
    (c: any) =>
      c.status?.toLowerCase() === "signed" ||
      c.status?.toLowerCase() === "active",
  );
  const activeHiresCount = activeContracts.length;
  const pendingMatchesCount = matches.filter((m: any) => {
    const req = requests.find((r: any) => r.id === m.requestId);
    return (
      req?.clientId === currentUser?.id &&
      m.status?.toLowerCase() === "shortlisted"
    );
  }).length;
  const activeRequestsCount = requests.filter(
    (r: any) =>
      r.clientId === currentUser?.id && r.status?.toLowerCase() !== "closed",
  ).length;

  // Calculate pending unpaid invoices
  const pendingInvoicesTotal = invoices
    .filter(
      (inv) =>
        inv.clientId === currentUser?.id &&
        inv.status?.toLowerCase() !== "paid",
    )
    .reduce((sum, inv) => sum + Number(inv.amount || 0), 0);

  // Dynamic Matching pipeline progress list
  const clientRequests = requests.filter((r) => r.clientId === currentUser?.id);

  // Dynamic Recent Activity logs derived directly from real database items
  const dynamicActivities = [
    ...requests
      .filter((r) => r.clientId === currentUser?.id)
      .map((r) => ({
        id: `act_req_${r.id}`,
        text: `New service request for "${r.serviceType.toUpperCase()} - ${r.numberOfHires} Talent" created`,
        time: r.createdAt
          ? new Date(r.createdAt).toLocaleDateString()
          : "Recently",
        icon: "📝",
      })),
    ...contracts
      .filter((c) => c.clientId === currentUser?.id)
      .map((c) => ({
        id: `act_cnt_${c.id}`,
        text: `EOR Employment Contract for ${c.talentName} status updated to ${c.status}`,
        time: "Contract status log",
        icon: "📄",
      })),
    ...invoices
      .filter((i) => i.clientId === currentUser?.id)
      .map((i) => ({
        id: `act_inv_${i.id}`,
        text: `Invoice #${i.id.substring(0, 8)} status is "${i.status}"`,
        time: i.dueDate
          ? `Due ${new Date(i.dueDate).toLocaleDateString()}`
          : "Billing",
        icon: "💵",
      })),
  ].slice(0, 5); // display top 5 most relevant real activities

  // ─── Who at Kongila is looking after this account ───────────────────────────
  //
  // Resolved once here rather than inside renderDashboard, because the
  // messaging list needs it too: it labelled every thread "Account Manager"
  // as static text, so a client could not tell who they were writing to.
  // A draft, or an offer Kongila has sent back, being worked on in the
  // creation workspace.
  const [editingOffer, setEditingOffer] = React.useState<any | null>(null);

  const myClientProfile = clientProfiles?.find(
    (cp: any) => cp.user_id === currentUser?.id || cp.userId === currentUser?.id
  );
  const myOrganization = organizations?.find(
    (o: any) => o.id === myClientProfile?.organization_id || o.id === myClientProfile?.organizationId
  );
  /**
   * The company's own name and logo, for the badge in the corner.
   *
   * Read from the organisation the client actually belongs to, not from a
   * placeholder. Nothing in the schema holds a logo today, so logoUrl is
   * normally empty and the badge falls back to initials; the field names
   * are read anyway so that adding one later needs no change here.
   */
  const companyName =
    (myOrganization as any)?.name
    || currentUser?.companyName
    || '';

  const companyLogoUrl =
    (myOrganization as any)?.logoUrl
    || (myOrganization as any)?.logo_url
    || (myClientProfile as any)?.companyLogo
    || '';

  // readDbAsync maps this column to accountManagerId, so looking for
  // account_manager_id found nothing even before the scoping problem below.
  const accountManagerId =
    (myOrganization as any)?.accountManagerId || (myOrganization as any)?.account_manager_id || null;
  // An account manager is an administrator, and a client's `users` is their
  // own organisation, so this used to be undefined for everyone and every
  // client was told "Unassigned". scopeForClient now adds a contact card for
  // the Kongila people assigned to the account, and readDbAsync resolves the
  // name on the organisation itself, so either answers it.
  const accountManagerUser = users?.find((u: any) => String(u.id) === String(accountManagerId));
  const accountManagerName =
    (accountManagerUser?.name
      || accountManagerUser?.email
      || (myOrganization as any)?.accountManagerName
      || '').trim() || 'Unassigned';
  const accountManagerEmail = accountManagerUser?.email || null;

  // Send messaging dispatch
  // ─── Sub-Section Layouts ─────────────────────────────────────────────────────

  const renderDashboard = () => {
    // ─── KC-HOME: Derived data ───────────────────────────────────────────────
    const now = new Date();

    const clientProfile = myClientProfile;
    const myOrg = myOrganization;

    // Active Service Requests widget
    const openRequests = clientRequests.filter(
      (r) =>
        r.status?.toLowerCase() !== "closed" &&
        r.status?.toLowerCase() !== "completed",
    );
    const topThreeRequests = openRequests.slice(0, 3);

    // Matched Talent Waiting — requests at "Candidates Ready", sorted oldest-first
    const candidatesReadyRequests = clientRequests
      .filter((r) => r.status === "Candidates Ready")
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    const oldestPendingRequestId = candidatesReadyRequests[0]?.id || null;

    // Active Team — deployed talent (active contracts)
    const activeTeamTalents = talents.filter((t: any) =>
      activeContracts.some(
        (c: any) => c.talentId === t.id || c.talentName === t.name,
      ),
    );
    const avgPerformanceScore =
      activeTeamTalents.length > 0
        ? Math.round(
            activeTeamTalents.reduce((sum, t: any) => {
              const scores = t.vettingScores || {};
              const vals = Object.values(scores).filter(
                (v) => typeof v === "number",
              ) as number[];
              return (
                sum +
                (vals.length > 0
                  ? vals.reduce((a, b) => a + b, 0) / vals.length
                  : 80)
              );
            }, 0) / activeTeamTalents.length,
          )
        : 0;

    // Upcoming interviews — next 3 within 14 days, client local TZ
    const clientInterviews: any[] = typeof window !== "undefined" ? [] : [];
    const upcoming3 = Array.isArray(clientInterviews)
      ? clientInterviews
          .filter((iv: any) => {
            const d = new Date(`${iv.date}T${iv.time}`);
            return (
              iv.status !== "Cancelled" &&
              d >= now &&
              d <= new Date(now.getTime() + 14 * 86400000)
            );
          })
          .sort(
            (a: any, b: any) =>
              new Date(`${a.date}T${a.time}`).getTime() -
              new Date(`${b.date}T${b.time}`).getTime(),
          )
          .slice(0, 3)
      : [];

    // Pending invoices
    const clientInvoices = invoices.filter(
      (inv: any) => inv.clientId === currentUser?.id,
    );
    const unpaidInvoices = clientInvoices.filter(
      (inv: any) => inv.status?.toLowerCase() !== "paid",
    );
    const overdueInvoices = clientInvoices.filter(
      (inv: any) => inv.status?.toLowerCase() === "overdue",
    );
    const totalOutstanding = unpaidInvoices.reduce(
      (sum, inv) => sum + Number(inv.amount || 0),
      0,
    );
    const hasOverdue = overdueInvoices.length > 0;

    // Remotan: unlocked if any active hire exists
    const remotanUnlocked = activeHiresCount > 0;

    // Status color helper
    const statusColors: Record<
      string,
      { bg: string; text: string; dot: string }
    > = {
      "New Request": { bg: "#EFF6FF", text: "#2563EB", dot: "#3B82F6" },
      Matching: { bg: "#F0FDF4", text: "#16A34A", dot: "#22C55E" },
      "Candidates Ready": { bg: "#FFF7ED", text: "#C2410C", dot: "#F97316" },
      Interview: { bg: "#F5F3FF", text: "#6D28D9", dot: "#7C3AED" },
      Reviewing: { bg: "#FEF9C3", text: "#854D0E", dot: "#CA8A04" },
      Completed: { bg: "#F0FDF4", text: "#166534", dot: "#15803D" },
      Closed: { bg: "#F1F5F9", text: "#475569", dot: "#94A3B8" },
    };
    const getStatusStyle = (status: string) =>
      statusColors[status] || {
        bg: "#F1F5F9",
        text: "#475569",
        dot: "#94A3B8",
      };

    // Build widget order — overdue invoice card goes first if hasOverdue
    const invoiceWidget = (
      <Card
        style={{
          border: hasOverdue ? "2px solid #EF4444" : "1px solid #E2E8F0",
          background: hasOverdue ? "#FFF5F5" : "#FFFFFF",
          boxShadow: hasOverdue ? "0 0 0 4px rgba(239,68,68,0.08)" : undefined,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            marginBottom: "16px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: hasOverdue ? "#FEE2E2" : "#EFF6FF",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "18px",
              }}
            >
              💵
            </div>
            <div>
              <div
                style={{
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "#64748B",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Pending Invoices
              </div>
              {hasOverdue && (
                <div
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#EF4444",
                    marginTop: "2px",
                    display: "flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                >
                  <span
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "50%",
                      background: "#EF4444",
                      display: "inline-block",
                    }}
                  />
                  {overdueInvoices.length} OVERDUE
                </div>
              )}
            </div>
          </div>
          <span style={{ fontSize: "11px", fontWeight: 700, color: "#64748B" }}>
            {unpaidInvoices.length} unpaid
          </span>
        </div>
        <div
          style={{
            fontSize: "28px",
            fontWeight: 900,
            color: hasOverdue ? "#DC2626" : "#0F172A",
            marginBottom: "16px",
            letterSpacing: "-0.02em",
          }}
        >
          {formatCurrency(totalOutstanding)}
        </div>
        <button
          onClick={() => setActiveSection("billing")}
          style={{
            width: "100%",
            padding: "10px",
            borderRadius: "10px",
            border: "none",
            background: hasOverdue ? "#EF4444" : "#0F172A",
            color: "#FFFFFF",
            fontWeight: 700,
            fontSize: "13px",
            cursor: "pointer",
            transition: "opacity 0.2s",
          }}
        >
          {hasOverdue ? "⚠️ Pay Now — Overdue Balance" : "Pay Now →"}
        </button>
      </Card>
    );

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "32px" }}>
        {/* ── Welcome Header ──────────────────────────────────────────────────── */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            flexWrap: "wrap",
            gap: "16px",
          }}
        >
          <div>
            <p
              style={{
                fontSize: "13px",
                fontWeight: 700,
                color: "#6366F1",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                margin: "0 0 8px 0",
              }}
            >
              ● KONGILA CLIENT PORTAL
            </p>
            <h1
              style={{
                fontSize: "32px",
                fontWeight: 900,
                color: "#0F172A",
                marginBottom: "8px",
                letterSpacing: "-0.03em",
                margin: 0,
              }}
            >
              Welcome back, {organizations.find(o => o.id === (currentUser?.organizationId || currentUser?.organization_id))?.name || currentUser?.companyName || currentUser?.name?.split(" ")[0] || "Client"} 👋
            </h1>
            <p
              style={{
                fontSize: "15px",
                color: "#64748B",
                margin: "8px 0 0 0",
              }}
            >
              {currentUser?.companyName ? `${currentUser.companyName} · ` : ""}
              Here's your full Kongila pipeline at a glance.
            </p>
          </div>
          {/* Quick Actions Bar (always visible) */}
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <button
              onClick={() => {
                setShowIntakeModal(true);
                setIntakeStep(1);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                background: "linear-gradient(135deg, #2563EB, #1D4ED8)",
                border: "none",
                borderRadius: "10px",
                padding: "10px 18px",
                color: "#FFFFFF",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                boxShadow: "0 4px 12px rgba(37,99,235,0.25)",
                transition: "transform 0.2s",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.transform = "translateY(-1px)")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.transform = "translateY(0)")
              }
            >
              ＋ New Request
            </button>
            {/* Hiring for several roles at once: the wizard asks better
                questions, a spreadsheet is faster past about three roles. */}
            <button
              onClick={() => setShowBulkImportModal(true)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "10px",
                padding: "10px 18px",
                color: "#2563EB",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              ⬆ Upload roles (CSV)
            </button>
            <button
              onClick={() => setActiveSection("messaging")}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "10px",
                padding: "10px 18px",
                color: "#1E293B",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                transition: "background 0.2s",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "#F8FAFC")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = "#FFFFFF")
              }
            >
              {/* Named the account manager and then opened a general inbox.
                  Now it says which it is: their name once one is assigned,
                  and "your Kongila team" until then, which is who actually
                  picks the thread up. */}
              💬 {accountManagerName !== 'Unassigned'
                ? `Message ${accountManagerName}`
                : 'Message your Kongila team'}
            </button>
            <button
              onClick={() => setActiveSection("billing")}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "10px",
                padding: "10px 18px",
                color: "#1E293B",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                transition: "background 0.2s",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "#F8FAFC")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = "#FFFFFF")
              }
            >
              🧾 View Invoices
            </button>
          </div>
        </div>

        {/* ── Who is looking after this account ──────────────────────────────────
            The account manager existed only as a word in a button label, and
            that label said "Unassigned" to every client because the lookup
            could never resolve. This says who they are and how to reach
            them. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "14px",
            padding: "16px 18px",
            borderRadius: "14px",
            background: "#FFFFFF",
            border: "1px solid #E2E8F0",
            marginBottom: "4px",
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              width: "42px",
              height: "42px",
              borderRadius: "50%",
              background: accountManagerName !== "Unassigned" ? "#2563EB" : "#E2E8F0",
              color: accountManagerName !== "Unassigned" ? "#FFFFFF" : "#64748B",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 800,
              fontSize: "16px",
              flexShrink: 0,
            }}
          >
            {accountManagerName !== "Unassigned" ? accountManagerName[0].toUpperCase() : "·"}
          </div>
          <div style={{ flex: 1, minWidth: "200px" }}>
            <div style={{ fontSize: "12px", color: "#64748B", fontWeight: 600, letterSpacing: "0.02em" }}>
              YOUR ACCOUNT MANAGER
            </div>
            <div style={{ fontSize: "15px", fontWeight: 700, color: "#0F172A", marginTop: "2px" }}>
              {accountManagerName !== "Unassigned"
                ? accountManagerName
                : "Being assigned"}
            </div>
            <div style={{ fontSize: "12px", color: "#64748B", marginTop: "2px" }}>
              {accountManagerName !== "Unassigned"
                ? (accountManagerEmail || "Message them here on Kongila")
                : "Your request is with our team. We will introduce you to your account manager shortly."}
            </div>
          </div>
          <button
            onClick={() => setActiveSection("messaging")}
            style={{
              background: "#F8FAFC",
              border: "1px solid #E2E8F0",
              borderRadius: "10px",
              padding: "9px 16px",
              color: "#1E293B",
              fontWeight: 700,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            💬 Send a message
          </button>
        </div>

        {/* ── Widget Grid Row 1: Primary Status Cards ──────────────────────────── */}
        {/* If overdue, invoice widget is hoisted to first row */}
        {hasOverdue && (
          <div
            style={{ display: "grid", gridTemplateColumns: "1fr", gap: "0" }}
          >
            {invoiceWidget}
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
            gap: "20px",
          }}
        >
          {/* 1. Active Service Requests */}
          <Card style={{ gridColumn: "span 2" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "20px",
              }}
            >
              <div
                style={{ display: "flex", alignItems: "center", gap: "10px" }}
              >
                <div
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "10px",
                    background: "#EFF6FF",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "18px",
                  }}
                >
                  📋
                </div>
                <div>
                  <div
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Active Service Requests
                  </div>
                  <div
                    style={{
                      fontSize: "22px",
                      fontWeight: 900,
                      color: "#0F172A",
                      lineHeight: 1,
                    }}
                  >
                    {openRequests.length}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setActiveSection("requests")}
                style={{
                  background: "#EFF6FF",
                  border: "none",
                  color: "#2563EB",
                  fontSize: "12px",
                  fontWeight: 700,
                  cursor: "pointer",
                  padding: "6px 10px",
                  borderRadius: "8px",
                }}
              >
                View All →
              </button>
            </div>
            {topThreeRequests.length > 0 ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                {topThreeRequests.map((req) => {
                  const sc = getStatusStyle(req.status || "New Request");
                  return (
                    <div
                      key={req.id}
                      onClick={() => {
                        setDetailsViewRequestId(req.id);
                        setActiveSection("requests");
                      }}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "12px 16px",
                        borderRadius: "12px",
                        border: "1px solid #F1F5F9",
                        background: "#FAFBFC",
                        cursor: "pointer",
                        transition: "background 0.2s",
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.background = "#F1F5F9")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.background = "#FAFBFC")
                      }
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: 700,
                            color: "#0F172A",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {requestTitle(req)}
                        </div>
                        <div
                          style={{
                            fontSize: "11px",
                            color: "#94A3B8",
                            marginTop: "2px",
                          }}
                        >
                          {req.numberOfHires} hire
                          {req.numberOfHires !== 1 ? "s" : ""} ·{" "}
                          {req.createdAt
                            ? new Date(req.createdAt).toLocaleDateString(
                                "en-US",
                                { month: "short", day: "numeric" },
                              )
                            : "Recently"}
                        </div>
                      </div>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          fontSize: "10px",
                          fontWeight: 800,
                          padding: "3px 8px",
                          borderRadius: "8px",
                          background: sc.bg,
                          color: sc.text,
                          whiteSpace: "nowrap",
                          marginLeft: "12px",
                        }}
                      >
                        <span
                          style={{
                            width: "5px",
                            height: "5px",
                            borderRadius: "50%",
                            background: sc.dot,
                          }}
                        />
                        {req.status || "New Request"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  textAlign: "center",
                  padding: "24px",
                  color: "#94A3B8",
                }}
              >
                <div style={{ fontSize: "32px", marginBottom: "8px" }}>📭</div>
                <p style={{ fontSize: "13px", margin: "0 0 12px 0" }}>
                  No open requests yet
                </p>
                <button
                  onClick={() => {
                    setShowIntakeModal(true);
                    setIntakeStep(1);
                  }}
                  style={{
                    background: "#2563EB",
                    border: "none",
                    borderRadius: "8px",
                    padding: "8px 16px",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  + New Request
                </button>
              </div>
            )}
          </Card>

          {/* 2. Matched Talent Waiting */}
          {candidatesReadyRequests.length > 0 && (
            <Card style={{ borderTop: "3px solid #F97316" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  marginBottom: "16px",
                }}
              >
                <div
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "10px",
                    background: "#FFF7ED",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "18px",
                  }}
                >
                  🎯
                </div>
                <div>
                  <div
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Matched Talent Waiting
                  </div>
                  <div
                    style={{
                      fontSize: "22px",
                      fontWeight: 900,
                      color: "#0F172A",
                      lineHeight: 1,
                    }}
                  >
                    {candidatesReadyRequests.length}
                  </div>
                </div>
              </div>
              <p
                style={{
                  fontSize: "13px",
                  color: "#475569",
                  margin: "0 0 16px 0",
                }}
              >
                {candidatesReadyRequests.length === 1
                  ? "Candidates are ready for your review"
                  : `${candidatesReadyRequests.length} requests have candidates ready — oldest pending first`}
              </p>
              <div
                style={{
                  fontSize: "11px",
                  color: "#94A3B8",
                  marginBottom: "12px",
                }}
              >
                Waiting since:{" "}
                {candidatesReadyRequests[0]?.createdAt
                  ? new Date(
                      candidatesReadyRequests[0].createdAt,
                    ).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })
                  : "Recently"}
              </div>
              <button
                onClick={() => {
                  if (oldestPendingRequestId) {
                    setDetailsViewRequestId(oldestPendingRequestId);
                    setActiveSection("radar");
                  }
                }}
                style={{
                  width: "100%",
                  padding: "10px",
                  borderRadius: "10px",
                  border: "none",
                  background: "linear-gradient(135deg, #F97316, #EA580C)",
                  color: "#FFFFFF",
                  fontWeight: 700,
                  fontSize: "13px",
                  cursor: "pointer",
                  boxShadow: "0 4px 12px rgba(249,115,22,0.2)",
                }}
              >
                Review Now →
              </button>
            </Card>
          )}

          {/* 3. Active Team Summary — only visible after first hire */}
          {activeHiresCount > 0 && (
            <Card style={{ borderTop: "3px solid #10B981" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  marginBottom: "16px",
                }}
              >
                <div
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "10px",
                    background: "#ECFDF5",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "18px",
                  }}
                >
                  👥
                </div>
                <div>
                  <div
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "#64748B",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Active Team
                  </div>
                  <div
                    style={{
                      fontSize: "22px",
                      fontWeight: 900,
                      color: "#0F172A",
                      lineHeight: 1,
                    }}
                  >
                    {activeHiresCount}
                  </div>
                </div>
              </div>
              <div
                style={{ display: "flex", gap: "12px", marginBottom: "16px" }}
              >
                <div
                  style={{
                    flex: 1,
                    background: "#F8FAFC",
                    borderRadius: "10px",
                    padding: "10px",
                    textAlign: "center",
                  }}
                >
                  <div
                    style={{
                      fontSize: "10px",
                      color: "#94A3B8",
                      fontWeight: 700,
                      textTransform: "uppercase",
                    }}
                  >
                    Deployed
                  </div>
                  <div
                    style={{
                      fontSize: "20px",
                      fontWeight: 900,
                      color: "#10B981",
                    }}
                  >
                    {activeHiresCount}
                  </div>
                </div>
                <div
                  style={{
                    flex: 1,
                    background: "#F8FAFC",
                    borderRadius: "10px",
                    padding: "10px",
                    textAlign: "center",
                  }}
                >
                  <div
                    style={{
                      fontSize: "10px",
                      color: "#94A3B8",
                      fontWeight: 700,
                      textTransform: "uppercase",
                    }}
                  >
                    Avg. Score
                  </div>
                  <div
                    style={{
                      fontSize: "20px",
                      fontWeight: 900,
                      color: "#2563EB",
                    }}
                  >
                    {avgPerformanceScore}%
                  </div>
                </div>
              </div>
              {/* Avatar pile */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  marginBottom: "16px",
                }}
              >
                {activeTeamTalents.slice(0, 4).map((t: any, i: number) => (
                  <div
                    key={t.id}
                    style={{
                      width: "32px",
                      height: "32px",
                      borderRadius: "50%",
                      border: "2px solid #FFFFFF",
                      marginLeft: i > 0 ? "-8px" : "0",
                      background: "#EFF6FF",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "13px",
                      fontWeight: 700,
                      color: "#2563EB",
                      overflow: "hidden",
                      zIndex: 5 - i,
                    }}
                  >
                    {t.avatar ? (
                      <img
                        src={t.avatar}
                        alt=""
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                        }}
                      />
                    ) : (
                      t.name?.charAt(0) || "?"
                    )}
                  </div>
                ))}
                {activeTeamTalents.length > 4 && (
                  <div
                    style={{
                      width: "32px",
                      height: "32px",
                      borderRadius: "50%",
                      border: "2px solid #FFFFFF",
                      marginLeft: "-8px",
                      background: "#F1F5F9",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#475569",
                    }}
                  >
                    +{activeTeamTalents.length - 4}
                  </div>
                )}
              </div>
              <button
                onClick={() => setActiveSection("contracts")}
                style={{
                  width: "100%",
                  padding: "10px",
                  borderRadius: "10px",
                  border: "none",
                  background: "#0F172A",
                  color: "#FFFFFF",
                  fontWeight: 700,
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                View My Team →
              </button>
            </Card>
          )}

          {/* 4. Upcoming Interviews — only shown when interviews exist */}
          <Card>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginBottom: "16px",
              }}
            >
              <div
                style={{
                  width: "36px",
                  height: "36px",
                  borderRadius: "10px",
                  background: "#F5F3FF",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "18px",
                }}
              >
                📅
              </div>
              <div>
                <div
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#64748B",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Upcoming Interviews
                </div>
                <div
                  style={{
                    fontSize: "22px",
                    fontWeight: 900,
                    color: "#0F172A",
                    lineHeight: 1,
                  }}
                >
                  {upcoming3.length}
                </div>
              </div>
            </div>
            {upcoming3.length > 0 ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                {upcoming3.map((iv: any) => (
                  <div
                    key={iv.id}
                    style={{
                      padding: "10px 12px",
                      borderRadius: "10px",
                      background: "#F8FAFC",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "12px",
                        fontWeight: 700,
                        color: "#0F172A",
                        marginBottom: "2px",
                      }}
                    >
                      {iv.talentName}
                    </div>
                    <div style={{ fontSize: "11px", color: "#64748B" }}>
                      {new Date(`${iv.date}T${iv.time}`).toLocaleString(
                        "en-US",
                        {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        },
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ fontSize: "13px", color: "#94A3B8", margin: 0 }}>
                No upcoming interviews in the next 14 days.
              </p>
            )}
            <button
              onClick={() => setActiveSection("scheduling")}
              style={{
                marginTop: "14px",
                width: "100%",
                padding: "10px",
                borderRadius: "10px",
                border: "1px solid #E2E8F0",
                background: "#FFFFFF",
                color: "#0F172A",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              View All →
            </button>
          </Card>

          {/* 5. Pending Invoices — shown here only if NOT overdue (overdue version is hoisted above) */}
          {!hasOverdue && invoiceWidget}

          {/* 6. Remotan Access Status */}
          <Card
            style={{
              borderTop: remotanUnlocked
                ? "3px solid #6366F1"
                : "3px solid #E2E8F0",
              gridColumn: remotanUnlocked ? undefined : undefined,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginBottom: "14px",
              }}
            >
              <div
                style={{
                  width: "36px",
                  height: "36px",
                  borderRadius: "10px",
                  background: remotanUnlocked ? "#EEF2FF" : "#F1F5F9",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "18px",
                }}
              >
                {remotanUnlocked ? "🔓" : "🔒"}
              </div>
              <div
                style={{
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "#64748B",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Remotan Workspace
              </div>
            </div>
            {remotanUnlocked ? (
              <>
                <p
                  style={{
                    fontSize: "13px",
                    fontWeight: 700,
                    color: "#4338CA",
                    margin: "0 0 4px 0",
                  }}
                >
                  Workspace Ready
                </p>
                <p
                  style={{
                    fontSize: "12px",
                    color: "#64748B",
                    margin: "0 0 16px 0",
                  }}
                >
                  Your Remotan workspace is provisioned and active for your
                  team.
                </p>
                <a
                  href="https://remotan.io"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: "block",
                    width: "100%",
                    padding: "10px",
                    borderRadius: "10px",
                    border: "none",
                    background: "linear-gradient(135deg, #6366F1, #4F46E5)",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer",
                    textDecoration: "none",
                    textAlign: "center",
                    boxSizing: "border-box",
                  }}
                >
                  Open Remotan ↗
                </a>
              </>
            ) : (
              <>
                <p
                  style={{
                    fontSize: "13px",
                    fontWeight: 700,
                    color: "#94A3B8",
                    margin: "0 0 4px 0",
                  }}
                >
                  Hire your first talent to unlock
                </p>
                <p
                  style={{
                    fontSize: "12px",
                    color: "#94A3B8",
                    margin: "0 0 16px 0",
                  }}
                >
                  Remotan workspace is unlocked after your first active hire.
                </p>
                <button
                  onClick={() => {
                    setShowIntakeModal(true);
                    setIntakeStep(1);
                  }}
                  style={{
                    width: "100%",
                    padding: "10px",
                    borderRadius: "10px",
                    border: "1px solid #E2E8F0",
                    background: "#F8FAFC",
                    color: "#475569",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer",
                  }}
                >
                  + New Request
                </button>
              </>
            )}
          </Card>
        </div>

        {/* ── Pipeline progress strip ─────────────────────────────────────────── */}
        {openRequests.length > 0 && (
          <Card>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "20px",
              }}
            >
              <h3
                style={{
                  fontSize: "16px",
                  fontWeight: 800,
                  color: "#0F172A",
                  margin: 0,
                }}
              >
                Sourcing Pipeline
              </h3>
              <button
                onClick={() => setActiveSection("requests")}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#2563EB",
                  fontSize: "12px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                View All Requests →
              </button>
            </div>
            <div
              style={{ display: "flex", flexDirection: "column", gap: "20px" }}
            >
              {openRequests.slice(0, 3).map((req) => {
                const reqMatches = matches.filter(
                  (m: any) => m.requestId === req.id,
                );
                const hasInterview = reqMatches.some(
                  (m: any) => m.status === "Interview Scheduled",
                );
                const hasMatch = reqMatches.length > 0;
                // Progress comes from the request's own status. It used to be
                // inferred from whether matches or interviews happened to
                // exist, which disagreed with the tracker on the detail page.
                const pct = clientStatusView(req.status).pct;
                const stages = CLIENT_JOURNEY_STEPS.map((label, index) => ({
                  label,
                  pct: clientJourneyStepPct(index),
                }));
                return (
                  <div key={req.id}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: "12px",
                      }}
                    >
                      <div>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: 700,
                            color: "#0F172A",
                          }}
                        >
                          {requestTitle(req)}
                        </div>
                        <div
                          style={{
                            fontSize: "11px",
                            color: "#94A3B8",
                            marginTop: "2px",
                          }}
                        >
                          {requestHeadcount(req)} hire
                          {requestHeadcount(req) !== 1 ? "s" : ""} ·{" "}
                          {req.duration || "Ongoing"}
                          {req.groupSize > 1 && ` · role ${req.groupPosition} of ${req.groupSize}`}
                        </div>
                      </div>
                      {(() => {
                        const sc = getStatusStyle(req.status || "New Request");
                        return (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                              fontSize: "10px",
                              fontWeight: 800,
                              padding: "3px 8px",
                              borderRadius: "8px",
                              background: sc.bg,
                              color: sc.text,
                            }}
                          >
                            <span
                              style={{
                                width: "5px",
                                height: "5px",
                                borderRadius: "50%",
                                background: sc.dot,
                              }}
                            />
                            {req.status || "New Request"}
                          </span>
                        );
                      })()}
                    </div>
                    <div
                      style={{
                        position: "relative",
                        height: "4px",
                        background: "#E2E8F0",
                        borderRadius: "4px",
                        marginBottom: "24px",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${pct}%`,
                          background:
                            "linear-gradient(90deg, #2563EB, #7C3AED)",
                          borderRadius: "4px",
                          transition: "width 0.6s ease",
                        }}
                      />
                      {stages.map((s, i) => (
                        <div
                          key={i}
                          style={{
                            position: "absolute",
                            left: `${s.pct}%`,
                            top: "-7px",
                            transform: "translateX(-50%)",
                          }}
                        >
                          <div
                            style={{
                              width: "18px",
                              height: "18px",
                              borderRadius: "50%",
                              background: pct >= s.pct ? "#2563EB" : "#E2E8F0",
                              border: "3px solid #FFFFFF",
                              boxShadow: "0 1px 4px rgba(0,0,0,0.12)",
                              transition: "background 0.4s",
                            }}
                          />
                          <div
                            style={{
                              position: "absolute",
                              top: "18px",
                              left: "50%",
                              transform: "translateX(-50%)",
                              fontSize: "9px",
                              fontWeight: 700,
                              color: pct >= s.pct ? "#2563EB" : "#94A3B8",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {s.label}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}

              {/* The strip shows three. A client who filed a five-role brief
                  has five open requests and was shown three with nothing to
                  say the other two existed. */}
              {openRequests.length > 3 && (
                <button
                  onClick={() => setActiveSection("requests")}
                  style={{
                    alignSelf: "flex-start",
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#4F46E5",
                  }}
                >
                  {openRequests.length - 3} more open{" "}
                  {openRequests.length - 3 === 1 ? "request" : "requests"} — see all →
                </button>
              )}
            </div>
          </Card>
        )}
      </div>
    );
  };

  const renderMessaging = () => {
    // Determine which conversations belong to this client
    const myConvos = conversations.filter(c => c.client_id === currentUser?.id);
    const activeConvo = myConvos.find(c => c.id === selectedThreadId);

    // If no active convo, default to the first one, or general
    const currentThreadId = activeConvo ? activeConvo.id : (myConvos[0]?.id || 'general');

    return (
      <div style={{ display: 'flex', height: '80vh', gap: '20px' }}>
        {/* Left Pane: Conversation List */}
        <div style={{ width: '30%', borderRight: '1px solid #E2E8F0', paddingRight: '20px', display: 'flex', flexDirection: 'column', gap: '12px', overflowY: 'auto' }}>
          <h2 style={{ fontSize: '18px', fontWeight: 600, color: '#0F172A', marginBottom: '16px' }}>Inbox</h2>
          {myConvos.map(c => {
            const isActive = c.id === currentThreadId;
            const unreadCount = messages.filter(m => m.conversation_id === c.id && m.sender_id !== currentUser?.id && !m.is_read).length;
            
            return (
              <div 
                key={c.id} 
                onClick={() => setSelectedThreadId(c.id)}
                style={{ 
                  padding: '12px', 
                  borderRadius: '8px', 
                  background: isActive ? '#EEF2FF' : '#F8FAFC', 
                  border: isActive ? '1px solid #6366F1' : '1px solid transparent',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#0F172A' }}>
                    {c.context_type === 'service_request' ? 'Service Request Chat' : 'General Support'}
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748B' }}>
                    {accountManagerName !== 'Unassigned'
                      ? `${accountManagerName} · Kongila`
                      : 'Your Kongila team'}
                  </div>
                </div>
                {unreadCount > 0 && (
                  <Badge text={`${unreadCount} new`} status="warning" />
                )}
              </div>
            );
          })}
          {myConvos.length === 0 && (
            <p style={{ fontSize: '14px', color: '#64748B' }}>No active conversations.</p>
          )}
        </div>

        {/* Right Pane: Active Thread */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {renderMessageThread(currentThreadId, 'general', null)}
        </div>
      </div>
    );
  };

  const renderMessageThread = (threadId: string | null, contextType: string, contextId: string | null) => {
    // If threadId is provided, find it. Otherwise, look for a scoped conversation based on contextType + contextId
    let convo = threadId 
      ? conversations.find(c => c.id === threadId)
      : conversations.find(c => c.client_id === currentUser?.id && c.context_type === contextType && c.context_id === contextId);

    // Filter messages for this conversation
    const activeMessages = convo ? messages.filter(m => m.conversation_id === convo.id).sort((a,b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) : [];

    // Mark as read immediately logic moved to top level of ClientDashboard to avoid Hook Rules violations

    const handleSendMessage = async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!msgInput.trim() && !msgAttachment) return;
      
      setUploadingAttachment(true);
      try {
        let finalConvoId = convo?.id;
        
        // If conversation doesn't exist yet, create it!
        if (!finalConvoId) {
          // Through the server. A browser insert had to know the schema and
          // guess at the participants; the route resolves operations itself,
          // so a message to support actually reaches somebody.
          const convoResponse = await apiFetch('/api/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'start',
              type: 'client_admin',
              contextType,
              contextId
            })
          });
          const convoPayload = await convoResponse.json().catch(() => ({}));
          if (!convoResponse.ok) throw new Error(convoPayload?.error || 'Could not start the conversation.');
          finalConvoId = convoPayload.data?.id;
          if (!finalConvoId) throw new Error('The conversation was created but returned no id.');
        }

        let attachment_url = null;
        if (msgAttachment) {
          // Through the server. The browser chose the object path itself
          // and uploaded with the anon key, then called getPublicUrl on a
          // private bucket, so every attachment link was dead on arrival.
          const uploaded = await uploadFile('message_attachment', msgAttachment);
          attachment_url = uploaded.url;
        }

        const msgResponse = await apiFetch('/api/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId: finalConvoId,
            content: msgInput,
            attachmentUrl: attachment_url,
            attachmentName: msgAttachment?.name || null
          })
        });
        const msgPayload = await msgResponse.json().catch(() => ({}));
        if (!msgResponse.ok) throw new Error(msgPayload?.error || 'Your message was not sent.');

        setMsgInput('');
        setMsgAttachment(null);
      } catch (err: any) {
        alert("Failed to send message: " + err.message);
      } finally {
        setUploadingAttachment(false);
      }
    };

    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%' }}>
        {/* Banner Context if Scoped */}
        {contextType === 'service_request' && (
          <div style={{ padding: '16px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', borderRadius: '8px 8px 0 0' }}>
            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#0F172A' }}>Re: Service Request - {contextId}</h3>
          </div>
        )}
        
        {/* Message Feed */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px', background: '#FFFFFF' }}>
          {activeMessages.length === 0 ? (
            <div style={{ margin: 'auto', color: '#94A3B8', fontSize: '14px' }}>No messages yet. Start the conversation!</div>
          ) : (
            activeMessages.map(msg => {
              const isMe = msg.sender_id === currentUser?.id;
              return (
                <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', alignSelf: isMe ? 'flex-end' : 'flex-start', maxWidth: '75%' }}>
                  <div style={{ background: isMe ? '#2563EB' : '#F1F5F9', color: isMe ? '#FFFFFF' : '#0F172A', padding: '12px 16px', borderRadius: '12px', borderBottomRightRadius: isMe ? 0 : '12px', borderBottomLeftRadius: isMe ? '12px' : 0, fontSize: '14px' }}>
                    {msg.content}
                    {msg.attachment_url && (
                      <div style={{ marginTop: '8px' }}>
                        <a href={msg.attachment_url} target="_blank" rel="noreferrer" style={{ color: isMe ? '#93C5FD' : '#2563EB', textDecoration: 'underline' }}>View Attachment</a>
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '4px', alignSelf: isMe ? 'flex-end' : 'flex-start' }}>
                    {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {isMe && msg.is_read && <span style={{ marginLeft: '6px', color: '#38BDF8' }}>✓ Read</span>}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Composer */}
        <div style={{ padding: '16px', borderTop: '1px solid #E2E8F0', background: '#F8FAFC', borderRadius: '0 0 8px 8px' }}>
          <form 
            onSubmit={e => handleSendMessage(e)}
            style={{ display: 'flex', gap: '12px', alignItems: 'flex-end' }}
          >
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <textarea 
                value={msgInput}
                onChange={e => setMsgInput(e.target.value)}
                placeholder="Type your message..."
                style={{ width: '100%', height: '80px', padding: '12px', borderRadius: '8px', border: '1px solid #E2E8F0', resize: 'none', fontSize: '14px' }}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
              />
              <input 
                type="file" 
                onChange={e => setMsgAttachment(e.target.files?.[0] || null)}
                style={{ fontSize: '12px' }}
              />
            </div>
            <NeonButton type="submit" loading={uploadingAttachment} style={{ padding: '12px 24px', height: '48px' }}>
              {uploadingAttachment ? 'Sending...' : 'Send'}
            </NeonButton>
          </form>
        </div>
      </div>
    );
  };

  const renderRequests = () => {
    // In-memory filtration over the client's requests
    const filteredRequests = clientRequests.filter((req) => {
      // search filter
      const matchesSearch =
        req.serviceType
          ?.toLowerCase()
          .includes(searchRequestsFilter.toLowerCase()) ||
        req.roleDescription
          ?.toLowerCase()
          .includes(searchRequestsFilter.toLowerCase()) ||
        requestTitle(req)
          .toLowerCase()
          .includes(searchRequestsFilter.toLowerCase());

      // status filter
      let matchesStatus = true;
      if (statusRequestsFilter !== "All") {
        matchesStatus =
          req.status?.toLowerCase() === statusRequestsFilter.toLowerCase();
      }

      // type filter
      let matchesType = true;
      if (typeRequestsFilter !== "All") {
        matchesType =
          req.serviceType?.toLowerCase() === typeRequestsFilter.toLowerCase();
      }

      return matchesSearch && matchesStatus && matchesType;
    });

    if (detailsViewRequestId) {
      return renderRequestDetail();
    }

    const totalIntakeCount = clientRequests.length;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "32px" }}>
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div>
            <h1
              style={{
                fontSize: "32px",
                fontWeight: 800,
                color: "#1A2340",
                marginBottom: "8px",
                letterSpacing: "-0.03em",
              }}
            >
              Service Requests
            </h1>
            <p style={{ fontSize: "15px", color: "#6B7A99", margin: 0 }}>
              Manage your talent acquisition and project outsourcing pipeline.
            </p>
          </div>
          <button
            onClick={() => {
              setShowIntakeModal(true);
              setIntakeStep(1);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              background: "#0047CC",
              border: "none",
              borderRadius: "12px",
              padding: "14px 24px",
              color: "white",
              fontWeight: 700,
              cursor: "pointer",
              transition: "background 0.2s",
              fontSize: "14px",
              boxShadow: "0 4px 12px rgba(0, 71, 204, 0.15)",
            }}
          >
            New Service Request
          </button>
        </div>

        {/* Dynamic Telemetry stats card */}
        <div style={{ marginBottom: "8px" }}>
          {/* Performance & Request Stats Widget */}
          <Card
            style={{
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              border: "1px solid #DDE2EC",
            }}
          >
            <div>
              <h3
                style={{
                  fontSize: "15px",
                  fontWeight: 800,
                  color: "#1A2340",
                  margin: "0 0 4px 0",
                }}
              >
                Request Statistics
              </h3>
              <p
                style={{
                  fontSize: "12px",
                  color: "#6B7A99",
                  margin: "0 0 24px 0",
                }}
              >
                Performance metrics for the current fiscal year
              </p>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "20px",
              }}
            >
              {/* Stat 1 */}
              <div style={{ flex: 1, minWidth: "150px" }}>
                <div
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#6B7A99",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Total Requests
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: "10px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "36px",
                      fontWeight: 800,
                      color: "#1A2340",
                    }}
                  >
                    {totalIntakeCount}
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#0047CC",
                      background: "#EEF3FF",
                      padding: "2px 8px",
                      borderRadius: "12px",
                    }}
                  >
                    {totalIntakeCount > 0 ? "+12% vs last year" : "New account"}
                  </span>
                </div>
              </div>

              {/* Stat 2 */}
              <div
                style={{
                  flex: 1,
                  borderLeft: "1px solid #DDE2EC",
                  paddingLeft: "32px",
                  minWidth: "150px",
                }}
              >
                <div
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#6B7A99",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Avg. Time To Hire
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: "10px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "36px",
                      fontWeight: 800,
                      color: "#1A2340",
                    }}
                  >
                    18.5{" "}
                    <span style={{ fontSize: "16px", fontWeight: 600 }}>
                      days
                    </span>
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#0047CC",
                      background: "#EEF3FF",
                      padding: "2px 8px",
                      borderRadius: "12px",
                    }}
                  >
                    ⚡ 3 days faster
                  </span>
                </div>
              </div>

              {/* SVG Trendline Graphic Modeled After Stitch Mockup */}
              <div style={{ paddingLeft: "32px" }}>
                <svg
                  viewBox="0 0 120 40"
                  style={{
                    width: "130px",
                    height: "45px",
                    overflow: "visible",
                  }}
                >
                  <path
                    d="M0,35 Q20,10 40,25 T80,15 T120,5"
                    fill="none"
                    stroke="#0047CC"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                  <circle
                    cx="120"
                    cy="5"
                    r="4.5"
                    fill="#0047CC"
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                </svg>
              </div>
            </div>
          </Card>
        </div>

        {/* High-Fidelity Filters Toolbar */}
        <Card style={{ padding: "16px 24px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "20px",
            }}
          >
            {/* Filter tags dropdown selection */}
            <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
              <span
                style={{
                  fontSize: "13px",
                  fontWeight: 800,
                  color: "#64748B",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Filters:
              </span>

              {/* Status Select */}
              <select
                value={statusRequestsFilter}
                onChange={(e) => setStatusRequestsFilter(e.target.value)}
                style={{
                  height: "36px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "8px",
                  padding: "0 12px",
                  fontSize: "13px",
                  color: "#0F172A",
                  fontWeight: 600,
                  outline: "none",
                  background: "#FFFFFF",
                  cursor: "pointer",
                }}
              >
                <option value="All">All Statuses</option>
                <option value="New Request">Qualification</option>
                <option value="Matching">Matching</option>
                <option value="Completed">Completed</option>
              </select>

              {/* Service Type Select */}
              <select
                value={typeRequestsFilter}
                onChange={(e) => setTypeRequestsFilter(e.target.value)}
                style={{
                  height: "36px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "8px",
                  padding: "0 12px",
                  fontSize: "13px",
                  color: "#0F172A",
                  fontWeight: 600,
                  outline: "none",
                  background: "#FFFFFF",
                  cursor: "pointer",
                }}
              >
                <option value="All">Service Type</option>
                <option value="hire">Hire Talent</option>
                <option value="outsource">Outsource</option>
              </select>

              {/* Clear link */}
              {(searchRequestsFilter ||
                statusRequestsFilter !== "All" ||
                typeRequestsFilter !== "All") && (
                <button
                  onClick={() => {
                    setSearchRequestsFilter("");
                    setStatusRequestsFilter("All");
                    setTypeRequestsFilter("All");
                  }}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#EF4444",
                    fontSize: "13px",
                    fontWeight: 700,
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  Clear All Filters
                </button>
              )}
            </div>

            {/* Input Search Box */}
            <div style={{ position: "relative", width: "280px" }}>
              <input
                type="text"
                placeholder="Search service requests..."
                value={searchRequestsFilter}
                onChange={(e) => setSearchRequestsFilter(e.target.value)}
                style={{
                  width: "100%",
                  height: "38px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "10px",
                  padding: "0 16px 0 36px",
                  fontSize: "13px",
                  boxSizing: "border-box",
                  outline: "none",
                }}
              />
              <span
                style={{
                  position: "absolute",
                  left: "12px",
                  top: "10px",
                  fontSize: "14px",
                  color: "#94A3B8",
                }}
              >
                🔍
              </span>
            </div>
          </div>
        </Card>

        {/* Requests Management Grid Table */}
        <Card style={{ padding: "0px", overflow: "hidden" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              textAlign: "left",
              fontSize: "14px",
            }}
          >
            <thead>
              <tr
                style={{
                  background: "#F8FAFC",
                  borderBottom: "1px solid #E2E8F0",
                }}
              >
                <th
                  style={{
                    padding: "18px 24px",
                    fontWeight: 700,
                    color: "#475569",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Service Request
                </th>
                <th
                  style={{
                    padding: "18px 24px",
                    fontWeight: 700,
                    color: "#475569",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Type
                </th>
                <th
                  style={{
                    padding: "18px 24px",
                    fontWeight: 700,
                    color: "#475569",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Date Created
                </th>
                <th
                  style={{
                    padding: "18px 24px",
                    fontWeight: 700,
                    color: "#475569",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Talent
                </th>
                <th
                  style={{
                    padding: "18px 24px",
                    fontWeight: 700,
                    color: "#475569",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Status
                </th>
                <th
                  style={{
                    padding: "18px 24px",
                    fontWeight: 700,
                    color: "#475569",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    textAlign: "right",
                  }}
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredRequests.length > 0 ? (
                filteredRequests.map((req) => {
                  const isHire = req.serviceType?.toLowerCase() === "hire";

                  // Derived from the canonical status. The previous version
                  // compared against labels the normaliser never emits, so
                  // every row read "Qualification" regardless of progress.
                  const rowView = clientStatusView(req.status);
                  const statusText = rowView.label;
                  const isMatching = rowView.label === "Matching";
                  const CLIENT_STATUS_DOT: Record<string, string> = {
                    Submitted: "#F59E0B",
                    Matching: "#06B6D4",
                    "Candidates Ready": "#F97316",
                    Interview: "#3B82F6",
                    Offer: "#8B5CF6",
                    Hired: "#10B981",
                    Closed: "#6B7280",
                  };
                  const statusDotColor = CLIENT_STATUS_DOT[rowView.label] || "#F59E0B";

                  return (
                    <tr
                      key={req.id}
                      style={{
                        borderBottom: "1px solid #F1F5F9",
                        transition: "background 0.2s",
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.background = "#F8FAFC")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.background = "transparent")
                      }
                    >
                      {/* Name & desc */}
                      <td style={{ padding: "18px 24px" }}>
                        <div
                          style={{
                            fontWeight: 800,
                            color: "#0F172A",
                            fontSize: "15px",
                          }}
                        >
                          {req.roleTitle ||
                            `${req.serviceType?.toUpperCase()} Developer`}
                        </div>
                        <div
                          style={{
                            fontSize: "12px",
                            color: "#64748B",
                            marginTop: "4px",
                          }}
                        >
                          {/* Was "Scalable application architecture" when the
                              field was empty — an invented description shown
                              to the client as their own words. */}
                          {req.roleDescription || "No description given"}
                        </div>
                      </td>

                      {/* Type Badge */}
                      <td style={{ padding: "18px 24px" }}>
                        <span
                          style={{
                            display: "inline-block",
                            fontSize: "10px",
                            fontWeight: 800,
                            padding: "4px 10px",
                            borderRadius: "12px",
                            background: isHire ? "#EFF6FF" : "#F1F5F9",
                            color: isHire ? "#2563EB" : "#475569",
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                          }}
                        >
                          {isHire ? "HIRE TALENT" : "OUTSOURCE"}
                        </span>
                      </td>

                      {/* Created date */}
                      <td
                        style={{
                          padding: "18px 24px",
                          color: "#64748B",
                          fontSize: "13px",
                        }}
                      >
                        {req.createdAt
                          ? new Date(req.createdAt).toLocaleDateString(
                              "en-US",
                              {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              },
                            )
                          : "Oct 12, 2023"}
                      </td>

                      {/* Overlapping Talent Avatar Piles */}
                      <td style={{ padding: "18px 24px" }}>
                        <div style={{ display: "flex", alignItems: "center" }}>
                          <img
                            src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=80"
                            alt=""
                            style={{
                              width: "26px",
                              height: "26px",
                              borderRadius: "50%",
                              border: "2px solid #FFFFFF",
                              objectFit: "cover",
                            }}
                          />
                          <img
                            src="https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&q=80&w=80"
                            alt=""
                            style={{
                              width: "26px",
                              height: "26px",
                              borderRadius: "50%",
                              border: "2px solid #FFFFFF",
                              marginLeft: "-10px",
                              objectFit: "cover",
                            }}
                          />
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight: 700,
                              color: "#64748B",
                              marginLeft: "8px",
                            }}
                          >
                            1 Expert
                          </span>
                        </div>
                      </td>

                      {/* Dotted status pill */}
                      <td style={{ padding: "18px 24px" }}>
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "8px",
                            fontSize: "13px",
                            fontWeight: 700,
                            color: "#1E293B",
                          }}
                        >
                          <span
                            style={{
                              width: "8px",
                              height: "8px",
                              borderRadius: "50%",
                              background: statusDotColor,
                            }}
                          />
                          {statusText}
                        </div>
                      </td>

                      {/* Actions dropdown */}
                      <td style={{ padding: "18px 24px", textAlign: "right" }}>
                        <button
                          onClick={() => {
                            setSelectedRequest(req);
                            setDetailsViewRequestId(req.id);
                          }}
                          style={{
                            background: "transparent",
                            border: "none",
                            color: "#2563EB",
                            fontSize: "14px",
                            cursor: "pointer",
                            padding: "4px",
                          }}
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      padding: "48px",
                      textAlign: "center",
                      color: "#64748B",
                    }}
                  >
                    No service requests found matching filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {/* Footer pagination bar */}
          <div
            style={{
              borderTop: "1px solid #F1F5F9",
              padding: "16px 24px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "13px",
              color: "#64748B",
            }}
          >
            <span>
              Showing {filteredRequests.length} of {totalIntakeCount} results
            </span>
            <div style={{ display: "flex", gap: "6px" }}>
              <button
                style={{
                  width: "28px",
                  height: "28px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "6px",
                  background: "#FFFFFF",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                ‹
              </button>
              <button
                style={{
                  width: "28px",
                  height: "28px",
                  border: "none",
                  borderRadius: "6px",
                  background: "#2563EB",
                  color: "#FFFFFF",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                1
              </button>
              <button
                style={{
                  width: "28px",
                  height: "28px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "6px",
                  background: "#FFFFFF",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                2
              </button>
              <button
                style={{
                  width: "28px",
                  height: "28px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "6px",
                  background: "#FFFFFF",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                ›
              </button>
            </div>
          </div>
        </Card>
      </div>
    );
  };

  const renderRequestDetail = () => {
    const request =
      clientRequests.find((req) => req.id === detailsViewRequestId) ||
      selectedRequest;
    if (!request) return null;

    const requestMatches = matches.filter(
      (m: any) => m.requestId === request.id,
    );
    const shortlistedCount = requestMatches.filter(
      (m: any) => matchingShortlistedState[m.talentId],
    ).length;
    const requestInterviews = interviews.filter(
      (interview) => String(interview.requestId) === String(request.id)
    );
    const interviewCount = requestInterviews.length;
    // Derived from the stored canonical status rather than compared against
    // labels. The old version keyed on "Matching", "Interview" and
    // "Completed", none of which the normaliser can ever produce, so the
    // tracker never moved past the first step whatever operations did.
    const journeyView = clientStatusView(request.status);
    const timeline = CLIENT_JOURNEY_STEPS.map((label, index) => ({
      label,
      active: journeyView.step >= index,
    }));

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "16px",
          }}
        >
          <div>
            <button
              onClick={() => setDetailsViewRequestId(null)}
              style={{
                background: "transparent",
                border: "none",
                color: "#2563EB",
                fontSize: "13px",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              ← Back to service requests
            </button>
            <h1
              style={{
                fontSize: "32px",
                fontWeight: 800,
                color: "#0F172A",
                margin: "16px 0 8px 0",
              }}
            >
              {request.roleTitle || request.serviceType}
            </h1>
            <p style={{ fontSize: "15px", color: "#64748B", margin: 0 }}>
              View full request details, shortlist activity, interview history
              and intake status.
            </p>
          </div>
          <div style={{ display: "grid", gap: "12px", minWidth: "220px" }}>
            <span
              style={{
                fontSize: "12px",
                fontWeight: 700,
                color: "#475569",
                textTransform: "uppercase",
              }}
            >
              Current Status
            </span>
            <span
              style={{ fontSize: "18px", fontWeight: 800, color: "#0F172A" }}
            >
              {request.status || "New Request"}
            </span>
            <span style={{ fontSize: "13px", color: "#64748B" }}>
              {request.createdAt
                ? new Date(request.createdAt).toLocaleDateString()
                : "Recently created"}
            </span>
          </div>
        </div>

        <Card
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 320px",
            gap: "24px",
          }}
        >
          <div style={{ display: "grid", gap: "24px" }}>
            <section>
              <h3
                style={{
                  fontSize: "15px",
                  fontWeight: 800,
                  color: "#0F172A",
                  marginBottom: "12px",
                }}
              >
                Intake Details
              </h3>
              <div style={{ display: "grid", gap: "12px" }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "12px",
                  }}
                >
                  <div
                    style={{
                      padding: "18px",
                      borderRadius: "12px",
                      background: "#F8FAFC",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#64748B",
                        textTransform: "uppercase",
                        marginBottom: "6px",
                      }}
                    >
                      Service Type
                    </div>
                    <div
                      style={{
                        fontSize: "14px",
                        fontWeight: 700,
                        color: "#0F172A",
                      }}
                    >
                      {request.serviceType}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: "18px",
                      borderRadius: "12px",
                      background: "#F8FAFC",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#64748B",
                        textTransform: "uppercase",
                        marginBottom: "6px",
                      }}
                    >
                      Budget
                    </div>
                    <div
                      style={{
                        fontSize: "14px",
                        fontWeight: 700,
                        color: "#0F172A",
                      }}
                    >
                      {request.budgetMinUsd && request.budgetMaxUsd 
                        ? `$${request.budgetMinUsd.toLocaleString()} - $${request.budgetMaxUsd.toLocaleString()} / mo` 
                        : `$${request.budget?.toLocaleString() || "0"} / mo`}
                    </div>
                  </div>
                </div>
                <div
                  style={{
                    padding: "18px",
                    borderRadius: "12px",
                    background: "#F8FAFC",
                  }}
                >
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#64748B",
                      textTransform: "uppercase",
                      marginBottom: "6px",
                    }}
                  >
                    Role Description
                  </div>
                  <div
                    style={{
                      fontSize: "14px",
                      color: "#1E293B",
                      lineHeight: 1.7,
                    }}
                  >
                    {request.roleDescription || "No role description provided."}
                  </div>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "12px",
                  }}
                >
                  <div
                    style={{
                      padding: "18px",
                      borderRadius: "12px",
                      background: "#F8FAFC",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#64748B",
                        textTransform: "uppercase",
                        marginBottom: "6px",
                      }}
                    >
                      Required Skills
                    </div>
                    <div
                      style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}
                    >
                      {(request.requiredSkills || []).map((skill: string) => (
                        <span
                          key={skill}
                          style={{
                            background: "#FFFFFF",
                            border: "1px solid #E2E8F0",
                            borderRadius: "8px",
                            padding: "6px 10px",
                            fontSize: "12px",
                            color: "#475569",
                          }}
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: "18px",
                      borderRadius: "12px",
                      background: "#F8FAFC",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#64748B",
                        textTransform: "uppercase",
                        marginBottom: "6px",
                      }}
                    >
                      Hiring Needs
                    </div>
                    <div
                      style={{
                        fontSize: "14px",
                        fontWeight: 700,
                        color: "#0F172A",
                      }}
                    >
                      {request.numberOfHires || 1} hire(s)
                    </div>
                    <div
                      style={{
                        fontSize: "12px",
                        color: "#64748B",
                        marginTop: "6px",
                      }}
                    >
                      {request.commitmentLevel || "Full Time"}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section>
              <h3
                style={{
                  fontSize: "15px",
                  fontWeight: 800,
                  color: "#0F172A",
                  marginBottom: "12px",
                }}
              >
                Candidate Pipeline
              </h3>
              <div style={{ display: "grid", gap: "12px" }}>
                <div
                  style={{
                    padding: "16px",
                    borderRadius: "12px",
                    background: "#F8FAFC",
                  }}
                >
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#64748B",
                      marginBottom: "6px",
                      textTransform: "uppercase",
                    }}
                  >
                    Shortlisted
                  </div>
                  <div
                    style={{
                      fontSize: "18px",
                      fontWeight: 800,
                      color: "#0F172A",
                    }}
                  >
                    {shortlistedCount}
                  </div>
                </div>
                <div
                  style={{
                    padding: "16px",
                    borderRadius: "12px",
                    background: "#F8FAFC",
                  }}
                >
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#64748B",
                      marginBottom: "6px",
                      textTransform: "uppercase",
                    }}
                  >
                    Interviews Requested
                  </div>
                  <div
                    style={{
                      fontSize: "18px",
                      fontWeight: 800,
                      color: "#0F172A",
                    }}
                  >
                    {interviewCount}
                  </div>
                </div>
              </div>
            </section>
          </div>

          <aside
            style={{ display: "flex", flexDirection: "column", gap: "20px" }}
          >
            <Card style={{ background: "#F8FAFC" }}>
              <h4
                style={{
                  fontSize: "14px",
                  fontWeight: 800,
                  color: "#0F172A",
                  marginBottom: "12px",
                }}
              >
                Status Timeline
              </h4>
              <div style={{ display: "grid", gap: "12px" }}>
                {timeline.map((stage) => (
                  <div
                    key={stage.label}
                    style={{
                      display: "flex",
                      gap: "12px",
                      alignItems: "center",
                    }}
                  >
                    <span
                      style={{
                        width: "12px",
                        height: "12px",
                        borderRadius: "50%",
                        background: stage.active ? "#2563EB" : "#CBD5E1",
                      }}
                    />
                    <span
                      style={{
                        color: stage.active ? "#0F172A" : "#64748B",
                        fontWeight: stage.active ? 700 : 500,
                        fontSize: "13px",
                      }}
                    >
                      {stage.label}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            <Card style={{ background: "#FFFFFF" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: "14px",
                }}
              >
                <span
                  style={{
                    fontSize: "14px",
                    fontWeight: 800,
                    color: "#0F172A",
                  }}
                >
                  Interview Activity
                </span>
                <span style={{ fontSize: "12px", color: "#64748B" }}>
                  {interviewCount} actions
                </span>
              </div>
              {interviewCount > 0 ? (
                <div style={{ display: "grid", gap: "10px" }}>
                  {requestInterviews.map(
                    (interview: any) => (
                      <div
                        key={interview.id}
                        style={{
                          padding: "12px",
                          borderRadius: "12px",
                          background: "#F8FAFC",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: 700,
                            color: "#0F172A",
                          }}
                        >
                          {interview.talentName || 'Candidate'}
                        </div>
                        <div
                          style={{
                            fontSize: "12px",
                            color: "#64748B",
                            marginTop: "4px",
                          }}
                        >
                          {String(interview.status || 'proposed').replace(/_/g, ' ')}
                        </div>
                      </div>
                    ),
                  )}
                </div>
              ) : (
                <div style={{ fontSize: "13px", color: "#64748B" }}>
                  No interviews have been requested for this request yet.
                </div>
              )}
            </Card>
          </aside>
        </Card>

        <Card style={{ display: "grid", gap: "24px" }}>
          <h3 style={{ fontSize: "15px", fontWeight: 800, color: "#0F172A" }}>
            Matched candidates for this request
          </h3>
          {requestMatches.length > 0 ? (
            requestMatches.map((match: any) => {
              const talent = talents.find(
                (t: any) => t.id === match.talentId,
              ) || {
                name: match.talentId,
                title: "Candidate",
                avatar: "",
                location: "Remote",
              };
              const isShortlisted = String(match.status).toLowerCase() === 'shortlisted'
                || !!matchingShortlistedState[match.talentId];
              const requestedInterviews = requestInterviews.filter((interview: any) =>
                String(interview.talentId) === String(match.talentId)
              );
              // An interview already running with this candidate on this
              // role. The button said "Interview Requested" and stayed
              // clickable, calling the same handler, so a client who had
              // asked and heard nothing could open the form and send a
              // second request for the same conversation.
              const liveInterview = requestedInterviews.find((interview: any) =>
                isOpenInterview(interview.status)
                || (isConfirmedInterview(interview.status)
                  && normalizeInterviewStage(interview.status) !== 'completed')
              );
              const interviewRequested = Boolean(liveInterview);
              const liveTrail = liveInterview ? interviewTrail(liveInterview.status, 'client') : null;
              // Where this candidate has actually reached, offers included.
              // Without it every card offered the same buttons whatever had
              // happened, so an interview could be requested against somebody
              // deciding whether to accept an offer.
              const progress = candidateProgress(
                match,
                requestedInterviews,
                forPairing((request as any).offers || [], request.id, match.talentId)
              );
              return (
                <Card
                  key={match.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "16px",
                    padding: "20px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "16px",
                    }}
                  >
                    <img
                      src={
                        talent.avatar ||
                        "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&q=80&w=80"
                      }
                      alt=""
                      style={{
                        width: "56px",
                        height: "56px",
                        borderRadius: "18px",
                        objectFit: "cover",
                      }}
                    />
                    <div>
                      <div
                        style={{
                          fontSize: "16px",
                          fontWeight: 800,
                          color: "#0F172A",
                        }}
                      >
                        {talent.name}
                      </div>
                      <div style={{ fontSize: "12px", color: "#64748B" }}>
                        {talent.title || "Matched talent profile"}
                      </div>
                    </div>
                    <div style={{ marginLeft: "auto", textAlign: "right" }}>
                      <div style={{ fontSize: "12px", color: "#64748B" }}>
                        Match score
                      </div>
                      <div
                        style={{
                          fontSize: "18px",
                          fontWeight: 800,
                          color: "#2563EB",
                        }}
                      >
                        {match.score}%
                      </div>
                    </div>
                  </div>
                  <div
                    style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}
                  >
                    <button
                      onClick={() =>
                        handleShortlistToggle(
                          match.talentId,
                          talent.name,
                          request.id,
                        )
                      }
                      style={{
                        padding: "10px 16px",
                        borderRadius: "10px",
                        border: isShortlisted
                          ? "1px solid #2563EB"
                          : "1px solid #E2E8F0",
                        background: isShortlisted ? "#EFF6FF" : "#FFFFFF",
                        color: isShortlisted ? "#2563EB" : "#475569",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {isShortlisted ? "✓ Shortlisted" : "Shortlist"}
                    </button>
                    <button
                      onClick={() => {
                        if (interviewRequested) {
                          setActiveSection('scheduling');
                          return;
                        }
                        handleRequestInterviewClick(match.id, match.talentId, talent.name, request);
                      }}
                      disabled={!progress.canRequestInterview}
                      title={progress.blockedReason || undefined}
                      style={{
                        padding: "10px 16px",
                        borderRadius: "10px",
                        border: `1px solid ${liveTrail?.waitingOn === 'Your move' ? "#FDE68A" : "#E2E8F0"}`,
                        background: liveTrail?.waitingOn === 'Your move'
                          ? "#FFFBEB"
                          : interviewRequested ? "#ECFDF5" : "#FFFFFF",
                        color: liveTrail?.waitingOn === 'Your move'
                          ? "#92400E"
                          : interviewRequested ? "#047857" : "#475569",
                        fontWeight: 700,
                        cursor: progress.canRequestInterview ? "pointer" : "not-allowed",
                        opacity: progress.canRequestInterview ? 1 : 0.5,
                      }}
                    >
                      {liveTrail
                        ? `Interview · ${liveTrail.label} →`
                        : "Request Interview"}
                    </button>
                    <span
                      title={progress.blockedReason || undefined}
                      style={{
                        alignSelf: "center",
                        padding: "6px 10px",
                        borderRadius: 999,
                        background: "#F1F5F9",
                        border: "1px solid #E2E8F0",
                        fontSize: "12px",
                        fontWeight: 700,
                        color: "#334155",
                      }}
                    >
                      {progress.label}
                      {progress.waitingOn ? ` · ${progress.waitingOn}` : ""}
                    </span>
                    <span
                      style={{
                        alignSelf: "center",
                        fontSize: "12px",
                        color: "#64748B",
                      }}
                    >
                      {talent.location}
                    </span>
                  </div>
                </Card>
              );
            })
          ) : (
            <div
              style={{
                padding: "22px",
                borderRadius: "14px",
                background: "#F8FAFC",
                color: "#64748B",
              }}
            >
              There is no matched candidate data for this request yet. Shortlist
              candidates from the Talent Matching page to populate your
              pipeline.
            </div>
          )}
        </Card>
      </div>
    );
  };

  const renderRadar = () => {
    // Dynamic matching sidebar requests
    const openRequests = clientRequests.map((r) => {
      const requestMatches = matches.filter(
        (m) =>
          m.requestId === r.id &&
          (m.status === "Shortlisted" ||
            m.status === "Interview Requested" ||
            m.status === "Interview Scheduled" ||
            m.status === "Interviewed"),
      );
      return {
        id: r.id,
        category: r.serviceType.toUpperCase(),
        // r.roleDescription.split(...) with no guard: one request saved
        // without a description threw here and took the whole section down.
        title: requestTitle(r),
        posted: r.createdAt
          ? `Posted ${new Date(r.createdAt).toLocaleDateString()}`
          : "Posted recently",
        badgeText:
          requestMatches.length > 0
            ? `${requestMatches.length} Shortlisted`
            : "Matching...",
        badgeType:
          requestMatches.length > 0
            ? ("filled" as const)
            : ("outline" as const),
      };
    });

    const activeRequest =
      clientRequests.find((r) => r.id === selectedMatchingRequestId) ||
      clientRequests[0];

    const requestMatches = activeRequest
      ? matches.filter(
          (m) =>
            m.requestId === activeRequest.id &&
            (m.status === "Shortlisted" ||
              m.status === "Interview Requested" ||
              m.status === "Interview Scheduled" ||
              m.status === "Interviewed"),
        )
      : [];

    const candidatesList = requestMatches
      .filter((m) => talents.some((t) => t.id === m.talentId))
      .map((match) => {
        const talent = talents.find((t) => t.id === match.talentId)!;
        return {
          matchId: match.id,
          talentId: talent.id,
          name: talent.name,
          avatar:
            talent.avatar ||
            "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&q=80&w=80",
          location: talent.timezone || "Remote",
          experience: `${talent.experienceYears || 5}+ Years Experience`,
          availability: "Immediate availability",
          techStack: talent.skills || [],
          score: `${match.score || 92}%`,
          status: match.status,
          requestedDate: match.requestedDate,
          requestedTime: match.requestedTime,
          requestedDuration: match.requestedDuration,
          requestedNotes: match.requestedNotes,
        };
      });

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "32px" }}>
        {/* Viewing Talent Profile Detail Modal */}
        {/* The candidate's profile, as a drawer.

            This was 490 lines of centred modal built inline here, showing a
            name, a grade, three scores and a skills list. Everything a client
            weighs a candidate on was missing — work history, rate, notice
            period, remote setup — and the vetting they had been through was
            the single word "Vetted" with nothing behind it.

            TalentProfileDrawer shows the whole assessment, stage by stage,
            with the decision, the score and the assessor's notes. It is a
            drawer rather than a modal so the shortlist stays on screen and
            the client can read one candidate after another without losing
            their place. */}
        {viewingTalentProfile && (
          <TalentProfileDrawer
            talent={viewingTalentProfile}
            request={selectedRequest}
            match={matches.find(
              (m: any) =>
                String(m.talentId) === String(viewingTalentProfile.id) &&
                String(m.requestId) === String(selectedRequest?.id),
            )}
            onClose={() => setViewingTalentProfile(null)}
            onRequestInterview={() => {
              const match = matches.find(
                (m: any) =>
                  String(m.talentId) === String(viewingTalentProfile.id) &&
                  String(m.requestId) === String(selectedRequest?.id),
              );
              setViewingTalentProfile(null);
              if (match) {
                handleRequestInterviewClick(
                  match.id,
                  viewingTalentProfile.id,
                  viewingTalentProfile.name,
                );
              }
            }}
          />
        )}


        {/* Request Interview Modal */}

        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div>
            <h1
              style={{
                fontSize: "32px",
                fontWeight: 800,
                color: "#0F172A",
                marginBottom: "8px",
                letterSpacing: "-0.03em",
              }}
            >
              Talent Matching
            </h1>
            <p style={{ fontSize: "15px", color: "#64748B", margin: 0 }}>
              Review vetted candidates shortlisted by our operators for your
              open roles.
            </p>
          </div>

          <div
            style={{
              fontSize: "11px",
              fontWeight: 800,
              background: "#EFF6FF",
              color: "#2563EB",
              padding: "6px 12px",
              borderRadius: "20px",
              letterSpacing: "0.05em",
            }}
          >
            👥 {matches.filter((m) => m.status === "Shortlisted").length}{" "}
            CANDIDATES SHORTLISTED
          </div>
        </div>

        {/* Workspace Split */}
        <div className="db-grid-split-300-left" style={{ alignItems: "start" }}>
          {/* Left Column: Open Requests Sidebar */}
          <div
            style={{ display: "flex", flexDirection: "column", gap: "20px" }}
          >
            <Card style={{ padding: "20px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "16px",
                }}
              >
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Your Requests
                </span>
                <span
                  style={{
                    fontSize: "10px",
                    fontWeight: 800,
                    color: "#2563EB",
                    background: "#EFF6FF",
                    padding: "2px 6px",
                    borderRadius: "4px",
                  }}
                >
                  {clientRequests.length} ACTIVE
                </span>
              </div>

              {/* Sidebar list items */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                {openRequests.map((r) => {
                  const isActive = r.id === (activeRequest?.id || "");
                  return (
                    <div
                      key={r.id}
                      onClick={() => setSelectedMatchingRequestId(r.id)}
                      style={{
                        padding: "14px 16px",
                        borderRadius: "10px",
                        cursor: "pointer",
                        background: isActive ? "#FFFFFF" : "transparent",
                        border: isActive
                          ? "1px solid #E2E8F0"
                          : "1px solid transparent",
                        borderLeft: isActive
                          ? "3px solid #2563EB"
                          : "1px solid transparent",
                        boxShadow: isActive
                          ? "0 4px 12px rgba(0,0,0,0.02)"
                          : "none",
                        transition: "all 0.2s",
                      }}
                      onMouseEnter={(e) => {
                        if (!isActive)
                          e.currentTarget.style.background = "#F8FAFC";
                      }}
                      onMouseLeave={(e) => {
                        if (!isActive)
                          e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <div
                        style={{
                          fontSize: "9px",
                          fontWeight: 800,
                          color: "#94A3B8",
                          textTransform: "uppercase",
                          letterSpacing: "0.05em",
                          marginBottom: "4px",
                        }}
                      >
                        {r.category}
                      </div>
                      <h4
                        style={{
                          fontSize: "13px",
                          fontWeight: 800,
                          color: isActive ? "#0F172A" : "#475569",
                          margin: "0 0 6px 0",
                        }}
                      >
                        {r.title}
                      </h4>

                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <span style={{ fontSize: "10px", color: "#94A3B8" }}>
                          {r.posted}
                        </span>
                        <span
                          style={{
                            fontSize: "9px",
                            fontWeight: 800,
                            background:
                              r.badgeType === "filled"
                                ? "#2563EB"
                                : "transparent",
                            color:
                              r.badgeType === "filled" ? "#FFFFFF" : "#64748B",
                            border:
                              r.badgeType === "outline"
                                ? "1px solid #E2E8F0"
                                : "none",
                            padding: "2px 6px",
                            borderRadius: "4px",
                          }}
                        >
                          {r.badgeText}
                        </span>
                      </div>
                    </div>
                  );
                })}
                {clientRequests.length === 0 && (
                  <p
                    style={{
                      fontSize: "12px",
                      color: "#94A3B8",
                      margin: 0,
                      textAlign: "center",
                      padding: "12px 0",
                    }}
                  >
                    No active service requests logged.
                  </p>
                )}
              </div>
            </Card>
          </div>

          {/* Right Column: Vetted Candidates Main Area */}
          <div
            style={{ display: "flex", flexDirection: "column", gap: "24px" }}
          >
            {/* Main Area Header */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h3
                style={{
                  fontSize: "18px",
                  fontWeight: 800,
                  color: "#0F172A",
                  margin: 0,
                }}
              >
                {activeRequest ? (
                  <>
                    Vetted Shortlisted Candidates{" "}
                    <span
                      style={{
                        fontWeight: 500,
                        color: "#64748B",
                        fontSize: "14px",
                      }}
                    >
                      for {activeRequest.serviceType}
                    </span>
                  </>
                ) : (
                  <>Candidates Match Sourcing Pipeline</>
                )}
              </h3>
            </div>

            {/* Candidates Matches Grid */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: "20px" }}
            >
              {candidatesList.length > 0 ? (
                candidatesList.map((cand) => {
                  // The same rule as the matched-candidate cards. This list
                  // read `cand.status`, a label with no idea an offer exists.
                  const progress = candidateProgress(
                    { status: cand.status, talentId: cand.talentId },
                    forPairing(interviews as any[], activeRequest?.id, cand.talentId),
                    forPairing((activeRequest as any)?.offers || [], activeRequest?.id, cand.talentId)
                  );
                  return (
                    <Card
                      key={cand.talentId}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "auto 1fr",
                        gap: "24px",
                        position: "relative",
                      }}
                    >
                      {/* Avatar Circle */}
                      <div
                        style={{
                          position: "relative",
                          width: "56px",
                          height: "56px",
                        }}
                      >
                        <div
                          style={{
                            width: "56px",
                            height: "56px",
                            borderRadius: "50%",
                            background: "#EFF6FF",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#2563EB",
                            fontWeight: 800,
                            fontSize: "18px",
                            border: "2px solid #E2E8F0",
                            overflow: "hidden",
                          }}
                        >
                          {cand.avatar ? (
                            <img
                              src={cand.avatar}
                              alt=""
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                              }}
                            />
                          ) : (
                            cand.name.charAt(0)
                          )}
                        </div>
                        <span
                          style={{
                            position: "absolute",
                            right: 0,
                            bottom: 0,
                            width: "16px",
                            height: "16px",
                            borderRadius: "50%",
                            background: "#10B981",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#FFFFFF",
                            fontSize: "10px",
                            border: "2px solid #FFFFFF",
                            fontWeight: 900,
                          }}
                        >
                          ✓
                        </span>
                      </div>

                      {/* Content Specs */}
                      <div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                            marginBottom: "8px",
                          }}
                        >
                          <div>
                            <h4
                              style={{
                                fontSize: "16px",
                                fontWeight: 800,
                                color: "#0F172A",
                                margin: "0 0 2px 0",
                              }}
                            >
                              {cand.name}
                            </h4>
                            <span
                              style={{ fontSize: "12px", color: "#94A3B8" }}
                            >
                              {cand.location}
                            </span>
                          </div>

                          {/* Compatibility score tag */}
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                            }}
                          >
                            <span
                              style={{
                                fontSize: "12px",
                                color: "#10B981",
                                fontWeight: 800,
                              }}
                            >
                              {cand.score} compatibility
                            </span>
                          </div>
                        </div>

                        {/* Telemetry specs grid */}
                        <div
                          className="db-grid-2"
                          style={{
                            gap: "12px",
                            background: "#F8FAFC",
                            padding: "12px 16px",
                            borderRadius: "10px",
                            marginBottom: "16px",
                          }}
                        >
                          <div>
                            <span
                              style={{
                                fontSize: "10px",
                                color: "#94A3B8",
                                display: "block",
                                textTransform: "uppercase",
                              }}
                            >
                              Experience Level
                            </span>
                            <span
                              style={{
                                fontSize: "12px",
                                fontWeight: 700,
                                color: "#334155",
                              }}
                            >
                              {cand.experience}
                            </span>
                          </div>
                          <div>
                            <span
                              style={{
                                fontSize: "10px",
                                color: "#94A3B8",
                                display: "block",
                                textTransform: "uppercase",
                              }}
                            >
                              Availability
                            </span>
                            <span
                              style={{
                                fontSize: "12px",
                                fontWeight: 700,
                                color: "#334155",
                              }}
                            >
                              {cand.availability}
                            </span>
                          </div>
                        </div>

                        {/* Tech stack */}
                        <div
                          style={{
                            display: "flex",
                            gap: "6px",
                            flexWrap: "wrap",
                            marginBottom: "20px",
                          }}
                        >
                          {cand.techStack.map((sk: string) => (
                            <span
                              key={sk}
                              style={{
                                fontSize: "10px",
                                fontWeight: 700,
                                background: "#F1F5F9",
                                color: "#475569",
                                padding: "3px 8px",
                                borderRadius: "4px",
                              }}
                            >
                              {sk}
                            </span>
                          ))}
                        </div>

                        {/* Actions footer */}
                        <div
                          style={{
                            display: "flex",
                            gap: "12px",
                            alignItems: "center",
                            borderTop: "1px solid #F1F5F9",
                            paddingTop: "16px",
                            flexWrap: "wrap",
                          }}
                        >
                          <button
                            onClick={() => {
                              handleRequestInterviewClick(cand.matchId, cand.talentId, cand.name);
                            }}
                            disabled={!progress.canRequestInterview}
                            title={progress.blockedReason || undefined}
                            style={{
                              opacity: progress.canRequestInterview ? 1 : 0.5,
                              background:
                                cand.status === "Shortlisted"
                                  ? "#2563EB"
                                  : cand.status === "Interview Requested"
                                    ? "#EFF6FF"
                                    : "#ECFDF5",
                              border: "none",
                              borderRadius: "8px",
                              padding: "8px 16px",
                              color:
                                cand.status === "Shortlisted"
                                  ? "#FFFFFF"
                                  : cand.status === "Interview Requested"
                                    ? "#2563EB"
                                    : "#10B981",
                              fontWeight: 700,
                              fontSize: "12px",
                              cursor:
                                cand.status === "Shortlisted"
                                  ? "pointer"
                                  : "default",
                            }}
                          >
                            {progress.canRequestInterview
                              ? "📅 Request Interview"
                              : progress.label}
                          </button>

                          {/* Where this candidate has reached, so the list
                              says it without anybody opening each one. */}
                          <span
                            title={progress.blockedReason || undefined}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 999,
                              background: "#F1F5F9",
                              border: "1px solid #E2E8F0",
                              fontSize: "12px",
                              fontWeight: 700,
                              color: "#334155",
                            }}
                          >
                            {progress.label}
                            {progress.waitingOn ? ` · ${progress.waitingOn}` : ""}
                          </span>

                          {interviews.some((interview) =>
                            String(interview.requestId) === String(activeRequest.id)
                            && String(interview.talentId) === String(cand.talentId)
                            && String(interview.status).toLowerCase() === "completed"
                          ) && (
                            <button
                              onClick={() => {
                                setHireTarget({ ...cand, request: activeRequest, requestId: activeRequest.id });
                                setHireForm({
                                  salary: activeRequest.budget
                                    ? String(activeRequest.budget)
                                    : "4500",
                                  startDate: new Date(Date.now() + 86400000 * 7)
                                    .toISOString()
                                    .split("T")[0],
                                  notes: "",
                                });
                                setShowHireModal(true);
                              }}
                              style={{
                                background: "#10B981",
                                border: "none",
                                borderRadius: "8px",
                                padding: "8px 16px",
                                color: "#FFFFFF",
                                fontWeight: 700,
                                fontSize: "12px",
                                cursor: "pointer",
                              }}
                            >
                              💼 Hire Candidate
                            </button>
                          )}

                          <button
                            onClick={() => {
                              const exactTalent = talents.find(
                                (t) => t.id === cand.talentId,
                              );
                              if (exactTalent) {
                                setViewingTalentProfile(exactTalent);
                              } else {
                                alert("Talent profile loading...");
                              }
                            }}
                            style={{
                              background: "transparent",
                              border: "none",
                              color: "#2563EB",
                              fontSize: "12px",
                              fontWeight: 700,
                              cursor: "pointer",
                              marginLeft: "auto",
                            }}
                          >
                            View Full Profile ➔
                          </button>
                        </div>
                      </div>
                    </Card>
                  );
                })
              ) : (
                <div
                  style={{
                    textAlign: "center",
                    padding: "56px 40px",
                    color: "#64748B",
                    background: "#FFFFFF",
                    border: "1px solid #E2E8F0",
                    borderRadius: "20px",
                  }}
                >
                  <div style={{ fontSize: "48px", marginBottom: "16px" }}>
                    👥
                  </div>
                  <h4
                    style={{
                      fontSize: "16px",
                      fontWeight: 800,
                      color: "#0F172A",
                      margin: "0 0 8px 0",
                    }}
                  >
                    Sourcing & Vetting Candidates
                  </h4>
                  <p
                    style={{
                      fontSize: "13px",
                      color: "#64748B",
                      margin: 0,
                      maxWidth: "400px",
                      marginLeft: "auto",
                      marginRight: "auto",
                      lineHeight: 1.5,
                    }}
                  >
                    Our operations team is actively searching the Kongila
                    network and vetting candidates against your role
                    specifications. Candidates will appear here as soon as they
                    are shortlisted.
                  </p>
                </div>
              )}
            </div>

            {/* proposed slot banners info if requested */}
            {candidatesList.some((c) => c.status === "Interview Requested") && (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "16px",
                  justifyContent: "space-between",
                  alignItems: "center",
                  background: "#FFFFFF",
                  border: "1px solid #E2E8F0",
                  borderRadius: "16px",
                  padding: "20px",
                  marginTop: "12px",
                  boxShadow: "0 4px 16px rgba(0,0,0,0.02)",
                  position: "relative",
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: "11px",
                      fontWeight: 800,
                      color: "#2563EB",
                      textTransform: "uppercase",
                      marginBottom: "6px",
                    }}
                  >
                    Interview Proposal Active
                  </div>
                  <div
                    style={{
                      fontSize: "13px",
                      color: "#1E293B",
                      fontWeight: 700,
                    }}
                  >
                    Our operations team is currently coordinating with
                    candidates for the proposed interview slots.
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  /**
   * Opens the settle-invoice modal.
   *
   * This was `alert("Payment gateway simulated for invoice ...")`, which
   * told a client their payment had been handled by something that does
   * not exist.
   */
  const handleSinglePayment = (invoiceId: string) => {
    const invoice = invoices.find((inv: any) => inv.id === invoiceId);
    if (!invoice) return;
    setSelectedInvoice(invoice);
    setShowPaymentModal(true);
  };

  const renderBilling = () => {
    // Dynamic database calculation from real invoices
    // Exclude drafts per REQ-KC-801
    const clientInvoices = invoices
      .filter(
        (inv) =>
          inv.clientId === currentUser?.id &&
          inv.status?.toLowerCase() !== "draft",
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );

    // Sum real database records strictly specific to this account
    const dbPaidSum = clientInvoices
      .filter((inv) => inv.status?.toLowerCase() === "paid")
      .reduce((sum, inv) => sum + Number(inv.totalUsd || 0), 0);
    const dbPendingSum = clientInvoices
      .filter(
        (inv) =>
          inv.status?.toLowerCase() !== "paid" &&
          inv.status?.toLowerCase() !== "void",
      )
      .reduce((sum, inv) => sum + Number(inv.totalUsd || 0), 0);

    const totalPaidYTD = dbPaidSum;
    const outstandingBalance = dbPendingSum;

    // Dynamically look up next pending billing date and details
    const pendingInvoices = clientInvoices.filter(
      (inv) =>
        inv.status?.toLowerCase() !== "paid" &&
        inv.status?.toLowerCase() !== "void",
    );
    const sortedPending = [...pendingInvoices].sort(
      (a, b) =>
        new Date(a.dueDate || "").getTime() -
        new Date(b.dueDate || "").getTime(),
    );
    const nextInvoice = sortedPending[0];
    const overdueInvoices = pendingInvoices.filter(
      (inv) =>
        inv.status?.toLowerCase() === "overdue" ||
        new Date(inv.dueDate) < new Date(),
    );

    const generateReceipt = (invoice: any) => {
      // Open a popup window with Kongila branded HTML
      const win = window.open("", "_blank");
      if (win) {
        win.document.write(`
          <html>
            <head>
              <title>Receipt - ${invoice.invoiceNumber}</title>
              <style>
                body { font-family: 'Inter', sans-serif; padding: 40px; color: #1E293B; }
                .receipt-box { border: 1px solid #E2E8F0; padding: 40px; border-radius: 12px; max-width: 600px; margin: 0 auto; box-shadow: 0 4px 20px rgba(0,0,0,0.05); }
                .header { display: flex; justify-content: space-between; border-bottom: 2px solid #F1F5F9; padding-bottom: 20px; margin-bottom: 20px; }
                .logo { font-size: 24px; font-weight: 800; color: #0047CC; }
                .title { font-size: 24px; font-weight: 800; color: #10B981; }
                .row { display: flex; justify-content: space-between; margin-bottom: 10px; }
                .total-row { font-size: 18px; font-weight: 800; margin-top: 20px; border-top: 2px solid #F1F5F9; padding-top: 20px; }
              </style>
            </head>
            <body>
              <div class="receipt-box">
                <div class="header">
                  <div class="logo">KONGILA</div>
                  <div class="title">PAID RECEIPT</div>
                </div>
                <div class="row"><strong>Invoice:</strong> <span>${invoice.invoiceNumber}</span></div>
                <div class="row"><strong>Date Paid:</strong> <span>${new Date().toLocaleDateString()}</span></div>
                <div class="row"><strong>Amount:</strong> <span>${formatCurrency(invoice.totalUsd)}</span></div>
                <div style="margin-top: 30px;">
                  <h4 style="border-bottom: 1px solid #E2E8F0; padding-bottom: 8px;">Line Items</h4>
                  ${invoice.lineItems
                    .map(
                      (li: any) => `
                    <div class="row"><span>${li.description}</span> <span>${formatCurrency(li.amountUsd)}</span></div>
                  `,
                    )
                    .join("")}
                </div>
                <div class="row total-row">
                  <span>Total Paid</span>
                  <span>${formatCurrency(invoice.totalUsd)}</span>
                </div>
                <div style="text-align: center; margin-top: 40px; color: #64748B; font-size: 12px;">
                  Thank you for your business. For support, contact billing@kongila.com.
                </div>
              </div>
              <script>window.print();</script>
            </body>
          </html>
        `);
      }
    };

    /**
     * Recording how a client intends to settle an invoice.
     *
     * This used to take no payment and then write status "paid" straight to
     * the invoices table from the browser, telling the client their card
     * payment "was successfully processed". No money moved. Kongila is
     * launching without a payment provider, so there is no card path to
     * take, and a fabricated confirmation is worse than none: it also
     * released the candidate's payout, which is gated on the invoice being
     * paid.
     *
     * An invoice is marked paid by finance, when the money has arrived.
     */
    const handlePayNow = async () => {
      if (!selectedInvoice) return;
      try {
        const res = await apiFetch('/api/finance/intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ invoiceId: selectedInvoice.id, method: paymentMethod })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          alert(body.error || 'We could not record that just now. Please try again.');
          return;
        }
        alert(body.message);
      } catch {
        alert('We could not record that just now. Please try again.');
      } finally {
        setShowPaymentModal(false);
        setSelectedInvoice(null);
      }
    };

    const handleDispute = async () => {
      if (!selectedInvoice || !disputeReason.trim()) return;

      // Recorded by the server, which also tells finance. The browser used
      // to write the dispute itself and then insert a notification
      // addressed to currentUser.id, the client who raised it, so nobody
      // at Kongila ever heard about it.
      try {
        const res = await apiFetch('/api/finance/intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'dispute',
            invoiceId: selectedInvoice.id,
            reason: disputeReason
          })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          alert(body.error || 'We could not record the dispute. Please try again.');
          return;
        }
        alert(body.message);
      } catch {
        alert('We could not record the dispute. Please try again.');
        return;
      }

      setShowDisputeModal(false);
      setSelectedInvoice(null);
      setDisputeReason("");
    };

    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "32px",
          position: "relative",
        }}
      >
        {/* Header Title */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div>
            <h1
              style={{
                fontSize: "32px",
                fontWeight: 800,
                color: "#0F172A",
                marginBottom: "8px",
                letterSpacing: "-0.03em",
              }}
            >
              Billing & Financials
            </h1>
            <p style={{ fontSize: "15px", color: "#64748B", margin: 0 }}>
              Monitor your workforce investment and manage enterprise
              transactions.
            </p>
          </div>

          <div style={{ display: "flex", gap: "12px" }}>
            <button
              style={{
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "10px",
                padding: "10px 18px",
                color: "#475569",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              Export Ledger
            </button>
          </div>
        </div>

        {/* Outstanding Balance Banner (REQ-KC-801, Billing Dashboard Spec) */}
        {outstandingBalance > 0 && (
          <div
            style={{
              background: "#FEF2F2",
              border: "1px solid #FCA5A5",
              padding: "24px",
              borderRadius: "12px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <h2
                style={{
                  fontSize: "18px",
                  fontWeight: 800,
                  color: "#991B1B",
                  margin: "0 0 4px 0",
                }}
              >
                Action Required: Outstanding Balance
              </h2>
              <p style={{ color: "#7F1D1D", margin: 0, fontSize: "14px" }}>
                You have {pendingInvoices.length} unpaid invoices totaling{" "}
                <strong>{formatCurrency(outstandingBalance)}</strong>.{" "}
                {overdueInvoices.length > 0
                  ? `(${overdueInvoices.length} overdue)`
                  : ""}
              </p>
            </div>
            {sortedPending[0] && (
              <button
                onClick={() => setSelectedInvoice(sortedPending[0])}
                style={{
                  background: "#DC2626",
                  color: "#FFF",
                  border: "none",
                  padding: "10px 20px",
                  borderRadius: "8px",
                  fontWeight: 700,
                  cursor: "pointer",
                  boxShadow: "0 4px 12px rgba(220, 38, 38, 0.2)",
                }}
              >
                Pay Oldest Overdue
              </button>
            )}
          </div>
        )}

        <div className="db-grid-3" style={{ gap: "20px" }}>
          {/* Stats Cards */}
          <Card style={{ padding: "24px" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
              }}
            >
              <span
                style={{
                  fontSize: "10px",
                  fontWeight: 800,
                  color: "#64748B",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Total Paid (YTD)
              </span>
            </div>
            <div
              style={{
                fontSize: "28px",
                fontWeight: 900,
                color: "#0F172A",
                marginBottom: "8px",
              }}
            >
              {formatCurrency(totalPaidYTD)}
            </div>
          </Card>

          <Card style={{ padding: "24px" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
              }}
            >
              <span
                style={{
                  fontSize: "10px",
                  fontWeight: 800,
                  color: "#64748B",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Outstanding Balance
              </span>
            </div>
            <div
              style={{
                fontSize: "28px",
                fontWeight: 900,
                color: outstandingBalance > 0 ? "#EF4444" : "#0F172A",
                marginBottom: "8px",
              }}
            >
              {formatCurrency(outstandingBalance)}
            </div>
          </Card>

          <Card style={{ padding: "24px" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
              }}
            >
              <span
                style={{
                  fontSize: "10px",
                  fontWeight: 800,
                  color: "#64748B",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Next Billing Date
              </span>
            </div>
            <div
              style={{
                fontSize: "28px",
                fontWeight: 900,
                color: "#0F172A",
                marginBottom: "8px",
              }}
            >
              {nextInvoice
                ? new Date(nextInvoice.dueDate).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })
                : "None"}
            </div>
          </Card>
        </div>

        {/* Invoices List */}
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "24px",
            }}
          >
            <h3
              style={{
                fontSize: "16px",
                fontWeight: 800,
                color: "#0F172A",
                margin: 0,
              }}
            >
              All Invoices
            </h3>
          </div>

          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              textAlign: "left",
              fontSize: "13px",
            }}
          >
            <thead>
              <tr
                style={{
                  background: "#F8FAFC",
                  borderBottom: "1px solid #E2E8F0",
                }}
              >
                <th
                  style={{
                    padding: "12px 24px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    fontSize: "10px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Invoice #
                </th>
                <th
                  style={{
                    padding: "12px 24px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    fontSize: "10px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Date Sent
                </th>
                <th
                  style={{
                    padding: "12px 24px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    fontSize: "10px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Due Date
                </th>
                <th
                  style={{
                    padding: "12px 24px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    fontSize: "10px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Amount
                </th>
                <th
                  style={{
                    padding: "12px 24px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    fontSize: "10px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Status
                </th>
                <th
                  style={{
                    padding: "12px 24px",
                    fontWeight: 800,
                    color: "#64748B",
                    textTransform: "uppercase",
                    fontSize: "10px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {clientInvoices.length > 0 ? (
                clientInvoices.map((inv) => {
                  const isPaid = inv.status === "paid";
                  const isOverdue =
                    inv.status === "overdue" ||
                    (new Date(inv.dueDate) < new Date() && !isPaid);
                  const isDisputed = inv.isDisputed;

                  return (
                    <tr
                      key={inv.id}
                      style={{
                        borderBottom: "1px solid #F1F5F9",
                        background: isOverdue
                          ? "rgba(254, 226, 226, 0.2)"
                          : "transparent",
                        transition: "background 0.15s",
                      }}
                    >
                      <td
                        style={{
                          padding: "16px 24px",
                          fontWeight: 700,
                          color: "#1E293B",
                        }}
                      >
                        {inv.invoiceNumber}
                      </td>
                      <td style={{ padding: "16px 24px", color: "#64748B" }}>
                        {new Date(inv.createdAt).toLocaleDateString()}
                      </td>
                      <td style={{ padding: "16px 24px", color: "#64748B" }}>
                        {inv.dueDate
                          ? new Date(inv.dueDate).toLocaleDateString()
                          : "-"}
                      </td>
                      <td
                        style={{
                          padding: "16px 24px",
                          fontWeight: 800,
                          color: "#1E293B",
                        }}
                      >
                        {formatCurrency(inv.totalUsd)}
                      </td>
                      <td style={{ padding: "16px 24px" }}>
                        <span
                          style={{
                            display: "inline-block",
                            fontSize: "10px",
                            fontWeight: 800,
                            padding: "4px 10px",
                            borderRadius: "6px",
                            background: isPaid
                              ? "#ECFDF5"
                              : isDisputed
                                ? "#FEF3C7"
                                : isOverdue
                                  ? "#FEF2F2"
                                  : "#EFF6FF",
                            color: isPaid
                              ? "#10B981"
                              : isDisputed
                                ? "#B45309"
                                : isOverdue
                                  ? "#EF4444"
                                  : "#2563EB",
                          }}
                        >
                          {isDisputed
                            ? "DISPUTED"
                            : inv.status?.toUpperCase() || "SENT"}
                        </span>
                      </td>
                      <td style={{ padding: "16px 24px" }}>
                        <button
                          onClick={() => setSelectedInvoice(inv)}
                          style={{
                            background: "#FFFFFF",
                            border: "1px solid #E2E8F0",
                            color: "#0F172A",
                            padding: "6px 14px",
                            borderRadius: "6px",
                            fontSize: "11px",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          View Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      padding: "32px",
                      textAlign: "center",
                      color: "#64748B",
                    }}
                  >
                    No invoices found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>

        {/* Invoice Detail Modal */}
        {selectedInvoice && !showPaymentModal && !showDisputeModal && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedInvoice(null);
            }}
          >
            <div
              className="modal-content"
              style={{ padding: "32px", maxWidth: "600px" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid #E2E8F0",
                  paddingBottom: "16px",
                  marginBottom: "24px",
                }}
              >
                <h2 style={{ margin: 0, fontSize: "20px", color: "#0F172A" }}>
                  Invoice {selectedInvoice.invoiceNumber}
                </h2>
                <span
                  style={{
                    fontSize: "12px",
                    fontWeight: 800,
                    padding: "4px 10px",
                    borderRadius: "6px",
                    background:
                      selectedInvoice.status === "paid" ? "#ECFDF5" : "#EFF6FF",
                    color:
                      selectedInvoice.status === "paid" ? "#10B981" : "#2563EB",
                  }}
                >
                  {selectedInvoice.isDisputed
                    ? "DISPUTED"
                    : selectedInvoice.status?.toUpperCase()}
                </span>
              </div>

              {/* REQ-KC-802: Itemized Line Item Display */}
              <div style={{ marginBottom: "32px" }}>
                <h4
                  style={{
                    color: "#64748B",
                    fontSize: "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    marginBottom: "12px",
                  }}
                >
                  Itemized Charges
                </h4>
                <div
                  style={{
                    background: "#F8FAFC",
                    borderRadius: "8px",
                    padding: "16px",
                  }}
                >
                  {selectedInvoice.lineItems?.map((li: any) => (
                    <div
                      key={li.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: "12px",
                        fontSize: "14px",
                        color: "#1E293B",
                      }}
                    >
                      <span>{li.description}</span>
                      <span style={{ fontWeight: 600 }}>
                        {formatCurrency(li.amountUsd)}
                      </span>
                    </div>
                  ))}
                  <div
                    style={{
                      borderTop: "1px solid #E2E8F0",
                      marginTop: "16px",
                      paddingTop: "16px",
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "16px",
                      fontWeight: 800,
                      color: "#0F172A",
                    }}
                  >
                    <span>Total Due</span>
                    <span>{formatCurrency(selectedInvoice.totalUsd)}</span>
                  </div>
                </div>
              </div>

              {selectedInvoice.isDisputed && (
                <div
                  style={{
                    background: "#FEF3C7",
                    padding: "16px",
                    borderRadius: "8px",
                    marginBottom: "24px",
                    fontSize: "13px",
                    color: "#92400E",
                  }}
                >
                  <strong>Dispute Under Review:</strong> "
                  {selectedInvoice.disputeReason}"<br />
                  Our Finance Admin is investigating this. Overdue escalations
                  are paused.
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  gap: "12px",
                  justifyContent: "flex-end",
                }}
              >
                {selectedInvoice.status !== "paid" &&
                  !selectedInvoice.isDisputed && (
                    <button
                      onClick={() => setShowDisputeModal(true)}
                      style={{
                        background: "transparent",
                        border: "1px solid #E2E8F0",
                        padding: "10px 16px",
                        borderRadius: "8px",
                        color: "#64748B",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Dispute Invoice
                    </button>
                  )}
                <button
                  onClick={() => generateReceipt(selectedInvoice)}
                  style={{
                    background: "#FFFFFF",
                    border: "1px solid #E2E8F0",
                    padding: "10px 16px",
                    borderRadius: "8px",
                    color: "#0F172A",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Download PDF
                </button>
                {selectedInvoice.status !== "paid" && (
                  <button
                    onClick={() => setShowPaymentModal(true)}
                    style={{
                      background: "#2563EB",
                      border: "none",
                      padding: "10px 24px",
                      borderRadius: "8px",
                      color: "#FFFFFF",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Pay Now
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Payment Modal */}
        {showPaymentModal && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowPaymentModal(false);
            }}
          >
            <div
              className="modal-content"
              style={{ padding: "32px", maxWidth: "400px" }}
            >
              <h2
                style={{
                  margin: "0 0 24px 0",
                  fontSize: "20px",
                  color: "#0F172A",
                }}
              >
                Select Payment Method
              </h2>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                  marginBottom: "32px",
                }}
              >
                <div
                  onClick={() => setPaymentMethod("card")}
                  style={{
                    padding: "16px",
                    border: `2px solid ${paymentMethod === "card" ? "#2563EB" : "#E2E8F0"}`,
                    borderRadius: "8px",
                    cursor: "pointer",
                    background: paymentMethod === "card" ? "#EFF6FF" : "#FFF",
                  }}
                >
                  <div style={{ fontWeight: 700, color: "#1E293B" }}>
                    💳 Pay via Card (Stripe)
                  </div>
                  <div style={{ fontSize: "12px", color: "#64748B" }}>
                    {(() => {
                      const profile = clientProfiles.find((cp: any) => cp.userId === currentUser?.id);
                      const defaultCard = profile?.settings?.paymentMethods?.find((pm: any) => pm.isDefault);
                      if (defaultCard) {
                        return `Instant clearance. ${defaultCard.brand || 'Card'} •••• ${defaultCard.last4} on file.`;
                      }
                      return "Instant clearance. Click Confirm to securely add a card via Stripe.";
                    })()}
                  </div>
                </div>
                <div
                  onClick={() => setPaymentMethod("bank")}
                  style={{
                    padding: "16px",
                    border: `2px solid ${paymentMethod === "bank" ? "#2563EB" : "#E2E8F0"}`,
                    borderRadius: "8px",
                    cursor: "pointer",
                    background: paymentMethod === "bank" ? "#EFF6FF" : "#FFF",
                  }}
                >
                  <div style={{ fontWeight: 700, color: "#1E293B" }}>
                    🏦 Bank Transfer
                  </div>
                  <div style={{ fontSize: "12px", color: "#64748B" }}>
                    Manual clearance via Wire/ACH.
                  </div>
                </div>
              </div>

              {paymentMethod === "bank" && (
                <div
                  style={{
                    background: "#F8FAFC",
                    padding: "16px",
                    borderRadius: "8px",
                    fontSize: "13px",
                    color: "#475569",
                    marginBottom: "24px",
                  }}
                >
                  <strong>Wire Instructions:</strong>
                  <br />
                  Bank: Chase Business
                  <br />
                  Account: 123456789
                  <br />
                  Routing: 987654321
                  <br />
                  Reference: {selectedInvoice?.invoiceNumber}
                  <br />
                  <em>Transfers take 1-2 business days to reconcile.</em>
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  gap: "12px",
                  justifyContent: "flex-end",
                }}
              >
                <button
                  onClick={() => setShowPaymentModal(false)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#64748B",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handlePayNow}
                  style={{
                    background: "#10B981",
                    border: "none",
                    padding: "10px 24px",
                    borderRadius: "8px",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Confirm Payment
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Dispute Modal */}
        {showDisputeModal && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowDisputeModal(false);
            }}
          >
            <div
              className="modal-content"
              style={{ padding: "32px", maxWidth: "400px" }}
            >
              <h2
                style={{
                  margin: "0 0 16px 0",
                  fontSize: "20px",
                  color: "#0F172A",
                }}
              >
                Dispute Invoice
              </h2>
              <p
                style={{
                  fontSize: "13px",
                  color: "#64748B",
                  marginBottom: "24px",
                }}
              >
                Please explain the discrepancy. This will pause automated
                overdue escalations until reviewed.
              </p>

              <textarea
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="E.g., Missing discount applied to flex plan..."
                style={{
                  width: "100%",
                  height: "100px",
                  padding: "12px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "8px",
                  marginBottom: "24px",
                  resize: "none",
                }}
              />

              <div
                style={{
                  display: "flex",
                  gap: "12px",
                  justifyContent: "flex-end",
                }}
              >
                <button
                  onClick={() => setShowDisputeModal(false)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#64748B",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleDispute}
                  style={{
                    background: "#DC2626",
                    border: "none",
                    padding: "10px 24px",
                    borderRadius: "8px",
                    color: "#FFFFFF",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Submit Dispute
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };
  // NEW MESSAGING HERE
  const renderReviews = () => null;

  const renderSettings = () => (
    <Card style={{ padding: "32px" }}>
      <h3
        style={{
          fontSize: "18px",
          fontWeight: 700,
          color: "#0F172A",
          margin: "0 0 6px 0",
        }}
      >
        Organization Information
      </h3>
      <p style={{ fontSize: "13px", color: "#64748B", marginBottom: "24px" }}>
        Update company credentials and operations details.
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          alert("Profile credentials updated!");
        }}
        style={{ display: "flex", flexDirection: "column", gap: "20px" }}
      >
        <div className="db-grid-2" style={{ gap: "20px" }}>
          <div>
            <label
              style={{
                fontSize: "11px",
                fontWeight: 700,
                color: "#64748B",
                textTransform: "uppercase",
                display: "block",
                marginBottom: "8px",
              }}
            >
              Company Name
            </label>
            <input
              type="text"
              defaultValue={currentUser?.companyName || "Thorne Enterprises"}
              style={{
                width: "100%",
                height: "40px",
                border: "1px solid #E2E8F0",
                borderRadius: "8px",
                padding: "0 12px",
                fontSize: "14px",
                boxSizing: "border-box",
              }}
            />
          </div>
          <div>
            <label
              style={{
                fontSize: "11px",
                fontWeight: 700,
                color: "#64748B",
                textTransform: "uppercase",
                display: "block",
                marginBottom: "8px",
              }}
            >
              Primary Contact Name
            </label>
            <input
              type="text"
              defaultValue={currentUser?.name || "Alex Mercer"}
              style={{
                width: "100%",
                height: "40px",
                border: "1px solid #E2E8F0",
                borderRadius: "8px",
                padding: "0 12px",
                fontSize: "14px",
                boxSizing: "border-box",
              }}
            />
          </div>
        </div>

        <div>
          <label
            style={{
              fontSize: "11px",
              fontWeight: 700,
              color: "#64748B",
              textTransform: "uppercase",
              display: "block",
              marginBottom: "8px",
            }}
          >
            Billing Email Address
          </label>
          <input
            type="email"
            // Was a seeded address, shown as the company's billing email
            // until the account resolved.
            defaultValue={currentUser?.email || ""}
            style={{
              width: "100%",
              height: "40px",
              border: "1px solid #E2E8F0",
              borderRadius: "8px",
              padding: "0 12px",
              fontSize: "14px",
              boxSizing: "border-box",
            }}
          />
        </div>

        <div
          style={{
            borderTop: "1px solid #F1F5F9",
            marginTop: "12px",
            paddingTop: "20px",
            display: "flex",
            justifyContent: "flex-end",
            gap: "12px",
          }}
        >
          <button
            type="submit"
            style={{
              background: "#2563EB",
              border: "none",
              borderRadius: "8px",
              padding: "10px 24px",
              fontSize: "13px",
              fontWeight: 700,
              color: "#FFFFFF",
              cursor: "pointer",
            }}
          >
            Save Changes
          </button>
        </div>
      </form>
    </Card>
  );

  const renderSection = () => {
    const profile = clientProfiles?.find((cp: any) => String(cp.userId || cp.user_id) === String(currentUser?.id));

    /**
     * Making an offer takes the whole screen.
     *
     * It used to be a drawer: a four hundred pixel column holding the
     * commercial agreement behind an engagement that may run for years,
     * with one rate field standing in for four different commercial
     * models. The workspace replaces the section rather than floating
     * over it, so the nav stays put and the client knows where they are.
     */
    if (showHireModal && hireTarget) {
      return (
        <CreateOfferWorkspace
          currentUser={currentUser}
          talent={hireTarget}
          request={hireTarget.request || selectedRequest}
          matchId={hireTarget.matchId}
          onClose={() => { setShowHireModal(false); setHireTarget(null); }}
          onSubmitted={(offer: any) => {
            // Reflected on the request straight away, so the decision
            // prompt clears and the button stops offering to start
            // another one.
            const offerRequest = hireTarget.request || selectedRequest;
            if (offerRequest && onRequestUpdated) {
              onRequestUpdated({
                ...offerRequest,
                offers: [...((offerRequest as any).offers || []), offer]
              });
            }
            setShowHireModal(false);
            setHireTarget(null);
            setActiveSection('offers');
          }}
        />
      );
    }

    // A section reached by typing its name into the address bar, or by a
    // link in an email sent before someone's access changed. The nav does
    // not offer it; this is what happens when it is asked for anyway.
    if (!mayOpen(activeSection)) {
      return (
        <div style={{ padding: "48px 32px", maxWidth: 560, margin: "0 auto", textAlign: "center" }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#0F172A", marginBottom: 10 }}>
            This part of the account is not open to you
          </div>
          <div style={{ fontSize: 14, color: "#64748B", lineHeight: 1.7, marginBottom: 20 }}>
            You are {CLIENT_ROLE_LABELS[(clientAccess?.role || "viewer") as ClientRole]} on this
            company account. {CLIENT_ROLE_DESCRIPTIONS[(clientAccess?.role || "viewer") as ClientRole]}
            {" "}Your access is set by the company&rsquo;s primary contact, not by Kongila.
          </div>
          <button
            type="button"
            onClick={() => setActiveSection("dashboard")}
            style={{
              padding: "10px 20px", borderRadius: 8, border: "1px solid #CBD5E1",
              background: "#FFF", cursor: "pointer", fontWeight: 600, fontSize: 14
            }}
          >
            Back to overview
          </button>
        </div>
      );
    }

    switch (activeSection) {
      case 'dashboard':      return renderDashboard();
      case 'company':        return <MyCompanyPanel currentUser={currentUser} organizations={organizations} clientProfiles={clientProfiles} users={users} />;
      case 'requests':       return <MyRequestsPanel 
                                      currentUser={currentUser}
                                      requests={requests}
                                      matches={matches}
                                      conversations={conversations}
                                      interviews={interviews}
                                      contracts={contracts}
                                      talents={talents}
                                      messages={messages}
                                      requestActivityLogs={requestActivityLogs}
                                      onRequestUpdated={onRequestUpdated}
                                      setConversations={setConversations}
                                      setMessages={setMessages}
                                      onSignContract={onSignContract}
                                      onExtendOffer={(talent, request, match) => {
                                        setHireTarget({ ...talent, request, requestId: request.id, matchId: match.id });
                                        setHireForm({
                                          salary: String(request.budgetMaxUsd || request.budget || 4500),
                                          startDate: new Date(Date.now() + 86400000 * 7).toISOString().split("T")[0],
                                          notes: ""
                                        });
                                        setShowHireModal(true);
                                      }}
                                      onScheduleCandidateInterview={(talent, request, match) =>
                                        setScheduleModalData({ talent, request, matchId: match.id })
                                      }
                                      onRejectCandidate={handleRejectCandidate}
                                      matchingShortlistedState={matchingShortlistedState}
                                      handleShortlistToggle={handleShortlistToggle}
                                      detailsViewRequestId={detailsViewRequestId}
                                      setDetailsViewRequestId={setDetailsViewRequestId}
                                      onCreateRequest={() => { setClientIntakeStep(1); setClientIntakeActive(true); }}
                                    />;
      case 'radar':          return <MatchedTalentPanel 
                                      currentUser={currentUser}
                                      requests={requests}
                                      matches={matches}
                                      interviews={interviews}
                                      talents={talents}
                                      setMatches={setMatches}
                                      onRequestUpdated={onRequestUpdated}
                                      onScheduleMeeting={(talent, req, match) => setScheduleModalData({ talent, request: req, matchId: match?.id })}
                                      onViewInterview={() => setActiveSection('scheduling')}
                                      onExtendOffer={(talent, request, match) => {
                                        setHireTarget({ ...talent, request, requestId: request.id, matchId: match.id });
                                        setHireForm({
                                          salary: String(request.budgetMaxUsd || request.budget || 4500),
                                          startDate: new Date(Date.now() + 86400000 * 7).toISOString().split("T")[0],
                                          notes: ""
                                        });
                                        setShowHireModal(true);
                                      }}
                                    />;
      case 'scheduling':     return <ClientInterviewsPanel 
                                      currentUser={currentUser}
                                      preferredTimezone={myClientProfile?.settings?.preferences?.timezone}
                                      interviews={interviews}
                                      talents={talents}
                                      setInterviews={setInterviews}
                                      onReschedule={(iv) => {
                                        const talent = talents.find(t => t.id === iv.talentId);
                                        const req = requests.find(r => r.id === iv.requestId);
                                        if (talent && req) {
                                          setScheduleModalData({ talent, request: req });
                                        } else {
                                          alert("Missing talent or request data for rescheduling.");
                                        }
                                      }}
                                    />;
      case 'offers':
        /**
         * Where every offer has got to.
         *
         * Opening a draft, or one Kongila has sent back, drops into the
         * creation workspace with that offer loaded.
         */
        if (editingOffer) {
          return (
            <CreateOfferWorkspace
              talent={editingOffer.talent}
              request={requests.find((r: any) => String(r.id) === String(editingOffer.request_id)) || null}
              matchId={String(editingOffer.match_id || '')}
              existingOffer={editingOffer}
              onClose={() => setEditingOffer(null)}
              onSubmitted={() => setEditingOffer(null)}
            />
          );
        }
        return (
          <ClientOffersPanel
            onCreateOffer={() => setActiveSection('radar')}
            onOpenDraft={(offer: any) => setEditingOffer(offer)}
          />
        );
      case 'team':
        /**
         * The workforce. Contracts are next door.
         *
         * These were one screen called "My Team": agreements waiting to be
         * signed stacked above a list of people already working. Two jobs,
         * one nav item, and the job that needed doing was underneath the one
         * that did not.
         */
        return (
          <MyTeamWorkspace
            currentUser={currentUser}
            onAddRequest={() => setActiveSection('requests')}
            onOpenContracts={() => setActiveSection('contracts')}
          />
        );
      case 'contracts': {
        /**
         * The agreements, on their own screen.
         *
         * Nothing but contracts here now: what needs signing, what is with
         * Kongila for approval, what is in force, and what has ended. The
         * people working under them are on My Team.
         */
        const selectedAgreement = (contracts || []).find((contract: any) => String(contract.id) === selectedContractId);

        if (selectedAgreement) return <ContractDetailsWorkspace
          contract={selectedAgreement}
          audience="client"
          invoices={invoices}
          onBack={() => setSelectedContractId(null)}
          onReturned={onRetryContracts}
        />;

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <header>
              <h1 style={{ margin: 0, color: '#14213D', fontSize: 28, fontWeight: 850 }}>Contracts &amp; Agreements</h1>
              <p style={{ margin: '7px 0 0', color: '#64748B', fontSize: 14, lineHeight: 1.6 }}>Manage your workforce agreements, review documents, and track the progress of your engagements.</p>
            </header>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12 }}>
              {[
                ['Awaiting your action', actionRequiredContracts.length],
                ['Awaiting approval', pendingApprovalContracts.length],
                ['Active engagements', activeClientContracts.length],
                ['Completed contracts', pastClientContracts.length]
              ].map(([label, count]) => <div key={String(label)} style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 12, padding: '15px 17px' }}><div style={{ color: '#64748B', fontSize: 12 }}>{label}</div><strong style={{ display: 'block', marginTop: 5, color: '#14213D', fontSize: 23 }}>{count}</strong></div>)}
            </div>
            {contractsError && <div role="alert" style={{ border: '1px solid #F3D49A', background: '#FFFAEB', color: '#765612', borderRadius: 10, padding: 14 }}>{contractsError}<button type="button" onClick={onRetryContracts} style={{ marginLeft: 12, border: '1px solid #C49A38', borderRadius: 7, padding: '6px 10px', background: '#fff', color: '#765612', fontWeight: 700, cursor: 'pointer' }}>Retry</button></div>}
            <nav aria-label="Contract categories" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid #E2E8F0', paddingBottom: 10 }}>
              {([['action', 'Action Required'], ['approval', 'Pending Approval'], ['active', 'Active Contracts'], ['past', 'Past Contracts']] as const).map(([key, label]) => <button type="button" key={key} aria-pressed={contractsTab === key} onClick={() => setContractsTab(key)} style={{ border: contractsTab === key ? '1px solid #1455C0' : '1px solid #E2E8F0', borderRadius: 9, padding: '9px 13px', background: contractsTab === key ? '#EFF6FF' : '#fff', color: contractsTab === key ? '#1455C0' : '#475569', fontWeight: 700, cursor: 'pointer' }}>{label}</button>)}
            </nav>
            {(() => {
              const visible = contractsTab === 'action' ? actionRequiredContracts : contractsTab === 'approval' ? pendingApprovalContracts : contractsTab === 'active' ? activeClientContracts : pastClientContracts;
              const empty = contractsTab === 'action' ? 'No contracts need your action right now.' : contractsTab === 'approval' ? 'No contract documents are awaiting Kongila approval.' : contractsTab === 'active' ? 'No active engagements yet.' : 'No past contracts yet.';
              return visible.length ? <section aria-label="Your agreements" style={{ display: 'grid', gap: 10 }}>
              {visible.map((contract: any) => <div key={contract.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '14px 16px', borderBottom: '1px solid #E2E8F0', background: '#fff' }}>
                <div><strong style={{ color: '#14213D' }}>{contract.role_title || contract.roleTitle || 'Engagement contract'}</strong><div style={{ marginTop: 4, color: '#64748B', fontSize: 13 }}>{contract.talentName || contract.talent_name || 'Talent'} · {contract.serviceType || contract.service_type || 'Service'} · {String(contract.status || 'pending').replace(/_/g, ' ')}</div></div>
                <button type="button" onClick={() => setSelectedContractId(String(contract.id))} style={{ border: '1px solid #CBD7E5', borderRadius: 8, background: '#fff', color: '#1455C0', padding: '9px 13px', fontWeight: 750, cursor: 'pointer' }}>{contractsTab === 'action' ? 'Review Contract' : contractsTab === 'approval' ? 'View Submitted Document' : 'View Contract'}</button>
              </div>)}
            </section> : <div style={{ border: '1px dashed #D7DEE8', borderRadius: 12, padding: 20, color: '#64748B' }}>{empty}</div>;
            })()}
          </div>
        );
      }
      case 'billing':        return renderBilling();
      case 'messaging':      return renderMessaging();
      case 'profile':
        return (
          <ClientSettingsPanel 
            currentUser={currentUser} 
            clientProfile={profile} 
            organization={myOrganization}
            contracts={contracts} 
            onSaveSettings={async (settings) => {
              const response = await apiFetch('/api/company', { method: 'PATCH', body: JSON.stringify({ settings }) });
              if (!response.ok) throw new Error('Your preferences could not be saved.');
              if (profile) setClientProfiles?.(clientProfiles.map((item: any) => String(item.id) === String(profile.id) ? { ...item, settings } : item));
            }} 
            onSaveProfile={async (changes) => {
              const response = await apiFetch('/api/company', { method: 'PATCH', body: JSON.stringify(changes) });
              if (!response.ok) throw new Error('Your account details could not be saved. Check your access and try again.');
              const body = await response.json().catch(() => ({}));
              if (body.profile && profile) setClientProfiles?.(clientProfiles.map((item: any) => String(item.id) === String(profile.id) ? { ...item, ...body.profile } : item));
              if (body.organization && myOrganization) setOrganizations?.(organizations.map((item: any) => String(item.id) === String(myOrganization.id) ? { ...item, ...body.organization } : item));
            }}
            onOpenBilling={() => setActiveSection('billing')}
          />
        );
      case 'notifications':
        return (
          <ClientNotificationsPanel 
            notifications={notifications.filter((n: any) => n.userId === currentUser?.id)}
            onMarkAllAsRead={async () => {
              const myNotifs = notifications.filter((n: any) => n.userId === currentUser?.id);
              const unreadIds = myNotifs.filter((n: any) => !n.read).map((n: any) => n.id);
              if (unreadIds.length > 0) {
                // Through the server, which scopes the update to the
                // caller so nobody can clear another person's notifications
                // by sending their ids.
                await apiFetch('/api/notifications', {
                  method: 'POST',
                  body: JSON.stringify({ notificationIds: unreadIds })
                });
                if (setNotifications) {
                  setNotifications(notifications.map((n: any) => unreadIds.includes(n.id) ? { ...n, read: true } : n));
                }
              }
            }}
            onNavigate={(category, sourceRecordId) => {
              const catMap: Record<string, any> = {
                Requests: 'requests', Matches: 'radar', Interviews: 'scheduling', Contracts: 'contracts', Billing: 'billing', Messages: 'messaging'
              };
              const targetSection = catMap[category] || 'dashboard';
              setActiveSection(targetSection);
              
              if (sourceRecordId) {
                if (targetSection === 'billing') {
                  setSelectedInvoice(invoices.find((i: any) => i.id === sourceRecordId) || null);
                } else if (targetSection === 'requests') {
                  const req = requests.find((r: any) => r.id === sourceRecordId);
                  if (req) setSelectedRequest(req);
                } else if (targetSection === 'messaging') {
                  // Messaging section handles its own selection but we can set the top level state if it existed.
                }
              }
            }}
          />
        );
      case 'support':
        return (
          <ClientSupportPanel 
            currentUser={currentUser}
            clientProfile={profile!}
            contracts={contracts}
            supportTickets={supportTickets}
            talents={talents}
            setSupportTickets={setSupportTickets || (() => {})}
          />
        );
      case 'remotan':
      default:
        return (
          <div style={{ padding: '48px', textAlign: 'center' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🚧</div>
            <h2 style={{ fontSize: '22px', fontWeight: 700, color: '#0F172A', marginBottom: '8px' }}>Coming Soon</h2>
            <p>The <strong>{NAV_ITEMS.find((n) => n.id === activeSection)?.label}</strong> module is currently under active development.</p>
          </div>
        );
    }
  };

  return (
    <div
      className="dashboard-shell"
      style={{
        display: "flex",
        minHeight: "100vh",
        background: "#F8FAFC",
        fontFamily: "var(--font-display, Inter, sans-serif)",
      }}
    >
      {/* ── Mobile Top Nav ── */}
      <div
        className="mobile-nav-bar"
        style={{
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 16px",
          height: "60px",
          background: "#FFFFFF",
          borderBottom: "1px solid #DDE2EC",
        }}
      >
        <button
          className="mobile-hamburger"
          onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            background: "none",
            border: "none",
            cursor: "pointer",
          }}
        >
          <span
            style={{
              width: "20px",
              height: "2px",
              background: "#1A2340",
              display: "block",
            }}
          ></span>
          <span
            style={{
              width: "20px",
              height: "2px",
              background: "#1A2340",
              display: "block",
            }}
          ></span>
          <span
            style={{
              width: "20px",
              height: "2px",
              background: "#1A2340",
              display: "block",
            }}
          ></span>
        </button>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            fontWeight: 800,
            color: "#0047CC",
            fontSize: "18px",
            margin: "0 auto 0 12px",
          }}
        >
          <div
            style={{
              width: "24px",
              height: "24px",
              background: "#0047CC",
              color: "white",
              borderRadius: "6px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "14px",
            }}
          >
            K
          </div>
          <span style={{ color: "#0047CC" }}>Kongila</span>
        </div>
      </div>

      {/* ── Mobile Sidebar Drawer ── */}
      {mobileSidebarOpen && (
        <>
          <div
            onClick={() => setMobileSidebarOpen(false)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0, 0, 0, 0.4)",
              zIndex: 299,
              backdropFilter: "blur(4px)",
            }}
          />
          <aside
            className="mobile-sidebar-drawer open"
            style={{
              position: "fixed",
              top: 0,
              bottom: 0,
              left: 0,
              width: "280px",
              background: "#FFFFFF",
              borderRight: "1px solid #DDE2EC",
              display: "flex",
              flexDirection: "column",
              padding: "12px 16px",
              zIndex: 300,
              overflowY: "auto",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                justifyContent: "space-between",
                marginBottom: "10px",
                paddingBottom: "8px",
                borderBottom: "1px solid #F5F7FA",
              }}
            >
              <div
                style={{ display: "flex", flexDirection: "column", gap: "1px" }}
              >
                <img src="/images/kongilalogo-cropped.png" alt="Kongila" style={{ width: '132px', height: 'auto', objectFit: 'contain', display: 'block' }} />
                <div
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    color: "#6B7A99",
                    letterSpacing: "0.05em",
                    textTransform: "uppercase"
                  }}
                >
                  Client Portal
                </div>
              </div>
              <button
                onClick={() => setMobileSidebarOpen(false)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#6B7A99",
                  fontSize: "20px",
                  cursor: "pointer",
                }}
              >
                ✕
              </button>
            </div>

            <nav
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                flex: 1,
              }}
            >
              {visibleNavItems.map((item) => {
                const isActive = activeSection === item.id;
                const badgeCount =
                  item.id === "messaging"
                    ? unreadMessagesCount
                    : unreadByModule[item.id] || 0;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveSection(item.id);
                      if (
                        item.id === "radar" &&
                        !selectedRequest &&
                        requests.length > 0
                      ) {
                        setSelectedRequest(requests[0]);
                      }
                      setMobileSidebarOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      padding: "12px",
                      borderRadius: "8px",
                      border: "none",
                      background: isActive ? "#EEF3FF" : "transparent",
                      color: isActive ? "#0047CC" : "#6B7A99",
                      fontWeight: isActive ? 700 : 500,
                      fontSize: "14px",
                      cursor: "pointer",
                      textAlign: "left",
                      width: "100%",
                    }}
                  >
                    <SidebarIcon
                      id={item.id}
                      color={isActive ? "#0047CC" : "#6B7A99"}
                      size={16}
                    />
                    {item.label}
                    {badgeCount > 0 && (
                      <span
                        style={{
                          marginLeft: "auto",
                          background: "#EF4444",
                          color: "#fff",
                          fontSize: "10px",
                          fontWeight: 800,
                          padding: "2px 6px",
                          borderRadius: "10px",
                        }}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                marginTop: "auto",
                borderTop: "1px solid #F5F7FA",
                paddingTop: "16px",
              }}
            >
              <button
                onClick={() => {
                  onSignOut();
                  setMobileSidebarOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  background: "transparent",
                  border: "none",
                  color: "#EF4444",
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor: "pointer",
                  textAlign: "left",
                  padding: "8px",
                  width: "100%",
                }}
              >
                <SidebarIcon id="logout" color="#EF4444" size={16} />
                Sign Out
              </button>
            </div>
          </aside>
        </>
      )}

      {/* ── Desktop Sidebar ── */}
      <aside
        className="desktop-sidebar"
        style={{
          width: "240px",
          flexShrink: 0,
          background: "#FFFFFF",
          borderRight: "1px solid #DDE2EC",
          display: "flex",
          flexDirection: "column",
          padding: "12px 12px",
          position: "sticky",
          top: 0,
          height: "100vh",
          overflowY: "auto",
        }}
      >
        {/* User Logo & Branding Header */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "1px",
            padding: "0 6px 7px",
            borderBottom: "1px solid #F5F7FA",
            marginBottom: "5px",
          }}
        >
          <img src="/images/kongilalogo-cropped.png" alt="Kongila" style={{ width: '140px', height: 'auto', objectFit: 'contain', display: 'block' }} />
          <div
            style={{
              fontSize: "11px",
              fontWeight: 600,
              color: "#6B7A99",
              letterSpacing: "0.05em",
              textTransform: "uppercase"
            }}
          >
            Client Portal
          </div>
        </div>

        {/* Navigation Sidebar List */}
        <nav
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "2px",
            flex: 1,
          }}
        >
          {visibleNavItems.map((item) => {
            const isActive = activeSection === item.id;
            const badgeCount =
              item.id === "messaging"
                ? unreadMessagesCount
                : unreadByModule[item.id] || 0;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveSection(item.id);
                  if (
                    item.id === "radar" &&
                    !selectedRequest &&
                    clientRequests.length > 0
                  ) {
                    setSelectedRequest(clientRequests[0]);
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "10px 12px",
                  borderRadius: "8px",
                  border: "none",
                  background: isActive ? "#EEF3FF" : "transparent",
                  color: isActive ? "#0047CC" : "#6B7A99",
                  fontWeight: isActive ? 700 : 500,
                  fontSize: "13px",
                  cursor: "pointer",
                  textAlign: "left",
                  transition: "all 0.15s",
                  width: "100%",
                }}
              >
                <SidebarIcon
                  id={item.id}
                  color={isActive ? "#0047CC" : "#6B7A99"}
                  size={15}
                />
                {item.label}
                {badgeCount > 0 && (
                  <span
                    style={{
                      marginLeft: "auto",
                      background: "#EF4444",
                      color: "#fff",
                      fontSize: "10px",
                      fontWeight: 800,
                      padding: "2px 6px",
                      borderRadius: "10px",
                    }}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sign Out */}
        <button
          onClick={onSignOut}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            padding: "6px 8px",
            borderRadius: "8px",
            border: "none",
            background: "transparent",
            color: "#EF4444",
            fontWeight: 600,
            fontSize: "13px",
            cursor: "pointer",
            textAlign: "left",
            marginTop: "auto",
            width: "100%",
          }}
        >
          <SidebarIcon id="logout" color="#EF4444" size={15} />
          Sign Out
        </button>
      </aside>

      {/* ── Main Content Wrapper ── */}
      <div
        className="dashboard-content-area"
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          height: "100vh",
          overflow: "hidden",
        }}
      >
        {/* ── Top Header Bar ── */}
        <header
          className="desktop-header"
          style={{
            height: "70px",
            background: "#FFFFFF",
            borderBottom: "1px solid #DDE2EC",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 40px",
            flexShrink: 0,
            position: "relative",
            zIndex: 10,
          }}
        >
          {/* Breadcrumbs */}
          <div
            style={{
              fontSize: "13px",
              color: "#6B7A99",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              fontWeight: 500,
            }}
          >
            <span>Client Workspace</span>
            <span style={{ color: "#BAC2D1" }}>›</span>
            <span style={{ color: "#1A2340", fontWeight: 700 }}>
              {NAV_ITEMS.find((n) => n.id === activeSection)?.label}
            </span>
          </div>

          {/* Right Header Controls */}
          <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
            {/* Quick stats / telemetry summary if applicable */}
            <div
              style={{
                display: "flex",
                gap: "16px",
                fontSize: "12px",
                color: "#6B7A99",
                borderRight: "1px solid #DDE2EC",
                paddingRight: "24px",
              }}
            >
              <div>
                <span style={{ fontWeight: 700, color: "#1A2340" }}>
                  {
                    contracts.filter(
                      (c) =>
                        c.clientId === currentUser?.id &&
                        c.status?.toLowerCase() === "signed",
                    ).length
                  }
                </span>{" "}
                Active Hires
              </div>
              <div>
                <span style={{ fontWeight: 700, color: "#1A2340" }}>
                  {
                    matches.filter((m) => {
                      const req = requests.find((r) => r.id === m.requestId);
                      return (
                        req?.clientId === currentUser?.id &&
                        m.status?.toLowerCase() === "interview scheduled"
                      );
                    }).length
                  }
                </span>{" "}
                Interviews
              </div>
            </div>

            {/* Notification and Messages quick badges */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "14px",
                position: "relative",
              }}
            >
              <button
                type="button"
                onClick={() => setActiveSection("messaging")}
                aria-label={
                  unreadMessagesCount > 0
                    ? `Messages, ${unreadMessagesCount} unread`
                    : "Messages"
                }
                style={{
                  position: "relative",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  color: activeSection === "messaging" ? "#0047CC" : "#6B7A99",
                  background: "none",
                  border: "none",
                  padding: 0,
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                {unreadMessagesCount > 0 && (
                  <span
                    style={{
                      position: "absolute",
                      top: "-4px",
                      right: "-4px",
                      background: "#EF4444",
                      color: "#FFF",
                      fontSize: "8px",
                      fontWeight: 800,
                      padding: "1px 3px",
                      borderRadius: "4px",
                      minWidth: "10px",
                      textAlign: "center",
                      border: "2px solid #FFFFFF",
                    }}
                  >
                    {unreadMessagesCount}
                  </span>
                )}
              </button>

              {/* The bell. It was a div with a pointer cursor and no click
                  handler, so it looked like a button, counted unread
                  notifications, and did nothing when anyone pressed it —
                  including by keyboard, which could not reach it at all. */}
              <button
                type="button"
                onClick={() => setActiveSection("notifications")}
                aria-label={
                  unreadNotifsCount > 0
                    ? `Notifications, ${unreadNotifsCount} unread`
                    : "Notifications"
                }
                style={{
                  position: "relative",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  color: activeSection === "notifications" ? "#0047CC" : "#6B7A99",
                  background: "none",
                  border: "none",
                  padding: 0,
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
                {unreadNotifsCount > 0 && (
                  <span
                    style={{
                      position: "absolute",
                      top: "-4px",
                      right: "-4px",
                      background: "#EF4444",
                      color: "#FFF",
                      fontSize: "8px",
                      fontWeight: 800,
                      padding: "1px 3px",
                      borderRadius: "4px",
                      minWidth: "10px",
                      textAlign: "center",
                      border: "2px solid #FFFFFF",
                    }}
                  >
                    {unreadNotifsCount}
                  </span>
                )}
              </button>
            </div>

            {/* Profile badge */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                borderLeft: "1px solid #DDE2EC",
                paddingLeft: "20px",
              }}
            >
              {/* A stock photograph of a stranger used to sit here, served
                  from Unsplash, for every client on the platform. Nothing in
                  the schema holds a company logo, so there was never an
                  image to show and the placeholder was standing in for one
                  that did not exist.

                  Initials instead. The img is kept behind a check so that if
                  a logo field is added later it simply appears; until then
                  nobody is shown somebody else's face. */}
              <CompanyMark
                logoUrl={companyLogoUrl}
                name={companyName || currentUser?.name}
              />
              <div>
                <span
                  style={{
                    fontSize: "14px",
                    fontWeight: 700,
                    color: "#1A2340",
                    display: "block",
                  }}
                >
                  {currentUser?.name || "Your account"}
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    color: "#6B7A99",
                    display: "block",
                    marginTop: "1px",
                  }}
                >
                  {/* "Horizon Fintech" was the fallback. A client seeing
                      another company's name on their own account is worse
                      than seeing nothing. */}
                  {companyName || "\u00A0"}
                </span>
              </div>
            </div>
          </div>
        </header>

        {/* ── Main Dashboard Panel Scroll view ── */}
        <main
          className="dashboard-main-content"
          style={{ flex: 1, overflowY: "auto", background: "#F8FAFC" }}
        >
          {renderSection()}
        </main>
      </div>

      {/* The client's signing modal. It was passed in as a prop and never
          rendered, so the client half of a countersigned contract did not
          exist. */}
      {showSignModal && signingContractId && (
        <ClientSignModal
          contractId={signingContractId}
          onClose={() => setShowSignModal(false)}
          onSigned={(result) => {
            setShowSignModal(false);
            onSignContract(result);
          }}
        />
      )}

      {/* ── Video Meeting Scheduler Modal Overlay ── */}
      {showCalendar && selectedTalent && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,0.3)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "24px",
          }}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "24px",
              padding: "32px",
              width: "100%",
              maxWidth: "480px",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            }}
          >
            <h2
              style={{
                fontSize: "22px",
                fontWeight: 800,
                color: "#0F172A",
                marginBottom: "8px",
                marginTop: 0,
              }}
            >
              Book Video Interview
            </h2>
            <p
              style={{
                color: "#64748B",
                fontSize: "14px",
                marginBottom: "24px",
                lineHeight: 1.5,
              }}
            >
              Scheduling operational interview call with{" "}
              <strong>{selectedTalent.name}</strong>. Timezone alignments
              resolved automatically.
            </p>

            <div style={{ marginBottom: "16px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "#475569",
                  textTransform: "uppercase",
                  marginBottom: "6px",
                }}
              >
                Choose Date
              </label>
              <input
                type="date"
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
                style={{
                  width: "100%",
                  height: "44px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "10px",
                  padding: "0 12px",
                  fontSize: "14px",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div style={{ marginBottom: "24px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "#475569",
                  textTransform: "uppercase",
                  marginBottom: "6px",
                }}
              >
                Target Time ({selectedTalent.timezone || "GMT+1"})
              </label>
              <input
                type="time"
                value={meetingTime}
                onChange={(e) => setMeetingTime(e.target.value)}
                style={{
                  width: "100%",
                  height: "44px",
                  border: "1px solid #E2E8F0",
                  borderRadius: "10px",
                  padding: "0 12px",
                  fontSize: "14px",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "12px",
              }}
            >
              <button
                onClick={() => setShowCalendar(false)}
                style={{
                  background: "transparent",
                  border: "1px solid #E2E8F0",
                  borderRadius: "10px",
                  padding: "12px 20px",
                  fontSize: "14px",
                  fontWeight: 700,
                  color: "#475569",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={onScheduleMeeting}
                style={{
                  background: "#2563EB",
                  border: "none",
                  borderRadius: "10px",
                  padding: "12px 24px",
                  fontSize: "14px",
                  fontWeight: 700,
                  color: "#FFFFFF",
                  cursor: "pointer",
                }}
              >
                Schedule & Link Zoom
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── Within-Dashboard Smart Intake Wizard Modal Overlay ── */}
      {showBulkImportModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,0.3)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "24px",
          }}
        >
          <div
            style={{
              position: "relative",
              background: "#FFFFFF",
              borderRadius: "24px",
              padding: "28px",
              width: "100%",
              maxWidth: "920px",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
              maxHeight: "95vh",
              overflowY: "auto",
            }}
          >
            <button
              onClick={() => setShowBulkImportModal(false)}
              aria-label="Close"
              style={{
                position: "absolute",
                top: "20px",
                right: "20px",
                background: "var(--bg-secondary)",
                border: "none",
                borderRadius: "50%",
                width: "32px",
                height: "32px",
                cursor: "pointer",
                color: "var(--text-secondary)",
                zIndex: 10,
              }}
            >
              ✕
            </button>
            <BulkRoleImport
              currentUser={currentUser}
              clientName={currentUser?.name}
              onComplete={async (created) => {
                if (onAddRequest) {
                  for (const request of created) await onAddRequest(request);
                }
                setShowBulkImportModal(false);
                setActiveSection("requests");
              }}
              onCancel={() => setShowBulkImportModal(false)}
            />
          </div>
        </div>
      )}

      {showIntakeModal && (
        <div
          className="client-intake-modal-backdrop"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,0.3)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "24px",
          }}
        >
          <div
            className="client-intake-modal-panel"
            style={{
              position: "relative",
              background: "#FFFFFF",
              borderRadius: "18px",
              padding: "0",
              width: "100%",
              maxWidth: "1040px",
              boxShadow: "0 28px 90px rgba(15, 23, 42, .24)",
              maxHeight: "92dvh",
              overflow: "hidden",
              display: "flex",
            }}
          >
            {/* Close X Button */}
            <button
              className="client-intake-modal-close"
              type="button"
              aria-label="Close service request"
              onClick={() => setShowIntakeModal(false)}
              style={{
                position: "absolute",
                top: "24px",
                right: "24px",
                background: "var(--bg-secondary)",
                border: "none",
                borderRadius: "50%",
                width: "32px",
                height: "32px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                color: "var(--text-secondary)",
                zIndex: 10,
              }}
            >
              ✕
            </button>
            <SmartIntakeForm
              currentUser={currentUser}
              presentation="modal"
              onBulkImport={() => {
                setShowIntakeModal(false);
                setShowBulkImportModal(true);
              }}
              onComplete={async (created) => {
                // A list: a brief with three roles files three requests.
                const filed = Array.isArray(created) ? created : [created];
                if (onAddRequest) {
                  for (const request of filed) await onAddRequest(request);
                }
                setShowIntakeModal(false);
              }}
              onCancel={() => setShowIntakeModal(false)}
            />
          </div>
        </div>
      )}

      {/* View All Invoices Modal */}
      {showAllInvoicesModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,0.6)",
            backdropFilter: "blur(10px)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "24px",
              padding: "36px",
              width: "100%",
              maxWidth: "900px",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 24px 80px rgba(0,0,0,0.15)",
              boxSizing: "border-box",
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "32px",
              }}
            >
              <div>
                <h2
                  style={{
                    fontSize: "24px",
                    fontWeight: 900,
                    color: "#0F172A",
                    margin: "0 0 6px 0",
                    letterSpacing: "-0.02em",
                  }}
                >
                  Invoice Ledger
                </h2>
                <p style={{ fontSize: "13px", color: "#64748B", margin: 0 }}>
                  Review, audit, and process payments across all invoice tiers.
                </p>
              </div>
              <button
                onClick={() => setShowAllInvoicesModal(false)}
                style={{
                  background: "#F1F5F9",
                  border: "none",
                  borderRadius: "10px",
                  width: "40px",
                  height: "40px",
                  cursor: "pointer",
                  fontSize: "18px",
                  color: "#475569",
                  fontWeight: 800,
                }}
              >
                ×
              </button>
            </div>

            {/* Categorize Invoices */}
            {(() => {
              const clientInvoices = invoices.filter(
                (inv) => inv.clientId === currentUser?.id,
              );

              // Fallback mockup invoices if empty
              const activeInvoicesList =
                clientInvoices.length > 0
                  ? clientInvoices
                  : [
                      {
                        id: "inv_horizon_1",
                        clientId: "usr_horizon",
                        amount: 12450.0,
                        status: "paid" as const,
                        dueDate: "2026-05-01",
                      },
                      {
                        id: "inv_horizon_2",
                        clientId: "usr_horizon",
                        amount: 6250.4,
                        status: "overdue" as const,
                        dueDate: "2026-04-15",
                      },
                      {
                        id: "inv_horizon_3",
                        clientId: "usr_horizon",
                        amount: 18750.4,
                        status: "sent" as const,
                        dueDate: "2026-05-31",
                      },
                      {
                        id: "inv_horizon_4",
                        clientId: "usr_horizon",
                        amount: 8900.0,
                        status: "paid" as const,
                        dueDate: "2026-04-01",
                      },
                      {
                        id: "inv_horizon_5",
                        clientId: "usr_horizon",
                        amount: 12500.0,
                        status: "overdue" as const,
                        dueDate: "2026-03-10",
                      },
                      {
                        id: "inv_horizon_6",
                        clientId: "usr_horizon",
                        amount: 42300.0,
                        status: "sent" as const,
                        dueDate: "2026-06-15",
                      },
                    ];

              const overdueInvoices = activeInvoicesList.filter(
                (inv) => inv.status === "overdue",
              );
              const dueInvoices = activeInvoicesList.filter(
                (inv) => inv.status === "sent" || inv.status === "draft",
              );
              const paidInvoices = activeInvoicesList.filter(
                (inv) => inv.status === "paid",
              );

              const renderInvoiceTable = (
                list: typeof activeInvoicesList,
                title: string,
                badgeBg: string,
                badgeColor: string,
              ) => (
                <div style={{ marginBottom: "28px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      marginBottom: "14px",
                    }}
                  >
                    <h4
                      style={{
                        fontSize: "15px",
                        fontWeight: 800,
                        color: "#1E293B",
                        margin: 0,
                      }}
                    >
                      {title}
                    </h4>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 800,
                        padding: "2px 8px",
                        borderRadius: "12px",
                        background: badgeBg,
                        color: badgeColor,
                      }}
                    >
                      {list.length} Items
                    </span>
                  </div>

                  {list.length === 0 ? (
                    <p
                      style={{
                        fontSize: "12px",
                        color: "#94A3B8",
                        margin: "0 0 16px 0",
                        fontStyle: "italic",
                      }}
                    >
                      No invoices in this status.
                    </p>
                  ) : (
                    <div
                      style={{
                        border: "1px solid #E2E8F0",
                        borderRadius: "12px",
                        overflow: "hidden",
                        marginBottom: "16px",
                      }}
                    >
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                          textAlign: "left",
                          fontSize: "12px",
                        }}
                      >
                        <thead>
                          <tr
                            style={{
                              background: "#F8FAFC",
                              borderBottom: "1px solid #E2E8F0",
                            }}
                          >
                            <th
                              style={{
                                padding: "10px 18px",
                                fontWeight: 700,
                                color: "#64748B",
                              }}
                            >
                              Invoice ID
                            </th>
                            <th
                              style={{
                                padding: "10px 18px",
                                fontWeight: 700,
                                color: "#64748B",
                              }}
                            >
                              Due Date
                            </th>
                            <th
                              style={{
                                padding: "10px 18px",
                                fontWeight: 700,
                                color: "#64748B",
                              }}
                            >
                              Amount
                            </th>
                            <th
                              style={{
                                padding: "10px 18px",
                                fontWeight: 700,
                                color: "#64748B",
                                textAlign: "right",
                              }}
                            >
                              Action
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {list.map((inv) => (
                            <tr
                              key={inv.id}
                              style={{ borderBottom: "1px solid #F1F5F9" }}
                            >
                              <td
                                style={{
                                  padding: "12px 18px",
                                  fontWeight: 700,
                                  color: "#1E293B",
                                }}
                              >
                                INV-
                                {inv.id
                                  .replace("inv_", "")
                                  .substring(0, 6)
                                  .toUpperCase()}
                              </td>
                              <td
                                style={{
                                  padding: "12px 18px",
                                  color: "#64748B",
                                }}
                              >
                                {new Date(inv.dueDate).toLocaleDateString(
                                  undefined,
                                  {
                                    month: "short",
                                    day: "numeric",
                                    year: "numeric",
                                  },
                                )}
                              </td>
                              <td
                                style={{
                                  padding: "12px 18px",
                                  fontWeight: 800,
                                  color: "#0F172A",
                                }}
                              >
                                {formatCurrency(inv.amount)}
                              </td>
                              <td
                                style={{
                                  padding: "12px 18px",
                                  textAlign: "right",
                                }}
                              >
                                <button
                                  onClick={() =>
                                    inv.status === "paid"
                                      ? alert(
                                          `Receipt downloaded for INV-${inv.id.replace("inv_", "").substring(0, 6).toUpperCase()}`,
                                        )
                                      : handleSinglePayment(inv.id)
                                  }
                                  style={{
                                    background: "transparent",
                                    border: "none",
                                    color: "#2563EB",
                                    fontWeight: 700,
                                    fontSize: "11px",
                                    cursor: "pointer",
                                  }}
                                >
                                  {inv.status === "paid"
                                    ? "View Receipt ➔"
                                    : "Pay Invoice ➔"}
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

              return (
                <div>
                  {renderInvoiceTable(
                    overdueInvoices,
                    "Overdue Invoices",
                    "#FEF2F2",
                    "#EF4444",
                  )}
                  {renderInvoiceTable(
                    dueInvoices,
                    "Outstanding Due Invoices",
                    "#FFF7ED",
                    "#F57C00",
                  )}
                  {renderInvoiceTable(
                    paidInvoices,
                    "Paid Invoices History",
                    "#ECFDF5",
                    "#10B981",
                  )}
                </div>
              );
            })()}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                marginTop: "16px",
              }}
            >
              <button
                onClick={() => setShowAllInvoicesModal(false)}
                style={{
                  background: "#0F172A",
                  border: "none",
                  borderRadius: "10px",
                  padding: "12px 24px",
                  color: "#FFFFFF",
                  fontWeight: 700,
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                Close Invoice Desk
              </button>
            </div>
          </div>
        </div>
      )}

      {/* The offer is created on its own screen now, not in a drawer.
          See renderSection: showHireModal puts CreateOfferWorkspace in
          place of the section, so the client gets the full width and the
          nav stays where it was. */}

      {/* Re-hire Past Hire Modal */}
      {showRehireModal && rehireTarget && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,0.6)",
            backdropFilter: "blur(8px)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "20px",
              padding: "36px",
              width: "100%",
              maxWidth: "500px",
              boxShadow: "0 24px 80px rgba(0,0,0,0.15)",
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "24px",
              }}
            >
              <div>
                <h2
                  style={{
                    fontSize: "20px",
                    fontWeight: 900,
                    color: "#0F172A",
                    margin: "0 0 4px 0",
                    letterSpacing: "-0.02em",
                  }}
                >
                  Re-hire Talent
                </h2>
                <p style={{ fontSize: "12px", color: "#64748B", margin: 0 }}>
                  Propose re-engagement terms for {rehireTarget.talentName}
                </p>
              </div>
              <button
                onClick={() => {
                  setShowRehireModal(false);
                  setRehireTarget(null);
                }}
                style={{
                  background: "#F1F5F9",
                  border: "none",
                  borderRadius: "8px",
                  width: "36px",
                  height: "36px",
                  cursor: "pointer",
                  fontSize: "16px",
                  color: "#475569",
                }}
              >
                ×
              </button>
            </div>

            <div
              style={{ display: "flex", flexDirection: "column", gap: "16px" }}
            >
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Proposed Role *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Lead QA Engineer"
                  value={rehireForm.role}
                  onChange={(e) =>
                    setRehireForm((f) => ({ ...f, role: e.target.value }))
                  }
                  style={{
                    width: "100%",
                    border: "1px solid #E2E8F0",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "13px",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Proposed Monthly Salary (USD) *
                </label>
                <input
                  type="number"
                  placeholder="e.g. 12400"
                  value={rehireForm.rate}
                  onChange={(e) =>
                    setRehireForm((f) => ({ ...f, rate: e.target.value }))
                  }
                  style={{
                    width: "100%",
                    border: "1px solid #E2E8F0",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "13px",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Proposed Start Date *
                </label>
                <input
                  type="date"
                  min={new Date().toISOString().split("T")[0]}
                  value={rehireForm.startDate}
                  onChange={(e) =>
                    setRehireForm((f) => ({ ...f, startDate: e.target.value }))
                  }
                  style={{
                    width: "100%",
                    border: "1px solid #E2E8F0",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "13px",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Commitment Level *
                </label>
                <select
                  value={rehireForm.commitmentLevel}
                  onChange={(e) =>
                    setRehireForm((f) => ({
                      ...f,
                      commitmentLevel: e.target.value as any,
                    }))
                  }
                  style={{
                    width: "100%",
                    border: "1px solid #E2E8F0",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "13px",
                    boxSizing: "border-box",
                  }}
                >
                  <option value="Full-Time">Full-Time Retainer</option>
                  <option value="Part-Time">Part-Time Retainer</option>
                </select>
              </div>

              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  Special Instructions / Note to Admin
                </label>
                <textarea
                  placeholder="Provide onboarding logistics, hardware requirements, etc."
                  value={rehireForm.notes}
                  onChange={(e) =>
                    setRehireForm((f) => ({ ...f, notes: e.target.value }))
                  }
                  style={{
                    width: "100%",
                    border: "1px solid #E2E8F0",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "13px",
                    minHeight: "80px",
                    boxSizing: "border-box",
                    resize: "vertical",
                  }}
                />
              </div>

              <div style={{ display: "flex", gap: "12px", marginTop: "12px" }}>
                <button
                  onClick={() => {
                    setShowRehireModal(false);
                    setRehireTarget(null);
                  }}
                  style={{
                    flex: 1,
                    padding: "12px",
                    borderRadius: "10px",
                    border: "1px solid #E2E8F0",
                    background: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "13px",
                    color: "#475569",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={submitRehireRequest}
                  style={{
                    flex: 2,
                    padding: "12px",
                    borderRadius: "10px",
                    border: "none",
                    background: "#2563EB",
                    fontWeight: 800,
                    fontSize: "13px",
                    color: "#FFFFFF",
                    cursor: "pointer",
                  }}
                >
                  🚀 Submit Re-hire Request
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Client Review Modal */}
      {showReviewModal && reviewTalentDetails && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,23,42,0.6)",
            backdropFilter: "blur(8px)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "20px",
              padding: "36px",
              width: "100%",
              maxWidth: "560px",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 24px 80px rgba(0,0,0,0.15)",
              boxSizing: "border-box",
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                marginBottom: "24px",
              }}
            >
              <div
                style={{ display: "flex", gap: "16px", alignItems: "center" }}
              >
                <img
                  src={
                    reviewTalentDetails.avatar ||
                    "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&q=80&w=80"
                  }
                  alt=""
                  style={{
                    width: "48px",
                    height: "48px",
                    borderRadius: "50%",
                    objectFit: "cover",
                  }}
                />
                <div>
                  <h2
                    style={{
                      fontSize: "18px",
                      fontWeight: 900,
                      color: "#0F172A",
                      margin: 0,
                      letterSpacing: "-0.02em",
                    }}
                  >
                    Review {reviewTalentDetails.name}
                  </h2>
                  <p
                    style={{
                      fontSize: "12px",
                      color: "#64748B",
                      margin: "4px 0 0 0",
                      fontWeight: 600,
                    }}
                  >
                    {reviewTalentDetails.role} • {reviewTalentDetails.contract}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowReviewModal(false);
                  setReviewTalentDetails(null);
                }}
                style={{
                  background: "#F1F5F9",
                  border: "none",
                  borderRadius: "8px",
                  width: "32px",
                  height: "32px",
                  cursor: "pointer",
                  fontSize: "16px",
                  color: "#475569",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                ×
              </button>
            </div>

            {/* Modal Body */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: "20px" }}
            >
              {/* Overall Satisfaction */}
              <div
                style={{
                  borderBottom: "1px solid #F1F5F9",
                  paddingBottom: "16px",
                }}
              >
                <h4
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "8px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Overall Satisfaction *
                </h4>
                <div
                  style={{ display: "flex", gap: "6px", alignItems: "center" }}
                >
                  {[1, 2, 3, 4, 5].map((star) => (
                    <span
                      key={star}
                      onClick={() => setReviewRating(star)}
                      style={{
                        fontSize: "32px",
                        cursor: "pointer",
                        color: star <= reviewRating ? "#F59E0B" : "#E2E8F0",
                        transition: "color 0.15s",
                      }}
                    >
                      ★
                    </span>
                  ))}
                  <span
                    style={{
                      fontSize: "11px",
                      color: "#94A3B8",
                      marginLeft: "8px",
                      fontWeight: 600,
                    }}
                  >
                    {reviewRating > 0
                      ? `${reviewRating} / 5 Stars`
                      : "Select a rating"}
                  </span>
                </div>
              </div>

              {/* Performance Criteria Sliders */}
              <div
                style={{
                  borderBottom: "1px solid #F1F5F9",
                  paddingBottom: "20px",
                }}
              >
                <h4
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    marginBottom: "14px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Criteria Performance
                </h4>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "16px",
                  }}
                >
                  {/* Metric 1 */}
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "4px",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "#1E293B",
                        }}
                      >
                        Technical Skills
                      </span>
                      <span
                        style={{
                          fontSize: "11px",
                          color: "#2563EB",
                          fontWeight: 700,
                        }}
                      >
                        {techSkillValue === 5
                          ? "Exceptional"
                          : techSkillValue >= 4
                            ? "Highly Capable"
                            : techSkillValue >= 3
                              ? "Proficient"
                              : "Basic"}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={techSkillValue}
                      onChange={(e) =>
                        setTechSkillValue(Number(e.target.value))
                      }
                      style={{
                        width: "100%",
                        cursor: "pointer",
                        accentColor: "#2563EB",
                      }}
                    />
                  </div>

                  {/* Metric 2 */}
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "4px",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "#1E293B",
                        }}
                      >
                        Communication
                      </span>
                      <span
                        style={{
                          fontSize: "11px",
                          color: "#2563EB",
                          fontWeight: 700,
                        }}
                      >
                        {commValue === 5
                          ? "Exceptional/Proactive"
                          : commValue >= 4
                            ? "Responsive"
                            : commValue >= 3
                              ? "Consistent"
                              : "Needs Work"}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={commValue}
                      onChange={(e) => setCommValue(Number(e.target.value))}
                      style={{
                        width: "100%",
                        cursor: "pointer",
                        accentColor: "#2563EB",
                      }}
                    />
                  </div>

                  {/* Metric 3 */}
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "4px",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "#1E293B",
                        }}
                      >
                        Reliability & Delivery
                      </span>
                      <span
                        style={{
                          fontSize: "11px",
                          color: "#2563EB",
                          fontWeight: 700,
                        }}
                      >
                        {reliabilityValue === 5
                          ? "Exceptional/Dependable"
                          : reliabilityValue >= 4
                            ? "Consistent"
                            : reliabilityValue >= 3
                              ? "Acceptable"
                              : "Inconsistent"}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      value={reliabilityValue}
                      onChange={(e) =>
                        setReliabilityValue(Number(e.target.value))
                      }
                      style={{
                        width: "100%",
                        cursor: "pointer",
                        accentColor: "#2563EB",
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Public Feedback */}
              <div>
                <label
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#475569",
                    textTransform: "uppercase",
                    display: "block",
                    marginBottom: "6px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Public Testimonial / Feedback
                </label>
                <textarea
                  placeholder={`Share your positive experience working with ${reviewTalentDetails.name.split(" ")[0]} with the community...`}
                  value={publicFeedbackText}
                  onChange={(e) => setPublicFeedbackText(e.target.value)}
                  style={{
                    width: "100%",
                    height: "80px",
                    border: "1px solid #E2E8F0",
                    borderRadius: "10px",
                    padding: "12px",
                    fontSize: "13px",
                    boxSizing: "border-box",
                    outline: "none",
                    lineHeight: 1.5,
                    resize: "vertical",
                    fontFamily: "inherit",
                  }}
                />
              </div>

              {/* Private Feedback Container */}
              <div
                style={{
                  background: "#EFF6FF",
                  borderRadius: "12px",
                  padding: "16px",
                  border: "1px solid #DBEAFE",
                }}
              >
                <label
                  style={{
                    fontSize: "11px",
                    fontWeight: 800,
                    color: "#1E3A8A",
                    textTransform: "uppercase",
                    display: "block",
                    marginBottom: "4px",
                    letterSpacing: "0.05em",
                  }}
                >
                  Confidential Admin-Only Note (Private)
                </label>
                <p
                  style={{
                    fontSize: "11px",
                    color: "#2563EB",
                    margin: "0 0 8px 0",
                    lineHeight: 1.4,
                  }}
                >
                  This confidential feedback will be sent directly to the
                  Kongila administrative team for internal talent curation and
                  support. It will not be visible to the talent or on public
                  profiles.
                </p>
                <textarea
                  placeholder="Share private notes regarding fit, soft skills, or internal manager recommendations..."
                  value={privateFeedbackText}
                  onChange={(e) => setPrivateFeedbackText(e.target.value)}
                  style={{
                    width: "100%",
                    height: "70px",
                    border: "1px solid #BFDBFE",
                    borderRadius: "8px",
                    padding: "10px",
                    fontSize: "12px",
                    boxSizing: "border-box",
                    outline: "none",
                    lineHeight: 1.5,
                    background: "#FFFFFF",
                    resize: "vertical",
                    fontFamily: "inherit",
                  }}
                />
              </div>

              {/* Anonymity Checkbox */}
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: "12px",
                  color: "#64748B",
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                <input
                  type="checkbox"
                  checked={isAnonymousPost}
                  onChange={(e) => setIsAnonymousPost(e.target.checked)}
                  style={{ cursor: "pointer" }}
                />
                Post anonymously to company profile page
              </label>

              {/* Modal Footer buttons */}
              <div style={{ display: "flex", gap: "12px", marginTop: "10px" }}>
                <button
                  onClick={() => {
                    setShowReviewModal(false);
                    setReviewTalentDetails(null);
                  }}
                  style={{
                    flex: 1,
                    padding: "12px",
                    borderRadius: "10px",
                    border: "1px solid #E2E8F0",
                    background: "#FFFFFF",
                    fontWeight: 700,
                    fontSize: "13px",
                    color: "#475569",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSubmitReview}
                  style={{
                    flex: 2,
                    padding: "12px",
                    borderRadius: "10px",
                    border: "none",
                    background: "#2563EB",
                    fontWeight: 800,
                    fontSize: "13px",
                    color: "#FFFFFF",
                    cursor: "pointer",
                    boxShadow: "0 4px 12px rgba(37,99,235,0.15)",
                  }}
                >
                  🚀 Submit Verified Review
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {scheduleModalData && (
        <RequestInterviewDrawer
          currentUser={currentUser}
          request={scheduleModalData.request}
          talent={scheduleModalData.talent}
          matchId={scheduleModalData.matchId}
          interviews={interviews}
          defaultTimezone={myClientProfile?.settings?.preferences?.timezone || currentUser?.timezone}
          onClose={() => setScheduleModalData(null)}
          onRequested={(interview) => {
            if (interview && setInterviews) setInterviews([...interviews, interview]);
          }}
        />
      )}
    </div>
  );
}

/**
 * The client's side of signing.
 *
 * There was none. `showSignModal` and `signingContractId` were threaded all
 * the way into this component and never rendered, and `handleSignContract`
 * wrote the contract to "Signed" from the browser with no signature, no
 * name, no timestamp from anywhere trustworthy, and an audit line crediting
 * the candidate for the client's action.
 */
function ClientSignModal({
  contractId,
  onClose,
  onSigned
}: {
  contractId: string;
  onClose: () => void;
  onSigned: (result: any) => void;
}) {
  const [doc, setDoc] = React.useState<{ ready: boolean; text: string; html?: string; reason: string | null } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [typedName, setTypedName] = React.useState('');
  const [scrolled, setScrolled] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch(`/api/signatures?contractId=${encodeURIComponent(contractId)}&view=document`);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Could not load the agreement (${res.status}).`);
        if (!cancelled) setDoc({ ready: Boolean(body.ready), text: String(body.text || ''), html: String(body.html || ''), reason: body.reason || null });
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Could not load the agreement.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [contractId]);

  const ready = Boolean(doc?.ready);
  const canSign = ready && scrolled && typedName.trim().length > 1 && !busy;

  const submit = async () => {
    if (!canSign) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/api/signatures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId, typedName: typedName.trim() })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Your signature was not recorded.');
      onSigned(body.signature || {});
    } catch (err: any) {
      setError(err?.message || 'Your signature was not recorded.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, padding: '24px' }}>
      <div style={{ background: '#fff', borderRadius: '20px', padding: '28px', width: '100%', maxWidth: '720px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#1A2340' }}>Review &amp; sign</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: '14px', cursor: 'pointer', color: '#64748B', fontWeight: 600 }}>✕ Close</button>
        </div>

        <div
          onScroll={(e) => {
            const t = e.target as HTMLDivElement;
            if (t.scrollHeight - t.scrollTop <= t.clientHeight + 50) setScrolled(true);
          }}
          style={{ height: '340px', overflowY: 'auto', background: '#F8FAFC', padding: '24px', borderRadius: '10px', border: '1px solid #CBD5E1', marginBottom: '16px', lineHeight: 1.6, color: '#334155' }}
        >
          {loading ? (
            <p style={{ color: '#64748B' }}>Loading the agreement…</p>
          ) : (
            /* Safe by construction: the server renders this from the
               parsed blocks, so only headings, paragraphs, lists, tables,
               bold and rules can reach the page. */
            doc?.html
              ? <div className="kongila-document" style={{ fontSize: '14px', color: '#14213D' }}
                  dangerouslySetInnerHTML={{ __html: doc.html }} />
              : <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'serif', fontSize: '15px', margin: 0 }}>{doc?.text || ''}</pre>
          )}
        </div>

        {!loading && !ready && doc && (
          <div style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#92400E', padding: '14px', borderRadius: '8px', marginBottom: '14px', fontSize: '14px' }}>
            <strong style={{ display: 'block', marginBottom: '4px' }}>This agreement cannot be signed yet.</strong>
            {doc.reason}
          </div>
        )}

        {error && (
          <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '12px', borderRadius: '8px', marginBottom: '14px', fontSize: '14px' }}>{error}</div>
        )}

        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, marginBottom: '6px', color: '#0369A1' }}>Type your full legal name to sign</label>
            <input
              type="text"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              disabled={!ready || !scrolled}
              placeholder="e.g. Jane Doe"
              style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #7DD3FC', fontSize: '14px', outline: 'none' }}
            />
          </div>
          <button
            onClick={submit}
            disabled={!canSign}
            style={{ padding: '12px 22px', background: canSign ? '#0047CC' : '#94A3B8', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: canSign ? 'pointer' : 'not-allowed' }}
          >
            {busy ? 'Signing…' : 'Sign contract'}
          </button>
        </div>

        {ready && !scrolled && (
          <p style={{ fontSize: '13px', color: '#B45309', marginTop: '12px' }}>Scroll to the end of the document to enable signing.</p>
        )}
        <p style={{ fontSize: '12px', color: '#64748B', marginTop: '14px', lineHeight: 1.5 }}>
          Signing records your name, the time, your IP address and your browser, with a SHA-256
          fingerprint of the exact text above, so both parties can confirm they signed the same document.
        </p>
      </div>
    </div>
  );
}


/**
 * A company's mark in the corner of the dashboard.
 *
 * Its logo if one exists, initials on a solid circle if not. The thing it
 * replaces was a stock photograph of a man, served from Unsplash, shown to
 * every client on the platform as though it were their own.
 *
 * The colour is derived from the name rather than random, so a company's
 * mark is the same every time they sign in.
 */
function CompanyMark({ logoUrl, name }: { logoUrl?: string; name?: string }) {
  const label = String(name || '').trim();

  const initials = label
    ? label.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join('')
    : '';

  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={label ? `${label} logo` : ''}
        style={{
          width: '40px', height: '40px', borderRadius: '8px',
          objectFit: 'contain', background: '#FFFFFF',
          border: '1px solid #DDE2EC'
        }}
      />
    );
  }

  // No name either: an empty circle rather than a letter from nowhere.
  const palette = ['#0047CC', '#14213D', '#1455C0', '#334155', '#0F766E', '#7C3AED'];
  const seed = [...label].reduce((total, character) => total + character.charCodeAt(0), 0);
  const background = initials ? palette[seed % palette.length] : '#E2E8F0';

  return (
    <span
      aria-hidden={initials ? undefined : true}
      title={label || undefined}
      style={{
        width: '40px', height: '40px', borderRadius: '50%',
        background, color: '#FFFFFF',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '14px', fontWeight: 800, letterSpacing: '0.02em',
        flexShrink: 0, userSelect: 'none'
      }}
    >
      {initials}
    </span>
  );
}
