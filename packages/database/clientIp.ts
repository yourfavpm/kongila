// ─────────────────────────────────────────────────────────────────────────────
// The caller's IP address, without believing what the caller says it is.
//
// X-Real-IP and X-Forwarded-For are ordinary request headers. Anyone can send
// them, so reading them unconditionally meant the per-IP limit on login codes
// could be dodged by sending a different made-up address with every request,
// and the IP recorded as signing evidence was whatever the signer typed.
//
// They are believed only when the request came straight from a proxy we run:
// on the VPS that is nginx on the same machine, so the direct peer is the
// loopback address. Any other peer is the client itself, and its socket
// address is the answer. More proxy addresses can be listed in
// TRUSTED_PROXY_IPS (comma separated) if the deployment changes. On Vercel
// (staging) the platform's edge is the proxy, and it rewrites the headers.
//
// Behind a trusted proxy, X-Real-IP is used (nginx sets it to the address it
// saw, overwriting anything the client sent). Failing that, the LAST entry of
// X-Forwarded-For, which is the one our proxy appended; the first entry is
// whatever the client claimed.
//
// Pure, so it can be tested without a server.
// ─────────────────────────────────────────────────────────────────────────────

function normalise(address: string): string {
  const trimmed = address.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

function isLoopback(address: string): boolean {
  const a = normalise(address);
  return a === '::1' || a.startsWith('127.');
}

export function clientIpFrom(
  req: { headers?: Record<string, any>; socket?: { remoteAddress?: string | null } } | null | undefined,
  trustedProxies: string[] = String(
    (typeof process !== 'undefined' && process.env?.TRUSTED_PROXY_IPS) || ''
  ).split(',').map(s => s.trim()).filter(Boolean),
  // On Vercel (staging) every request comes through Vercel's edge, which
  // overwrites X-Real-IP and X-Forwarded-For with the address it saw, and the
  // socket peer is Vercel's own internal address. Without this, every visitor
  // to staging shared one rate-limit bucket.
  behindVercel: boolean = typeof process !== 'undefined' && Boolean(process.env?.VERCEL)
): string | null {
  const peer = req?.socket?.remoteAddress ? normalise(String(req.socket.remoteAddress)) : null;
  const viaOurProxy = behindVercel
    || Boolean(peer && (isLoopback(peer) || trustedProxies.map(normalise).includes(peer)));

  if (!viaOurProxy) return peer;

  const real = req?.headers?.['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return normalise(real);

  const forwarded = req?.headers?.['x-forwarded-for'];
  const list = Array.isArray(forwarded) ? forwarded.join(',') : typeof forwarded === 'string' ? forwarded : '';
  const entries = list.split(',').map(s => s.trim()).filter(Boolean);
  if (entries.length > 0) return normalise(entries[entries.length - 1]);

  return peer;
}
