import type { AppProps } from 'next/app';
import React, { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/router';
import '../styles/globals.css';
import '../../../packages/ui/dashboard-theme.css';

import { ToastProvider } from '@kongila/ui';
import { supabase } from '../lib/supabaseClient';
import { apiFetch } from '../lib/apiFetch';
import { isAdminRole } from '@kongila/auth';

export default function App({ Component, pageProps }: AppProps) {
  return (
    <ToastProvider>
      <ForcePasswordChange />
      <ProtectedAdminRoute>
        <Component {...pageProps} />
      </ProtectedAdminRoute>
    </ToastProvider>
  );
}

/**
 * An account created with a temporary password changes it before anything
 * else.
 *
 * This sits outside the route guard on purpose. The sign-in screen is '/',
 * which the guard treats as public, so a check that only ran on protected
 * routes would let someone work the whole dashboard on a password their
 * administrator chose and still knows.
 */
function ForcePasswordChange() {
  const router = useRouter();

  useEffect(() => {
    if (!router.isReady) return;
    if (router.pathname === '/set-password') return;
    if (router.pathname === '/signup') return;

    let active = true;

    const check = async (session: any) => {
      if (!active || !session?.user) return;
      if (!session.user.user_metadata?.must_change_password) return;
      void router.replace('/set-password');
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      void check(session);
    });

    void supabase.auth.getSession().then(({ data }) => check(data.session));

    return () => { active = false; subscription.unsubscribe(); };
  }, [router.isReady, router.pathname, router]);

  return null;
}

function ProtectedAdminRoute({ children }: { children: ReactNode }) {
  const router = useRouter();
  const isAdminIndex = router.pathname === '/';
  const isPasswordActivation = router.pathname === '/set-password';
  // Where an invited operator creates their account. Public by necessity:
  // they have no session yet, and the invitation token is what admits them.
  const isInvitedSignup = router.pathname === '/signup';
  const isNotFound = router.pathname === '/404';
  const protectedRoute = !isAdminIndex && !isPasswordActivation && !isInvitedSignup && !isNotFound;
  const [state, setState] = useState<'checking' | 'allowed' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);

  /**
   * Nothing on screen for the first moment of the check.
   *
   * The guard used to paint a full-screen dark slab reading "Verifying admin
   * access…" the instant any protected route mounted. The check is a session
   * read and one call to /api/session, which normally finishes in well under
   * a second, so what people actually saw was a black flash in a light
   * dashboard, followed by the page's own loader. Two loading states for one
   * navigation, and the first one looked like an error.
   *
   * Showing nothing for 600ms removes the flash entirely on a normal check.
   * A check that genuinely takes longer still gets a message, because a
   * blank screen with no explanation is worse than a slow one with.
   */
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (state !== 'checking') { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), 600);
    return () => clearTimeout(timer);
  }, [state, attempt]);

  useEffect(() => {
    if (!router.isReady) return;
    if (!protectedRoute) {
      setState('allowed');
      return;
    }

    let active = true;
    setState('checking');
    const returnTo = router.asPath.startsWith('/') && !router.asPath.startsWith('//') ? router.asPath : '/';
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT' && active) {
        setState('checking');
        void router.replace({ pathname: '/', query: { next: returnTo } });
      }
    });

    const verify = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!data.session?.user) {
          if (active) void router.replace({ pathname: '/', query: { next: returnTo } });
          return;
        }

        const response = await apiFetch('/api/session');
        if (response.status === 401 || response.status === 403) {
          if (active) void router.replace({ pathname: '/', query: { next: returnTo } });
          return;
        }
        if (!response.ok) throw new Error('Could not verify administrator permissions.');
        const identity = await response.json();
        if (!isAdminRole(identity?.role)) {
          if (active) void router.replace({ pathname: '/', query: { next: returnTo } });
          return;
        }
        if (active) setState('allowed');
      } catch (error) {
        console.error('[admin route guard] permission check failed', error);
        if (active) setState('error');
      }
    };

    void verify();
    return () => { active = false; subscription.unsubscribe(); };
  }, [router.isReady, router.pathname, router.asPath, protectedRoute, attempt, router]);

  if (!protectedRoute || state === 'allowed') return <>{children}</>;

  if (state === 'error') {
    return (
      <div role="alert" aria-live="polite" style={shell}>
        <div style={{ textAlign: 'center', padding: 24, maxWidth: 420 }}>
          <p style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#14213D' }}>
            We couldn&rsquo;t verify access to this page
          </p>
          <p style={{ margin: '0 0 18px', fontSize: 13.5, lineHeight: 1.65, color: '#64748B' }}>
            Your connection may have dropped, or your session may have ended while this page was open.
          </p>
          <button
            type="button"
            onClick={() => setAttempt(value => value + 1)}
            style={{
              background: '#1455C0', color: '#fff', border: 'none', padding: '10px 20px',
              borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer'
            }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  // The normal case: a check that finishes before anyone sees anything.
  if (!slow) return <div style={shell} aria-hidden="true" />;

  return (
    <div role="status" aria-live="polite" style={shell}>
      <div style={{ textAlign: 'center' }}>
        <span style={spinner} aria-hidden="true" />
        <p style={{ margin: '14px 0 0', fontSize: 13.5, color: '#64748B' }}>
          Checking your access&hellip;
        </p>
      </div>
      <style>{'@keyframes kongila-spin { to { transform: rotate(360deg); } }'}</style>
    </div>
  );
}

/**
 * The same background the dashboard uses.
 *
 * The old guard painted #0B0F19, which is nothing like the admin panel, so
 * the half-second before a page loaded read as a crash rather than a wait.
 */
const shell: React.CSSProperties = {
  minHeight: '100vh',
  display: 'grid',
  placeItems: 'center',
  background: '#F8FAFC',
  fontFamily: 'inherit'
};

const spinner: React.CSSProperties = {
  display: 'inline-block',
  width: 26,
  height: 26,
  border: '2.5px solid #E2E8F0',
  borderTopColor: '#1455C0',
  borderRadius: '50%',
  animation: 'kongila-spin 0.7s linear infinite'
};
