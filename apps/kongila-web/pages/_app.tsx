import type { AppProps } from 'next/app';
import Head from 'next/head';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import '../styles/globals.css';
import '../styles/brand.css';
import '../styles/workforce-platform.css';
import '../styles/navigation.css';
import '../styles/about.css';
import '../styles/auth.css';
import '../styles/client-intake.css';
import '../styles/talent-signup.css';
import '../styles/talent-portal.css';
import '../styles/talent-onboarding.css';
import '../../../packages/ui/dashboard-theme.css';
import { ToastProvider } from '@kongila/ui';

/**
 * Two things every page needs, in the one place that wraps all of them.
 *
 * The viewport tag was set per page, by the three pages that remembered. The
 * homepage was not one of them — and in this app the homepage file is also
 * the whole portal, so the marketing site, the signup flow, the onboarding
 * wizard and both dashboards were all rendering without it. A mobile browser
 * with no viewport tag lays the page out at roughly 980px and scales the
 * result down to fit, which is why everything looked shrunken and why
 * tapping a field zoomed further still. Declaring it here covers every page
 * and cannot be forgotten by the next one.
 *
 * It deliberately does not set maximum-scale or user-scalable=no. Those stop
 * the zoom-on-focus behaviour by stopping zoom altogether, which takes it
 * away from people who need it to read. The real cause is text smaller than
 * 16px in a field, and brand.css fixes that instead.
 */
export default function App({ Component, pageProps }: AppProps) {
  useFocusScroll();

  // The address this page should be known by, whatever address it was reached
  // at. The same marketing site answers on kongila.com and app.kongila.com,
  // and without this a search engine picks one of them as the real one — a
  // choice that can land on the subdomain meant for signed-in users, and that
  // splits the ranking signals between the two either way.
  const router = useRouter();
  const canonical = `https://kongila.com${router.asPath.split('?')[0].split('#')[0]}`;

  return (
    <>
      <Head>
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />

        <link rel="canonical" href={canonical} key="canonical" />

        {/* Defaults for link previews. A page that sets its own og:title or
            og:description overrides these, because next/head dedupes on key. */}
        <meta property="og:site_name" content="Kongila" key="og:site_name" />
        <meta property="og:type" content="website" key="og:type" />
        <meta property="og:url" content={canonical} key="og:url" />
        <meta property="og:locale" content="en_US" key="og:locale" />
        <meta
          property="og:image"
          content="https://kongila.com/og-image.png"
          key="og:image"
        />
        <meta property="og:image:width" content="1200" key="og:image:width" />
        <meta property="og:image:height" content="630" key="og:image:height" />
        <meta
          property="og:image:alt"
          content="Kongila — hire vetted remote talent from emerging markets"
          key="og:image:alt"
        />

        <meta
          name="twitter:card"
          content="summary_large_image"
          key="twitter:card"
        />
        <meta
          name="twitter:image"
          content="https://kongila.com/og-image.png"
          key="twitter:image"
        />
      </Head>
      <ToastProvider>
        <RouteProgressFeedback />
        <Component {...pageProps} />
      </ToastProvider>
    </>
  );
}

/** Immediate, consistent acknowledgement while a client-side route loads. */
function RouteProgressFeedback() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const start = () => setPending(true);
    const finish = () => setPending(false);
    router.events.on('routeChangeStart', start);
    router.events.on('routeChangeComplete', finish);
    router.events.on('routeChangeError', finish);
    return () => {
      router.events.off('routeChangeStart', start);
      router.events.off('routeChangeComplete', finish);
      router.events.off('routeChangeError', finish);
    };
  }, [router.events]);

  if (!pending) return null;
  return (
    <div className="kongila-route-progress" role="status" aria-live="polite">
      <span />
      <span className="kongila-sr-only">Loading the next page</span>
    </div>
  );
}

/**
 * Brings the field you are filling into view.
 *
 * On a phone the on-screen keyboard takes roughly half the screen, and the
 * field you just tapped is often behind it — so you type blind, or scroll by
 * hand between every answer. The long forms here are where that hurts most:
 * onboarding and the service request run to dozens of fields.
 *
 * The delay matters. The keyboard animates in over about a quarter of a
 * second, and scrolling before it has finished measures the old viewport and
 * lands in the wrong place.
 */
function useFocusScroll() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Desktop has no keyboard stealing the viewport, and moving the page
    // under someone with a mouse is an annoyance rather than a help.
    const isTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (!isTouch) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;

      const field = target.closest('input, textarea, select, [contenteditable="true"]');
      if (!field) return;

      // A field that opts out — a search box inside a sticky toolbar, say —
      // should stay where it is.
      if ((field as HTMLElement).dataset?.noAutoscroll !== undefined) return;

      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          field.scrollIntoView({
            behavior: reduceMotion ? 'auto' : 'smooth',
            block: 'center',
            inline: 'nearest'
          });
        } catch {
          // Older browsers reject the options object. Not worth a fallback
          // dance: the page simply does not scroll, as it did before.
        }
      }, 280);
    };

    document.addEventListener('focusin', onFocusIn);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);
}
