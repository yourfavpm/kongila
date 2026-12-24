import { Html, Head, Main, NextScript } from 'next/document';

/**
 * The document shell.
 *
 * Two jobs that cannot be done from a page or from _app:
 *
 *   - `lang` on <html>. Screen readers use it to pick a voice, and search
 *     engines use it to decide who the page is for. Without it both guess.
 *   - The icon links. A favicon has to be declared in the document head on
 *     every page, and this is the one place that covers all of them.
 *
 * The icons themselves live in public/ and are served from the site root,
 * so /favicon.ico here means public/favicon.ico on disk.
 */
export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <meta name="theme-color" content="#004AAD" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
