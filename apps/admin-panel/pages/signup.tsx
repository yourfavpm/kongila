import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/router';

import { supabase } from '../lib/supabaseClient';
import { apiFetch } from '../lib/apiFetch';

/**
 * Where an invited operator creates their account.
 *
 * There was no such page. Inviting an operator minted a Supabase link —
 * supabase.auth.admin.generateLink({ type: 'invite' }) — which points at
 * Supabase's own verify endpoint and reaches this portal only if the redirect
 * is on the project's allow-list and its Site URL is set. On the production
 * project they were not, so invited operators landed on a Supabase page and
 * could go no further.
 *
 * The invitation now links here. The address comes from the signed token and
 * cannot be edited, the role comes from the invitation row on the server, and
 * the account is created only when this page is completed — so an invitation
 * that is never accepted leaves nothing behind.
 *
 * No separate email verification step. The token arrived in that inbox, so
 * holding it is the proof; asking for a code as well would only check the
 * same fact twice.
 */
export default function OperatorSignupPage() {
  const router = useRouter();

  const [checking, setChecking] = useState(true);
  const [invite, setInvite] = useState<{
    email: string;
    name: string;
    roleLabel: string;
    roleDescription: string;
  } | null>(null);
  const [linkError, setLinkError] = useState('');

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const token = typeof router.query.invite === 'string' ? router.query.invite : '';

  useEffect(() => {
    if (!router.isReady) return;

    if (!token) {
      setLinkError('This page needs an invitation link. Ask your administrator to send you one.');
      setChecking(false);
      return;
    }

    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/api/account/verify-invite', {
          method: 'POST',
          body: JSON.stringify({ token })
        });
        const body = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setLinkError(body?.error || 'This invitation link is not valid.');
          return;
        }
        setInvite({
          email: body.email,
          name: body.name || '',
          roleLabel: body.roleLabel,
          roleDescription: body.roleDescription || ''
        });
        setName(body.name || '');
      } catch {
        if (active) setLinkError('We could not check that invitation. Try again in a moment.');
      } finally {
        if (active) setChecking(false);
      }
    })();

    return () => { active = false; };
  }, [router.isReady, token]);

  const submit = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    if (!invite) return;

    setError('');
    if (password.length < 10) {
      setError('Use at least 10 characters. This account can see every client and candidate on the platform.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      // The account is created server-side, with the role from the
      // invitation row. The browser deliberately does not call
      // supabase.auth.signUp: that returns no session while the project has
      // "Confirm email" on, and a flow that depends on a project setting is
      // what sent invited operators to a Supabase page to begin with.
      //
      // The address is not sent. It comes off the signed token on the server.
      const res = await apiFetch('/api/account/provision-operator', {
        method: 'POST',
        body: JSON.stringify({ token, password, name: name.trim() })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'Your account could not be set up.');

      // Straight in, with the password they just chose.
      const signIn = await supabase.auth.signInWithPassword({
        email: body.email || invite.email,
        password
      });
      if (signIn.error) {
        // The account exists either way; only the sign-in failed.
        setError('Your account is ready, but we could not sign you in. Use the sign-in page.');
        setTimeout(() => { void router.replace('/'); }, 2200);
        return;
      }

      setDone(true);
      setTimeout(() => { void router.replace('/'); }, 1600);
    } catch (err: any) {
      setError(err?.message || 'Something went wrong setting up your account.');
    } finally {
      setBusy(false);
    }
  }, [invite, name, password, confirmPassword, token, router]);

  return (
    <div style={shell}>
      <div style={card}>
        <div style={{ marginBottom: 26 }}>
          <div style={brand}>KONGILA</div>
          <div style={{ fontSize: 12, color: '#7B8AA8', letterSpacing: '0.14em' }}>ADMIN PORTAL</div>
        </div>

        {checking && <p style={muted}>Checking your invitation…</p>}

        {!checking && linkError && (
          <>
            <h1 style={heading}>This invitation cannot be used</h1>
            <p style={muted}>{linkError}</p>
            <button type="button" onClick={() => router.replace('/')} style={secondary}>
              Go to sign in
            </button>
          </>
        )}

        {!checking && invite && done && (
          <>
            <h1 style={heading}>You&rsquo;re set up</h1>
            <p style={muted}>
              Your account is ready as {invite.roleLabel}. Taking you to the portal…
            </p>
          </>
        )}

        {!checking && invite && !done && (
          <>
            <h1 style={heading}>Set up your account</h1>
            <p style={{ ...muted, marginBottom: 22 }}>
              You have been invited to the Kongila admin portal as <strong style={{ color: '#E8EDFF' }}>{invite.roleLabel}</strong>.
              {invite.roleDescription ? ` ${invite.roleDescription}` : ''}
            </p>

            <form onSubmit={submit}>
              <label style={label} htmlFor="signup-email">Email</label>
              <input
                id="signup-email"
                type="email"
                value={invite.email}
                readOnly
                disabled
                name="email"
                autoComplete="username"
                style={{ ...input, opacity: 0.65, cursor: 'not-allowed', marginBottom: 6 }}
              />
              {/* It is read-only because the invitation was issued to this
                  address and acceptance is checked against it. A field they
                  could edit would only produce a refusal later. */}
              <p style={{ ...hint, marginBottom: 16 }}>
                Your invitation was sent to this address, so it cannot be changed here.
              </p>

              <label style={label} htmlFor="signup-name">Your name</label>
              <input
                id="signup-name"
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                required
                name="name"
                autoComplete="name"
                placeholder="As it should appear to colleagues"
                style={{ ...input, marginBottom: 16 }}
              />

              <label style={label} htmlFor="signup-password">Password</label>
              <div style={{ position: 'relative', marginBottom: 6 }}>
                <input
                  id="signup-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  name="new-password"
                  autoComplete="new-password"
                  style={{ ...input, paddingRight: 64 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  style={reveal}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              <p style={{ ...hint, marginBottom: 16 }}>At least 10 characters.</p>

              <label style={label} htmlFor="signup-confirm">Confirm password</label>
              <input
                id="signup-confirm"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                required
                name="confirm-password"
                autoComplete="new-password"
                style={{ ...input, marginBottom: 18 }}
              />

              {error && <div style={errorBox}>{error}</div>}

              <button type="submit" disabled={busy} style={{ ...primary, opacity: busy ? 0.7 : 1 }}>
                {busy ? 'Setting up…' : 'Create my account'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

const shell: React.CSSProperties = {
  minHeight: '100vh',
  display: 'grid',
  placeItems: 'center',
  background: '#0B0F19',
  padding: 24,
  fontFamily: 'Inter, system-ui, sans-serif'
};

const card: React.CSSProperties = {
  width: '100%',
  maxWidth: 440,
  background: '#121829',
  border: '1px solid #1E2740',
  borderRadius: 16,
  padding: 32,
  color: '#E8EDFF'
};

const brand: React.CSSProperties = {
  fontSize: 22,
  fontWeight: 800,
  letterSpacing: '0.18em',
  color: '#FFF'
};

const heading: React.CSSProperties = {
  fontSize: 20,
  fontWeight: 700,
  margin: '0 0 8px 0',
  color: '#FFF'
};

const muted: React.CSSProperties = {
  fontSize: 14,
  lineHeight: 1.65,
  color: '#9AA7C2',
  margin: 0
};

const label: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
  color: '#7B8AA8',
  marginBottom: 7
};

const input: React.CSSProperties = {
  width: '100%',
  padding: '11px 13px',
  borderRadius: 9,
  border: '1px solid #26314F',
  background: '#0E1424',
  color: '#E8EDFF',
  fontSize: 14,
  boxSizing: 'border-box'
};

const hint: React.CSSProperties = {
  fontSize: 12,
  color: '#6C7A96',
  margin: 0
};

const primary: React.CSSProperties = {
  width: '100%',
  padding: '12px 18px',
  borderRadius: 9,
  border: 'none',
  background: '#1455C0',
  color: '#FFF',
  fontSize: 14,
  fontWeight: 700,
  cursor: 'pointer'
};

const secondary: React.CSSProperties = {
  marginTop: 18,
  padding: '10px 18px',
  borderRadius: 9,
  border: '1px solid #26314F',
  background: 'transparent',
  color: '#E8EDFF',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer'
};

const reveal: React.CSSProperties = {
  position: 'absolute',
  right: 10,
  top: '50%',
  transform: 'translateY(-50%)',
  background: 'none',
  border: 'none',
  color: '#7B8AA8',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer'
};

const errorBox: React.CSSProperties = {
  padding: '11px 13px',
  borderRadius: 9,
  background: 'rgba(255,51,51,0.08)',
  border: '1px solid rgba(255,51,51,0.3)',
  color: '#FF9A9A',
  fontSize: 13,
  lineHeight: 1.5,
  marginBottom: 14
};
