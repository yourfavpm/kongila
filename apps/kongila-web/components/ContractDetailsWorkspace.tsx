import React, { useState } from 'react';
import { apiFetch } from '../lib/apiFetch';
import ContractSigningPanel from './ContractSigningPanel';

type Props = {
  contract: any;
  audience: 'client' | 'talent';
  onBack: () => void;
  onReturned?: () => void;
  invoices?: any[];
};

const labelForStatus = (value: unknown) => {
  const status = String(value || '').toLowerCase().replace(/\s+/g, '_');
  const labels: Record<string, string> = {
    pending_signatures: 'Contract in progress', client_signed: 'Client document submitted',
    talent_signed: 'Talent document submitted', fully_signed: 'Documents approved · awaiting activation',
    signed: 'Documents approved · awaiting activation', active: 'Active', completed: 'Completed',
    terminated: 'Terminated', ended: 'Completed', pending: 'Contract in progress'
  };
  return labels[status] || 'Contract in progress';
};
const labelForDocument = (value: unknown) => ({
  not_issued: 'Not issued', sent: 'Awaiting executed document', returned: 'Submitted for approval',
  rejected: 'Changes requested', approved: 'Document approved'
} as Record<string, string>)[String(value || '').toLowerCase()] || 'Status unavailable';

export default function ContractDetailsWorkspace({ contract, audience, onBack, onReturned, invoices = [] }: Props) {
  const [invoiceError, setInvoiceError] = useState('');
  const [invoiceBusy, setInvoiceBusy] = useState('');
  if (!contract) return null;

  const get = (...values: any[]) => values.find(value => value !== undefined && value !== null && value !== '');
  const compensation = audience === 'client'
    ? get(Number(contract.clientMonthlyFeeUsd) > 0 ? contract.clientMonthlyFeeUsd : null, Number(contract.client_monthly_fee_usd) > 0 ? contract.client_monthly_fee_usd : null, Number(contract.placementFeeUsd) > 0 ? `Placement fee: ${contract.currency || 'USD'} ${Number(contract.placementFeeUsd).toLocaleString()}` : null)
    : get(contract.rateAmount, contract.salary, contract.monthly_rate_usd);
  const money = typeof compensation === 'number' || (typeof compensation === 'string' && /^\d+(\.\d+)?$/.test(compensation))
    ? `${contract.currency || 'USD'} ${Number(compensation).toLocaleString()}${contract.rateType || contract.rate_type ? ` / ${contract.rateType || contract.rate_type}` : ''}`
    : compensation;
  const relatedInvoices = audience === 'client'
    ? invoices.filter((invoice: any) => String(invoice.contractId || invoice.contract_id || '') === String(contract.id) && String(invoice.status || '').toLowerCase() !== 'draft')
    : [];

  const downloadInvoice = async (invoice: any) => {
    setInvoiceBusy(String(invoice.id));
    setInvoiceError('');
    try {
      const response = await apiFetch(`/api/finance/pdf?invoiceId=${encodeURIComponent(String(invoice.id))}`);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'The invoice could not be downloaded.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${invoice.invoiceNumber || 'Kongila-invoice'}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error: any) {
      setInvoiceError(error?.message || 'The invoice could not be downloaded.');
    } finally {
      setInvoiceBusy('');
    }
  };

  const date = (value: any) => value ? new Date(value).toLocaleDateString() : null;
  const workflow = contract.workflow;
  const facts = [
    ['Service', get(contract.serviceType, contract.service_type)],
    ['Compensation', money],
    ['Start date', date(get(contract.startDate, contract.start_date))],
    ['End date', date(get(contract.endDate, contract.end_date))],
    ['Payment frequency', get(contract.paymentPeriod, contract.payment_period)],
    ['Duration', get(contract.duration, contract.contractDuration, contract.contract_duration)]
  ].filter((fact) => fact[1] !== undefined && fact[1] !== null && fact[1] !== '');

  return <main style={{ width: '100%', maxWidth: 1320, margin: '0 auto', padding: '24px clamp(16px, 3vw, 40px)', color: '#14213D' }}>
    <button type="button" onClick={onBack} style={{ border: 0, background: 'transparent', color: '#1455C0', fontWeight: 750, cursor: 'pointer', padding: 0 }}>← Back to Contracts</button>
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, flexWrap: 'wrap', margin: '20px 0 24px' }}>
      <div><h1 style={{ margin: 0, fontSize: 28, letterSpacing: '-.03em' }}>{get(contract.roleTitle, contract.role_title, contract.role, 'Engagement contract')}</h1>
        <p style={{ margin: '7px 0 0', color: '#64748B' }}>{audience === 'client' ? get(contract.talentName, contract.talent_name, 'Talent engagement') : get(contract.clientName, contract.client_name, 'Kongila engagement')} · {get(contract.serviceType, contract.service_type, 'Service')}</p></div>
      <span style={{ borderRadius: 999, padding: '8px 12px', background: String(contract.status).toLowerCase() === 'active' ? '#E8F4EC' : '#EFF6FF', color: String(contract.status).toLowerCase() === 'active' ? '#28613A' : '#1455C0', fontWeight: 750, fontSize: 13 }}>{labelForStatus(contract.status)}</span>
    </header>

    <section aria-label="Contract overview" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 12, marginBottom: 22 }}>
      {facts.map(([label, value]) => <div key={String(label)} style={{ borderBottom: '1px solid #DDE4EC', padding: '12px 4px' }}><div style={{ color: '#64748B', fontSize: 12 }}>{label}</div><strong style={{ display: 'block', marginTop: 5, lineHeight: 1.4 }}>{value}</strong></div>)}
    </section>

    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 18 }}>
      <ContractSigningPanel contractId={String(contract.id)} roleTitle={get(contract.roleTitle, contract.role_title, contract.role)} isEngagementActive={String(contract.status || '').toLowerCase() === 'active'} onReturned={onReturned} />
      <section aria-labelledby="contract-progress" style={{ border: '1px solid #DCE4EF', borderRadius: 14, padding: 20, background: '#fff' }}>
        <h2 id="contract-progress" style={{ margin: 0, fontSize: 17 }}>Contract progress</h2>
        {!workflow?.available ? <p role="status" style={{ color: '#7A5B13', fontSize: 13, marginBottom: 0 }}>Document status is temporarily unavailable. Retry this workspace shortly.</p> : <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 12, marginTop: 14 }}>
            <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 13 }}><div style={{ color: '#64748B', fontSize: 12 }}>Your document</div><strong style={{ display: 'block', marginTop: 5 }}>{labelForDocument(workflow.ownDocumentStatus)}</strong></div>
            <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 13 }}><div style={{ color: '#64748B', fontSize: 12 }}>{audience === 'client' ? 'Talent document' : 'Client document'}</div><strong style={{ display: 'block', marginTop: 5 }}>{labelForDocument(workflow.otherDocumentStatus)}</strong></div>
          </div>
          {workflow.ownRejectionReason && <p role="alert" style={{ color: '#9F2D2D', background: '#FEF2F2', borderRadius: 9, padding: 12, fontSize: 13 }}>Changes requested: {workflow.ownRejectionReason}</p>}
          {String(contract.status || '').toLowerCase() === 'active' && <p role="status" style={{ color: '#28613A', background: '#E8F4EC', borderRadius: 9, padding: 12, fontSize: 13, fontWeight: 700 }}>Your engagement is now active.</p>}
          <ol style={{ margin: '14px 0 0', paddingLeft: 20, color: '#475569', fontSize: 13, lineHeight: 1.9 }}>
            {workflow.ownIssuedAt && <li>Your contract issued · {new Date(workflow.ownIssuedAt).toLocaleString()}</li>}
            {workflow.ownReturnedAt && <li>Your executed document submitted · {new Date(workflow.ownReturnedAt).toLocaleString()}</li>}
            {workflow.ownApprovedAt && <li>Your document approved · {new Date(workflow.ownApprovedAt).toLocaleString()}</li>}
            {workflow.otherApprovedAt && <li>{audience === 'client' ? 'Talent' : 'Client'} document approved · {new Date(workflow.otherApprovedAt).toLocaleString()}</li>}
            {relatedInvoices.map((invoice: any) => <li key={invoice.id}>Invoice generated · {invoice.issuedAt ? new Date(invoice.issuedAt).toLocaleString() : 'date unavailable'} · {invoice.invoiceNumber || 'Invoice'}</li>)}
            {String(contract.status || '').toLowerCase() === 'active' && <li>Engagement activated · date not provided</li>}
            {!workflow.ownIssuedAt && !workflow.ownReturnedAt && !workflow.ownApprovedAt && !workflow.otherApprovedAt && relatedInvoices.length === 0 && <li>No contract activity has been recorded yet.</li>}
          </ol>
        </>}
      </section>
      {relatedInvoices.length > 0 && <section aria-labelledby="engagement-invoices" style={{ border: '1px solid #DCE4EF', borderRadius: 14, padding: 20, background: '#fff' }}>
        <h2 id="engagement-invoices" style={{ margin: 0, fontSize: 17 }}>Invoices for this engagement</h2>
        <p style={{ margin: '6px 0 12px', color: '#64748B', fontSize: 13 }}>Invoices generated by Kongila for this contract.</p>
        {invoiceError && <p role="alert" style={{ color: '#9F2D2D' }}>{invoiceError}</p>}
        <div style={{ display: 'grid', gap: 10 }}>{relatedInvoices.map((invoice: any) => <div key={invoice.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', borderTop: '1px solid #E7ECF2', paddingTop: 12 }}>
          <div><strong>{invoice.invoiceNumber || 'Invoice'}</strong><div style={{ marginTop: 4, color: '#64748B', fontSize: 13 }}>{invoice.currency || 'USD'} {Number(invoice.totalUsd ?? invoice.amount ?? 0).toLocaleString()} · {String(invoice.status || 'Issued').replace(/_/g, ' ')}{date(invoice.issuedAt) ? ` · issued ${date(invoice.issuedAt)}` : ''}</div></div>
          <button type="button" disabled={invoiceBusy === String(invoice.id)} onClick={() => void downloadInvoice(invoice)} style={{ border: '1px solid #CBD7E5', borderRadius: 8, background: '#fff', padding: '9px 13px', color: '#1455C0', fontWeight: 700, cursor: 'pointer' }}>{invoiceBusy === String(invoice.id) ? 'Preparing…' : 'Download invoice'}</button>
        </div>)}</div>
      </section>}
    </div>
  </main>;
}
