import type { NextApiRequest, NextApiResponse } from 'next';
import {
  requirePermission,
  getRequestUser,
  decideOffer,
  withdrawOffer,
  offerHistory
} from '@kongila/database';

/**
 * Operations approving, returning, declining, dispatching or withdrawing an
 * offer.
 *
 * Kongila is the employer of record, so the commercial terms are Kongila's
 * to approve before a candidate ever sees them.
 *
 * Approval and dispatch used to be one action. They are two, and this route
 * enforces that: `send` is refused on an offer that has not been approved,
 * and refused again if the terms have moved since the approval. The reason
 * is not pedantry. Without it, `approved_by` and `approved_at` were never
 * written, so nothing in the system recorded that a human had agreed to the
 * terms a candidate was sent.
 *
 * The rules, the transition table and the terms fingerprint live in
 * @kongila/workflows and @kongila/database. This route reads the request and
 * returns the answer.
 */

const DECISIONS = new Set(['approve', 'send', 'request_revision', 'decline']);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  if (actor.kind !== 'admin') {
    console.warn(`[offers/decide] refused ${actor.kind} ${actor.userId}`);
    return res.status(403).json({ error: 'Not authorised' });
  }

  // ── The offer's history ───────────────────────────────────────────────
  if (req.method === 'GET') {
    const viewRefusal = requirePermission(actor, 'view:offers');
    if (viewRefusal) return res.status(viewRefusal.status).json({ error: viewRefusal.error });

    const history = await offerHistory(actor, String(req.query.offerId || ''));
    if (!history.ok) return res.status(history.status).json({ error: history.error });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ events: history.data!.events, warnings: history.warnings || [] });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // What this operator may do, checked against the permission the super
  // admin granted the role rather than against the role's name. Hiding a
  // tab is not access control; this is where the refusal happens.
  const refused = requirePermission(actor, 'offers.approve');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const { offerId, action, note, internalNote, reason, responseDays } = req.body || {};

  if (!offerId) return res.status(400).json({ error: 'Which offer?' });

  if (String(action) === 'withdraw') {
    const pulled = await withdrawOffer(actor, {
      offerId: String(offerId),
      reason: reason || note || null
    });
    if (!pulled.ok) return res.status(pulled.status).json({ error: pulled.error });
    return res.status(200).json({
      ok: true,
      offer: pulled.data!.offer,
      to: 'withdrawn',
      warnings: pulled.warnings || []
    });
  }

  if (!DECISIONS.has(String(action))) {
    return res.status(400).json({
      error: 'offerId and an action of approve, send, request_revision, decline or withdraw are required'
    });
  }

  const decided = await decideOffer(actor, {
    offerId: String(offerId),
    decision: String(action) as any,
    note: note ?? null,
    internalNote: internalNote ?? null,
    responseDays: responseDays ?? null
  });

  if (!decided.ok) return res.status(decided.status).json({ error: decided.error });

  return res.status(200).json({
    ok: true,
    offer: decided.data!.offer,
    from: decided.data!.from,
    to: decided.data!.to,
    respondBy: decided.data!.respondBy || null,
    warnings: decided.warnings || []
  });
}
