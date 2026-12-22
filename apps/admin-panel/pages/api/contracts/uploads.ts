import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  startContractForOffer,
  getContractUploads,
  attachContractFile,
  sendContractFile,
  approveSignedContract,
  rejectSignedContract,
  listContractsInProgress,
  listAllContracts,
  contractActivity
} from '@kongila/database';

/**
 * Contracts as uploaded documents, from the operator's side.
 *
 * GET                                     every contract still being prepared
 * GET  ?view=all                           every contract, at any stage
 * GET  ?contractId=…                      both documents on one contract
 * GET  ?contractId=…&view=activity        what has happened to it, in order
 * POST { action: 'start', offerId }        opens the flow for an accepted offer
 * POST { action: 'attach', contractId, audience, fileUrl, fileName, fileSize }
 * POST { action: 'send', contractId, audience, deadline? }
 * POST { action: 'approve', contractId, audience }
 * POST { action: 'reject', contractId, audience, reason }
 *
 * Every one of these checks the permission in the service, against the
 * contract itself, rather than trusting that the screen hid the button.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  if (req.method === 'GET') {
    const contractId = String(req.query.contractId || '');
    // ?view=all is the Contracts overview, which covers the whole lifecycle.
    // The bare GET stays as it was: the Offer Queue asks for what is still
    // being prepared and does not want executed contracts in the list.
    const view = String(req.query.view || '');
    const result = contractId
      ? view === 'activity'
        ? await contractActivity(actor, contractId)
        : await getContractUploads(actor, contractId)
      : view === 'all'
        ? await listAllContracts(actor)
        : await listContractsInProgress(actor);

    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ ...result.data, warnings: result.warnings || [] });
  }

  if (req.method === 'POST') {
    const body = (req.body || {}) as Record<string, any>;
    const audience = body.audience === 'talent' ? 'talent' : 'client';
    const contractId = String(body.contractId || '');

    const result =
      body.action === 'start'
        ? await startContractForOffer(actor, { offerId: String(body.offerId || '') })
      : body.action === 'attach'
        ? await attachContractFile(actor, {
          contractId,
          audience,
          fileUrl: String(body.fileUrl || ''),
          fileName: String(body.fileName || ''),
          fileSize: body.fileSize == null ? null : Number(body.fileSize)
        })
      : body.action === 'send'
        ? await sendContractFile(actor, {
          contractId, audience, deadline: body.deadline ? String(body.deadline) : null
        })
      : body.action === 'approve'
        ? await approveSignedContract(actor, { contractId, audience })
      : body.action === 'reject'
        ? await rejectSignedContract(actor, { contractId, audience, reason: String(body.reason || '') })
      : null;

    if (!result) {
      return res.status(400).json({ error: `"${body.action}" is not something you can do here.` });
    }
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(result.status).json({ ...result.data, warnings: result.warnings || [] });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
}
