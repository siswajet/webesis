#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const argv = require('minimist')(process.argv.slice(2));

dotenv.config();

const { chromium } = require('playwright');
const UserAgent = require('user-agents');

async function clickIfExists(el) {
    try {
        if (!el) return false;
        await el.scrollIntoViewIfNeeded?.();
        await el.click({ timeout: 3000 });
        return true;
    } catch (e) {
        return false;
    }
}

async function acceptCookies(page) {
    // Aggressive cookie acceptance: try many selectors, including inside iframes
    const cookieSelectors = [
        'button:has-text("accept")',
        'button:has-text("agree")',
        'button:has-text("i agree")',
        'button:has-text("accept cookies")',
        'button[aria-label*="accept"]',
        'button[title*="cookie"]',
        'button[class*="cookie"]',
        'input[type="button"][value*="Accept"]',
        'a:has-text("Accept")',
        'a[role="button"][aria-label*="cookie"]'
    ];

    // Try top-level frame first
    for (const sel of cookieSelectors) {
        try {
            const el = await page.$(sel);
            if (await clickIfExists(el)) {
                console.log('Clicked cookie button on main frame:', sel);
                await page.waitForTimeout(700);
            }
        } catch (e) { }
    }

    // Try in all iframes
    const frames = page.frames();
    for (const frame of frames) {
        for (const sel of cookieSelectors) {
            try {
                const el = await frame.$(sel);
                if (await clickIfExists(el)) {
                    console.log('Clicked cookie button in iframe:', sel);
                    await page.waitForTimeout(700);
                }
            } catch (e) { }
        }
    }

    // Generic close/accept buttons by common attributes
    const attrSelectors = ['[data-testid*="cookie"]', '[data-test*="cookie"]', '[id*="cookie"]'];
    for (const sel of attrSelectors) {
        try {
            const el = await page.$(sel);
            if (await clickIfExists(el)) console.log('Clicked cookie attr selector:', sel);
        } catch (e) { }
    }

    return true;
}

async function bypassCloudflare(page) {
    // Heuristics to survive Cloudflare/JS checks: wait longer, allow for challenge redirects and simple JS challenges
    try {
        // Wait up to 25s for networkidle or challenge to clear
        await Promise.race([
            page.waitForSelector('text=Checking your browser', { timeout: 15000 }).catch(() => { }),
            page.waitForSelector('text=Please enable JavaScript', { timeout: 15000 }).catch(() => { }),
            page.waitForLoadState('networkidle', { timeout: 25000 })
        ]);

        // Give Cloudflare a bit more time if it's present
        await page.waitForTimeout(2000);
    } catch (e) {
        // ignore
    }
}

async function scrape(url, options = {}) {
    const headless = (process.env.HEADLESS || options.headless || 'true') === 'true';
    const proxy = process.env.PROXY || options.proxy;

    const userAgent = new UserAgent();

    const launchOptions = {
        headless,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-blink-features=AutomationControlled'
        ]
    };

    if (proxy) {
        launchOptions.proxy = { server: proxy };
        console.log('Using proxy:', proxy);
    }

    const browser = await chromium.launch(launchOptions);
    const context = await browser.newContext({
        userAgent: userAgent.toString(),
        viewport: { width: 1280, height: 800 },
        javaScriptEnabled: true,
        ignoreHTTPSErrors: true,
    });

    const page = await context.newPage();

    // Add stronger stealth-like initialization script
    await page.addInitScript(() => {
        // Remove webdriver flag
        Object.defineProperty(navigator, 'webdriver', { get: () => false });

        // Fake plugins and languages
        try {
            Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3] });
            Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
            Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
        } catch (e) { }

        // Permissions fallback
        const originalQuery = window.navigator.permissions && window.navigator.permissions.query;
        if (originalQuery) {
            window.navigator.permissions.__query = originalQuery;
            window.navigator.permissions.query = params =>
                params.name === 'notifications'
                    ? Promise.resolve({ state: Notification.permission })
                    : originalQuery(params);
        }

        // Mock chrome runtime for sites checking it
        window.chrome = window.chrome || { runtime: {} };
    });

    // Set a realistic user agent and some headers
    await page.setExtraHTTPHeaders({
        'accept-language': 'en-US,en;q=0.9'
    });

    page.on('dialog', async dialog => {
        try {
            console.log('Dialog detected:', dialog.type(), dialog.message());
            await dialog.accept().catch(() => { });
        } catch (e) { }
    });

    // Small human-like mouse movements to reduce fingerprinting
    async function humanMove(page) {
        try {
            const box = { x: 100 + Math.random() * 200, y: 100 + Math.random() * 200 };
            await page.mouse.move(box.x, box.y, { steps: 10 });
            await page.waitForTimeout(200 + Math.random() * 300);
        } catch (e) { }
    }

    page.on('requestfailed', req => {
        // Debugging info
        // console.log('Request failed:', req.url(), req.failure()?.errorText);
    });

    console.log('Navigating to', url);
    // Retry loop in case of transient JS challenge / CF block
    const maxAttempts = options.retries || 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            console.log(`Attempt ${attempt} - goto`);
            const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });

            if (resp) console.log('Response status:', resp.status());

            // Attempt Cloudflare bypass heuristics
            await bypassCloudflare(page);

            // small human interactions
            await humanMove(page);
            await page.mouse.wheel ? page.mouse.wheel(0, 100) : page.evaluate(() => window.scrollBy(0, 100));

            // Accept cookie dialogs if present (try multiple times)
            await acceptCookies(page);
            await page.waitForTimeout(1000);

            // final wait for dynamic content
            await page.waitForTimeout(2000 + Math.random() * 2000);

            const html = await page.content();

            // Save output
            const outPath = path.resolve(process.cwd(), 'scraped.html');
            fs.writeFileSync(outPath, html, 'utf8');
            console.log('Saved page HTML to', outPath);

            await browser.close();
            return { success: true, path: outPath };
        } catch (err) {
            console.error(`Attempt ${attempt} failed:`, err && err.message ? err.message : err);
            if (attempt < maxAttempts) {
                const backoff = 2000 * attempt;
                console.log(`Retrying after ${backoff}ms...`);
                await page.waitForTimeout(backoff);
            } else {
                try { await browser.close(); } catch (e) { }
                return { success: false, error: err };
            }
        }
    }
}

if (require.main === module) {
    const url = argv.url || process.env.TARGET_URL;
    if (!url) {
        console.error('Usage: node src/rank.js --url="https://example.com"');
        process.exit(2);
    }

    scrape(url).then(res => {
        if (!res.success) process.exit(1);
    });
}

module.exports = { scrape };
