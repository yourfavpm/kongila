import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import { fetchFileUrl } from '../lib/authedFile';
import { invoiceTotals, invoiceProblem, describeRecurrence, dueDateFor } from '@kongila/workflows';
import { confirmInApp } from '@kongila/ui';

/**
 * Writing an invoice.
 *
 * Nothing is derived from the contract's fee rules, because the fee rules
 * are not the agreement — what was agreed is in a document settled between
 * people. The only thing filled in is who it is addressed to, which the
 * product already holds and which an operator retyping is how an invoice
 * gets bounced by a client's accounts department.
 *
 * The totals are computed with the same function the server uses, so the
 * figure on screen and the figure on the PDF cannot disagree. The preview is
 * the real PDF rather than a rendering of it that looks nearly right.
 */

const SERVICE_TYPES = [
  { value: 'placement', label: 'Direct hire / placement' },
  { value: 'outsourcing', label: 'Talent outsourcing' },
  { value: 'managed_workforce', label: 'Managed workforce' },
  { value: 'project', label: 'Project execution' },
  { value: 'other', label: 'Something else' }
];

const RECURRENCES = [
  { value: '', label: 'One-off' },
  { value: 'weekly', label: 'Every week' },
  { value: 'fortnightly', label: 'Every two weeks' },
  { value: 'monthly', label: 'Every month' },
  { value: 'quarterly', label: 'Every three months' },
  { value: 'yearly', label: 'Every year' }
];

const today = () => new Date().toISOString().slice(0, 10);

interface LineRow {
  key: string;
  description: string;
  quantity: string;
  unitAmount: string;
}

const blankLine = (): LineRow => ({
  key: `l_${Math.random().toString(36).slice(2, 9)}`,
  description: '',
  quantity: '1',
  unitAmount: ''
});

