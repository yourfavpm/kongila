// ─────────────────────────────────────────────────────────────────────────────
// Deleting an account, and everything about the person.
//
// Accounts used to be suspended and never deleted. A super admin can now
// delete any client, candidate or operator. The records go in one database
// transaction (public.delete_account, migration 2026-12-03), then the files
// they uploaded, then their login. What goes with each kind of account, and
// what is handed on to a company's other members, is set out in that
// migration.
//
// Guarded three ways: only a super admin, never yourself, and only after
// typing the person's email exactly, because nothing brings an account back.
// ─────────────────────────────────────────────────────────────────────────────

import { getSupabaseClient } from './index';
import type { RequestActor as Actor } from './scope';
import { recordAudit } from './audit';
import { parseStorageUrl } from './storagePaths';
import { resolveRole } from '@kongila/auth';

export interface AccountDeletionResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
  warnings?: string[];
}

function fail(status: number, error: string): AccountDeletionResult {
  return { ok: false, status, error };
}

/** Folders a person's own uploads live in, by upload kind (uploadService). */
function ownFolders(userId: string, talentIds: string[]): Array<{ bucket: string; prefix: string }> {
  const ids = Array.from(new Set([userId, ...talentIds]));
  return [
    ...ids.map(id => ({ bucket: 'documents', prefix: id })),
    { bucket: 'profile-assets', prefix: `avatars/${userId}` },
    { bucket: 'message-attachments', prefix: userId },
    ...ids.map(id => ({ bucket: 'contract-files', prefix: `signed/${id}` }))
  ];
}

export async function deleteAccount(
  actor: Actor,
  input: { userId?: string; confirmEmail?: string }
): Promise<AccountDeletionResult> {
  if (!actor) return fail(401, 'Not authenticated.');
  const held = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (actor.kind !== 'admin' || resolveRole(actor.role) !== 'super_admin' || !held.includes('users.manage')) {
    return fail(403, 'Only a super admin can delete an account.');
  }

  const userId = String(input.userId || '').trim();
  if (!userId) return fail(400, 'Which account?');
  if (userId === String(actor.userId)) return fail(409, 'You cannot delete your own account.');

  const supabase = getSupabaseClient();
  const { data: target, error: targetError } = await supabase
    .from('users').select('id, email, role, name').eq('id', userId).maybeSingle();
  if (targetError) return fail(500, `The account could not be read: ${targetError.message}`);
  if (!target) return fail(404, 'That account does not exist.');

  // The email typed back, exactly. A misclick on the wrong row of a list
  // should not be able to remove a company.
  const typed = String(input.confirmEmail || '').trim().toLowerCase();
  if (!target.email || typed !== String(target.email).trim().toLowerCase()) {
    return fail(422, 'Type the account\'s email address exactly to confirm.');
  }

  const { data: talentRows } = await supabase
    .from('talent_profiles').select('id').eq('user_id', userId);
  const talentIds = (talentRows || []).map((row: any) => String(row.id));

  // ── The records, in one transaction ─────────────────────────────────────
  const { data: result, error: rpcError } = await supabase.rpc('delete_account', { p_user_id: userId });
  if (rpcError) {
    if (/delete_account/.test(rpcError.message) && /does not exist|schema cache/i.test(rpcError.message)) {
      return fail(503, 'Account deletion is not set up on this database yet. Run the 2026-12-03 account deletion migration.');
    }
    return fail(409, `Nothing was deleted: ${rpcError.message}`);
  }

  const warnings: string[] = [];

  // ── The files ───────────────────────────────────────────────────────────
  // Every link the records held, plus everything in the person's own upload
  // folders, which also catches files that were uploaded and never saved.
  const byBucket = new Map<string, Set<string>>();
  const add = (bucket: string, path: string) => {
    if (!byBucket.has(bucket)) byBucket.set(bucket, new Set());
    byBucket.get(bucket)!.add(path);
  };
  for (const url of (result?.files || []) as string[]) {
    const parsed = parseStorageUrl(url);
    if (parsed) add(parsed.bucket, parsed.path);
  }
  for (const folder of ownFolders(userId, talentIds)) {
    const { data: listed, error: listError } = await supabase.storage
      .from(folder.bucket).list(folder.prefix, { limit: 1000 });
    if (listError) continue; // a bucket that does not exist has nothing to remove
    for (const item of listed || []) {
      if (item?.name && item.id) add(folder.bucket, `${folder.prefix}/${item.name}`);
    }
  }
  let filesRemoved = 0;
  for (const [bucket, paths] of byBucket) {
    const list = Array.from(paths);
    const { data: removed, error: removeError } = await supabase.storage.from(bucket).remove(list);
    if (removeError) warnings.push(`Some files in ${bucket} were not removed: ${removeError.message}`);
    filesRemoved += (removed || []).length;
  }

  // ── The login ───────────────────────────────────────────────────────────
  const { error: authError } = await supabase.auth.admin.deleteUser(userId);
  if (authError && !/not found/i.test(authError.message)) {
    warnings.push(`The records and files are gone, but the login could not be removed: ${authError.message}. `
      + 'Delete it in Supabase under Authentication > Users.');
  }

  // Recorded without the person's name or email: the point is that they are gone.
  await recordAudit(actor, {
    action: 'Delete Account',
    details: `Deleted a ${result?.kind || 'user'} account and everything linked to it`
      + (result?.companyRemoved ? ', including their company' : '')
      + (result?.companyHandedTo ? '; company records handed to another member' : '')
      + `. ${result?.contracts || 0} contracts, ${result?.invoices || 0} invoices, ${filesRemoved} files.`,
    entityType: 'user',
    entityId: userId
  });

  return {
    ok: true,
    status: 200,
    data: {
      userId,
      kind: result?.kind,
      companyRemoved: Boolean(result?.companyRemoved),
      companyHandedTo: result?.companyHandedTo || null,
      contracts: result?.contracts || 0,
      invoices: result?.invoices || 0,
      rowsRemoved: result?.rowsRemoved || 0,
      filesRemoved
    },
    warnings
  };
}
