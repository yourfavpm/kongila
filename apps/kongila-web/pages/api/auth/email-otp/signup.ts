import type { NextApiRequest, NextApiResponse } from 'next';
import { createAccountWithEmailOtp } from '../../../../lib/emailOtpService';
import { getSetting } from '@kongila/database';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const role = String(req.body?.role || '').toLowerCase();
  if (role === 'talent' || role === 'client') {
    const flags = await getSetting<Record<string, boolean>>('feature_flags');
    const key = role === 'talent' ? 'talent_registration' : 'client_registration';
    if (flags?.[key] === false) {
      return res.status(403).json({ error: `New ${role} registrations are currently paused. Contact Kongila support for assistance.` });
    }
  }

  const result = await createAccountWithEmailOtp({
    email: req.body?.email,
    code: req.body?.code,
    password: req.body?.password,
    role: req.body?.role,
    name: req.body?.name,
    companyName: req.body?.companyName
  });
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(201).json({ ok: true, userId: result.userId });
}
