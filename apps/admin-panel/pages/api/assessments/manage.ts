import type { NextApiRequest, NextApiResponse } from 'next';
import {
  requirePermission, getRequestUser,
  duplicateAssessment, deleteAssessment, assessmentReadiness,
  saveCategory, archiveCategory, saveQuestion, archiveQuestion, cancelAssignment
} from '@kongila/database';

/**
 * The remaining authoring actions, each named rather than inferred from a
 * request body shape.
 *
 * The old route switched on `body.entity` and `body.type` with the branches
 * for assessments, categories, questions, assignments, submissions and
 * grading all in one handler, several of them dead. An explicit action is
 * harder to reach by accident.
 *
 * POST { action, ... }
 *   duplicate         { id }
 *   delete            { id }                       refused if anything was sat
 *   readiness         { id }                       read-only
 *   save-category     { id?, name, ... }
 *   archive-category  { id, archived }
 *   save-question     { id?, category_id, type, question_text, ... }
 *   archive-question  { id, archived }
 *   cancel-assignment { id, reason? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const body = (req.body || {}) as Record<string, any>;
  const action = String(body.action || '');

  // Withdrawing an assignment is an assigning action, not an authoring one:
  // whoever may assign an assessment may stand one down.
  const permission = action === 'cancel-assignment' ? 'talent.assess' : 'assessments.author';
  const refused = requirePermission(actor, permission);
  if (refused) return res.status(refused.status).json({ error: refused.error });

  let result;
  switch (action) {
    case 'duplicate':         result = await duplicateAssessment(actor, body.id); break;
    case 'delete':            result = await deleteAssessment(actor, body.id); break;
    case 'readiness':         result = await assessmentReadiness(actor, body.id); break;
    case 'save-category':     result = await saveCategory(actor, body); break;
    case 'archive-category':  result = await archiveCategory(actor, body.id, body.archived === true); break;
    case 'save-question':     result = await saveQuestion(actor, body); break;
    case 'archive-question':  result = await archiveQuestion(actor, body.id, body.archived === true); break;
    case 'cancel-assignment': result = await cancelAssignment(actor, body.id, body.reason); break;
    default:
      return res.status(400).json({ error: `Unknown action "${action}".` });
  }

  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(result.status).json(result.data);
}