export default function InvoiceBuilder({
  contractId,
  onClose,
  onSaved,
  layout = 'modal'
}: {
  contractId: string;
  onClose: () => void;
  onSaved?: (invoice: any) => void;
  /**
   * 'modal' is what this has always been, and what Finance still opens.
   * 'page' drops the overlay and puts the preview in a column beside the
   * form instead of in a second modal on top of the first — an invoice is
   * long enough that reading it in a box over the fields you are editing
   * means closing it to change anything.
   *
   * Only the shell changes. Every field, every calculation, the totals
   * function shared with the server and the branded PDF are the same.
   */
  layout?: 'modal' | 'page';
}) {
  const [context, setContext] = useState<any | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [serviceType, setServiceType] = useState('outsourcing');
  const [description, setDescription] = useState('');
  const [periodLabel, setPeriodLabel] = useState('');
  const [poNumber, setPoNumber] = useState('');
  const [issueDate, setIssueDate] = useState(today());
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  const [dueDate, setDueDate] = useState('');
  const [lines, setLines] = useState<LineRow[]>([blankLine()]);
  const [discount, setDiscount] = useState('');
  const [taxRatePct, setTaxRatePct] = useState('');
  const [taxLabel, setTaxLabel] = useState('VAT');
  const [recurrence, setRecurrence] = useState('');
  const [recurrenceDay, setRecurrenceDay] = useState('1');
  const [recurrenceUntil, setRecurrenceUntil] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await apiFetch(
          `/api/finance/invoices?contractId=${encodeURIComponent(contractId)}`);
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body?.error || 'This contract could not be loaded.');
        if (cancelled) return;
        setContext(body);
        setServiceType(String(body.contract?.serviceType || 'outsourcing').toLowerCase().replace(/\s+/g, '_'));
        setDescription(body.contract?.roleTitle || '');
      } catch (cause: any) {
        if (!cancelled) setLoadError(cause?.message || 'This contract could not be loaded.');
      }
    })();
    return () => { cancelled = true; };
  }, [contractId]);

  /** The same arithmetic the server does, so the two cannot disagree. */
  const payload = useMemo(() => ({
    lines: lines.map(line => ({
      description: line.description,
      quantity: Number(line.quantity) || 1,
      unitAmount: Number(line.unitAmount) || 0
    })),
    discount: discount === '' ? null : Number(discount),
    taxRatePct: taxRatePct === '' ? null : Number(taxRatePct),
    recurrence: recurrence || null,
    recurrenceDay: recurrence ? Number(recurrenceDay) : null,
    recurrenceUntil: recurrence && recurrenceUntil ? recurrenceUntil : null,
    issueDate,
    paymentTermsDays: dueDate ? null : Number(paymentTermsDays),
    dueDate: dueDate || null
  }), [lines, discount, taxRatePct, recurrence, recurrenceDay, recurrenceUntil,
    issueDate, paymentTermsDays, dueDate]);

  const totals = useMemo(() => invoiceTotals(payload as any), [payload]);
  const problem = useMemo(() => invoiceProblem(payload as any), [payload]);
  const effectiveDue = useMemo(() => dueDateFor(payload as any, issueDate), [payload, issueDate]);
  const repeats = describeRecurrence(recurrence || null, Number(recurrenceDay));

  const currency = context?.contract?.currency || 'USD';
  const asMoney = (value: number) =>
    `${currency} ${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const updateLine = (index: number, patch: Partial<LineRow>) =>
    setLines(rows => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const save = async (): Promise<string | null> => {
    if (problem) { setError(problem); return null; }
    setBusy('save');
    setError('');
    try {
      const action = savedId ? 'update' : 'create';
      const response = await apiFetch('/api/finance/invoices', {
        method: 'POST',
        body: JSON.stringify({
          action,
          invoiceId: savedId || undefined,
          contractId,
          serviceType,
          description,
          periodLabel: periodLabel || null,
          poNumber: poNumber || null,
          taxLabel: taxLabel || null,
          notes: notes || null,
          currency,
          ...payload
        })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'That invoice was not saved.');

      const id = savedId || String(body.invoice?.id || '');
      setSavedId(id);
      onSaved?.(body.invoice);
      return id;
    } catch (cause: any) {
      setError(cause?.message || 'That invoice was not saved.');
      return null;
    } finally {
      setBusy('');
    }
  };

  /** Saves, then shows the real PDF the client would receive. */
  const preview = async () => {
    const id = await save();
    if (!id) return;

    // Fetched with the operator's sign-in and shown from a local blob. An
    // iframe pointed straight at the API is requested without it, and shows
    // "Not authenticated" where the invoice should be.
    setBusy('preview');
    try {
      const url = await fetchFileUrl(
        `/api/finance/invoices?view=preview&invoiceId=${encodeURIComponent(id)}`);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(url);
    } catch (cause: any) {
      setError(cause?.message || 'The preview could not be shown.');
    } finally {
      setBusy('');
    }
  };

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  };

  const send = async () => {
    const id = await save();
    if (!id) return;

    const confirmed = await confirmInApp(
      `Send this invoice to ${context?.billTo?.companyName || 'the client'}?\n\n`
      + `${asMoney(totals.total)}, due ${effectiveDue}.`
      + (repeats ? `\n\n${repeats}. The next one goes out on its own.` : ''),
      'Send invoice'
    );
    if (!confirmed) return;

    setBusy('send');
    setError('');
    try {
      const response = await apiFetch('/api/finance/invoices', {
        method: 'POST',
        body: JSON.stringify({ action: 'send', invoiceId: id })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'That invoice was not sent.');
      onSaved?.(body);
      onClose();
    } catch (cause: any) {
      setError(cause?.message || 'That invoice was not sent.');
    } finally {
      setBusy('');
    }
  };

  const field: React.CSSProperties = {
    width: '100%', padding: '9px 11px', borderRadius: 8,
    border: '1px solid #CBD5E1', fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit'
  };
  const label: React.CSSProperties = {
    fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase',
    color: 'var(--text-muted)', display: 'block', marginBottom: 5
  };

  const onPage = layout === 'page';

  const heading = (
    <div style={{
      padding: onPage ? '0 0 16px' : '20px 26px 16px',
      borderBottom: '1px solid #E2E8F0',
      display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12
    }}>
      <div>
        <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>New invoice</h2>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          {context?.billTo?.companyName
            ? `For ${context.billTo.companyName}`
            : 'Loading the client…'}
          {context?.contract?.roleTitle ? ` · ${context.contract.roleTitle}` : ''}
        </p>
      </div>
      {!onPage && (
        <button type="button" onClick={onClose}
          style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--text-secondary)' }}>✕</button>
      )}
    </div>
  );

  const body = (
    <>
      {heading}

        {loadError ? (
          <div style={{ padding: 26 }}>
            <div role="alert" style={{ background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', borderRadius: 10, padding: 14, fontSize: 13 }}>
              {loadError}
            </div>
          </div>
        ) : (
          <div style={{ flex: 1, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 0 }}>

            {/* ── The form ─────────────────────────────────────────────── */}
            <div style={{ padding: '20px 24px', display: 'grid', gap: 18, alignContent: 'start' }}>

              <section>
                <div style={{ ...label, marginBottom: 8 }}>Billed to</div>
                <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-glass)', borderRadius: 10, padding: '12px 14px', fontSize: 12.5, lineHeight: 1.65 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{context?.billTo?.companyName || '—'}</div>
                  {context?.billTo?.address && <div style={{ color: 'var(--text-secondary)' }}>{context.billTo.address}</div>}
                  {context?.billTo?.country && <div style={{ color: 'var(--text-secondary)' }}>{context.billTo.country}</div>}
                  {context?.billTo?.email && <div style={{ color: 'var(--text-muted)' }}>{context.billTo.email}</div>}
                  <div style={{ color: 'var(--text-muted)', fontSize: 11.5, marginTop: 6 }}>
                    From the company record. Everything else on this invoice you decide.
                  </div>
                </div>
              </section>

              <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={label}>Service</label>
                  <select style={field} value={serviceType} onChange={event => setServiceType(event.target.value)}>
                    {SERVICE_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </select>
                </div>
                <div>
                  <label style={label}>Period <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>(optional)</span></label>
                  <input style={field} value={periodLabel} placeholder="December 2026"
                    onChange={event => setPeriodLabel(event.target.value)} />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={label}>What this is for</label>
                  <input style={field} value={description} placeholder="Senior Backend Engineer, December"
                    onChange={event => setDescription(event.target.value)} />
                </div>
              </section>

              <section>
                <div style={{ ...label, marginBottom: 8 }}>Lines</div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {lines.map((line, index) => (
                    <div key={line.key} style={{ display: 'grid', gridTemplateColumns: '1fr 70px 110px 28px', gap: 8, alignItems: 'center' }}>
                      <input style={field} value={line.description} placeholder="What is being billed"
                        onChange={event => updateLine(index, { description: event.target.value })} />
                      <input style={field} type="number" min={1} value={line.quantity}
                        onChange={event => updateLine(index, { quantity: event.target.value })} />
                      <input style={field} type="number" min={0} step="0.01" value={line.unitAmount} placeholder="0.00"
                        onChange={event => updateLine(index, { unitAmount: event.target.value })} />
                      <button type="button" aria-label={`Remove line ${index + 1}`}
                        disabled={lines.length <= 1}
                        onClick={() => setLines(rows => rows.filter((_, i) => i !== index))}
                        style={{ background: 'none', border: 'none', fontSize: 17, lineHeight: 1, cursor: lines.length <= 1 ? 'not-allowed' : 'pointer', color: lines.length <= 1 ? '#CBD5E1' : '#94A3B8' }}>×</button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => setLines(rows => [...rows, blankLine()])}
                  style={{ marginTop: 9, padding: '8px 14px', borderRadius: 9, border: '1px dashed #CBD5E1', background: '#FFF', color: 'var(--kongila-blue)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', width: '100%' }}>
                  + Add a line
                </button>
              </section>

              <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                <div>
                  <label style={label}>Discount</label>
                  <input style={field} type="number" min={0} step="0.01" value={discount} placeholder="0.00"
                    onChange={event => setDiscount(event.target.value)} />
                </div>
                <div>
                  <label style={label}>Tax %</label>
                  <input style={field} type="number" min={0} max={100} step="0.01" value={taxRatePct} placeholder="0"
                    onChange={event => setTaxRatePct(event.target.value)} />
                </div>
                <div>
                  <label style={label}>Tax called</label>
                  <input style={field} value={taxLabel} onChange={event => setTaxLabel(event.target.value)} />
                </div>
              </section>

              <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                <div>
                  <label style={label}>Issued</label>
                  <input style={field} type="date" value={issueDate}
                    onChange={event => setIssueDate(event.target.value)} />
                </div>
                <div>
                  <label style={label}>Terms (days)</label>
                  <input style={field} type="number" min={0} value={paymentTermsDays} disabled={Boolean(dueDate)}
                    onChange={event => setPaymentTermsDays(event.target.value)} />
                </div>
                <div>
                  <label style={label}>Or due on</label>
                  <input style={field} type="date" value={dueDate}
                    onChange={event => setDueDate(event.target.value)} />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={label}>PO number <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>(optional)</span></label>
                  <input style={field} value={poNumber} onChange={event => setPoNumber(event.target.value)} />
                </div>
              </section>

              <section>
                <div style={{ ...label, marginBottom: 8 }}>Repeat</div>
                <div style={{ display: 'grid', gridTemplateColumns: recurrence ? '1fr 1fr 1fr' : '1fr', gap: 12 }}>
                  <select style={field} value={recurrence} onChange={event => setRecurrence(event.target.value)}>
                    {RECURRENCES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  {recurrence && (
                    <>
                      <div>
                        <input style={field} type="number" min={1} max={28} value={recurrenceDay}
                          onChange={event => setRecurrenceDay(event.target.value)} />
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                          Day of the month, 1 to 28
                        </div>
                      </div>
                      <div>
                        <input style={field} type="date" value={recurrenceUntil}
                          onChange={event => setRecurrenceUntil(event.target.value)} />
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Stop after</div>
                      </div>
                    </>
                  )}
                </div>
                {repeats && (
                  <div style={{ marginTop: 8, fontSize: 12, color: '#1D4ED8', background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 8, padding: '9px 11px', lineHeight: 1.55 }}>
                    {repeats}. Each one is raised and emailed on its own, from the night it falls due.
                  </div>
                )}
              </section>

              <section>
                <label style={label}>Notes on the invoice <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>(optional)</span></label>
                <textarea style={{ ...field, resize: 'vertical', lineHeight: 1.55 }} rows={2} value={notes}
                  placeholder="Payment by transfer to the account below. Quote the invoice number."
                  onChange={event => setNotes(event.target.value)} />
              </section>
            </div>

            {/* ── The running total ────────────────────────────────────── */}
            <div style={{ padding: '20px 24px', background: 'var(--bg-secondary)', borderLeft: '1px solid var(--border-glass)' }}>
              <div style={{ position: 'sticky', top: 0 }}>
                <div style={{ ...label, marginBottom: 10 }}>This invoice</div>

                <div style={{ background: '#FFF', border: '1px solid var(--border-glass)', borderRadius: 10, padding: '14px 16px', fontSize: 13 }}>
                  {totals.lines.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>Add a line to see the total.</div>
                  ) : (
                    <>
                      {totals.lines.map((line, index) => (
                        <div key={index} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 7 }}>
                          <span style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                            {line.description}{line.quantity > 1 ? ` × ${line.quantity}` : ''}
                          </span>
                          <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{asMoney(line.amount)}</span>
                        </div>
                      ))}

                      <div style={{ borderTop: '1px solid var(--border-glass)', marginTop: 10, paddingTop: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                          <span>Subtotal</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{asMoney(totals.subtotal)}</span>
                        </div>
                        {totals.discount > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                            <span>Discount</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>−{asMoney(totals.discount)}</span>
                          </div>
                        )}
                        {totals.tax > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                            <span>{taxLabel || 'Tax'} {taxRatePct}%</span>
                            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{asMoney(totals.tax)}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 800, marginTop: 9, color: '#14213D' }}>
                          <span>Total</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{asMoney(totals.total)}</span>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 12, lineHeight: 1.7 }}>
                  <div>Due <strong>{effectiveDue}</strong></div>
                  {repeats && <div>{repeats}</div>}
                  {context?.previousInvoices?.length > 0 && (
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-glass)' }}>
                      <div style={{ fontWeight: 700, marginBottom: 5 }}>Already billed on this contract</div>
                      {context.previousInvoices.slice(0, 4).map((invoice: any) => (
                        <div key={invoice.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11.5, color: 'var(--text-muted)' }}>
                          <span>{invoice.number || 'draft'} · {invoice.status}</span>
                          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{asMoney(invoice.total)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        <div style={{ padding: '14px 26px', borderTop: '1px solid #E2E8F0', display: 'grid', gap: 10 }}>
          {error && (
            <div role="alert" style={{ background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', borderRadius: 9, padding: '10px 12px', fontSize: 12.5 }}>
              {error}
            </div>
          )}
          {!error && problem && (
            <div style={{ fontSize: 12.5, color: '#92400E' }}>{problem}</div>
          )}

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" className="btn-secondary" onClick={onClose}
              style={{ fontSize: 13, height: 36, padding: '0 16px', borderRadius: 8 }}>Cancel</button>
            <button type="button" className="btn-secondary" disabled={Boolean(problem) || Boolean(busy)}
              onClick={preview}
              style={{ fontSize: 13, height: 36, padding: '0 16px', borderRadius: 8 }}>
              {busy === 'save' || busy === 'preview' ? 'Preparing…' : 'Save and preview'}
            </button>
            <button type="button" className="btn-primary" disabled={Boolean(problem) || Boolean(busy)}
              onClick={send}
              style={{ fontSize: 13, height: 36, padding: '0 20px', borderRadius: 8 }}>
              {busy === 'send' ? 'Sending…' : 'Send to the client'}
            </button>
          </div>
        </div>
    </>
  );

  // ── On its own page: the form on the left, what the client receives on
  //    the right. The preview is the real PDF from the existing route, in
  //    an iframe, so what is on screen is what is sent.
  if (onPage) {
    return (
      <div style={{
        display: 'grid',
        gridTemplateColumns: previewUrl ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)',
        gap: 24,
        alignItems: 'start'
      }}>
        <div style={{ minWidth: 0 }}>{body}</div>

        {previewUrl && (
          <div style={{
            position: 'sticky', top: 16, height: 'calc(100vh - 120px)',
            display: 'flex', flexDirection: 'column',
            border: '1px solid #E2E8F0', borderRadius: 12, overflow: 'hidden', background: '#FFF'
          }}>
            <div style={{
              padding: '12px 16px', borderBottom: '1px solid #E2E8F0',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
            }}>
              <strong style={{ fontSize: 13 }}>What the client receives</strong>
              <span style={{ display: 'flex', gap: 10 }}>
                <a href={previewUrl} target="_blank" rel="noreferrer"
                  style={{ fontSize: 12, fontWeight: 700, color: '#1455C0' }}>
                  Open full size
                </a>
                <button type="button" onClick={closePreview}
                  style={{ background: 'none', border: 'none', fontSize: 16, cursor: 'pointer', color: 'var(--text-secondary)' }}>✕</button>
              </span>
            </div>
            <iframe title="Invoice preview" src={previewUrl} style={{ flex: 1, border: 0, width: '100%' }} />
          </div>
        )}
      </div>
    );
  }

  // ── The modal, unchanged. Finance opens it this way.
  return (
    <div className="modal-overlay" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal-content" style={{ padding: 0, maxWidth: 1020, width: '95%', maxHeight: '92vh', display: 'flex', flexDirection: 'column' }}>
        {body}
      </div>

      {previewUrl && (
        <div className="modal-overlay" style={{ zIndex: 12000 }}
          onClick={event => { if (event.target === event.currentTarget) closePreview(); }}>
          <div className="modal-content" style={{ padding: 0, maxWidth: 900, width: '94%', height: '90vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '14px 20px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>What the client receives</strong>
              <button type="button" onClick={closePreview}
                style={{ background: 'none', border: 'none', fontSize: 19, cursor: 'pointer', color: 'var(--text-secondary)' }}>✕</button>
            </div>
            <iframe title="Invoice preview" src={previewUrl} style={{ flex: 1, border: 0, width: '100%' }} />
          </div>
        </div>
      )}
    </div>
  );
}
