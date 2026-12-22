import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, getContractUploads, submitSignedContract, requireClientPermission } from '@kongila/database';

/**
 * A party's own contract: reading it, and returning it signed.
 *
 * GET  ?contractId=…                           their document and where it has got to
 * POST { contractId, fileUrl, fileName, fileSize }  their signed copy
 *
 * The service decides which document this caller is entitled to and refuses
 * to let an operator upload on a party's behalf, because the file is the
 * evidence that the party agreed.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  if (req.method === 'GET') {
    const refused = requireClientPermission(actor, 'view:contracts');
    if (refused) return res.status(refused.status).json({ error: refused.error });
    const result = await getContractUploads(actor, String(req.query.contractId || ''));
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ ...result.data, warnings: result.warnings || [] });
  }

  if (req.method === 'POST') {
    const body = (req.body || {}) as Record<string, any>;
    // A colleague's access level on this company account. The value has been
    // written to client_profiles since team invitations existed and read by
    // nothing, so until now a member invited as View Only could do this.
    // No-ops for an operator and for a candidate, who are governed elsewhere.
    const refused = requireClientPermission(actor, 'contracts.sign');
    if (refused) return res.status(refused.status).json({ error: refused.error });

    const result = await submitSignedContract(actor, {
      contractId: String(body.contractId || ''),
      fileUrl: String(body.fileUrl || ''),
      fileName: String(body.fileName || ''),
      fileSize: body.fileSize == null ? null : Number(body.fileSize)
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ ...result.data, warnings: result.warnings || [] });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
}
