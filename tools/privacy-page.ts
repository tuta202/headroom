/**
 * Render the privacy policy as a static HTML page at build time, beside the
 * glossary and in the same plain style.
 *
 * Static for the same reason the glossary is: a policy has to be readable by
 * anyone who follows the link, including a directory reviewer or a crawler,
 * without the app booting first. Every claim here describes code in this
 * repository. This build has no share store and no analytics, so a change that
 * sends anything off the device has to change this page too.
 */

import { SITE_ORIGIN as SITE } from './site.ts';

const UPDATED = '15 December 2026';
const ISSUES = 'https://github.com/tuta202/headroom/issues';

export function renderPrivacyPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Privacy | Headroom</title>
    <meta
      name="description"
      content="What data Headroom handles. No accounts, no cookies, no ads, no backend."
    />
    <link rel="canonical" href="${SITE}/privacy" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />

    <style>
      :root {
        color-scheme: light dark;
        --bg: #faf7f3;
        --text: #1e242e;
        --dim: #525862;
        --line: #e8e2da;
        --accent: #325cbd;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --bg: #16151a;
          --text: #eceaf2;
          --dim: #a8a5b4;
          --line: #302f38;
          --accent: #6f9bf0;
        }
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 2.5rem 1.25rem 4rem;
        background: var(--bg);
        color: var(--text);
        font: 16px/1.65 ui-sans-serif, system-ui, -apple-system, 'Segoe UI',
          Roboto, sans-serif;
      }
      main { max-width: 46rem; margin: 0 auto; }
      h1 { font-size: 1.9rem; line-height: 1.2; margin: 0 0 .5rem; }
      .lede { color: var(--dim); margin: 0 0 2rem; }
      h2 {
        font-size: 1.15rem;
        margin: 2.5rem 0 .75rem;
        padding-bottom: .4rem;
        border-bottom: 1px solid var(--line);
      }
      p, li { margin: 0 0 .75rem; }
      ul { padding-left: 1.25rem; margin: 0 0 .75rem; }
      a { color: var(--accent); }
      code { font-size: .92em; }
      footer { margin-top: 3rem; color: var(--dim); font-size: .95rem; }
    </style>
  </head>
  <body>
    <main>
      <h1>Privacy</h1>
      <p class="lede">
        Headroom has no accounts, no backend, sets no cookies and shows no
        ads. It runs in your browser. Last updated ${UPDATED}.
      </p>

      <h2>What stays on your device</h2>
      <ul>
        <li>
          Designs you build and your settings are kept in your browser's local
          storage. They are not sent anywhere.
        </li>
        <li>
          A share link carries the whole design in the part of the address
          after the <code>#</code>, which browsers never send to a server.
        </li>
        <li>
          This build has no short-link store and no analytics. If a copy of
          Headroom is deployed with one, its operator has to say so.
        </li>
      </ul>

      <h2>How long data is kept</h2>
      <p>On your device until you delete it. Nothing is kept anywhere else.</p>

      <h2>Contact</h2>
      <p>
        Questions go to <a href="${ISSUES}">GitHub Issues</a>. If this policy
        changes, this page changes with it, and the date at the top says when.
      </p>

      <footer>
        <p><a href="/">Back to Headroom</a></p>
      </footer>
    </main>
  </body>
</html>
`;
}
