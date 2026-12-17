import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, markNotificationsRead, getSupabaseClient } from '@kongila/database';

/**
 * A user's own notifications.
 *
 * Scoped to the signed-in user in the query, not in the browser. The talent
 * panel used to receive the whole notifications array and apply no filter, so
 * every candidate saw every user's notifications — including clients' and
 * other candidates'.
 */
/**
 * module_type, as the notifications screen names it.
 *
 * module_type is what the notification service writes. The screen's tabs and
 * icons are keyed on these labels. Anything unrecognised is System, which is
 * a real category with an icon rather than a blank.
 */
const CATEGORY_FOR_MODULE: Record<string, string> = {
  requests: 'Requests',
  matches: 'Matches',
  offers: 'Matches',
  interviews: 'Interviews',
  contracts: 'Contracts',
  finance: 'Billing',
  billing: 'Billing',
  messages: 'Messages',
  vetting: 'System',
  account: 'System'
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });

  const supabase = getSupabaseClient();

  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', actor.userId)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) return res.status(500).json({ error: error.message });

    const notifications = (data || []).map((n: any) => ({
      id: n.id,
      userId: n.user_id,
      title: n.title,
      message: n.message,
      module: n.module_type,
      // The notifications screen filters on `category` and picks its icon
      // from it, and nothing here ever sent one. Every category tab —
      // Requests, Matches, Interviews, Contracts, Billing, Messages —
      // therefore matched nothing and came back empty, and every row fell
      // through to the default icon. The column is module_type; the screen's
      // vocabulary is these labels, so they are translated here rather than
      // in the browser, where two portals would each need their own copy.
      category: CATEGORY_FOR_MODULE[String(n.module_type || '')] || 'System',
      // Links a notification back to the record it is about, so opening it
      // can land on that interview or that invoice rather than on the top of
      // the section. The column does not exist on every environment — notify
      // retries its insert without it — so this is undefined, not missing.
      sourceRecordId: n.source_record_id ?? null,
      read: Boolean(n.read),
      createdAt: n.created_at
    }));

    return res.status(200).json({
      notifications,
      unread: notifications.filter((n: any) => !n.read).length
    });
  }

  if (req.method === 'POST') {
    // Marking read is scoped to the caller, so nobody can clear another
    // person's notifications by sending their ids.
    const { notificationIds } = req.body || {};
    const result = await markNotificationsRead(actor.userId, notificationIds);
    if (!result.ok) return res.status(500).json({ error: result.error });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
