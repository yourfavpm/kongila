import type { NextApiRequest, NextApiResponse } from 'next';
import { clientIpFrom } from '@kongila/database';
import { sendEmailOtp } from '../../../../lib/emailOtpService';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const result = await sendEmailOtp({
    email: req.body?.email,
    purpose: req.body?.purpose,
    // Not the raw header: anyone can send X-Real-IP, and a new made-up value
    // per request walked straight past the per-IP limit.
    ipAddress: clientIpFrom(req) || 'unknown'
  });
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(200).json({ ok: true, message: result.message });
}
