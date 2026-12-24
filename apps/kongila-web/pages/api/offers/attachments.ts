import type { NextApiRequest, NextApiResponse } from 'next';
import {
  getRequestUser,
  requireClientPermission,
  listOfferAttachments,
  attachOfferFile,
  removeOfferAttachment
} from '@kongila/database';

/**
 * Supporting documents on an offer.
 *
 * GET    ?offerId=…                        the documents on it
 * POST   { offerId, fileUrl, fileName, … } record one against the offer
 * DELETE { offerId, attachmentId }         take one off
 *
 * The file itself goes to storage through /api/uploads, which hands back a
 * signed URL for one upload to one path built from the verified session. This
 * route only records that the resulting file belongs to this offer, and the
 * service checks the caller is entitled to the offer before it does.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const body = (req.body || {}) as Record<string, any>;
  const offerId = String(req.query.offerId || body.offerId || '');
  if (!offerId) return res.status(400).json({ error: 'Which offer?' });

  if (req.method === 'GET') {
    const refused = requireClientPermission(actor, 'view:offers');
    if (refused) return res.status(refused.status).json({ error: refused.error });

    const listed = await listOfferAttachments(actor, offerId);
    if (!listed.ok) return res.status(listed.status).json({ error: listed.error });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({
      attachments: listed.data!.attachments,
      warnings: listed.warnings || []
    });
  }

  const refused = requireClientPermission(actor, 'offers.create');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  if (req.method === 'POST') {
    const added = await attachOfferFile(actor, {
      offerId,
      fileUrl: String(body.fileUrl || ''),
      fileName: String(body.fileName || ''),
      fileSize: body.fileSize == null ? null : Number(body.fileSize),
      contentType: body.contentType || null
    });
    if (!added.ok) return res.status(added.status).json({ error: added.error });
    return res.status(added.status).json({ attachment: added.data!.attachment });
  }

  if (req.method === 'DELETE') {
    const removed = await removeOfferAttachment(actor, {
      offerId,
      attachmentId: String(body.attachmentId || '')
    });
    if (!removed.ok) return res.status(removed.status).json({ error: removed.error });
    return res.status(200).json({ ok: true });
  }

  res.setHeader('Allow', 'GET, POST, DELETE');
  return res.status(405).json({ error: 'Method not allowed' });
}
