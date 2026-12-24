import React, { useState, useEffect } from "react";
import { Interview, TalentProfile } from "@kongila/shared-types";
import { apiFetch } from "../lib/apiFetch";
import {
  viewerTimeZone,
  timeZoneOptions,
  generateSlots,
  slotPeriod,
  SLOT_PERIODS,
  formatInstantInZone,
  formatForBothParties
} from "@kongila/utils";

interface ScheduleInterviewModalProps {
  currentUser: any;
  request: any;
  talent: TalentProfile;
  matchId?: string;
  interviews: Interview[];
  setInterviews?: (interviews: Interview[]) => void;
  onClose: () => void;
}

export default function ScheduleInterviewModal({
  currentUser,
  request,
  talent,
  matchId,
  interviews,
  setInterviews,
  onClose
}: ScheduleInterviewModalProps) {
  const localTimezone = viewerTimeZone();
  const [selectedTimezone, setSelectedTimezone] = useState(localTimezone);
  // The chosen slot's ISO instant. This was an index into the slot array,
  // which broke the moment the array changed under it.
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [period, setPeriod] = useState<string>('morning');
  const [submitting, setSubmitting] = useState(false);

  // The candidate's own zone, so the client can see what time the call lands
  // on at the other end before they pick a slot.
  const talentTimezone = (talent as any)?.timezone || (talent as any)?.timeZone || null;

  // Generated from today in the zone the client is working in, fifteen
  // minutes apart, around the clock, every day of the week. There is no
  // working-hours window: Kongila places people across timezones and the
  // hours one would refuse are often the only ones that suit both ends.
  const availableSlots = React.useMemo(
    () => generateSlots(selectedTimezone, { days: 14, startInDays: 0 }),
    [selectedTimezone]
  );

  // A fortnight at fifteen-minute steps is over 1,300 times, so the picker
  // narrows by date and then by part of the day rather than listing them.
  const dates = React.useMemo(
    () => [...new Set(availableSlots.map(slot => slot.date))],
    [availableSlots]
  );
  const activeDate = selectedDate && dates.includes(selectedDate) ? selectedDate : dates[0] || null;
  const slotsForDate = availableSlots.filter(slot => slot.date === activeDate);
  const periods = SLOT_PERIODS.map(part => ({
    ...part,
    times: slotsForDate.filter(slot => slotPeriod(slot.time) === part.key)
  }));
  const activePeriod = periods.some(part => part.key === period && part.times.length > 0)
    ? period
    : (periods.find(part => part.times.length > 0)?.key || period);
  const shownSlots = periods.find(part => part.key === activePeriod)?.times || [];

  const chosenSlot = availableSlots.find(slot => slot.iso === selectedSlot) || null;
  const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`)
    .toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const clockLabel = (iso: string) => new Date(iso)
    .toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: selectedTimezone });

  // Enforce Max 3 Interviews per Talent-Request pairing
  const existingPairInterviews = interviews.filter(iv => iv.requestId === request.id && iv.talentId === talent.id && iv.status !== "Cancelled");

  const handleConfirm = async () => {
    if (!selectedSlot || submitting) return;

    if (existingPairInterviews.length >= 3) {
      alert("You have reached the maximum limit of 3 interview requests for this candidate.");
      return;
    }

    const slot = chosenSlot;
    if (!slot) return;

    setSubmitting(true);

    // Through the server, not straight into the table. A browser insert
    // could not check whether either party was already booked, could not
    // email the candidate, and wrote nothing to the audit log. The route
    // does all three and refuses a clash with a 409.
    try {
      const response = await apiFetch('/api/interviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: request.id,
          matchId: matchId || `match_${request.id}_${talent.id}`,
          talentId: talent.id,
          talentName: talent.name,
          talentAvatar: (talent as any).avatar || (talent as any).profilePhotoUrl,
          clientName: currentUser?.name || 'Client',
          title: `Interview: ${talent.name} for ${request.roleDescription || 'Role'}`,
          scheduledTime: slot.iso,
          timezone: selectedTimezone,
          clientTimezone: selectedTimezone,
          talentTimezone: talentTimezone,
          date: slot.date,
          time: slot.time
        })
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Could not request the interview (${response.status}).`);

      const newInterview = payload.interview;

      if (setInterviews) {
        setInterviews([...interviews, newInterview]);
      }
      alert(
        `Interview request sent to ${talent.name} for confirmation.\n\n` +
        `${formatInstantInZone(slot.iso, selectedTimezone)} (your time)` +
        (talentTimezone ? `\n${formatInstantInZone(slot.iso, talentTimezone)} (their time)` : '')
      );
      onClose();
    } catch (err: any) {
      console.error('[ScheduleInterviewModal] interview not created:', err);
      alert("Failed to schedule interview: " + (err?.message || 'unknown error'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(15, 23, 42, 0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
      <div style={{ background: "#FFF", borderRadius: "20px", padding: "32px", width: "100%", maxWidth: "500px", boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)" }}>
        <h3 style={{ fontSize: "24px", fontWeight: 800, margin: "0 0 8px 0", color: "#0F172A" }}>Schedule Interview</h3>
        <p style={{ fontSize: "14px", color: "#64748B", margin: "0 0 24px 0" }}>Select an available time slot to interview <strong>{talent.name}</strong>.</p>
        
        {existingPairInterviews.length >= 3 ? (
          <div style={{ padding: "16px", background: "#FEF2F2", color: "#DC2626", borderRadius: "8px", fontSize: "14px", fontWeight: 600, marginBottom: "24px" }}>
            You have already scheduled the maximum of 3 interviews with this candidate for this request.
          </div>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <span style={{ fontSize: "13px", fontWeight: 700, color: "#475569" }}>Timezone</span>
              <select 
                value={selectedTimezone}
                onChange={e => setSelectedTimezone(e.target.value)}
                style={{ padding: "8px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px", outline: "none", cursor: "pointer" }}
              >
                {timeZoneOptions(localTimezone).map(tz => (
                  <option key={tz.value} value={tz.value}>{tz.label}</option>
                ))}
              </select>
            </div>

            {!talentTimezone && (
              <div style={{ padding: "10px 12px", background: "#FFFBEB", border: "1px solid #FDE68A", color: "#92400E", borderRadius: "8px", fontSize: "12px", marginBottom: "12px" }}>
                {talent.name} has not set a timezone, so we cannot show you their local time for these slots.
              </div>
            )}

            <div style={{ fontSize: "12px", color: "#64748B", marginBottom: "10px" }}>
              Any time of day, any day of the week, in fifteen-minute steps.
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(84px, 1fr))", gap: "8px", marginBottom: "14px", maxHeight: "118px", overflowY: "auto" }}>
              {dates.map(date => (
                <button
                  key={date}
                  onClick={() => { setSelectedDate(date); setSelectedSlot(null); }}
                  style={{ padding: "9px 6px", borderRadius: "10px", border: activeDate === date ? "2px solid #2563EB" : "1px solid #E2E8F0", background: activeDate === date ? "#EFF6FF" : "#FFF", color: activeDate === date ? "#1D4ED8" : "#334155", fontSize: "12px", fontWeight: 700, cursor: "pointer" }}
                >
                  {dateLabel(date)}
                </button>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px", marginBottom: "12px" }}>
              {periods.map(part => (
                <button
                  key={part.key}
                  onClick={() => setPeriod(part.key)}
                  disabled={part.times.length === 0}
                  style={{ padding: "8px 6px", borderRadius: "10px", border: activePeriod === part.key ? "2px solid #2563EB" : "1px solid #E2E8F0", background: activePeriod === part.key ? "#EFF6FF" : "#FFF", color: activePeriod === part.key ? "#1D4ED8" : "#334155", cursor: part.times.length === 0 ? "not-allowed" : "pointer", opacity: part.times.length === 0 ? 0.45 : 1, textAlign: "left" }}
                >
                  <div style={{ fontSize: "12px", fontWeight: 750 }}>{part.label}</div>
                  <div style={{ fontSize: "9px", color: "#64748B" }}>{part.note}</div>
                </button>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "8px", marginBottom: "12px", maxHeight: "190px", overflowY: "auto" }}>
              {shownSlots.map(slot => (
                <button
                  key={slot.iso}
                  onClick={() => setSelectedSlot(slot.iso)}
                  style={{ padding: "10px 6px", borderRadius: "10px", border: selectedSlot === slot.iso ? "2px solid #2563EB" : "1px solid #E2E8F0", background: selectedSlot === slot.iso ? "#EFF6FF" : "#FFF", color: selectedSlot === slot.iso ? "#1D4ED8" : "#0F172A", fontSize: "13px", fontWeight: 750, cursor: "pointer" }}
                >
                  {clockLabel(slot.iso)}
                </button>
              ))}
            </div>

            {shownSlots.length === 0 && (
              <div style={{ padding: "12px", background: "#F8FAFC", borderRadius: "8px", fontSize: "12px", color: "#64748B", marginBottom: "12px" }}>
                No times left in this part of the day. Try another part, or another date.
              </div>
            )}

            {chosenSlot && (
              <div style={{ padding: "12px", background: "#F8FAFC", borderRadius: "10px", marginBottom: "24px" }}>
                <div style={{ fontSize: "14px", fontWeight: 800, color: "#0F172A" }}>
                  {formatInstantInZone(chosenSlot.iso, selectedTimezone)}
                </div>
                {(() => {
                  const both = formatForBothParties(chosenSlot.iso, selectedTimezone, talentTimezone, `${talent.name}'s time`);
                  return both.other ? (
                    <div style={{ fontSize: "12px", color: "#64748B", fontWeight: 600, marginTop: "4px" }}>{both.other}</div>
                  ) : null;
                })()}
              </div>
            )}
          </>
        )}

        <div style={{ display: "flex", gap: "12px" }}>
          <button 
            onClick={onClose}
            style={{ flex: 1, padding: "12px", border: "1px solid #CBD5E1", background: "transparent", borderRadius: "8px", fontWeight: 600, color: "#475569", cursor: "pointer" }}
          >
            Cancel
          </button>
          <button 
            onClick={handleConfirm}
            disabled={!selectedSlot || submitting || existingPairInterviews.length >= 3}
            style={{ flex: 1, padding: "12px", border: "none", background: (!selectedSlot || submitting || existingPairInterviews.length >= 3) ? "#93C5FD" : "#2563EB", borderRadius: "8px", fontWeight: 700, color: "#FFF", cursor: (!selectedSlot || submitting || existingPairInterviews.length >= 3) ? "not-allowed" : "pointer" }}
          >
            {submitting ? 'Sending...' : 'Confirm Slot'}
          </button>
        </div>
      </div>
    </div>
  );
}
