# WeBe Scraper


Simple Node.js scraper using Playwright with manual stealth techniques and cookie acceptance handling.

Features:
- Uses `playwright` and manual stealth techniques (navigator spoofing, headers, human-like interactions).
- Aggressively accepts cookie dialogs (including in iframes) when detected.
- Configurable via CLI or environment variables.

Usage

1. Install dependencies:

   npm install


2. Run the scraper (manual)

The script `src/rank.js` is intended to be run manually when you want to perform a scrape.

Basic example (PowerShell):

```powershell
cd C:\WORKSPACE\scraper\crawl\webe
node src/rank.js
```

== =================== powershell ============================================
cd C:\WORKSPACE\scraper\crawl\webe
node src/rank.js
== =================== ========== ============================================


Options and environment variables:

- `TARGET_URL` (in .env): URL to scrape (required).
- `HEADLESS` (env): `true` or `false` (default: true).
- `PROXY` (env): proxy server (eg. `http://user:pass@host:port`).
- `--retries` (CLI): number of attempts to try (default 3).

Examples with env vars:

```powershell
$env:HEADLESS='false'; $env:PROXY='http://127.0.0.1:3128'; node src/rank.js --retries=2
```

Environment variables (use .env):

- TARGET_URL: URL to scrape (optional if passing --url)
- HEADLESS: "true" or "false" (defaults to true)
- PROXY: optional proxy url (http://user:pass@host:port)

Legal & Ethical

Only scrape sites you have permission to access. Respect robots.txt and site terms of service. Avoid overloading target servers.

Notes on Cloudflare and blocking

- This project includes manual "stealth" techniques. These help but do not guarantee bypassing Cloudflare or advanced anti-bot systems.
- For robust scraping of Cloudflare-protected sites consider:
  - Using resident proxies and IP rotation.
  - Slowing request rate and adding random delays.
  - Using real browser profiles or human-in-the-loop solving for CAPTCHAs.
  - Respecting `robots.txt` and legal constraints.

