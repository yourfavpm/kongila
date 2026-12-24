import type { NextApiRequest, NextApiResponse } from 'next';
import { getRequestUser, requirePermission } from '@kongila/database';
import { emailIsConfigured } from '@kongila/notifications';
import { generateMeetingLink } from '@kongila/database';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = await getRequestUser(req);
  if (!actor) return res.status(401).json({ error: 'Not authenticated' });
  const refused = requirePermission(actor, 'view:settings');
  if (refused) return res.status(refused.status).json({ error: refused.error });

  const meetingLink = generateMeetingLink('settings-status-check');
  const jitsiHost = meetingLink ? new URL(meetingLink).origin : null;
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json({
    email: {
      configured: emailIsConfigured(),
      sender: process.env.RESEND_FROM || null,
      healthCheck: 'unavailable'
    },
    video: {
      provider: 'Jitsi Meet',
      configured: Boolean(jitsiHost),
      host: jitsiHost,
      roomLinks: Boolean(meetingLink),
      participationEvents: false,
      healthCheck: 'unavailable'
    }
  });
}
