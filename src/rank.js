#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
dotenv.config();
const { chromium } = require('playwright');
const UserAgent = require('user-agents');

// Helper to click element if exists
async function clickIfExists(el) {
    if (!el) return false;
    try {
        await el.click();
        return true;
    } catch (e) {
        return false;
    }
}
async function acceptCookies(page) {
    // Tick all cookiescript checkboxes and click Save & Close
    const frames = [page, ...page.frames()];
    for (const frame of frames) {
        // Tick all checkboxes for cookiescript
        let checkboxes = [];
        try {
            checkboxes = await frame.$$('input[data-cookiescript="checkbox-input"]');
        } catch (e) {
            checkboxes = [];
        }
        if (checkboxes && checkboxes.length) {
            for (const cb of checkboxes) {
                let checked = false;
                if (typeof cb.isChecked === 'function') {
                    try {
                        checked = await cb.isChecked();
                    } catch (e) { }
                }
                if (!checked) {
                    if (typeof cb.check === 'function') {
                        try { await cb.check(); } catch (e) { }
                    }
                    if (typeof cb.click === 'function') {
                        try { await cb.click(); } catch (e) { }
                    }
                    console.log('Ticked cookiescript checkbox');
                    await page.waitForTimeout(100 + Math.random() * 150);
                }
            }
            await page.waitForTimeout(200 + Math.random() * 300);
        }
        // Click Save & Close button
        let saveBtn = null;
        try {
            saveBtn = await frame.$('#cookiescript_save');
        } catch (e) {
            saveBtn = null;
        }
        if (saveBtn) {
            await page.waitForTimeout(50 + Math.random() * 100);
            let clicked = false;
            try {
                clicked = await clickIfExists(saveBtn);
            } catch (e) { }
            if (clicked) {
                console.log('Clicked Save & Close button');
                await page.waitForTimeout(300 + Math.random() * 400);
            }
        }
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

    // Use a realistic Chrome user agent
    const userAgentString = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

    const launchOptions = {
        headless,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-blink-features=AutomationControlled',
            '--disable-infobars',
            '--window-size=1280,800',
        ]
    };

    if (proxy) {
        launchOptions.proxy = { server: proxy };
        console.log('Using proxy:', proxy);
    }

    const browser = await chromium.launch(launchOptions);

    // Load existing storage state if available
    const storageStatePath = path.resolve(process.cwd(), 'storageState.json');
    let storageState = {};
    if (fs.existsSync(storageStatePath)) {
        try {
            storageState = JSON.parse(fs.readFileSync(storageStatePath, 'utf8'));
            console.log('Loaded existing storage state');
        } catch (e) {
            console.log('Failed to load storage state, starting fresh');
        }
    }

    const context = await browser.newContext({
        userAgent: userAgentString,
        viewport: { width: 1280, height: 800 },
        javaScriptEnabled: true,
        ignoreHTTPSErrors: true,
        locale: 'en-US',
        storageState: Object.keys(storageState).length > 0 ? storageState : undefined,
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

    // Set a realistic user agent and modern browser headers
    await page.setExtraHTTPHeaders({
        'accept-language': 'en-US,en;q=0.9',
        'sec-ch-ua': '"Chromium";v="120", "Not:A-Brand";v="99"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'upgrade-insecure-requests': '1',
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
        'sec-fetch-site': 'none',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-user': '?1',
        'sec-fetch-dest': 'document',
        'referer': url
    });

    page.on('dialog', async dialog => {
        try {
            console.log('Dialog detected:', dialog.type(), dialog.message());
            await dialog.accept().catch(() => { });
        } catch (e) { }
    });

    // Small human-like mouse movements and scrolls to reduce fingerprinting
    async function humanMove(page) {
        try {
            const box = { x: 100 + Math.random() * 200, y: 100 + Math.random() * 200 };
            await page.mouse.move(box.x, box.y, { steps: 10 });
            await page.waitForTimeout(150 + Math.random() * 200);
            // Random scroll
            await page.mouse.wheel(0, 100 + Math.random() * 200);
            await page.waitForTimeout(200 + Math.random() * 300);
            // Random click somewhere
            await page.mouse.click(200 + Math.random() * 400, 200 + Math.random() * 200, { delay: 50 + Math.random() * 100 });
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

            // Simulate selecting 100 per page
            try {
                const perPageSelector = 'select[name*="per_page"], select[id*="per_page"], select[class*="per_page"]';
                const selectElement = await page.$(perPageSelector);
                if (selectElement) {
                    await page.waitForTimeout(300 + Math.random() * 400);
                    await page.selectOption(perPageSelector, '100');
                    console.log('Selected 100 per page');
                    await page.waitForTimeout(500 + Math.random() * 500);
                } else {
                    console.log('Per page selector not found');
                }
            } catch (e) {
                console.log('Error selecting per page:', e.message);
            }

            // final wait for dynamic content
            await page.waitForTimeout(2000 + Math.random() * 2000);

            const html = await page.content();

            // Save output
            const outPath = path.resolve(process.cwd(), 'scraped.html');
            fs.writeFileSync(outPath, html, 'utf8');
            console.log('Saved page HTML to', outPath);

            // Save storage state for future runs
            try {
                await context.storageState({ path: storageStatePath });
                console.log('Saved storage state for future runs');
            } catch (e) {
                console.log('Failed to save storage state:', e.message);
            }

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
    const url = process.env.TARGET_URL;
    if (!url) {
        console.error('Please set TARGET_URL in your .env file');
        process.exit(2);
    }
    console.log('--- Web Scraper Started ---');
    console.log('Target URL:', url);
    scrape(url).then(res => {
        if (res.success) {
            console.log('--- Scraping finished successfully ---');
            console.log('HTML saved to scraped.html');
        } else {
            console.error('--- Scraping failed ---');
            if (res.error) console.error(res.error);
            process.exit(1);
        }
    });
}

module.exports = { scrape };
