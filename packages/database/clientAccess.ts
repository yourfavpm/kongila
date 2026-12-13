// ─────────────────────────────────────────────────────────────────────────────
// Which client users' records a client may see: everyone in their company.
//
// Invoices and contracts are addressed to the person who placed the request
// (client_id is a user id), but the account is the company. The /api/db
// snapshot already showed a client everything addressed to anyone in their
// organisation, while the finance list, the PDF, payment and dispute, and
// /api/contracts checked client_id against the caller alone. Two people at
// one company saw two different sets of invoices, and a teammate could see an
// invoice in one screen and be told "not yours" when they opened it.
//
// The company is the boundary everywhere now. A client with no organisation
// (an account mid-signup) sees only their own.
// ─────────────────────────────────────────────────────────────────────────────

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';

export async function companyClientIds(actor: Actor): Promise<string[]> {
  if (!actor || actor.kind !== 'client') return [];
  const own = String(actor.userId);
  if (!actor.organizationId) return [own];

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('client_profiles')
    .select('user_id')
    .eq('organization_id', String(actor.organizationId));

  // Fail narrow: if the company cannot be read, the caller sees their own.
  if (error) {
    console.warn('[clientAccess] company members could not be read:', error.message);
    return [own];
  }
  const ids = new Set<string>([own]);
  for (const row of data || []) if (row?.user_id) ids.add(String(row.user_id));
  return Array.from(ids);
}

/** Whether a record addressed to `clientId` belongs to the caller's company. */
export async function clientCompanyOwns(actor: Actor, clientId: unknown): Promise<boolean> {
  if (!actor || actor.kind !== 'client' || clientId == null) return false;
  if (String(clientId) === String(actor.userId)) return true;
  const ids = await companyClientIds(actor);
  return ids.includes(String(clientId));
}
